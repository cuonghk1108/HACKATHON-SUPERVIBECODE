"""Enterprise SQLite store for Users, Auth Providers, Sessions, Password Resets, and Security Audit Logs.

Preserves all existing CashFlow Guard AI tables (ledger, inventory, AI03, workspace_ops, zalo_users).
"""
from __future__ import annotations

from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from typing import Any
from uuid import uuid4

from ..database import connect

SESSION_SHORT_HOURS = 24
SESSION_REMEMBER_DAYS = 14
OAUTH_STATE_MINUTES = 10
RESET_TOKEN_MINUTES = 30
COOKIE_NAME = "cfg_session"

VALID_ROLES = ("user", "accountant", "admin", "super_admin")
VALID_STATUSES = ("active", "pending_approval", "locked", "disabled")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")

# Sliding window in-memory rate limiter: {bucket_key: [timestamps]}
_RATE_BUCKETS: dict[str, list[float]] = defaultdict(list)


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def now_utc_iso() -> str:
    return now_utc().isoformat()


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    """Hash password with scrypt + 16-byte random salt (never plaintext)."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or not password:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def validate_password_strength(password: str) -> str | None:
    if len(password) < 8:
        return "Mật khẩu phải có ít nhất 8 ký tự."
    if len(password) > 128:
        return "Mật khẩu không được vượt quá 128 ký tự."
    has_letter = any(c.isalpha() for c in password)
    has_digit = any(c.isdigit() for c in password)
    if not (has_letter and has_digit):
        return "Mật khẩu phải bao gồm cả chữ cái và chữ số."
    return None


def normalize_email(email: str) -> str:
    return email.strip().lower()


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_RE.match(normalize_email(email)))


def parse_device_label(user_agent: str | None) -> str:
    ua = (user_agent or "").strip()
    if not ua:
        return "Trình duyệt không xác định"
    ua_l = ua.lower()
    if "edg/" in ua_l:
        browser = "Microsoft Edge"
    elif "chrome/" in ua_l and "safari/" in ua_l:
        browser = "Google Chrome"
    elif "firefox/" in ua_l:
        browser = "Mozilla Firefox"
    elif "safari/" in ua_l and "chrome/" not in ua_l:
        browser = "Safari"
    elif "python" in ua_l or "httpx" in ua_l or "testclient" in ua_l:
        browser = "API Client"
    else:
        browser = "Trình duyệt web"

    if "windows" in ua_l:
        os_name = "Windows"
    elif "mac os" in ua_l or "macintosh" in ua_l:
        os_name = "macOS"
    elif "iphone" in ua_l or "ipad" in ua_l:
        os_name = "iOS"
    elif "android" in ua_l:
        os_name = "Android"
    elif "linux" in ua_l:
        os_name = "Linux"
    else:
        os_name = "Thiết bị"

    return f"{browser} · {os_name}"


def check_rate_limit(bucket: str, *, limit: int, window_seconds: int) -> bool:
    """Return True if request is allowed, False if rate limit exceeded."""
    now = time.monotonic()
    cutoff = now - window_seconds
    entries = [t for t in _RATE_BUCKETS[bucket] if t > cutoff]
    if len(entries) >= limit:
        _RATE_BUCKETS[bucket] = entries
        return False
    entries.append(now)
    _RATE_BUCKETS[bucket] = entries
    return True


def reset_rate_limits() -> None:
    _RATE_BUCKETS.clear()


def ensure_enterprise_auth_tables(conn: sqlite3.Connection) -> None:
    """Safely create additive enterprise auth & security tables without altering existing schema."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT UNIQUE,
            email_verified INTEGER NOT NULL DEFAULT 0,
            password_hash TEXT,
            full_name TEXT NOT NULL,
            avatar_url TEXT,
            role TEXT NOT NULL DEFAULT 'user'
                CHECK (role IN ('user', 'accountant', 'admin', 'super_admin')),
            status TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'pending_approval', 'locked', 'disabled')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            last_login_at TEXT
        );

        CREATE TABLE IF NOT EXISTS auth_providers (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider TEXT NOT NULL CHECK (provider IN ('google', 'zalo')),
            provider_user_id TEXT NOT NULL,
            provider_email TEXT,
            provider_email_verified INTEGER NOT NULL DEFAULT 0,
            provider_name TEXT,
            provider_avatar_url TEXT,
            linked_at TEXT NOT NULL,
            last_used_at TEXT,
            UNIQUE(provider, provider_user_id),
            UNIQUE(user_id, provider)
        );

        CREATE TABLE IF NOT EXISTS auth_sessions (
            session_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_sha256 TEXT UNIQUE NOT NULL,
            csrf_token TEXT NOT NULL,
            auth_method TEXT NOT NULL,
            user_agent TEXT,
            device_label TEXT NOT NULL,
            ip_address TEXT,
            remember_me INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            last_active_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS oauth_states (
            state TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            purpose TEXT NOT NULL CHECK (purpose IN ('login', 'register', 'link')),
            code_verifier TEXT NOT NULL,
            nonce TEXT NOT NULL,
            user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
            frontend_origin TEXT NOT NULL,
            redirect_uri TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS password_reset_tokens (
            token_sha256 TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL,
            used_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS security_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            event_type TEXT NOT NULL,
            severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'danger')),
            description TEXT NOT NULL,
            ip_address TEXT,
            user_agent TEXT,
            metadata_json TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_bank_accounts (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            bank_code TEXT NOT NULL,
            bank_bin TEXT NOT NULL,
            bank_short_name TEXT NOT NULL,
            bank_name TEXT NOT NULL,
            bank_logo TEXT,
            account_number TEXT NOT NULL,
            account_name TEXT NOT NULL,
            template TEXT NOT NULL DEFAULT 'compact2'
                CHECK (template IN ('compact2', 'compact', 'qr_only', 'print')),
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_auth_providers_user ON auth_providers(user_id);
        CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, created_at DESC);
        """
    )


@contextmanager
def enterprise_db():
    conn = connect()
    try:
        ensure_enterprise_auth_tables(conn)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def record_security_event(
    conn: sqlite3.Connection,
    *,
    user_id: str | None,
    event_type: str,
    description: str,
    severity: str = "info",
    ip_address: str | None = None,
    user_agent: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Write audit log entry. Never include passwords, tokens, or secrets in metadata."""
    safe_meta = None
    if metadata:
        sanitized = {
            k: v
            for k, v in metadata.items()
            if not any(secret_key in k.lower() for secret_key in ("password", "secret", "token", "verifier"))
        }
        safe_meta = json.dumps(sanitized, ensure_ascii=False)
    conn.execute(
        """
        INSERT INTO security_events
            (user_id, event_type, severity, description, ip_address, user_agent, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user_id,
            event_type,
            severity if severity in ("info", "warning", "danger") else "info",
            description,
            ip_address,
            (user_agent or "")[:300] or None,
            safe_meta,
            now_utc_iso(),
        ),
    )


def create_session(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    auth_method: str,
    user_agent: str | None = None,
    ip_address: str | None = None,
    remember_me: bool = False,
) -> dict[str, Any]:
    """Create a fresh cryptographically random session (prevents session fixation)."""
    now = now_utc()
    now_iso = now.isoformat()
    ttl = timedelta(days=SESSION_REMEMBER_DAYS) if remember_me else timedelta(hours=SESSION_SHORT_HOURS)
    expires_iso = (now + ttl).isoformat()

    raw_token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    session_id = f"SES-{uuid4().hex[:16].upper()}"
    device_label = parse_device_label(user_agent)

    conn.execute(
        """
        INSERT INTO auth_sessions
            (session_id, user_id, token_sha256, csrf_token, auth_method, user_agent, device_label, ip_address, remember_me, created_at, last_active_at, expires_at, revoked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        (
            session_id,
            user_id,
            sha256_hex(raw_token),
            csrf_token,
            auth_method,
            (user_agent or "")[:300] or None,
            device_label,
            ip_address,
            1 if remember_me else 0,
            now_iso,
            now_iso,
            expires_iso,
        ),
    )
    conn.execute("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?", (now_iso, now_iso, user_id))
    return {
        "session_id": session_id,
        "token": raw_token,
        "csrf_token": csrf_token,
        "max_age": int(ttl.total_seconds()),
        "expires_at": expires_iso,
    }


def load_active_session(conn: sqlite3.Connection, raw_token: str | None) -> dict[str, Any] | None:
    if not raw_token:
        return None
    now_iso = now_utc_iso()
    row = conn.execute(
        """
        SELECT
            s.session_id, s.user_id, s.csrf_token, s.auth_method, s.device_label,
            s.ip_address, s.remember_me, s.created_at AS session_created_at,
            s.last_active_at, s.expires_at,
            u.id, u.email, u.email_verified, u.password_hash, u.full_name,
            u.avatar_url, u.role, u.status, u.created_at, u.last_login_at
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_sha256 = ? AND s.revoked_at IS NULL AND s.expires_at > ?
        """,
        (sha256_hex(raw_token), now_iso),
    ).fetchone()
    if row is None:
        return None
    if row["status"] != "active":
        return None
    conn.execute(
        "UPDATE auth_sessions SET last_active_at = ? WHERE session_id = ?",
        (now_iso, row["session_id"]),
    )
    return dict(row)


def get_user_providers(conn: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, provider, provider_user_id, provider_email, provider_email_verified,
               provider_name, provider_avatar_url, linked_at, last_used_at
        FROM auth_providers
        WHERE user_id = ?
        ORDER BY linked_at ASC
        """,
        (user_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def count_valid_auth_methods(conn: sqlite3.Connection, user_id: str) -> int:
    user = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user_id,)).fetchone()
    if user is None:
        return 0
    has_pw = 1 if user["password_hash"] else 0
    provider_count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM auth_providers WHERE user_id = ?",
        (user_id,),
    ).fetchone()["cnt"]
    return has_pw + int(provider_count)


def get_user_bank_account(conn: sqlite3.Connection, user_id: str) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT user_id, bank_code, bank_bin, bank_short_name, bank_name, bank_logo,
               account_number, account_name, template, updated_at
        FROM user_bank_accounts
        WHERE user_id = ?
        """,
        (user_id,),
    ).fetchone()
    return dict(row) if row is not None else None


def upsert_user_bank_account(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    bank_code: str,
    bank_bin: str,
    bank_short_name: str,
    bank_name: str,
    bank_logo: str | None,
    account_number: str,
    account_name: str,
    template: str = "compact2",
) -> dict[str, Any]:
    now_iso = now_utc_iso()
    conn.execute(
        """
        INSERT OR REPLACE INTO user_bank_accounts
            (user_id, bank_code, bank_bin, bank_short_name, bank_name, bank_logo,
             account_number, account_name, template, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user_id,
            bank_code,
            bank_bin,
            bank_short_name,
            bank_name,
            bank_logo,
            account_number,
            account_name,
            template,
            now_iso,
        ),
    )
    return get_user_bank_account(conn, user_id) or {}


def delete_user_bank_account(conn: sqlite3.Connection, user_id: str) -> bool:
    cur = conn.execute("DELETE FROM user_bank_accounts WHERE user_id = ?", (user_id,))
    return cur.rowcount > 0


def format_public_user(conn: sqlite3.Connection, user_row: dict[str, Any], *, zalo_oa_connected: bool = False) -> dict[str, Any]:
    providers = get_user_providers(conn, user_row["id"])
    google_conn = next((p for p in providers if p["provider"] == "google"), None)
    zalo_conn = next((p for p in providers if p["provider"] == "zalo"), None)
    has_password = bool(user_row.get("password_hash"))
    bank_account = get_user_bank_account(conn, user_row["id"])

    return {
        "id": user_row["id"],
        "email": user_row.get("email"),
        "email_verified": bool(user_row.get("email_verified")),
        "full_name": user_row["full_name"],
        "display_name": user_row["full_name"],  # backward-compatible alias
        "avatar_url": user_row.get("avatar_url"),
        "role": user_row["role"],
        "status": user_row["status"],
        "has_password": has_password,
        "auth_method": user_row.get("auth_method"),
        "created_at": user_row.get("created_at"),
        "last_login_at": user_row.get("last_login_at"),
        "bank_account": bank_account,
        "connections": {
            "google": {
                "connected": google_conn is not None,
                "email": google_conn["provider_email"] if google_conn else None,
                "name": google_conn["provider_name"] if google_conn else None,
                "linked_at": google_conn["linked_at"] if google_conn else None,
            },
            "zalo": {
                "connected": zalo_conn is not None,
                "zalo_id": zalo_conn["provider_user_id"] if zalo_conn else None,
                "name": zalo_conn["provider_name"] if zalo_conn else None,
                "linked_at": zalo_conn["linked_at"] if zalo_conn else None,
            },
            "email_password": {
                "configured": has_password,
                "email": user_row.get("email"),
                "verified": bool(user_row.get("email_verified")),
            },
        },
        # Backward-compatible fields for existing Zalo OA workspace components
        "zalo_id": zalo_conn["provider_user_id"] if zalo_conn else user_row["id"],
        "auth_scope": "oa" if zalo_oa_connected else "user",
        "oa_id": None,
        "zalo_oa_connected": zalo_oa_connected,
    }


def upsert_zalo_enterprise_user(
    conn: sqlite3.Connection,
    *,
    zalo_id: str,
    display_name: str,
    avatar_url: str | None,
) -> str:
    """Bridge legacy Zalo login into the unified enterprise users & auth_providers tables."""
    now_iso = now_utc_iso()
    existing = conn.execute(
        "SELECT user_id FROM auth_providers WHERE provider = 'zalo' AND provider_user_id = ?",
        (zalo_id,),
    ).fetchone()
    if existing:
        user_id = existing["user_id"]
        conn.execute(
            "UPDATE users SET full_name = ?, avatar_url = COALESCE(?, avatar_url), updated_at = ? WHERE id = ?",
            (display_name, avatar_url, now_iso, user_id),
        )
        conn.execute(
            "UPDATE auth_providers SET provider_name = ?, provider_avatar_url = ?, last_used_at = ? WHERE provider = 'zalo' AND provider_user_id = ?",
            (display_name, avatar_url, now_iso, zalo_id),
        )
        return user_id

    user_id = f"USR-{uuid4().hex[:16].upper()}"
    conn.execute(
        """
        INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at, last_login_at)
        VALUES (?, NULL, 0, NULL, ?, ?, 'user', 'active', ?, ?, ?)
        """,
        (user_id, display_name, avatar_url, now_iso, now_iso, now_iso),
    )
    conn.execute(
        """
        INSERT INTO auth_providers
            (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar_url, linked_at, last_used_at)
        VALUES (?, ?, 'zalo', ?, NULL, 0, ?, ?, ?, ?)
        """,
        (f"PRV-{uuid4().hex[:14].upper()}", user_id, zalo_id, display_name, avatar_url, now_iso, now_iso),
    )
    return user_id


def revoke_session_by_token(conn: sqlite3.Connection, raw_token: str | None) -> str | None:
    if not raw_token:
        return None
    row = conn.execute(
        "SELECT session_id, user_id FROM auth_sessions WHERE token_sha256 = ? AND revoked_at IS NULL",
        (sha256_hex(raw_token),),
    ).fetchone()
    if row is None:
        return None
    conn.execute(
        "UPDATE auth_sessions SET revoked_at = ? WHERE session_id = ?",
        (now_utc_iso(), row["session_id"]),
    )
    return row["user_id"]


def revoke_all_user_sessions(conn: sqlite3.Connection, user_id: str, *, except_session_id: str | None = None) -> int:
    now_iso = now_utc_iso()
    if except_session_id:
        cur = conn.execute(
            "UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND session_id != ?",
            (now_iso, user_id, except_session_id),
        )
    else:
        cur = conn.execute(
            "UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (now_iso, user_id),
        )
    return cur.rowcount


def save_oauth_state(
    conn: sqlite3.Connection,
    *,
    state: str,
    provider: str,
    purpose: str,
    code_verifier: str,
    nonce: str,
    frontend_origin: str,
    redirect_uri: str,
    user_id: str | None = None,
) -> None:
    now = now_utc()
    expires = now + timedelta(minutes=OAUTH_STATE_MINUTES)
    conn.execute(
        """
        INSERT OR REPLACE INTO oauth_states
            (state, provider, purpose, code_verifier, nonce, user_id, frontend_origin, redirect_uri, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (state, provider, purpose, code_verifier, nonce, user_id, frontend_origin, redirect_uri, now.isoformat(), expires.isoformat()),
    )


def pop_oauth_state(conn: sqlite3.Connection, state: str | None, *, provider: str) -> dict[str, Any] | None:
    if not state:
        return None
    row = conn.execute(
        "SELECT * FROM oauth_states WHERE state = ? AND provider = ?",
        (state, provider),
    ).fetchone()
    if row is None:
        return None
    conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
    if row["expires_at"] <= now_utc_iso():
        return None
    return dict(row)


def is_secure_cookie() -> bool:
    explicit = os.getenv("COOKIE_SECURE", "").strip().lower()
    if explicit in ("true", "1", "yes"):
        return True
    if explicit in ("false", "0", "no"):
        return False
    return os.getenv("APP_ENV", "development").strip().lower() == "production"
