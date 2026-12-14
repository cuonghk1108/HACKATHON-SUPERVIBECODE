"""Zalo for Developers OpenAPI endpoints (OAuth v4, OA v3.0, Webhook -> AI01/AI02)."""
from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from urllib.parse import urlencode

from ..services.ai_extract import extract_promises
from ..services.ai_gateway import ManualReview
from ..services.pii_filter import sanitize_pii
from ..services.zalo_openapi import (
    ZaloAPIError,
    ZaloConfigError,
    build_permission_url,
    exchange_code_for_token,
    exchange_user_code_for_token,
    get_oa_info,
    get_public_status,
    get_user_profile,
    get_zalo_config,
    parse_zalo_timestamp,
    pop_pkce_verifier,
    refresh_access_token,
    send_cs_text_message,
    verify_webhook_signature,
)
from .ai01 import get_contacts
from .auth_zalo import create_zalo_user_session, pop_persisted_pkce_state

router = APIRouter(prefix="/api/zalo", tags=["Zalo OpenAPI"])


class TokenExchangeRequest(BaseModel):
    grant_type: Literal["authorization_code", "refresh_token"] = "authorization_code"
    code: str | None = Field(default=None, min_length=1)
    code_verifier: str | None = Field(default=None, min_length=1)
    refresh_token: str | None = Field(default=None, min_length=1)
    oa_id: str | None = None


class SendMessageRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=2000)


@router.get("/status")
def zalo_status(response: Response):
    """Kiểm tra trạng thái cấu hình Zalo OpenAPI (không lộ khóa bí mật)."""
    response.headers["Cache-Control"] = "no-store"
    return get_public_status()


@router.get("/oauth/url")
def zalo_oauth_url(
    scope: Literal["oa", "user"] = Query("oa"),
    redirect_uri: str | None = Query(None),
    state: str | None = Query(None),
):
    """Tạo liên kết cấp quyền Zalo OAuth v4 kèm PKCE code_challenge."""
    try:
        return build_permission_url(scope=scope, redirect_uri=redirect_uri, state=state)
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None


@router.get("/oauth/callback")
async def zalo_oauth_callback(
    code: str | None = Query(None),
    oa_id: str | None = Query(None),
    state: str | None = Query(None),
    error: str | None = Query(None),
    error_description: str | None = Query(None),
):
    """Callback nhận authorization code từ Zalo và đổi sang access_token (hỗ trợ cả Web Login lẫn API OA)."""
    persisted = pop_persisted_pkce_state(state)
    verifier = (persisted or {}).get("code_verifier") or pop_pkce_verifier(state)
    is_web_login = (persisted or {}).get("flow") == "web_login"
    scope = (persisted or {}).get("scope") or ("oa" if oa_id else "user")
    frontend_origin = (persisted or {}).get("frontend_origin") or "http://localhost:3000"

    def fail_redirect(message: str) -> RedirectResponse:
        qs = urlencode({"error": message})
        return RedirectResponse(url=f"{frontend_origin}/login?{qs}", status_code=302)

    if error:
        msg = f"Zalo OAuth từ chối cấp quyền: {error} ({error_description or 'Người dùng đã hủy hoặc chưa cấp quyền'})"
        if is_web_login:
            return fail_redirect(msg)
        raise HTTPException(400, msg)

    if not code:
        msg = "Thiếu tham số code từ Zalo OAuth callback."
        if is_web_login:
            return fail_redirect(msg)
        raise HTTPException(422, msg)

    if not verifier:
        raise HTTPException(400, "Phiên cấp quyền Zalo không hợp lệ hoặc đã hết hạn.")

    # Preserve exact JSON contract for direct OA API / unit test calls
    if not is_web_login:
        try:
            return await exchange_code_for_token(code=code, code_verifier=verifier, oa_id=oa_id)
        except ZaloConfigError as exc:
            raise HTTPException(400, str(exc)) from None
        except ZaloAPIError as exc:
            raise HTTPException(exc.status_code, str(exc)) from None

    # Real Web Login Flow: exchange token -> fetch real Zalo profile/OA -> create SQLite session -> redirect with ticket
    try:
        if scope == "oa":
            oa_token = await exchange_code_for_token(code=code, code_verifier=verifier, oa_id=oa_id)
            oa_name = f"Quản trị viên Zalo OA ({oa_id or oa_token.get('oa_id') or 'OA'})"
            oa_avatar = None
            resolved_oa_id = oa_id or oa_token.get("oa_id") or "zalo_oa"
            try:
                oa_info = await get_oa_info()
                data = oa_info.get("data") if isinstance(oa_info, dict) else None
                if isinstance(data, dict):
                    oa_name = str(data.get("name") or oa_name)
                    oa_avatar = data.get("avatar")
                    resolved_oa_id = str(data.get("oa_id") or resolved_oa_id)
            except (ZaloConfigError, ZaloAPIError):
                pass

            _, ticket = create_zalo_user_session(
                zalo_id=f"oa:{resolved_oa_id}",
                display_name=oa_name,
                avatar_url=oa_avatar,
                auth_scope="oa",
                oa_id=resolved_oa_id,
            )
        else:
            token_data = await exchange_user_code_for_token(code=code, code_verifier=verifier)
            profile = await get_user_profile(access_token=token_data["access_token"])
            zalo_id = profile["zalo_id"] or f"zalo_{code[:12]}"
            _, ticket = create_zalo_user_session(
                zalo_id=zalo_id,
                display_name=profile["display_name"],
                avatar_url=profile["avatar_url"],
                auth_scope="user",
                user_access_token=token_data["access_token"],
                user_refresh_token=token_data.get("refresh_token"),
            )
    except (ZaloConfigError, ZaloAPIError) as exc:
        return fail_redirect(str(exc))

    qs = urlencode({"ticket": ticket})
    return RedirectResponse(url=f"{frontend_origin}/login/callback?{qs}", status_code=302)


@router.post("/oauth/token")
async def zalo_oauth_token(body: TokenExchangeRequest):
    """Đổi authorization_code hoặc làm mới access_token qua refresh_token."""
    try:
        if body.grant_type == "refresh_token":
            return await refresh_access_token(refresh_token=body.refresh_token)
        if not body.code:
            raise HTTPException(422, "Cần cung cấp code khi grant_type=authorization_code.")
        return await exchange_code_for_token(
            code=body.code,
            code_verifier=body.code_verifier,
            oa_id=body.oa_id,
        )
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None
    except ZaloAPIError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("/oa/info")
async def zalo_oa_info():
    """Lấy thông tin Zalo Official Account hiện đang kết nối."""
    try:
        return await get_oa_info()
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None
    except ZaloAPIError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("/messages/send")
async def zalo_send_message(body: SendMessageRequest):
    """Gửi tin nhắn văn bản CSKH (OpenAPI v3.0 /oa/message/cs)."""
    try:
        return await send_cs_text_message(user_id=body.user_id, text=body.text)
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None
    except ZaloAPIError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("/webhook")
def zalo_webhook_ping():
    """Điểm kiểm tra khả dụng cho Zalo Webhook."""
    cfg = get_zalo_config()
    return {"status": "ok", "app_id": cfg["app_id"] or None}


@router.post("/webhook")
async def zalo_webhook(
    request: Request,
    response: Response,
    invoice_id: str = Query("INV-001"),
    remaining_vnd: int = Query(45_000_000, ge=0),
    contacts: tuple[tuple[str, ...], tuple[str, ...]] = Depends(get_contacts),
):
    """Nhận sự kiện Zalo OA Webhook, xác thực chữ ký MAC và chạy AI01 -> AI02 cho tin nhắn khách."""
    response.headers["Cache-Control"] = "no-store"
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 65536:
            raise HTTPException(413, "Webhook vượt giới hạn 64 KiB.")
        body.extend(chunk)
    raw_body = bytes(body)
    try:
        payload: dict[str, Any] = json.loads(raw_body.decode("utf-8")) if raw_body else {}
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        raise HTTPException(400, "Webhook payload không phải JSON hợp lệ.") from None

    signature = request.headers.get("X-ZEvent-Signature") or request.headers.get("X-Zalo-Signature")
    if not isinstance(payload, dict):
        raise HTTPException(400, "Webhook phải là đối tượng JSON.")
    verified = verify_webhook_signature(raw_body, signature, payload)
    if not verified:
        raise HTTPException(401, "Chữ ký Zalo Webhook (MAC) không hợp lệ.")

    event_name = str(payload.get("event_name") or "")
    sender_id = (payload.get("sender") or {}).get("id")
    message_text = ((payload.get("message") or {}).get("text") or "").strip()

    if event_name != "user_send_text" or not message_text:
        return {
            "received": True,
            "verified": verified,
            "event_name": event_name or "unknown",
            "sender_id": sender_id,
            "extracted": None,
        }

    sent_at = parse_zalo_timestamp(payload.get("timestamp"))
    masked = sanitize_pii(message_text, *contacts)
    try:
        ai_mode, drafts, warnings = await extract_promises(
            masked["sanitized_message"],
            sent_at.date(),
            remaining_vnd,
            invoice_id,
        )
        extracted = {
            **masked,
            "ai_mode": ai_mode,
            "promises": [d.model_dump() if hasattr(d, "model_dump") else d for d in drafts],
            "warnings": warnings,
            "error": None,
        }
    except ManualReview as exc:
        extracted = {
            **masked,
            "ai_mode": "manual",
            "promises": [],
            "warnings": [],
            "error": {"code": exc.code, "message": str(exc)},
        }

    return {
        "received": True,
        "verified": verified,
        "event_name": event_name,
        "sender_id": sender_id,
        "sent_at": sent_at.isoformat(),
        "invoice_id": invoice_id,
        "extracted": extracted,
    }
