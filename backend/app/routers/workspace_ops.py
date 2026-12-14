"""Additive SQLite-backed operational endpoints for CashFlow Guard AI Workspace (S01-S07).

Preserves all existing AI01, AI02, AI03, Ledger, and Zalo contracts without altering core tables.
"""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import io
import os
import re
import sqlite3
import zipfile
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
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
    ensure_ops_tables(conn)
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


def require_local_demo(request: Request):
    if os.getenv("CASHFLOW_ENABLE_DEMO_MUTATIONS") != "true":
        raise HTTPException(404, "Chức năng mô phỏng chưa bật.")
    if request.client is None or request.client.host not in {"127.0.0.1", "::1"}:
        raise HTTPException(403, "Chức năng mô phỏng chỉ dùng trên máy phát triển.")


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

        if preset == "s01_start":
            # Put COF001 at 28 (pre-fulfillment) so the presenter can walk through S01 -> S02 live
            conn.execute("DELETE FROM stock_movements WHERE source_type = 'ORDER_FULFILL' AND source_id = 'ORD-001'")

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


def parse_xlsx_bytes(data: bytes) -> tuple[str, list[tuple[int, list[str]]]]:
    """Parse first worksheet of an .xlsx file into (sheet_name, [(excel_row_num, [cell_values...])])."""
    ns = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ValueError("Tệp không phải định dạng Excel (.xlsx) hợp lệ.") from exc

    with zf:
        names = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("main:si", ns):
                parts = [t.text or "" for t in si.findall(".//main:t", ns)]
                shared_strings.append("".join(parts))

        sheet_name = "Orders"
        if "xl/workbook.xml" in names:
            wb = ET.fromstring(zf.read("xl/workbook.xml"))
            sheet_el = wb.find(".//main:sheets/main:sheet", ns)
            if sheet_el is not None and sheet_el.attrib.get("name"):
                sheet_name = sheet_el.attrib["name"]

        sheet_path = next((n for n in sorted(names) if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)), None)
        if not sheet_path:
            raise ValueError("Không tìm thấy trang tính (worksheet) trong tệp Excel.")

        ws = ET.fromstring(zf.read(sheet_path))
        rows_out: list[tuple[int, list[str]]] = []
        for idx_r, row_el in enumerate(ws.findall(".//main:sheetData/main:row", ns), start=1):
            row_num = int(row_el.attrib.get("r", idx_r))
            cells: dict[int, str] = {}
            max_c = 0
            for c_el in row_el.findall("main:c", ns):
                ref = c_el.attrib.get("r", "")
                col_i = _col_index(ref) if ref else len(cells)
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
    cleaned = re.sub(r"[^\d\-]", "", str(value).strip())
    if not cleaned or cleaned == "-":
        return None
    try:
        return int(cleaned)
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
            ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "SKU_999", 25, 1080000],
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

    payload = build_xlsx_bytes([("DonHang", rows)])
    return StreamingResponse(
        io.BytesIO(payload),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )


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


@router.post("/orders/import/commit")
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

    file_hash = hashlib.sha256(data).hexdigest()
    conn = connect()
    try:
        ensure_ops_tables(conn)
        existing_batch = conn.execute(
            "SELECT order_id, filename, customer_name, total_vnd, row_count, created_at FROM import_batches WHERE file_hash = ?",
            (file_hash,),
        ).fetchone()
        if existing_batch is not None:
            conn.commit()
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

        existing_order = conn.execute("SELECT order_id, status, total_vnd FROM orders WHERE order_id = ?", (order_id,)).fetchone()
        if existing_order is None:
            conn.execute(
                """
                INSERT INTO orders (order_id, customer_name, status, total_vnd, invoice_id, file_hash, created_at)
                VALUES (?, ?, 'confirmed', ?, 'INV-001', ?, ?)
                """,
                (order_id, parsed["customer_name"], parsed["total_vnd"], file_hash, now),
            )
            for r in parsed["rows"]:
                conn.execute(
                    """
                    INSERT INTO order_items (order_id, sku, product_name, qty, unit_price_vnd, line_total_vnd)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (order_id, r["sku"], r["product_name"], r["qty"], r["unit_price_vnd"], r["line_total_vnd"]),
                )
        else:
            conn.execute("UPDATE orders SET file_hash = ? WHERE order_id = ?", (file_hash, order_id))

        conn.execute(
            """
            INSERT INTO import_batches (file_hash, filename, order_id, customer_name, total_vnd, row_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (file_hash, file.filename or "upload.xlsx", order_id, parsed["customer_name"], parsed["total_vnd"], parsed["valid_count"], now),
        )

        # Ensure matching receivable bill INV-001 exists (without duplicating if already seeded)
        inv = conn.execute("SELECT bill_id FROM bills WHERE bill_id = 'INV-001'").fetchone()
        if inv is None:
            conn.execute(
                """
                INSERT INTO bills (bill_id, title, direction, amount_vnd, due_date, status, created_at)
                VALUES ('INV-001', ?, 'receivable', ?, '2026-12-15', 'unpaid', ?)
                """,
                (parsed["customer_name"], parsed["total_vnd"], now),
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
    as_of: str = Query("2026-12-10"),
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        catalog = get_catalog(conn)
        out = []
        for sku, meta in catalog.items():
            stock = get_sku_stock(conn, sku, as_of)
            fulfilled_ord001 = (
                conn.execute(
                    "SELECT quantity FROM stock_movements WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id='ORD-001'",
                    (sku,),
                ).fetchone()
                if meta["in_ai03"]
                else conn.execute(
                    "SELECT quantity FROM extra_stock_movements WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id='ORD-001'",
                    (sku,),
                ).fetchone()
            )
            out.append(
                {
                    **meta,
                    "stock": stock,
                    "ord001_fulfilled_qty": int(fulfilled_ord001["quantity"]) if fulfilled_ord001 else 0,
                }
            )
    return {"as_of": as_of, "products": out}


class FulfillRequest(BaseModel):
    barcode_or_sku: str = Field(min_length=1, max_length=100)
    quantity: int = Field(gt=0, le=10000)
    order_id: str = Field(default="ORD-001", min_length=1, max_length=60)
    moved_on: str = Field(default="2026-12-10")


@router.post("/inventory/fulfill")
def fulfill_by_barcode(
    body: FulfillRequest,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
        catalog = get_catalog(conn)
        code = body.barcode_or_sku.strip().upper()

        matched = None
        for sku, meta in catalog.items():
            if code == sku.upper() or code == str(meta["barcode"]).upper():
                matched = meta
                break
        if matched is None:
            raise HTTPException(404, f"Không tìm thấy sản phẩm khớp mã '{body.barcode_or_sku}'.")

        sku = matched["sku"]
        before_stock = get_sku_stock(conn, sku, body.moved_on)

        if matched["in_ai03"]:
            already = conn.execute(
                "SELECT quantity, moved_on FROM stock_movements WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id=?",
                (sku, body.order_id),
            ).fetchone()
        else:
            already = conn.execute(
                "SELECT quantity, moved_on FROM extra_stock_movements WHERE sku=? AND source_type='ORDER_FULFILL' AND source_id=?",
                (sku, body.order_id),
            ).fetchone()

        if already is not None:
            return {
                "status": "already_fulfilled",
                "sku": sku,
                "barcode": matched["barcode"],
                "product_name": matched["name"],
                "order_id": body.order_id,
                "invoice_id": "INV-001",
                "invoice_total_vnd": 45_000_000,
                "quantity": int(already["quantity"]),
                "stock_before": before_stock + int(already["quantity"]),
                "stock_after": before_stock,
                "message": f"Đơn {body.order_id} ({sku}) đã được xuất kho trước đó ({already['quantity']} thùng). Không trừ kho lặp.",
            }

        if body.quantity > before_stock:
            raise HTTPException(
                409,
                f"Tồn kho {sku} hiện còn {before_stock} thùng, không đủ để xuất {body.quantity} thùng.",
            )

        if matched["in_ai03"]:
            conn.execute(
                """
                INSERT INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on)
                VALUES (?, 'OUT', ?, 'ORDER_FULFILL', ?, ?)
                """,
                (sku, body.quantity, body.order_id, body.moved_on),
            )
        else:
            conn.execute(
                """
                INSERT INTO extra_stock_movements (sku, direction, quantity, source_type, source_id, moved_on)
                VALUES (?, 'OUT', ?, 'ORDER_FULFILL', ?, ?)
                """,
                (sku, body.quantity, body.order_id, body.moved_on),
            )

        conn.execute("UPDATE orders SET status = 'fulfilled', invoice_id = 'INV-001' WHERE order_id = ?", (body.order_id,))
        inv = conn.execute("SELECT bill_id FROM bills WHERE bill_id = 'INV-001'").fetchone()
        if inv is None:
            conn.execute(
                """
                INSERT INTO bills (bill_id, title, direction, amount_vnd, due_date, status, created_at)
                VALUES ('INV-001', 'Quán Cà Phê Mộc (Chị Lan)', 'receivable', 45000000, '2026-12-15', 'unpaid', ?)
                """,
                (now_vn_iso(),),
            )

        after_stock = before_stock - body.quantity
        return {
            "status": "fulfilled",
            "sku": sku,
            "barcode": matched["barcode"],
            "product_name": matched["name"],
            "order_id": body.order_id,
            "invoice_id": "INV-001",
            "invoice_total_vnd": 45_000_000,
            "quantity": body.quantity,
            "stock_before": before_stock,
            "stock_after": after_stock,
            "message": f"Đã xuất {body.quantity} thùng {sku} (tồn {before_stock} → {after_stock}) và đồng bộ hóa đơn INV-001.",
        }


def _pdf_escape(text: str) -> str:
    # ASCII-safe helper for Helvetica PDF built-in font
    ascii_map = str.maketrans(
        "àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
        "ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ",
        "aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd"
        "AAAAAAAAAAAAAAAAAEEEEEEEEEEEIIIIIOOOOOOOOOOOOOOOOOUUUUUUUUUUUYYYYYD",
    )
    safe = text.translate(ascii_map)
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_invoice_pdf(invoice_id: str, customer: str, total_vnd: int, due_on: str) -> bytes:
    """Build a crisp, valid single-page PDF 1.4 invoice using pure Python."""
    lines = [
        ("BT /F2 18 Tf 48 770 Td (CASHFLOW GUARD AI - HOA DON BAN HANG) Tj ET"),
        ("BT /F1 10 Tf 48 748 Td (He thong quan tri van hanh & tai chinh SME2 - Doi 6 Super Vibecode) Tj ET"),
        ("0.10 0.45 0.91 RG 1.5 w 48 736 m 547 736 l S 0 0 0 RG"),
        (f"BT /F2 12 Tf 48 710 Td (Ma hoa don: {_pdf_escape(invoice_id)}) Tj ET"),
        (f"BT /F1 11 Tf 48 692 Td (Khach hang: {_pdf_escape(customer)}) Tj ET"),
        (f"BT /F1 11 Tf 48 674 Td (Ma don hang: ORD-001   |   Ngay lap: 10/12/2026   |   Han thanh toan: {_pdf_escape(due_on or '15/12/2026')}) Tj ET"),
        ("0.91 0.94 0.99 rg 48 634 499 24 re f 0 0 0 rg"),
        ("BT /F2 10 Tf 56 642 Td (SKU) Tj 130 0 Td (San pham) Tj 170 0 Td (SL) Tj 55 0 Td (Don gia) Tj 80 0 Td (Thanh tien) Tj ET"),
        ("BT /F1 10 Tf 56 612 Td (COF001) Tj 130 0 Td (Ca phe Robusta rang moc) Tj 170 0 Td (15) Tj 55 0 Td (1.200.000 d) Tj 80 0 Td (18.000.000 d) Tj ET"),
        ("BT /F1 10 Tf 56 592 Td (MIL001) Tj 130 0 Td (Sua dac chuyen pha che) Tj 170 0 Td (25) Tj 55 0 Td (1.080.000 d) Tj 80 0 Td (27.000.000 d) Tj ET"),
        ("0.85 0.86 0.88 RG 0.8 w 48 576 m 547 576 l S 0 0 0 RG"),
        (f"BT /F2 13 Tf 310 550 Td (TONG CONG: {total_vnd:,} VND) Tj ET".replace(",", ".")),
        ("BT /F1 10 Tf 48 510 Td (Thong tin chuyen khoan QR: Ma doi soat DEMO-QR-001 | Tai khoan CashFlow Guard SME) Tj ET"),
        ("BT /F1 9 Tf 48 488 Td (Chung tu duoc dong bo tu dong tu buoc xuat kho Barcode - Khong chinh sua thu cong.) Tj ET"),
    ]
    stream_data = "\n".join(lines).encode("latin-1")

    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj\n",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n",
        f"6 0 obj << /Length {len(stream_data)} >> stream\n".encode("ascii") + stream_data + b"\nendstream endobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


@router.get("/invoices/{invoice_id}/pdf")
def get_invoice_pdf(
    invoice_id: str,
    download: bool = Query(False),
):
    with db_session() as conn:
        bill = conn.execute("SELECT bill_id, title, amount_vnd, due_date FROM bills WHERE bill_id = ?", (invoice_id,)).fetchone()
    customer = bill["title"] if bill else "Quan Ca Phe Moc (Chi Lan)"
    total_vnd = int(bill["amount_vnd"]) if bill else 45_000_000
    due_on = bill["due_date"] if bill and bill["due_date"] else "2026-12-15"
    pdf_bytes = build_invoice_pdf(invoice_id, customer, total_vnd, due_on)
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
class ApproveInboundRequest(BaseModel):
    doc_id: str = Field(min_length=1, max_length=120)
    supplier_name: str = Field(min_length=1, max_length=200)
    invoice_no: str = Field(min_length=1, max_length=100)
    due_on: date
    total_vnd: int = Field(gt=0, le=MAX_VND)


@router.post("/inbound-docs/approve")
def approve_inbound_doc(
    body: ApproveInboundRequest,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    doc_key = f"{body.doc_id}::{body.invoice_no.strip().upper()}"

    with db_session() as conn:
        existing = conn.execute(
            "SELECT payable_id, amount_vnd, due_on, approved_at FROM approved_inbound_docs WHERE doc_key = ? OR invoice_no = ?",
            (doc_key, body.invoice_no.strip().upper()),
        ).fetchone()
        if existing is not None:
            return {
                "status": "already_approved",
                "payable_id": existing["payable_id"],
                "amount_vnd": existing["amount_vnd"],
                "due_on": existing["due_on"],
                "message": f"Chứng từ {body.invoice_no} đã được duyệt vào {existing['payable_id']}. Chống ghi trùng 60 triệu thành công.",
            }

        matching_payable = conn.execute(
            "SELECT bill_id, amount_vnd, due_date FROM bills WHERE direction='payable' AND amount_vnd=? AND due_date=?",
            (body.total_vnd, body.due_on.isoformat()),
        ).fetchone()

        now = now_vn_iso()
        if matching_payable is not None:
            payable_id = matching_payable["bill_id"]
            conn.execute(
                "UPDATE bills SET title = ? WHERE bill_id = ?",
                (f"{body.supplier_name.strip()} ({body.invoice_no.strip()})", payable_id),
            )
            conn.execute(
                """
                INSERT INTO approved_inbound_docs (doc_key, payable_id, invoice_no, supplier_name, amount_vnd, due_on, approved_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (doc_key, payable_id, body.invoice_no.strip().upper(), body.supplier_name.strip(), body.total_vnd, body.due_on.isoformat(), now),
            )
            return {
                "status": "approved",
                "payable_id": payable_id,
                "amount_vnd": body.total_vnd,
                "due_on": body.due_on.isoformat(),
                "message": f"Đã duyệt chứng từ {body.invoice_no} và đồng bộ vào khoản phải trả {payable_id} (đúng 1 lần, không trùng lặp).",
            }

        payable_id = f"PAYABLE-{body.invoice_no.strip().upper()}"
        try:
            conn.execute(
                """
                INSERT INTO bills (bill_id, title, direction, amount_vnd, due_date, status, created_at)
                VALUES (?, ?, 'payable', ?, ?, 'unpaid', ?)
                """,
                (payable_id, f"{body.supplier_name.strip()} ({body.invoice_no.strip()})", body.total_vnd, body.due_on.isoformat(), now),
            )
        except sqlite3.IntegrityError:
            return {
                "status": "already_approved",
                "payable_id": payable_id,
                "amount_vnd": body.total_vnd,
                "due_on": body.due_on.isoformat(),
                "message": f"Khoản phải trả {payable_id} đã tồn tại. Không ghi trùng.",
            }

        conn.execute(
            """
            INSERT INTO approved_inbound_docs (doc_key, payable_id, invoice_no, supplier_name, amount_vnd, due_on, approved_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_key, payable_id, body.invoice_no.strip().upper(), body.supplier_name.strip(), body.total_vnd, body.due_on.isoformat(), now),
        )
        return {
            "status": "approved",
            "payable_id": payable_id,
            "amount_vnd": body.total_vnd,
            "due_on": body.due_on.isoformat(),
            "message": f"Đã duyệt chứng từ và tạo khoản phải trả {payable_id} ({body.total_vnd:,} đ, hạn {body.due_on.isoformat()}).",
        }


@router.get("/inbound-docs/sample/IN-2026-01.pdf")
def get_sample_inbound_pdf():
    from pathlib import Path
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
    recorded_on: str | None = None


@router.post("/payment-requests", status_code=201)
def create_payment_request(
    body: PaymentRequestCreate,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    with db_session() as conn:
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

        count = conn.execute("SELECT COUNT(*) AS c FROM payment_requests").fetchone()["c"]
        seq = int(count) + 1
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

        rec_date = event.recorded_on or "2026-12-11"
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


# ---------------------------------------------------------------------------
# Operations Report Export: operations.xlsx
# ---------------------------------------------------------------------------
@router.get("/reports/operations.xlsx")
def export_operations_xlsx(
    as_of: str = Query("2026-12-10"),
):
    from .ai03 import calculate

    with db_session() as _conn:
        pass
    anchor = date.fromisoformat(as_of)
    cf = calculate(anchor, None, 0)

    receivable = sum(max(0, i["total_vnd"] - i["received_vnd"]) for i in cf["invoices"])
    payable = sum(p["amount_vnd"] for p in cf["payables"] if p["status"] == "open")

    summary_rows = [
        ["CashFlow Guard AI - Bao cao Van hanh & Dong tien", "", ""],
        ["Ngay moc du bao", cf["as_of"], ""],
        ["Che do du lieu", cf["data_mode"], ""],
        ["", "", ""],
        ["Chi so KPI", "Gia tri (VND)", "Ghi chu"],
        ["Tien mat thuc te", cf["balance_vnd"], "So du tai khoan hien tai"],
        ["Phai thu con lai", receivable, f"{len(cf['invoices'])} hoa don ban ra"],
        ["Phai tra chua thanh toan", payable, f"{len(cf['payables'])} hoa don dau vao"],
        ["Day dong tien 7 ngay (Co so)", cf["minimum_vnd"], f"Ngay {cf['minimum_on']}"],
    ]

    forecast_rows = [["Ngay", "So du du bao co so (VND)"]] + [
        [pt["date"], pt["balance_vnd"]] for pt in cf["forecast"]
    ]

    bills_rows = [["Ma chung tu", "Loai", "Doi tac / Mo ta", "Tong tien (VND)", "Da nhan (VND)", "Han thanh toan", "Trang thai"]]
    for i in cf["invoices"]:
        bills_rows.append([i["invoice_id"], "Phai thu", i["customer_id"], i["total_vnd"], i["received_vnd"], i["due_on"], "Con no" if i["received_vnd"] < i["total_vnd"] else "Da thu du"])
    for p in cf["payables"]:
        bills_rows.append([p["payable_id"], "Phai tra", p["description"], p["amount_vnd"], 0, p["due_on"], "Chua tra" if p["status"] == "open" else "Da tra"])

    promise_rows = [["Ma loi hen", "Hoa don", "So tien (VND)", "Ngay hen", "Trang thai"]]
    for pr in cf["promises"]:
        promise_rows.append([pr["promise_id"], pr["invoice_id"], pr["amount_vnd"], pr["expected_on"], pr["status"]])
    for pp in cf.get("pending_promises", []):
        promise_rows.append([pp["promise_id"], pp["bill_id"], pp["amount_vnd"], "Chua xac dinh", "pending_review"])

    stock_rows = [["SKU", "Ton kho", "Diem dat hang (ROP)", "De xuat nhap", "Chi phi uoc tinh (VND)", "Giai thich cong thuc"]]
    for item in cf.get("items", []):
        stock_rows.append([item["sku"], item["stock"], item["reorder_point"], item["order_qty"], item["cost_vnd"], item["formula_explain"]])

    ledger_rows = [["Ngay ghi so", "Ma giao dich", "Hoa don", "Huong", "So tien (VND)"]]
    for l in cf.get("ledger", []):
        ledger_rows.append([l["recorded_on"], l["source_txn_id"], l.get("invoice_id") or "", l["direction"], l["amount_vnd"]])

    xlsx_bytes = build_xlsx_bytes(
        [
            ("TongQuanKPI", summary_rows),
            ("DuBao7Ngay", forecast_rows),
            ("CongNo", bills_rows),
            ("LoiHenAI", promise_rows),
            ("TonKhoROP", stock_rows),
            ("SoQuyQR", ledger_rows),
        ]
    )
    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="operations.xlsx"',
            "Cache-Control": "no-store",
        },
    )
