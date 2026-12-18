from fastapi import APIRouter, Depends

from contract_models.models import DeleteMessageResponse
from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.materials import (
    CopyMaterialRequest,
    MaterialCreateRequest,
    MaterialResponse,
    UpdateMaterialRequest,
)
from schemas.stored_files import DownloadResponse
from services.materials import MaterialService
from services.stored_files import StoredFileService


router = APIRouter(tags=["materials"])


@router.post("/launches/{launch_id}/materials", status_code=201, response_model=MaterialResponse,
             summary="Создать материал",
             description="Создаёт материал по существующему stored_file_id из библиотеки пользователя без повторной загрузки в S3. Раздел section_id, если задан, должен принадлежать этому запуску. Файл с deletion_pending прикрепить нельзя (409 FILE_DELETION_PENDING).",
             responses=body_responses(400, 401, 404, 409, 503))
def create_material(
    launch_id: int,
    data: MaterialCreateRequest,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.create_material(launch_id, current_user["id"], data)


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
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title/kind/position/stored_file_id не могут быть null; description и section_id можно очистить null. Замена stored_file_id переключает материал на другой файл библиотеки; прежний файл остаётся в библиотеке.",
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


@router.delete("/materials/{material_id}", response_model=DeleteMessageResponse,
               summary="Удалить материал",
               description="Удаляет материал. Физический файл остаётся в библиотеке пользователя и автоматически не удаляется. Заметки сохраняются: material_id устанавливается в null, section_id остаётся, если раздел существует.",
               responses=error_responses(401, 404, 409, 503))
def delete_material(
    material_id: int,
    service: MaterialService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_material(material_id, current_user["id"])

    return result
