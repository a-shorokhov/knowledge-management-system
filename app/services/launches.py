from fastapi import Depends
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from core.exceptions import (
    ContentDeletionFailedException,
    InvalidLaunchDatesException,
    InvalidLaunchSemesterException,
    FileUnavailableForCopyException,
    LaunchNotFoundException,
    MaterialNotCopyableException,
    MaterialNotFoundInLaunchException,
    ModuleNotFoundException,
    RelatedDataChangedException,
)
from repositories.launches import (
    InvalidLaunchDatesError,
    InvalidLaunchSemesterError,
    LaunchMaterialNotCopyableError,
    LaunchMaterialNotFoundError,
    LaunchRepository,
    launch_semester_matches,
)
from repositories.modules import ModuleRepository
from repositories.launch_designs import LaunchDesignRepository
from repositories.launch_reflections import LaunchReflectionRepository
from repositories.notes import NoteRepository
from repositories.stored_files import FileUnavailableError
from schemas.launches import CreateLaunchRequest, LaunchCopyRequest, UpdateLaunchRequest


class LaunchService:
    def __init__(
        self,
        repository: LaunchRepository = Depends(),
        modules: ModuleRepository = Depends(),
        designs: LaunchDesignRepository = Depends(),
        notes: NoteRepository = Depends(),
        reflections: LaunchReflectionRepository = Depends(),
    ):
        self.repository = repository
        self.modules = modules
        self.designs = designs
        self.notes = notes
        self.reflections = reflections

    def create_launch(self, module_id: int, user_id: int, data: CreateLaunchRequest):
        if not launch_semester_matches(data.year, data.semester):
            raise InvalidLaunchSemesterException()
        if self.modules.get_module_by_id(module_id, user_id) is None:
            raise ModuleNotFoundException()

        try:
            launch = self.repository.create_launch(module_id, data.model_dump())
        except InvalidLaunchSemesterError:
            raise InvalidLaunchSemesterException()
        except IntegrityError:
            raise RelatedDataChangedException()

        return {"success": True, **launch}

    def get_all_launches(self, module_id: int, user_id: int):
        if self.modules.get_module_by_id(module_id, user_id) is None:
            raise ModuleNotFoundException()

        return {"success": True, "data": self.repository.get_all_launches(module_id, user_id)}

    def get_launch_by_id(self, launch_id: int, user_id: int):
        launch = self.repository.get_launch_by_id(launch_id, user_id)
        if launch is None:
            raise LaunchNotFoundException()

        return {"success": True, **launch}

    def get_previous_context(self, launch_id: int, user_id: int):
        launch = self.repository.get_launch_by_id(launch_id, user_id)
        if launch is None:
            raise LaunchNotFoundException()

        empty = {"source_launch": None, "design": None, "notes": {}, "reflection": None}
        source_id = launch["copied_from_launch_id"]
        if source_id is None:
            return empty
        source = self.repository.get_launch_by_id(source_id, user_id)
        # A stale or inconsistent source link must not reveal another module's data.
        if source is None or source["module_id"] != launch["module_id"]:
            return empty
        return {
            "source_launch": source,
            "design": self.designs.get_design(source_id, user_id),
            "notes": self.notes.get_all_notes(source_id, user_id),
            "reflection": self.reflections.get_reflection(source_id, user_id),
        }

    def edit_launch(self, launch_id: int, user_id: int, data: UpdateLaunchRequest):
        try:
            launch = self.repository.edit_launch(launch_id, user_id, data.model_dump(exclude_unset=True))
        except InvalidLaunchDatesError:
            raise InvalidLaunchDatesException() from None
        except InvalidLaunchSemesterError:
            raise InvalidLaunchSemesterException() from None
        except IntegrityError:
            raise RelatedDataChangedException()

        if launch is None:
            raise LaunchNotFoundException()

        return {"success": True, **launch}

    def delete_launch(self, launch_id: int, user_id: int):
        try:
            deleted = self.repository.delete_launch(launch_id, user_id)
        except IntegrityError:
            raise RelatedDataChangedException()
        except SQLAlchemyError:
            raise ContentDeletionFailedException()

        if not deleted:
            raise LaunchNotFoundException()

        return {"success": True, "message": "Запуск и его содержимое удалены"}

    def copy_launch(self, launch_id: int, user_id: int, data: LaunchCopyRequest):
        if not launch_semester_matches(data.year, data.semester):
            raise InvalidLaunchSemesterException()
        material_ids = getattr(data, "material_ids", None)
        try:
            with self.repository.transaction():
                source = self.repository.get_copy_source(launch_id, user_id)
                if source is None:
                    raise LaunchNotFoundException()
                source_design = self.repository.get_copy_design(launch_id)
                source_sections = self.repository.get_copy_sections(launch_id)
                source_materials = self.repository.get_copy_materials(launch_id, material_ids)
                sections = {
                    section["id"]: {"title": section["title"], "description": section["description"], "position": section["position"]}
                    for section in source_sections
                }
                materials = [{
                    "section_id": material["section_id"],
                    "stored_file_id": material["stored_file_id"],
                    "title": material["title"],
                    "description": material["description"],
                    "kind": material["kind"],
                    "position": material["position"],
                    "copied_from_material_id": material["id"],
                } for material in source_materials]
                launch = self.repository.save_launch_copy({
                    **data.model_dump(exclude={"material_ids"}),
                    "module_id": source["module_id"],
                    "copied_from_launch_id": source["id"],
                }, sections, materials, source_design)
        except InvalidLaunchSemesterError:
            raise InvalidLaunchSemesterException() from None
        except LaunchMaterialNotFoundError:
            raise MaterialNotFoundInLaunchException() from None
        except LaunchMaterialNotCopyableError:
            raise MaterialNotCopyableException() from None
        except FileUnavailableError:
            raise FileUnavailableForCopyException()
        except IntegrityError:
            raise RelatedDataChangedException()

        if launch is None:
            raise LaunchNotFoundException()

        return {"success": True, **launch}
