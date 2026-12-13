from copy import deepcopy

from schemas.errors import ErrorEnvelope


MATERIAL_FILE_CONTENT_TYPES = ", ".join((
    "image/png",
    "image/jpeg",
    "text/plain",
    "text/csv",
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
))

MULTIPART_FILE_ENCODING = {
    "requestBody": {
        "content": {
            "multipart/form-data": {
                "encoding": {"file": {"contentType": MATERIAL_FILE_CONTENT_TYPES}}
            }
        }
    }
}

UPLOAD_400 = {
    400: {
        "description": "Бизнес-ошибка загрузки или framework-ошибка парсинга multipart; detail — строка.",
        "content": {
            "application/json": {
                "schema": {
                    "oneOf": [
                        {"$ref": "#/components/schemas/ErrorEnvelope"},
                        {
                            "type": "object",
                            "required": ["detail"],
                            "additionalProperties": False,
                            "properties": {"detail": {"type": "string"}},
                        },
                    ]
                }
            }
        },
    }
}


_TRANSPORT_DETAIL_SCHEMA = {
    "type": "object",
    "required": ["detail"],
    "additionalProperties": False,
    "properties": {"detail": {"type": "string"}},
}

TRANSPORT_400 = {
    400: {
        "description": "Framework-ошибка парсинга тела; detail — строка.",
        "content": {"application/json": {"schema": deepcopy(_TRANSPORT_DETAIL_SCHEMA)}},
    }
}

BODY_400 = {
    400: {
        "description": "Бизнес-ошибка или framework-ошибка парсинга тела; detail — строка.",
        "content": {
            "application/json": {
                "schema": {
                    "oneOf": [
                        {"$ref": "#/components/schemas/ErrorEnvelope"},
                        deepcopy(_TRANSPORT_DETAIL_SCHEMA),
                    ]
                }
            }
        },
    }
}


_RESPONSES = {
    400: {"model": ErrorEnvelope, "description": "Некорректный запрос; точный код — в ErrorCode."},
    401: {"model": ErrorEnvelope, "description": "Требуется авторизация или токен недействителен.",
          "headers": {"WWW-Authenticate": {"description": "Bearer", "schema": {"type": "string"}}}},
    403: {"model": ErrorEnvelope, "description": "Доступ к чужому аккаунту запрещён."},
    404: {"model": ErrorEnvelope, "description": "Объект не найден или недоступен владельцу."},
    409: {"model": ErrorEnvelope, "description": "Конфликт состояния; точный код — в ErrorCode."},
    413: {"model": ErrorEnvelope, "description": "Превышен допустимый размер."},
    422: {
        "description": "Ошибка валидации или типизированная бизнес-ошибка; точный код — в ErrorCode.",
        "content": {
            "application/json": {
                "schema": {
                    "oneOf": [
                        {"$ref": "#/components/schemas/ErrorEnvelope"},
                        {"$ref": "#/components/schemas/HTTPValidationError"},
                    ]
                }
            }
        },
    },
    502: {"model": ErrorEnvelope, "description": "Ошибка ответа ИИ-провайдера."},
    503: {"model": ErrorEnvelope, "description": "Сервис или хранилище временно недоступны."},
    504: {"model": ErrorEnvelope, "description": "Таймаут ИИ-провайдера."},
}


def error_responses(*statuses: int) -> dict[int, dict]:
    return {status: deepcopy(_RESPONSES[status]) for status in statuses}


def body_responses(*statuses: int) -> dict[int, dict]:
    result = error_responses(*(status for status in statuses if status != 400))
    result.update(deepcopy(BODY_400 if 400 in statuses else TRANSPORT_400))
    return result
