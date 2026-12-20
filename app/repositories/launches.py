import re
from copy import deepcopy

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from core.database import get_db
from models.launches import Launch
from models.launch_designs import LaunchDesign
from models.modules import Module
from models.sections import RunSection
from models.materials import Material
from models.enums import MaterialKind
from repositories.stored_files import FileUnavailableError, StoredFileRepository
from repositories.transactions import transaction


_CANONICAL_SEMESTER = re.compile(r"^(spring|autumn)-(\d{4})$")


class InvalidLaunchDatesError(ValueError):
    pass


class InvalidLaunchSemesterError(ValueError):
    pass


class LaunchMaterialNotFoundError(ValueError):
    pass


class LaunchMaterialNotCopyableError(ValueError):
    pass


def launch_semester_matches(year: int, semester: str) -> bool:
    match = _CANONICAL_SEMESTER.fullmatch(semester or "")
    return (
        isinstance(year, int)
        and not isinstance(year, bool)
        and 1000 <= year <= 9999
        and match is not None
        and int(match.group(2)) == year
    )


def lock_launches(db: Session, launch_ids: list[int]):
    return db.scalars(
        select(Launch)
        .where(Launch.id.in_(launch_ids))
        .order_by(Launch.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()


class LaunchRepository:
    def __init__(self, db: Session = Depends(get_db)):
        self.db = db

    @staticmethod
    def _to_dict(launch: Launch):
        return {
            "id": launch.id,
            "module_id": launch.module_id,
            "title": launch.title,
            "description": launch.description,
            "year": launch.year,
            "semester": launch.semester,
            "status": launch.status,
            "copied_from_launch_id": launch.copied_from_launch_id,
            "starts_on": launch.starts_on,
            "ends_on": launch.ends_on,
            "participant_count": launch.participant_count,
            "changes_summary": launch.changes_summary,
            "changes_reason": launch.changes_reason,
            "created_at": launch.created_at,
            "updated_at": launch.updated_at,
        }

    def _get_owned_launch(self, launch_id: int, user_id: int):
        return self.db.scalar(
            select(Launch)
            .join(Module, Launch.module_id == Module.id)
            .where(Launch.id == launch_id, Module.owner_id == user_id)
        )

    def create_launch(self, module_id: int, data: dict):
        if not launch_semester_matches(data.get("year"), data.get("semester")):
            raise InvalidLaunchSemesterError()
        launch = Launch(module_id=module_id, **data)

        try:
            self.db.add(launch)
            self.db.flush()
            self.db.add(LaunchDesign(launch_id=launch.id))
            self.db.flush()
            self.db.refresh(launch)
            result = self._to_dict(launch)
            self.db.commit()
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return result

    def get_all_launches(self, module_id: int, user_id: int):
        launches = self.db.scalars(
            select(Launch)
            .join(Module, Launch.module_id == Module.id)
            .where(
                Launch.module_id == module_id,
                Module.owner_id == user_id,
            )
            .order_by(Launch.id)
        ).all()

        return {launch.id: self._to_dict(launch) for launch in launches}

    def get_launch_by_id(self, launch_id: int, user_id: int):
        launch = self._get_owned_launch(launch_id, user_id)
        return self._to_dict(launch) if launch is not None else None

    def edit_launch(self, launch_id: int, user_id: int, data: dict):
        try:
            launch = self.db.scalar(
                select(Launch).join(Module, Launch.module_id == Module.id)
                .where(Launch.id == launch_id, Module.owner_id == user_id)
                .with_for_update(of=Launch).execution_options(populate_existing=True)
            )
            if launch is None:
                return None
            effective_year = data.get("year", launch.year)
            effective_semester = data.get("semester", launch.semester)
            if not launch_semester_matches(effective_year, effective_semester):
                raise InvalidLaunchSemesterError()
            starts_on = data.get("starts_on", launch.starts_on)
            ends_on = data.get("ends_on", launch.ends_on)
            if starts_on is not None and ends_on is not None and ends_on < starts_on:
                raise InvalidLaunchDatesError()
            for key, value in data.items():
                setattr(launch, key, value)
            self.db.flush()
            self.db.refresh(launch)
            result = self._to_dict(launch)
            self.db.commit()
        except (SQLAlchemyError, InvalidLaunchDatesError, InvalidLaunchSemesterError):
            self.db.rollback()
            raise

        return result

    def delete_launch(self, launch_id: int, user_id: int):
        launch = self._get_owned_launch(launch_id, user_id)
        if launch is None:
            return None

        try:
            if not lock_launches(self.db, [launch_id]):
                return None
            self.db.delete(launch)
            self.db.flush()
            self.db.commit()
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return True

    def transaction(self):
        return transaction(self.db)

    def get_copy_source(self, launch_id: int, user_id: int):
        source = self._get_owned_launch(launch_id, user_id)
        if source is None:
            return None
        self.db.scalar(select(Module).where(Module.id == source.module_id).with_for_update())
        if not lock_launches(self.db, [launch_id]):
            return None
        return self._to_dict(source)

    def get_copy_design(self, launch_id: int):
        # The source launch is already locked, as in design replacement.
        design = self.db.scalar(
            select(LaunchDesign).where(LaunchDesign.launch_id == launch_id)
            .execution_options(populate_existing=True)
        )
        if design is None:
            return {"template_version": 1, "data": {}}
        return {"template_version": design.template_version, "data": deepcopy(design.data)}

    def get_copy_sections(self, launch_id: int):
        sections = self.db.scalars(select(RunSection).where(RunSection.launch_id == launch_id).order_by(RunSection.id)).all()
        return [{"id": section.id, "title": section.title, "description": section.description, "position": section.position} for section in sections]

    def get_copy_materials(self, launch_id: int, material_ids: list[int] | None = None):
        materials = list(self.db.scalars(
            select(Material).where(Material.launch_id == launch_id)
            .order_by(Material.id).execution_options(populate_existing=True)
        ).all())
        if material_ids is None:
            selected = [material for material in materials if material.kind != MaterialKind.feedback]
        else:
            by_id = {material.id: material for material in materials}
            if any(material_id not in by_id for material_id in material_ids):
                raise LaunchMaterialNotFoundError()
            selected_ids = set(material_ids)
            selected = [material for material in materials if material.id in selected_ids]
            if any(material.kind == MaterialKind.feedback for material in selected):
                raise LaunchMaterialNotCopyableError()
        file_ids = sorted({material.stored_file_id for material in selected})
        if file_ids:
            files = StoredFileRepository(self.db).lock_files(file_ids)
            if len(files) != len(file_ids) or any(stored_file.deletion_pending for stored_file in files):
                raise FileUnavailableError
        return [{
            "id": material.id,
            "section_id": material.section_id,
            "stored_file_id": material.stored_file_id,
            "title": material.title,
            "description": material.description,
            "kind": material.kind,
            "position": material.position,
        } for material in selected]

    def save_launch_copy(self, data: dict, sections: dict[int, dict], materials: list[dict], design: dict):
        launch = Launch(**data)
        self.db.add(launch)
        self.db.flush()
        self.db.add(LaunchDesign(launch_id=launch.id, **design))
        section_ids = {}
        for source_id, section_data in sections.items():
            section = RunSection(launch_id=launch.id, **section_data)
            self.db.add(section)
            self.db.flush()
            section_ids[source_id] = section.id
        for material_data in materials:
            values = {**material_data, "section_id": section_ids.get(material_data["section_id"])}
            self.db.add(Material(launch_id=launch.id, **values))
        self.db.flush()
        self.db.refresh(launch)
        return self._to_dict(launch)
