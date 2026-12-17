from typing import Annotated

from fastapi import APIRouter, Depends, Form

from contract_models.models import DeleteMessageResponse
from core.depends import get_current_user, get_indexing_service
from api.v1.openapi import MULTIPART_FILE_ENCODING, UPLOAD_400, error_responses
from schemas.materials import MaterialUpload
from schemas.stored_files import (
    DownloadResponse,
    StoredFileDeletionRequest,
    StoredFileReference,
    StoredFileResponse,
    StoredFileUploadForm,
)
from services.indexing import IndexingService
from services.stored_files import StoredFileService


router = APIRouter(tags=["stored-files"])


@router.post("/stored-files", response_model=StoredFileResponse, status_code=201,
             summary="Загрузить физический файл в библиотеку",
             description="multipart/form-data с одним обязательным полем file. Content-Type части file должен быть одним из разрешённых MIME; расширение должно соответствовать MIME, содержимое проверяется по сигнатуре. Максимальный размер — 25 МБ. Файл кладётся в S3 и регистрируется в библиотеке пользователя независимо от материалов; индексация асинхронная и выполняется только при AI_ENABLED=true и наличии хотя бы одного material reference.",
             responses={**error_responses(401, 413, 503), **UPLOAD_400},
             openapi_extra=MULTIPART_FILE_ENCODING)
async def create_stored_file(
    payload: Annotated[StoredFileUploadForm, Form()],
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    upload = MaterialUpload(
        payload.file.file, payload.file.filename, payload.file.content_type, payload.file.size)
    return service.create_stored_file(upload, current_user["id"])


@router.post("/stored-files/{file_id}/reindex", response_model=StoredFileResponse, status_code=202,
             summary="Поставить файл в очередь индексации",
             description="Сбрасывает indexing_status в pending и очищает ошибку. 202 не гарантирует индексацию: worker обработает файл только при AI_ENABLED=true и наличии хотя бы одного material reference; иначе файл останется pending. Запрос не вызывает ИИ синхронно.",
             responses=error_responses(401, 404, 409))
def reindex_file(file_id: int, service: IndexingService = Depends(get_indexing_service),
                 current_user: dict = Depends(get_current_user)):
    return service.reindex(file_id, current_user["id"])


@router.get("/stored-files", response_model=dict[int, StoredFileResponse],
            summary="Физические файлы пользователя",
            description="Файлы библиотеки текущего пользователя по возрастанию id. usage_count — число различных запусков, материалы которых ссылаются на файл.",
            responses=error_responses(401))
def get_files(
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_files(current_user["id"])

    return result["data"]


@router.get("/stored-files/{file_id}", response_model=StoredFileResponse,
            summary="Физический файл по id",
            description="Только загрузивший пользователь.",
            responses=error_responses(401, 404))
def get_file_by_id(
    file_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_file_by_id(file_id, current_user["id"])

    return result


@router.get("/stored-files/{file_id}/references", response_model=list[StoredFileReference],
            summary="Где используется файл",
            description="Только владелец файла. Возвращает список всех материалов, ссылающихся на stored file, по возрастанию module_id, launch_id и material_id.",
            responses=error_responses(401, 404))
def list_stored_file_references(
    file_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_references(file_id, current_user["id"])

    return result["data"]


@router.post("/stored-files/{file_id}/deletions", response_model=DeleteMessageResponse,
             summary="Каскадно удалить файл и ссылающиеся материалы",
             description="Явное каскадное удаление: удаляет stored file, все материалы, ссылающиеся на него, и объект S3 с durable cleanup. Тело обязано содержать include_referencing_materials=true. Заметки сохраняются: material_id устанавливается в null, section_id сохраняется, если раздел не удалён. Обычный DELETE при наличии ссылок возвращает 409 FILE_IN_USE.",
             responses=error_responses(401, 404, 409, 503))
def create_stored_file_deletion(
    file_id: int,
    data: StoredFileDeletionRequest,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.delete_file_cascade(file_id, current_user["id"], data)


@router.get("/stored-files/{file_id}/download", response_model=DownloadResponse,
            summary="Ссылка на скачивание файла",
            description="Проверяет владельца, deletion_pending и bucket, затем возвращает presigned URL на 3600 секунд.",
            responses=error_responses(401, 404, 409, 503))
def download_file(
    file_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_download_url(file_id, current_user["id"])

    return result


@router.delete("/stored-files/{file_id}", response_model=DeleteMessageResponse,
               summary="Удалить физический файл",
               description="Двухфазное удаление: deletion_pending, удаление объекта S3, удаление записи. Файл, используемый материалами, удалить нельзя (409 FILE_IN_USE); для каскадного удаления используйте POST /stored-files/{file_id}/deletions. При сбое повторный DELETE завершает очистку.",
               responses=error_responses(401, 404, 409, 503))
def delete_file(
    file_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_file(file_id, current_user["id"])

    return result
