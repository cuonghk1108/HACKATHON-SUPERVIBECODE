"""Official VietQR.vn Partner Callback Service (`api.vietqr.vn`).

Implements the official two-step VietQR.vn Transaction Sync Callback protocol:
1. `POST /api/token_generate` (Basic Auth -> short-lived HS256 Bearer JWT, 300s TTL)
2. `POST /bank/api/transaction-sync` (Bearer Token -> atomic SQLite ledger reconciliation)

Security & financial integrity guarantees:
- Constant-time credential validation (`hmac.compare_digest`).
- Cryptographically signed, time-limited HS256 Bearer tokens (pure stdlib).
- Optional HMAC-SHA256 payload signature verification when `VIETQR_CALLBACK_SIGN_SECRET` is configured.
- Atomic SQLite `BEGIN IMMEDIATE` transaction with idempotency on `transaction_id` (never double-credits).
- Strict amount matching (mismatches go to `needs_review`, never credit balance).
- Debit events (`transType == 'D'`) are logged and safely ignored.
- Masked bank account logging (`****1234`) to minimize sensitive data exposure.
"""
from __future__ import annotations

import base64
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

from .auth_store import now_utc_iso, record_security_event

VN_TZ = timezone(timedelta(hours=7))
TOKEN_ISSUER = "cashflow-guard-vietqr-callback"
DEFAULT_TOKEN_TTL = 300


def get_vietqr_callback_config() -> dict[str, Any]:
    """Return runtime VietQR.vn callback configuration (secrets never exposed to callers)."""
    username = os.getenv("VIETQR_CALLBACK_USERNAME", "").strip()
    password = os.getenv("VIETQR_CALLBACK_PASSWORD", "").strip()
    sign_secret = os.getenv("VIETQR_CALLBACK_SIGN_SECRET", "").strip()
    try:
        ttl = int(os.getenv("VIETQR_CALLBACK_TOKEN_TTL", str(DEFAULT_TOKEN_TTL)).strip() or DEFAULT_TOKEN_TTL)
    except ValueError:
        ttl = DEFAULT_TOKEN_TTL
    ttl = max(60, min(3600, ttl))
    return {
        "configured": bool(username and password),
        "username": username,
        "password": password,
        "token_ttl": ttl,
        "signature_verification_enabled": bool(sign_secret),
        "sign_secret": sign_secret,
    }


def _get_signing_key() -> bytes:
    """Derive deterministic HS256 signing secret from env vars (fallback to callback password hash)."""
    raw = (
        os.getenv("VIETQR_CALLBACK_SECRET", "").strip()
        or os.getenv("JWT_SECRET", "").strip()
        or os.getenv("SESSION_SECRET", "").strip()
    )
    if raw:
        return hashlib.sha256(f"vietqr-callback:{raw}".encode("utf-8")).digest()
    cfg = get_vietqr_callback_config()
    if cfg["password"]:
        return hashlib.sha256(f"vietqr-callback:{cfg['username']}:{cfg['password']}".encode("utf-8")).digest()
    return hashlib.sha256(b"vietqr-callback-unconfigured-ephemeral").digest()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def verify_basic_auth_header(auth_header: str | None) -> tuple[bool, str]:
    """Verify HTTP Basic Authorization header against VIETQR_CALLBACK_USERNAME/PASSWORD."""
    cfg = get_vietqr_callback_config()
    if not cfg["configured"]:
        return False, "CALLBACK_NOT_CONFIGURED"
    if not auth_header or not auth_header.startswith("Basic "):
        return False, "INVALID_AUTH_HEADER"
    encoded = auth_header[6:].strip()
    if not encoded:
        return False, "INVALID_AUTH_HEADER"
    try:
        decoded = base64.b64decode(encoded).decode("utf-8")
    except Exception:
        return False, "INVALID_BASIC_ENCODING"
    if ":" not in decoded:
        return False, "INVALID_BASIC_FORMAT"
    username, password = decoded.split(":", 1)
    user_ok = hmac.compare_digest(username.encode("utf-8"), cfg["username"].encode("utf-8"))
    pass_ok = hmac.compare_digest(password.encode("utf-8"), cfg["password"].encode("utf-8"))
    if not (user_ok and pass_ok):
        return False, "INVALID_CREDENTIALS"
    return True, username


def issue_callback_bearer_token(subject: str) -> dict[str, Any]:
    """Mint a signed HS256 Bearer JWT with `expires_in` seconds per VietQR.vn spec."""
    cfg = get_vietqr_callback_config()
    now = int(time.time())
    ttl = int(cfg["token_ttl"])
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "iss": TOKEN_ISSUER,
        "sub": subject,
        "scope": "vietqr:transaction-sync",
        "iat": now,
        "exp": now + ttl,
        "jti": secrets.token_hex(12),
    }
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(_get_signing_key(), signing_input, hashlib.sha256).digest()
    token = f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"
    return {
        "access_token": token,
        "token_type": "Bearer",
        "expires_in": ttl,
    }


def verify_callback_bearer_header(auth_header: str | None) -> tuple[bool, dict[str, Any] | str]:
    """Verify Authorization: Bearer <jwt> issued by token_generate."""
    cfg = get_vietqr_callback_config()
    if not cfg["configured"]:
        return False, "CALLBACK_NOT_CONFIGURED"
    if not auth_header or not auth_header.startswith("Bearer "):
        return False, "INVALID_AUTH_HEADER"
    token = auth_header[7:].strip()
    parts = token.split(".")
    if len(parts) != 3:
        return False, "INVALID_TOKEN_FORMAT"
    h_b64, p_b64, s_b64 = parts
    try:
        header = json.loads(_b64url_decode(h_b64).decode("utf-8"))
        payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
        sig = _b64url_decode(s_b64)
    except Exception:
        return False, "INVALID_TOKEN_ENCODING"

    if header.get("alg") != "HS256":
        return False, "INVALID_TOKEN_ALG"

    expected_sig = hmac.new(_get_signing_key(), f"{h_b64}.{p_b64}".encode("ascii"), hashlib.sha256).digest()
    if not hmac.compare_digest(sig, expected_sig):
        return False, "INVALID_TOKEN_SIGNATURE"

    now = int(time.time())
    if payload.get("iss") != TOKEN_ISSUER or payload.get("scope") != "vietqr:transaction-sync":
        return False, "INVALID_TOKEN_CLAIMS"
    if int(payload.get("exp") or 0) <= now:
        return False, "TOKEN_EXPIRED"
    if not hmac.compare_digest(str(payload.get("sub") or ""), cfg["username"]):
        return False, "INVALID_TOKEN_SUBJECT"

    return True, payload


def verify_optional_payload_signature(
    *,
    transaction_id: str,
    reference_number: str,
    amount_vnd: int,
    bank_account: str,
    provided_sign: str | None,
) -> bool:
    """If VIETQR_CALLBACK_SIGN_SECRET is configured, require matching HMAC-SHA256 hex signature."""
    cfg = get_vietqr_callback_config()
    if not cfg["signature_verification_enabled"]:
        return True
    if not provided_sign:
        return False
    canonical = f"{bank_account}|{amount_vnd}|{transaction_id}|{reference_number}".encode("utf-8")
    expected = hmac.new(cfg["sign_secret"].encode("utf-8"), canonical, hashlib.sha256).hexdigest()
    return hmac.compare_digest(provided_sign.strip().lower(), expected.lower())


def mask_bank_account(account_number: str | None) -> str:
    cleaned = re.sub(r"\s+", "", str(account_number or ""))
    if not cleaned:
        return "—"
    if len(cleaned) <= 4:
        return "****"
    return f"****{cleaned[-4:]}"


def ensure_vietqr_callback_tables(conn: sqlite3.Connection) -> None:
    """Create dedicated audit/log table for official VietQR.vn Transaction Sync callbacks."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS vietqr_callback_logs (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            ref_transaction_id  TEXT NOT NULL,
            transaction_id      TEXT NOT NULL,
            reference_number    TEXT NOT NULL DEFAULT '',
            order_id            TEXT NOT NULL DEFAULT '',
            matched_reference   TEXT,
            invoice_id          TEXT,
            bank_account_masked TEXT NOT NULL DEFAULT '—',
            amount_vnd          INTEGER NOT NULL DEFAULT 0,
            trans_type          TEXT NOT NULL DEFAULT 'C',
            content             TEXT NOT NULL DEFAULT '',
            transaction_time_ms INTEGER,
            reconcile_result    TEXT NOT NULL,
            error_reason        TEXT NOT NULL DEFAULT '000',
            ip_address          TEXT,
            created_at          TEXT NOT NULL
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_vqr_cb_tx ON vietqr_callback_logs(transaction_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_vqr_cb_created ON vietqr_callback_logs(created_at DESC)")


def _ms_to_vn_date(transaction_time_ms: int | None) -> str:
    if transaction_time_ms and transaction_time_ms > 0:
        # Handle both milliseconds (13 digits) and seconds (10 digits)
        ts_sec = transaction_time_ms / 1000.0 if transaction_time_ms > 10_000_000_000 else float(transaction_time_ms)
        try:
            return datetime.fromtimestamp(ts_sec, tz=VN_TZ).date().isoformat()
        except (OverflowError, OSError, ValueError):
            pass
    return datetime.now(VN_TZ).date().isoformat()


def _resolve_payment_request(
    conn: sqlite3.Connection,
    *,
    order_id: str,
    content: str,
    amount_vnd: int,
) -> tuple[sqlite3.Row | None, str]:
    """Match incoming VietQR callback to a `payment_requests` row securely.

    Priority:
    1. Exact match on `orderId` == `payment_requests.reference` (case-insensitive)
    2. Regex extraction of `DEMO-QR-\\d+` inside `orderId` or `content`
    3. Substring match of any existing `payment_requests.reference` inside `content` (longest first)
    4. Unique pending `payment_requests` matching `orderId` == `invoice_id` AND exact `amount_vnd`
    """
    candidates: list[str] = []
    if order_id.strip():
        candidates.append(order_id.strip().upper())

    for text in (order_id, content):
        for m in re.findall(r"(DEMO-QR-\d+|QR-[A-Z0-9-]+)", str(text or "").upper()):
            if m not in candidates:
                candidates.append(m)

    for ref in candidates:
        row = conn.execute(
            "SELECT * FROM payment_requests WHERE UPPER(reference) = ?",
            (ref,),
        ).fetchone()
        if row is not None:
            return row, str(row["reference"])

    # Substring check against known references (handles bank transfer memos like "IBFT DEMO-QR-001 CT")
    content_upper = str(content or "").upper()
    if content_upper:
        all_reqs = conn.execute(
            "SELECT * FROM payment_requests ORDER BY LENGTH(reference) DESC, created_at DESC LIMIT 200"
        ).fetchall()
        for row in all_reqs:
            ref_u = str(row["reference"]).upper()
            if ref_u and ref_u in content_upper:
                return row, str(row["reference"])

    # Fallback: VietQR partner API orderId may be invoice_id (e.g. INV-001)
    if order_id.strip():
        matching_by_inv = conn.execute(
            """
            SELECT * FROM payment_requests
            WHERE UPPER(invoice_id) = ? AND status = 'pending' AND amount_vnd = ?
            ORDER BY created_at DESC
            """,
            (order_id.strip().upper(), int(amount_vnd)),
        ).fetchall()
        if len(matching_by_inv) == 1:
            return matching_by_inv[0], str(matching_by_inv[0]["reference"])

    fallback_ref = candidates[0] if candidates else (order_id.strip()[:40] or "UNKNOWN")
    return None, fallback_ref


def reconcile_vietqr_transaction(
    conn: sqlite3.Connection,
    *,
    bank_account: str,
    amount_vnd: int,
    trans_type: str,
    content: str,
    transaction_id: str,
    transaction_time_ms: int | None,
    reference_number: str,
    order_id: str,
    ip_address: str | None = None,
) -> dict[str, Any]:
    """Atomically reconcile an official VietQR.vn Transaction Sync callback inside SQLite."""
    from ..routers.workspace_ops import ensure_ops_tables

    ensure_ops_tables(conn)
    ensure_vietqr_callback_tables(conn)

    tx_key = (transaction_id or reference_number).strip()
    if not tx_key:
        tx_key = f"VQR-{uuid4().hex[:12].upper()}"

    ref_tx_id = f"CFG-VQR-{uuid4().hex[:12].upper()}"
    masked_acc = mask_bank_account(bank_account)
    trans_type_norm = (trans_type or "C").strip().upper()
    now_iso = now_utc_iso()
    rec_date = _ms_to_vn_date(transaction_time_ms)

    conn.execute("BEGIN IMMEDIATE")

    # 1. Ignore outgoing/debit notifications safely (only Credit 'C' pays invoices)
    if trans_type_norm != "C":
        conn.execute(
            """
            INSERT INTO vietqr_callback_logs (
                ref_transaction_id, transaction_id, reference_number, order_id,
                matched_reference, invoice_id, bank_account_masked, amount_vnd,
                trans_type, content, transaction_time_ms, reconcile_result,
                error_reason, ip_address, created_at
            ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'ignored_debit', '000', ?, ?)
            """,
            (
                ref_tx_id, tx_key, reference_number, order_id, masked_acc,
                int(amount_vnd), trans_type_norm, content[:250], transaction_time_ms, ip_address, now_iso,
            ),
        )
        return {
            "reconcile_result": "ignored_debit",
            "ref_transaction_id": ref_tx_id,
            "transaction_id": tx_key,
            "matched_reference": None,
            "invoice_id": None,
            "toast_message": "Debit transaction acknowledged and ignored",
        }

    # 2. Strict Idempotency Check on payment_events.transaction_id
    seen = conn.execute(
        "SELECT result, reference, invoice_id FROM payment_events WHERE transaction_id = ?",
        (tx_key,),
    ).fetchone()
    if seen is not None:
        conn.execute(
            """
            INSERT INTO vietqr_callback_logs (
                ref_transaction_id, transaction_id, reference_number, order_id,
                matched_reference, invoice_id, bank_account_masked, amount_vnd,
                trans_type, content, transaction_time_ms, reconcile_result,
                error_reason, ip_address, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'duplicate', '000', ?, ?)
            """,
            (
                ref_tx_id, tx_key, reference_number, order_id, seen["reference"], seen["invoice_id"],
                masked_acc, int(amount_vnd), trans_type_norm, content[:250], transaction_time_ms, ip_address, now_iso,
            ),
        )
        return {
            "reconcile_result": "duplicate",
            "ref_transaction_id": ref_tx_id,
            "transaction_id": tx_key,
            "matched_reference": seen["reference"],
            "invoice_id": seen["invoice_id"],
            "toast_message": "Duplicate transaction already reconciled",
        }

    # 3. Match payment request
    req, matched_ref = _resolve_payment_request(
        conn,
        order_id=order_id,
        content=content,
        amount_vnd=int(amount_vnd),
    )

    if req is None:
        result = "unknown_reference"
        invoice_id = None
        conn.execute(
            """
            INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at)
            VALUES (?, ?, ?, ?, NULL, ?, ?)
            """,
            (tx_key, matched_ref, int(amount_vnd), result, rec_date, now_iso),
        )
        conn.execute(
            """
            INSERT INTO vietqr_callback_logs (
                ref_transaction_id, transaction_id, reference_number, order_id,
                matched_reference, invoice_id, bank_account_masked, amount_vnd,
                trans_type, content, transaction_time_ms, reconcile_result,
                error_reason, ip_address, created_at
            ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, '000', ?, ?)
            """,
            (
                ref_tx_id, tx_key, reference_number, order_id, matched_ref,
                masked_acc, int(amount_vnd), trans_type_norm, content[:250], transaction_time_ms, result, ip_address, now_iso,
            ),
        )
        record_security_event(
            conn,
            user_id=None,
            event_type="vietqr_callback_unknown_reference",
            severity="warning",
            description=f"Nhận callback VietQR.vn ({tx_key}) số tiền {int(amount_vnd):,} đ nhưng không khớp mã yêu cầu QR ({matched_ref}).",
            ip_address=ip_address,
            metadata={"transaction_id": tx_key, "reference_number": reference_number, "order_id": order_id, "amount_vnd": int(amount_vnd)},
        )
        return {
            "reconcile_result": result,
            "ref_transaction_id": ref_tx_id,
            "transaction_id": tx_key,
            "matched_reference": matched_ref,
            "invoice_id": None,
            "toast_message": "Callback logged (unknown reference — queued for review)",
        }

    invoice_id = str(req["invoice_id"])
    if req["status"] != "pending":
        result = "request_closed"
    elif int(amount_vnd) != int(req["amount_vnd"]):
        result = "amount_mismatch"
    else:
        result = "recorded"

    conn.execute(
        """
        INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (tx_key, matched_ref, int(amount_vnd), result, invoice_id, rec_date, now_iso),
    )

    if result == "amount_mismatch":
        conn.execute("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = ?", (req["request_id"],))
        record_security_event(
            conn,
            user_id=None,
            event_type="vietqr_callback_amount_mismatch",
            severity="warning",
            description=(
                f"Callback VietQR.vn ({tx_key}) lệch số tiền cho {matched_ref}: "
                f"nhận {int(amount_vnd):,} đ ≠ yêu cầu {int(req['amount_vnd']):,} đ. Đã đưa vào hàng chờ đối soát."
            ),
            ip_address=ip_address,
            metadata={"transaction_id": tx_key, "reference": matched_ref, "received": int(amount_vnd), "expected": int(req["amount_vnd"])},
        )
    elif result == "recorded":
        conn.execute("UPDATE payment_requests SET status = 'paid' WHERE request_id = ?", (req["request_id"],))
        conn.execute("UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = 1", (int(amount_vnd),))
        paid_total = conn.execute(
            "SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM payment_events WHERE invoice_id = ? AND result = 'recorded'",
            (invoice_id,),
        ).fetchone()["total"]
        bill_row = conn.execute(
            "SELECT amount_vnd FROM bills WHERE bill_id = ?",
            (invoice_id,),
        ).fetchone()
        if bill_row and int(paid_total) >= int(bill_row["amount_vnd"]):
            conn.execute("UPDATE bills SET status = 'paid' WHERE bill_id = ?", (invoice_id,))
        record_security_event(
            conn,
            user_id=None,
            event_type="vietqr_callback_recorded",
            severity="info",
            description=(
                f"Đối soát thành công giao dịch VietQR.vn ({tx_key} / {reference_number or 'N/A'}): "
                f"+{int(amount_vnd):,} đ cho mã {matched_ref} (hóa đơn {invoice_id})."
            ),
            ip_address=ip_address,
            metadata={"transaction_id": tx_key, "reference_number": reference_number, "reference": matched_ref, "invoice_id": invoice_id, "amount_vnd": int(amount_vnd)},
        )

    conn.execute(
        """
        INSERT INTO vietqr_callback_logs (
            ref_transaction_id, transaction_id, reference_number, order_id,
            matched_reference, invoice_id, bank_account_masked, amount_vnd,
            trans_type, content, transaction_time_ms, reconcile_result,
            error_reason, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '000', ?, ?)
        """,
        (
            ref_tx_id, tx_key, reference_number, order_id, matched_ref, invoice_id,
            masked_acc, int(amount_vnd), trans_type_norm, content[:250], transaction_time_ms, result, ip_address, now_iso,
        ),
    )

    return {
        "reconcile_result": result,
        "ref_transaction_id": ref_tx_id,
        "transaction_id": tx_key,
        "matched_reference": matched_ref,
        "invoice_id": invoice_id,
        "toast_message": "Success" if result == "recorded" else f"Acknowledged ({result})",
    }


def get_public_callback_status(conn: sqlite3.Connection) -> dict[str, Any]:
    """Return non-secret VietQR.vn callback operational metadata for UI & System Health."""
    ensure_vietqr_callback_tables(conn)
    cfg = get_vietqr_callback_config()
    total_callbacks = conn.execute("SELECT COUNT(*) FROM vietqr_callback_logs").fetchone()[0]
    recorded_callbacks = conn.execute(
        "SELECT COUNT(*) FROM vietqr_callback_logs WHERE reconcile_result = 'recorded'"
    ).fetchone()[0]
    last_row = conn.execute(
        "SELECT created_at, reconcile_result, transaction_id FROM vietqr_callback_logs ORDER BY id DESC LIMIT 1"
    ).fetchone()
    public_base = (
        os.getenv("PUBLIC_APP_URL", "").strip()
        or os.getenv("APP_URL", "").strip()
        or "https://cashflowguardai.click"
    ).rstrip("/")
    return {
        "callback_configured": cfg["configured"],
        "token_ttl_seconds": cfg["token_ttl"],
        "signature_verification_enabled": cfg["signature_verification_enabled"],
        "public_base_url": public_base,
        "endpoints": {
            "token_generate": "/api/token_generate",
            "token_generate_alt": "/vqr/api/token_generate",
            "transaction_sync": "/bank/api/transaction-sync",
            "transaction_sync_alt": "/api/vietqr/transaction-sync",
        },
        "public_endpoints": {
            "token_generate": f"{public_base}/api/token_generate",
            "token_generate_alt": f"{public_base}/vqr/api/token_generate",
            "transaction_sync": f"{public_base}/bank/api/transaction-sync",
            "transaction_sync_alt": f"{public_base}/vqr/api/transaction-sync",
        },
        "total_callbacks_received": int(total_callbacks),
        "recorded_callbacks_count": int(recorded_callbacks),
        "last_callback_at": last_row["created_at"] if last_row else None,
        "last_callback_result": last_row["reconcile_result"] if last_row else None,
    }
