from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.launch_designs import LaunchDesignResponse, ReplaceLaunchDesignRequest
from services.launch_designs import LaunchDesignService


router = APIRouter(tags=["launch-designs"])


@router.get("/launch-design/template",
            summary="Структура формы запуска версии 1",
            description="Возвращает template_version, description и data_schema (JSON Schema модели LaunchDesignData). Тематический план хранится отдельным материалом kind=plan.",
            responses=error_responses(401))
def get_design_template(
    service: LaunchDesignService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.get_template()


@router.get("/launches/{launch_id}/design", response_model=LaunchDesignResponse, response_model_exclude_unset=True,
            summary="Форма запуска",
            description="Только владелец запуска. При отсутствии записи возвращает data={} и null в created_at/updated_at, не изменяя БД.",
            responses=error_responses(401, 404))
def get_launch_design(
    launch_id: int,
    service: LaunchDesignService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.get_design(launch_id, current_user["id"])


@router.put("/launches/{launch_id}/design", response_model=LaunchDesignResponse, response_model_exclude_unset=True,
            summary="Заменить форму запуска",
            description="Создаёт или полностью заменяет форму версии 1. Непереданные поля удаляются; data={} очищает форму. template_version поддерживает только 1 и проверяется строго; неизвестные поля запрещены.",
            responses=body_responses(401, 404, 409))
def replace_launch_design(
    launch_id: int,
    data: ReplaceLaunchDesignRequest,
    service: LaunchDesignService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.replace_design(launch_id, current_user["id"], data)
