"""Real Zalo OAuth v4 Login, SQLite-backed user sessions, and production auth endpoints."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import os
import secrets
from typing import Any, Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Cookie, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field

from ..database import connect
from ..services.auth_store import (
    create_session as create_enterprise_session,
    enterprise_db,
    is_secure_cookie,
    record_security_event,
    upsert_zalo_enterprise_user,
)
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
    pop_pkce_verifier,
    refresh_user_access_token,
    save_tokens,
)

router = APIRouter(prefix="/api/auth", tags=["Zalo Auth"])

SESSION_DAYS = 7
TICKET_MINUTES = 5
COOKIE_NAME = "cfg_session"
ALLOWED_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def ensure_auth_tables(conn) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS zalo_users (
            zalo_id TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            avatar_url TEXT,
            auth_scope TEXT NOT NULL DEFAULT 'user',
            oa_id TEXT,
            user_access_token TEXT,
            user_refresh_token TEXT,
            created_at TEXT NOT NULL,
            last_login_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_sessions (
            token_sha256 TEXT PRIMARY KEY,
            zalo_id TEXT NOT NULL REFERENCES zalo_users(zalo_id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_pkce_states (
            state TEXT PRIMARY KEY,
            code_verifier TEXT NOT NULL,
            scope TEXT NOT NULL,
            flow TEXT NOT NULL,
            frontend_origin TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_tickets (
            ticket_sha256 TEXT PRIMARY KEY,
            session_token TEXT NOT NULL,
            zalo_id TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        """
    )


@contextmanager
def auth_db():
    conn = connect()
    try:
        ensure_auth_tables(conn)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _sanitize_frontend_origin(origin: str | None) -> str:
    default_origin = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000").rstrip("/")
    if not origin:
        return default_origin
    cleaned = origin.strip().rstrip("/")
    if cleaned in ALLOWED_ORIGINS or cleaned == default_origin:
        return cleaned
    return default_origin


def save_pkce_state(state: str, code_verifier: str, scope: str, flow: str, frontend_origin: str) -> None:
    with auth_db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO oauth_pkce_states
                (state, code_verifier, scope, flow, frontend_origin, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (state, code_verifier, scope, flow, frontend_origin, _now_utc().isoformat()),
        )


def pop_persisted_pkce_state(state: str | None) -> dict[str, str] | None:
    if not state:
        return None
    with auth_db() as conn:
        row = conn.execute(
            "SELECT state, code_verifier, scope, flow, frontend_origin FROM oauth_pkce_states WHERE state = ?",
            (state,),
        ).fetchone()
        if row is None:
            return None
        conn.execute("DELETE FROM oauth_pkce_states WHERE state = ?", (state,))
        return dict(row)


def create_zalo_user_session(
    *,
    zalo_id: str,
    display_name: str,
    avatar_url: str | None,
    auth_scope: str,
    oa_id: str | None = None,
    user_access_token: str | None = None,
    user_refresh_token: str | None = None,
) -> tuple[str, str]:
    """Upsert Zalo user, create a 7-day session token, and mint a single-use redirect ticket."""
    now = _now_utc()
    now_iso = now.isoformat()
    session_token = secrets.token_urlsafe(32)
    ticket = secrets.token_urlsafe(24)
    expires_session = (now + timedelta(days=SESSION_DAYS)).isoformat()
    expires_ticket = (now + timedelta(minutes=TICKET_MINUTES)).isoformat()

    with auth_db() as conn:
        existing = conn.execute("SELECT created_at, oa_id FROM zalo_users WHERE zalo_id = ?", (zalo_id,)).fetchone()
        created_at = existing["created_at"] if existing else now_iso
        merged_oa_id = oa_id or (existing["oa_id"] if existing else None)
        conn.execute(
            """
            INSERT OR REPLACE INTO zalo_users
                (zalo_id, display_name, avatar_url, auth_scope, oa_id, user_access_token, user_refresh_token, created_at, last_login_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                zalo_id,
                display_name,
                avatar_url,
                auth_scope,
                merged_oa_id,
                user_access_token,
                user_refresh_token,
                created_at,
                now_iso,
            ),
        )
        conn.execute(
            "INSERT INTO user_sessions (token_sha256, zalo_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (_sha256(session_token), zalo_id, expires_session, now_iso),
        )
        conn.execute(
            "INSERT INTO oauth_tickets (ticket_sha256, session_token, zalo_id, expires_at) VALUES (?, ?, ?, ?)",
            (_sha256(ticket), session_token, zalo_id, expires_ticket),
        )

    # Bridge Zalo user into unified enterprise auth_sessions & security_events
    with enterprise_db() as econn:
        ent_uid = upsert_zalo_enterprise_user(
            econn,
            zalo_id=zalo_id,
            display_name=display_name,
            avatar_url=avatar_url,
        )
        ent_sess = create_enterprise_session(
            econn,
            user_id=ent_uid,
            auth_method="zalo",
            remember_me=True,
        )
        record_security_event(
            econn,
            user_id=ent_uid,
            event_type="zalo_login_success",
            severity="info",
            description="Đăng nhập thành công bằng tài khoản Zalo OAuth v4.",
        )
        # Re-bind ticket & legacy session to enterprise token so cookie works uniformly across Profile/Security Center
        ent_token = ent_sess["token"]
    with auth_db() as conn:
        conn.execute("UPDATE oauth_tickets SET session_token = ? WHERE ticket_sha256 = ?", (ent_token, _sha256(ticket)))
        conn.execute(
            "INSERT OR IGNORE INTO user_sessions (token_sha256, zalo_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (_sha256(ent_token), zalo_id, expires_session, now_iso),
        )
    return ent_token, ticket


def _extract_token(authorization: str | None, cookie_token: str | None) -> str | None:
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() == "bearer" and token.strip():
            return token.strip()
    if cookie_token and cookie_token.strip():
        return cookie_token.strip()
    return None


def _load_session_user(token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    now_iso = _now_utc().isoformat()
    with auth_db() as conn:
        row = conn.execute(
            """
            SELECT u.zalo_id, u.display_name, u.avatar_url, u.auth_scope, u.oa_id, u.last_login_at, s.expires_at
            FROM user_sessions s
            JOIN zalo_users u ON u.zalo_id = s.zalo_id
            WHERE s.token_sha256 = ? AND s.expires_at > ?
            """,
            (_sha256(token), now_iso),
        ).fetchone()
        if row is None:
            return None
        return dict(row)


def _format_user_payload(user_row: dict[str, Any]) -> dict[str, Any]:
    zalo_status = get_public_status()
    return {
        "zalo_id": user_row["zalo_id"],
        "display_name": user_row["display_name"],
        "avatar_url": user_row.get("avatar_url"),
        "auth_scope": user_row.get("auth_scope") or "user",
        "oa_id": user_row.get("oa_id") or zalo_status.get("oa_id"),
        "last_login_at": user_row.get("last_login_at"),
        "zalo_oa_connected": bool(zalo_status.get("has_access_token")),
    }


def get_saved_redirect_uri() -> str:
    with auth_db() as conn:
        row = conn.execute("SELECT value FROM oauth_settings WHERE key = 'redirect_uri'").fetchone()
        if row and str(row["value"]).strip():
            return str(row["value"]).strip()
    return get_zalo_config()["redirect_uri"]


def set_saved_redirect_uri(uri: str) -> str:
    cleaned = uri.strip()
    if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
        raise HTTPException(422, "Callback URL phải bắt đầu bằng http:// hoặc https://")
    with auth_db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO oauth_settings (key, value, updated_at) VALUES ('redirect_uri', ?, ?)",
            (cleaned, _now_utc().isoformat()),
        )
    return cleaned


class ZaloRedirectConfigInput(BaseModel):
    redirect_uri: str = Field(min_length=8, max_length=500)


@router.post("/zalo/config")
def update_zalo_redirect_config(body: ZaloRedirectConfigInput, response: Response):
    """Save the exact Callback URL (redirect_uri) matching developers.zalo.me to prevent error -14003."""
    response.headers["Cache-Control"] = "no-store"
    saved = set_saved_redirect_uri(body.redirect_uri)
    return {"ok": True, "redirect_uri": saved}


@router.get("/zalo/login-url")
def get_zalo_login_url(
    scope: Literal["user", "oa"] = Query("user"),
    frontend_origin: str | None = Query(None),
    redirect_uri: str | None = Query(None),
    response: Response = None,
):
    """Build a real Zalo OAuth v4 PKCE login URL and persist state in SQLite."""
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    origin = _sanitize_frontend_origin(frontend_origin)
    effective_redirect = (redirect_uri or "").strip() or get_saved_redirect_uri()
    try:
        data = build_permission_url(scope=scope, redirect_uri=effective_redirect)
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None

    # Persist PKCE verifier + web_login metadata in SQLite (also kept in memory by build_permission_url)
    from ..services.zalo_openapi import _PKCE_STATES

    verifier = (_PKCE_STATES.get(data["state"]) or {}).get("code_verifier", "")
    save_pkce_state(
        state=data["state"],
        code_verifier=verifier,
        scope=scope,
        flow="web_login",
        frontend_origin=origin,
    )
    return {
        **data,
        "frontend_origin": origin,
    }


class ExchangeZaloCodeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=1024)
    state: str | None = Field(default=None, max_length=256)
    oa_id: str | None = Field(default=None, max_length=128)


@router.post("/zalo/exchange-code")
async def exchange_zalo_code_from_frontend(body: ExchangeZaloCodeRequest, response: Response):
    """Exchange Zalo authorization_code received at a frontend callback URL for a real SQLite session."""
    response.headers["Cache-Control"] = "no-store"
    persisted = pop_persisted_pkce_state(body.state)
    verifier = (persisted or {}).get("code_verifier") or pop_pkce_verifier(body.state)
    scope = (persisted or {}).get("scope") or ("oa" if body.oa_id else "user")

    try:
        if scope == "oa":
            oa_token = await exchange_code_for_token(code=body.code, code_verifier=verifier, oa_id=body.oa_id)
            oa_name = f"Quản trị viên Zalo OA ({body.oa_id or oa_token.get('oa_id') or 'OA'})"
            oa_avatar = None
            resolved_oa_id = body.oa_id or oa_token.get("oa_id") or "zalo_oa"
            try:
                oa_info = await get_oa_info()
                data = oa_info.get("data") if isinstance(oa_info, dict) else None
                if isinstance(data, dict):
                    oa_name = str(data.get("name") or oa_name)
                    oa_avatar = data.get("avatar")
                    resolved_oa_id = str(data.get("oa_id") or resolved_oa_id)
            except (ZaloConfigError, ZaloAPIError):
                pass

            session_token, _ = create_zalo_user_session(
                zalo_id=f"oa:{resolved_oa_id}",
                display_name=oa_name,
                avatar_url=oa_avatar,
                auth_scope="oa",
                oa_id=resolved_oa_id,
            )
        else:
            token_data = await exchange_user_code_for_token(code=body.code, code_verifier=verifier)
            profile = await get_user_profile(access_token=token_data["access_token"])
            zalo_id = profile["zalo_id"] or f"zalo_{body.code[:12]}"
            session_token, _ = create_zalo_user_session(
                zalo_id=zalo_id,
                display_name=profile["display_name"],
                avatar_url=profile["avatar_url"],
                auth_scope="user",
                user_access_token=token_data["access_token"],
                user_refresh_token=token_data.get("refresh_token"),
            )
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None
    except ZaloAPIError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None

    user_row = _load_session_user(session_token)
    if user_row is None:
        raise HTTPException(500, "Không tạo được phiên đăng nhập Zalo.")

    response.set_cookie(
        key=COOKIE_NAME,
        value=session_token,
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
        max_age=SESSION_DAYS * 86400,
        path="/",
    )
    return {
        "authenticated": True,
        "user": _format_user_payload(user_row),
    }


class ExchangeTicketRequest(BaseModel):
    ticket: str = Field(min_length=8, max_length=256)


@router.post("/exchange-ticket")
def exchange_ticket(body: ExchangeTicketRequest, response: Response):
    """Exchange single-use OAuth redirect ticket for a real session token + user profile."""
    response.headers["Cache-Control"] = "no-store"
    now_iso = _now_utc().isoformat()
    with auth_db() as conn:
        row = conn.execute(
            "SELECT session_token, zalo_id, expires_at FROM oauth_tickets WHERE ticket_sha256 = ?",
            (_sha256(body.ticket.strip()),),
        ).fetchone()
        if row is None or row["expires_at"] <= now_iso:
            raise HTTPException(401, "Mã xác thực đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại bằng Zalo.")
        conn.execute("DELETE FROM oauth_tickets WHERE ticket_sha256 = ?", (_sha256(body.ticket.strip()),))
        session_token = row["session_token"]

    user_row = _load_session_user(session_token)
    if user_row is None:
        raise HTTPException(401, "Phiên đăng nhập không hợp lệ.")

    response.set_cookie(
        key=COOKIE_NAME,
        value=session_token,
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
        max_age=SESSION_DAYS * 86400,
        path="/",
    )
    return {
        "authenticated": True,
        "user": _format_user_payload(user_row),
    }


@router.post("/zalo/refresh")
async def refresh_current_user_zalo_token(
    response: Response,
    authorization: str | None = Header(default=None),
    cfg_session: str | None = Cookie(default=None),
):
    """Refresh the authenticated Zalo user's access_token using stored refresh_token (Zalo OAuth v4)."""
    response.headers["Cache-Control"] = "no-store"
    token = _extract_token(authorization, cfg_session)
    user_row = _load_session_user(token)
    if user_row is None:
        raise HTTPException(401, "Vui lòng đăng nhập bằng Zalo trước.")
    with auth_db() as conn:
        rec = conn.execute(
            "SELECT user_refresh_token FROM zalo_users WHERE zalo_id = ?",
            (user_row["zalo_id"],),
        ).fetchone()
    refresh_tok = (rec["user_refresh_token"] if rec else None) or ""
    if not refresh_tok:
        raise HTTPException(400, "Tài khoản hiện tại không có user refresh_token.")
    try:
        refreshed = await refresh_user_access_token(refresh_token=refresh_tok)
    except ZaloConfigError as exc:
        raise HTTPException(400, str(exc)) from None
    except ZaloAPIError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None
    with auth_db() as conn:
        conn.execute(
            "UPDATE zalo_users SET user_access_token = ?, user_refresh_token = ?, last_login_at = ? WHERE zalo_id = ?",
            (refreshed["access_token"], refreshed["refresh_token"], _now_utc().isoformat(), user_row["zalo_id"]),
        )
    return {"ok": True, "expires_in": refreshed.get("expires_in")}
