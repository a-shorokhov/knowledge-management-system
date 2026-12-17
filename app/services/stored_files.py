import logging
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import Depends
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from core.exceptions import (
    DownloadUrlFailedException,
    EmptyFileException,
    FileDeletionConflictException,
    FileDeletionPendingException,
    FileDeletionStartFailedException,
    FileExtensionMismatchException,
    FileInUseException,
    FileJournalUnavailableException,
    FileNotFoundException,
    FileRecordDeletionPendingException,
    FileStorageNotConfiguredException,
    FileTooLargeException,
    FileUploadFailedException,
    FilenameTooLongException,
    InvalidFileContentException,
    InvalidFilenameException,
    MaterialNotFoundException,
    RelatedDataChangedException,
    StorageDeletionPendingException,
    StoredObjectNotFoundException,
    UnsupportedFileTypeException,
)
from adapters.file_storage.base import FileStorageAdapter, FileStorageError, StoredFileNotFound
from adapters.file_cleanup_journal import FileCleanupJournal, JournalError
from core.config import settings
from core.depends import get_file_cleanup_journal, get_file_storage
from repositories.materials import MaterialRepository
from repositories.stored_files import (
    FileInUseError,
    FileUnavailableError,
    StoredFileRepository,
)
from schemas.materials import MaterialUpload
from schemas.stored_files import StoredFileDeletionRequest
from services.file_validation import is_valid_file_content


logger = logging.getLogger(__name__)
DOWNLOAD_LIFETIME = 3600
MAX_FILE_SIZE = 26_214_400
ALLOWED_MATERIAL_TYPES = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "text/plain": "txt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "text/csv": "csv",
}


class StoredFileService:
    def __init__(
        self,
        repository: StoredFileRepository = Depends(),
        materials: MaterialRepository = Depends(),
        storage: FileStorageAdapter = Depends(get_file_storage),
        journal: FileCleanupJournal = Depends(get_file_cleanup_journal),
    ):
        self.repository = repository
        self.materials = materials
        self.storage = storage
        self.journal = journal

    def _rollback_quietly(self):
        try:
            self.repository.db.rollback()
        except SQLAlchemyError:
            pass

    def _has_journal(self):
        return (
            self.journal is not None
            and callable(getattr(self.journal, 'create_deletion', None))
            and callable(getattr(self.journal, 'find_deletion_ids', None))
        )

    @contextmanager
    def _upload_file(self, user_id: int, file: MaterialUpload):
        extension = ALLOWED_MATERIAL_TYPES.get(file.content_type)

        if extension is None:
            raise UnsupportedFileTypeException()

        filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]

        if (
            not filename.strip()
            or filename in {".", ".."}
            or len(filename) > 255
            or any(ord(character) < 32 or ord(character) == 127 for character in filename)
        ):
            raise InvalidFilenameException()

        filename_extension = Path(filename).suffix.lower().lstrip(".")
        if filename_extension == "jpeg":
            filename_extension = "jpg"
        if filename_extension != extension:
            raise FileExtensionMismatchException()

        if file.size is not None and file.size > MAX_FILE_SIZE:
            raise FileTooLargeException()

        data = file.file.read(MAX_FILE_SIZE + 1)

        if not data:
            raise EmptyFileException()

        if len(data) > MAX_FILE_SIZE:
            raise FileTooLargeException()

        if not is_valid_file_content(data, extension):
            raise InvalidFileContentException()

        key = f"materials/{uuid4().hex}/{filename}"

        if len(key.encode("utf-8")) > 1024:
            raise FilenameTooLongException()

        try:
            with self.journal.create(settings.S3_BUCKET, key) as job:
                try:
                    self.storage.upload_file(key, data, file.content_type)
                except FileStorageError:
                    job.update(state='upload_uncertain', last_error_code='upload_failed')
                    logger.error("Ошибка загрузки материала в S3; задание %s сохранено", job.data['id'])
                    raise FileUploadFailedException() from None
                job.update(state='uploaded')
                yield {
                    "bucket": settings.S3_BUCKET,
                    "storage_key": key,
                    "original_filename": filename,
                    "mime_type": file.content_type,
                    "size_bytes": len(data),
                    "uploaded_by_id": user_id,
                }, job
                try:
                    job.complete()
                except JournalError:
                    # Registration succeeded. A stale job will find the live
                    # metadata and finish without deleting the object.
                    logger.error("Не удалось завершить задание %s", job.data['id'])
        except JournalError:
            logger.error("Журнал восстановления файлов недоступен")
            raise FileJournalUnavailableException() from None

    def _remove_uploaded_file(self, job):
        try:
            from services.file_cleanup import FileCleanupService
            result = FileCleanupService(
                self.repository, self.storage, settings.S3_BUCKET, self.journal,
            ).process(job)
            if result == 'deferred':
                logger.warning("Компенсационная очистка отложена: %s", job.data['id'])
        except JournalError:
            logger.error("Задание компенсационной очистки сохранено: %s", job.data['id'])

    def create_stored_file(self, file: MaterialUpload, user_id: int):
        with self._upload_file(user_id, file) as (file_data, job):
            try:
                stored_file = self.repository.create_stored_file(file_data)
            except SQLAlchemyError:
                logger.exception("Ошибка сохранения файла в БД")
                self._remove_uploaded_file(job)
                raise FileUploadFailedException() from None

        return {"success": True, **stored_file}

    def get_all_files(self, user_id: int):
        return {"success": True, "data": self.repository.get_all_files(user_id)}

    def get_file_by_id(self, file_id: int, user_id: int):
        stored_file = self.repository.get_file_by_id(file_id, user_id)
        if stored_file is None:
            raise FileNotFoundException()

        return {"success": True, **stored_file}

    def get_references(self, file_id: int, user_id: int):
        stored_file = self.repository.get_file_by_id(file_id, user_id)
        if stored_file is None:
            raise FileNotFoundException()

        return {"success": True, "data": self.repository.get_references(file_id)}

    def get_download_url(self, file_id: int, user_id: int):
        stored_file = self.repository.get_file_by_id(file_id, user_id)
        if stored_file is None:
            raise FileNotFoundException()
        if stored_file["deletion_pending"]:
            raise FileDeletionPendingException()
        if stored_file["bucket"] != settings.S3_BUCKET:
            raise FileStorageNotConfiguredException()

        try:
            url = self.storage.get_download_url(stored_file["storage_key"], DOWNLOAD_LIFETIME)
        except StoredFileNotFound:
            raise StoredObjectNotFoundException()
        except FileStorageError:
            logger.exception("Ошибка получения ссылки на файл")
            raise DownloadUrlFailedException()

        return {"success": True, "url": url, "expires_in": DOWNLOAD_LIFETIME}

    def get_material_download_url(self, material_id: int, user_id: int):
        material = self.materials.get_material_by_id(material_id, user_id)
        if material is None:
            raise MaterialNotFoundException()

        return self.get_download_url(material["stored_file_id"], user_id)

    def _find_deletion_jobs(self, bucket: str, storage_key: str):
        if not self._has_journal():
            return []
        try:
            ids = self.journal.find_deletion_ids(bucket, storage_key)
        except JournalError:
            logger.error("Журнал восстановления файлов недоступен")
            return []
        jobs = []
        for job_id in ids:
            try:
                jobs.append(self.journal.load(job_id))
            except JournalError:
                continue
        return jobs

    def _get_or_create_deletion_job(self, bucket: str, storage_key: str):
        if not self._has_journal():
            return None
        try:
            jobs = self._find_deletion_jobs(bucket, storage_key)
            if jobs:
                return jobs[0]
            return self.journal.create_deletion(bucket, storage_key)
        except JournalError:
            logger.error("Журнал восстановления файлов недоступен")
            return None

    def _update_job(self, job, code: str):
        if job is None:
            return
        try:
            job.update(last_error_code=code)
        except JournalError:
            logger.error("Не удалось обновить задание очистки: %s", job.data.get('id'))

    def _complete_deletion_jobs(self, bucket: str, storage_key: str, current=None):
        jobs = []
        if current is not None:
            jobs.append(current)
        jobs.extend(self._find_deletion_jobs(bucket, storage_key))
        seen = set()
        for job in jobs:
            job_id = job.data.get('id')
            if job_id in seen:
                continue
            seen.add(job_id)
            try:
                job.complete()
            except JournalError:
                logger.error("Не удалось завершить задание %s", job_id)

    def _finish_deletion(self, stored_file: dict, user_id: int):
        bucket = stored_file["bucket"]
        storage_key = stored_file["storage_key"]
        job = self._get_or_create_deletion_job(bucket, storage_key)

        try:
            self.storage.delete_file(storage_key)
        except FileStorageError:
            logger.exception("Ошибка удаления файла из S3")
            self._update_job(job, 'storage_deletion_failed')
            raise StorageDeletionPendingException() from None

        try:
            self.repository.delete_file(stored_file["id"], user_id)
        except (IntegrityError, FileInUseError, FileUnavailableError):
            self._rollback_quietly()
            self._update_job(job, 'file_deletion_conflict')
            raise FileDeletionConflictException() from None
        except SQLAlchemyError:
            logger.exception("Ошибка завершения удаления файла в БД")
            self._rollback_quietly()
            self._update_job(job, 'record_deletion_failed')
            raise FileRecordDeletionPendingException() from None

        self._complete_deletion_jobs(bucket, storage_key, job)
        return {"success": True, "message": "Файл удалён из хранилища и базы данных"}

    def delete_file(self, file_id: int, user_id: int):
        try:
            stored_file = self.repository.get_file_by_id(file_id, user_id)
        except SQLAlchemyError:
            self._rollback_quietly()
            logger.exception("Ошибка чтения файла перед удалением")
            raise FileDeletionStartFailedException() from None
        if stored_file is None:
            self._rollback_quietly()
            raise FileNotFoundException()
        if stored_file["bucket"] != settings.S3_BUCKET:
            self._rollback_quietly()
            raise FileStorageNotConfiguredException()

        try:
            stored_file = self.repository.mark_file_for_deletion(file_id, user_id)
        except FileInUseError:
            raise FileInUseException() from None
        except SQLAlchemyError:
            logger.exception("Ошибка сохранения намерения удалить файл")
            raise FileDeletionStartFailedException() from None

        if stored_file is None:
            raise FileNotFoundException()

        return self._finish_deletion(stored_file, user_id)

    def delete_file_cascade(self, file_id: int, user_id: int, data: StoredFileDeletionRequest):
        try:
            stored_file = self.repository.get_file_by_id(file_id, user_id)
        except SQLAlchemyError:
            self._rollback_quietly()
            logger.exception("Ошибка чтения файла перед удалением")
            raise FileDeletionStartFailedException() from None
        if stored_file is None:
            self._rollback_quietly()
            raise FileNotFoundException()
        if stored_file["bucket"] != settings.S3_BUCKET:
            self._rollback_quietly()
            raise FileStorageNotConfiguredException()

        try:
            stored_file = self.repository.cascade_mark_for_deletion(file_id, user_id)
        except IntegrityError:
            raise RelatedDataChangedException() from None
        except SQLAlchemyError:
            logger.exception("Ошибка сохранения намерения удалить файл")
            raise FileDeletionStartFailedException() from None

        if stored_file is None:
            raise FileNotFoundException()

        return self._finish_deletion(stored_file, user_id)
