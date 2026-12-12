"""Persistent bills, payment promises, and unpaid-debt endpoints."""
from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
import psycopg
from psycopg import errors

from ..database import get_connection


router = APIRouter(prefix="/api", tags=["Ledger"])
Direction = Literal["receivable", "payable"]
MAX_VND = 9_007_199_254_740_991


class BillInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bill_id: str | None = Field(default=None, min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=200)
    direction: Direction
    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)
    due_date: date | None = None

    @field_validator("title")
    @classmethod
    def reject_blank_title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Bill title cannot be blank")
        return value.strip()


class Bill(BaseModel):
    bill_id: str
    title: str
    direction: Direction
    amount_vnd: int
    due_date: date | None
    status: Literal["unpaid", "paid"]
    created_at: str


class PromiseInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_vnd: int = Field(gt=0, le=MAX_VND, strict=True)
    due_date: date | None = None
    source_message: str | None = Field(default=None, max_length=8000)


class Promise(BaseModel):
    promise_id: str
    bill_id: str
    amount_vnd: int
    due_date: date | None
    status: Literal["scheduled", "pending_review"]
    source_message: str | None
    created_at: str


class ReviewPromiseInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    due_date: date


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def bill_from_row(row: dict) -> Bill:
    return Bill(**dict(row))


def promise_from_row(row: dict) -> Promise:
    return Promise(**dict(row))


@router.get("/bills", response_model=list[Bill])
def list_bills(
    response: Response,
    direction: Direction | None = None,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    if direction:
        rows = connection.execute(
            "SELECT * FROM bills WHERE direction = %s ORDER BY created_at, bill_id",
            (direction,),
        ).fetchall()
    else:
        rows = connection.execute(
            "SELECT * FROM bills ORDER BY created_at, bill_id"
        ).fetchall()
    return [bill_from_row(row) for row in rows]


@router.post("/bills", response_model=Bill, status_code=201)
def create_bill(
    payload: BillInput,
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    bill_id = payload.bill_id or f"BILL-{uuid4().hex[:12].upper()}"
    try:
        connection.execute(
            """
            INSERT INTO bills
                (bill_id, title, direction, amount_vnd, due_date, created_at)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (
                bill_id,
                payload.title.strip(),
                payload.direction,
                payload.amount_vnd,
                payload.due_date,
                timestamp(),
            ),
        )
    except errors.UniqueViolation:
        raise HTTPException(409, "Mã hóa đơn đã tồn tại.") from None
    response.headers["Cache-Control"] = "no-store"
    row = connection.execute(
        "SELECT * FROM bills WHERE bill_id = %s", (bill_id,)
    ).fetchone()
    return bill_from_row(row)


@router.get("/bills/{bill_id}/promises", response_model=list[Promise])
def list_promises(
    bill_id: str,
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    bill = connection.execute(
        "SELECT bill_id FROM bills WHERE bill_id = %s", (bill_id,)
    ).fetchone()
    if bill is None:
        raise HTTPException(404, "Không tìm thấy hóa đơn.")
    rows = connection.execute(
        "SELECT * FROM promises WHERE bill_id = %s ORDER BY created_at, promise_id",
        (bill_id,),
    ).fetchall()
    return [promise_from_row(row) for row in rows]


@router.post(
    "/bills/{bill_id}/promises", response_model=Promise, status_code=201
)
def append_promise(
    bill_id: str,
    payload: PromiseInput,
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    connection.execute("BEGIN")
    bill = connection.execute(
        "SELECT * FROM bills WHERE bill_id = %s FOR UPDATE", (bill_id,)
    ).fetchone()
    if bill is None:
        raise HTTPException(404, "Không tìm thấy hóa đơn.")
    if bill["direction"] != "receivable" or bill["status"] != "unpaid":
        raise HTTPException(409, "Chỉ có thể thêm lịch thu cho hóa đơn phải thu chưa thanh toán.")

    allocated = connection.execute(
        "SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM promises WHERE bill_id = %s",
        (bill_id,),
    ).fetchone()["total"]
    if allocated + payload.amount_vnd > bill["amount_vnd"]:
        raise HTTPException(409, "Tổng lịch thu vượt quá giá trị hóa đơn.")

    promise_id = f"PROM-{uuid4().hex[:12].upper()}"
    due_date = payload.due_date
    status = "scheduled" if due_date else "pending_review"
    connection.execute(
        """
        INSERT INTO promises
            (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        """,
        (
            promise_id,
            bill_id,
            payload.amount_vnd,
            due_date,
            status,
            payload.source_message,
            timestamp(),
        ),
    )
    response.headers["Cache-Control"] = "no-store"
    row = connection.execute(
        "SELECT * FROM promises WHERE promise_id = %s", (promise_id,)
    ).fetchone()
    return promise_from_row(row)


@router.get("/promises/vague", response_model=list[Promise])
def list_vague_promises(
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    rows = connection.execute(
        """
        SELECT * FROM promises
        WHERE status = 'pending_review' OR due_date IS NULL
        ORDER BY created_at, promise_id
        """
    ).fetchall()
    return [promise_from_row(row) for row in rows]


@router.patch("/promises/{promise_id}", response_model=Promise)
def review_vague_promise(
    promise_id: str,
    payload: ReviewPromiseInput,
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    row = connection.execute(
        "SELECT * FROM promises WHERE promise_id = %s", (promise_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Không tìm thấy lời hẹn.")
    if row["status"] != "pending_review":
        raise HTTPException(409, "Lời hẹn này không cần xác minh ngày.")
    connection.execute(
        "UPDATE promises SET due_date = %s, status = 'scheduled' WHERE promise_id = %s",
        (payload.due_date, promise_id),
    )
    updated = connection.execute(
        "SELECT * FROM promises WHERE promise_id = %s", (promise_id,)
    ).fetchone()
    return promise_from_row(updated)


@router.get("/debts")
def unpaid_debts(
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    return _unpaid_debt_data(connection)


def _unpaid_debt_data(connection: psycopg.Connection):
    rows = connection.execute(
        """
        SELECT direction, COALESCE(SUM(amount_vnd - COALESCE(paid.received_vnd, 0)), 0) AS total_vnd,
            COUNT(*) AS count
        FROM bills LEFT JOIN (
            SELECT bill_id, SUM(amount_vnd) AS received_vnd FROM payment_events
            WHERE result = 'recorded' GROUP BY bill_id
        ) paid USING (bill_id)
        WHERE status = 'unpaid'
        GROUP BY direction
        """
    ).fetchall()
    totals = {row["direction"]: row["total_vnd"] for row in rows}
    counts = {row["direction"]: row["count"] for row in rows}
    bills = connection.execute(
        "SELECT * FROM bills WHERE status = 'unpaid' ORDER BY direction, due_date, bill_id"
    ).fetchall()
    balance = connection.execute(
        "SELECT balance_vnd FROM accounts WHERE id = 1"
    ).fetchone()["balance_vnd"]
    return {
        "bank_balance_vnd": balance,
        "unpaid_receivables_vnd": totals.get("receivable", 0),
        "unpaid_payables_vnd": totals.get("payable", 0),
        "receivable_count": counts.get("receivable", 0),
        "payable_count": counts.get("payable", 0),
        "bills": [bill_from_row(row) for row in bills],
    }


@router.get("/ledger/summary")
def ledger_summary(
    response: Response,
    connection: psycopg.Connection = Depends(get_connection),
):
    response.headers["Cache-Control"] = "no-store"
    debts = _unpaid_debt_data(connection)
    return {
        "bank_balance_vnd": debts["bank_balance_vnd"],
        "unpaid_receivables_vnd": debts["unpaid_receivables_vnd"],
        "unpaid_payables_vnd": debts["unpaid_payables_vnd"],
        "available_after_payables_vnd": (
            debts["bank_balance_vnd"] - debts["unpaid_payables_vnd"]
        ),
    }
