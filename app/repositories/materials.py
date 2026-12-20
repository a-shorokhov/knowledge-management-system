from fastapi import Depends
from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from core.database import get_db
from models.launches import Launch
from models.materials import Material
from models.modules import Module
from models.notes import Note
from models.stored_files import StoredFile
from repositories.stored_files import (
    FileUnavailableError,
    MaterialFileNotFoundError,
    MaterialFilePendingDeletionError,
    StoredFileRepository,
)
from repositories.launches import lock_launches
from repositories.transactions import transaction


class MaterialRepository:
    def __init__(self, db: Session = Depends(get_db)):
        self.db = db

    def _to_dict(self, material: Material, stored_file: StoredFile | None = None):
        if stored_file is None:
            stored_file = self.db.get(StoredFile, material.stored_file_id)
        file_summary = {
            "id": stored_file.id,
            "original_filename": stored_file.original_filename,
            "mime_type": stored_file.mime_type,
            "size_bytes": stored_file.size_bytes,
        }
        return {
            "id": material.id,
            "launch_id": material.launch_id,
            "section_id": material.section_id,
            "stored_file_id": material.stored_file_id,
            "file": file_summary,
            "title": material.title,
            "description": material.description,
            "kind": material.kind,
            "position": material.position,
            "copied_from_material_id": material.copied_from_material_id,
            "created_at": material.created_at,
            "updated_at": material.updated_at,
        }

    def _get_owned_material(self, material_id: int, user_id: int):
        return self.db.scalar(
            select(Material)
            .join(Launch, Material.launch_id == Launch.id)
            .join(Module, Launch.module_id == Module.id)
            .where(Material.id == material_id, Module.owner_id == user_id)
            .execution_options(populate_existing=True)
        )

    def lock_stored_file(self, file_id: int, user_id: int):
        stored_file = StoredFileRepository(self.db).lock_owned_file(file_id, user_id)
        if stored_file is None:
            raise MaterialFileNotFoundError()
        if stored_file.deletion_pending:
            raise MaterialFilePendingDeletionError()
        return stored_file

    def create_material(self, launch_id: int, user_id: int, data: dict):
        try:
            stored_file = self.lock_stored_file(data['stored_file_id'], user_id)
            if not lock_launches(self.db, [launch_id]):
                raise MaterialFileNotFoundError()
            material = Material(launch_id=launch_id, **data)
            self.db.add(material)
            self.db.flush()
            self.db.refresh(material)
            result = self._to_dict(material, stored_file)
            self.db.commit()
        except (MaterialFileNotFoundError, MaterialFilePendingDeletionError):
            self.db.rollback()
            raise
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return result

    def get_all_materials(self, launch_id: int, user_id: int):
        materials = self.db.scalars(
            select(Material)
            .join(Launch, Material.launch_id == Launch.id)
            .join(Module, Launch.module_id == Module.id)
            .where(Material.launch_id == launch_id, Module.owner_id == user_id)
            .order_by(Material.position, Material.id)
        ).all()
        return {material.id: self._to_dict(material) for material in materials}

    def get_material_by_id(self, material_id: int, user_id: int):
        material = self._get_owned_material(material_id, user_id)
        return self._to_dict(material) if material is not None else None

    def transaction(self):
        return transaction(self.db)

    def lock_material(self, material_id: int, user_id: int):
        material = self._get_owned_material(material_id, user_id)
        if material is None or not lock_launches(self.db, [material.launch_id]):
            return None
        self.db.refresh(material, with_for_update=True)
        return self._to_dict(material)

    def edit_material(self, material_id: int, user_id: int, data: dict):
        material = self._get_owned_material(material_id, user_id)
        if material is None:
            return None
        for key, value in data.items():
            setattr(material, key, value)
        self.db.flush()
        self.db.refresh(material)
        return self._to_dict(material)

    def copy_material(self, material_id: int, user_id: int, data: dict):
        source = self._get_owned_material(material_id, user_id)
        if source is None:
            return None

        try:
            launch_ids = sorted({source.launch_id, data["launch_id"]})
            if len(lock_launches(self.db, launch_ids)) != len(launch_ids):
                self.db.rollback()
                return None
            source = self._get_owned_material(material_id, user_id)
            if source is None:
                self.db.rollback()
                return None
            stored_file = StoredFileRepository(self.db).lock_owned_file(source.stored_file_id, user_id)
            if stored_file is None:
                raise FileUnavailableError
            if stored_file.deletion_pending:
                raise FileUnavailableError
            material = Material(
                stored_file_id=source.stored_file_id,
                title=source.title,
                description=source.description,
                kind=source.kind,
                copied_from_material_id=source.id,
                **data,
            )
            self.db.add(material)
            self.db.flush()
            self.db.refresh(material)
            result = self._to_dict(material, stored_file)
            self.db.commit()
        except (SQLAlchemyError, FileUnavailableError):
            self.db.rollback()
            raise

        return result

    def delete_material(self, material_id: int, user_id: int):
        material = self._get_owned_material(material_id, user_id)
        if material is None:
            return None

        try:
            lock_launches(self.db, [material.launch_id])
            self.db.refresh(material, with_for_update=True)
            result = self._to_dict(material)
            self.db.execute(
                update(Note)
                .where(Note.material_id == material.id)
                .values(material_id=None)
            )
            self.db.delete(material)
            self.db.flush()
            self.db.commit()
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return result
