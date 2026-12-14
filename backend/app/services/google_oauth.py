"""Production Google OAuth 2.0 + OpenID Connect verification service.

Follows official Google Identity documentation:
- https://developers.google.com/identity/protocols/oauth2
- https://developers.google.com/identity/openid-connect/openid-connect
- https://developers.google.com/identity/gsi/web

Implements:
- Authorization Code Flow with PKCE (S256), CSRF state, and OIDC nonce
- Minimal scopes only: openid email profile
- Cryptographic RS256 ID Token signature verification against Google JWKS
  (RFC 8017 RSASSA-PKCS1-v1_5 + SHA-256 DigestInfo with constant-time compare,
   plus automatic JWKS Cache-Control caching & key-rotation refresh)
- Strict claim verification: alg, signature, iss, aud, exp, iat, sub, email,
  email_verified, and nonce
"""
from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from typing import Any
from urllib.parse import urlencode

import httpx

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URI = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_VALID_ISSUERS = frozenset({"https://accounts.google.com", "accounts.google.com"})
GOOGLE_SCOPES = "openid email profile"

# RFC 8017 Section 9.2 DigestInfo DER prefix for SHA-256
_SHA256_DIGESTINFO_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")

# In-memory JWKS cache honoring Google's Cache-Control max-age
_JWKS_CACHE: dict[str, Any] = {
    "keys": [],
    "expires_at": 0.0,
}


class GoogleAuthError(Exception):
    """Structured Google OAuth / OIDC error safe to display to callers."""

    def __init__(self, message: str, status_code: int = 400, code: str = "google_auth_error"):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class GoogleConfigError(GoogleAuthError):
    def __init__(self, message: str):
        super().__init__(message, status_code=503, code="google_not_configured")


@dataclass(frozen=True)
class VerifiedGoogleIdentity:
    sub: str
    email: str
    email_verified: bool
    name: str
    picture: str | None
    given_name: str | None
    family_name: str | None
    issuer: str
    audience: str
    issued_at: int
    expires_at: int


def get_google_config() -> dict[str, Any]:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    backend_url = os.getenv("BACKEND_URL", "http://127.0.0.1:8000").strip().rstrip("/")
    frontend_url = os.getenv("FRONTEND_URL", os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")).strip().rstrip("/")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI", f"{backend_url}/api/auth/google/callback").strip()
    return {
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "frontend_url": frontend_url,
        "backend_url": backend_url,
        "configured": bool(client_id),
        "auth_code_configured": bool(client_id and client_secret),
    }


def get_public_google_status() -> dict[str, Any]:
    """Never expose client_secret or sensitive credentials."""
    cfg = get_google_config()
    missing: list[str] = []
    if not cfg["client_id"]:
        missing.append("GOOGLE_CLIENT_ID")
    if not cfg["client_secret"]:
        missing.append("GOOGLE_CLIENT_SECRET")
    return {
        "configured": cfg["auth_code_configured"],
        "gsi_configured": cfg["configured"],
        "client_id": cfg["client_id"] or None,
        "redirect_uri": cfg["redirect_uri"],
        "scopes": GOOGLE_SCOPES.split(" "),
        "missing_env": missing,
    }


def get_allowed_redirect_uris() -> set[str]:
    cfg = get_google_config()
    allowed = {
        cfg["redirect_uri"],
        f"{cfg['backend_url']}/api/auth/google/callback",
        f"{cfg['frontend_url']}/api/auth/google/callback",
        "https://cashflowguardai.click/api/auth/google/callback",
        "https://www.cashflowguardai.click/api/auth/google/callback",
        "http://127.0.0.1:8000/api/auth/google/callback",
        "http://localhost:8000/api/auth/google/callback",
        "http://localhost:3000/api/auth/google/callback",
        "http://127.0.0.1:3000/api/auth/google/callback",
    }
    extra = os.getenv("GOOGLE_ALLOWED_REDIRECT_URIS", "").strip()
    if extra:
        for item in extra.split(","):
            cleaned = item.strip()
            if cleaned:
                allowed.add(cleaned)
    return {u for u in allowed if u}


def generate_pkce_pair() -> tuple[str, str]:
    """Generate RFC 7636 PKCE verifier and S256 code_challenge."""
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_google_authorize_url(
    *,
    state: str,
    code_challenge: str,
    nonce: str,
    redirect_uri: str | None = None,
    prompt: str = "select_account",
) -> str:
    cfg = get_google_config()
    if not cfg["auth_code_configured"]:
        raise GoogleConfigError(
            "Google OAuth 2.0 chưa được cấu hình đầy đủ trên máy chủ (thiếu GOOGLE_CLIENT_ID hoặc GOOGLE_CLIENT_SECRET)."
        )
    target_redirect = (redirect_uri or cfg["redirect_uri"]).strip()
    if target_redirect not in get_allowed_redirect_uris():
        raise GoogleAuthError("Redirect URI không nằm trong danh sách được phép.", status_code=400, code="invalid_redirect_uri")

    params = {
        "client_id": cfg["client_id"],
        "redirect_uri": target_redirect,
        "response_type": "code",
        "scope": GOOGLE_SCOPES,
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "access_type": "online",
        "include_granted_scopes": "false",
        "prompt": prompt,
    }
    return f"{GOOGLE_AUTH_ENDPOINT}?{urlencode(params)}"


def _b64url_decode(segment: str) -> bytes:
    if not isinstance(segment, str) or not segment:
        raise GoogleAuthError("Định dạng token Google không hợp lệ.", status_code=401, code="malformed_token")
    padding = "=" * (-len(segment) % 4)
    try:
        return base64.urlsafe_b64decode(segment + padding)
    except Exception:
        raise GoogleAuthError("Không thể giải mã phần tử Base64URL của Google ID Token.", status_code=401, code="malformed_token") from None


def _parse_cache_max_age(cache_control: str | None) -> int:
    if not cache_control:
        return 3600
    m = re.search(r"max-age=(\d+)", cache_control)
    if not m:
        return 3600
    return max(60, min(int(m.group(1)), 86400))


async def fetch_google_jwks(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    now = time.time()
    if not force_refresh and _JWKS_CACHE["keys"] and now < _JWKS_CACHE["expires_at"]:
        return _JWKS_CACHE["keys"]

    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(GOOGLE_JWKS_URI)
            if resp.status_code == 200:
                payload = resp.json()
                keys = payload.get("keys")
                if not isinstance(keys, list) or not keys:
                    raise GoogleAuthError("Google JWKS không chứa khóa công khai hợp lệ.", status_code=502, code="jwks_empty")
                max_age = _parse_cache_max_age(resp.headers.get("cache-control"))
                _JWKS_CACHE["keys"] = keys
                _JWKS_CACHE["expires_at"] = now + max_age
                return keys
            if resp.status_code >= 500 and attempt == 0:
                continue
            raise GoogleAuthError(f"Không tải được khóa xác minh Google JWKS (HTTP {resp.status_code}).", status_code=502, code="jwks_fetch_failed")
        except httpx.HTTPError as exc:
            last_exc = exc
            if attempt == 0:
                continue
    raise GoogleAuthError(
        "Không thể kết nối máy chủ khóa công khai Google để xác minh chữ ký token.",
        status_code=503,
        code="jwks_network_error",
    ) from last_exc


def verify_rs256_jwk_signature(*, signing_input: bytes, signature: bytes, jwk: dict[str, Any]) -> bool:
    """Verify RSASSA-PKCS1-v1_5 SHA-256 signature (RFC 8017) against an RSA JWK.

    Performs full mathematical RSA verification using public modulus `n` and
    exponent `e`, and strictly verifies PKCS#1 v1.5 EMSA padding and SHA-256
    DigestInfo with constant-time comparison.
    """
    if jwk.get("kty") != "RSA":
        return False
    n_b64 = jwk.get("n")
    e_b64 = jwk.get("e")
    if not n_b64 or not e_b64:
        return False

    try:
        n_bytes = _b64url_decode(str(n_b64))
        e_bytes = _b64url_decode(str(e_b64))
    except GoogleAuthError:
        return False

    k = len(n_bytes)
    if k < 128 or len(signature) != k:
        return False

    n = int.from_bytes(n_bytes, "big")
    e = int.from_bytes(e_bytes, "big")
    s = int.from_bytes(signature, "big")
    if e < 3 or e % 2 == 0 or s >= n:
        return False

    m = pow(s, e, n)
    em = m.to_bytes(k, "big")

    digest = hashlib.sha256(signing_input).digest()
    t = _SHA256_DIGESTINFO_PREFIX + digest
    ps_len = k - len(t) - 3
    if ps_len < 8:
        return False
    expected_em = b"\x00\x01" + (b"\xff" * ps_len) + b"\x00" + t
    return hmac.compare_digest(em, expected_em)


async def verify_google_id_token(
    id_token: str,
    *,
    expected_audience: str | None = None,
    expected_nonce: str | None = None,
    jwks_override: list[dict[str, Any]] | None = None,
    now_ts: int | None = None,
    leeway_seconds: int = 60,
) -> VerifiedGoogleIdentity:
    """Cryptographically verify a Google OIDC ID Token and validate every required claim."""
    cfg = get_google_config()
    audience = (expected_audience or cfg["client_id"]).strip()
    if not audience:
        raise GoogleConfigError("Chưa cấu hình GOOGLE_CLIENT_ID để xác minh Google ID Token.")

    token = (id_token or "").strip()
    parts = token.split(".")
    if len(parts) != 3:
        raise GoogleAuthError("Google ID Token không đúng định dạng JWT 3 phần.", status_code=401, code="invalid_token_format")

    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise GoogleAuthError("Không đọc được header/payload của Google ID Token.", status_code=401, code="invalid_token_json") from None

    if not isinstance(header, dict) or not isinstance(claims, dict):
        raise GoogleAuthError("Cấu trúc Google ID Token không hợp lệ.", status_code=401, code="invalid_token_structure")

    # 1. Strictly enforce RS256 (never allow 'none' or symmetric algorithms)
    if header.get("alg") != "RS256":
        raise GoogleAuthError("Thuật toán ký token không được chấp nhận (yêu cầu RS256).", status_code=401, code="invalid_alg")

    kid = header.get("kid")
    if not isinstance(kid, str) or not kid.strip():
        raise GoogleAuthError("Google ID Token thiếu khóa định danh (kid).", status_code=401, code="missing_kid")

    # 2. Locate matching JWK (with rotation refresh if not found in cache)
    if jwks_override is not None:
        keys = jwks_override
        matching_key = next((k for k in keys if k.get("kid") == kid), None)
    else:
        keys = await fetch_google_jwks(force_refresh=False)
        matching_key = next((k for k in keys if k.get("kid") == kid), None)
        if matching_key is None:
            keys = await fetch_google_jwks(force_refresh=True)
            matching_key = next((k for k in keys if k.get("kid") == kid), None)

    if matching_key is None:
        raise GoogleAuthError("Không tìm thấy khóa công khai Google khớp với ID Token.", status_code=401, code="unknown_kid")

    # 3. Cryptographic RS256 signature verification
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    signature = _b64url_decode(sig_b64)
    if not verify_rs256_jwk_signature(signing_input=signing_input, signature=signature, jwk=matching_key):
        raise GoogleAuthError("Chữ ký mật mã của Google ID Token không hợp lệ.", status_code=401, code="invalid_signature")

    # 4. Validate issuer (iss)
    iss = claims.get("iss")
    if iss not in GOOGLE_VALID_ISSUERS:
        raise GoogleAuthError("Issuer của Google ID Token không hợp lệ.", status_code=401, code="invalid_issuer")

    # 5. Validate audience (aud) & authorized party (azp)
    aud = claims.get("aud")
    if isinstance(aud, list):
        if audience not in aud:
            raise GoogleAuthError("Audience của Google ID Token không khớp ứng dụng.", status_code=401, code="invalid_audience")
        if claims.get("azp") and claims.get("azp") != audience:
            raise GoogleAuthError("Authorized party (azp) của Google ID Token không khớp ứng dụng.", status_code=401, code="invalid_azp")
        resolved_aud = audience
    elif isinstance(aud, str):
        if aud != audience:
            raise GoogleAuthError("Audience của Google ID Token không khớp ứng dụng.", status_code=401, code="invalid_audience")
        resolved_aud = aud
    else:
        raise GoogleAuthError("Google ID Token thiếu claim audience.", status_code=401, code="missing_audience")

    # 6. Validate timestamps (exp, iat)
    current = int(now_ts if now_ts is not None else time.time())
    exp = claims.get("exp")
    iat = claims.get("iat")
    if not isinstance(exp, (int, float)) or not isinstance(iat, (int, float)):
        raise GoogleAuthError("Google ID Token thiếu thời gian phát hành hoặc hết hạn.", status_code=401, code="missing_timestamps")
    if int(exp) <= current - leeway_seconds:
        raise GoogleAuthError("Google ID Token đã hết hạn. Vui lòng thử đăng nhập lại.", status_code=401, code="token_expired")
    if int(iat) > current + leeway_seconds:
        raise GoogleAuthError("Thời gian phát hành Google ID Token không hợp lệ.", status_code=401, code="invalid_iat")

    # 7. Validate nonce when expected
    if expected_nonce is not None:
        token_nonce = claims.get("nonce")
        if not isinstance(token_nonce, str) or not hmac.compare_digest(token_nonce, expected_nonce):
            raise GoogleAuthError("OIDC nonce không khớp phiên xác thực.", status_code=401, code="invalid_nonce")

    # 8. Validate subject (sub), email, and email_verified
    sub = str(claims.get("sub") or "").strip()
    email = str(claims.get("email") or "").strip().lower()
    email_verified = claims.get("email_verified") is True

    if not sub:
        raise GoogleAuthError("Google ID Token thiếu định danh người dùng (sub).", status_code=401, code="missing_sub")
    if not email:
        raise GoogleAuthError("Google không cung cấp địa chỉ email cho tài khoản này.", status_code=400, code="missing_email")
    if not email_verified:
        raise GoogleAuthError(
            "Email Google chưa được xác minh. CashFlow Guard AI yêu cầu tài khoản Google đã xác minh email để đảm bảo an toàn tài chính.",
            status_code=403,
            code="email_not_verified",
        )

    full_name = str(claims.get("name") or email.split("@")[0]).strip()
    picture = str(claims.get("picture")).strip() if claims.get("picture") else None
    given_name = str(claims.get("given_name")).strip() if claims.get("given_name") else None
    family_name = str(claims.get("family_name")).strip() if claims.get("family_name") else None

    return VerifiedGoogleIdentity(
        sub=sub,
        email=email,
        email_verified=True,
        name=full_name,
        picture=picture,
        given_name=given_name,
        family_name=family_name,
        issuer=str(iss),
        audience=resolved_aud,
        issued_at=int(iat),
        expires_at=int(exp),
    )


async def exchange_google_authorization_code(
    *,
    code: str,
    code_verifier: str,
    redirect_uri: str,
) -> dict[str, Any]:
    """Exchange OAuth 2.0 authorization code at Google's token endpoint on the backend only."""
    cfg = get_google_config()
    if not cfg["auth_code_configured"]:
        raise GoogleConfigError(
            "Google OAuth 2.0 chưa được cấu hình đầy đủ (thiếu GOOGLE_CLIENT_ID hoặc GOOGLE_CLIENT_SECRET)."
        )
    if redirect_uri not in get_allowed_redirect_uris():
        raise GoogleAuthError("Redirect URI không hợp lệ.", status_code=400, code="invalid_redirect_uri")

    form = {
        "code": code,
        "client_id": cfg["client_id"],
        "client_secret": cfg["client_secret"],
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
        "code_verifier": code_verifier,
    }

    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    GOOGLE_TOKEN_ENDPOINT,
                    data=form,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                )
            if resp.status_code == 200:
                data = resp.json()
                if not data.get("id_token"):
                    raise GoogleAuthError("Google không trả về ID Token (OIDC).", status_code=502, code="missing_id_token")
                return data
            if resp.status_code >= 500 and attempt == 0:
                continue
            err_body = {}
            try:
                err_body = resp.json()
            except Exception:
                pass
            err_code = str(err_body.get("error") or "token_exchange_failed")
            raise GoogleAuthError(
                f"Đổi mã xác thực Google thất bại ({err_code}). Vui lòng thử đăng nhập lại.",
                status_code=401 if resp.status_code == 400 else 502,
                code=err_code,
            )
        except httpx.HTTPError as exc:
            last_exc = exc
            if attempt == 0:
                continue
    raise GoogleAuthError(
        "Không thể kết nối đến Google OAuth Token Endpoint. Vui lòng thử lại sau.",
        status_code=503,
        code="token_network_error",
    ) from last_exc
