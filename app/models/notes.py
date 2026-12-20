from sqlalchemy import Column, DateTime, Enum, ForeignKey, ForeignKeyConstraint, Integer, String, Text, func

from core.database import Base
from models.enums import NotePriority, NoteStatus


class Note(Base):
    __tablename__ = "notes"
    __table_args__ = (
        ForeignKeyConstraint(["material_id"], ["materials.id"], ondelete="SET NULL", name="fk_note_material_ref"),
        ForeignKeyConstraint(["section_id"], ["run_sections.id"], ondelete="SET NULL", name="fk_note_section_ref"),
        ForeignKeyConstraint(["material_id", "launch_id"], ["materials.id", "materials.launch_id"], name="fk_note_material_launch"),
        ForeignKeyConstraint(["section_id", "launch_id"], ["run_sections.id", "run_sections.launch_id"], name="fk_note_section_launch"),
    )

    id = Column(Integer, primary_key=True)
    launch_id = Column(Integer, ForeignKey("launches.id", ondelete="CASCADE", name="fk_notes_launch"), nullable=False, index=True)
    material_id = Column(Integer, index=True)
    section_id = Column(Integer, index=True)
    author_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    title = Column(String(255), nullable=False)
    content = Column(Text, nullable=False)
    problem_or_practice = Column(Text)
    proposed_solution = Column(Text)
    priority = Column(Enum(NotePriority, name="note_priority"), nullable=False, server_default="medium")
    status = Column(Enum(NoteStatus, name="note_status"), nullable=False, server_default="open")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
