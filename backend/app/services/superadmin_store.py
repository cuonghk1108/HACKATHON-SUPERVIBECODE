"""Super Admin Control Center SQLite store, immutable hash-chained Audit Logs, and real Telemetry.

Strictly additive on top of existing CashFlow Guard AI database — never mutates or drops User/Ledger tables.
"""
from __future__ import annotations

from collections import deque
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
import secrets
import sqlite3
import time
from typing import Any
from uuid import uuid4

from ..database import connect
from .auth_store import (
    ensure_enterprise_auth_tables,
    hash_password,
    normalize_email,
    now_utc,
    now_utc_iso,
    parse_device_label,
    sha256_hex,
)

SUPERADMIN_COOKIE_NAME = "cfg_sa_session"
ADMIN_SESSION_HOURS = 8
MFA_CHALLENGE_MINUTES = 5
IMPERSONATION_MAX_MINUTES = 30
INVITATION_DAYS = 7

# Real runtime telemetry collected by FastAPI middleware (zero fabricated metrics)
_SERVER_START_TS = time.time()
_REQUEST_LOG: deque[tuple[float, int, float, str]] = deque(maxlen=2000)


def record_http_metric(*, status_code: int, duration_ms: float, path: str) -> None:
    _REQUEST_LOG.append((time.time(), status_code, duration_ms, path))


def get_runtime_telemetry() -> dict[str, Any]:
    now = time.time()
    uptime_sec = int(max(0, now - _SERVER_START_TS))
    last_60s = [r for r in _REQUEST_LOG if r[0] >= now - 60]
    last_5m = [r for r in _REQUEST_LOG if r[0] >= now - 300]
    total_recent = len(last_5m)
    errors_recent = sum(1 for r in last_5m if r[1] >= 500)
    avg_latency_ms = round(sum(r[2] for r in last_5m) / total_recent, 2) if total_recent else 0.0
    p95_latency_ms = 0.0
    if total_recent:
        sorted_lat = sorted(r[2] for r in last_5m)
        p95_latency_ms = round(sorted_lat[min(total_recent - 1, int(total_recent * 0.95))], 2)

    # Real process memory (RSS) on Windows/POSIX without requiring external packages
    memory_mb: float | None = None
    try:
        import ctypes
        from ctypes import wintypes

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        if ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            memory_mb = round(counters.WorkingSetSize / (1024 * 1024), 1)
    except Exception:
        pass

    return {
        "uptime_seconds": uptime_sec,
        "requests_per_minute": len(last_60s),
        "requests_last_5m": total_recent,
        "server_errors_last_5m": errors_recent,
        "error_rate_pct": round((errors_recent / total_recent) * 100.0, 2) if total_recent else 0.0,
        "avg_latency_ms": avg_latency_ms,
        "p95_latency_ms": p95_latency_ms,
        "process_memory_mb": memory_mb,
    }


def ensure_superadmin_tables(conn: sqlite3.Connection) -> None:
    """Create additive Super Admin, Organization, Subscription, Impersonation & Immutable Audit Log tables."""
    ensure_enterprise_auth_tables(conn)
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS roles (
            code TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            description TEXT NOT NULL,
            level INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_sessions (
            session_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_sha256 TEXT UNIQUE NOT NULL,
            csrf_token TEXT NOT NULL,
            mfa_verified INTEGER NOT NULL DEFAULT 0,
            user_agent TEXT,
            device_label TEXT NOT NULL,
            ip_address TEXT,
            created_at TEXT NOT NULL,
            last_active_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS admin_mfa (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            totp_secret TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 0,
            backup_codes_json TEXT NOT NULL DEFAULT '[]',
            last_used_step INTEGER,
            verified_at TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
            challenge_sha256 TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            ip_address TEXT,
            user_agent TEXT,
            expires_at TEXT NOT NULL,
            used_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_invitations (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            target_role TEXT NOT NULL CHECK (target_role IN ('admin', 'super_admin')),
            token_sha256 TEXT UNIQUE NOT NULL,
            invited_by TEXT NOT NULL REFERENCES users(id),
            reason TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
            expires_at TEXT NOT NULL,
            accepted_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS organizations (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE NOT NULL,
            owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            plan_code TEXT NOT NULL DEFAULT 'starter',
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS organization_members (
            org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            org_role TEXT NOT NULL DEFAULT 'member' CHECK (org_role IN ('owner', 'admin', 'accountant', 'member')),
            joined_at TEXT NOT NULL,
            PRIMARY KEY (org_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS subscription_plans (
            code TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            price_vnd INTEGER NOT NULL CHECK (price_vnd >= 0),
            billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'quarterly', 'yearly')),
            features_json TEXT NOT NULL DEFAULT '[]',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS organization_subscriptions (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            plan_code TEXT NOT NULL REFERENCES subscription_plans(code),
            status TEXT NOT NULL CHECK (status IN ('active', 'trial', 'past_due', 'expired', 'cancelled')),
            started_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            auto_renew INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS subscription_price_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plan_code TEXT NOT NULL REFERENCES subscription_plans(code),
            old_price_vnd INTEGER NOT NULL,
            new_price_vnd INTEGER NOT NULL,
            changed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
            reason TEXT NOT NULL,
            changed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT UNIQUE NOT NULL,
            actor_id TEXT,
            actor_role TEXT NOT NULL,
            action TEXT NOT NULL,
            target_type TEXT NOT NULL,
            target_id TEXT,
            reason TEXT,
            ip_address TEXT,
            user_agent TEXT,
            metadata_json TEXT,
            prev_hash TEXT NOT NULL,
            entry_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        -- Enforce strict append-only immutability on audit_logs at the SQLite engine level
        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
        BEFORE UPDATE ON audit_logs
        BEGIN
            SELECT RAISE(ABORT, 'audit_logs is append-only and immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
        BEFORE DELETE ON audit_logs
        BEGIN
            SELECT RAISE(ABORT, 'audit_logs is append-only and cannot be deleted');
        END;

        CREATE TABLE IF NOT EXISTS impersonation_sessions (
            id TEXT PRIMARY KEY,
            superadmin_id TEXT NOT NULL REFERENCES users(id),
            target_user_id TEXT NOT NULL REFERENCES users(id),
            reason TEXT NOT NULL,
            mode TEXT NOT NULL DEFAULT 'read_only' CHECK (mode IN ('read_only')),
            started_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            ended_at TEXT,
            ip_address TEXT
        );

        CREATE TABLE IF NOT EXISTS blocked_ips (
            ip_address TEXT PRIMARY KEY,
            reason TEXT NOT NULL,
            blocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
            expires_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS platform_settings (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_soft_deletes (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            deleted_at TEXT NOT NULL,
            deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
            reason TEXT NOT NULL,
            restored_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions(user_id, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
        CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);
        CREATE INDEX IF NOT EXISTS idx_impersonation_admin ON impersonation_sessions(superadmin_id, ended_at);
        """
    )
    _seed_reference_roles_and_plans(conn)


def _seed_reference_roles_and_plans(conn: sqlite3.Connection) -> None:
    now_iso = now_utc_iso()
    conn.executemany(
        "INSERT OR IGNORE INTO roles (code, label, description, level) VALUES (?, ?, ?, ?)",
        [
            ("super_admin", "Super Admin", "Toàn quyền quản trị nền tảng CashFlow Guard AI", 100),
            ("admin", "Admin", "Quản trị phạm vi được cấp quyền", 70),
            ("accountant", "Accountant", "Kế toán & kiểm toán tài chính", 40),
            ("user", "User", "Người dùng doanh nghiệp thông thường", 10),
        ],
    )
    conn.executemany(
        """
        INSERT OR IGNORE INTO subscription_plans
            (code, name, price_vnd, billing_cycle, features_json, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        """,
        [
            (
                "starter",
                "Starter SME",
                0,
                "monthly",
                json.dumps(["Sổ công nợ SQLite", "Dự báo 7 ngày", "VietQR NAPAS 247"], ensure_ascii=False),
                now_iso,
                now_iso,
            ),
            (
                "growth",
                "Growth Pro",
                790_000,
                "monthly",
                json.dumps(["AI Trích xuất lời hẹn + Che PII", "OCR Hóa đơn PDF/Ảnh", "Mô phỏng What-if", "Xuất Excel đa trang"], ensure_ascii=False),
                now_iso,
                now_iso,
            ),
            (
                "enterprise",
                "Enterprise Control",
                2_490_000,
                "monthly",
                json.dumps(["Đa tổ chức & phân quyền RBAC", "Zalo OA v3.0 tích hợp", "Audit Log chống sửa đổi", "Hỗ trợ ưu tiên 24/7"], ensure_ascii=False),
                now_iso,
                now_iso,
            ),
        ],
    )


@contextmanager
def superadmin_db():
    conn = connect()
    try:
        ensure_superadmin_tables(conn)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def append_audit_log(
    conn: sqlite3.Connection,
    *,
    actor_id: str | None,
    actor_role: str,
    action: str,
    target_type: str,
    target_id: str | None = None,
    reason: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> str:
    """Append a tamper-evident hash-chained audit record. Never stores secrets or passwords."""
    now_iso = now_utc_iso()
    event_id = f"AUD-{uuid4().hex[:16].upper()}"
    safe_meta: str | None = None
    if metadata:
        cleaned = {
            k: v
            for k, v in metadata.items()
            if not any(sk in k.lower() for sk in ("password", "secret", "token", "verifier", "totp"))
        }
        safe_meta = json.dumps(cleaned, ensure_ascii=False, sort_keys=True)

    last_row = conn.execute("SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1").fetchone()
    prev_hash = str(last_row["entry_hash"]) if last_row else "GENESIS"
    chain_payload = f"{prev_hash}|{event_id}|{actor_id or ''}|{actor_role}|{action}|{target_type}|{target_id or ''}|{reason or ''}|{safe_meta or ''}|{now_iso}"
    entry_hash = hashlib.sha256(chain_payload.encode("utf-8")).hexdigest()

    conn.execute(
        """
        INSERT INTO audit_logs
            (event_id, actor_id, actor_role, action, target_type, target_id, reason, ip_address, user_agent, metadata_json, prev_hash, entry_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            event_id,
            actor_id,
            actor_role,
            action,
            target_type,
            target_id,
            reason,
            ip_address,
            (user_agent or "")[:300] or None,
            safe_meta,
            prev_hash,
            entry_hash,
            now_iso,
        ),
    )
    return event_id


def verify_audit_chain(conn: sqlite3.Connection) -> dict[str, Any]:
    """Verify hash-chain integrity across all audit_logs entries."""
    rows = conn.execute("SELECT * FROM audit_logs ORDER BY id ASC").fetchall()
    prev_hash = "GENESIS"
    for r in rows:
        if r["prev_hash"] != prev_hash:
            return {"valid": False, "checked_count": len(rows), "broken_event_id": r["event_id"]}
        chain_payload = (
            f"{prev_hash}|{r['event_id']}|{r['actor_id'] or ''}|{r['actor_role']}|"
            f"{r['action']}|{r['target_type']}|{r['target_id'] or ''}|{r['reason'] or ''}|"
            f"{r['metadata_json'] or ''}|{r['created_at']}"
        )
        expected = hashlib.sha256(chain_payload.encode("utf-8")).hexdigest()
        if expected != r["entry_hash"]:
            return {"valid": False, "checked_count": len(rows), "broken_event_id": r["event_id"]}
        prev_hash = r["entry_hash"]
    return {"valid": True, "checked_count": len(rows), "broken_event_id": None}


def count_active_superadmins(conn: sqlite3.Connection) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'super_admin' AND status = 'active'"
    ).fetchone()
    return int(row["cnt"]) if row else 0


def bootstrap_initial_superadmin(
    conn: sqlite3.Connection,
    *,
    email: str,
    password: str,
    full_name: str = "Super Admin · CashFlow Guard AI",
    actor_source: str = "server_bootstrap",
) -> dict[str, Any]:
    """Idempotently bootstrap the first SUPER_ADMIN account strictly when none exists."""
    ensure_superadmin_tables(conn)
    if count_active_superadmins(conn) > 0:
        return {"created": False, "reason": "superadmin_already_exists"}

    clean_email = normalize_email(email)
    if not clean_email or "@" not in clean_email:
        raise ValueError("SUPERADMIN_BOOTSTRAP_EMAIL không hợp lệ.")
    if len(password) < 12:
        raise ValueError("Mật khẩu Super Admin tối thiểu 12 ký tự để đảm bảo an toàn.")

    now_iso = now_utc_iso()
    existing = conn.execute("SELECT id, role FROM users WHERE LOWER(email) = ?", (clean_email,)).fetchone()
    if existing is not None:
        user_id = existing["id"]
        conn.execute(
            """
            UPDATE users
            SET password_hash = ?, full_name = ?, role = 'super_admin', status = 'active',
                email_verified = 1, updated_at = ?
            WHERE id = ?
            """,
            (hash_password(password), full_name.strip(), now_iso, user_id),
        )
    else:
        user_id = f"SA-{uuid4().hex[:14].upper()}"
        conn.execute(
            """
            INSERT INTO users
                (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at, last_login_at)
            VALUES (?, ?, 1, ?, ?, NULL, 'super_admin', 'active', ?, ?, NULL)
            """,
            (user_id, clean_email, hash_password(password), full_name.strip(), now_iso, now_iso),
        )

    append_audit_log(
        conn,
        actor_id=user_id,
        actor_role="SUPER_ADMIN",
        action="superadmin_bootstrapped",
        target_type="user",
        target_id=user_id,
        reason=f"Khởi tạo tài khoản SUPER_ADMIN đầu tiên qua {actor_source}.",
        metadata={"email": clean_email, "source": actor_source},
    )
    return {"created": True, "user_id": user_id, "email": clean_email}


def bootstrap_demo_user(
    conn: sqlite3.Connection,
    *,
    email: str,
    password: str,
    full_name: str = "Tài khoản Demo · CashFlow Guard AI",
    actor_source: str = "server_bootstrap",
) -> dict[str, Any]:
    """Idempotently create an optional standard demo user (`role='user'`) when configured via env."""
    ensure_superadmin_tables(conn)
    clean_email = normalize_email(email)
    if not clean_email or "@" not in clean_email:
        raise ValueError("DEMO_USER_EMAIL không hợp lệ.")
    if len(password) < 8:
        raise ValueError("Mật khẩu tài khoản Demo tối thiểu 8 ký tự.")

    existing = conn.execute("SELECT id, role FROM users WHERE LOWER(email) = ?", (clean_email,)).fetchone()
    if existing is not None:
        return {"created": False, "reason": "demo_user_already_exists", "user_id": existing["id"], "email": clean_email}

    now_iso = now_utc_iso()
    user_id = f"USR-DEMO-{uuid4().hex[:8].upper()}"
    conn.execute(
        """
        INSERT INTO users
            (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at, last_login_at)
        VALUES (?, ?, 1, ?, ?, NULL, 'user', 'active', ?, ?, NULL)
        """,
        (user_id, clean_email, hash_password(password), full_name.strip(), now_iso, now_iso),
    )
    org = conn.execute("SELECT id FROM organizations ORDER BY created_at ASC LIMIT 1").fetchone()
    if org is not None:
        conn.execute(
            "INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES (?, ?, 'member', ?)",
            (org["id"], user_id, now_iso),
        )
    record_security_event(
        conn,
        user_id=user_id,
        event_type="account_registered",
        severity="info",
        description=f"Khởi tạo tài khoản Demo (role=user) qua {actor_source}.",
        metadata={"email": clean_email, "source": actor_source},
    )
    return {"created": True, "user_id": user_id, "email": clean_email}


def maybe_bootstrap_from_env() -> dict[str, Any] | None:
    """Called safely on backend startup: bootstraps initial Super Admin and optional Demo user from env vars."""
    sa_email = os.getenv("SUPERADMIN_BOOTSTRAP_EMAIL", "").strip()
    sa_password = os.getenv("SUPERADMIN_BOOTSTRAP_PASSWORD", "").strip()
    sa_name = os.getenv("SUPERADMIN_BOOTSTRAP_NAME", "Super Admin · CashFlow Guard AI").strip()

    demo_email = os.getenv("DEMO_USER_EMAIL", "").strip()
    demo_password = os.getenv("DEMO_USER_PASSWORD", "").strip()
    demo_name = os.getenv("DEMO_USER_NAME", "Tài khoản Demo · CashFlow Guard AI").strip()

    if not ((sa_email and sa_password) or (demo_email and demo_password)):
        return None

    out: dict[str, Any] = {}
    with superadmin_db() as conn:
        if sa_email and sa_password:
            out["super_admin"] = bootstrap_initial_superadmin(
                conn,
                email=sa_email,
                password=sa_password,
                full_name=sa_name or "Super Admin · CashFlow Guard AI",
                actor_source="env_bootstrap",
            )
        if demo_email and demo_password:
            out["demo_user"] = bootstrap_demo_user(
                conn,
                email=demo_email,
                password=demo_password,
                full_name=demo_name or "Tài khoản Demo · CashFlow Guard AI",
                actor_source="env_bootstrap",
            )
    return out


def create_admin_session(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    mfa_verified: bool,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> dict[str, Any]:
    now = now_utc()
    now_iso = now.isoformat()
    ttl = timedelta(hours=ADMIN_SESSION_HOURS)
    expires_iso = (now + ttl).isoformat()

    raw_token = secrets.token_urlsafe(36)
    csrf_token = secrets.token_urlsafe(24)
    session_id = f"SASES-{uuid4().hex[:14].upper()}"
    device_label = parse_device_label(user_agent)

    conn.execute(
        """
        INSERT INTO admin_sessions
            (session_id, user_id, token_sha256, csrf_token, mfa_verified, user_agent, device_label, ip_address, created_at, last_active_at, expires_at, revoked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        (
            session_id,
            user_id,
            sha256_hex(raw_token),
            csrf_token,
            1 if mfa_verified else 0,
            (user_agent or "")[:300] or None,
            device_label,
            ip_address,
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


def load_active_admin_session(conn: sqlite3.Connection, raw_token: str | None) -> dict[str, Any] | None:
    if not raw_token:
        return None
    now_iso = now_utc_iso()
    row = conn.execute(
        """
        SELECT
            s.session_id, s.user_id, s.csrf_token, s.mfa_verified, s.device_label,
            s.ip_address, s.created_at AS session_created_at, s.last_active_at, s.expires_at,
            u.id, u.email, u.email_verified, u.full_name, u.avatar_url, u.role, u.status,
            u.created_at, u.last_login_at
        FROM admin_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_sha256 = ? AND s.revoked_at IS NULL AND s.expires_at > ?
        """,
        (sha256_hex(raw_token), now_iso),
    ).fetchone()
    if row is None:
        return None
    if row["role"] != "super_admin" or row["status"] != "active":
        return None
    conn.execute("UPDATE admin_sessions SET last_active_at = ? WHERE session_id = ?", (now_iso, row["session_id"]))
    return dict(row)


def revoke_admin_session_by_token(conn: sqlite3.Connection, raw_token: str | None) -> str | None:
    if not raw_token:
        return None
    row = conn.execute(
        "SELECT session_id, user_id FROM admin_sessions WHERE token_sha256 = ? AND revoked_at IS NULL",
        (sha256_hex(raw_token),),
    ).fetchone()
    if row is None:
        return None
    conn.execute("UPDATE admin_sessions SET revoked_at = ? WHERE session_id = ?", (now_utc_iso(), row["session_id"]))
    return row["user_id"]


def revoke_all_admin_sessions(conn: sqlite3.Connection, user_id: str, *, except_session_id: str | None = None) -> int:
    now_iso = now_utc_iso()
    if except_session_id:
        cur = conn.execute(
            "UPDATE admin_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND session_id != ?",
            (now_iso, user_id, except_session_id),
        )
    else:
        cur = conn.execute(
            "UPDATE admin_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (now_iso, user_id),
        )
    return cur.rowcount
