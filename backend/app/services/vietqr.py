"""Production VietQR Integration Service (api.vietqr.vn / api.vietqr.org + NAPAS 247 EMVCo + img.vietqr.io).

Supports:
1. Live Vietnamese bank directory from VietQR (`https://api.vietqr.io/v2/banks`, cached 6h, with offline fallback).
2. Official VietQR.vn Partner API (`https://api.vietqr.vn/` docs:
   - `POST /vqr/api/token_generate` (Basic Auth)
   - `POST /vqr/api/qr/generate-customer` (Bearer Token)
   on `VIETQR_API_BASE` = `https://api.vietqr.org` or `https://dev.vietqr.org`) when partner credentials are set.
3. Standards-compliant EMVCo / NAPAS 247 VietQR payload generation (CRC-16/CCITT-FALSE) +
   real scannable VietQR SVG/PNG image URL via `https://img.vietqr.io/image/...` out of the box.
"""
from __future__ import annotations

import base64
import os
import re
import time
from typing import Any
from urllib.parse import quote, urlencode

import httpx

VIETQR_BANKS_URL = "https://api.vietqr.io/v2/banks"
VIETQR_IMG_BASE = "https://img.vietqr.io/image"
VALID_TEMPLATES = frozenset({"compact2", "compact", "qr_only", "print"})

# Cached bank directory (6 hours)
_BANKS_CACHE: dict[str, Any] = {
    "items": [],
    "expires_at": 0.0,
}

# Cached VietQR.vn partner bearer token
_PARTNER_TOKEN_CACHE: dict[str, Any] = {
    "token": None,
    "expires_at": 0.0,
}

# Curated fallback list of major Vietnamese banks (NAPAS BINs) in case outbound internet is unavailable
FALLBACK_VN_BANKS: list[dict[str, Any]] = [
    {"id": 43, "code": "VCB", "bin": "970436", "shortName": "Vietcombank", "name": "Ngân hàng TMCP Ngoại Thương Việt Nam", "logo": "https://cdn.vietqr.io/img/VCB.png"},
    {"id": 21, "code": "MB", "bin": "970422", "shortName": "MBBank", "name": "Ngân hàng TMCP Quân đội", "logo": "https://cdn.vietqr.io/img/MB.png"},
    {"id": 38, "code": "TCB", "bin": "970407", "shortName": "Techcombank", "name": "Ngân hàng TMCP Kỹ thương Việt Nam", "logo": "https://cdn.vietqr.io/img/TCB.png"},
    {"id": 17, "code": "ICB", "bin": "970415", "shortName": "VietinBank", "name": "Ngân hàng TMCP Công thương Việt Nam", "logo": "https://cdn.vietqr.io/img/ICB.png"},
    {"id": 4, "code": "BIDV", "bin": "970418", "shortName": "BIDV", "name": "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam", "logo": "https://cdn.vietqr.io/img/BIDV.png"},
    {"id": 2, "code": "ACB", "bin": "970416", "shortName": "ACB", "name": "Ngân hàng TMCP Á Châu", "logo": "https://cdn.vietqr.io/img/ACB.png"},
    {"id": 47, "code": "VPB", "bin": "970432", "shortName": "VPBank", "name": "Ngân hàng TMCP Việt Nam Thịnh Vượng", "logo": "https://cdn.vietqr.io/img/VPB.png"},
    {"id": 39, "code": "TPB", "bin": "970423", "shortName": "TPBank", "name": "Ngân hàng TMCP Tiên Phong", "logo": "https://cdn.vietqr.io/img/TPB.png"},
    {"id": 36, "code": "STB", "bin": "970403", "shortName": "Sacombank", "name": "Ngân hàng TMCP Sài Gòn Thương Tín", "logo": "https://cdn.vietqr.io/img/STB.png"},
    {"id": 45, "code": "VIB", "bin": "970441", "shortName": "VIB", "name": "Ngân hàng TMCP Quốc tế Việt Nam", "logo": "https://cdn.vietqr.io/img/VIB.png"},
    {"id": 12, "code": "HDB", "bin": "970437", "shortName": "HDBank", "name": "Ngân hàng TMCP Phát triển TP.HCM", "logo": "https://cdn.vietqr.io/img/HDB.png"},
    {"id": 35, "code": "SHB", "bin": "970443", "shortName": "SHB", "name": "Ngân hàng TMCP Sài Gòn - Hà Nội", "logo": "https://cdn.vietqr.io/img/SHB.png"},
    {"id": 22, "code": "MSB", "bin": "970426", "shortName": "MSB", "name": "Ngân hàng TMCP Hàng Hải Việt Nam", "logo": "https://cdn.vietqr.io/img/MSB.png"},
    {"id": 26, "code": "OCB", "bin": "970448", "shortName": "OCB", "name": "Ngân hàng TMCP Phương Đông", "logo": "https://cdn.vietqr.io/img/OCB.png"},
    {"id": 19, "code": "LPB", "bin": "970449", "shortName": "LPBank", "name": "Ngân hàng TMCP Lộc Phát Việt Nam", "logo": "https://cdn.vietqr.io/img/LPB.png"},
    {"id": 42, "code": "VBA", "bin": "970405", "shortName": "Agribank", "name": "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam", "logo": "https://cdn.vietqr.io/img/VBA.png"},
    {"id": 10, "code": "EIB", "bin": "970431", "shortName": "Eximbank", "name": "Ngân hàng TMCP Xuất Nhập khẩu Việt Nam", "logo": "https://cdn.vietqr.io/img/EIB.png"},
]

_VI_ASCII_MAP = str.maketrans(
    "àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
    "ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ",
    "aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd"
    "AAAAAAAAAAAAAAAAAEEEEEEEEEEEIIIIIOOOOOOOOOOOOOOOOOUUUUUUUUUUUYYYYYD",
)


def to_vietqr_ascii(text: str, *, uppercase: bool = False, max_len: int = 50) -> str:
    """Normalize Vietnamese text into NAPAS-safe ASCII characters."""
    cleaned = text.strip().translate(_VI_ASCII_MAP)
    cleaned = re.sub(r"[^A-Za-z0-9 \-._/]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if uppercase:
        cleaned = cleaned.upper()
    return cleaned[:max_len]


def _tlv(tag: str, value: str) -> str:
    return f"{tag}{len(value):02d}{value}"


def crc16_ccitt_false(payload: str) -> str:
    """Compute EMVCo QR CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)."""
    crc = 0xFFFF
    for b in payload.encode("utf-8"):
        crc ^= b << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return f"{crc:04X}"


def build_napas_emvco_qr_string(
    *,
    bank_bin: str,
    account_number: str,
    amount_vnd: int | None = None,
    add_info: str = "",
) -> str:
    """Build a 100% standards-compliant NAPAS 247 / EMVCo VietQR payload string.

    Spec: NAPAS VietQR (GUID A000000727, QRIBFTTA service code for bank account transfer).
    Scannable directly by Vietcombank, MBBank, Techcombank, BIDV, VietinBank, MoMo, ZaloPay, etc.
    """
    bin_clean = re.sub(r"\D", "", bank_bin)[:6]
    acc_clean = re.sub(r"\s+", "", account_number)
    has_amount = amount_vnd is not None and amount_vnd > 0

    # Beneficiary Organization (Tag 01 inside Tag 38)
    beneficiary = _tlv("00", bin_clean) + _tlv("01", acc_clean)
    # Merchant Account Information - NAPAS VietQR (Tag 38)
    merchant_info = _tlv("00", "A000000727") + _tlv("01", beneficiary) + _tlv("02", "QRIBFTTA")

    parts = [
        _tlv("00", "01"),  # Payload Format Indicator
        _tlv("01", "12" if has_amount else "11"),  # 12 = Dynamic QR, 11 = Static QR
        _tlv("38", merchant_info),
        _tlv("53", "704"),  # Currency: VND (ISO 4217 = 704)
    ]
    if has_amount:
        parts.append(_tlv("54", str(int(amount_vnd))))
    parts.append(_tlv("58", "VN"))  # Country code

    clean_info = to_vietqr_ascii(add_info, uppercase=False, max_len=50)
    if clean_info:
        additional = _tlv("08", clean_info)
        parts.append(_tlv("62", additional))

    body_without_crc = "".join(parts) + "6304"
    return body_without_crc + crc16_ccitt_false(body_without_crc)


def build_vietqr_image_url(
    *,
    bank_bin: str,
    account_number: str,
    account_name: str,
    amount_vnd: int | None = None,
    add_info: str = "",
    template: str = "compact2",
) -> str:
    """Build official VietQR Quick-Link vector image URL (`img.vietqr.io`)."""
    tpl = template if template in VALID_TEMPLATES else "compact2"
    bin_clean = re.sub(r"\D", "", bank_bin)
    acc_clean = quote(re.sub(r"\s+", "", account_number), safe="")
    params: dict[str, str] = {}
    if amount_vnd is not None and amount_vnd > 0:
        params["amount"] = str(int(amount_vnd))
    clean_info = to_vietqr_ascii(add_info, uppercase=False, max_len=50)
    if clean_info:
        params["addInfo"] = clean_info
    clean_name = to_vietqr_ascii(account_name, uppercase=True, max_len=50)
    if clean_name:
        params["accountName"] = clean_name
    qs = f"?{urlencode(params)}" if params else ""
    return f"{VIETQR_IMG_BASE}/{bin_clean}-{acc_clean}-{tpl}.svg{qs}"


async def fetch_vietqr_banks(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    """Fetch live Vietnamese bank list from VietQR API (cached 6h, offline fallback)."""
    now = time.time()
    if not force_refresh and _BANKS_CACHE["items"] and now < _BANKS_CACHE["expires_at"]:
        return _BANKS_CACHE["items"]

    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
            resp = await client.get(VIETQR_BANKS_URL)
        if resp.status_code == 200:
            payload = resp.json()
            raw = payload.get("data")
            if isinstance(raw, list) and raw:
                normalized = []
                for b in raw:
                    if not b.get("bin") or not b.get("shortName"):
                        continue
                    normalized.append(
                        {
                            "id": b.get("id"),
                            "code": str(b.get("code") or b.get("shortName")).strip().upper(),
                            "bin": str(b.get("bin")).strip(),
                            "shortName": str(b.get("shortName")).strip(),
                            "name": str(b.get("name") or b.get("shortName")).strip(),
                            "logo": b.get("logo"),
                        }
                    )
                if normalized:
                    _BANKS_CACHE["items"] = normalized
                    _BANKS_CACHE["expires_at"] = now + 6 * 3600
                    return normalized
    except Exception:
        pass

    return FALLBACK_VN_BANKS


def get_vietqr_partner_config() -> dict[str, Any]:
    """Configuration for official VietQR.vn Partner API (api.vietqr.org / dev.vietqr.org)."""
    base_url = os.getenv("VIETQR_API_BASE", "https://api.vietqr.org").strip().rstrip("/")
    username = os.getenv("VIETQR_USERNAME", "").strip()
    password = os.getenv("VIETQR_PASSWORD", "").strip()
    return {
        "api_base": base_url,
        "partner_configured": bool(username and password),
        "username": username,
        "password": password,
    }


async def _get_partner_bearer_token() -> str | None:
    cfg = get_vietqr_partner_config()
    if not cfg["partner_configured"]:
        return None
    now = time.time()
    if _PARTNER_TOKEN_CACHE["token"] and now < _PARTNER_TOKEN_CACHE["expires_at"]:
        return _PARTNER_TOKEN_CACHE["token"]

    creds = base64.b64encode(f"{cfg['username']}:{cfg['password']}".encode("utf-8")).decode("ascii")
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{cfg['api_base']}/vqr/api/token_generate",
                headers={"Authorization": f"Basic {creds}", "Content-Type": "application/json"},
            )
        if resp.status_code == 200:
            data = resp.json()
            token = data.get("access_token")
            expires_in = int(data.get("expires_in") or 240)
            if token:
                _PARTNER_TOKEN_CACHE["token"] = token
                _PARTNER_TOKEN_CACHE["expires_at"] = now + max(30, expires_in - 30)
                return token
    except Exception:
        return None
    return None


async def generate_vietqr_payload(
    *,
    bank_code: str,
    bank_bin: str,
    bank_short_name: str,
    bank_name: str,
    bank_logo: str | None,
    account_number: str,
    account_name: str,
    amount_vnd: int,
    add_info: str,
    order_id: str | None = None,
    template: str = "compact2",
) -> dict[str, Any]:
    """Generate a real scannable VietQR (uses api.vietqr.vn partner API if configured, plus NAPAS EMVCo + img.vietqr.io)."""
    clean_account_name = to_vietqr_ascii(account_name, uppercase=True, max_len=50)
    clean_info = to_vietqr_ascii(add_info, uppercase=False, max_len=23)

    # Always compute standards-compliant EMVCo NAPAS 247 string & official VietQR vector image URL
    emvco_qr = build_napas_emvco_qr_string(
        bank_bin=bank_bin,
        account_number=account_number,
        amount_vnd=amount_vnd,
        add_info=clean_info,
    )
    image_url = build_vietqr_image_url(
        bank_bin=bank_bin,
        account_number=account_number,
        account_name=clean_account_name,
        amount_vnd=amount_vnd,
        add_info=clean_info,
        template=template,
    )

    provider_mode = "vietqr_napas_standard"
    partner_tx_id: str | None = None

    # Optional upgrade: if VietQR.vn Partner API credentials are configured, call /vqr/api/qr/generate-customer
    token = await _get_partner_bearer_token()
    if token:
        cfg = get_vietqr_partner_config()
        try:
            body = {
                "bankCode": bank_code,
                "bankAccount": account_number,
                "userBankName": clean_account_name,
                "content": clean_info[:23],
                "qrType": 0,
                "amount": int(amount_vnd),
                # Prefer the exact QR payment reference (e.g. DEMO-QR-001, <=13 chars) so transaction-sync maps 1:1
                "orderId": (clean_info or order_id or "ORDER")[:13],
            }
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    f"{cfg['api_base']}/vqr/api/qr/generate-customer",
                    json=body,
                    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                )
            if resp.status_code == 200:
                pdata = resp.json()
                if pdata.get("qrCode"):
                    emvco_qr = str(pdata["qrCode"])
                    partner_tx_id = str(pdata.get("transactionId") or pdata.get("transactionRefId") or "") or None
                    provider_mode = "vietqr_partner_api"
        except Exception:
            pass

    return {
        "provider_mode": provider_mode,
        "bank_code": bank_code,
        "bank_bin": bank_bin,
        "bank_short_name": bank_short_name,
        "bank_name": bank_name,
        "bank_logo": bank_logo,
        "account_number": account_number,
        "account_name": clean_account_name,
        "amount_vnd": int(amount_vnd),
        "add_info": clean_info,
        "template": template if template in VALID_TEMPLATES else "compact2",
        "qr_code": emvco_qr,
        "qr_image_url": image_url,
        "partner_transaction_id": partner_tx_id,
    }
