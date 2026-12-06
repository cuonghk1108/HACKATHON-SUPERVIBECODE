"""Read-only preview of the text AI02 may process after review."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..services.pii_filter import sanitize_pii


class PreviewRoute(APIRoute):
    validation_detail = "Tin nhắn phải là văn bản có từ 1 đến 8.000 ký tự."

    def get_route_handler(self):
        handle = super().get_route_handler()

        async def preview(request: Request):
            try:
                return await handle(request)
            except RequestValidationError:
                # FastAPI's default validation payload may echo the unmasked input.
                raise HTTPException(
                    status_code=422,
                    detail=self.validation_detail,
                    headers={"Cache-Control": "no-store"},
                ) from None

        return preview


router = APIRouter(prefix="/api/promises", tags=["AI01"], route_class=PreviewRoute)


class PreviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=8000)

    @field_validator("message")
    @classmethod
    def reject_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Tin nhắn trống")
        return value


class Redaction(BaseModel):
    type: Literal["NAME", "PHONE", "EMAIL", "BANK_ACC"]
    token: str


class PreviewOutput(BaseModel):
    sanitized_message: str
    pii_redacted: list[Redaction]


def get_contacts() -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Override with a tenant-scoped contact lookup when connecting the backend."""
    return (), ()


@router.post("/sanitize", response_model=PreviewOutput)
def preview_message(
    payload: PreviewInput,
    response: Response,
    contacts: tuple[tuple[str, ...], tuple[str, ...]] = Depends(get_contacts),
):
    response.headers["Cache-Control"] = "no-store"
    names, aliases = contacts
    return sanitize_pii(payload.message, contact_names=names, contextual_names=aliases)
