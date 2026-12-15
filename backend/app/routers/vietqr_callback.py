"""Official VietQR.vn Partner Callback Router (`api.vietqr.vn`).

Exposes the exact two-step webhook contract required by VietQR.vn:
1. Token Generation API (Basic Auth -> Bearer JWT):
   - `POST /api/token_generate`
   - `POST /vqr/api/token_generate`
   - `POST /api/vietqr/token_generate`
2. Transaction Sync Callback API (Bearer Token -> atomic ledger reconciliation):
   - `POST /bank/api/transaction-sync`
   - `POST /vqr/api/transaction-sync`
   - `POST /api/vietqr/transaction-sync`
3. Non-secret operational status:
   - `GET /api/vietqr/callback/status`
"""
from __future__ import annotations

import os
from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from ..services.auth_store import check_rate_limit, enterprise_db, record_security_event
from ..services.vietqr import get_vietqr_partner_config
from ..services.vietqr_callback import (
    get_public_callback_status,
    issue_callback_bearer_token,
    reconcile_vietqr_transaction,
    verify_basic_auth_header,
    verify_callback_bearer_header,
    verify_optional_payload_signature,
)

router = APIRouter(tags=["VietQR.vn Official Callback"])


def _client_ip(request: Request) -> str:
    if os.getenv("TRUST_PROXY", "false").strip().lower() in ("true", "1"):
        fwd = request.headers.get("x-forwarded-for", "").strip()
        if fwd:
            return fwd.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


class VietQrTransactionSyncPayload(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    bankaccount: str = Field(default="", max_length=64)
    amount: int | float = Field(..., gt=0)
    transType: str = Field(default="C", max_length=8)
    content: str = Field(default="", max_length=500)
    transactionid: str = Field(default="", max_length=128)
    transactiontime: int | None = Field(default=None)
    referencenumber: str = Field(default="", max_length=128)
    orderId: str = Field(default="", max_length=128)
    terminalCode: str = Field(default="", max_length=64)
    subTerminalCode: str = Field(default="", max_length=64)
    serviceCode: str = Field(default="", max_length=64)
    urlLink: str = Field(default="", max_length=300)
    sign: str | None = Field(default=None, max_length=256)


def _handle_token_generate(request: Request) -> JSONResponse:
    ip = _client_ip(request)
    if not check_rate_limit(f"vietqr_token:{ip}", limit=60, window_seconds=60):
        return JSONResponse(
            status_code=429,
            content={"status": "FAILED", "message": "RATE_LIMIT_EXCEEDED"},
            headers={"Cache-Control": "no-store"},
        )

    ok, detail = verify_basic_auth_header(request.headers.get("authorization"))
    if not ok:
        status_code = 503 if detail == "CALLBACK_NOT_CONFIGURED" else 401
        with enterprise_db() as conn:
            record_security_event(
                conn,
                user_id=None,
                event_type="vietqr_token_generate_denied",
                severity="warning",
                description=f"Từ chối cấp token VietQR.vn Callback: {detail}.",
                ip_address=ip,
                user_agent=(request.headers.get("user-agent") or "")[:200],
            )
        return JSONResponse(
            status_code=status_code,
            content={"status": "FAILED", "message": detail},
            headers={"Cache-Control": "no-store"},
        )

    token_bundle = issue_callback_bearer_token(subject=detail)
    return JSONResponse(
        status_code=200,
        content=token_bundle,
        headers={"Cache-Control": "no-store"},
    )


def _handle_transaction_sync(payload: VietQrTransactionSyncPayload, request: Request) -> JSONResponse:
    ip = _client_ip(request)
    if not check_rate_limit(f"vietqr_sync:{ip}", limit=120, window_seconds=60):
        return JSONResponse(
            status_code=429,
            content={
                "error": True,
                "errorReason": "RATE_LIMIT_EXCEEDED",
                "toastMessage": "Too many callback requests",
                "object": None,
            },
            headers={"Cache-Control": "no-store"},
        )

    ok, auth_result = verify_callback_bearer_header(request.headers.get("authorization"))
    if not ok:
        reason = str(auth_result)
        status_code = 503 if reason == "CALLBACK_NOT_CONFIGURED" else 401
        with enterprise_db() as conn:
            record_security_event(
                conn,
                user_id=None,
                event_type="vietqr_sync_unauthorized",
                severity="warning",
                description=f"Từ chối callback transaction-sync VietQR.vn: {reason}.",
                ip_address=ip,
                user_agent=(request.headers.get("user-agent") or "")[:200],
            )
        return JSONResponse(
            status_code=status_code,
            content={
                "error": True,
                "errorReason": "INVALID_TOKEN" if status_code == 401 else reason,
                "toastMessage": "Invalid, missing, or expired Bearer token",
                "object": None,
            },
            headers={"Cache-Control": "no-store"},
        )

    tx_id = (payload.transactionid or "").strip()
    ref_num = (payload.referencenumber or "").strip()
    if not tx_id and not ref_num:
        return JSONResponse(
            status_code=400,
            content={
                "error": True,
                "errorReason": "INVALID_PARAM",
                "toastMessage": "Missing transactionid or referencenumber",
                "object": None,
            },
            headers={"Cache-Control": "no-store"},
        )

    amount_int = int(round(float(payload.amount)))
    if amount_int <= 0:
        return JSONResponse(
            status_code=400,
            content={
                "error": True,
                "errorReason": "INVALID_PARAM",
                "toastMessage": "Amount must be greater than zero",
                "object": None,
            },
            headers={"Cache-Control": "no-store"},
        )

    if not verify_optional_payload_signature(
        transaction_id=tx_id or ref_num,
        reference_number=ref_num,
        amount_vnd=amount_int,
        bank_account=payload.bankaccount.strip(),
        provided_sign=payload.sign,
    ):
        with enterprise_db() as conn:
            record_security_event(
                conn,
                user_id=None,
                event_type="vietqr_sync_invalid_signature",
                severity="danger",
                description=f"Chữ ký sign của callback VietQR.vn không hợp lệ (tx={tx_id or ref_num}).",
                ip_address=ip,
            )
        return JSONResponse(
            status_code=401,
            content={
                "error": True,
                "errorReason": "INVALID_SIGNATURE",
                "toastMessage": "Invalid callback payload signature",
                "object": None,
            },
            headers={"Cache-Control": "no-store"},
        )

    with enterprise_db() as conn:
        outcome = reconcile_vietqr_transaction(
            conn,
            bank_account=payload.bankaccount.strip(),
            amount_vnd=amount_int,
            trans_type=payload.transType,
            content=payload.content,
            transaction_id=tx_id,
            transaction_time_ms=payload.transactiontime,
            reference_number=ref_num,
            order_id=payload.orderId.strip(),
            ip_address=ip,
        )

    return JSONResponse(
        status_code=200,
        content={
            "error": False,
            "errorReason": "000",
            "toastMessage": outcome["toast_message"],
            "object": {
                "reftransactionid": outcome["ref_transaction_id"],
            },
        },
        headers={"Cache-Control": "no-store"},
    )


# Official VietQR.vn Token Generation routes
@router.post("/api/token_generate")
def vietqr_token_generate(request: Request):
    return _handle_token_generate(request)


@router.post("/vqr/api/token_generate")
def vietqr_token_generate_vqr(request: Request):
    return _handle_token_generate(request)


@router.post("/api/vietqr/token_generate")
def vietqr_token_generate_alias(request: Request):
    return _handle_token_generate(request)


# Official VietQR.vn Transaction Sync Callback routes
@router.post("/bank/api/transaction-sync")
def vietqr_transaction_sync_bank(payload: VietQrTransactionSyncPayload, request: Request):
    return _handle_transaction_sync(payload, request)


@router.post("/vqr/api/transaction-sync")
def vietqr_transaction_sync_vqr(payload: VietQrTransactionSyncPayload, request: Request):
    return _handle_transaction_sync(payload, request)


@router.post("/api/vietqr/transaction-sync")
def vietqr_transaction_sync_alias(payload: VietQrTransactionSyncPayload, request: Request):
    return _handle_transaction_sync(payload, request)


@router.get("/api/vietqr/callback/status")
def vietqr_callback_status(response: Response) -> dict[str, Any]:
    """Return non-secret VietQR.vn partner & callback readiness metadata."""
    response.headers["Cache-Control"] = "no-store"
    partner_cfg = get_vietqr_partner_config()
    with enterprise_db() as conn:
        cb_status = get_public_callback_status(conn)
    return {
        "partner_api_configured": partner_cfg["partner_configured"],
        "partner_api_base": partner_cfg["api_base"],
        **cb_status,
    }
