from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.launch_reflections import LaunchReflectionResponse, ReplaceLaunchReflectionRequest
from services.launch_reflections import LaunchReflectionService


router = APIRouter(tags=["launch-reflections"])


@router.get("/launches/{launch_id}/reflection", response_model=LaunchReflectionResponse,
            summary="Ручная рефлексия",
            description="Только владелец запуска. При отсутствии записи все поля и timestamps равны null; GET не изменяет БД.",
            responses=error_responses(401, 404))
def get_launch_reflection(
    launch_id: int,
    service: LaunchReflectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.get_reflection(launch_id, current_user["id"])


@router.put("/launches/{launch_id}/reflection", response_model=LaunchReflectionResponse,
            summary="Заменить ручную рефлексию",
            description="Создаёт или полностью заменяет рефлексию. Непереданные поля сохраняются как null; пустой объект очищает всё. Доступ только владельцу.",
            responses=body_responses(401, 404, 409))
def replace_launch_reflection(
    launch_id: int,
    data: ReplaceLaunchReflectionRequest,
    service: LaunchReflectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    return service.replace_reflection(launch_id, current_user["id"], data)
