"""Additive SQLite-backed operational endpoints for CashFlow Guard AI Workspace (S01-S07).

Preserves all existing AI01, AI02, AI03, Ledger, and Zalo contracts without altering core tables.
"""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import io
import os
import posixpath
import re
import sqlite3
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from pydantic import BaseModel, Field

from ..database import connect, seed_demo
from ..services.zalo_openapi import get_public_status as get_zalo_status

router = APIRouter(prefix="/api", tags=["Workspace Operations"])

VIETNAM = timezone(timedelta(hours=7))
MAX_VND = 9_007_199_254_740_991

# Secondary SKU catalog supplement (does not mutate AI03 products table / tests)
EXTRA_CATALOG: dict[str, dict[str, Any]] = {
    "MIL001": {
        "sku": "MIL001",
        "barcode": "BC-MIL001-412",
        "name": "Sữa đặc chuyên pha chế (Thùng 48 lon)",
        "unit_cost_vnd": 1_080_000,
        "unit_price_vnd": 1_080_000,
        "opening_stock": 40,
    }
}

PRODUCT_DISPLAY_NAMES: dict[str, str] = {
    "COF001": "Cà phê Robusta rang mộc (Thùng 10kg)",
    "MIL001": "Sữa đặc chuyên pha chế (Thùng 48 lon)",
}


def now_vn_iso() -> str:
    return datetime.now(VIETNAM).isoformat()


@contextmanager
def db_session():
    """Open and close a SQLite connection strictly within the current worker thread."""
    conn = connect()
    try:
        ensure_ops_tables(conn)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def ensure_ops_tables(conn: sqlite3.Connection) -> None:
    """Lazily create additive tables without touching existing AI03/Ledger tables."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS payment_requests (
            request_id TEXT PRIMARY KEY,
            invoice_id TEXT NOT NULL,
            amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0),
            reference TEXT UNIQUE NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('pending', 'paid', 'needs_review')),
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS payment_events (
            transaction_id TEXT PRIMARY KEY,
            reference TEXT NOT NULL,
            amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0),
            result TEXT NOT NULL,
            invoice_id TEXT,
            recorded_on TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS import_batches (
            file_hash TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            order_id TEXT NOT NULL,
            customer_name TEXT NOT NULL,
            total_vnd INTEGER NOT NULL,
            row_count INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS orders (
            order_id TEXT PRIMARY KEY,
            customer_name TEXT NOT NULL,
            status TEXT NOT NULL,
            total_vnd INTEGER NOT NULL,
            invoice_id TEXT,
            file_hash TEXT,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL,
            sku TEXT NOT NULL,
            product_name TEXT NOT NULL,
            qty INTEGER NOT NULL,
            unit_price_vnd INTEGER NOT NULL,
            line_total_vnd INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS approved_inbound_docs (
            doc_key TEXT PRIMARY KEY,
            payable_id TEXT NOT NULL,
            invoice_no TEXT,
            supplier_name TEXT,
            amount_vnd INTEGER NOT NULL,
            due_on TEXT,
            approved_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS extra_stock_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sku TEXT NOT NULL,
            direction TEXT NOT NULL CHECK(direction IN ('IN', 'OUT')),
            quantity INTEGER NOT NULL CHECK(quantity > 0),
            source_type TEXT NOT NULL,
            source_id TEXT NOT NULL,
            moved_on TEXT NOT NULL,
            UNIQUE(source_type, source_id, sku)
        );
        CREATE TABLE IF NOT EXISTS workspace_demo_clock (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            as_of TEXT NOT NULL
        );
        """
    )


def get_catalog(conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    catalog: dict[str, dict[str, Any]] = {}
    rows = conn.execute("SELECT sku, barcode, name, unit_cost_vnd, safety_stock, target_stock FROM products").fetchall()
    for r in rows:
        sku = r["sku"]
        catalog[sku] = {
            "sku": sku,
            "barcode": r["barcode"] or f"BC-{sku}",
            "name": PRODUCT_DISPLAY_NAMES.get(sku, r["name"]),
            "unit_cost_vnd": r["unit_cost_vnd"],
            "unit_price_vnd": r["unit_cost_vnd"],
            "safety_stock": r["safety_stock"],
            "target_stock": r["target_stock"],
            "in_ai03": True,
        }
    for sku, meta in EXTRA_CATALOG.items():
        if sku not in catalog:
            catalog[sku] = {**meta, "safety_stock": 5, "target_stock": 30, "in_ai03": False}
    return catalog


def get_sku_stock(conn: sqlite3.Connection, sku: str, as_of: str = "2026-12-10") -> int:
    row = conn.execute(
        """
        SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END), 0) AS qty
        FROM stock_movements
        WHERE sku = ? AND moved_on <= ?
        """,
        (sku, as_of),
    ).fetchone()
    in_products = conn.execute("SELECT 1 FROM products WHERE sku = ?", (sku,)).fetchone()
    if in_products:
        return int(row["qty"])
    base = EXTRA_CATALOG.get(sku, {}).get("opening_stock", 0)
    extra = conn.execute(
        """
        SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END), 0) AS qty
        FROM extra_stock_movements
        WHERE sku = ? AND moved_on <= ?
        """,
        (sku, as_of),
    ).fetchone()
    return int(base + extra["qty"])


# ---------------------------------------------------------------------------
# Health & System Status
# ---------------------------------------------------------------------------
@router.get("/health")
def system_health(response: Response):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        db_mode_row = conn.execute("SELECT mode FROM ai03_schema WHERE version=1").fetchone()
        account = conn.execute("SELECT balance_vnd FROM accounts WHERE id=1").fetchone()
    ai_mode = os.getenv("AI02_MODE", "auto").lower()
    ai_provider = os.getenv("AI_PROVIDER", "openai").lower()
    has_key = bool(
        (ai_provider == "gemini" and os.getenv("GEMINI_API_KEY", "").strip())
        or (ai_provider != "gemini" and os.getenv("OPENAI_API_KEY", "").strip())
    )
    effective_ai = "local" if ai_mode == "local" or not has_key else ai_provider
    zalo = get_zalo_status()
    return {
        "status": "ok",
        "backend": {"connected": True, "service": "FastAPI"},
        "database": {
            "connected": True,
            "engine": "SQLite",
            "mode": db_mode_row["mode"] if db_mode_row else "unknown",
            "balance_vnd": account["balance_vnd"] if account else 0,
        },
        "ai": {
            "ready": True,
            "mode": ai_mode,
            "provider": effective_ai,
            "model": os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
            if effective_ai == "gemini"
            else os.getenv("OPENAI_MODEL", "gpt-4o-mini")
            if effective_ai == "openai"
            else "rule-engine-vi",
        },
        "zalo": {
            "configured": bool(zalo.get("configured")),
            "oa_connected": bool(zalo.get("has_access_token")),
            "app_id": zalo.get("app_id"),
        },
        "server_time": now_vn_iso(),
    }


# ---------------------------------------------------------------------------
# Demo Reset (Full or Clean S01 Start)
# ---------------------------------------------------------------------------
class ResetRequest(BaseModel):
    preset: str = Field(default="demo")  # "demo" (seed_demo standard) or "s01_start" (COF001=28 before fulfill)


class DemoClockRequest(BaseModel):
    as_of: date


def require_local_demo(request: Request):
    if os.getenv("CASHFLOW_ENABLE_DEMO_MUTATIONS") != "true" or os.getenv("CASHFLOW_INIT", "demo") != "demo":
        raise HTTPException(404, "Chức năng mô phỏng chưa bật.")
    if request.client is None or request.client.host not in {"127.0.0.1", "::1", "::ffff:127.0.0.1"}:
        raise HTTPException(403, "Chức năng mô phỏng chỉ dùng trên máy phát triển.")


@router.post("/demo/clock", dependencies=[Depends(require_local_demo)])
def set_demo_clock(body: DemoClockRequest):
    day = body.as_of.isoformat()
    with db_session() as conn:
        conn.execute(
            "INSERT INTO workspace_demo_clock (id,as_of) VALUES (1,?) "
            "ON CONFLICT(id) DO UPDATE SET as_of=excluded.as_of",
            (day,),
        )
    return {"as_of": day}


def _current_demo_day(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT as_of FROM workspace_demo_clock WHERE id = 1").fetchone()
    return row["as_of"] if row and row["as_of"] else "2026-12-10"


@router.post("/demo/reset", dependencies=[Depends(require_local_demo)])
def reset_demo_workspace(
    body: ResetRequest | None = None,
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    preset = (body.preset if body else "demo") or "demo"

    with db_session() as conn:
        for tbl in (
            "payment_events",
            "workspace_demo_clock",
            "payment_requests",
            "import_batches",
            "order_items",
            "orders",
            "approved_inbound_docs",
            "extra_stock_movements",
            "promises",
            "bills",
            "stock_movements",
            "sales_history",
            "purchase_history",
            "products",
        ):
            conn.execute(f"DELETE FROM {tbl}")

        if preset == "live_empty":
            conn.execute("UPDATE accounts SET balance_vnd = 0 WHERE id = 1")
            conn.execute("UPDATE ai03_schema SET mode = 'live' WHERE version = 1")
            return {"ok": True, "preset": preset, "balance_vnd": 0}

        conn.execute("UPDATE accounts SET balance_vnd = 30000000 WHERE id = 1")
        conn.execute("UPDATE ai03_schema SET mode = 'demo' WHERE version = 1")
        seed_demo(conn)
        now = now_vn_iso()

        if preset == "s01_start":
            conn.execute("DELETE FROM stock_movements WHERE source_type = 'ORDER_FULFILL' AND source_id = 'ORD-001'")
            conn.execute("DELETE FROM promises")
            conn.execute("DELETE FROM bills")
            conn.execute("INSERT INTO sales_history (sku,sale_on,quantity) VALUES ('COF001','2026-12-11',5)")
            return {"ok": True, "preset": preset, "balance_vnd": 30_000_000}

        if preset == "cash_only":
            conn.execute("UPDATE accounts SET balance_vnd = 25000000 WHERE id = 1")
            conn.execute("UPDATE bills SET amount_vnd = 65000000 WHERE bill_id = 'PAY-001'")
            conn.execute("UPDATE promises SET due_date = '2026-12-14', status = 'scheduled' WHERE promise_id = 'PROM-002'")
            conn.execute("DELETE FROM stock_movements WHERE sku = 'COF001'")
            conn.execute(
                "INSERT INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on) VALUES ('COF001', 'IN', 35, 'OPENING', 'OPEN-01', '2026-11-01')"
            )
            conn.execute(
                "INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES ('PR-1', 'INV-001', 20000000, 'DEMO-QR-001', 'pending', ?)",
                (now,),
            )
            return {"ok": True, "preset": preset, "balance_vnd": 25_000_000}

        if preset == "watch":
            conn.execute("UPDATE accounts SET balance_vnd = 75000000 WHERE id = 1")
            conn.execute("UPDATE bills SET amount_vnd = 40000000 WHERE bill_id = 'PAY-001'")
            conn.execute("UPDATE promises SET due_date = '2026-12-15', status = 'scheduled' WHERE promise_id = 'PROM-002'")
            conn.execute("DELETE FROM stock_movements WHERE sku = 'COF001'")
            conn.execute(
                "INSERT INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on) VALUES ('COF001', 'IN', 11, 'OPENING', 'OPEN-01', '2026-11-01')"
            )
            conn.execute(
                "INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES ('PR-1', 'INV-001', 20000000, 'DEMO-QR-001', 'pending', ?)",
                (now,),
            )
            return {"ok": True, "preset": preset, "balance_vnd": 75_000_000}

        if preset == "ok":
            conn.execute("UPDATE accounts SET balance_vnd = 95000000 WHERE id = 1")
            conn.execute("UPDATE bills SET amount_vnd = 40000000 WHERE bill_id = 'PAY-001'")
            conn.execute("DELETE FROM promises")
            conn.execute(
                "INSERT INTO promises (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at) VALUES ('PROM-001', 'INV-001', 25000000, '2026-12-14', 'scheduled', 'Phần còn lại 25tr chuyển ngày 14/12', ?)",
                (now,),
            )
            conn.execute(
                "INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES ('PR-1', 'INV-001', 20000000, 'DEMO-QR-001', 'paid', ?)",
                (now,),
            )
            conn.execute(
                "INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at) VALUES ('TXN-DEMO-001', 'DEMO-QR-001', 20000000, 'recorded', 'INV-001', '2026-12-10', ?)",
                (now,),
            )
            conn.execute("DELETE FROM stock_movements WHERE sku = 'COF001'")
            conn.execute(
                "INSERT INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on) VALUES ('COF001', 'IN', 32, 'OPENING', 'OPEN-01', '2026-11-01')"
            )
            return {"ok": True, "preset": preset, "balance_vnd": 95_000_000}

        conn.execute(
            "INSERT OR IGNORE INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES ('PR-1', 'INV-001', 20000000, 'DEMO-QR-001', 'pending', ?)",
            (now,),
        )

    return {"ok": True, "preset": preset, "balance_vnd": 30_000_000}


# ---------------------------------------------------------------------------
# Minimal Pure-Python XLSX Reader & Writer (stdlib zipfile + xml only)
# ---------------------------------------------------------------------------
def _col_index(cell_ref: str) -> int:
    letters = re.match(r"([A-Z]+)", cell_ref.upper())
    if not letters:
        return 0
    idx = 0
    for ch in letters.group(1):
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


MAX_ZIP_ENTRIES = 200
MAX_ZIP_ENTRY_BYTES = 15 * 1024 * 1024
MAX_ZIP_TOTAL_BYTES = 30 * 1024 * 1024
MAX_XLSX_COLS = 256


def _safe_xml_frombytes(raw: bytes) -> ET.Element:
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("Tệp Excel chứa cấu trúc XML không an toàn.")
    try:
        return ET.fromstring(raw)
    except ET.ParseError as exc:
        raise ValueError("Nội dung XML của tệp Excel bị hỏng.") from exc


def parse_xlsx_bytes(data: bytes) -> tuple[str, list[tuple[int, list[str]]]]:
    """Parse first worksheet of an .xlsx file into (sheet_name, [(excel_row_num, [cell_values...])])."""
    ns = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ValueError("Tệp không phải định dạng Excel (.xlsx) hợp lệ.") from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_ENTRIES:
            raise ValueError("Tệp Excel chứa quá nhiều thành phần nén.")
        total_uncompressed = 0
        for info in infos:
            if info.file_size > MAX_ZIP_ENTRY_BYTES:
                raise ValueError("Nội dung giải nén của tệp Excel vượt giới hạn an toàn.")
            total_uncompressed += info.file_size
        if total_uncompressed > MAX_ZIP_TOTAL_BYTES:
            raise ValueError("Tổng dung lượng giải nén của tệp Excel vượt giới hạn an toàn.")

        def read_limited(member: str) -> bytes:
            with zf.open(member) as fh:
                blob = fh.read(MAX_ZIP_ENTRY_BYTES + 1)
            if len(blob) > MAX_ZIP_ENTRY_BYTES:
                raise ValueError("Nội dung giải nén của tệp Excel vượt giới hạn an toàn.")
            return blob

        names = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = _safe_xml_frombytes(read_limited("xl/sharedStrings.xml"))
            for si in root.findall("main:si", ns):
                parts = [t.text or "" for t in si.findall(".//main:t", ns)]
                shared_strings.append("".join(parts))

        sheet_name = "Orders"
        sheet_index = 0
        target = None
        if "xl/workbook.xml" in names:
            wb = _safe_xml_frombytes(read_limited("xl/workbook.xml"))
            sheets = wb.findall(".//main:sheets/main:sheet", ns)
            sheet_index = next((i for i, element in enumerate(sheets) if element.get("name", "").casefold() == "orders"), 0)
            if sheets:
                sheet_el = sheets[sheet_index]
                sheet_name = sheet_el.get("name", "Orders")
                rel_id = sheet_el.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
                rel_path = "xl/_rels/workbook.xml.rels"
                if rel_id and rel_path in names:
                    rels = _safe_xml_frombytes(read_limited(rel_path))
                    target = next((row.get("Target") for row in rels if row.get("Id") == rel_id), None)

        sheet_path = (target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)) if target else f"xl/worksheets/sheet{sheet_index + 1}.xml"
        if sheet_path not in names:
            raise ValueError("Không tìm thấy trang tính (worksheet) trong tệp Excel.")

        ws = _safe_xml_frombytes(read_limited(sheet_path))
        rows_out: list[tuple[int, list[str]]] = []
        for idx_r, row_el in enumerate(ws.findall(".//main:sheetData/main:row", ns), start=1):
            row_num = int(row_el.attrib.get("r", idx_r))
            cells: dict[int, str] = {}
            max_c = 0
            for c_el in row_el.findall("main:c", ns):
                ref = c_el.attrib.get("r", "")
                col_i = _col_index(ref) if ref else len(cells)
                if col_i < 0 or col_i >= MAX_XLSX_COLS:
                    raise ValueError("Tệp Excel chứa tham chiếu cột vượt giới hạn cho phép.")
                max_c = max(max_c, col_i)
                ctype = c_el.attrib.get("t", "")
                val = ""
                if ctype == "s":
                    v_el = c_el.find("main:v", ns)
                    if v_el is not None and v_el.text and v_el.text.isdigit():
                        s_i = int(v_el.text)
                        val = shared_strings[s_i] if 0 <= s_i < len(shared_strings) else ""
                elif ctype == "inlineStr":
                    val = "".join(t.text or "" for t in c_el.findall(".//main:t", ns))
                else:
                    v_el = c_el.find("main:v", ns)
                    val = (v_el.text or "").strip() if v_el is not None else ""
                cells[col_i] = val.strip()
            row_vals = [cells.get(i, "") for i in range(max_c + 1)]
            if any(v != "" for v in row_vals):
                rows_out.append((row_num, row_vals))
        return sheet_name, rows_out


def build_xlsx_bytes(sheets: list[tuple[str, list[list[Any]]]]) -> bytes:
    """Generate a standards-compliant multi-sheet OOXML .xlsx workbook using stdlib only."""
    buf = io.BytesIO()

    def col_letter(i: int) -> str:
        res = ""
        n = i + 1
        while n > 0:
            n, rem = divmod(n - 1, 26)
            res = chr(65 + rem) + res
        return res

    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        sheet_entries = []
        rels_entries = []
        override_entries = []
        for idx, (title, rows) in enumerate(sheets, start=1):
            safe_title = re.sub(r"[\\/*?:\[\]]", "", title)[:31] or f"Sheet{idx}"
            sheet_entries.append(
                f'<sheet name="{xml_escape(safe_title)}" sheetId="{idx}" r:id="rId{idx}"/>'
            )
            rels_entries.append(
                f'<Relationship Id="rId{idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{idx}.xml"/>'
            )
            override_entries.append(
                f'<Override PartName="/xl/worksheets/sheet{idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )
            row_xml_parts = []
            for r_i, row in enumerate(rows, start=1):
                c_xml_parts = []
                for c_i, val in enumerate(row):
                    ref = f"{col_letter(c_i)}{r_i}"
                    if isinstance(val, (int, float)) and not isinstance(val, bool):
                        c_xml_parts.append(f'<c r="{ref}"><v>{val}</v></c>')
                    else:
                        text = "" if val is None else str(val)
                        c_xml_parts.append(f'<c r="{ref}" t="inlineStr"><is><t>{xml_escape(text)}</t></is></c>')
                row_xml_parts.append(f'<row r="{r_i}">{"".join(c_xml_parts)}</row>')
            ws_xml = (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f'<sheetData>{"".join(row_xml_parts)}</sheetData>'
                "</worksheet>"
            )
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", ws_xml.encode("utf-8"))

        content_types = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            f'{"".join(override_entries)}'
            "</Types>"
        )
        root_rels = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>"
        )
        workbook_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f'<sheets>{"".join(sheet_entries)}</sheets>'
            "</workbook>"
        )
        wb_rels = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'{"".join(rels_entries)}'
            "</Relationships>"
        )
        zf.writestr("[Content_Types].xml", content_types.encode("utf-8"))
        zf.writestr("_rels/.rels", root_rels.encode("utf-8"))
        zf.writestr("xl/workbook.xml", workbook_xml.encode("utf-8"))
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels.encode("utf-8"))
    return buf.getvalue()


def _parse_int(value: str) -> int | None:
    raw = str(value).strip()
    if not re.fullmatch(r"(?:\d+|\d{1,3}(?:[., ]\d{3})+)", raw):
        return None
    cleaned = re.sub(r"[., ]", "", raw)
    try:
        n = int(cleaned)
        return n if n <= MAX_VND else None
    except ValueError:
        return None


def validate_order_rows(
    sheet_name: str,
    rows: list[tuple[int, list[str]]],
    catalog: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    if len(rows) < 2:
        raise ValueError("File Excel cần có dòng tiêu đề và ít nhất 1 dòng dữ liệu đơn hàng.")

    headers = [h.strip().lower() for h in rows[0][1]]

    def col_of(*candidates: str) -> int | None:
        for i, h in enumerate(headers):
            for c in candidates:
                if c in h:
                    return i
        return None

    idx_order = col_of("order", "mã đơn", "ma don")
    idx_cust = col_of("customer", "khách", "khach")
    idx_sku = col_of("sku", "mã hàng", "ma hang", "mã sp")
    idx_qty = col_of("qty", "quantity", "số lượng", "so luong")
    idx_price = col_of("price", "đơn giá", "don gia")

    if idx_sku is None or idx_qty is None:
        raise ValueError("Thiếu cột bắt buộc: SKU và Số lượng (Quantity/Qty).")

    valid_rows: list[dict[str, Any]] = []
    error_rows: list[dict[str, Any]] = []
    order_id = "ORD-001"
    customer_name = "Quán Cà Phê Mộc (Chị Lan)"

    for row_num, vals in rows[1:]:
        def get_col(idx: int | None) -> str:
            if idx is None or idx >= len(vals):
                return ""
            return vals[idx].strip()

        row_order = get_col(idx_order)
        if row_order:
            order_id = row_order
        row_cust = get_col(idx_cust)
        if row_cust:
            customer_name = row_cust

        sku = get_col(idx_sku).upper()
        qty_raw = get_col(idx_qty)
        qty = _parse_int(qty_raw)
        price_raw = get_col(idx_price)
        price_override = _parse_int(price_raw) if price_raw else None

        reasons: list[str] = []
        if not sku:
            reasons.append("Thiếu mã SKU.")
        elif sku not in catalog:
            reasons.append(f"Mã SKU '{sku}' không tồn tại trong danh mục kho.")

        if qty is None or qty <= 0:
            reasons.append(f"Số lượng '{qty_raw}' phải là số nguyên dương.")
        if price_raw and (price_override is None or price_override <= 0):
            reasons.append(f"Đơn giá '{price_raw}' phải là số nguyên dương.")

        if reasons:
            error_rows.append(
                {
                    "sheet": sheet_name,
                    "row": row_num,
                    "order_id": row_order or order_id,
                    "customer_name": row_cust or customer_name,
                    "sku": sku or "—",
                    "qty": qty if qty is not None else qty_raw,
                    "unit_price_vnd": price_override,
                    "line_total_vnd": None,
                    "valid": False,
                    "error": " ".join(reasons),
                }
            )
        else:
            meta = catalog[sku]
            unit_price = price_override if (price_override and price_override > 0) else int(meta["unit_price_vnd"])
            line_total = qty * unit_price
            valid_rows.append(
                {
                    "sheet": sheet_name,
                    "row": row_num,
                    "order_id": row_order or order_id,
                    "customer_name": row_cust or customer_name,
                    "sku": sku,
                    "product_name": meta["name"],
                    "qty": qty,
                    "unit_price_vnd": unit_price,
                    "line_total_vnd": line_total,
                    "valid": True,
                    "error": None,
                }
            )

    total_vnd = sum(r["line_total_vnd"] for r in valid_rows)
    return {
        "sheet": sheet_name,
        "order_id": order_id,
        "customer_name": customer_name,
        "rows": sorted(valid_rows + error_rows, key=lambda x: x["row"]),
        "valid_count": len(valid_rows),
        "error_count": len(error_rows),
        "total_vnd": total_vnd,
        "can_commit": len(error_rows) == 0 and len(valid_rows) > 0,
    }


# ---------------------------------------------------------------------------
# Step 1: Excel Import (Preview, Commit, Sample Downloads)
# ---------------------------------------------------------------------------
@router.get("/orders/sample-excel/{kind}")
def download_sample_excel(kind: str):
    if kind == "error":
        rows = [
            ["OrderID", "Customer", "SKU", "Qty", "UnitPrice"],
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "COF001", 15, 1200000],
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "MIL001", 25, 1080000],
            [],
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "SKU_999", 1, 1080000],
        ]
        filename = "don_hang_loi_SKU_999.xlsx"
    elif kind == "valid":
        rows = [
            ["OrderID", "Customer", "SKU", "Qty", "UnitPrice"],
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "COF001", 15, 1200000],
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "MIL001", 25, 1080000],
        ]
        filename = "don_hang_chuan_ORD_001.xlsx"
    else:
        raise HTTPException(404, "Chỉ hỗ trợ mẫu 'valid' hoặc 'error'.")

    payload = build_xlsx_bytes([
        ("Customers", [["CustomerID", "Customer"], ["CUS-001", "Quán Cà Phê Mộc (Chị Lan)"]]),
        ("Products", [["SKU", "UnitPrice"], ["COF001", 1200000], ["MIL001", 1080000]]),
        ("Orders", rows),
    ])
    return StreamingResponse(
        io.BytesIO(payload),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )


@router.post("/imports/excel/preview")
@router.post("/orders/import/preview")
async def preview_excel_order(
    file: UploadFile = File(...),
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    data = await file.read(5 * 1024 * 1024 + 1)
    await file.close()
    if not data:
        raise HTTPException(422, "Tệp Excel trống.")
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(413, "Tệp vượt giới hạn 5 MiB.")

    file_hash = hashlib.sha256(data).hexdigest()
    conn = connect()
    try:
        ensure_ops_tables(conn)
        duplicate = conn.execute(
            "SELECT order_id, filename, created_at, total_vnd FROM import_batches WHERE file_hash = ?",
            (file_hash,),
        ).fetchone()
        catalog = get_catalog(conn)
        conn.commit()
    finally:
        conn.close()

    try:
        sheet_name, rows = parse_xlsx_bytes(data)
        parsed = validate_order_rows(sheet_name, rows, catalog)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None

    return {
        **parsed,
        "filename": file.filename or "upload.xlsx",
        "file_size": len(data),
        "file_hash": file_hash,
        "is_duplicate": duplicate is not None,
        "duplicate_info": dict(duplicate) if duplicate else None,
    }


@router.post("/imports/excel/commit", status_code=201)
@router.post("/orders/import/commit", status_code=201)
async def commit_excel_order(
    file: UploadFile = File(...),
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    data = await file.read(5 * 1024 * 1024 + 1)
    await file.close()
    if not data:
        raise HTTPException(422, "Tệp Excel trống.")
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(413, "Tệp vượt giới hạn 5 MiB.")

    file_hash = hashlib.sha256(data).hexdigest()
    conn = connect()
    try:
        ensure_ops_tables(conn)
        conn.execute("BEGIN IMMEDIATE")
        existing_batch = conn.execute(
            "SELECT order_id, filename, customer_name, total_vnd, row_count, created_at FROM import_batches WHERE file_hash = ?",
            (file_hash,),
        ).fetchone()
        if existing_batch is not None:
            conn.commit()
            response.status_code = 409
            return {
                "status": "duplicate",
                "message": f"Đã nhận diện tệp trùng (SHA-256 khớp đơn {existing_batch['order_id']}). Không tạo đơn hàng mới.",
                "order_id": existing_batch["order_id"],
                "file_hash": file_hash,
                "total_vnd": existing_batch["total_vnd"],
            }

        try:
            sheet_name, rows = parse_xlsx_bytes(data)
            catalog = get_catalog(conn)
            parsed = validate_order_rows(sheet_name, rows, catalog)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

        if not parsed["can_commit"]:
            raise HTTPException(
                422,
                f"Tệp còn {parsed['error_count']} dòng lỗi (không tự ý sửa dữ liệu). Vui lòng kiểm tra và tải lại tệp đúng.",
            )

        order_id = parsed["order_id"]
        now = now_vn_iso()

        if conn.execute("SELECT 1 FROM orders WHERE order_id = ?", (order_id,)).fetchone():
            raise HTTPException(409, "Mã đơn đã tồn tại.")
        if any(r["order_id"] != order_id or r["customer_name"] != parsed["customer_name"] for r in parsed["rows"]):
            raise HTTPException(422, "Mỗi tệp chỉ được chứa một mã đơn và một khách hàng.")
        conn.execute(
            "INSERT INTO orders (order_id, customer_name, status, total_vnd, invoice_id, file_hash, created_at) "
            "VALUES (?, ?, 'confirmed', ?, NULL, ?, ?)",
            (order_id, parsed["customer_name"], parsed["total_vnd"], file_hash, now),
        )
        conn.executemany(
            "INSERT INTO order_items (order_id, sku, product_name, qty, unit_price_vnd, line_total_vnd) VALUES (?, ?, ?, ?, ?, ?)",
            [(order_id, r["sku"], r["product_name"], r["qty"], r["unit_price_vnd"], r["line_total_vnd"]) for r in parsed["rows"]],
        )

        conn.execute(
            """
            INSERT INTO import_batches (file_hash, filename, order_id, customer_name, total_vnd, row_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (file_hash, file.filename or "upload.xlsx", order_id, parsed["customer_name"], parsed["total_vnd"], parsed["valid_count"], now),
        )

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {
        "status": "committed",
        "message": f"Đã nhập thành công đơn {order_id} ({parsed['valid_count']} dòng hàng, tổng {parsed['total_vnd']:,} đ).",
        "order_id": order_id,
        "customer_name": parsed["customer_name"],
        "total_vnd": parsed["total_vnd"],
        "file_hash": file_hash,
        "items": parsed["rows"],
    }


@router.get("/orders")
def list_orders(response: Response):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        orders = [dict(r) for r in conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()]
        for o in orders:
            o["items"] = [
                dict(i) for i in conn.execute("SELECT * FROM order_items WHERE order_id = ? ORDER BY id", (o["order_id"],)).fetchall()
            ]
        batches = [dict(b) for b in conn.execute("SELECT * FROM import_batches ORDER BY created_at DESC").fetchall()]
    return {"orders": orders, "batches": batches}


# ---------------------------------------------------------------------------
# Step 2: Warehouse Barcode Fulfillment & PDF Invoice Generation
# ---------------------------------------------------------------------------
@router.get("/inventory/products")
def list_inventory_products(
    as_of: date | None = Query(None),
    order_id: str = Query("ORD-001"),
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        eff_day = as_of.isoformat() if as_of else _current_demo_day(conn)
        catalog = get_catalog(conn)
        out = []
        for sku, meta in catalog.items():
            stock = get_sku_stock(conn, sku, eff_day)
            table = "stock_movements" if meta["in_ai03"] else "extra_stock_movements"
            sql = f"SELECT COALESCE(SUM(quantity),0) FROM {table} WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id=?"
            fulfilled_ord001 = conn.execute(sql, (sku, "ORD-001")).fetchone()[0]
            fulfilled_order = conn.execute(sql, (sku, order_id)).fetchone()[0]
            expected = conn.execute("SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id=? AND sku=?", (order_id, sku)).fetchone()[0]
            out.append(
                {
                    **meta,
                    "stock": stock,
                    "ord001_fulfilled_qty": fulfilled_ord001,
                    "order_fulfilled_qty": fulfilled_order,
                    "order_qty": expected,
                }
            )
    return {"as_of": eff_day, "products": out}


@router.get("/products/barcode/{code}")
def lookup_barcode(code: str, order_id: str = Query("ORD-001"), as_of: date | None = Query(None)):
    rows = list_inventory_products(as_of, order_id)["products"]
    code = code.strip().upper()
    product = next((row for row in rows if code in {row["sku"].upper(), row["barcode"].upper()}), None)
    if not product:
        raise HTTPException(404, "Không tìm thấy mã sản phẩm.")
    remaining = product["stock"] - product["order_qty"]
    return {**product, "stock_qty": product["stock"], "order_context": {
        "in_order": product["order_qty"] > 0, "required_qty": product["order_qty"],
        "remaining_after_fulfill": remaining, "will_trigger_reorder": remaining <= product["safety_stock"],
    }}


class FulfillRequest(BaseModel):
    barcode_or_sku: str = Field(min_length=1, max_length=100)
    quantity: int = Field(gt=0, le=10000)
    order_id: str = Field(default="ORD-001", min_length=1, max_length=60)
    moved_on: str = Field(default="2026-12-10")


def invoice_for_order(order_id: str) -> str:
    return "INV-" + order_id[4:] if re.fullmatch(r"ORD-[a-zA-Z0-9-]+", order_id) else "INV-ORDER:" + order_id


@router.post("/inventory/fulfill")
def fulfill_by_barcode(body: FulfillRequest, response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        moved_on = date.fromisoformat(body.moved_on)
    except ValueError:
        raise HTTPException(422, "Ngày xuất kho không hợp lệ.") from None
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        return fulfill_sku(conn, body, moved_on, response)


def fulfill_sku(conn, body, moved_on, response):
    order = conn.execute("SELECT * FROM orders WHERE order_id = ?", (body.order_id,)).fetchone()
    if order is None:
        raise HTTPException(404, "Đơn hàng chưa được nhập.")
    code = body.barcode_or_sku.strip().upper()
    catalog = get_catalog(conn)
    matched = next((item for item in catalog.values() if code in {item["sku"].upper(), item["barcode"].upper()}), None)
    if matched is None:
        raise HTTPException(404, "Không tìm thấy sản phẩm khớp mã.")
    sku = matched["sku"]
    expected = conn.execute("SELECT SUM(qty) FROM order_items WHERE order_id=? AND sku=?", (body.order_id, sku)).fetchone()[0]
    if not expected:
        raise HTTPException(422, "Sản phẩm không thuộc đơn hàng.")
    before = get_sku_stock(conn, sku, body.moved_on)
    table = "stock_movements" if matched["in_ai03"] else "extra_stock_movements"
    invoice_id = invoice_for_order(body.order_id)
    previous_bill = conn.execute("SELECT amount_vnd,direction FROM bills WHERE bill_id=?", (invoice_id,)).fetchone()
    if previous_bill and (previous_bill["direction"] != "receivable" or previous_bill["amount_vnd"] != order["total_vnd"]):
        raise HTTPException(409, "Số tiền hóa đơn đã có lệch tổng đơn. Cần đối chiếu trước khi xuất.")
    fields = dict(sku=sku, barcode=matched["barcode"], product_name=matched["name"],
                  order_id=body.order_id, invoice_total_vnd=order["total_vnd"])
    already = conn.execute(
        f"SELECT quantity FROM {table} WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id=?",
        (sku, body.order_id),
    ).fetchone()
    if already:
        response.status_code = 409
        return dict(**fields, status="already_fulfilled",
                    invoice_id=invoice_id if order["invoice_id"] == invoice_id else None,
                    quantity=already["quantity"], stock_before=before + already["quantity"], stock_after=before,
                    message="Mã hàng này đã xuất cho đơn. Tồn kho giữ nguyên.")
    if body.quantity != expected:
        raise HTTPException(422, "Số lượng xuất phải bằng số lượng mã hàng trong đơn.")
    if body.quantity > before:
        raise HTTPException(409, "Tồn kho không đủ.")
    conn.execute(
        f"INSERT INTO {table} (sku, direction, quantity, source_type, source_id, moved_on) VALUES (?, 'OUT', ?, 'ORDER_FULFILL', ?, ?)",
        (sku, body.quantity, body.order_id, moved_on.isoformat()),
    )
    shipped = {row[0] for row in conn.execute(
        "SELECT sku FROM stock_movements WHERE source_type='ORDER_FULFILL' AND source_id=? "
        "UNION SELECT sku FROM extra_stock_movements WHERE source_type='ORDER_FULFILL' AND source_id=?",
        (body.order_id, body.order_id),
    )}
    needed = {row[0] for row in conn.execute("SELECT sku FROM order_items WHERE order_id=?", (body.order_id,))}
    complete = needed <= shipped
    if complete:
        if previous_bill is None:
            conn.execute(
                "INSERT INTO bills (bill_id, title, direction, amount_vnd, due_date, status, created_at) "
                "VALUES (?, ?, 'receivable', ?, ?, 'unpaid', ?)",
                (invoice_id, order["customer_name"], order["total_vnd"], (moved_on + timedelta(days=5)).isoformat(), now_vn_iso()),
            )
        conn.execute("UPDATE orders SET status='fulfilled', invoice_id=? WHERE order_id=?", (invoice_id, body.order_id))

    return dict(**fields, status="fulfilled" if complete else "partial",
                invoice_id=invoice_id if complete else None, quantity=body.quantity,
                stock_before=before, stock_after=before - body.quantity,
                message="Đã xuất đủ hàng và lập hóa đơn." if complete else "Quét các mã còn lại để lập hóa đơn.")


class ScannedItem(BaseModel):
    sku: str = Field(min_length=1, max_length=120)
    qty: int = Field(gt=0, strict=True)


class BulkFulfillRequest(BaseModel):
    scanned_items: list[ScannedItem] = Field(min_length=1, max_length=500)
    moved_on: date = Field(default=date(2026, 12, 10))


@router.post("/orders/{order_id}/fulfill")
def fulfill_order(order_id: str, body: BulkFulfillRequest, response: Response):
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        order = conn.execute("SELECT status,invoice_id FROM orders WHERE order_id=?", (order_id,)).fetchone()
        if not order:
            raise HTTPException(404, "Không tìm thấy đơn hàng.")
        if order["status"] == "fulfilled" and order["invoice_id"] == invoice_for_order(order_id):
            response.status_code = 409
            return dict(status="already_fulfilled", code="ORDER_ALREADY_FULFILLED", invoice_id=order["invoice_id"])
        required = {row[0] for row in conn.execute("SELECT sku FROM order_items WHERE order_id=?", (order_id,))}
        shipped = {row[0] for row in conn.execute(
            "SELECT sku FROM stock_movements WHERE source_type='ORDER_FULFILL' AND source_id=? "
            "UNION SELECT sku FROM extra_stock_movements WHERE source_type='ORDER_FULFILL' AND source_id=?",
            (order_id, order_id),
        )}
        selected = {item.sku.strip().upper() for item in body.scanned_items}
        if len(selected) != len(body.scanned_items) or selected != required - shipped:
            raise HTTPException(422, "Cần quét đúng một lần mỗi SKU chưa xuất.")
        updates = []
        for item in body.scanned_items:
            payload = FulfillRequest(barcode_or_sku=item.sku, quantity=item.qty, order_id=order_id, moved_on=body.moved_on.isoformat())
            result = fulfill_sku(conn, payload, body.moved_on, response)
            updates.append({key: result[key] for key in ("sku", "stock_before", "stock_after")})
        if not result["invoice_id"]:
            raise HTTPException(422, "Đơn hàng chưa xuất đủ.")
        invoice_id = result["invoice_id"]
        return dict(status="fulfilled", order_id=order_id, stock_updates=updates,
                    invoice=dict(invoice_id=invoice_id, total_vnd=result["invoice_total_vnd"], pdf_url="/api/invoices/" + quote(invoice_id, safe="") + "/pdf"))



def build_invoice_pdf(invoice_id, bill, order_id, items, demo):
    script_root = Path(__file__).resolve().parents[3]
    fonts = (
        script_root / "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf",
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path(os.getenv("WINDIR", "C:/Windows")) / "Fonts/arial.ttf",
    )
    font = next((candidate for candidate in fonts if candidate.is_file()), None)
    if font is None:
        raise HTTPException(503, "Máy chủ cần font DejaVu Sans hoặc Arial để xuất PDF tiếng Việt.")
    font_name = "InvoiceSans"
    if font_name not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(font_name, str(font)))
    output = io.BytesIO()
    pdf = Canvas(output, pagesize=(595, 842))
    pdf.setTitle("Hóa đơn bán hàng " + invoice_id)
    y = 782
    def line(value, size=11, color="#1F2937"):
        nonlocal y
        text = str(value).replace("\n", " ").replace("\r", " ")
        words = text.split()
        part = ""
        def draw(chunk):
            nonlocal y
            if y < 55:
                pdf.showPage()
                y = 782
            pdf.setFont(font_name, size)
            pdf.setFillColor(HexColor(color))
            pdf.drawString(48, y, chunk)
            y -= size + 8
        for word in words:
            candidate = (part + " " + word).strip()
            if part and pdfmetrics.stringWidth(candidate, font_name, size) > 499:
                draw(part)
                part = word
            else:
                part = candidate
        if part:
            draw(part)
    line("HÓA ĐƠN BÁN HÀNG", 22)
    if demo:
        line("Demo — Chứng từ minh họa", 13, "#BA121F")
    line("Mã hóa đơn: " + invoice_id)
    if order_id:
        line("Mã đơn hàng: " + order_id)
    line("Khách hàng: " + bill["title"])
    line("Hạn thanh toán: " + (bill["due_date"] or "Chờ xác nhận"))
    for item in items:
        line(f"{item['sku']} · {item['product_name']}")
        line(f"Số lượng: {item['qty']}   |   Đơn giá: {item['unit_price_vnd']:,} đ   |   Thành tiền: {item['line_total_vnd']:,} đ".replace(",", "."), 10)
    line(f"TỔNG CỘNG: {bill['amount_vnd']:,} đ".replace(",", "."), 15, "#BA121F")
    pdf.save()
    return output.getvalue()


@router.get("/invoices/{invoice_id}/document")
@router.get("/invoices/{invoice_id}/pdf")
def get_invoice_pdf(
    invoice_id: str,
    download: bool = Query(False),
):
    with db_session() as conn:
        bill = conn.execute("SELECT * FROM bills WHERE bill_id = ? AND direction='receivable'", (invoice_id,)).fetchone()
        if bill is None:
            raise HTTPException(404, "Chưa có hóa đơn bán hàng.")
        linked = conn.execute("SELECT order_id FROM orders WHERE invoice_id=? AND status='fulfilled' LIMIT 2", (invoice_id,)).fetchall()
        if len(linked) > 1:
            raise HTTPException(409, "Hóa đơn cũ đang gắn với nhiều đơn. Cần đối chiếu dữ liệu trước khi phát hành.")
        order = linked[0] if linked else None
        order_id = order["order_id"] if order else None
        items = conn.execute("SELECT * FROM order_items WHERE order_id=? ORDER BY id", (order_id,)).fetchall() if order else []
        demo = conn.execute("SELECT mode FROM ai03_schema WHERE version=1").fetchone()[0] == "demo"
    pdf_bytes = build_invoice_pdf(invoice_id, bill, order_id, items, demo)
    invoice_id = re.sub(r"[^a-zA-Z0-9_-]", "_", invoice_id)
    disp = "attachment" if download else "inline"
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'{disp}; filename="{invoice_id}.pdf"',
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------------------------
# Step 3: Idempotent Inbound OCR Payable Approval
# ---------------------------------------------------------------------------
class InboundApprovalFields(BaseModel):
    supplier_name: str = Field(min_length=1, max_length=200)
    invoice_no: str = Field(min_length=1, max_length=100)
    due_on: date
    total_vnd: int = Field(gt=0, le=MAX_VND)


class ApproveInboundRequest(InboundApprovalFields):
    doc_id: str = Field(min_length=1, max_length=120)


@router.post("/inbound-docs/{doc_id}/approve")
def approve_inbound_by_path(doc_id: str, body: InboundApprovalFields, response: Response):
    return approve_inbound_doc(ApproveInboundRequest(doc_id=doc_id, **body.model_dump()), response)


@router.post("/inbound-docs/approve")
def approve_inbound_doc(
    body: ApproveInboundRequest,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    supplier = body.supplier_name.strip()
    number = body.invoice_no.strip().upper()
    doc_key = supplier.casefold() + "::" + number
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            "SELECT payable_id, amount_vnd, due_on FROM approved_inbound_docs WHERE doc_key=? OR (invoice_no=? AND lower(supplier_name)=lower(?))",
            (doc_key, number, supplier),
        ).fetchone()
        if existing:
            response.status_code = 409
            return dict(existing, status="already_approved", message="Chứng từ đã được duyệt.")
        due = body.due_on.isoformat()
        known_demo = number == "IN-2026-01" and conn.execute("SELECT mode FROM ai03_schema WHERE version=1").fetchone()[0] == "demo"
        seeded = conn.execute(
            "SELECT bill_id FROM bills WHERE bill_id='PAY-001' AND amount_vnd=? AND due_date=? "
            "AND NOT EXISTS (SELECT 1 FROM approved_inbound_docs WHERE payable_id='PAY-001')",
            (body.total_vnd, due),
        ).fetchone() if known_demo else None
        demo_id_free = known_demo and not conn.execute("SELECT 1 FROM bills WHERE bill_id='PAY-001'").fetchone()
        payable_id = "PAY-001" if seeded or demo_id_free else "PAY-" + hashlib.sha256(doc_key.encode()).hexdigest()[:20].upper()
        now = now_vn_iso()
        if not seeded:
            conn.execute(
                "INSERT INTO bills (bill_id, title, direction, amount_vnd, due_date, status, created_at) "
                "VALUES (?, ?, 'payable', ?, ?, 'unpaid', ?)",
                (payable_id, f"{supplier} ({number})", body.total_vnd, due, now),
            )
        conn.execute(
            "INSERT INTO approved_inbound_docs (doc_key,payable_id,invoice_no,supplier_name,amount_vnd,due_on,approved_at) VALUES (?,?,?,?,?,?,?)",
            (doc_key, payable_id, number, supplier, body.total_vnd, due, now),
        )
        return dict(status="approved", payable_id=payable_id, amount_vnd=body.total_vnd, due_on=due,
                    message="Đã ghi nhận khoản phải trả.")


@router.get("/inbound-docs/sample/IN-2026-01.pdf")
def get_sample_inbound_pdf():
    sample_path = Path(__file__).resolve().parents[3] / "fixtures" / "ai02" / "IN-2026-01.pdf"
    if not sample_path.exists():
        raise HTTPException(404, "Không tìm thấy tệp mẫu IN-2026-01.pdf.")
    return StreamingResponse(
        io.BytesIO(sample_path.read_bytes()),
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'inline; filename="IN-2026-01.pdf"',
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------------------------
# Step 5: QR Payment Requests & Idempotent Webhook Reconciliation
# ---------------------------------------------------------------------------
class PaymentRequestCreate(BaseModel):
    invoice_id: str = Field(min_length=1, max_length=100)
    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)


class WebhookEvent(BaseModel):
    transaction_id: str = Field(min_length=1, max_length=100)
    reference: str = Field(min_length=1, max_length=100)
    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)
    recorded_on: date | None = None


@router.post("/payment-requests", status_code=201)
def create_payment_request(
    body: PaymentRequestCreate,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        bill = conn.execute(
            "SELECT bill_id, amount_vnd, status, direction FROM bills WHERE bill_id = ?",
            (body.invoice_id,),
        ).fetchone()
        if bill is None or bill["direction"] != "receivable" or bill["status"] != "unpaid":
            raise HTTPException(404, "Không tìm thấy hóa đơn phải thu chưa thanh toán.")

        paid_row = conn.execute(
            "SELECT COALESCE(SUM(amount_vnd), 0) AS paid FROM payment_events WHERE invoice_id = ? AND result = 'recorded'",
            (body.invoice_id,),
        ).fetchone()
        rem = int(bill["amount_vnd"]) - int(paid_row["paid"])
        if body.amount_vnd > rem:
            raise HTTPException(422, f"Số tiền QR vượt quá phần còn nợ ({rem:,} đ).")

        existing_ids = [r[0] for r in conn.execute("SELECT request_id FROM payment_requests").fetchall()]
        max_seq = 0
        for rid in existing_ids:
            m = re.fullmatch(r"PR-(\d+)", str(rid))
            if m:
                max_seq = max(max_seq, int(m.group(1)))
        seq = max_seq + 1
        reference = f"DEMO-QR-{seq:03d}"
        request_id = f"PR-{seq}"
        conn.execute(
            """
            INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at)
            VALUES (?, ?, ?, ?, 'pending', ?)
            """,
            (request_id, body.invoice_id, body.amount_vnd, reference, now_vn_iso()),
        )
    return {
        "request_id": request_id,
        "invoice_id": body.invoice_id,
        "amount_vnd": body.amount_vnd,
        "reference": reference,
        "status": "pending",
    }


@router.post("/payments/webhook", dependencies=[Depends(require_local_demo)])
def payment_webhook(
    event: WebhookEvent,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        seen = conn.execute(
            "SELECT result FROM payment_events WHERE transaction_id = ?",
            (event.transaction_id,),
        ).fetchone()
        if seen is not None:
            return {"result": "duplicate", "transaction_id": event.transaction_id}

        req = conn.execute(
            "SELECT * FROM payment_requests WHERE reference = ?",
            (event.reference,),
        ).fetchone()
        if req is None:
            return {"result": "unknown_reference", "transaction_id": event.transaction_id}

        if req["status"] != "pending":
            result = "request_closed"
        elif event.amount_vnd != req["amount_vnd"]:
            result = "amount_mismatch"
        else:
            result = "recorded"
            remaining = conn.execute(
                "SELECT b.amount_vnd - COALESCE(SUM(e.amount_vnd),0) FROM bills b "
                "LEFT JOIN payment_events e ON e.invoice_id=b.bill_id AND e.result='recorded' "
                "WHERE b.bill_id=? AND b.direction='receivable' AND b.status='unpaid' GROUP BY b.bill_id",
                (req["invoice_id"],),
            ).fetchone()
            if remaining is None or event.amount_vnd > remaining[0]:
                result = "amount_mismatch"

        clock = conn.execute("SELECT as_of FROM workspace_demo_clock WHERE id=1").fetchone()
        rec_date = event.recorded_on.isoformat() if event.recorded_on else (clock[0] if clock else "2026-12-11")
        conn.execute(
            """
            INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (event.transaction_id, event.reference, event.amount_vnd, result, req["invoice_id"], rec_date, now_vn_iso()),
        )

        if result == "amount_mismatch":
            conn.execute("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = ?", (req["request_id"],))
        elif result == "recorded":
            conn.execute("UPDATE payment_requests SET status = 'paid' WHERE request_id = ?", (req["request_id"],))
            conn.execute("UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = 1", (event.amount_vnd,))
            paid_total = conn.execute(
                "SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM payment_events WHERE invoice_id = ? AND result = 'recorded'",
                (req["invoice_id"],),
            ).fetchone()["total"]
            bill_total = conn.execute(
                "SELECT amount_vnd FROM bills WHERE bill_id = ?", (req["invoice_id"],)
            ).fetchone()["amount_vnd"]
            if int(paid_total) >= int(bill_total):
                conn.execute("UPDATE bills SET status = 'paid' WHERE bill_id = ?", (req["invoice_id"],))

    return {"result": result, "transaction_id": event.transaction_id}


@router.post("/demo/payments/simulate", dependencies=[Depends(require_local_demo)])
def simulate_payment(event: WebhookEvent, response: Response):
    result = payment_webhook(event, response)
    with db_session() as conn:
        previous = conn.execute("SELECT result FROM payment_events WHERE transaction_id=?", (event.transaction_id,)).fetchone()
    replay = result["result"] == "duplicate"
    outcome = previous[0] if replay and previous else result["result"]
    return dict(transaction_id=event.transaction_id, idempotent_replay=replay,
                result={"recorded": "matched", "amount_mismatch": "needs_reconciliation"}.get(outcome, outcome),
                reason="AMOUNT_MISMATCH" if outcome == "amount_mismatch" else None,
                ledger_rows_for_tx=int(outcome == "recorded"))


# ---------------------------------------------------------------------------
# Operations Report Export: operations.xlsx
# ---------------------------------------------------------------------------
@router.get("/reports/operations")
def operations_report(as_of: date | None = Query(None)):
    from .ai03 import calculate

    with db_session() as conn:
        eff_date = as_of or date.fromisoformat(_current_demo_day(conn))
        catalog = get_catalog(conn)
        cf = calculate(eff_date, None, 0)
        invoices = cf["invoices"]
        summary = [
            ["Chỉ tiêu", "Giá trị (VNĐ / Đơn vị)"],
            ["Ngày mốc", eff_date.isoformat()],
            ["Doanh thu", sum(item["total_vnd"] for item in invoices)],
            ["Đã thu", sum(item["received_vnd"] for item in invoices)],
            ["Phải thu", sum(max(0, item["total_vnd"] - item["received_vnd"]) for item in invoices)],
            ["Phải trả", sum(item["amount_vnd"] for item in cf["payables"] if item["status"] == "open")],
            ["Tiền mặt", cf["balance_vnd"]],
            ["Đáy dòng tiền 7 ngày", cf["minimum_vnd"]],
        ]
        bills = [["order_id", "invoice_id", "customer", "issued_on", "total_vnd", "paid_vnd", "remaining_vnd"]]
        for invoice in invoices:
            source = conn.execute(
                "SELECT o.order_id, b.created_at, (SELECT MAX(m.moved_on) FROM stock_movements m WHERE m.source_id=o.order_id AND m.source_type='ORDER_FULFILL') AS issued_on "
                "FROM bills b LEFT JOIN orders o ON o.invoice_id=b.bill_id AND o.status='fulfilled' WHERE b.bill_id=? ORDER BY o.created_at LIMIT 1",
                (invoice["invoice_id"],),
            ).fetchone()
            bills.append([source["order_id"] or "", invoice["invoice_id"], invoice["customer_id"],
                          (source["issued_on"] or source["created_at"])[:10], invoice["total_vnd"],
                          invoice["received_vnd"], max(0, invoice["total_vnd"] - invoice["received_vnd"])])
        stock = [["sku", "name", "stock_qty", "reorder_point", "recommended_order_qty", "status"]]
        for item in cf["items"]:
            sku = item["sku"]
            stock.append([sku, catalog.get(sku, {}).get("name", sku), item["stock"], item["reorder_point"],
                          item["order_qty"], "Cần nhập" if item["order_qty"] else "Ổn định"])
    return {"as_of": eff_date.isoformat(), "sheets": [
        {"name": "TongHop", "rows": summary}, {"name": "CongNoBanHang", "rows": bills}, {"name": "TonKhoCanhBao", "rows": stock},
    ]}


@router.get("/reports/operations.xlsx")
def export_operations_xlsx(as_of: date | None = Query(None)):
    report = operations_report(as_of)
    xlsx_bytes = build_xlsx_bytes([(sheet["name"], sheet["rows"]) for sheet in report["sheets"]])
    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="operations.xlsx"',
            "Cache-Control": "no-store",
        },
    )
