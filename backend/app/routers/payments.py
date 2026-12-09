"""Simulated QR payment requests, provider webhook and demo reset."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
import psycopg
from pydantic import BaseModel, Field

from ..database import get_connection, seed_demo
from .auth import current_user
from .ledger import MAX_VND


router = APIRouter(prefix="/api", tags=["Payments"])
RECEIVED = """
    SELECT bill_id, SUM(amount_vnd) AS received_vnd FROM payment_events
    WHERE result = 'recorded' GROUP BY bill_id
"""


class PaymentRequestCreate(BaseModel):
    invoice_id: str = Field(min_length=1, max_length=100)
    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)


class WebhookEvent(BaseModel):
    transaction_id: str = Field(min_length=1, max_length=100)
    reference: str = Field(min_length=1, max_length=100)
    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)


def request_out(row: dict) -> dict:
    return {"request_id": row["request_id"], "invoice_id": row["bill_id"],
            "amount_vnd": row["amount_vnd"], "reference": row["reference"], "status": row["status"]}


@router.post("/payment-requests", status_code=201)
def create_payment_request(body: PaymentRequestCreate, response: Response,
                           user: dict = Depends(current_user),
                           connection: psycopg.Connection = Depends(get_connection)):
    response.headers["Cache-Control"] = "no-store"
    bill = connection.execute(
        f"""
        SELECT bills.amount_vnd - COALESCE(paid.received_vnd, 0) AS remaining_vnd
        FROM bills LEFT JOIN ({RECEIVED}) paid ON paid.bill_id = bills.bill_id
        WHERE bills.bill_id = %s AND bills.direction = 'receivable' AND bills.status = 'unpaid'
        FOR UPDATE OF bills
        """,
        (body.invoice_id,),
    ).fetchone()
    if bill is None:
        raise HTTPException(404, "Không tìm thấy hóa đơn phải thu chưa thanh toán.")
    if body.amount_vnd > bill["remaining_vnd"]:
        raise HTTPException(422, "Số tiền QR phải lớn hơn 0 và không vượt phần còn nợ.")
    number = connection.execute("SELECT nextval('payment_reference_seq') AS n").fetchone()["n"]
    row = connection.execute(
        """
        INSERT INTO payment_requests (request_id, bill_id, amount_vnd, reference, status, created_by)
        VALUES (%s, %s, %s, %s, 'pending', %s) RETURNING *
        """,
        (f"PR-{number}", body.invoice_id, body.amount_vnd, f"CFG{number:04d}", user["id"]),
    ).fetchone()
    return request_out(row)


# shortcut: the webhook is unsigned because the demo browser plays the bank; add an HMAC header check before any real provider.
@router.post("/payments/webhook")
def payment_webhook(event: WebhookEvent, response: Response,
                    connection: psycopg.Connection = Depends(get_connection)):
    response.headers["Cache-Control"] = "no-store"
    request = connection.execute(
        "SELECT * FROM payment_requests WHERE reference = %s FOR UPDATE", (event.reference,)
    ).fetchone()
    seen = connection.execute(
        "SELECT 1 FROM payment_events WHERE transaction_id = %s", (event.transaction_id,)
    ).fetchone()
    if seen:
        return {"result": "duplicate"}
    if request is None:
        return {"result": "unknown_reference"}
    if request["status"] != "pending":
        result = "request_closed"
    elif event.amount_vnd != request["amount_vnd"]:
        result = "amount_mismatch"
    else:
        result = "recorded"
    today = datetime.now(timezone(timedelta(hours=7))).date()
    inserted = connection.execute(
        """
        INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, bill_id, recorded_on)
        VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (transaction_id) DO NOTHING
        """,
        (event.transaction_id, event.reference, event.amount_vnd, result, request["bill_id"], today),
    ).rowcount
    if not inserted:
        return {"result": "duplicate"}
    if result == "amount_mismatch":
        connection.execute("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = %s",
                           (request["request_id"],))
    if result == "recorded":
        connection.execute("UPDATE payment_requests SET status = 'paid' WHERE request_id = %s",
                           (request["request_id"],))
        connection.execute("UPDATE accounts SET balance_vnd = balance_vnd + %s WHERE id = 1",
                           (event.amount_vnd,))
        connection.execute(
            f"""
            UPDATE bills SET status = 'paid' FROM ({RECEIVED}) paid
            WHERE bills.bill_id = %s AND paid.bill_id = bills.bill_id
              AND paid.received_vnd >= bills.amount_vnd
            """,
            (request["bill_id"],),
        )
    return {"result": result}


DEMO_TABLES = ("payment_events", "payment_requests", "promises", "bills", "stock_movements",
               "sales_history", "purchase_history", "products")


@router.post("/demo/reset")
def reset_demo(user: dict = Depends(current_user),
               connection: psycopg.Connection = Depends(get_connection)):
    mode = connection.execute("SELECT mode FROM ai03_schema WHERE version = 1").fetchone()["mode"]
    if mode != "demo":
        raise HTTPException(409, "Chỉ đặt lại được sổ mẫu (CASHFLOW_INIT=demo).")
    for table in DEMO_TABLES:
        connection.execute(f"DELETE FROM {table}")  # fixed names above, never user input
    connection.execute("UPDATE accounts SET balance_vnd = 30000000 WHERE id = 1")
    seed_demo(connection)
    return {"ok": True}
