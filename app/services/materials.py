import logging

from fastapi import Depends
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from core.exceptions import (
    CrossModuleCopyException,
    FileDeletionPendingException,
    FileNotFoundException,
    FileUnavailableForCopyException,
    LaunchNotFoundException,
    MaterialDeletionFailedException,
    MaterialNotFoundException,
    MaterialSaveFailedException,
    MaterialSectionHasNotesException,
    RelatedDataChangedException,
    SameLaunchCopyException,
    SectionNotFoundInLaunchException,
    SectionNotFoundInTargetLaunchException,
)
from repositories.launches import LaunchRepository
from repositories.materials import MaterialRepository
from repositories.notes import NoteRepository
from repositories.sections import SectionRepository
from repositories.stored_files import (
    FileUnavailableError,
    MaterialFileNotFoundError,
    MaterialFilePendingDeletionError,
)
from schemas.materials import CopyMaterialRequest, MaterialCreateRequest, UpdateMaterialRequest


logger = logging.getLogger(__name__)


class MaterialService:
    def __init__(
        self,
        repository: MaterialRepository = Depends(),
        launches: LaunchRepository = Depends(),
        sections: SectionRepository = Depends(),
        notes: NoteRepository = Depends(),
    ):
        self.repository = repository
        self.launches = launches
        self.sections = sections
        self.notes = notes

    def create_material(self, launch_id: int, user_id: int, data: MaterialCreateRequest):
        if self.launches.get_launch_by_id(launch_id, user_id) is None:
            raise LaunchNotFoundException()

        if data.section_id is not None:
            section = self.sections.get_section_by_id(data.section_id, user_id)
            if section is None or section["launch_id"] != launch_id:
                raise SectionNotFoundInLaunchException()

        try:
            material = self.repository.create_material(
                launch_id, user_id, data.model_dump())
        except MaterialFileNotFoundError:
            raise FileNotFoundException() from None
        except MaterialFilePendingDeletionError:
            raise FileDeletionPendingException() from None
        except SQLAlchemyError:
            logger.exception("Ошибка сохранения материала в БД")
            raise MaterialSaveFailedException() from None

        return {"success": True, **material}

    def get_all_materials(self, launch_id: int, user_id: int):
        if self.launches.get_launch_by_id(launch_id, user_id) is None:
            raise LaunchNotFoundException()

        return {"success": True, "data": self.repository.get_all_materials(launch_id, user_id)}

    def get_material_by_id(self, material_id: int, user_id: int):
        material = self.repository.get_material_by_id(material_id, user_id)
        if material is None:
            raise MaterialNotFoundException()

        return {"success": True, **material}

    def edit_material(self, material_id: int, user_id: int, data: UpdateMaterialRequest):
        changes = data.model_dump(exclude_unset=True)
        try:
            with self.repository.transaction():
                material = self.repository.lock_material(material_id, user_id)
                if material is None:
                    raise MaterialNotFoundException()
                if "stored_file_id" in changes:
                    self.repository.lock_stored_file(changes["stored_file_id"], user_id)
                if data.section_id is not None:
                    section = self.sections.get_section_by_id(data.section_id, user_id)
                    if section is None or section["launch_id"] != material["launch_id"]:
                        raise SectionNotFoundInLaunchException()
                if "section_id" in changes and changes["section_id"] != material["section_id"]:
                    section_ids = self.notes.get_material_section_ids(material_id)
                    if any(section_id != changes["section_id"] for section_id in section_ids):
                        raise MaterialSectionHasNotesException()
                material = self.repository.edit_material(material_id, user_id, changes)
        except MaterialFileNotFoundError:
            raise FileNotFoundException() from None
        except MaterialFilePendingDeletionError:
            raise FileDeletionPendingException() from None
        except IntegrityError:
            raise RelatedDataChangedException() from None
        return {"success": True, **material}

    def copy_material(self, material_id: int, user_id: int, data: CopyMaterialRequest):
        material = self.repository.get_material_by_id(material_id, user_id)
        if material is None:
            raise MaterialNotFoundException()

        source = self.launches.get_launch_by_id(material["launch_id"], user_id)
        target = self.launches.get_launch_by_id(data.launch_id, user_id)
        if source is None or target is None:
            raise LaunchNotFoundException()
        if source["module_id"] != target["module_id"]:
            raise CrossModuleCopyException()
        if source["id"] == target["id"]:
            raise SameLaunchCopyException()

        if data.section_id is not None:
            section = self.sections.get_section_by_id(data.section_id, user_id)
            if section is None or section["launch_id"] != target["id"]:
                raise SectionNotFoundInTargetLaunchException()

        try:
            copy = self.repository.copy_material(material_id, user_id, data.model_dump())
        except FileUnavailableError:
            raise FileUnavailableForCopyException()
        except IntegrityError:
            raise RelatedDataChangedException()

        if copy is None:
            raise MaterialNotFoundException()

        return {"success": True, **copy}

    def delete_material(self, material_id: int, user_id: int):
        try:
            material = self.repository.delete_material(material_id, user_id)
        except IntegrityError:
            raise RelatedDataChangedException()
        except SQLAlchemyError:
            logger.exception("Ошибка удаления материала из БД")
            raise MaterialDeletionFailedException()

        if material is None:
            raise MaterialNotFoundException()

        return {"success": True, "message": "Материал удалён"}
