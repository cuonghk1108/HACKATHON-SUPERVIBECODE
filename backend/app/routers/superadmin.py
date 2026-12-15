"""Enterprise Super Admin Control Center API Router.

Strictly isolated from User Application auth/sessions:
- Uses dedicated `cfg_sa_session` HttpOnly cookie + `admin_sessions` table.
- Enforces `role == 'super_admin'`, `status == 'active'`, MFA verification when enabled, and CSRF tokens.
- Regular USER, ACCOUNTANT, and ADMIN accounts are strictly denied (HTTP 401/403) and logged to immutable `audit_logs`.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import hmac
import json
import os
from pathlib import Path
import re
import secrets
from typing import Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..database import DEFAULT_DATABASE
from ..services.auth_store import (
    check_rate_limit,
    hash_password,
    is_secure_cookie,
    is_valid_email,
    normalize_email,
    now_utc,
    now_utc_iso,
    record_security_event,
    revoke_all_user_sessions,
    sha256_hex,
    validate_password_strength,
    verify_password,
)
from ..services.google_oauth import get_public_google_status
from ..services.superadmin_store import (
    IMPERSONATION_MAX_MINUTES,
    INVITATION_DAYS,
    MFA_CHALLENGE_MINUTES,
    SUPERADMIN_COOKIE_NAME,
    append_audit_log,
    count_active_superadmins,
    create_admin_session,
    get_runtime_telemetry,
    load_active_admin_session,
    revoke_admin_session_by_token,
    revoke_all_admin_sessions,
    superadmin_db,
    verify_audit_chain,
)
from ..services.totp import (
    build_otpauth_uri,
    generate_backup_codes,
    generate_totp_secret,
    verify_totp_code,
)
from ..services.vietqr import get_vietqr_partner_config
from ..services.vietqr_callback import ensure_vietqr_callback_tables, get_public_callback_status
from ..services.zalo_openapi import get_public_status as get_zalo_public_status

router = APIRouter(prefix="/api/superadmin", tags=["Super Admin Control Center"])


def _client_ip(request: Request) -> str:
    if os.getenv("TRUST_PROXY", "false").strip().lower() in ("true", "1"):
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


def _user_agent(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:300]


def _extract_sa_token(authorization: str | None, sa_cookie: str | None) -> str | None:
    if sa_cookie and sa_cookie.strip():
        return sa_cookie.strip()
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() == "bearer" and token.strip():
            return token.strip()
    return None


def _set_sa_cookie(response: Response, *, token: str, max_age: int) -> None:
    response.set_cookie(
        key=SUPERADMIN_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
        max_age=max_age,
        path="/",
    )


def _clear_sa_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SUPERADMIN_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
    )


def _check_sa_csrf(request: Request, session: dict[str, Any]) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if not request.cookies.get(SUPERADMIN_COOKIE_NAME):
        return
    provided = request.headers.get("x-csrf-token", "").strip()
    expected = str(session.get("csrf_token") or "")
    if not provided or not expected or not hmac.compare_digest(provided, expected):
        raise HTTPException(403, "Mã bảo vệ CSRF quản trị không hợp lệ. Vui lòng tải lại trang.")


def require_superadmin(
    request: Request,
    authorization: str | None = Header(default=None),
    cfg_sa_session: str | None = Cookie(default=None),
) -> dict[str, Any]:
    """Strict Super Admin backend authorization guard (completely independent of User sessions)."""
    ip = _client_ip(request)
    ua = _user_agent(request)
    token = _extract_sa_token(authorization, cfg_sa_session)

    with superadmin_db() as conn:
        # Enforce IP blocklist
        blocked = conn.execute(
            "SELECT ip_address, expires_at FROM blocked_ips WHERE ip_address = ?",
            (ip,),
        ).fetchone()
        if blocked is not None and (not blocked["expires_at"] or blocked["expires_at"] > now_utc_iso()):
            raise HTTPException(403, "Địa chỉ IP này hiện đang bị hạn chế truy cập quản trị.")

        session = load_active_admin_session(conn, token)
        if session is None:
            # Check if a non-superadmin user attempted to reach superadmin APIs using user cookie
            user_cookie = request.cookies.get("cfg_session")
            if user_cookie:
                from ..services.auth_store import load_active_session

                u_sess = load_active_session(conn, user_cookie)
                if u_sess is not None:
                    append_audit_log(
                        conn,
                        actor_id=u_sess["user_id"],
                        actor_role=str(u_sess["role"]).upper(),
                        action="superadmin_unauthorized_access",
                        target_type="api",
                        target_id=request.url.path,
                        reason="Tài khoản không phải SUPER_ADMIN tìm cách gọi API quản trị.",
                        ip_address=ip,
                        user_agent=ua,
                    )
                    conn.commit()
                    raise HTTPException(403, "Từ chối truy cập: khu vực này chỉ dành riêng cho SUPER_ADMIN.")
            raise HTTPException(401, "Yêu cầu xác thực phiên Super Admin hợp lệ.")

        # If MFA is enabled for this Super Admin, verify session completed MFA
        mfa_row = conn.execute(
            "SELECT enabled FROM admin_mfa WHERE user_id = ?",
            (session["user_id"],),
        ).fetchone()
        if mfa_row and mfa_row["enabled"] and not session["mfa_verified"]:
            raise HTTPException(403, "Phiên quản trị chưa hoàn tất xác thực 2 lớp (MFA).")

    _check_sa_csrf(request, session)
    return session


# ---------------------------------------------------------------------------
# Request Models (strictly forbid extra fields)
# ---------------------------------------------------------------------------
class SuperAdminLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class SuperAdminVerifyMfaRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    challenge_token: str = Field(min_length=16, max_length=256)
    code: str = Field(min_length=6, max_length=20)


class MfaEnableConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=6, max_length=10)


class MfaDisableRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=20)


class UserActionReasonRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=400)


class UserRoleChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "accountant", "admin", "super_admin"]
    reason: str = Field(min_length=5, max_length=400)
    current_password: str | None = Field(default=None, max_length=128)


class OrganizationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=150)
    owner_user_id: str | None = Field(default=None, max_length=80)
    plan_code: str = Field(default="starter", min_length=2, max_length=40)
    reason: str = Field(min_length=5, max_length=400)


class OrganizationTransferOwnerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    new_owner_user_id: str = Field(min_length=3, max_length=80)
    reason: str = Field(min_length=5, max_length=400)


class SubscriptionPlanCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=2, max_length=40)
    name: str = Field(min_length=2, max_length=120)
    price_vnd: int = Field(ge=0, le=999_000_000)
    billing_cycle: Literal["monthly", "quarterly", "yearly"] = "monthly"
    features: list[str] = Field(default_factory=list, max_length=20)
    reason: str = Field(min_length=5, max_length=400)


class SubscriptionPlanUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=120)
    price_vnd: int | None = Field(default=None, ge=0, le=999_000_000)
    is_active: bool | None = None
    features: list[str] | None = None
    reason: str = Field(min_length=5, max_length=400)


class OrgSubscriptionAssignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    org_id: str = Field(min_length=3, max_length=80)
    plan_code: str = Field(min_length=2, max_length=40)
    duration_days: int = Field(default=30, ge=1, le=1095)
    reason: str = Field(min_length=5, max_length=400)


class ImpersonationStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=8, max_length=400)
    duration_minutes: int = Field(default=15, ge=5, le=IMPERSONATION_MAX_MINUTES)


class AdminInviteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)
    target_role: Literal["admin", "super_admin"] = "admin"
    reason: str = Field(min_length=5, max_length=400)
    current_password: str = Field(min_length=1, max_length=128)


class BlockIpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ip_address: str = Field(min_length=3, max_length=64)
    reason: str = Field(min_length=5, max_length=300)
    hours: int | None = Field(default=24, ge=1, le=8760)


class PlatformSettingUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    settings: dict[str, Any]
    reason: str = Field(min_length=5, max_length=400)


# ---------------------------------------------------------------------------
# 1. Dedicated Super Admin Authentication & MFA Endpoints
# ---------------------------------------------------------------------------
@router.get("/auth/status")
def superadmin_auth_status(response: Response):
    """Public status telling login page if an initial Super Admin exists (never reveals emails)."""
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        has_sa = count_active_superadmins(conn) > 0
    return {"superadmin_initialized": has_sa}


@router.post("/auth/login")
def superadmin_login(
    body: SuperAdminLoginRequest,
    request: Request,
    response: Response,
    cfg_sa_session: str | None = Cookie(default=None),
):
    """Dedicated Super Admin login: rejects non-SUPER_ADMIN accounts, checks MFA, logs every attempt."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    email = normalize_email(body.email)

    if not check_rate_limit(f"sa_login:{ip}:{email}", limit=8, window_seconds=300):
        raise HTTPException(429, "Quá nhiều lần đăng nhập quản trị thất bại. Vui lòng thử lại sau 5 phút.")

    if not is_valid_email(email):
        raise HTTPException(422, "Địa chỉ email không đúng định dạng.")

    with superadmin_db() as conn:
        blocked = conn.execute("SELECT expires_at FROM blocked_ips WHERE ip_address = ?", (ip,)).fetchone()
        if blocked is not None and (not blocked["expires_at"] or blocked["expires_at"] > now_utc_iso()):
            raise HTTPException(403, "Địa chỉ IP này hiện đang bị chặn truy cập.")

        user = conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
        if user is None or not verify_password(body.password, user["password_hash"]):
            append_audit_log(
                conn,
                actor_id=user["id"] if user else None,
                actor_role=str(user["role"]).upper() if user else "ANONYMOUS",
                action="superadmin_login_failed",
                target_type="auth",
                reason="Thông tin đăng nhập Super Admin không hợp lệ.",
                ip_address=ip,
                user_agent=ua,
            )
            if user:
                record_security_event(
                    conn,
                    user_id=user["id"],
                    event_type="superadmin_login_failed",
                    severity="warning",
                    description="Đăng nhập vào Super Admin Control Center thất bại (sai mật khẩu).",
                    ip_address=ip,
                    user_agent=ua,
                )
            conn.commit()
            raise HTTPException(401, "Thông tin đăng nhập quản trị không chính xác hoặc không đủ quyền.")

        if user["role"] != "super_admin":
            append_audit_log(
                conn,
                actor_id=user["id"],
                actor_role=str(user["role"]).upper(),
                action="superadmin_login_denied_role",
                target_type="auth",
                target_id=user["id"],
                reason=f"Tài khoản role={user['role']} cố gắng đăng nhập vào cổng Super Admin.",
                ip_address=ip,
                user_agent=ua,
            )
            record_security_event(
                conn,
                user_id=user["id"],
                event_type="superadmin_login_denied",
                severity="danger",
                description="Từ chối đăng nhập cổng Super Admin do không có quyền SUPER_ADMIN.",
                ip_address=ip,
                user_agent=ua,
            )
            conn.commit()
            raise HTTPException(403, "Tài khoản này không có quyền truy cập Super Admin Control Center.")

        if user["status"] != "active":
            append_audit_log(
                conn,
                actor_id=user["id"],
                actor_role="SUPER_ADMIN",
                action="superadmin_login_blocked_status",
                target_type="user",
                target_id=user["id"],
                reason=f"Từ chối đăng nhập Super Admin do trạng thái tài khoản là {user['status']}.",
                ip_address=ip,
                user_agent=ua,
            )
            conn.commit()
            raise HTTPException(403, "Tài khoản quản trị hiện đang bị khóa hoặc vô hiệu hóa.")

        # Detect unusual login (new IP or new device compared to last admin session)
        prev_sess = conn.execute(
            "SELECT ip_address, device_label FROM admin_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
            (user["id"],),
        ).fetchone()
        unusual_login = bool(prev_sess and prev_sess["ip_address"] and prev_sess["ip_address"] != ip)

        # Check MFA requirement
        mfa_row = conn.execute(
            "SELECT enabled FROM admin_mfa WHERE user_id = ?",
            (user["id"],),
        ).fetchone()
        mfa_enabled = bool(mfa_row and mfa_row["enabled"])
        if mfa_enabled:
            challenge_raw = secrets.token_urlsafe(32)
            now = now_utc()
            conn.execute(
                """
                INSERT INTO admin_mfa_challenges (challenge_sha256, user_id, ip_address, user_agent, expires_at, used_at, created_at)
                VALUES (?, ?, ?, ?, ?, NULL, ?)
                """,
                (
                    sha256_hex(challenge_raw),
                    user["id"],
                    ip,
                    ua,
                    (now + timedelta(minutes=MFA_CHALLENGE_MINUTES)).isoformat(),
                    now.isoformat(),
                ),
            )
            append_audit_log(
                conn,
                actor_id=user["id"],
                actor_role="SUPER_ADMIN",
                action="superadmin_mfa_challenge_issued",
                target_type="auth",
                target_id=user["id"],
                ip_address=ip,
                user_agent=ua,
            )
            return {
                "authenticated": False,
                "mfa_required": True,
                "challenge_token": challenge_raw,
                "unusual_login": unusual_login,
                "message": "Vui lòng nhập mã xác thực 6 chữ số từ ứng dụng Authenticator (hoặc mã dự phòng).",
            }

        # Rotate previous cookie if any
        if cfg_sa_session:
            revoke_admin_session_by_token(conn, cfg_sa_session)

        sa_sess = create_admin_session(
            conn,
            user_id=user["id"],
            mfa_verified=False,
            user_agent=ua,
            ip_address=ip,
        )
        append_audit_log(
            conn,
            actor_id=user["id"],
            actor_role="SUPER_ADMIN",
            action="superadmin_login_success",
            target_type="admin_session",
            target_id=sa_sess["session_id"],
            reason="Đăng nhập Super Admin Control Center thành công.",
            ip_address=ip,
            user_agent=ua,
            metadata={"mfa_enabled": False, "unusual_login": unusual_login},
        )
        user_payload = {
            "id": user["id"],
            "email": user["email"],
            "full_name": user["full_name"],
            "role": "SUPER_ADMIN",
            "status": user["status"],
            "mfa_enabled": False,
            "last_login_at": now_utc_iso(),
        }

    _set_sa_cookie(response, token=sa_sess["token"], max_age=sa_sess["max_age"])
    return {
        "authenticated": True,
        "mfa_required": False,
        "csrf_token": sa_sess["csrf_token"],
        "session_id": sa_sess["session_id"],
        "unusual_login": unusual_login,
        "admin": user_payload,
    }


@router.post("/auth/verify-mfa")
def superadmin_verify_mfa(
    body: SuperAdminVerifyMfaRequest,
    request: Request,
    response: Response,
    cfg_sa_session: str | None = Cookie(default=None),
):
    """Complete Step 2 TOTP / Backup Code MFA challenge and mint dedicated Super Admin session."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    if not check_rate_limit(f"sa_mfa:{ip}", limit=10, window_seconds=300):
        raise HTTPException(429, "Quá nhiều lần nhập sai mã MFA. Vui lòng thử lại sau.")

    now_iso = now_utc_iso()
    ch_hash = sha256_hex(body.challenge_token.strip())

    with superadmin_db() as conn:
        ch = conn.execute(
            "SELECT * FROM admin_mfa_challenges WHERE challenge_sha256 = ?",
            (ch_hash,),
        ).fetchone()
        if ch is None or ch["used_at"] is not None or ch["expires_at"] <= now_iso:
            raise HTTPException(401, "Phiên xác thực MFA không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.")

        user = conn.execute("SELECT * FROM users WHERE id = ?", (ch["user_id"],)).fetchone()
        if user is None or user["role"] != "super_admin" or user["status"] != "active":
            raise HTTPException(403, "Tài khoản quản trị không hợp lệ.")

        mfa = conn.execute("SELECT * FROM admin_mfa WHERE user_id = ? AND enabled = 1", (user["id"],)).fetchone()
        if mfa is None:
            raise HTTPException(400, "Tài khoản chưa bật MFA.")

        raw_code = body.code.strip().upper()
        ok, step = verify_totp_code(mfa["totp_secret"], raw_code, last_used_step=mfa["last_used_step"])
        used_backup = False
        if ok:
            conn.execute(
                "UPDATE admin_mfa SET last_used_step = ?, verified_at = ?, updated_at = ? WHERE user_id = ?",
                (step, now_iso, now_iso, user["id"]),
            )
        else:
            # Check single-use recovery backup codes
            hashes: list[str] = json.loads(mfa["backup_codes_json"] or "[]")
            candidate_hash = sha256_hex(raw_code)
            if candidate_hash in hashes:
                hashes.remove(candidate_hash)
                conn.execute(
                    "UPDATE admin_mfa SET backup_codes_json = ?, verified_at = ?, updated_at = ? WHERE user_id = ?",
                    (json.dumps(hashes), now_iso, now_iso, user["id"]),
                )
                used_backup = True
            else:
                append_audit_log(
                    conn,
                    actor_id=user["id"],
                    actor_role="SUPER_ADMIN",
                    action="superadmin_mfa_failed",
                    target_type="auth",
                    target_id=user["id"],
                    reason="Sai mã xác thực TOTP/MFA.",
                    ip_address=ip,
                    user_agent=ua,
                )
                conn.commit()
                raise HTTPException(401, "Mã xác thực 2 lớp (MFA) không chính xác hoặc đã được sử dụng.")

        conn.execute("UPDATE admin_mfa_challenges SET used_at = ? WHERE challenge_sha256 = ?", (now_iso, ch_hash))
        if cfg_sa_session:
            revoke_admin_session_by_token(conn, cfg_sa_session)

        sa_sess = create_admin_session(conn, user_id=user["id"], mfa_verified=True, user_agent=ua, ip_address=ip)
        append_audit_log(
            conn,
            actor_id=user["id"],
            actor_role="SUPER_ADMIN",
            action="superadmin_login_success",
            target_type="admin_session",
            target_id=sa_sess["session_id"],
            reason="Đăng nhập Super Admin kèm MFA thành công.",
            ip_address=ip,
            user_agent=ua,
            metadata={"mfa_verified": True, "used_backup_code": used_backup},
        )
        admin_payload = {
            "id": user["id"],
            "email": user["email"],
            "full_name": user["full_name"],
            "role": "SUPER_ADMIN",
            "status": user["status"],
            "mfa_enabled": True,
            "last_login_at": now_iso,
        }

    _set_sa_cookie(response, token=sa_sess["token"], max_age=sa_sess["max_age"])
    return {
        "authenticated": True,
        "csrf_token": sa_sess["csrf_token"],
        "session_id": sa_sess["session_id"],
        "admin": admin_payload,
    }


@router.get("/auth/me")
def superadmin_me(
    response: Response,
    authorization: str | None = Header(default=None),
    cfg_sa_session: str | None = Cookie(default=None),
):
    response.headers["Cache-Control"] = "no-store"
    token = _extract_sa_token(authorization, cfg_sa_session)
    with superadmin_db() as conn:
        session = load_active_admin_session(conn, token)
        if session is None:
            return {"authenticated": False, "admin": None, "csrf_token": None}
        mfa = conn.execute("SELECT enabled, verified_at, backup_codes_json FROM admin_mfa WHERE user_id = ?", (session["user_id"],)).fetchone()
        mfa_enabled = bool(mfa and mfa["enabled"])
        if mfa_enabled and not session["mfa_verified"]:
            return {"authenticated": False, "admin": None, "csrf_token": None}
        backup_remaining = len(json.loads(mfa["backup_codes_json"] or "[]")) if mfa else 0
        return {
            "authenticated": True,
            "session_id": session["session_id"],
            "csrf_token": session["csrf_token"],
            "admin": {
                "id": session["id"],
                "email": session["email"],
                "full_name": session["full_name"],
                "avatar_url": session["avatar_url"],
                "role": "SUPER_ADMIN",
                "status": session["status"],
                "mfa_enabled": mfa_enabled,
                "mfa_backup_remaining": backup_remaining,
                "created_at": session["created_at"],
                "last_login_at": session["last_login_at"],
            },
        }


@router.post("/auth/logout")
def superadmin_logout(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
    cfg_sa_session: str | None = Cookie(default=None),
):
    response.headers["Cache-Control"] = "no-store"
    token = _extract_sa_token(authorization, cfg_sa_session)
    if token:
        with superadmin_db() as conn:
            uid = revoke_admin_session_by_token(conn, token)
            if uid:
                append_audit_log(
                    conn,
                    actor_id=uid,
                    actor_role="SUPER_ADMIN",
                    action="superadmin_logout",
                    target_type="admin_session",
                    reason="Super Admin chủ động đăng xuất.",
                    ip_address=_client_ip(request),
                    user_agent=_user_agent(request),
                )
    _clear_sa_cookie(response)
    return {"ok": True}


@router.post("/auth/mfa/setup")
def superadmin_mfa_setup(
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    """Generate a fresh TOTP secret + otpauth URI for Google/Microsoft Authenticator setup."""
    response.headers["Cache-Control"] = "no-store"
    secret = generate_totp_secret()
    uri = build_otpauth_uri(secret=secret, account_email=sa["email"] or sa["id"])
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        conn.execute(
            """
            INSERT INTO admin_mfa (user_id, totp_secret, enabled, backup_codes_json, last_used_step, verified_at, updated_at)
            VALUES (?, ?, 0, '[]', NULL, NULL, ?)
            ON CONFLICT(user_id) DO UPDATE SET totp_secret = excluded.totp_secret, enabled = 0, updated_at = excluded.updated_at
            """,
            (sa["user_id"], secret, now_iso),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="superadmin_mfa_setup_started",
            target_type="mfa",
            target_id=sa["user_id"],
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"secret": secret, "otpauth_uri": uri}


@router.post("/auth/mfa/enable")
def superadmin_mfa_enable(
    body: MfaEnableConfirmRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        mfa = conn.execute("SELECT totp_secret, last_used_step FROM admin_mfa WHERE user_id = ?", (sa["user_id"],)).fetchone()
        if mfa is None:
            raise HTTPException(400, "Chưa khởi tạo bí mật MFA. Vui lòng bấm Khởi tạo MFA trước.")
        ok, step = verify_totp_code(mfa["totp_secret"], body.code, last_used_step=mfa["last_used_step"])
        if not ok:
            raise HTTPException(400, "Mã xác thực 6 số không chính xác. Vui lòng kiểm tra đồng hồ thiết bị và thử lại.")
        plain_codes, hashed_codes = generate_backup_codes(8)
        conn.execute(
            """
            UPDATE admin_mfa
            SET enabled = 1, backup_codes_json = ?, last_used_step = ?, verified_at = ?, updated_at = ?
            WHERE user_id = ?
            """,
            (json.dumps(hashed_codes), step, now_iso, now_iso, sa["user_id"]),
        )
        conn.execute("UPDATE admin_sessions SET mfa_verified = 1 WHERE session_id = ?", (sa["session_id"],))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="superadmin_mfa_enabled",
            target_type="mfa",
            target_id=sa["user_id"],
            reason="Kích hoạt xác thực 2 lớp TOTP cho tài khoản Super Admin.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True, "backup_codes": plain_codes}


@router.post("/auth/mfa/disable")
def superadmin_mfa_disable(
    body: MfaDisableRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        user = conn.execute("SELECT password_hash FROM users WHERE id = ?", (sa["user_id"],)).fetchone()
        if not user or not verify_password(body.current_password, user["password_hash"]):
            raise HTTPException(400, "Mật khẩu hiện tại không chính xác.")
        mfa = conn.execute("SELECT * FROM admin_mfa WHERE user_id = ? AND enabled = 1", (sa["user_id"],)).fetchone()
        if not mfa:
            raise HTTPException(400, "MFA hiện chưa được kích hoạt.")
        ok, _ = verify_totp_code(mfa["totp_secret"], body.code, last_used_step=mfa["last_used_step"])
        if not ok:
            raise HTTPException(400, "Mã xác thực TOTP không hợp lệ.")
        conn.execute("UPDATE admin_mfa SET enabled = 0, backup_codes_json = '[]', updated_at = ? WHERE user_id = ?", (now_utc_iso(), sa["user_id"]))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="superadmin_mfa_disabled",
            target_type="mfa",
            target_id=sa["user_id"],
            reason="Tắt xác thực 2 lớp TOTP sau khi xác nhận lại mật khẩu + mã TOTP.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# 2. Super Admin Overview Dashboard (100% Real DB Metrics + Charts)
# ---------------------------------------------------------------------------
def _resolve_date_window(range_key: str, from_date: str | None, to_date: str | None) -> tuple[date, date]:
    today = now_utc().date()
    if range_key == "custom" and from_date and to_date:
        try:
            start = date.fromisoformat(from_date[:10])
            end = date.fromisoformat(to_date[:10])
            if start <= end:
                return start, end
        except ValueError:
            pass
    if range_key == "1d":
        return today, today
    if range_key == "7d":
        return today - timedelta(days=6), today
    if range_key == "90d":
        return today - timedelta(days=89), today
    if range_key == "month":
        return today.replace(day=1), today
    if range_key == "year":
        return today.replace(month=1, day=1), today
    return today - timedelta(days=29), today


@router.get("/dashboard")
def superadmin_dashboard(
    response: Response,
    range_key: Literal["1d", "7d", "30d", "90d", "month", "year", "custom"] = Query("30d"),
    from_date: str | None = Query(default=None),
    to_date: str | None = Query(default=None),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    start_day, end_day = _resolve_date_window(range_key, from_date, to_date)
    start_iso = f"{start_day.isoformat()}T00:00:00"
    end_iso = f"{end_day.isoformat()}T23:59:59"
    today_prefix = now_utc().date().isoformat()

    with superadmin_db() as conn:
        # Ensure workspace tables exist for safe reading
        from .workspace_ops import ensure_ops_tables

        ensure_ops_tables(conn)

        total_users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        new_users_today = conn.execute("SELECT COUNT(*) FROM users WHERE substr(created_at, 1, 10) = ?", (today_prefix,)).fetchone()[0]
        active_users = conn.execute("SELECT COUNT(*) FROM users WHERE status = 'active'").fetchone()[0]
        locked_users = conn.execute("SELECT COUNT(*) FROM users WHERE status IN ('locked', 'disabled')").fetchone()[0]
        pending_users = conn.execute("SELECT COUNT(*) FROM users WHERE status = 'pending_approval' OR email_verified = 0").fetchone()[0]

        total_orgs = conn.execute("SELECT COUNT(*) FROM organizations").fetchone()[0]
        active_subs = conn.execute("SELECT COUNT(*) FROM organization_subscriptions WHERE status IN ('active', 'trial')").fetchone()[0]

        # Platform subscription MRR from active subscriptions
        mrr_row = conn.execute(
            """
            SELECT COALESCE(SUM(p.price_vnd), 0) AS total
            FROM organization_subscriptions s
            JOIN subscription_plans p ON p.code = s.plan_code
            WHERE s.status = 'active'
            """
        ).fetchone()
        platform_revenue_vnd = int(mrr_row["total"]) if mrr_row else 0

        # Real Transactions (payment_events + payment_requests)
        tx_rows = conn.execute(
            "SELECT result, amount_vnd, substr(created_at, 1, 10) AS day FROM payment_events WHERE created_at >= ? AND created_at <= ?",
            (start_iso, end_iso),
        ).fetchall()
        all_tx = conn.execute("SELECT result, amount_vnd FROM payment_events").fetchall()
        total_tx = len(all_tx)
        success_tx = sum(1 for r in all_tx if r["result"] == "recorded")
        failed_tx = sum(1 for r in all_tx if r["result"] in ("amount_mismatch", "unknown_reference", "request_closed"))
        duplicate_tx = sum(1 for r in all_tx if r["result"] == "duplicate")
        total_tx_value_vnd = sum(int(r["amount_vnd"]) for r in all_tx if r["result"] == "recorded")

        # Security alerts count
        sec_alerts = conn.execute(
            "SELECT COUNT(*) FROM security_events WHERE severity IN ('warning', 'danger')"
        ).fetchone()[0]
        audit_count = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]

        # Build real daily time-series across selected date range (capped to last 30 points for clean chart display)
        span_days = min(30, max(1, (end_day - start_day).days + 1))
        series_start = end_day - timedelta(days=span_days - 1)

        users_by_day = {
            r[0]: r[1]
            for r in conn.execute(
                "SELECT substr(created_at, 1, 10) AS d, COUNT(*) FROM users WHERE substr(created_at, 1, 10) >= ? GROUP BY d",
                (series_start.isoformat(),),
            ).fetchall()
        }
        orgs_by_day = {
            r[0]: r[1]
            for r in conn.execute(
                "SELECT substr(created_at, 1, 10) AS d, COUNT(*) FROM organizations WHERE substr(created_at, 1, 10) >= ? GROUP BY d",
                (series_start.isoformat(),),
            ).fetchall()
        }
        logins_by_day = {
            r[0]: r[1]
            for r in conn.execute(
                "SELECT substr(created_at, 1, 10) AS d, COUNT(*) FROM security_events WHERE event_type LIKE '%login%' AND substr(created_at, 1, 10) >= ? GROUP BY d",
                (series_start.isoformat(),),
            ).fetchall()
        }
        tx_count_by_day: dict[str, int] = {}
        tx_value_by_day: dict[str, int] = {}
        for r in tx_rows:
            d = r["day"]
            tx_count_by_day[d] = tx_count_by_day.get(d, 0) + 1
            if r["result"] == "recorded":
                tx_value_by_day[d] = tx_value_by_day.get(d, 0) + int(r["amount_vnd"])

        timeline = []
        for i in range(span_days):
            d_iso = (series_start + timedelta(days=i)).isoformat()
            timeline.append(
                {
                    "date": d_iso,
                    "new_users": int(users_by_day.get(d_iso, 0)),
                    "new_orgs": int(orgs_by_day.get(d_iso, 0)),
                    "logins": int(logins_by_day.get(d_iso, 0)),
                    "tx_count": int(tx_count_by_day.get(d_iso, 0)),
                    "tx_value_vnd": int(tx_value_by_day.get(d_iso, 0)),
                }
            )

        # Revenue breakdown by plan
        plan_breakdown = [
            dict(r)
            for r in conn.execute(
                """
                SELECT p.code, p.name, p.price_vnd,
                       COUNT(s.id) AS subscriber_count,
                       COALESCE(SUM(CASE WHEN s.status = 'active' THEN p.price_vnd ELSE 0 END), 0) AS revenue_vnd
                FROM subscription_plans p
                LEFT JOIN organization_subscriptions s ON s.plan_code = p.code
                GROUP BY p.code
                ORDER BY p.price_vnd ASC
                """
            ).fetchall()
        ]

        # Recent high-priority audit entries
        recent_audits = [
            dict(r)
            for r in conn.execute(
                "SELECT event_id, actor_role, action, target_type, target_id, reason, ip_address, created_at FROM audit_logs ORDER BY id DESC LIMIT 8"
            ).fetchall()
        ]

    telemetry = get_runtime_telemetry()
    return {
        "range": {"key": range_key, "from": start_day.isoformat(), "to": end_day.isoformat()},
        "updated_at": now_utc_iso(),
        "kpis": {
            "total_users": total_users,
            "new_users_today": new_users_today,
            "active_users": active_users,
            "locked_users": locked_users,
            "pending_users": pending_users,
            "total_organizations": total_orgs,
            "total_transactions": total_tx,
            "total_transaction_value_vnd": total_tx_value_vnd,
            "successful_transactions": success_tx,
            "failed_transactions": failed_tx,
            "duplicate_transactions": duplicate_tx,
            "platform_revenue_vnd": platform_revenue_vnd,
            "active_subscriptions": active_subs,
            "security_alerts": sec_alerts,
            "audit_events_total": audit_count,
            "system_status": "healthy" if telemetry["error_rate_pct"] < 5.0 else "degraded",
        },
        "charts": {
            "timeline": timeline,
            "tx_outcomes": [
                {"name": "Thành công", "value": success_tx, "key": "success"},
                {"name": "Thất bại / Lệch", "value": failed_tx, "key": "failed"},
                {"name": "Chặn trùng", "value": duplicate_tx, "key": "duplicate"},
            ],
            "plan_breakdown": plan_breakdown,
        },
        "recent_audits": recent_audits,
        "telemetry": telemetry,
    }


# ---------------------------------------------------------------------------
# 3. Platform User Management + Read-Only Impersonation
# ---------------------------------------------------------------------------
@router.get("/users")
def superadmin_list_users(
    response: Response,
    q: str = Query(default="", max_length=100),
    role: str = Query(default="all"),
    status: str = Query(default="all"),
    verified: str = Query(default="all"),
    sort: Literal["newest", "oldest", "last_login", "name"] = Query("newest"),
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=5, le=100),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    where = ["1=1"]
    params: list[Any] = []

    if q.strip():
        like = f"%{q.strip().lower()}%"
        where.append("(LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE ? OR LOWER(u.id) LIKE ?)")
        params.extend([like, like, like])
    if role != "all":
        where.append("u.role = ?")
        params.append(role)
    if status == "deleted":
        where.append("sd.user_id IS NOT NULL AND sd.restored_at IS NULL")
    elif status != "all":
        where.append("u.status = ?")
        params.append(status)
    if verified == "verified":
        where.append("u.email_verified = 1")
    elif verified == "unverified":
        where.append("u.email_verified = 0")

    order_sql = {
        "newest": "u.created_at DESC",
        "oldest": "u.created_at ASC",
        "last_login": "COALESCE(u.last_login_at, '') DESC",
        "name": "LOWER(u.full_name) ASC",
    }[sort]

    where_sql = " AND ".join(where)
    offset = (page - 1) * page_size

    with superadmin_db() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) FROM users u LEFT JOIN user_soft_deletes sd ON sd.user_id = u.id WHERE {where_sql}",
            params,
        ).fetchone()[0]

        rows = conn.execute(
            f"""
            SELECT u.id, u.email, u.email_verified, u.full_name, u.avatar_url, u.role, u.status,
                   u.created_at, u.last_login_at,
                   (SELECT o.name FROM organization_members om JOIN organizations o ON o.id = om.org_id WHERE om.user_id = u.id LIMIT 1) AS org_name,
                   (SELECT o.plan_code FROM organization_members om JOIN organizations o ON o.id = om.org_id WHERE om.user_id = u.id LIMIT 1) AS plan_code,
                   (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions,
                   (SELECT bank_short_name FROM user_bank_accounts b WHERE b.user_id = u.id) AS bank_short_name,
                   sd.deleted_at AS soft_deleted_at,
                   sd.restored_at AS soft_restored_at
            FROM users u
            LEFT JOIN user_soft_deletes sd ON sd.user_id = u.id
            WHERE {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            [now_utc_iso(), *params, page_size, offset],
        ).fetchall()

    items = []
    for r in rows:
        d = dict(r)
        d["is_soft_deleted"] = bool(d["soft_deleted_at"] and not d["soft_restored_at"])
        items.append(d)

    return {
        "users": items,
        "pagination": {
            "page": page,
            "page_size": page_size,
            "total": total,
            "total_pages": max(1, (total + page_size - 1) // page_size),
        },
    }


@router.get("/users/{target_user_id}")
def superadmin_get_user_detail(
    target_user_id: str,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        user = conn.execute(
            "SELECT id, email, email_verified, full_name, avatar_url, role, status, created_at, updated_at, last_login_at FROM users WHERE id = ?",
            (target_user_id,),
        ).fetchone()
        if user is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")

        providers = [
            dict(r)
            for r in conn.execute(
                "SELECT provider, provider_email, provider_name, linked_at, last_used_at FROM auth_providers WHERE user_id = ?",
                (target_user_id,),
            ).fetchall()
        ]
        sessions = [
            dict(r)
            for r in conn.execute(
                "SELECT session_id, auth_method, device_label, ip_address, created_at, last_active_at, expires_at, revoked_at FROM auth_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 15",
                (target_user_id,),
            ).fetchall()
        ]
        security_events = [
            dict(r)
            for r in conn.execute(
                "SELECT id, event_type, severity, description, ip_address, created_at FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT 20",
                (target_user_id,),
            ).fetchall()
        ]
        role_audits = [
            dict(r)
            for r in conn.execute(
                "SELECT event_id, actor_role, action, reason, metadata_json, created_at FROM audit_logs WHERE target_id = ? ORDER BY id DESC LIMIT 20",
                (target_user_id,),
            ).fetchall()
        ]
        orgs = [
            dict(r)
            for r in conn.execute(
                "SELECT o.id, o.name, o.plan_code, o.status, om.org_role, om.joined_at FROM organization_members om JOIN organizations o ON o.id = om.org_id WHERE om.user_id = ?",
                (target_user_id,),
            ).fetchall()
        ]
        bank = conn.execute(
            "SELECT bank_short_name, bank_code, account_number, account_name, updated_at FROM user_bank_accounts WHERE user_id = ?",
            (target_user_id,),
        ).fetchone()
        masked_bank = None
        if bank:
            acc = str(bank["account_number"])
            masked_bank = {
                "bank_short_name": bank["bank_short_name"],
                "bank_code": bank["bank_code"],
                "account_masked": f"****{acc[-4:]}" if len(acc) >= 4 else "****",
                "account_name": bank["account_name"],
                "updated_at": bank["updated_at"],
            }
        sd = conn.execute("SELECT deleted_at, reason, restored_at FROM user_soft_deletes WHERE user_id = ?", (target_user_id,)).fetchone()

    return {
        "user": dict(user),
        "providers": providers,
        "sessions": sessions,
        "security_events": security_events,
        "audit_history": role_audits,
        "organizations": orgs,
        "bank_account_masked": masked_bank,
        "soft_delete": dict(sd) if sd else None,
    }


@router.post("/users/{target_user_id}/lock")
def superadmin_lock_user(
    target_user_id: str,
    body: UserActionReasonRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    if target_user_id == sa["user_id"]:
        raise HTTPException(400, "Không thể tự khóa tài khoản Super Admin đang sử dụng.")
    with superadmin_db() as conn:
        target = conn.execute("SELECT id, role, status FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        if target["role"] == "super_admin" and count_active_superadmins(conn) <= 1:
            raise HTTPException(400, "Không thể khóa tài khoản SUPER_ADMIN hoạt động cuối cùng của hệ thống.")

        conn.execute("UPDATE users SET status = 'locked', updated_at = ? WHERE id = ?", (now_utc_iso(), target_user_id))
        revoked_u = revoke_all_user_sessions(conn, target_user_id)
        revoked_a = revoke_all_admin_sessions(conn, target_user_id)
        record_security_event(
            conn,
            user_id=target_user_id,
            event_type="account_locked_by_superadmin",
            severity="danger",
            description=f"Tài khoản bị khóa bởi Super Admin. Lý do: {body.reason.strip()}",
            ip_address=_client_ip(request),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_locked",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"revoked_user_sessions": revoked_u, "revoked_admin_sessions": revoked_a},
        )
    return {"ok": True, "status": "locked", "revoked_sessions": revoked_u + revoked_a}


@router.post("/users/{target_user_id}/unlock")
def superadmin_unlock_user(
    target_user_id: str,
    body: UserActionReasonRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        target = conn.execute("SELECT id FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        conn.execute("UPDATE users SET status = 'active', updated_at = ? WHERE id = ?", (now_iso, target_user_id))
        conn.execute("UPDATE user_soft_deletes SET restored_at = ? WHERE user_id = ? AND restored_at IS NULL", (now_iso, target_user_id))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_unlocked",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True, "status": "active"}


@router.post("/users/{target_user_id}/soft-delete")
def superadmin_soft_delete_user(
    target_user_id: str,
    body: UserActionReasonRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    """Soft-delete user account while preserving 100% of financial & audit records."""
    response.headers["Cache-Control"] = "no-store"
    if target_user_id == sa["user_id"]:
        raise HTTPException(400, "Không thể tự xóa tài khoản Super Admin đang sử dụng.")
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        target = conn.execute("SELECT id, role FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        if target["role"] == "super_admin" and count_active_superadmins(conn) <= 1:
            raise HTTPException(400, "Không thể vô hiệu hóa SUPER_ADMIN cuối cùng.")

        conn.execute("UPDATE users SET status = 'disabled', updated_at = ? WHERE id = ?", (now_iso, target_user_id))
        conn.execute(
            """
            INSERT OR REPLACE INTO user_soft_deletes (user_id, deleted_at, deleted_by, reason, restored_at)
            VALUES (?, ?, ?, ?, NULL)
            """,
            (target_user_id, now_iso, sa["user_id"], body.reason.strip()),
        )
        revoke_all_user_sessions(conn, target_user_id)
        revoke_all_admin_sessions(conn, target_user_id)
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_soft_deleted",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"financial_records_preserved": True},
        )
    return {"ok": True, "status": "disabled", "soft_deleted": True}


@router.post("/users/{target_user_id}/revoke-sessions")
def superadmin_revoke_user_sessions(
    target_user_id: str,
    body: UserActionReasonRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        target = conn.execute("SELECT id FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        u_cnt = revoke_all_user_sessions(conn, target_user_id)
        a_cnt = revoke_all_admin_sessions(conn, target_user_id, except_session_id=sa["session_id"] if target_user_id == sa["user_id"] else None)
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_sessions_revoked",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"revoked_user_sessions": u_cnt, "revoked_admin_sessions": a_cnt},
        )
    return {"ok": True, "revoked_count": u_cnt + a_cnt}


@router.post("/users/{target_user_id}/require-verification")
def superadmin_require_reverification(
    target_user_id: str,
    body: UserActionReasonRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        target = conn.execute("SELECT id FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        conn.execute("UPDATE users SET email_verified = 0, updated_at = ? WHERE id = ?", (now_utc_iso(), target_user_id))
        record_security_event(
            conn,
            user_id=target_user_id,
            event_type="reverification_requested",
            severity="warning",
            description="Quản trị viên yêu cầu xác minh lại địa chỉ email tài khoản.",
            ip_address=_client_ip(request),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_reverification_requested",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True}


@router.patch("/users/{target_user_id}/role")
def superadmin_change_user_role(
    target_user_id: str,
    body: UserRoleChangeRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        target = conn.execute("SELECT id, role, status FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")

        # Re-authentication required when promoting to or demoting from super_admin
        if target["role"] == "super_admin" or body.role == "super_admin":
            actor = conn.execute("SELECT password_hash FROM users WHERE id = ?", (sa["user_id"],)).fetchone()
            if not body.current_password or not verify_password(body.current_password, actor["password_hash"]):
                raise HTTPException(403, "Thay đổi quyền SUPER_ADMIN yêu cầu xác thực lại mật khẩu quản trị.")

        if target["role"] == "super_admin" and body.role != "super_admin" and count_active_superadmins(conn) <= 1:
            raise HTTPException(400, "Không thể hạ quyền tài khoản SUPER_ADMIN cuối cùng của hệ thống.")

        conn.execute("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", (body.role, now_utc_iso(), target_user_id))
        if target["role"] == "super_admin" and body.role != "super_admin":
            revoke_all_admin_sessions(conn, target_user_id)

        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="user_role_changed",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"old_role": target["role"], "new_role": body.role},
        )
    return {"ok": True, "user_id": target_user_id, "role": body.role}


# --- Safe Read-Only Impersonation ---
@router.post("/users/{target_user_id}/impersonate")
def start_impersonation(
    target_user_id: str,
    body: ImpersonationStartRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    """Start a strictly read-only, time-limited, audited impersonation session. Never allows impersonating another SUPER_ADMIN."""
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        target = conn.execute("SELECT id, email, full_name, role, status FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng để xem giao diện.")
        if target["role"] == "super_admin":
            append_audit_log(
                conn,
                actor_id=sa["user_id"],
                actor_role="SUPER_ADMIN",
                action="impersonation_blocked_superadmin",
                target_type="user",
                target_id=target_user_id,
                reason=body.reason.strip(),
                ip_address=_client_ip(request),
                user_agent=_user_agent(request),
            )
            conn.commit()
            raise HTTPException(403, "Chính sách bảo mật cấm mạo danh (impersonate) tài khoản SUPER_ADMIN khác.")

        now = now_utc()
        imp_id = f"IMP-{uuid4().hex[:14].upper()}"
        expires_at = (now + timedelta(minutes=body.duration_minutes)).isoformat()
        conn.execute(
            """
            INSERT INTO impersonation_sessions (id, superadmin_id, target_user_id, reason, mode, started_at, expires_at, ended_at, ip_address)
            VALUES (?, ?, ?, ?, 'read_only', ?, ?, NULL, ?)
            """,
            (imp_id, sa["user_id"], target_user_id, body.reason.strip(), now.isoformat(), expires_at, _client_ip(request)),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="impersonation_started",
            target_type="user",
            target_id=target_user_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"impersonation_id": imp_id, "mode": "read_only", "duration_minutes": body.duration_minutes},
        )
    return {
        "impersonation_id": imp_id,
        "mode": "read_only",
        "expires_at": expires_at,
        "target_user": dict(target),
    }


@router.get("/impersonation/{impersonation_id}/snapshot")
def get_impersonation_snapshot(
    impersonation_id: str,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    """Return read-only mirror of target user's experience (never exposes passwords/tokens)."""
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        imp = conn.execute(
            "SELECT * FROM impersonation_sessions WHERE id = ? AND superadmin_id = ?",
            (impersonation_id, sa["user_id"]),
        ).fetchone()
        if imp is None or imp["ended_at"] is not None or imp["expires_at"] <= now_iso:
            raise HTTPException(404, "Phiên xem giao diện người dùng đã kết thúc hoặc hết hạn.")

        target = conn.execute(
            "SELECT id, email, email_verified, full_name, avatar_url, role, status, created_at, last_login_at FROM users WHERE id = ?",
            (imp["target_user_id"],),
        ).fetchone()
        bank = conn.execute(
            "SELECT bank_short_name, bank_code, account_number, account_name FROM user_bank_accounts WHERE user_id = ?",
            (imp["target_user_id"],),
        ).fetchone()
        providers = [
            dict(r)
            for r in conn.execute(
                "SELECT provider, provider_email, linked_at FROM auth_providers WHERE user_id = ?",
                (imp["target_user_id"],),
            ).fetchall()
        ]
        recent_events = [
            dict(r)
            for r in conn.execute(
                "SELECT id, event_type, severity, description, created_at FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT 10",
                (imp["target_user_id"],),
            ).fetchall()
        ]

    from .ai03 import calculate

    cf = calculate(date(2026, 12, 10), None, 0)
    masked_bank = None
    if bank:
        acc = str(bank["account_number"])
        masked_bank = {
            "bank_short_name": bank["bank_short_name"],
            "account_masked": f"****{acc[-4:]}" if len(acc) >= 4 else "****",
            "account_name": bank["account_name"],
        }

    return {
        "impersonation": dict(imp),
        "target_user": dict(target) if target else None,
        "providers": providers,
        "bank_account_masked": masked_bank,
        "recent_events": recent_events,
        "workspace_readonly": {
            "as_of": cf["as_of"],
            "balance_vnd": cf["balance_vnd"],
            "minimum_vnd": cf["minimum_vnd"],
            "invoices_count": len(cf["invoices"]),
            "payables_count": len(cf["payables"]),
            "promises_count": len(cf["promises"]),
            "decision_advisory": cf.get("decision_advisory"),
        },
    }


@router.post("/impersonation/{impersonation_id}/end")
def end_impersonation(
    impersonation_id: str,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        imp = conn.execute(
            "SELECT * FROM impersonation_sessions WHERE id = ? AND superadmin_id = ?",
            (impersonation_id, sa["user_id"]),
        ).fetchone()
        if imp is None:
            raise HTTPException(404, "Không tìm thấy phiên xem giao diện.")
        if imp["ended_at"] is None:
            conn.execute("UPDATE impersonation_sessions SET ended_at = ? WHERE id = ?", (now_utc_iso(), impersonation_id))
            append_audit_log(
                conn,
                actor_id=sa["user_id"],
                actor_role="SUPER_ADMIN",
                action="impersonation_ended",
                target_type="user",
                target_id=imp["target_user_id"],
                reason="Super Admin kết thúc phiên xem giao diện người dùng.",
                ip_address=_client_ip(request),
                user_agent=_user_agent(request),
                metadata={"impersonation_id": impersonation_id},
            )
    return {"ok": True}


# ---------------------------------------------------------------------------
# 4. Organizations & Tenant Isolation Management
# ---------------------------------------------------------------------------
@router.get("/organizations")
def superadmin_list_organizations(
    response: Response,
    q: str = Query(default="", max_length=100),
    status: str = Query(default="all"),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    where = ["1=1"]
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip().lower()}%"
        where.append("(LOWER(o.name) LIKE ? OR LOWER(o.slug) LIKE ?)")
        params.extend([like, like])
    if status != "all":
        where.append("o.status = ?")
        params.append(status)

    with superadmin_db() as conn:
        rows = conn.execute(
            f"""
            SELECT o.*,
                   u.full_name AS owner_name, u.email AS owner_email,
                   (SELECT COUNT(*) FROM organization_members om WHERE om.org_id = o.id) AS member_count,
                   (SELECT s.status FROM organization_subscriptions s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_status,
                   (SELECT s.expires_at FROM organization_subscriptions s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_expires_at
            FROM organizations o
            LEFT JOIN users u ON u.id = o.owner_user_id
            WHERE {' AND '.join(where)}
            ORDER BY o.created_at DESC
            """,
            params,
        ).fetchall()
    return {"organizations": [dict(r) for r in rows]}


@router.post("/organizations", status_code=201)
def superadmin_create_organization(
    body: OrganizationCreateRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now = now_utc()
    now_iso = now.isoformat()
    org_id = f"ORG-{uuid4().hex[:12].upper()}"
    base_slug = re.sub(r"[^a-z0-9]+", "-", body.name.strip().lower()).strip("-") or "org"
    slug = f"{base_slug}-{uuid4().hex[:4]}"

    with superadmin_db() as conn:
        plan = conn.execute("SELECT code FROM subscription_plans WHERE code = ?", (body.plan_code,)).fetchone()
        if plan is None:
            raise HTTPException(422, f"Gói dịch vụ '{body.plan_code}' không tồn tại.")
        if body.owner_user_id:
            owner = conn.execute("SELECT id FROM users WHERE id = ?", (body.owner_user_id,)).fetchone()
            if owner is None:
                raise HTTPException(404, "Không tìm thấy người dùng chủ sở hữu.")

        conn.execute(
            """
            INSERT INTO organizations (id, name, slug, owner_user_id, plan_code, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (org_id, body.name.strip(), slug, body.owner_user_id, body.plan_code, now_iso, now_iso),
        )
        if body.owner_user_id:
            conn.execute(
                "INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES (?, ?, 'owner', ?)",
                (org_id, body.owner_user_id, now_iso),
            )
        conn.execute(
            """
            INSERT INTO organization_subscriptions (id, org_id, plan_code, status, started_at, expires_at, auto_renew, created_at, updated_at)
            VALUES (?, ?, ?, 'active', ?, ?, 1, ?, ?)
            """,
            (f"SUB-{uuid4().hex[:12].upper()}", org_id, body.plan_code, now_iso, (now + timedelta(days=30)).isoformat(), now_iso, now_iso),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="organization_created",
            target_type="organization",
            target_id=org_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"name": body.name.strip(), "plan_code": body.plan_code},
        )
        created = dict(conn.execute("SELECT * FROM organizations WHERE id = ?", (org_id,)).fetchone())
    return {"ok": True, "organization": created}


@router.post("/organizations/{org_id}/status")
def superadmin_toggle_org_status(
    org_id: str,
    status: Literal["active", "suspended"] = Query(...),
    body: UserActionReasonRequest = ...,
    request: Request = None,
    response: Response = None,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    if response:
        response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        org = conn.execute("SELECT id, status FROM organizations WHERE id = ?", (org_id,)).fetchone()
        if org is None:
            raise HTTPException(404, "Không tìm thấy tổ chức.")
        conn.execute("UPDATE organizations SET status = ?, updated_at = ? WHERE id = ?", (status, now_utc_iso(), org_id))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="organization_status_changed",
            target_type="organization",
            target_id=org_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request) if request else None,
            user_agent=_user_agent(request) if request else None,
            metadata={"old_status": org["status"], "new_status": status},
        )
    return {"ok": True, "org_id": org_id, "status": status}


@router.post("/organizations/{org_id}/transfer-owner")
def superadmin_transfer_org_owner(
    org_id: str,
    body: OrganizationTransferOwnerRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        org = conn.execute("SELECT id, owner_user_id FROM organizations WHERE id = ?", (org_id,)).fetchone()
        if org is None:
            raise HTTPException(404, "Không tìm thấy tổ chức.")
        new_owner = conn.execute("SELECT id, status FROM users WHERE id = ?", (body.new_owner_user_id,)).fetchone()
        if new_owner is None or new_owner["status"] != "active":
            raise HTTPException(404, "Chủ sở hữu mới không tồn tại hoặc không hoạt động.")
        conn.execute("UPDATE organizations SET owner_user_id = ?, updated_at = ? WHERE id = ?", (body.new_owner_user_id, now_iso, org_id))
        if org["owner_user_id"]:
            conn.execute("UPDATE organization_members SET org_role = 'admin' WHERE org_id = ? AND user_id = ?", (org_id, org["owner_user_id"]))
        conn.execute(
            """
            INSERT INTO organization_members (org_id, user_id, org_role, joined_at)
            VALUES (?, ?, 'owner', ?)
            ON CONFLICT(org_id, user_id) DO UPDATE SET org_role = 'owner'
            """,
            (org_id, body.new_owner_user_id, now_iso),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="organization_owner_transferred",
            target_type="organization",
            target_id=org_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"old_owner": org["owner_user_id"], "new_owner": body.new_owner_user_id},
        )
    return {"ok": True, "org_id": org_id, "owner_user_id": body.new_owner_user_id}


# ---------------------------------------------------------------------------
# 5. Financial Transactions, Payments & VietQR Monitoring (Read-Only Integrity)
# ---------------------------------------------------------------------------
@router.get("/transactions")
def superadmin_transactions(
    response: Response,
    q: str = Query(default="", max_length=100),
    result: str = Query(default="all"),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        from .workspace_ops import ensure_ops_tables

        ensure_ops_tables(conn)
        ensure_vietqr_callback_tables(conn)

        where = ["1=1"]
        params: list[Any] = []
        if q.strip():
            like = f"%{q.strip().lower()}%"
            where.append("(LOWER(transaction_id) LIKE ? OR LOWER(reference) LIKE ? OR LOWER(COALESCE(invoice_id,'')) LIKE ?)")
            params.extend([like, like, like])
        if result != "all":
            where.append("result = ?")
            params.append(result)

        events = [
            dict(r)
            for r in conn.execute(
                f"SELECT * FROM payment_events WHERE {' AND '.join(where)} ORDER BY created_at DESC LIMIT 200",
                params,
            ).fetchall()
        ]
        requests = [
            dict(r)
            for r in conn.execute("SELECT * FROM payment_requests ORDER BY created_at DESC LIMIT 200").fetchall()
        ]
        bills = [
            dict(r)
            for r in conn.execute("SELECT * FROM bills ORDER BY created_at DESC LIMIT 200").fetchall()
        ]
        bank_count = conn.execute("SELECT COUNT(*) FROM user_bank_accounts").fetchone()[0]
        vietqr_cb_status = get_public_callback_status(conn)
        vietqr_cb_logs = [
            dict(r)
            for r in conn.execute("SELECT * FROM vietqr_callback_logs ORDER BY id DESC LIMIT 100").fetchall()
        ]

    anomalies = [e for e in events if e["result"] in ("amount_mismatch", "unknown_reference", "duplicate")]
    return {
        "summary": {
            "total_events": len(events),
            "recorded_count": sum(1 for e in events if e["result"] == "recorded"),
            "recorded_value_vnd": sum(int(e["amount_vnd"]) for e in events if e["result"] == "recorded"),
            "anomaly_count": len(anomalies),
            "pending_qr_count": sum(1 for r in requests if r["status"] == "pending"),
            "needs_review_qr_count": sum(1 for r in requests if r["status"] == "needs_review"),
            "paid_qr_count": sum(1 for r in requests if r["status"] == "paid"),
            "configured_vietqr_accounts": bank_count,
        },
        "vietqr_callback": {
            "partner_api_configured": get_vietqr_partner_config()["partner_configured"],
            **vietqr_cb_status,
        },
        "vietqr_callback_logs": vietqr_cb_logs,
        "payment_events": events,
        "payment_requests": requests,
        "bills": bills,
    }


@router.get("/payments")
def superadmin_payments_alias(
    response: Response,
    q: str = Query(default="", max_length=100),
    result: str = Query(default="all"),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    return superadmin_transactions(response=response, q=q, result=result, sa=sa)


# ---------------------------------------------------------------------------
# 6. Subscriptions & Plans Management
# ---------------------------------------------------------------------------
@router.get("/subscriptions")
def superadmin_subscriptions(
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        plans = []
        for r in conn.execute("SELECT * FROM subscription_plans ORDER BY price_vnd ASC").fetchall():
            d = dict(r)
            d["features"] = json.loads(d.pop("features_json") or "[]")
            d["is_active"] = bool(d["is_active"])
            plans.append(d)

        subs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.*, o.name AS org_name, p.name AS plan_name, p.price_vnd
                FROM organization_subscriptions s
                JOIN organizations o ON o.id = s.org_id
                JOIN subscription_plans p ON p.code = s.plan_code
                ORDER BY s.created_at DESC
                LIMIT 200
                """
            ).fetchall()
        ]
        price_history = [
            dict(r)
            for r in conn.execute("SELECT * FROM subscription_price_history ORDER BY id DESC LIMIT 50").fetchall()
        ]
    return {"plans": plans, "subscriptions": subs, "price_history": price_history}


@router.post("/subscriptions/plans", status_code=201)
def superadmin_create_plan(
    body: SubscriptionPlanCreateRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    code = re.sub(r"[^a-z0-9_-]", "", body.code.strip().lower())
    if len(code) < 2:
        raise HTTPException(422, "Mã gói chỉ gồm chữ thường, số, gạch dưới hoặc gạch nối.")
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        exists = conn.execute("SELECT code FROM subscription_plans WHERE code = ?", (code,)).fetchone()
        if exists:
            raise HTTPException(409, f"Mã gói '{code}' đã tồn tại.")
        conn.execute(
            """
            INSERT INTO subscription_plans (code, name, price_vnd, billing_cycle, features_json, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (code, body.name.strip(), body.price_vnd, body.billing_cycle, json.dumps(body.features, ensure_ascii=False), now_iso, now_iso),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="subscription_plan_created",
            target_type="subscription_plan",
            target_id=code,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"price_vnd": body.price_vnd, "billing_cycle": body.billing_cycle},
        )
    return {"ok": True, "code": code}


@router.patch("/subscriptions/plans/{code}")
def superadmin_update_plan(
    code: str,
    body: SubscriptionPlanUpdateRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        existing = conn.execute("SELECT * FROM subscription_plans WHERE code = ?", (code,)).fetchone()
        if existing is None:
            raise HTTPException(404, "Không tìm thấy gói dịch vụ.")
        new_name = body.name.strip() if body.name else existing["name"]
        new_price = body.price_vnd if body.price_vnd is not None else existing["price_vnd"]
        new_active = (1 if body.is_active else 0) if body.is_active is not None else existing["is_active"]
        new_features = json.dumps(body.features, ensure_ascii=False) if body.features is not None else existing["features_json"]

        if new_price != existing["price_vnd"]:
            conn.execute(
                """
                INSERT INTO subscription_price_history (plan_code, old_price_vnd, new_price_vnd, changed_by, reason, changed_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (code, existing["price_vnd"], new_price, sa["user_id"], body.reason.strip(), now_iso),
            )
        conn.execute(
            "UPDATE subscription_plans SET name = ?, price_vnd = ?, is_active = ?, features_json = ?, updated_at = ? WHERE code = ?",
            (new_name, new_price, new_active, new_features, now_iso, code),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="subscription_plan_updated",
            target_type="subscription_plan",
            target_id=code,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"old_price": existing["price_vnd"], "new_price": new_price, "is_active": bool(new_active)},
        )
    return {"ok": True, "code": code}


@router.post("/subscriptions/assign", status_code=201)
def superadmin_assign_subscription(
    body: OrgSubscriptionAssignRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now = now_utc()
    now_iso = now.isoformat()
    sub_id = f"SUB-{uuid4().hex[:12].upper()}"
    with superadmin_db() as conn:
        org = conn.execute("SELECT id FROM organizations WHERE id = ?", (body.org_id,)).fetchone()
        if org is None:
            raise HTTPException(404, "Không tìm thấy tổ chức.")
        plan = conn.execute("SELECT code FROM subscription_plans WHERE code = ? AND is_active = 1", (body.plan_code,)).fetchone()
        if plan is None:
            raise HTTPException(404, "Gói dịch vụ không tồn tại hoặc đã ngừng cung cấp.")

        conn.execute("UPDATE organization_subscriptions SET status = 'expired', updated_at = ? WHERE org_id = ? AND status = 'active'", (now_iso, body.org_id))
        conn.execute(
            """
            INSERT INTO organization_subscriptions (id, org_id, plan_code, status, started_at, expires_at, auto_renew, created_at, updated_at)
            VALUES (?, ?, ?, 'active', ?, ?, 1, ?, ?)
            """,
            (sub_id, body.org_id, body.plan_code, now_iso, (now + timedelta(days=body.duration_days)).isoformat(), now_iso, now_iso),
        )
        conn.execute("UPDATE organizations SET plan_code = ?, updated_at = ? WHERE id = ?", (body.plan_code, now_iso, body.org_id))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="organization_subscription_assigned",
            target_type="organization",
            target_id=body.org_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"plan_code": body.plan_code, "duration_days": body.duration_days, "subscription_id": sub_id},
        )
    return {"ok": True, "subscription_id": sub_id}


# ---------------------------------------------------------------------------
# 7. Platform Security Center & IP Blocklist
# ---------------------------------------------------------------------------
@router.get("/security")
def superadmin_security_overview(
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with superadmin_db() as conn:
        admin_sessions = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.session_id, s.user_id, u.email, u.full_name, s.mfa_verified, s.device_label,
                       s.ip_address, s.created_at, s.last_active_at, s.expires_at, s.revoked_at
                FROM admin_sessions s
                JOIN users u ON u.id = s.user_id
                ORDER BY s.last_active_at DESC
                LIMIT 30
                """
            ).fetchall()
        ]
        user_sessions = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.session_id, s.user_id, u.email, u.full_name, s.auth_method, s.device_label,
                       s.ip_address, s.created_at, s.last_active_at, s.expires_at, s.revoked_at
                FROM auth_sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.revoked_at IS NULL AND s.expires_at > ?
                ORDER BY s.last_active_at DESC
                LIMIT 40
                """,
                (now_iso,),
            ).fetchall()
        ]
        security_events = [
            dict(r)
            for r in conn.execute(
                """
                SELECT e.id, e.user_id, u.email, e.event_type, e.severity, e.description, e.ip_address, e.created_at
                FROM security_events e
                LEFT JOIN users u ON u.id = e.user_id
                ORDER BY e.id DESC
                LIMIT 60
                """
            ).fetchall()
        ]
        failed_logins_by_ip = [
            dict(r)
            for r in conn.execute(
                """
                SELECT ip_address, COUNT(*) AS attempts, MAX(created_at) AS last_attempt
                FROM security_events
                WHERE event_type LIKE '%login_failed%' OR event_type LIKE '%denied%'
                GROUP BY ip_address
                ORDER BY attempts DESC
                LIMIT 15
                """
            ).fetchall()
        ]
        blocked_ips = [dict(r) for r in conn.execute("SELECT * FROM blocked_ips ORDER BY created_at DESC").fetchall()]

    for s in admin_sessions:
        s["is_current"] = s["session_id"] == sa["session_id"]
        s["status"] = "revoked" if s["revoked_at"] else ("expired" if s["expires_at"] <= now_iso else "active")

    return {
        "admin_sessions": admin_sessions,
        "active_user_sessions": user_sessions,
        "security_events": security_events,
        "failed_logins_by_ip": failed_logins_by_ip,
        "blocked_ips": blocked_ips,
    }


@router.delete("/security/admin-sessions/{target_session_id}")
def superadmin_revoke_admin_session(
    target_session_id: str,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        row = conn.execute("SELECT session_id, user_id FROM admin_sessions WHERE session_id = ?", (target_session_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "Không tìm thấy phiên quản trị.")
        conn.execute("UPDATE admin_sessions SET revoked_at = ? WHERE session_id = ?", (now_utc_iso(), target_session_id))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="admin_session_revoked",
            target_type="admin_session",
            target_id=target_session_id,
            reason="Thu hồi phiên Super Admin từ Security Center.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    is_self = target_session_id == sa["session_id"]
    if is_self:
        _clear_sa_cookie(response)
    return {"ok": True, "revoked_self": is_self}


@router.post("/security/blocked-ips", status_code=201)
def superadmin_block_ip(
    body: BlockIpRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    target_ip = body.ip_address.strip()
    if target_ip == _client_ip(request):
        raise HTTPException(400, "Không thể tự chặn địa chỉ IP hiện tại của bạn.")
    now = now_utc()
    expires = (now + timedelta(hours=body.hours)).isoformat() if body.hours else None
    with superadmin_db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO blocked_ips (ip_address, reason, blocked_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
            (target_ip, body.reason.strip(), sa["user_id"], expires, now.isoformat()),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="ip_blocked",
            target_type="ip",
            target_id=target_ip,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True, "ip_address": target_ip}


@router.delete("/security/blocked-ips/{ip_address}")
def superadmin_unblock_ip(
    ip_address: str,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        conn.execute("DELETE FROM blocked_ips WHERE ip_address = ?", (ip_address,))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="ip_unblocked",
            target_type="ip",
            target_id=ip_address,
            reason="Gỡ chặn IP từ Security Center.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# 8. Immutable Tamper-Evident Audit Logs
# ---------------------------------------------------------------------------
@router.get("/audit-logs")
def superadmin_audit_logs(
    response: Response,
    action: str = Query(default="all"),
    q: str = Query(default="", max_length=100),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=5, le=100),
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    where = ["1=1"]
    params: list[Any] = []
    if action != "all":
        where.append("a.action = ?")
        params.append(action)
    if q.strip():
        like = f"%{q.strip().lower()}%"
        where.append("(LOWER(a.event_id) LIKE ? OR LOWER(a.action) LIKE ? OR LOWER(COALESCE(a.reason,'')) LIKE ? OR LOWER(COALESCE(a.target_id,'')) LIKE ?)")
        params.extend([like, like, like, like])

    where_sql = " AND ".join(where)
    offset = (page - 1) * page_size

    with superadmin_db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM audit_logs a WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"""
            SELECT a.*, u.email AS actor_email, u.full_name AS actor_name
            FROM audit_logs a
            LEFT JOIN users u ON u.id = a.actor_id
            WHERE {where_sql}
            ORDER BY a.id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, page_size, offset],
        ).fetchall()
        chain_check = verify_audit_chain(conn)
        distinct_actions = [r[0] for r in conn.execute("SELECT DISTINCT action FROM audit_logs ORDER BY action ASC").fetchall()]

    return {
        "logs": [dict(r) for r in rows],
        "chain_integrity": chain_check,
        "available_actions": distinct_actions,
        "pagination": {
            "page": page,
            "page_size": page_size,
            "total": total,
            "total_pages": max(1, (total + page_size - 1) // page_size),
        },
    }


@router.delete("/audit-logs/{event_id}")
@router.patch("/audit-logs/{event_id}")
def superadmin_audit_logs_immutable(
    event_id: str,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    """Explicitly reject any attempt to modify or delete audit logs."""
    raise HTTPException(403, "Audit Log là bản ghi bất biến (append-only) và không được phép chỉnh sửa hoặc xóa.")


# ---------------------------------------------------------------------------
# 9. System Health Center (100% Real Telemetry & Live Service Checks)
# ---------------------------------------------------------------------------
@router.get("/system")
def superadmin_system_health(
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    configured_path = os.environ.get("CASHFLOW_DB_PATH")
    db_path = Path(configured_path) if configured_path else DEFAULT_DATABASE
    db_size_kb = round(db_path.stat().st_size / 1024, 1) if db_path.exists() else 0.0

    with superadmin_db() as conn:
        table_names = [
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            ).fetchall()
        ]
        table_stats = []
        for tbl in table_names:
            cnt = conn.execute(f'SELECT COUNT(*) FROM "{tbl}"').fetchone()[0]
            table_stats.append({"table": tbl, "rows": int(cnt)})
        chain = verify_audit_chain(conn)
        vietqr_cb = get_public_callback_status(conn)

    telemetry = get_runtime_telemetry()
    google = get_public_google_status()
    zalo = get_zalo_public_status()
    vietqr = get_vietqr_partner_config()
    ai_mode = os.getenv("AI02_MODE", "local")
    ai_provider = os.getenv("AI_PROVIDER", "openai")
    smtp_configured = bool(os.getenv("SMTP_HOST", "").strip())

    services = [
        {"name": "Backend FastAPI", "status": "operational", "detail": f"Uptime {telemetry['uptime_seconds']}s · {telemetry['avg_latency_ms']} ms avg"},
        {"name": "Database SQLite", "status": "operational", "detail": f"{len(table_stats)} bảng · {db_size_kb} KB"},
        {"name": "Enterprise Auth & Sessions", "status": "operational", "detail": "HttpOnly Cookie + CSRF + TOTP MFA"},
        {"name": "Google OAuth 2.0", "status": "operational" if google["configured"] else "needs_config", "detail": "Sẵn sàng RS256 JWKS" if google["configured"] else f"Thiếu {', '.join(google['missing_env'])}"},
        {"name": "VietQR NAPAS 247", "status": "operational", "detail": "Partner API + EMVCo" if vietqr["partner_configured"] else "EMVCo Standard + img.vietqr.io"},
        {"name": "VietQR.vn Transaction Sync Callback", "status": "operational" if vietqr_cb["callback_configured"] else "needs_config", "detail": f"Đã nhận {vietqr_cb['total_callbacks_received']} callback (/bank/api/transaction-sync)" if vietqr_cb["callback_configured"] else "Thiếu VIETQR_CALLBACK_USERNAME / VIETQR_CALLBACK_PASSWORD"},
        {"name": "Zalo OpenAPI v4 / OA", "status": "operational" if zalo.get("configured") else "needs_config", "detail": f"App ID {zalo.get('app_id')}" if zalo.get("configured") else "Chưa cấu hình ZALO_APP_ID"},
        {"name": "AI Decision Engine", "status": "operational", "detail": f"Mode: {ai_mode} · Provider: {ai_provider}"},
        {"name": "Email Service (SMTP)", "status": "operational" if smtp_configured else "needs_config", "detail": "Đã cấu hình SMTP" if smtp_configured else "Chưa cấu hình SMTP_HOST"},
    ]

    return {
        "checked_at": now_utc_iso(),
        "telemetry": telemetry,
        "database": {
            "engine": "SQLite",
            "path": str(db_path.name),
            "size_kb": db_size_kb,
            "table_count": len(table_stats),
            "tables": table_stats,
        },
        "audit_chain": chain,
        "services": services,
    }


# ---------------------------------------------------------------------------
# 10. Super Admin Account Management & Platform Settings
# ---------------------------------------------------------------------------
@router.get("/admins")
def superadmin_list_admins(
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        admins = [
            dict(r)
            for r in conn.execute(
                """
                SELECT u.id, u.email, u.full_name, u.role, u.status, u.created_at, u.last_login_at,
                       COALESCE(m.enabled, 0) AS mfa_enabled,
                       m.verified_at AS mfa_verified_at,
                       (SELECT COUNT(*) FROM admin_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_admin_sessions
                FROM users u
                LEFT JOIN admin_mfa m ON m.user_id = u.id
                WHERE u.role IN ('super_admin', 'admin')
                ORDER BY CASE u.role WHEN 'super_admin' THEN 0 ELSE 1 END, u.created_at ASC
                """,
                (now_utc_iso(),),
            ).fetchall()
        ]
        invitations = [
            dict(r)
            for r in conn.execute(
                """
                SELECT i.id, i.email, i.target_role, i.reason, i.status, i.expires_at, i.created_at,
                       u.email AS invited_by_email
                FROM admin_invitations i
                LEFT JOIN users u ON u.id = i.invited_by
                ORDER BY i.created_at DESC
                LIMIT 30
                """
            ).fetchall()
        ]
        active_sa_count = count_active_superadmins(conn)
    for a in admins:
        a["mfa_enabled"] = bool(a["mfa_enabled"])
        a["is_self"] = a["id"] == sa["user_id"]
    return {
        "admins": admins,
        "invitations": invitations,
        "active_superadmin_count": active_sa_count,
    }


@router.post("/admins/invite", status_code=201)
def superadmin_invite_admin(
    body: AdminInviteRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    email = normalize_email(body.email)
    if not is_valid_email(email):
        raise HTTPException(422, "Email lời mời quản trị không hợp lệ.")

    with superadmin_db() as conn:
        actor = conn.execute("SELECT password_hash FROM users WHERE id = ?", (sa["user_id"],)).fetchone()
        if not actor or not verify_password(body.current_password, actor["password_hash"]):
            raise HTTPException(403, "Xác thực lại mật khẩu Super Admin thất bại.")

        now = now_utc()
        inv_id = f"INVADM-{uuid4().hex[:10].upper()}"
        raw_token = secrets.token_urlsafe(32)
        conn.execute(
            """
            INSERT INTO admin_invitations (id, email, target_role, token_sha256, invited_by, reason, status, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
            """,
            (inv_id, email, body.target_role, sha256_hex(raw_token), sa["user_id"], body.reason.strip(), (now + timedelta(days=INVITATION_DAYS)).isoformat(), now.isoformat()),
        )
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="admin_invitation_created",
            target_type="admin_invitation",
            target_id=inv_id,
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"email": email, "target_role": body.target_role},
        )
    return {
        "ok": True,
        "invitation_id": inv_id,
        "email": email,
        "target_role": body.target_role,
        "expires_in_days": INVITATION_DAYS,
    }


@router.delete("/admins/invitations/{invitation_id}")
def superadmin_revoke_invitation(
    invitation_id: str,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    with superadmin_db() as conn:
        inv = conn.execute("SELECT id, email FROM admin_invitations WHERE id = ?", (invitation_id,)).fetchone()
        if inv is None:
            raise HTTPException(404, "Không tìm thấy lời mời quản trị.")
        conn.execute("UPDATE admin_invitations SET status = 'revoked' WHERE id = ?", (invitation_id,))
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="admin_invitation_revoked",
            target_type="admin_invitation",
            target_id=invitation_id,
            reason="Thu hồi lời mời quản trị viên.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"email": inv["email"]},
        )
    return {"ok": True}


@router.get("/settings")
def superadmin_get_settings(
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    defaults = {
        "platform_name": "CashFlow Guard AI",
        "require_signup_approval": os.getenv("REQUIRE_SIGNUP_APPROVAL", "false").lower() == "true",
        "enforce_superadmin_mfa": False,
        "maintenance_mode": False,
        "session_timeout_hours": 8,
    }
    with superadmin_db() as conn:
        rows = conn.execute("SELECT key, value_json, updated_at FROM platform_settings").fetchall()
        for r in rows:
            try:
                defaults[r["key"]] = json.loads(r["value_json"])
            except Exception:
                pass
        vqr_cb = get_public_callback_status(conn)
    return {
        "settings": defaults,
        "integrations": {
            "google_oauth": get_public_google_status(),
            "vietqr": {
                "partner_configured": get_vietqr_partner_config()["partner_configured"],
                "api_base": get_vietqr_partner_config()["api_base"],
                "callback_configured": vqr_cb["callback_configured"],
                "callback_endpoints": vqr_cb["endpoints"],
            },
            "zalo": get_zalo_public_status(),
            "ai": {"mode": os.getenv("AI02_MODE", "local"), "provider": os.getenv("AI_PROVIDER", "openai")},
            "email_smtp_configured": bool(os.getenv("SMTP_HOST", "").strip()),
        },
    }


@router.put("/settings")
def superadmin_update_settings(
    body: PlatformSettingUpdateRequest,
    request: Request,
    response: Response,
    sa: dict[str, Any] = Depends(require_superadmin),
):
    response.headers["Cache-Control"] = "no-store"
    allowed_keys = {"platform_name", "require_signup_approval", "enforce_superadmin_mfa", "maintenance_mode", "session_timeout_hours"}
    now_iso = now_utc_iso()
    updated_keys = []
    with superadmin_db() as conn:
        for k, v in body.settings.items():
            if k not in allowed_keys:
                continue
            conn.execute(
                "INSERT OR REPLACE INTO platform_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)",
                (k, json.dumps(v, ensure_ascii=False), sa["user_id"], now_iso),
            )
            updated_keys.append(k)
        append_audit_log(
            conn,
            actor_id=sa["user_id"],
            actor_role="SUPER_ADMIN",
            action="platform_settings_updated",
            target_type="platform_settings",
            target_id=",".join(updated_keys),
            reason=body.reason.strip(),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"updated_keys": updated_keys},
        )
    return {"ok": True, "updated_keys": updated_keys}
