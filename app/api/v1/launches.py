from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.launches import CreateLaunchRequest, LaunchCopyRequest, UpdateLaunchRequest, LaunchResponse, PreviousLaunchContextResponse
from services.launches import LaunchService


router = APIRouter(tags=["launches"])


@router.post("/modules/{module_id}/launches", status_code=201, response_model=LaunchResponse,
             summary="Создать запуск модуля",
             description="Создаёт запуск и пустую форму версии 1. title, year и semester обязательны; year 1000-9999, semester spring-YYYY или autumn-YYYY с тем же годом; несовпадение — 422 INVALID_LAUNCH_SEMESTER. Если заданы обе даты, ends_on не может быть раньше starts_on.",
             responses=body_responses(401, 404, 409, 422))
def create_launch(
    module_id: int,
    data: CreateLaunchRequest,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.create_launch(module_id, current_user["id"], data)

    return result


@router.get("/modules/{module_id}/launches", response_model=dict[int, LaunchResponse],
            summary="Запуски модуля",
            description="Запуски модуля по возрастанию id.",
            responses=error_responses(401, 404))
def get_launches(
    module_id: int,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_launches(module_id, current_user["id"])

    return result["data"]


@router.get("/launches/{launch_id}", response_model=LaunchResponse,
            summary="Запуск по id",
            description="Только владелец модуля.",
            responses=error_responses(401, 404))
def get_launch_by_id(
    launch_id: int,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_launch_by_id(launch_id, current_user["id"])

    return result


@router.patch("/launches/{launch_id}", response_model=LaunchResponse,
              summary="Изменить запуск",
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title/description/year/semester/status не могут быть null; даты, participant_count и changes_* можно очистить null. Год и семестр проверяются по итоговой карточке: 422 INVALID_LAUNCH_SEMESTER или INVALID_LAUNCH_DATES.",
              responses=body_responses(401, 404, 409, 422))
def update_launch(
    launch_id: int,
    data: UpdateLaunchRequest,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.edit_launch(launch_id, current_user["id"], data)

    return result


@router.delete("/launches/{launch_id}",
               summary="Удалить запуск",
               description="Каскадно удаляет запуск и его содержимое, включая заметки запуска. Физические stored files не удаляются автоматически и остаются в библиотеке пользователя.",
               responses=error_responses(401, 404, 409, 503))
def delete_launch(
    launch_id: int,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_launch(launch_id, current_user["id"])

    return result


@router.post("/launches/{launch_id}/copy", status_code=201, response_model=LaunchResponse,
             summary="Скопировать запуск",
             description="Тело — LaunchCopyRequest: поля создания запуска плюс необязательный material_ids. Всегда копируются разделы и форма v1. Без material_ids копируются все материалы source, кроме feedback; с material_ids копируются ровно выбранные материалы source (пустой массив — ни одного). stored_file_id переиспользуются без S3-операций.",
             responses=body_responses(400, 401, 404, 409, 422))
def copy_launch(
    launch_id: int,
    data: LaunchCopyRequest,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.copy_launch(launch_id, current_user["id"], data)

    return result


@router.get("/launches/{launch_id}/previous-context", response_model=PreviousLaunchContextResponse,
            response_model_exclude_unset=True,
            summary="Контекст исходного запуска",
            description="Возвращает source_launch, design, notes и reflection для copied_from_launch_id. Источник должен быть доступен владельцу и относиться к тому же модулю; иначе поля null/пустые. GET не изменяет БД и не ищет последний запуск.",
            responses=error_responses(401, 404))
def get_previous_context(
    launch_id: int,
    service: LaunchService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.get_previous_context(launch_id, current_user["id"])
