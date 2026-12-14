"""Zalo for Developers OpenAPI client (OAuth v4 PKCE, OA v3.0 messaging, Webhook MAC)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import string
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

ZALO_OA_PERMISSION_URL = "https://oauth.zaloapp.com/v4/oa/permission"
ZALO_USER_PERMISSION_URL = "https://oauth.zaloapp.com/v4/permission"
ZALO_OA_TOKEN_URL = "https://oauth.zaloapp.com/v4/oa/access_token"
ZALO_USER_TOKEN_URL = "https://oauth.zaloapp.com/v4/access_token"
ZALO_USER_PROFILE_URL = "https://graph.zalo.me/v2.0/me"
ZALO_OA_INFO_URL = "https://openapi.zalo.me/v2.0/oa/getoa"
ZALO_OA_MESSAGE_CS_URL = "https://openapi.zalo.me/v3.0/oa/message/cs"

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TOKEN_FILE = ROOT / "data" / "zalo_tokens.json"

# Ephemeral PKCE state store for OAuth callback verification (state -> {code_verifier, created_at, redirect_uri})
_PKCE_STATES: dict[str, dict[str, str]] = {}


class ZaloConfigError(RuntimeError):
    """Raised when required Zalo OpenAPI configuration is missing."""


class ZaloAPIError(RuntimeError):
    """Raised when Zalo OAuth or OpenAPI returns an HTTP/API error."""

    def __init__(self, message: str, status_code: int = 502, detail: Any = None):
        super().__init__(message)
        self.status_code = status_code
        self.detail = detail


def _token_store_path() -> Path:
    configured = os.environ.get("ZALO_TOKEN_PATH")
    return Path(configured) if configured else DEFAULT_TOKEN_FILE


def load_saved_tokens() -> dict[str, Any]:
    path = _token_store_path()
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        return {}


def save_tokens(payload: dict[str, Any]) -> dict[str, Any]:
    path = _token_store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    existing = load_saved_tokens()
    merged = {
        **existing,
        **{k: v for k, v in payload.items() if v is not None},
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    path.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf8")
    return merged


def get_zalo_config() -> dict[str, Any]:
    saved = load_saved_tokens()
    app_id = os.environ.get("ZALO_APP_ID", "").strip()
    app_secret = os.environ.get("ZALO_APP_SECRET", "").strip()
    oa_secret = os.environ.get("ZALO_OA_SECRET_KEY", "").strip() or app_secret
    redirect_uri = (
        os.environ.get("ZALO_REDIRECT_URI", "").strip()
        or "http://127.0.0.1:8000/api/zalo/oauth/callback"
    )
    access_token = (
        os.environ.get("ZALO_OA_ACCESS_TOKEN", "").strip()
        or str(saved.get("access_token", "")).strip()
    )
    refresh_token = (
        os.environ.get("ZALO_OA_REFRESH_TOKEN", "").strip()
        or str(saved.get("refresh_token", "")).strip()
    )
    return {
        "app_id": app_id,
        "app_secret": app_secret,
        "oa_secret": oa_secret,
        "redirect_uri": redirect_uri,
        "access_token": access_token,
        "refresh_token": refresh_token,
        "oa_id": saved.get("oa_id"),
        "expires_in": saved.get("expires_in"),
        "updated_at": saved.get("updated_at"),
        "strict_webhook": True,
    }


def get_public_status() -> dict[str, Any]:
    cfg = get_zalo_config()
    warnings: list[str] = []
    if not cfg["app_id"]:
        warnings.append("Chưa cấu hình ZALO_APP_ID.")
    if not cfg["app_secret"]:
        warnings.append("Chưa cấu hình ZALO_APP_SECRET.")
    elif cfg["app_id"] and cfg["app_secret"] == cfg["app_id"]:
        warnings.append(
            "ZALO_APP_SECRET đang trùng với ZALO_APP_ID. Kiểm tra lại 'Khóa bí mật của ứng dụng' "
            "trên developers.zalo.me và cập nhật trong backend/.env."
        )
    if not cfg["access_token"]:
        warnings.append("Chưa có OA access_token. Gọi GET /api/zalo/oauth/url để cấp quyền OA.")
    return {
        "configured": bool(cfg["app_id"] and cfg["app_secret"]),
        "app_id": cfg["app_id"] or None,
        "secret_configured": bool(cfg["app_secret"]),
        "oa_secret_configured": bool(cfg["oa_secret"]),
        "has_access_token": bool(cfg["access_token"]),
        "has_refresh_token": bool(cfg["refresh_token"]),
        "oa_id": cfg["oa_id"],
        "redirect_uri": cfg["redirect_uri"],
        "webhook_strict": cfg["strict_webhook"],
        "token_updated_at": cfg["updated_at"],
        "endpoints": {
            "oauth_permission": ZALO_OA_PERMISSION_URL,
            "oauth_token": ZALO_OA_TOKEN_URL,
            "oa_info": ZALO_OA_INFO_URL,
            "message_cs": ZALO_OA_MESSAGE_CS_URL,
        },
        "warnings": warnings,
    }


def generate_pkce_pair() -> tuple[str, str]:
    """Generate a 43-char alphanumeric PKCE verifier (A-Z, a-z, 0-9) per Zalo v4 spec and S256 Base64URL challenge."""
    alphabet = string.ascii_uppercase + string.ascii_lowercase + string.digits
    rng = secrets.SystemRandom()
    chars = [
        rng.choice(string.ascii_uppercase),
        rng.choice(string.ascii_lowercase),
        rng.choice(string.digits),
        *(rng.choice(alphabet) for _ in range(40)),
    ]
    rng.shuffle(chars)
    verifier = "".join(chars)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def build_permission_url(
    *,
    scope: str = "oa",
    redirect_uri: str | None = None,
    state: str | None = None,
) -> dict[str, str]:
    cfg = get_zalo_config()
    if not cfg["app_id"]:
        raise ZaloConfigError("Thiếu ZALO_APP_ID trong cấu hình môi trường.")
    callback = (redirect_uri or cfg["redirect_uri"]).strip()
    verifier, challenge = generate_pkce_pair()
    nonce = state or secrets.token_urlsafe(16)
    _PKCE_STATES[nonce] = {
        "code_verifier": verifier,
        "redirect_uri": callback,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    base = ZALO_USER_PERMISSION_URL if scope == "user" else ZALO_OA_PERMISSION_URL
    params = urlencode({
        "app_id": cfg["app_id"],
        "redirect_uri": callback,
        "code_challenge": challenge,
        "state": nonce,
    })
    return {
        "authorize_url": f"{base}?{params}",
        "state": nonce,
        "code_challenge": challenge,
        "redirect_uri": callback,
        "scope": scope,
    }


def pop_pkce_verifier(state: str | None) -> str | None:
    if not state:
        return None
    entry = _PKCE_STATES.pop(state, None)
    return entry["code_verifier"] if entry else None


async def exchange_code_for_token(
    *,
    code: str,
    code_verifier: str | None = None,
    oa_id: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    cfg = get_zalo_config()
    if not cfg["app_id"] or not cfg["app_secret"]:
        raise ZaloConfigError("Thiếu ZALO_APP_ID hoặc ZALO_APP_SECRET.")
    form: dict[str, str] = {
        "app_id": cfg["app_id"],
        "code": code,
        "grant_type": "authorization_code",
    }
    if code_verifier:
        form["code_verifier"] = code_verifier
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "secret_key": cfg["app_secret"],
    }
    data = await _post_form(ZALO_OA_TOKEN_URL, form=form, headers=headers, client=client)
    if "access_token" not in data:
        raise ZaloAPIError(
            f"Zalo không trả về access_token: {data.get('error_name') or data.get('error_description') or data}",
            status_code=502,
            detail=data,
        )
    saved = save_tokens({
        "access_token": data.get("access_token"),
        "refresh_token": data.get("refresh_token"),
        "expires_in": data.get("expires_in"),
        "oa_id": oa_id,
    })
    return {
        "ok": True,
        "oa_id": saved.get("oa_id"),
        "expires_in": data.get("expires_in"),
        "has_access_token": True,
        "has_refresh_token": bool(data.get("refresh_token")),
        "updated_at": saved.get("updated_at"),
    }


async def exchange_user_code_for_token(
    *,
    code: str,
    code_verifier: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Exchange Zalo OAuth v4 authorization code for a Social/User access_token."""
    cfg = get_zalo_config()
    if not cfg["app_id"] or not cfg["app_secret"]:
        raise ZaloConfigError("Thiếu ZALO_APP_ID hoặc ZALO_APP_SECRET.")
    form: dict[str, str] = {
        "app_id": cfg["app_id"],
        "code": code,
        "grant_type": "authorization_code",
    }
    if code_verifier:
        form["code_verifier"] = code_verifier
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "secret_key": cfg["app_secret"],
    }
    data = await _post_form(ZALO_USER_TOKEN_URL, form=form, headers=headers, client=client)
    if "access_token" not in data:
        raise ZaloAPIError(
            f"Zalo không trả về user access_token: {data.get('error_name') or data.get('error_description') or data}",
            status_code=502,
            detail=data,
        )
    return {
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token"),
        "expires_in": data.get("expires_in"),
    }


async def refresh_user_access_token(
    *,
    refresh_token: str,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Refresh a Zalo User Access Token via POST https://oauth.zaloapp.com/v4/access_token."""
    cfg = get_zalo_config()
    if not cfg["app_id"] or not cfg["app_secret"]:
        raise ZaloConfigError("Thiếu ZALO_APP_ID hoặc ZALO_APP_SECRET.")
    token = refresh_token.strip()
    if not token:
        raise ZaloConfigError("Chưa có user refresh_token để làm mới.")
    form = {
        "app_id": cfg["app_id"],
        "refresh_token": token,
        "grant_type": "refresh_token",
    }
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "secret_key": cfg["app_secret"],
    }
    data = await _post_form(ZALO_USER_TOKEN_URL, form=form, headers=headers, client=client)
    if "access_token" not in data:
        raise ZaloAPIError(
            f"Không làm mới được Zalo user access_token: {data.get('error_name') or data.get('error_description') or data}",
            status_code=502,
            detail=data,
        )
    return {
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token") or token,
        "expires_in": data.get("expires_in"),
    }


async def get_user_profile(
    *,
    access_token: str,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Fetch authenticated Zalo user profile (id, name, picture) from Zalo Graph API v2.0."""
    token = access_token.strip()
    if not token:
        raise ZaloConfigError("Thiếu user access_token để lấy thông tin tài khoản Zalo.")
    cfg = get_zalo_config()
    headers = {"access_token": token}
    if cfg["app_secret"]:
        headers["appsecret_proof"] = hmac.new(
            cfg["app_secret"].encode("utf-8"),
            token.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
    url = f"{ZALO_USER_PROFILE_URL}?fields=id,name,picture"
    data = await _request_json("GET", url, headers=headers, client=client)
    picture_url = None
    pic = data.get("picture")
    if isinstance(pic, dict):
        pic_data = pic.get("data")
        if isinstance(pic_data, dict):
            picture_url = pic_data.get("url")
        elif isinstance(pic.get("url"), str):
            picture_url = pic.get("url")
    elif isinstance(pic, str):
        picture_url = pic
    return {
        "zalo_id": str(data.get("id") or ""),
        "display_name": str(data.get("name") or "Người dùng Zalo"),
        "avatar_url": picture_url,
        "raw": data,
    }


async def refresh_access_token(
    *,
    refresh_token: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    cfg = get_zalo_config()
    if not cfg["app_id"] or not cfg["app_secret"]:
        raise ZaloConfigError("Thiếu ZALO_APP_ID hoặc ZALO_APP_SECRET.")
    token = (refresh_token or cfg["refresh_token"]).strip()
    if not token:
        raise ZaloConfigError("Chưa có refresh_token để làm mới access_token.")
    form = {
        "app_id": cfg["app_id"],
        "grant_type": "refresh_token",
        "refresh_token": token,
    }
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "secret_key": cfg["app_secret"],
    }
    data = await _post_form(ZALO_OA_TOKEN_URL, form=form, headers=headers, client=client)
    if "access_token" not in data:
        raise ZaloAPIError(
            f"Không làm mới được access_token: {data.get('error_name') or data.get('error_description') or data}",
            status_code=502,
            detail=data,
        )
    saved = save_tokens({
        "access_token": data.get("access_token"),
        "refresh_token": data.get("refresh_token"),
        "expires_in": data.get("expires_in"),
    })
    return {
        "ok": True,
        "oa_id": saved.get("oa_id"),
        "expires_in": data.get("expires_in"),
        "has_access_token": True,
        "has_refresh_token": bool(data.get("refresh_token")),
        "updated_at": saved.get("updated_at"),
    }


async def get_oa_info(
    *,
    access_token: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    cfg = get_zalo_config()
    token = (access_token or cfg["access_token"]).strip()
    if not token:
        raise ZaloConfigError("Chưa có OA access_token. Hãy xác thực OAuth hoặc đặt ZALO_OA_ACCESS_TOKEN.")
    headers = {"access_token": token}
    return await _request_json("GET", ZALO_OA_INFO_URL, headers=headers, client=client)


async def send_cs_text_message(
    *,
    user_id: str,
    text: str,
    access_token: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    cfg = get_zalo_config()
    token = (access_token or cfg["access_token"]).strip()
    if not token:
        raise ZaloConfigError("Chưa có OA access_token. Hãy xác thực OAuth hoặc đặt ZALO_OA_ACCESS_TOKEN.")
    headers = {
        "access_token": token,
        "Content-Type": "application/json",
    }
    body = {
        "recipient": {"user_id": user_id},
        "message": {"text": text},
    }
    return await _request_json("POST", ZALO_OA_MESSAGE_CS_URL, headers=headers, json_body=body, client=client)


def verify_webhook_signature(
    raw_body: bytes,
    signature_header: str | None,
    payload: dict[str, Any] | None = None,
) -> bool:
    """Verify Zalo Webhook MAC signature (X-ZEvent-Signature / X-Zalo-Signature).

    Supports:
    - Zalo OA v3 MAC: ``mac=<sha256(app_id + raw_body + timestamp + oa_secret)>``
    - Raw hex ``sha256(app_id + raw_body + timestamp + oa_secret)``
    - Standard HMAC-SHA256(oa_secret, raw_body)
    """
    cfg = get_zalo_config()
    secret = cfg["oa_secret"]
    if not secret or not signature_header:
        return False
    received = signature_header.strip()
    if received.lower().startswith("mac="):
        received = received[4:].strip()
    if not received:
        return False

    body_text = raw_body.decode("utf-8", errors="replace")
    app_id = str((payload or {}).get("app_id") or "")
    if not cfg["app_id"] or app_id != cfg["app_id"]:
        return False
    timestamp = str((payload or {}).get("timestamp") or "")

    candidates: list[str] = []
    if app_id and timestamp:
        # Official Zalo OA webhook MAC: sha256(app_id + data + timestamp + OA_secret_key)
        raw_content = f"{app_id}{body_text}{timestamp}{secret}".encode("utf-8")
        candidates.append(hashlib.sha256(raw_content).hexdigest())
    candidates.append(hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest())

    return any(hmac.compare_digest(expected.encode(), received.lower().encode()) for expected in candidates)


def parse_zalo_timestamp(ts: Any) -> datetime:
    vietnam = timezone(timedelta(hours=7))
    try:
        numeric = int(ts)
        if numeric > 10_000_000_000:
            numeric = numeric / 1000.0
        return datetime.fromtimestamp(numeric, tz=vietnam)
    except (TypeError, ValueError, OSError):
        return datetime.now(vietnam)


async def _post_form(
    url: str,
    *,
    form: dict[str, str],
    headers: dict[str, str],
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    own_client = client is None
    active = client or httpx.AsyncClient(timeout=15.0)
    try:
        resp = await active.post(url, data=form, headers=headers)
    except httpx.HTTPError as exc:
        raise ZaloAPIError(f"Không kết nối được Zalo OAuth: {exc}", status_code=502) from None
    finally:
        if own_client:
            await active.aclose()
    return _parse_zalo_response(resp)


async def _request_json(
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    json_body: dict[str, Any] | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    own_client = client is None
    active = client or httpx.AsyncClient(timeout=15.0)
    try:
        resp = await active.request(method, url, headers=headers, json=json_body)
    except httpx.HTTPError as exc:
        raise ZaloAPIError(f"Không kết nối được Zalo OpenAPI: {exc}", status_code=502) from None
    finally:
        if own_client:
            await active.aclose()
    return _parse_zalo_response(resp)


def _parse_zalo_response(resp: httpx.Response) -> dict[str, Any]:
    try:
        data = resp.json()
    except ValueError:
        raise ZaloAPIError(
            f"Zalo trả phản hồi không phải JSON (HTTP {resp.status_code}).",
            status_code=502,
            detail=resp.text[:300],
        ) from None
    if resp.status_code >= 400:
        raise ZaloAPIError(
            f"Zalo API lỗi HTTP {resp.status_code}: {data}",
            status_code=resp.status_code if 400 <= resp.status_code < 500 else 502,
            detail=data,
        )
    if isinstance(data, dict) and data.get("error") not in (None, 0):
        raise ZaloAPIError(
            f"Zalo API error {data.get('error')}: {data.get('message') or data.get('error_description') or data}",
            status_code=502,
            detail=data,
        )
    return data
