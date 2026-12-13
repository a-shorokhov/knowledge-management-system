from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.modules import CreateModuleRequest, UpdateModuleRequest, ModuleResponse
from services.modules import ModuleService


router = APIRouter(tags=["modules"])


@router.post("/modules", status_code=201, response_model=ModuleResponse,
             summary="Создать модуль",
             description="Модуль принадлежит текущему пользователю. description обязателен и может быть пустой строкой.",
             responses=body_responses(401, 409))
def create_module(
    data: CreateModuleRequest,
    service: ModuleService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.create_module(current_user["id"], data)

    return result


@router.get("/modules", response_model=dict[int, ModuleResponse],
            summary="Модули пользователя",
            description="Модули текущего пользователя по возрастанию id.",
            responses=error_responses(401))
def get_modules(
    service: ModuleService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_modules(current_user["id"])

    return result["data"]


@router.get("/modules/{module_id}", response_model=ModuleResponse,
            summary="Модуль по id",
            description="Только владелец. Чужой модуль неотличим от отсутствующего.",
            responses=error_responses(401, 404))
def get_module_by_id(
    module_id: int,
    service: ModuleService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_module_by_id(module_id, current_user["id"])

    return result


@router.patch("/modules/{module_id}", response_model=ModuleResponse,
              summary="Изменить модуль",
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title и description не могут быть null.",
              responses=body_responses(401, 404, 409))
def update_module(
    module_id: int,
    data: UpdateModuleRequest,
    service: ModuleService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.edit_module(module_id, current_user["id"], data)

    return result


@router.delete("/modules/{module_id}",
               summary="Удалить модуль",
               description="Каскадно удаляет содержимое. Неиспользуемые файлы удаляются из S3; при сбое очистки ресурс уже удалён, ответ 503 содержит file_ids.",
               responses=error_responses(401, 404, 409, 503))
def delete_module(
    module_id: int,
    service: ModuleService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_module(module_id, current_user["id"])

    return result
