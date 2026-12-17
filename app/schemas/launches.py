from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from models.enums import RunStatus
from schemas.launch_designs import LaunchDesignResponse
from schemas.launch_reflections import LaunchReflectionResponse
from schemas.notes import NoteResponse


SEMESTER_PATTERN = r"^(spring|autumn)-\d{4}$"
Year = Annotated[int, Field(ge=1000, le=9999, strict=True)]
Semester = Annotated[str, Field(pattern=SEMESTER_PATTERN)]
PositiveMaterialId = Annotated[int, Field(ge=1, strict=True)]


class LaunchDetails(BaseModel):
    starts_on: date | None = None
    ends_on: date | None = None
    participant_count: int | None = Field(default=None, ge=0, le=2147483647, strict=True)
    changes_summary: str | None = None
    changes_reason: str | None = None

    @model_validator(mode="after")
    def check_dates(self):
        if self.starts_on is not None and self.ends_on is not None and self.ends_on < self.starts_on:
            raise ValueError("Дата окончания не может быть раньше даты начала")
        return self


class CreateLaunchRequest(LaunchDetails):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=255)
    description: str = ""
    year: Year
    semester: Semester
    status: RunStatus = RunStatus.draft


class UpdateLaunchRequest(LaunchDetails):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    year: Year | None = None
    semester: Semester | None = None
    status: RunStatus | None = None

    @field_validator("title", "description", "year", "semester", "status")
    @classmethod
    def fields_cannot_be_null(cls, value):
        if value is None:
            raise ValueError("Поле не может быть пустым")
        return value


class LaunchCopyRequest(CreateLaunchRequest):
    material_ids: list[PositiveMaterialId] | None = None

    @field_validator("material_ids")
    @classmethod
    def validate_material_ids(cls, value):
        if value is None:
            raise ValueError("Поле не может быть пустым")
        if len(set(value)) != len(value):
            raise ValueError("Идентификаторы материалов не должны повторяться")
        return value


class LaunchResponse(LaunchDetails):
    id: int
    module_id: int
    title: str
    description: str
    year: Year
    semester: Semester
    status: RunStatus
    copied_from_launch_id: int | None
    created_at: datetime
    updated_at: datetime


class PreviousLaunchContextResponse(BaseModel):
    source_launch: LaunchResponse | None = None
    design: LaunchDesignResponse | None = None
    notes: dict[int, NoteResponse] = Field(default_factory=dict)
    reflection: LaunchReflectionResponse | None = None
