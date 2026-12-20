from datetime import datetime
from typing import Literal

from fastapi import UploadFile
from pydantic import BaseModel, ConfigDict, Field, field_validator

from models.enums import FileIndexStatus


class StoredFileUploadForm(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file: UploadFile


class StoredFileResponse(BaseModel):
    id: int
    original_filename: str
    mime_type: str
    size_bytes: int
    usage_count: int = Field(ge=0)
    uploaded_by_id: int
    deletion_pending: bool
    indexing_status: FileIndexStatus
    indexing_error_code: str | None
    indexed_at: datetime | None
    created_at: datetime


class StoredFileSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    original_filename: str
    mime_type: str
    size_bytes: int


class StoredFileReference(BaseModel):
    model_config = ConfigDict(extra="forbid")

    module_id: int
    module_title: str
    launch_id: int
    launch_title: str
    material_id: int
    material_title: str


class StoredFileDeletionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    include_referencing_materials: Literal[True]

    @field_validator("include_referencing_materials", mode="before")
    @classmethod
    def require_explicit_confirmation(cls, value):
        if value is not True:
            raise ValueError("Требуется подтверждение include_referencing_materials=true")
        return value


class DownloadResponse(BaseModel):
    url: str
    expires_in: int
