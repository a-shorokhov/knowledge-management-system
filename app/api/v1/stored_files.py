from fastapi import APIRouter, Depends

from core.depends import get_current_user, get_indexing_service
from api.v1.openapi import error_responses
from services.indexing import IndexingService
from schemas.stored_files import DownloadResponse, StoredFileResponse
from services.stored_files import StoredFileService


router = APIRouter(tags=["stored-files"])


@router.post("/stored-files/{file_id}/reindex", response_model=StoredFileResponse, status_code=202,
             summary="Поставить файл в очередь индексации",
             description="Сбрасывает indexing_status в pending и очищает ошибку. 202 не гарантирует индексацию: worker обработает файл только при AI_ENABLED=true и наличии хотя бы одного material reference; иначе файл останется pending. Запрос не вызывает ИИ синхронно.",
             responses=error_responses(401, 404, 409))
def reindex_file(file_id: int, service: IndexingService = Depends(get_indexing_service),
                 current_user: dict = Depends(get_current_user)):
    return service.reindex(file_id, current_user["id"])


@router.get("/stored-files", response_model=dict[int, StoredFileResponse],
            summary="Физические файлы пользователя",
            description="Файлы, загруженные текущим пользователем, по возрастанию id.",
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


@router.delete("/stored-files/{file_id}",
               summary="Удалить физический файл",
               description="Двухфазное удаление: deletion_pending, удаление объекта S3, удаление записи. Файл, используемый материалами, удалить нельзя; при сбое повторный DELETE завершает очистку.",
               responses=error_responses(401, 404, 409, 503))
def delete_file(
    file_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_file(file_id, current_user["id"])

    return result
