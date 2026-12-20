from contextlib import contextmanager
from hashlib import sha256

from fastapi import Depends
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from core.database import get_db
from models.launches import Launch
from models.materials import Material
from models.modules import Module
from models.notes import Note
from models.stored_files import StoredFile


class FileInUseError(Exception):
    pass


class FileUnavailableError(Exception):
    pass


class MaterialFileNotFoundError(Exception):
    pass


class MaterialFilePendingDeletionError(Exception):
    pass


class StoredFileRepository:
    def __init__(self, db: Session = Depends(get_db)):
        self.db = db

    @contextmanager
    def cleanup_attempt(self):
        # Call only after the parent deletion/replacement has committed.
        # mark_file_for_deletion and delete_file commit their own durable phases.
        # End any remaining read/failed transaction, including locks on skipped
        # files, before the next attempt. Committed phases are not rolled back.
        try:
            yield
        finally:
            self.db.rollback()

    def lock_object(self, bucket: str, storage_key: str):
        if self.db.get_bind().dialect.name == 'postgresql':
            key = int.from_bytes(sha256(f'{bucket}\0{storage_key}'.encode()).digest()[:8], 'big', signed=True)
            self.db.execute(text('SELECT pg_advisory_xact_lock(:key)'), {'key': key})

    def get_object_for_cleanup(self, bucket: str, storage_key: str):
        # The caller starts a fresh READ COMMITTED transaction. Registration
        # uses the same advisory lock, including across an uncertain COMMIT.
        if (self.db.get_bind().dialect.name == 'postgresql'
                and self.db.connection().get_isolation_level() != 'READ COMMITTED'):
            raise FileUnavailableError('Cleanup requires READ COMMITTED')
        if self.db.get_bind().dialect.name == 'postgresql':
            self.db.execute(text("SET LOCAL lock_timeout = '5s'"))
            self.db.execute(text("SET LOCAL statement_timeout = '15s'"))
        self.lock_object(bucket, storage_key)
        files = self.db.scalars(select(StoredFile).where(
            StoredFile.bucket == bucket, StoredFile.storage_key == storage_key,
        ).with_for_update().execution_options(populate_existing=True)).all()
        if len(files) > 1:
            raise FileUnavailableError('Ambiguous object metadata')
        if not files:
            return None
        result = self._to_dict(files[0])
        result['used'] = self.is_file_used(result['id'])
        return result

    @staticmethod
    def _usage_count(db: Session, file_id: int) -> int:
        count = db.scalar(
            select(func.count(func.distinct(Material.launch_id)))
            .where(Material.stored_file_id == file_id)
        )
        return int(count or 0)

    @staticmethod
    def _to_dict(stored_file: StoredFile, usage_count: int = 0):
        return {
            "id": stored_file.id,
            "bucket": stored_file.bucket,
            "storage_key": stored_file.storage_key,
            "original_filename": stored_file.original_filename,
            "mime_type": stored_file.mime_type,
            "size_bytes": stored_file.size_bytes,
            "usage_count": usage_count,
            "uploaded_by_id": stored_file.uploaded_by_id,
            "deletion_pending": stored_file.deletion_pending,
            "indexing_status": stored_file.indexing_status,
            "indexing_error_code": stored_file.indexing_error_code,
            "indexed_at": stored_file.indexed_at,
            "created_at": stored_file.created_at,
        }

    def _serialize(self, stored_file: StoredFile):
        return self._to_dict(stored_file, self._usage_count(self.db, stored_file.id))

    def _get_owned_file(self, file_id: int, user_id: int):
        return self.db.scalar(
            select(StoredFile)
            .where(StoredFile.id == file_id, StoredFile.uploaded_by_id == user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    def lock_owned_file(self, file_id: int, user_id: int):
        return self._get_owned_file(file_id, user_id)

    def create_stored_file(self, file_data: dict):
        try:
            self.lock_object(file_data['bucket'], file_data['storage_key'])
            stored_file = StoredFile(**file_data)
            self.db.add(stored_file)
            self.db.flush()
            self.db.refresh(stored_file)
            result = self._to_dict(stored_file, 0)
            self.db.commit()
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return result

    def get_file_by_id(self, file_id: int, user_id: int):
        stored_file = self._get_owned_file(file_id, user_id)
        return self._serialize(stored_file) if stored_file is not None else None

    def get_all_files(self, user_id: int):
        files = self.db.scalars(
            select(StoredFile)
            .where(StoredFile.uploaded_by_id == user_id)
            .order_by(StoredFile.id)
        ).all()
        file_ids = [stored_file.id for stored_file in files]
        usage = {}
        if file_ids:
            usage = {
                file_id: int(count or 0)
                for file_id, count in self.db.execute(
                    select(Material.stored_file_id, func.count(func.distinct(Material.launch_id)))
                    .where(Material.stored_file_id.in_(file_ids))
                    .group_by(Material.stored_file_id)
                ).all()
            }
        return {
            stored_file.id: self._to_dict(stored_file, usage.get(stored_file.id, 0))
            for stored_file in files
        }

    def get_references(self, file_id: int):
        rows = self.db.execute(
            select(
                Module.id, Module.title,
                Launch.id, Launch.title,
                Material.id, Material.title,
            )
            .join(Launch, Material.launch_id == Launch.id)
            .join(Module, Launch.module_id == Module.id)
            .where(Material.stored_file_id == file_id)
            .order_by(Module.id, Launch.id, Material.id)
        ).all()
        return [
            {
                "module_id": module_id,
                "module_title": module_title,
                "launch_id": launch_id,
                "launch_title": launch_title,
                "material_id": material_id,
                "material_title": material_title,
            }
            for module_id, module_title, launch_id, launch_title, material_id, material_title in rows
        ]

    def is_file_used(self, file_id: int):
        return self.db.scalar(select(Material.id).where(Material.stored_file_id == file_id).limit(1)) is not None

    def lock_files(self, file_ids: list[int]):
        if not file_ids:
            return []
        return self.db.scalars(
            select(StoredFile)
            .where(StoredFile.id.in_(file_ids))
            .order_by(StoredFile.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()

    def mark_file_for_deletion(self, file_id: int, user_id: int):
        try:
            stored_file = self._get_owned_file(file_id, user_id)
            if stored_file is None:
                self.db.rollback()
                return None
            if self.is_file_used(file_id):
                raise FileInUseError

            stored_file.deletion_pending = True
            self.db.flush()
            result = self._serialize(stored_file)
            self.db.commit()
        except (SQLAlchemyError, FileInUseError):
            self.db.rollback()
            raise

        return result

    def cascade_mark_for_deletion(self, file_id: int, user_id: int):
        try:
            stored_file = self._get_owned_file(file_id, user_id)
            if stored_file is None:
                self.db.rollback()
                return None
            material_ids = list(self.db.scalars(
                select(Material.id).where(Material.stored_file_id == file_id)
            ).all())
            if material_ids:
                self.db.execute(
                    update(Note)
                    .where(Note.material_id.in_(material_ids))
                    .values(material_id=None)
                )
                self.db.execute(
                    delete(Material).where(Material.stored_file_id == file_id)
                )
            stored_file.deletion_pending = True
            self.db.flush()
            result = self._to_dict(stored_file, 0)
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise
        except SQLAlchemyError:
            self.db.rollback()
            raise

        return result

    def delete_file(self, file_id: int, user_id: int):
        try:
            stored_file = self._get_owned_file(file_id, user_id)
            if stored_file is None:
                self.db.rollback()
                return False
            if not stored_file.deletion_pending:
                raise FileUnavailableError
            if self.is_file_used(file_id):
                raise FileInUseError

            self.db.delete(stored_file)
            self.db.commit()
        except (SQLAlchemyError, FileInUseError, FileUnavailableError):
            self.db.rollback()
            raise

        return True
