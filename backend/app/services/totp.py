"""Real RFC 6238 TOTP (Time-Based One-Time Password) MFA implementation using Python stdlib only.

Compatible with Google Authenticator, Microsoft Authenticator, Authy, and 1Password.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote


def generate_totp_secret(num_bytes: int = 20) -> str:
    """Generate a 160-bit Base32 secret (no padding) per RFC 4226 / RFC 6238."""
    raw = secrets.token_bytes(num_bytes)
    return base64.b32encode(raw).decode("ascii").rstrip("=")


def build_otpauth_uri(*, secret: str, account_email: str, issuer: str = "CashFlow Guard AI") -> str:
    label = quote(f"{issuer}:{account_email}")
    iss = quote(issuer)
    return f"otpauth://totp/{label}?secret={secret}&issuer={iss}&algorithm=SHA1&digits=6&period=30"


def _decode_base32(secret: str) -> bytes:
    cleaned = secret.strip().replace(" ", "").upper()
    pad = "=" * (-len(cleaned) % 8)
    return base64.b32decode(cleaned + pad, casefold=True)


def compute_totp(secret: str, *, counter: int, digits: int = 6) -> str:
    key = _decode_base32(secret)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def verify_totp_code(
    secret: str,
    code: str,
    *,
    last_used_step: int | None = None,
    window: int = 1,
    now_ts: int | None = None,
    period: int = 30,
) -> tuple[bool, int | None]:
    """Verify a 6-digit TOTP code with ±window step tolerance and replay protection.

    Returns (is_valid, matched_time_step).
    """
    cleaned = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(cleaned) != 6:
        return False, None

    current_ts = int(now_ts if now_ts is not None else time.time())
    current_step = current_ts // period

    for delta in range(-window, window + 1):
        step = current_step + delta
        if step < 0:
            continue
        if last_used_step is not None and step <= last_used_step:
            continue
        expected = compute_totp(secret, counter=step)
        if hmac.compare_digest(cleaned, expected):
            return True, step
    return False, None


def generate_backup_codes(count: int = 8) -> tuple[list[str], list[str]]:
    """Return (plaintext_codes_to_show_once, sha256_hashes_to_store)."""
    plain: list[str] = []
    hashed: list[str] = []
    for _ in range(count):
        part1 = secrets.token_hex(2).upper()
        part2 = secrets.token_hex(2).upper()
        code = f"{part1}-{part2}"
        plain.append(code)
        hashed.append(hashlib.sha256(code.encode("utf-8")).hexdigest())
    return plain, hashed
