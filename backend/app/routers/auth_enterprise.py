"""Enterprise Authentication, Google OAuth 2.0, Profile, Security Center, Sessions & RBAC Router."""
from __future__ import annotations

from datetime import timedelta
import hmac
import os
import secrets
from typing import Any, Literal
from urllib.parse import urlencode
from uuid import uuid4

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
import httpx
from pydantic import BaseModel, ConfigDict, Field
import re

from ..services.auth_store import (
    COOKIE_NAME,
    RESET_TOKEN_MINUTES,
    check_rate_limit,
    count_valid_auth_methods,
    create_session,
    delete_user_bank_account,
    enterprise_db,
    format_public_user,
    get_user_bank_account,
    hash_password,
    is_secure_cookie,
    is_valid_email,
    load_active_session,
    normalize_email,
    now_utc,
    now_utc_iso,
    pop_oauth_state,
    record_security_event,
    revoke_all_user_sessions,
    revoke_session_by_token,
    save_oauth_state,
    sha256_hex,
    upsert_user_bank_account,
    validate_password_strength,
    verify_password,
)
from ..services.vietqr import (
    VALID_TEMPLATES,
    build_vietqr_image_url,
    fetch_vietqr_banks,
    generate_vietqr_payload,
    get_vietqr_partner_config,
    to_vietqr_ascii,
)
from ..services.google_oauth import (
    GoogleAuthError,
    GoogleConfigError,
    VerifiedGoogleIdentity,
    build_google_authorize_url,
    exchange_google_authorization_code,
    generate_pkce_pair,
    get_google_config,
    get_public_google_status,
    verify_google_id_token,
)
from ..services.zalo_openapi import get_public_status as get_zalo_public_status

router = APIRouter(tags=["Enterprise Auth & Security"])

ALLOWED_FRONTEND_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://cashflowguardai.click",
    "https://www.cashflowguardai.click",
}


def _client_ip(request: Request) -> str:
    if os.getenv("TRUST_PROXY", "false").strip().lower() in ("true", "1"):
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


def _user_agent(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:300]


def _sanitize_frontend_origin(origin: str | None) -> str:
    cfg = get_google_config()
    default_origin = cfg["frontend_url"]
    allowed = set(ALLOWED_FRONTEND_ORIGINS) | {default_origin}
    extra = os.getenv("CORS_ORIGINS", "")
    for item in extra.split(","):
        c = item.strip().rstrip("/")
        if c:
            allowed.add(c)
    if not origin:
        return default_origin
    cleaned = origin.strip().rstrip("/")
    return cleaned if cleaned in allowed else default_origin


def _extract_raw_token(authorization: str | None, cookie_token: str | None) -> str | None:
    if cookie_token and cookie_token.strip():
        return cookie_token.strip()
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() == "bearer" and token.strip():
            return token.strip()
    return None


def _set_session_cookie(response: Response, *, token: str, max_age: int) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
        max_age=max_age,
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/",
        httponly=True,
        secure=is_secure_cookie(),
        samesite="lax",
    )


def _check_csrf(request: Request, session_row: dict[str, Any]) -> None:
    """Enforce CSRF token on browser cookie-authenticated mutating requests."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    # If caller authenticated purely via Bearer header (non-browser API client), skip cookie CSRF check
    has_cookie = bool(request.cookies.get(COOKIE_NAME))
    if not has_cookie:
        return
    provided = request.headers.get("x-csrf-token", "").strip()
    expected = str(session_row.get("csrf_token") or "")
    if not provided or not expected or not hmac.compare_digest(provided, expected):
        raise HTTPException(403, "Mã bảo vệ CSRF không hợp lệ hoặc bị thiếu. Vui lòng tải lại trang và thử lại.")


def require_auth(
    request: Request,
    authorization: str | None = Header(default=None),
    cfg_session: str | None = Cookie(default=None),
) -> dict[str, Any]:
    token = _extract_raw_token(authorization, cfg_session)
    with enterprise_db() as conn:
        session = load_active_session(conn, token)
    if session is None:
        raise HTTPException(401, "Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.")
    _check_csrf(request, session)
    return session


def require_roles(*allowed_roles: str):
    def _checker(
        request: Request,
        session: dict[str, Any] = Depends(require_auth),
    ) -> dict[str, Any]:
        role = session.get("role")
        if role not in allowed_roles:
            with enterprise_db() as conn:
                record_security_event(
                    conn,
                    user_id=session["user_id"],
                    event_type="rbac_denied",
                    severity="warning",
                    description=f"Từ chối truy cập trái phép vào {request.url.path} (quyền hiện tại: {role}).",
                    ip_address=_client_ip(request),
                    user_agent=_user_agent(request),
                    metadata={"path": request.url.path, "required_roles": list(allowed_roles), "actual_role": role},
                )
            raise HTTPException(403, "Bạn không có quyền thực hiện thao tác này.")
        return session

    return _checker


# ---------------------------------------------------------------------------
# Request Schemas (strictly forbid extra fields like `role` or `status`)
# ---------------------------------------------------------------------------
class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)
    remember_me: bool = False


class ForgotPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=5, max_length=254)


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(min_length=16, max_length=256)
    new_password: str = Field(min_length=8, max_length=128)


class GoogleIdTokenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id_token: str = Field(min_length=20, max_length=8192)
    remember_me: bool = True


class ProfileUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=500)


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str | None = Field(default=None, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class LogoutAllRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    keep_current: bool = False


class AdminRoleUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "accountant", "admin", "super_admin"]


class AdminStatusUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "pending_approval", "locked", "disabled"]


class BankAccountUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bank_code: str = Field(min_length=2, max_length=20)
    bank_bin: str = Field(min_length=6, max_length=8)
    bank_short_name: str = Field(min_length=2, max_length=80)
    bank_name: str = Field(min_length=2, max_length=200)
    bank_logo: str | None = Field(default=None, max_length=400)
    account_number: str = Field(min_length=6, max_length=25)
    account_name: str = Field(min_length=2, max_length=120)
    template: Literal["compact2", "compact", "qr_only", "print"] = "compact2"


class VietQrGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_vnd: int = Field(gt=0, le=9_007_199_254_740_991)
    add_info: str = Field(min_length=1, max_length=50)
    order_id: str | None = Field(default=None, max_length=60)
    template: Literal["compact2", "compact", "qr_only", "print"] | None = None


# ---------------------------------------------------------------------------
# Internal Google Sign-In / Sign-Up / Account Linking Core Logic
# ---------------------------------------------------------------------------
def _complete_google_login_or_signup(
    conn,
    *,
    identity: VerifiedGoogleIdentity,
    ip_address: str,
    user_agent: str,
    remember_me: bool = True,
    old_cookie_token: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any], bool]:
    """Resolve Google identity by `sub` ONLY (never auto-merge on email!).

    Returns (user_dict, session_info, is_new_user).
    """
    now_iso = now_utc_iso()
    # 1. Lookup strictly by Google `sub`
    provider_row = conn.execute(
        "SELECT id, user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?",
        (identity.sub,),
    ).fetchone()

    is_new_user = False
    if provider_row is not None:
        user_id = provider_row["user_id"]
        user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if user_row is None:
            raise HTTPException(401, "Tài khoản liên kết Google không còn tồn tại.")
        if user_row["status"] == "locked":
            record_security_event(
                conn,
                user_id=user_id,
                event_type="google_login_blocked",
                severity="warning",
                description="Từ chối đăng nhập Google do tài khoản đang bị khóa.",
                ip_address=ip_address,
                user_agent=user_agent,
            )
            raise HTTPException(403, "Tài khoản của bạn hiện đang bị khóa. Vui lòng liên hệ quản trị viên.")
        if user_row["status"] == "disabled":
            raise HTTPException(403, "Tài khoản của bạn đã bị vô hiệu hóa.")
        if user_row["status"] == "pending_approval":
            raise HTTPException(403, "Tài khoản đang chờ phê duyệt từ quản trị viên.")

        conn.execute(
            """
            UPDATE auth_providers
            SET provider_email = ?, provider_email_verified = 1, provider_name = ?,
                provider_avatar_url = COALESCE(?, provider_avatar_url), last_used_at = ?
            WHERE id = ?
            """,
            (identity.email, identity.name, identity.picture, now_iso, provider_row["id"]),
        )
        if not user_row["avatar_url"] and identity.picture:
            conn.execute("UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?", (identity.picture, now_iso, user_id))
    else:
        # 2. Check for existing account with same email -> DO NOT AUTO-MERGE!
        existing_email = conn.execute(
            "SELECT id, status FROM users WHERE LOWER(email) = ?",
            (identity.email.lower(),),
        ).fetchone()
        if existing_email is not None:
            record_security_event(
                conn,
                user_id=existing_email["id"],
                event_type="google_login_conflict",
                severity="warning",
                description="Phát hiện đăng nhập Google trùng email với tài khoản hiện có (chặn tự động gộp để bảo vệ an toàn).",
                ip_address=ip_address,
                user_agent=user_agent,
                metadata={"provider": "google"},
            )
            raise HTTPException(
                409,
                "Email này đã được đăng ký bằng phương thức khác. Để bảo mật, hệ thống không tự động gộp tài khoản — vui lòng đăng nhập bằng email/mật khẩu rồi liên kết Google trong mục Tài khoản & Bảo mật.",
            )

        # 3. Create brand new user with default `user` role (NEVER admin/super_admin)
        is_new_user = True
        user_id = f"USR-{uuid4().hex[:16].upper()}"
        default_status = "pending_approval" if os.getenv("REQUIRE_SIGNUP_APPROVAL", "").strip().lower() == "true" else "active"
        conn.execute(
            """
            INSERT INTO users
                (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at, last_login_at)
            VALUES (?, ?, 1, NULL, ?, ?, 'user', ?, ?, ?, ?)
            """,
            (user_id, identity.email.lower(), identity.name, identity.picture, default_status, now_iso, now_iso, now_iso),
        )
        conn.execute(
            """
            INSERT INTO auth_providers
                (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar_url, linked_at, last_used_at)
            VALUES (?, ?, 'google', ?, ?, 1, ?, ?, ?, ?)
            """,
            (
                f"PRV-{uuid4().hex[:14].upper()}",
                user_id,
                identity.sub,
                identity.email.lower(),
                identity.name,
                identity.picture,
                now_iso,
                now_iso,
            ),
        )
        record_security_event(
            conn,
            user_id=user_id,
            event_type="google_register_success",
            severity="info",
            description="Đăng ký tài khoản mới thành công qua Google OAuth 2.0.",
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={"role": "user", "status": default_status},
        )
        if default_status != "active":
            raise HTTPException(403, "Tài khoản đã được tạo và đang chờ quản trị viên phê duyệt.")

    # Rotate old session to prevent session fixation
    if old_cookie_token:
        revoke_session_by_token(conn, old_cookie_token)

    session_info = create_session(
        conn,
        user_id=user_id,
        auth_method="google",
        user_agent=user_agent,
        ip_address=ip_address,
        remember_me=remember_me,
    )
    if not is_new_user:
        record_security_event(
            conn,
            user_id=user_id,
            event_type="google_login_success",
            severity="info",
            description="Đăng nhập thành công bằng tài khoản Google.",
            ip_address=ip_address,
            user_agent=user_agent,
        )

    fresh_user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
    fresh_user["auth_method"] = "google"
    return fresh_user, session_info, is_new_user


def _link_google_to_user(
    conn,
    *,
    user_id: str,
    identity: VerifiedGoogleIdentity,
    ip_address: str,
    user_agent: str,
) -> dict[str, Any]:
    now_iso = now_utc_iso()
    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if user_row is None or user_row["status"] != "active":
        raise HTTPException(401, "Tài khoản hiện tại không hợp lệ để liên kết Google.")

    existing_sub = conn.execute(
        "SELECT user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?",
        (identity.sub,),
    ).fetchone()
    if existing_sub is not None:
        if existing_sub["user_id"] == user_id:
            return dict(user_row)
        record_security_event(
            conn,
            user_id=user_id,
            event_type="google_link_rejected",
            severity="warning",
            description="Từ chối liên kết Google vì tài khoản Google này đã thuộc người dùng khác.",
            ip_address=ip_address,
            user_agent=user_agent,
        )
        raise HTTPException(409, "Tài khoản Google này đã được liên kết với một tài khoản CashFlow Guard AI khác.")

    existing_user_google = conn.execute(
        "SELECT id FROM auth_providers WHERE user_id = ? AND provider = 'google'",
        (user_id,),
    ).fetchone()
    if existing_user_google is not None:
        raise HTTPException(409, "Tài khoản của bạn đã liên kết một tài khoản Google khác. Hãy hủy liên kết trước khi đổi.")

    conn.execute(
        """
        INSERT INTO auth_providers
            (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar_url, linked_at, last_used_at)
        VALUES (?, ?, 'google', ?, ?, 1, ?, ?, ?, ?)
        """,
        (
            f"PRV-{uuid4().hex[:14].upper()}",
            user_id,
            identity.sub,
            identity.email.lower(),
            identity.name,
            identity.picture,
            now_iso,
            now_iso,
        ),
    )
    # Never overwrite existing financial history, role, or email unless user had no email/avatar
    if not user_row["avatar_url"] and identity.picture:
        conn.execute("UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?", (identity.picture, now_iso, user_id))
    record_security_event(
        conn,
        user_id=user_id,
        event_type="google_linked",
        severity="info",
        description=f"Đã liên kết phương thức đăng nhập Google ({identity.email}).",
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"provider_email": identity.email},
    )
    return dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())


# ---------------------------------------------------------------------------
# Email / Password Authentication Endpoints
# ---------------------------------------------------------------------------
@router.post("/api/auth/register", status_code=201)
def register_with_email(
    body: RegisterRequest,
    request: Request,
    response: Response,
    cfg_session: str | None = Cookie(default=None),
):
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    if not check_rate_limit(f"register:{ip}", limit=15, window_seconds=300):
        raise HTTPException(429, "Bạn đã thực hiện quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau ít phút.")

    email = normalize_email(body.email)
    full_name = body.full_name.strip()
    if not is_valid_email(email):
        raise HTTPException(422, "Địa chỉ email không đúng định dạng.")
    if len(full_name) < 2:
        raise HTTPException(422, "Họ và tên cần có ít nhất 2 ký tự.")
    pw_err = validate_password_strength(body.password)
    if pw_err:
        raise HTTPException(422, pw_err)

    now_iso = now_utc_iso()
    with enterprise_db() as conn:
        exists = conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
        if exists is not None:
            raise HTTPException(409, "Địa chỉ email này đã được đăng ký. Vui lòng đăng nhập hoặc khôi phục mật khẩu.")

        user_id = f"USR-{uuid4().hex[:16].upper()}"
        conn.execute(
            """
            INSERT INTO users
                (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at, last_login_at)
            VALUES (?, ?, 0, ?, ?, NULL, 'user', 'active', ?, ?, ?)
            """,
            (user_id, email, hash_password(body.password), full_name, now_iso, now_iso, now_iso),
        )
        if cfg_session:
            revoke_session_by_token(conn, cfg_session)
        session = create_session(conn, user_id=user_id, auth_method="password", user_agent=ua, ip_address=ip, remember_me=False)
        record_security_event(
            conn,
            user_id=user_id,
            event_type="register_success",
            severity="info",
            description="Tạo tài khoản mới bằng Email và Mật khẩu.",
            ip_address=ip,
            user_agent=ua,
            metadata={"role": "user"},
        )
        user_row = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        user_row["auth_method"] = "password"
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    _set_session_cookie(response, token=session["token"], max_age=session["max_age"])
    return {
        "authenticated": True,
        "csrf_token": session["csrf_token"],
        "session_id": session["session_id"],
        "user": public_user,
    }


@router.post("/api/auth/login")
def login_with_email(
    body: LoginRequest,
    request: Request,
    response: Response,
    cfg_session: str | None = Cookie(default=None),
):
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    email = normalize_email(body.email)
    if not check_rate_limit(f"login:{ip}:{email}", limit=12, window_seconds=300):
        raise HTTPException(429, "Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 5 phút.")

    if not is_valid_email(email):
        raise HTTPException(422, "Địa chỉ email không hợp lệ.")

    with enterprise_db() as conn:
        user_row = conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
        if user_row is None:
            record_security_event(
                conn,
                user_id=None,
                event_type="login_failed",
                severity="warning",
                description="Đăng nhập thất bại: không tìm thấy tài khoản khớp email.",
                ip_address=ip,
                user_agent=ua,
            )
            raise HTTPException(401, "Email hoặc mật khẩu không chính xác.")

        if not user_row["password_hash"]:
            has_google = conn.execute(
                "SELECT 1 FROM auth_providers WHERE user_id = ? AND provider = 'google'",
                (user_row["id"],),
            ).fetchone()
            if has_google:
                raise HTTPException(
                    400,
                    "Tài khoản này đăng ký bằng Google và chưa thiết lập mật khẩu. Vui lòng nhấn 'Tiếp tục với Google' để đăng nhập.",
                )
            raise HTTPException(401, "Email hoặc mật khẩu không chính xác.")

        if not verify_password(body.password, user_row["password_hash"]):
            record_security_event(
                conn,
                user_id=user_row["id"],
                event_type="login_failed",
                severity="warning",
                description="Đăng nhập thất bại: sai mật khẩu.",
                ip_address=ip,
                user_agent=ua,
            )
            raise HTTPException(401, "Email hoặc mật khẩu không chính xác.")

        if user_row["status"] == "locked":
            raise HTTPException(403, "Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên.")
        if user_row["status"] == "disabled":
            raise HTTPException(403, "Tài khoản đã bị vô hiệu hóa.")
        if user_row["status"] == "pending_approval":
            raise HTTPException(403, "Tài khoản đang chờ quản trị viên phê duyệt.")

        if cfg_session:
            revoke_session_by_token(conn, cfg_session)
        session = create_session(
            conn,
            user_id=user_row["id"],
            auth_method="password",
            user_agent=ua,
            ip_address=ip,
            remember_me=body.remember_me,
        )
        record_security_event(
            conn,
            user_id=user_row["id"],
            event_type="login_success",
            severity="info",
            description="Đăng nhập thành công bằng Email và Mật khẩu.",
            ip_address=ip,
            user_agent=ua,
            metadata={"remember_me": body.remember_me},
        )
        fresh = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_row["id"],)).fetchone())
        fresh["auth_method"] = "password"
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, fresh, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    _set_session_cookie(response, token=session["token"], max_age=session["max_age"])
    return {
        "authenticated": True,
        "csrf_token": session["csrf_token"],
        "session_id": session["session_id"],
        "user": public_user,
    }


@router.post("/api/auth/forgot-password")
def forgot_password(body: ForgotPasswordRequest, request: Request, response: Response):
    """Time-limited, single-use reset token. Never discloses whether an email exists."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    if not check_rate_limit(f"forgot:{ip}", limit=8, window_seconds=300):
        raise HTTPException(429, "Quá nhiều yêu cầu khôi phục mật khẩu. Vui lòng đợi vài phút rồi thử lại.")

    email = normalize_email(body.email)
    if not is_valid_email(email):
        raise HTTPException(422, "Vui lòng nhập địa chỉ email hợp lệ.")

    generic_message = (
        "Nếu email tồn tại trong hệ thống và hỗ trợ đăng nhập bằng mật khẩu, hướng dẫn đặt lại mật khẩu có hiệu lực trong 30 phút sẽ được gửi đi. "
        "Nếu bạn đăng ký bằng Google, vui lòng quay lại trang Đăng nhập và chọn 'Tiếp tục với Google'."
    )

    with enterprise_db() as conn:
        user_row = conn.execute("SELECT id, password_hash, status FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
        if user_row is not None and user_row["status"] == "active":
            if user_row["password_hash"]:
                # Invalidate previous unused reset tokens for this user
                conn.execute("DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL", (user_row["id"],))
                raw_reset = secrets.token_urlsafe(32)
                now = now_utc()
                expires = now + timedelta(minutes=RESET_TOKEN_MINUTES)
                conn.execute(
                    """
                    INSERT INTO password_reset_tokens (token_sha256, user_id, expires_at, used_at, created_at)
                    VALUES (?, ?, ?, NULL, ?)
                    """,
                    (sha256_hex(raw_reset), user_row["id"], expires.isoformat(), now.isoformat()),
                )
                record_security_event(
                    conn,
                    user_id=user_row["id"],
                    event_type="password_reset_requested",
                    severity="info",
                    description="Đã tạo yêu cầu đặt lại mật khẩu (token dùng một lần, hết hạn sau 30 phút).",
                    ip_address=ip,
                    user_agent=ua,
                )
            else:
                record_security_event(
                    conn,
                    user_id=user_row["id"],
                    event_type="password_reset_skipped_oauth_only",
                    severity="info",
                    description="Yêu cầu quên mật khẩu cho tài khoản chỉ dùng Google (không tạo token đặt mật khẩu nội bộ).",
                    ip_address=ip,
                    user_agent=ua,
                )

    return {"ok": True, "message": generic_message}


@router.post("/api/auth/reset-password")
def reset_password(body: ResetPasswordRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    if not check_rate_limit(f"reset:{ip}", limit=10, window_seconds=300):
        raise HTTPException(429, "Quá nhiều lần thử đặt lại mật khẩu. Vui lòng thử lại sau.")

    pw_err = validate_password_strength(body.new_password)
    if pw_err:
        raise HTTPException(422, pw_err)

    now_iso = now_utc_iso()
    token_hash = sha256_hex(body.token.strip())
    with enterprise_db() as conn:
        rec = conn.execute(
            "SELECT token_sha256, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_sha256 = ?",
            (token_hash,),
        ).fetchone()
        if rec is None or rec["used_at"] is not None or rec["expires_at"] <= now_iso:
            raise HTTPException(400, "Liên kết hoặc mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.")

        user_id = rec["user_id"]
        conn.execute("UPDATE password_reset_tokens SET used_at = ? WHERE token_sha256 = ?", (now_iso, token_hash))
        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(body.new_password), now_iso, user_id),
        )
        revoked = revoke_all_user_sessions(conn, user_id)
        record_security_event(
            conn,
            user_id=user_id,
            event_type="password_reset_completed",
            severity="warning",
            description=f"Đặt lại mật khẩu thành công và đã thu hồi {revoked} phiên đăng nhập cũ.",
            ip_address=ip,
            user_agent=ua,
            metadata={"revoked_sessions": revoked},
        )

    _clear_session_cookie(response)
    return {
        "ok": True,
        "message": "Đặt lại mật khẩu thành công. Toàn bộ phiên đăng nhập trước đó đã được thu hồi để đảm bảo an toàn.",
    }


# ---------------------------------------------------------------------------
# Google OAuth 2.0 (Authorization Code + PKCE + OIDC Verification & GIS)
# ---------------------------------------------------------------------------
@router.get("/api/auth/google/status")
def google_oauth_status(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return get_public_google_status()


@router.get("/api/auth/google/start")
def google_oauth_start(
    request: Request,
    response: Response,
    purpose: Literal["login", "register"] = Query("login"),
    frontend_origin: str | None = Query(None),
):
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    if not check_rate_limit(f"google_start:{ip}", limit=30, window_seconds=300):
        raise HTTPException(429, "Quá nhiều yêu cầu xác thực Google. Vui lòng thử lại sau ít phút.")

    origin = _sanitize_frontend_origin(frontend_origin)
    cfg = get_google_config()
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(24)
    verifier, challenge = generate_pkce_pair()

    try:
        authorize_url = build_google_authorize_url(
            state=state,
            code_challenge=challenge,
            nonce=nonce,
            redirect_uri=cfg["redirect_uri"],
        )
    except GoogleAuthError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None

    with enterprise_db() as conn:
        save_oauth_state(
            conn,
            state=state,
            provider="google",
            purpose=purpose,
            code_verifier=verifier,
            nonce=nonce,
            frontend_origin=origin,
            redirect_uri=cfg["redirect_uri"],
        )
    return {
        "authorize_url": authorize_url,
        "state": state,
        "redirect_uri": cfg["redirect_uri"],
        "purpose": purpose,
    }


@router.post("/api/auth/google/link/start")
def google_link_start(
    request: Request,
    response: Response,
    frontend_origin: str | None = Query(None),
    session: dict[str, Any] = Depends(require_auth),
):
    """Start authenticated Google Account Linking flow (requires active verified session)."""
    response.headers["Cache-Control"] = "no-store"
    origin = _sanitize_frontend_origin(frontend_origin)
    cfg = get_google_config()
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(24)
    verifier, challenge = generate_pkce_pair()

    try:
        authorize_url = build_google_authorize_url(
            state=state,
            code_challenge=challenge,
            nonce=nonce,
            redirect_uri=cfg["redirect_uri"],
        )
    except GoogleAuthError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None

    with enterprise_db() as conn:
        save_oauth_state(
            conn,
            state=state,
            provider="google",
            purpose="link",
            code_verifier=verifier,
            nonce=nonce,
            user_id=session["user_id"],
            frontend_origin=origin,
            redirect_uri=cfg["redirect_uri"],
        )
    return {
        "authorize_url": authorize_url,
        "state": state,
        "purpose": "link",
    }


@router.get("/api/auth/google/callback")
async def google_oauth_callback(
    request: Request,
    code: str | None = Query(None),
    state: str | None = Query(None),
    error: str | None = Query(None),
    error_description: str | None = Query(None),
    cfg_session: str | None = Cookie(default=None),
):
    """Backend Google OAuth 2.0 callback: verifies state, exchanges code with PKCE, cryptographically verifies RS256 ID Token."""
    ip = _client_ip(request)
    ua = _user_agent(request)
    default_origin = _sanitize_frontend_origin(None)

    with enterprise_db() as conn:
        saved = pop_oauth_state(conn, state, provider="google")

    frontend_origin = (saved or {}).get("frontend_origin") or default_origin
    purpose = (saved or {}).get("purpose") or "login"
    error_dest = "/security" if purpose == "link" else "/login"

    def fail_redirect(code_str: str, message: str) -> RedirectResponse:
        qs = urlencode({"error_code": code_str, "error": message})
        return RedirectResponse(url=f"{frontend_origin}{error_dest}?{qs}", status_code=302)

    # AUTH008: User cancelled OAuth consent screen
    if error:
        if error == "access_denied":
            return fail_redirect("oauth_cancelled", "Bạn đã hủy quá trình xác thực với Google. Chưa có phiên nào được tạo.")
        return fail_redirect("oauth_error", f"Google từ chối xác thực ({error_description or error}).")

    # AUTH006: Missing or invalid state (CSRF protection)
    if saved is None:
        return fail_redirect("invalid_state", "Phiên xác thực Google không hợp lệ hoặc đã hết hạn (sai state). Vui lòng thử lại.")

    if not code:
        return fail_redirect("missing_code", "Thiếu mã ủy quyền (authorization code) từ Google.")

    try:
        token_data = await exchange_google_authorization_code(
            code=code,
            code_verifier=saved["code_verifier"],
            redirect_uri=saved["redirect_uri"],
        )
        identity = await verify_google_id_token(
            token_data["id_token"],
            expected_nonce=saved["nonce"],
        )
    except GoogleAuthError as exc:
        return fail_redirect(exc.code, str(exc))

    try:
        with enterprise_db() as conn:
            if purpose == "link":
                if not saved.get("user_id"):
                    return fail_redirect("invalid_link_state", "Thiếu thông tin tài khoản cần liên kết.")
                _link_google_to_user(conn, user_id=saved["user_id"], identity=identity, ip_address=ip, user_agent=ua)
                return RedirectResponse(url=f"{frontend_origin}/security?linked=google", status_code=302)

            _, session_info, is_new = _complete_google_login_or_signup(
                conn,
                identity=identity,
                ip_address=ip,
                user_agent=ua,
                remember_me=True,
                old_cookie_token=cfg_session,
            )
    except HTTPException as exc:
        code_tag = "account_conflict" if exc.status_code == 409 else "auth_rejected"
        return fail_redirect(code_tag, str(exc.detail))

    target_url = f"{frontend_origin}/dashboard?welcome=1" if is_new else f"{frontend_origin}/dashboard"
    redirect = RedirectResponse(url=target_url, status_code=302)
    _set_session_cookie(redirect, token=session_info["token"], max_age=session_info["max_age"])
    return redirect


@router.post("/api/auth/google/id-token")
async def google_login_via_id_token(
    body: GoogleIdTokenRequest,
    request: Request,
    response: Response,
    cfg_session: str | None = Cookie(default=None),
):
    """Verify Google Identity Services (GIS) ID Token cryptographically on backend and mint HttpOnly session."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    if not check_rate_limit(f"google_idtoken:{ip}", limit=25, window_seconds=300):
        raise HTTPException(429, "Quá nhiều yêu cầu xác thực Google. Vui lòng thử lại sau.")

    try:
        identity = await verify_google_id_token(body.id_token)
    except GoogleAuthError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None

    with enterprise_db() as conn:
        user_row, session_info, is_new = _complete_google_login_or_signup(
            conn,
            identity=identity,
            ip_address=ip,
            user_agent=ua,
            remember_me=body.remember_me,
            old_cookie_token=cfg_session,
        )
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    _set_session_cookie(response, token=session_info["token"], max_age=session_info["max_age"])
    return {
        "authenticated": True,
        "is_new_user": is_new,
        "csrf_token": session_info["csrf_token"],
        "session_id": session_info["session_id"],
        "user": public_user,
    }


@router.post("/api/auth/google/link/id-token")
async def google_link_via_id_token(
    body: GoogleIdTokenRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    """Link a verified Google account to the currently authenticated user via GIS ID Token."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    try:
        identity = await verify_google_id_token(body.id_token)
    except GoogleAuthError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None

    with enterprise_db() as conn:
        user_row = _link_google_to_user(conn, user_id=session["user_id"], identity=identity, ip_address=ip, user_agent=ua)
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))
    return {"ok": True, "user": public_user}


@router.delete("/api/auth/connections/google")
def unlink_google_connection(
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    """Unlink Google account while strictly preventing removal of the last valid authentication method."""
    response.headers["Cache-Control"] = "no-store"
    ip = _client_ip(request)
    ua = _user_agent(request)
    user_id = session["user_id"]

    with enterprise_db() as conn:
        existing = conn.execute(
            "SELECT id, provider_email FROM auth_providers WHERE user_id = ? AND provider = 'google'",
            (user_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(404, "Tài khoản hiện chưa liên kết với Google.")

        if count_valid_auth_methods(conn, user_id) <= 1:
            record_security_event(
                conn,
                user_id=user_id,
                event_type="google_unlink_blocked",
                severity="warning",
                description="Chặn hủy liên kết Google vì đây là phương thức đăng nhập duy nhất.",
                ip_address=ip,
                user_agent=ua,
            )
            raise HTTPException(
                400,
                "Không thể hủy liên kết Google vì đây là phương thức đăng nhập duy nhất của bạn. Hãy thiết lập mật khẩu trước khi hủy liên kết.",
            )

        conn.execute("DELETE FROM auth_providers WHERE id = ?", (existing["id"],))
        record_security_event(
            conn,
            user_id=user_id,
            event_type="google_unlinked",
            severity="warning",
            description=f"Đã hủy liên kết tài khoản Google ({existing['provider_email'] or 'Google'}).",
            ip_address=ip,
            user_agent=ua,
        )
        user_row = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    return {"ok": True, "user": public_user}


# ---------------------------------------------------------------------------
# Unified Session Status & Logout
# ---------------------------------------------------------------------------
@router.get("/api/auth/me")
def get_current_auth(
    response: Response,
    authorization: str | None = Header(default=None),
    cfg_session: str | None = Cookie(default=None),
):
    """Unified session endpoint returning Enterprise User + Google & Zalo public status."""
    response.headers["Cache-Control"] = "no-store"
    from .auth_zalo import _format_user_payload as format_legacy_zalo, _load_session_user as load_legacy_zalo, get_saved_redirect_uri

    zalo_status = {**get_zalo_public_status(), "redirect_uri": get_saved_redirect_uri()}
    google_status = get_public_google_status()
    token = _extract_raw_token(authorization, cfg_session)

    with enterprise_db() as conn:
        session = load_active_session(conn, token)
        if session is not None:
            public_user = format_public_user(conn, session, zalo_oa_connected=bool(zalo_status.get("has_access_token")))
            return {
                "authenticated": True,
                "session_id": session["session_id"],
                "csrf_token": session["csrf_token"],
                "user": public_user,
                "google": google_status,
                "zalo": zalo_status,
            }

    # Graceful compatibility fallback for legacy Zalo-only sessions
    legacy_row = load_legacy_zalo(token)
    if legacy_row is not None:
        legacy_payload = format_legacy_zalo(legacy_row)
        return {
            "authenticated": True,
            "session_id": None,
            "csrf_token": None,
            "user": {
                **legacy_payload,
                "id": legacy_payload["zalo_id"],
                "full_name": legacy_payload["display_name"],
                "email": None,
                "email_verified": False,
                "role": "user",
                "status": "active",
                "has_password": False,
                "auth_method": "zalo",
                "created_at": legacy_payload.get("last_login_at"),
                "connections": {
                    "google": {"connected": False, "email": None, "name": None, "linked_at": None},
                    "zalo": {
                        "connected": True,
                        "zalo_id": legacy_payload["zalo_id"],
                        "name": legacy_payload["display_name"],
                        "linked_at": legacy_payload.get("last_login_at"),
                    },
                    "email_password": {"configured": False, "email": None, "verified": False},
                },
            },
            "google": google_status,
            "zalo": zalo_status,
        }

    return {
        "authenticated": False,
        "session_id": None,
        "csrf_token": None,
        "user": None,
        "google": google_status,
        "zalo": zalo_status,
    }


@router.post("/api/auth/logout")
def logout_current_session(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
    cfg_session: str | None = Cookie(default=None),
):
    response.headers["Cache-Control"] = "no-store"
    token = _extract_raw_token(authorization, cfg_session)
    if token:
        with enterprise_db() as conn:
            uid = revoke_session_by_token(conn, token)
            if uid:
                record_security_event(
                    conn,
                    user_id=uid,
                    event_type="logout",
                    severity="info",
                    description="Đăng xuất khỏi phiên làm việc hiện tại.",
                    ip_address=_client_ip(request),
                    user_agent=_user_agent(request),
                )
        # Also clean legacy Zalo session table if present
        from .auth_zalo import auth_db

        with auth_db() as zconn:
            zconn.execute("DELETE FROM user_sessions WHERE token_sha256 = ?", (sha256_hex(token),))

    _clear_session_cookie(response)
    return {"ok": True}


@router.post("/api/auth/logout-all")
def logout_all_sessions(
    body: LogoutAllRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    user_id = session["user_id"]
    with enterprise_db() as conn:
        count = revoke_all_user_sessions(
            conn,
            user_id,
            except_session_id=session["session_id"] if body.keep_current else None,
        )
        record_security_event(
            conn,
            user_id=user_id,
            event_type="logout_all",
            severity="warning",
            description=(
                f"Đã đăng xuất khỏi {count} thiết bị khác."
                if body.keep_current
                else f"Đã đăng xuất khỏi toàn bộ {count} phiên thiết bị."
            ),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"keep_current": body.keep_current, "revoked_count": count},
        )
    if not body.keep_current:
        _clear_session_cookie(response)
    return {"ok": True, "revoked_count": count, "signed_out_current": not body.keep_current}


# ---------------------------------------------------------------------------
# Profile Management & Security Center Endpoints
# ---------------------------------------------------------------------------
@router.patch("/api/account/profile")
def update_profile(
    body: ProfileUpdateRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    full_name = body.full_name.strip()
    if len(full_name) < 2:
        raise HTTPException(422, "Họ và tên phải có ít nhất 2 ký tự.")

    avatar_url = body.avatar_url.strip() if body.avatar_url else None
    if avatar_url and not (avatar_url.startswith("https://") or avatar_url.startswith("http://")):
        raise HTTPException(422, "URL ảnh đại diện phải bắt đầu bằng http:// hoặc https://.")

    user_id = session["user_id"]
    now_iso = now_utc_iso()
    with enterprise_db() as conn:
        conn.execute(
            "UPDATE users SET full_name = ?, avatar_url = COALESCE(?, avatar_url), updated_at = ? WHERE id = ?",
            (full_name, avatar_url, now_iso, user_id),
        )
        record_security_event(
            conn,
            user_id=user_id,
            event_type="profile_updated",
            severity="info",
            description="Cập nhật thông tin hồ sơ cá nhân.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
        user_row = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    return {"ok": True, "user": public_user}


@router.post("/api/account/password")
def change_or_set_password(
    body: PasswordChangeRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    pw_err = validate_password_strength(body.new_password)
    if pw_err:
        raise HTTPException(422, pw_err)

    user_id = session["user_id"]
    now_iso = now_utc_iso()
    with enterprise_db() as conn:
        user_row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user_id,)).fetchone()
        had_password = bool(user_row and user_row["password_hash"])
        if had_password:
            if not body.current_password or not verify_password(body.current_password, user_row["password_hash"]):
                raise HTTPException(400, "Mật khẩu hiện tại không chính xác.")

        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(body.new_password), now_iso, user_id),
        )
        revoked = revoke_all_user_sessions(conn, user_id, except_session_id=session["session_id"])
        record_security_event(
            conn,
            user_id=user_id,
            event_type="password_changed",
            severity="warning",
            description=(
                f"Đã đổi mật khẩu tài khoản và thu hồi {revoked} phiên trên thiết bị khác."
                if had_password
                else "Đã thiết lập mật khẩu đăng nhập bổ sung cho tài khoản."
            ),
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    return {
        "ok": True,
        "revoked_other_sessions": revoked,
        "message": "Đã cập nhật mật khẩu thành công.",
    }


@router.get("/api/account/sessions")
def list_user_sessions(
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    now_iso = now_utc_iso()
    with enterprise_db() as conn:
        rows = conn.execute(
            """
            SELECT session_id, auth_method, device_label, ip_address, remember_me,
                   created_at, last_active_at, expires_at, revoked_at
            FROM auth_sessions
            WHERE user_id = ?
            ORDER BY last_active_at DESC
            LIMIT 25
            """,
            (session["user_id"],),
        ).fetchall()

    items = []
    for r in rows:
        is_revoked = r["revoked_at"] is not None
        is_expired = r["expires_at"] <= now_iso
        status = "revoked" if is_revoked else ("expired" if is_expired else "active")
        items.append(
            {
                "session_id": r["session_id"],
                "auth_method": r["auth_method"],
                "device_label": r["device_label"],
                "ip_address": r["ip_address"],
                "remember_me": bool(r["remember_me"]),
                "created_at": r["created_at"],
                "last_active_at": r["last_active_at"],
                "expires_at": r["expires_at"],
                "status": status,
                "is_current": r["session_id"] == session["session_id"],
            }
        )
    return {"sessions": items}


@router.delete("/api/account/sessions/{target_session_id}")
def revoke_single_session(
    target_session_id: str,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        row = conn.execute(
            "SELECT session_id, user_id, device_label FROM auth_sessions WHERE session_id = ? AND user_id = ?",
            (target_session_id, session["user_id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Không tìm thấy phiên đăng nhập cần thu hồi.")
        conn.execute("UPDATE auth_sessions SET revoked_at = ? WHERE session_id = ?", (now_utc_iso(), target_session_id))
        record_security_event(
            conn,
            user_id=session["user_id"],
            event_type="session_revoked",
            severity="warning",
            description=f"Đã thu hồi phiên đăng nhập ({row['device_label']}).",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"session_id": target_session_id},
        )
    is_self = target_session_id == session["session_id"]
    if is_self:
        _clear_session_cookie(response)
    return {"ok": True, "revoked_self": is_self}


@router.get("/api/account/security-events")
def list_user_security_events(
    response: Response,
    limit: int = Query(30, ge=1, le=100),
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        rows = conn.execute(
            """
            SELECT id, event_type, severity, description, ip_address, user_agent, created_at
            FROM security_events
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (session["user_id"], limit),
        ).fetchall()
    return {"events": [dict(r) for r in rows]}


# ---------------------------------------------------------------------------
# Backend-Enforced RBAC Endpoints (Admin / Super Admin / Accountant)
# ---------------------------------------------------------------------------
@router.get("/api/accountant/audit-summary")
def accountant_audit_summary(
    response: Response,
    session: dict[str, Any] = Depends(require_roles("accountant", "admin", "super_admin")),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        total_bills = conn.execute("SELECT COUNT(*) AS cnt FROM bills").fetchone()["cnt"]
        unpaid_bills = conn.execute("SELECT COUNT(*) AS cnt FROM bills WHERE status = 'unpaid'").fetchone()["cnt"]
    return {
        "role": session["role"],
        "total_bills": total_bills,
        "unpaid_bills": unpaid_bills,
    }


@router.get("/api/admin/users")
def admin_list_users(
    response: Response,
    session: dict[str, Any] = Depends(require_roles("admin", "super_admin")),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        rows = conn.execute(
            """
            SELECT id, email, email_verified, full_name, role, status, created_at, last_login_at
            FROM users
            ORDER BY created_at DESC
            LIMIT 200
            """
        ).fetchall()
    return {"users": [dict(r) for r in rows], "actor_role": session["role"]}


@router.patch("/api/admin/users/{target_user_id}/role")
def admin_update_user_role(
    target_user_id: str,
    body: AdminRoleUpdateRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_roles("admin", "super_admin")),
):
    response.headers["Cache-Control"] = "no-store"
    if body.role in ("admin", "super_admin") and session["role"] != "super_admin":
        raise HTTPException(403, "Chỉ Super Admin mới được phép cấp quyền Admin hoặc Super Admin.")

    with enterprise_db() as conn:
        target = conn.execute("SELECT id, role FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        if target["role"] == "super_admin" and session["role"] != "super_admin":
            raise HTTPException(403, "Không thể thay đổi quyền của Super Admin.")

        conn.execute("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", (body.role, now_utc_iso(), target_user_id))
        record_security_event(
            conn,
            user_id=target_user_id,
            event_type="role_changed",
            severity="warning",
            description=f"Quyền tài khoản được cập nhật từ {target['role']} sang {body.role}.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"actor_id": session["user_id"], "old_role": target["role"], "new_role": body.role},
        )
    return {"ok": True, "user_id": target_user_id, "role": body.role}


@router.patch("/api/admin/users/{target_user_id}/status")
def admin_update_user_status(
    target_user_id: str,
    body: AdminStatusUpdateRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_roles("admin", "super_admin")),
):
    response.headers["Cache-Control"] = "no-store"
    if target_user_id == session["user_id"] and body.status != "active":
        raise HTTPException(400, "Không thể tự khóa tài khoản quản trị đang sử dụng.")

    with enterprise_db() as conn:
        target = conn.execute("SELECT id, role, status FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Không tìm thấy người dùng.")
        if target["role"] == "super_admin" and session["role"] != "super_admin":
            raise HTTPException(403, "Không thể thay đổi trạng thái của Super Admin.")

        conn.execute("UPDATE users SET status = ?, updated_at = ? WHERE id = ?", (body.status, now_utc_iso(), target_user_id))
        if body.status in ("locked", "disabled"):
            revoke_all_user_sessions(conn, target_user_id)
        record_security_event(
            conn,
            user_id=target_user_id,
            event_type="status_changed",
            severity="warning",
            description=f"Trạng thái tài khoản được cập nhật từ {target['status']} sang {body.status}.",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"actor_id": session["user_id"], "new_status": body.status},
        )
    return {"ok": True, "user_id": target_user_id, "status": body.status}


@router.get("/api/admin/security-events")
def admin_list_security_events(
    response: Response,
    limit: int = Query(50, ge=1, le=200),
    session: dict[str, Any] = Depends(require_roles("admin", "super_admin")),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        rows = conn.execute(
            """
            SELECT id, user_id, event_type, severity, description, ip_address, created_at
            FROM security_events
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return {"events": [dict(r) for r in rows], "actor_role": session["role"]}


# ---------------------------------------------------------------------------
# User Bank Account Profile & Real VietQR Generation (api.vietqr.vn / NAPAS 247)
# ---------------------------------------------------------------------------
@router.get("/api/vietqr/banks")
async def list_vietqr_banks(response: Response):
    """Return real Vietnamese bank directory (NAPAS BIN, code, shortName, logo) from VietQR."""
    response.headers["Cache-Control"] = "public, max-age=3600"
    banks = await fetch_vietqr_banks()
    cfg = get_vietqr_partner_config()
    return {
        "banks": banks,
        "count": len(banks),
        "partner_api_configured": cfg["partner_configured"],
    }


@router.get("/api/account/bank")
def get_my_bank_account(
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        bank = get_user_bank_account(conn, session["user_id"])
    return {"bank_account": bank}


@router.put("/api/account/bank")
def save_my_bank_account(
    body: BankAccountUpsertRequest,
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    """Save/update authenticated user's receiving bank account for real VietQR generation."""
    response.headers["Cache-Control"] = "no-store"
    acc_num = re.sub(r"\s+", "", body.account_number.strip())
    if not re.fullmatch(r"[A-Za-z0-9]{6,25}", acc_num):
        raise HTTPException(422, "Số tài khoản ngân hàng phải gồm 6–25 ký tự chữ hoặc số, không chứa ký tự đặc biệt.")
    bin_clean = re.sub(r"\D", "", body.bank_bin.strip())
    if len(bin_clean) != 6:
        raise HTTPException(422, "Mã BIN ngân hàng NAPAS phải gồm đúng 6 chữ số.")

    clean_holder = to_vietqr_ascii(body.account_name, uppercase=True, max_len=60)
    if len(clean_holder) < 2:
        raise HTTPException(422, "Tên chủ tài khoản không hợp lệ.")

    bank_logo = body.bank_logo.strip() if body.bank_logo else None
    if bank_logo and not (bank_logo.startswith("https://") or bank_logo.startswith("http://")):
        bank_logo = None

    user_id = session["user_id"]
    with enterprise_db() as conn:
        saved = upsert_user_bank_account(
            conn,
            user_id=user_id,
            bank_code=body.bank_code.strip().upper(),
            bank_bin=bin_clean,
            bank_short_name=body.bank_short_name.strip(),
            bank_name=body.bank_name.strip(),
            bank_logo=bank_logo,
            account_number=acc_num,
            account_name=clean_holder,
            template=body.template,
        )
        masked_acc = f"****{acc_num[-4:]}" if len(acc_num) >= 4 else "****"
        record_security_event(
            conn,
            user_id=user_id,
            event_type="bank_account_updated",
            severity="info",
            description=f"Đã cập nhật tài khoản nhận tiền VietQR ({body.bank_short_name.strip()} · {masked_acc}).",
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
            metadata={"bank_code": body.bank_code.strip().upper(), "bank_bin": bin_clean, "account_masked": masked_acc},
        )
        user_row = dict(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        zalo_status = get_zalo_public_status()
        public_user = format_public_user(conn, user_row, zalo_oa_connected=bool(zalo_status.get("has_access_token")))

    return {"ok": True, "bank_account": saved, "user": public_user}


@router.delete("/api/account/bank")
def remove_my_bank_account(
    request: Request,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    response.headers["Cache-Control"] = "no-store"
    user_id = session["user_id"]
    with enterprise_db() as conn:
        removed = delete_user_bank_account(conn, user_id)
        if removed:
            record_security_event(
                conn,
                user_id=user_id,
                event_type="bank_account_removed",
                severity="warning",
                description="Đã gỡ cấu hình tài khoản ngân hàng nhận tiền VietQR.",
                ip_address=_client_ip(request),
                user_agent=_user_agent(request),
            )
    return {"ok": True, "removed": removed}


@router.post("/api/vietqr/generate")
async def generate_real_vietqr(
    body: VietQrGenerateRequest,
    response: Response,
    session: dict[str, Any] = Depends(require_auth),
):
    """Generate a real bank-scannable VietQR using the user's declared bank account."""
    response.headers["Cache-Control"] = "no-store"
    with enterprise_db() as conn:
        bank = get_user_bank_account(conn, session["user_id"])
    if bank is None:
        raise HTTPException(
            400,
            "Bạn chưa khai báo số tài khoản ngân hàng. Vui lòng vào Hồ sơ cá nhân (/profile) để khai báo tài khoản nhận tiền trước khi tạo mã VietQR thật.",
        )

    tpl = body.template or bank.get("template") or "compact2"
    payload = await generate_vietqr_payload(
        bank_code=bank["bank_code"],
        bank_bin=bank["bank_bin"],
        bank_short_name=bank["bank_short_name"],
        bank_name=bank["bank_name"],
        bank_logo=bank.get("bank_logo"),
        account_number=bank["account_number"],
        account_name=bank["account_name"],
        amount_vnd=body.amount_vnd,
        add_info=body.add_info,
        order_id=body.order_id,
        template=tpl,
    )
    return payload


@router.get("/api/vietqr/image")
async def proxy_vietqr_image(
    amount_vnd: int | None = Query(default=None, ge=0),
    add_info: str = Query(default="", max_length=50),
    template: str | None = Query(default=None),
    download: bool = Query(default=False),
    session: dict[str, Any] = Depends(require_auth),
):
    """Same-origin proxy streaming the official VietQR vector image for the authenticated user's bank account."""
    with enterprise_db() as conn:
        bank = get_user_bank_account(conn, session["user_id"])
    if bank is None:
        raise HTTPException(400, "Chưa khai báo tài khoản ngân hàng trong Hồ sơ cá nhân.")

    tpl = template if template in VALID_TEMPLATES else (bank.get("template") or "compact2")
    url = build_vietqr_image_url(
        bank_bin=bank["bank_bin"],
        account_number=bank["account_number"],
        account_name=bank["account_name"],
        amount_vnd=amount_vnd,
        add_info=add_info,
        template=tpl,
    )
    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
            upstream = await client.get(url)
    except httpx.HTTPError:
        raise HTTPException(502, "Không thể kết nối máy chủ ảnh VietQR. Vui lòng thử lại.") from None

    if upstream.status_code != 200:
        raise HTTPException(502, f"Máy chủ ảnh VietQR trả lỗi HTTP {upstream.status_code}.")

    content_type = upstream.headers.get("content-type", "image/svg+xml")
    ext = "png" if "png" in content_type else "svg"
    safe_ref = re.sub(r"[^A-Za-z0-9_-]", "_", add_info or "vietqr")[:32]
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="vietqr-{safe_ref}.{ext}"'
    return Response(content=upstream.content, media_type=content_type, headers=headers)
