from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.sections import CreateSectionRequest, UpdateSectionRequest, SectionResponse
from services.sections import SectionService


router = APIRouter(tags=["sections"])


@router.post("/launches/{launch_id}/sections", status_code=201, response_model=SectionResponse,
             summary="Создать раздел",
             description="Раздел принадлежит запуску. position задаёт порядок; вторичная сортировка по id.",
             responses=body_responses(401, 404, 409))
def create_section(
    launch_id: int,
    data: CreateSectionRequest,
    service: SectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.create_section(launch_id, current_user["id"], data)

    return result


@router.get("/launches/{launch_id}/sections", response_model=dict[int, SectionResponse],
            summary="Разделы запуска",
            description="Разделы запуска по возрастанию position, затем id.",
            responses=error_responses(401, 404))
def get_sections(
    launch_id: int,
    service: SectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_sections(launch_id, current_user["id"])

    return result["data"]


@router.get("/sections/{section_id}", response_model=SectionResponse,
            summary="Раздел по id",
            description="Только владелец модуля.",
            responses=error_responses(401, 404))
def get_section_by_id(
    section_id: int,
    service: SectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_section_by_id(section_id, current_user["id"])

    return result


@router.patch("/sections/{section_id}", response_model=SectionResponse,
              summary="Изменить раздел",
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title и position не могут быть null; description можно очистить null.",
              responses=body_responses(401, 404, 409))
def update_section(
    section_id: int,
    data: UpdateSectionRequest,
    service: SectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.edit_section(section_id, current_user["id"], data)

    return result


@router.delete("/sections/{section_id}",
               summary="Удалить раздел",
               description="Удаляет раздел вместе с материалами; заметки сохраняются, а ссылки material_id/section_id на удалённые объекты очищаются. Физические stored files не удаляются автоматически.",
               responses=error_responses(401, 404, 409, 503))
def delete_section(
    section_id: int,
    service: SectionService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_section(section_id, current_user["id"])

    return result
