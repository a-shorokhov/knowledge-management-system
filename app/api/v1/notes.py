from fastapi import APIRouter, Depends

from core.depends import get_current_user
from api.v1.openapi import body_responses, error_responses
from schemas.notes import CreateNoteRequest, UpdateNoteRequest, NoteResponse
from services.notes import NoteService


router = APIRouter(tags=["notes"])


@router.post("/launches/{launch_id}/notes", status_code=201, response_model=NoteResponse,
             summary="Создать заметку",
             description="title и content обязательны. material_id и section_id должны принадлежать запуску; если заданы оба, материал должен быть в указанном разделе.",
             responses=body_responses(400, 401, 404, 409))
def create_note(
    launch_id: int,
    data: CreateNoteRequest,
    service: NoteService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.create_note(launch_id, current_user["id"], data)

    return result


@router.get("/launches/{launch_id}/notes", response_model=dict[int, NoteResponse],
            summary="Заметки запуска",
            description="Заметки запуска по возрастанию id.",
            responses=error_responses(401, 404))
def get_notes(
    launch_id: int,
    service: NoteService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_all_notes(launch_id, current_user["id"])

    return result["data"]


@router.get("/notes/{note_id}", response_model=NoteResponse,
            summary="Заметка по id",
            description="Только владелец модуля.",
            responses=error_responses(401, 404))
def get_note_by_id(
    note_id: int,
    service: NoteService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.get_note_by_id(note_id, current_user["id"])

    return result


@router.patch("/notes/{note_id}", response_model=NoteResponse,
              summary="Изменить заметку",
              description="PATCH: переданные поля заменяются, отсутствующие не меняются. title/content/priority/status не могут быть null; текстовые поля, material_id и section_id можно очистить null. Связи проверяются по итоговому состоянию.",
              responses=body_responses(400, 401, 404, 409))
def update_note(
    note_id: int,
    data: UpdateNoteRequest,
    service: NoteService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.edit_note(note_id, current_user["id"], data)

    return result


@router.delete("/notes/{note_id}",
               summary="Удалить заметку",
               description="Удаляет заметку; материал и раздел не затрагиваются.",
               responses=error_responses(401, 404))
def delete_note(
    note_id: int,
    service: NoteService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    result = service.delete_note(note_id, current_user["id"])

    return result
