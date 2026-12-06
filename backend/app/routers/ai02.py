"""AI02 drafts for FE review. The caller owns invoice lookups and all writes."""
import asyncio
from datetime import timedelta, timezone
from hashlib import sha256
from time import perf_counter
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from pydantic import AwareDatetime, BaseModel, Field

from ..services.ai_extract import Draft, extract_promises
from ..services.ai_gateway import ManualReview
from ..services.ocr_inbound import MAX_UPLOAD, Invoice, prepare_document, read_invoice
from ..services.pii_filter import sanitize_pii
from .ai01 import PreviewInput, PreviewOutput, PreviewRoute, get_contacts


class ExtractRoute(PreviewRoute):
    validation_detail = "Kiểm tra tin nhắn, thời điểm gửi, dư nợ hoặc tệp hóa đơn."


router = APIRouter(prefix="/api", tags=["AI02"], route_class=ExtractRoute)
VIETNAM = timezone(timedelta(hours=7))


class PromiseInput(PreviewInput):
    sent_at: AwareDatetime | None = None
    invoice_id: str | None = Field(default=None, min_length=1, max_length=100)
    remaining_vnd: int | None = Field(default=None, ge=0, le=9_007_199_254_740_991, strict=True)


class Context(BaseModel):
    sent_at: AwareDatetime
    invoice_id: str
    remaining_vnd: int


def get_context(payload: PromiseInput) -> Context:
    if not payload.sent_at or not payload.invoice_id or payload.remaining_vnd is None:
        raise HTTPException(422, "Cần mã hóa đơn, dư nợ và thời điểm gửi có múi giờ.")
    return Context(**payload.model_dump())


class Problem(BaseModel):
    code: str
    message: str


class ExtractResponse(PreviewOutput):
    ai_mode: Literal["ai", "local", "manual"]
    promises: list[Draft]
    warnings: list[str]
    error: Problem | None


@router.post("/promises/extract", response_model=ExtractResponse)
async def promises(
    payload: PromiseInput,
    response: Response,
    contacts: tuple[tuple[str, ...], tuple[str, ...]] = Depends(get_contacts),
    context: Context = Depends(get_context),
):
    response.headers["Cache-Control"] = "no-store"
    masked = sanitize_pii(payload.message, *contacts)
    try:
        mode, drafts, warnings = await extract_promises(
            masked["sanitized_message"], context.sent_at.astimezone(VIETNAM).date(),
            context.remaining_vnd, context.invoice_id,
        )
        return ExtractResponse(**masked, ai_mode=mode, promises=drafts, warnings=warnings, error=None)
    except ManualReview as exc:
        return ExtractResponse(**masked, ai_mode="manual", promises=[], warnings=[],
                               error=Problem(code=exc.code, message=str(exc)))


class InboundResponse(BaseModel):
    doc_id: str
    extract_mode: Literal["pdf_text_fastpath", "vision_fallback"]
    ai_mode: Literal["ai", "local", "manual"]
    latency_ms: int
    status: Literal["needs_review"] = "needs_review"
    extracted: Invoice | None
    confidence: float | None
    warnings: list[str]
    error: Problem | None


@router.post("/inbound-docs/extract", response_model=InboundResponse)
async def inbound(file: UploadFile, response: Response):
    response.headers["Cache-Control"] = "no-store"
    start = perf_counter()
    try:
        data = await file.read(MAX_UPLOAD + 1)
    finally:
        await file.close()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "Hóa đơn vượt giới hạn 5 MiB.")
    if not data:
        raise HTTPException(422, "Tệp trống.")
    try:
        doc = await asyncio.to_thread(prepare_document, data)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    error = None
    try:
        mode, invoice, confidence, warnings = await read_invoice(doc)
    except ManualReview as exc:
        mode, invoice, confidence, warnings = "manual", None, None, []
        error = Problem(code=exc.code, message=str(exc))
    return InboundResponse(doc_id="DOC-" + sha256(data).hexdigest(), extract_mode=doc.mode,
                           ai_mode=mode, latency_ms=round((perf_counter() - start) * 1000),
                           extracted=invoice, confidence=confidence, warnings=warnings, error=error)
