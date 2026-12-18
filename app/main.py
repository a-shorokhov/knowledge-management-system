from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.v1 import users_router, modules_router, launches_router, sections_router, notes_router, materials_router, stored_files_router
from api.v1 import launch_designs_router, launch_reflections_router
from api.v1.ai import router as ai_router
from api.v1.ai_retrospectives import router as ai_retrospectives_router
from core.database import engine
from core.config import settings
from core.handlers import register_exception_handlers


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        engine.dispose()


app = FastAPI(
    lifespan=lifespan,
    title="KMS API",
    version="0.1.0",
    description=(
        "Контракт API системы управления знаниями преподавателя. Источник истины "
        "для полей, ограничений, кодов ошибок и поведения эндпоинтов. Реализация: "
        "FastAPI + PostgreSQL + S3 + OpenAI-совместимый ИИ-провайдер "
        "(OpenAI-compatible AI provider)."
    ),
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["Content-Type", "Authorization"],
    allow_credentials=False,
)
# Observation-only validation of the canonical docs/openapi.yaml; disabled mode
# must not import openapi-core or read the YAML. Legacy test fixtures replace
# core.config.settings with a partial stub, where the flag simply means "off".
if getattr(settings, "OPENAPI_CONTRACT_VALIDATION", False):
    from core.openapi_contract_validation import install_contract_validation

    install_contract_validation(app)
register_exception_handlers(app)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    for error in errors:
        location = error.get("loc", ())
        if "password" in location or tuple(location) == ("body",):
            error.pop("input", None)
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})


app.include_router(users_router)
app.include_router(modules_router)
app.include_router(launches_router)
app.include_router(notes_router)
app.include_router(materials_router)
app.include_router(sections_router)
app.include_router(stored_files_router)

app.include_router(launch_designs_router)

app.include_router(launch_reflections_router)
app.include_router(ai_router)
app.include_router(ai_retrospectives_router)
