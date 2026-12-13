from fastapi import APIRouter, Depends

from core.depends import get_current_user, get_rag_service
from api.v1.openapi import body_responses
from schemas.ai import AskRequest, AskResponse
from services.rag import RagService


router = APIRouter(prefix='/ai', tags=['ai'])


@router.post('/ask', response_model=AskResponse,
             summary='RAG-ответ по материалам',
             description='Проверяет владение module_id и принадлежность launch_id модулю. question — нормализованный ввод клиента: 1–2000 символов без пробелов по краям; wire-значение сервер дополнительно strip-ает. Ищет Top-5 ready-фрагментов без deletion_pending и просит LLM ответить только по источникам S1..S5; источники без цитат не возвращаются.',
             responses=body_responses(401, 404, 502, 503, 504))
def ask(data: AskRequest, service: RagService = Depends(get_rag_service),
        current_user: dict = Depends(get_current_user)):
    return service.ask(current_user['id'], data.module_id, data.launch_id, data.question)
