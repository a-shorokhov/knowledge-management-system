from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from contract_models.models import ModuleCreateRequest as GeneratedModuleCreateRequest


# Boundary DTO for POST /modules: inherits title/description constraints and
# extra="forbid" verbatim from the canonical OpenAPI schema, without redeclaring
# fields or adding a second validation pass. The class keeps the existing name
# so the FastAPI component stays CreateModuleRequest and the service signature
# is unchanged.
class CreateModuleRequest(GeneratedModuleCreateRequest):
    pass


class UpdateModuleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None

    @field_validator("title", "description")
    @classmethod
    def fields_cannot_be_null(cls, value):
        if value is None:
            raise ValueError("Поле не может быть пустым")
        return value


class ModuleResponse(BaseModel):
    id: int
    owner_id: int
    title: str
    description: str
    created_at: datetime
    updated_at: datetime
