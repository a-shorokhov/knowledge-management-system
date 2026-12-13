from fastapi import APIRouter, Depends, File, Form, UploadFile

from core.depends import get_current_user
from api.v1.openapi import MULTIPART_FILE_ENCODING, UPLOAD_400, body_responses, error_responses
from models.enums import MaterialKind
from schemas.materials import CopyMaterialRequest, MaterialResponse, MaterialUpload, UpdateMaterialRequest
from schemas.stored_files import DownloadResponse
from services.materials import MaterialService
from services.stored_files import StoredFileService


router = APIRouter(tags=["materials"])


@router.post("/launches/{launch_id}/materials", status_code=201, response_model=MaterialResponse,
             summary="Загрузить материал",
             description="multipart/form-data. Content-Type части file должен быть одним из разрешённых MIME (не Content-Type всего multipart). Расширение должно соответствовать MIME, размер до 5 МиБ, содержимое проверяется по сигнатуре. Файл кладётся в S3; индексация асинхронная и выполняется worker-ом только при AI_ENABLED=true, до этого indexing_status=pending.",
             responses={**error_responses(401, 404, 413, 503), **UPLOAD_400},
             openapi_extra=MULTIPART_FILE_ENCODING)
def create_material(
    launch_id: int,
    title: str = Form(min_length=1, max_length=255),
    description: str | None = Form(default=None),
    file: UploadFile = File(),
    section_id: int | None = Form(default=None, ge=1),
    kind: MaterialKind = Form(default=MaterialKind.other),
    position: int = Form(default=0, ge=0),
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    upload = MaterialUpload(file.file, file.filename, file.content_type, file.size)
    result = service.create_material(launch_id, current_user["id"], title, description, upload, section_id, kind, position)

    return result


@router.get("/launches/{launch_id}/materials", response_model=dict[int, MaterialResponse],
            summary="Материалы запуска",
            description="Материалы запуска по возрастанию position, затем id.",
            responses=error_responses(401, 404))
def get_materials(
    launch_id: int,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_materials(launch_id, current_user["id"])

    return result["data"]


@router.get("/materials/{material_id}", response_model=MaterialResponse,
            summary="Материал по id",
            description="Только владелец модуля.",
            responses=error_responses(401, 404))
def get_material_by_id(
    material_id: int,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_material_by_id(material_id, current_user["id"])

    return result


@router.patch("/materials/{material_id}", response_model=MaterialResponse,
              summary="Изменить материал",
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title/kind/position не могут быть null; description и section_id можно очистить null.",
              responses=body_responses(401, 404, 409))
def update_material(
    material_id: int,
    data: UpdateMaterialRequest,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.edit_material(material_id, current_user["id"], data)

    return result


@router.post("/materials/{material_id}/copy", status_code=201, response_model=MaterialResponse,
             summary="Скопировать материал",
             description="Копирует материал в другой запуск того же модуля, переиспользуя stored_file_id. section_id должен принадлежать целевому запуску; копия получает copied_from_material_id.",
             responses=body_responses(400, 401, 404, 409))
def copy_material(
    material_id: int,
    data: CopyMaterialRequest,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.copy_material(material_id, current_user["id"], data)

    return result


@router.put("/materials/{material_id}/file", response_model=MaterialResponse,
            summary="Заменить файл материала",
            description="multipart/form-data с одним полем file. Content-Type части file должен быть одним из разрешённых MIME (не Content-Type всего multipart). Новый объект загружается в S3, материал переключается, старый файл удаляется, если не используется. Индексация выполняется worker-ом только при AI_ENABLED=true. При сбое очистки материал уже обновлён, ответ 503 содержит file_id.",
            responses={**error_responses(401, 404, 413, 503), **UPLOAD_400},
            openapi_extra=MULTIPART_FILE_ENCODING)
def replace_file(
    material_id: int,
    file: UploadFile = File(),
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    upload = MaterialUpload(file.file, file.filename, file.content_type, file.size)
    result = service.replace_file(material_id, current_user["id"], upload)

    return result


@router.get("/materials/{material_id}/download", response_model=DownloadResponse,
            summary="Ссылка на скачивание материала",
            description="Проверяет владельца, bucket и deletion_pending, делает HEAD в S3 и возвращает presigned URL на 3600 секунд.",
            responses=error_responses(401, 404, 409, 503))
def download_material(
    material_id: int,
    service: StoredFileService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_material_download_url(material_id, current_user["id"])

    return result


@router.delete("/materials/{material_id}",
               summary="Удалить материал",
               description="Удаляет материал; файл удаляется из S3 и БД, если на него больше не ссылаются. При сбое очистки материал уже удалён, ответ 503 содержит file_id.",
               responses=error_responses(401, 404, 409, 503))
def delete_material(
    material_id: int,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_material(material_id, current_user["id"])

    return result
