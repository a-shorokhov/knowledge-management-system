"""Канонические год/семестр запусков и сохранение заметок при удалении ссылок."""
import re

from alembic import op
import sqlalchemy as sa

revision = "0006_launch_semester_note_links"
down_revision = "0005_embedding_dimension"
branch_labels = None
depends_on = None


_CANONICAL_SEMESTER = re.compile(r"^(spring|autumn)-(\d{4})$")


def _validate_launches(connection):
    rows = connection.execute(
        sa.text("SELECT id, year, semester FROM launches ORDER BY id")
    ).all()
    invalid_ids = []
    for launch_id, year, semester in rows:
        match = _CANONICAL_SEMESTER.fullmatch(semester or "")
        if (
            year is None
            or year < 1000
            or year > 9999
            or match is None
            or int(match.group(2)) != year
        ):
            invalid_ids.append(launch_id)
    if invalid_ids:
        raise RuntimeError(
            "Миграция остановлена: неканонические year/semester у запусков "
            f"(launch id): {', '.join(str(identifier) for identifier in invalid_ids)}. "
            "Ожидаются year 1000-9999 и semester 'spring-YYYY' или 'autumn-YYYY' "
            "с тем же YYYY. Исправьте данные вручную и повторите миграцию; "
            "схема и данные не изменены."
        )


def upgrade():
    connection = op.get_bind()
    if connection.dialect.name != "postgresql":
        raise RuntimeError("Миграции проекта предназначены для PostgreSQL")
    _validate_launches(connection)

    # Сначала простые FK с SET NULL: при удалении материала/секции они
    # обнуляют только ссылку заметки, сохраняя launch_id. Составные FK
    # продолжают запрещать ссылки на чужой запуск и создаются после простых,
    # чтобы триггеры PostgreSQL не проверяли NO ACTION раньше SET NULL.
    op.drop_constraint("fk_note_material_launch", "notes", type_="foreignkey")
    op.drop_constraint("fk_note_section_launch", "notes", type_="foreignkey")
    op.create_foreign_key(
        "fk_note_material_ref", "notes", "materials",
        ["material_id"], ["id"], ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_note_section_ref", "notes", "run_sections",
        ["section_id"], ["id"], ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_note_material_launch", "notes", "materials",
        ["material_id", "launch_id"], ["id", "launch_id"],
    )
    op.create_foreign_key(
        "fk_note_section_launch", "notes", "run_sections",
        ["section_id", "launch_id"], ["id", "launch_id"],
    )
    op.drop_column("notes", "cause")

    op.drop_constraint("chk_run_year", "launches", type_="check")
    op.create_check_constraint(
        "chk_run_year", "launches", "year >= 1000 AND year <= 9999"
    )
    op.create_check_constraint(
        "chk_run_semester", "launches",
        "semester IN ('spring-' || CAST(year AS TEXT), 'autumn-' || CAST(year AS TEXT))",
    )


def downgrade():
    op.drop_constraint("chk_run_semester", "launches", type_="check")
    op.drop_constraint("chk_run_year", "launches", type_="check")
    op.create_check_constraint("chk_run_year", "launches", "year > 0")
    op.add_column("notes", sa.Column("cause", sa.Text(), nullable=True))

    op.drop_constraint("fk_note_material_launch", "notes", type_="foreignkey")
    op.drop_constraint("fk_note_section_launch", "notes", type_="foreignkey")
    op.drop_constraint("fk_note_material_ref", "notes", type_="foreignkey")
    op.drop_constraint("fk_note_section_ref", "notes", type_="foreignkey")
    op.create_foreign_key(
        "fk_note_material_launch", "notes", "materials",
        ["material_id", "launch_id"], ["id", "launch_id"], ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_note_section_launch", "notes", "run_sections",
        ["section_id", "launch_id"], ["id", "launch_id"], ondelete="CASCADE",
    )
