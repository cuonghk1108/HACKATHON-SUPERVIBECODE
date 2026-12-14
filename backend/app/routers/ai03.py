"""Forecast a single ledger snapshot without editing commitments."""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..database import connect
from ..services.forecast import forecast_cashflow, compute_inventory_metrics, build_decision_advisory

router = APIRouter(prefix="/api", tags=["AI03"])


def read_state(anchor):
    from ..services.stock_reader import read_inventory

    db = connect()
    try:
        db.execute("BEGIN")
        account = db.execute("SELECT balance_vnd FROM accounts WHERE id=1").fetchone()
        if account is None:
            raise HTTPException(409, "Chưa có số dư tài khoản.")
        balance = account[0]
        mode = db.execute("SELECT mode FROM ai03_schema WHERE version=1").fetchone()[0]
        items, stock_warnings = read_inventory(db, anchor)
        bills = [dict(row) for row in db.execute("SELECT * FROM bills ORDER BY bill_id")]
        schedule = [dict(row) for row in db.execute(
            "SELECT promise_id, bill_id, amount_vnd, due_date, status FROM promises "
            "ORDER BY due_date, promise_id")]
        existing_tables = {
            row[0]
            for row in db.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('payment_requests','payment_events')"
            )
        }
        received_map = {}
        ledger_rows = []
        payment_requests = []
        if "payment_events" in existing_tables:
            for row in db.execute(
                "SELECT invoice_id, COALESCE(SUM(amount_vnd), 0) AS total "
                "FROM payment_events WHERE result = 'recorded' GROUP BY invoice_id"
            ):
                if row["invoice_id"]:
                    received_map[row["invoice_id"]] = int(row["total"])
            ledger_rows = [
                dict(
                    source_txn_id=row["transaction_id"],
                    recorded_on=row["recorded_on"],
                    direction="in",
                    amount_vnd=row["amount_vnd"],
                    invoice_id=row["invoice_id"],
                )
                for row in db.execute(
                    "SELECT transaction_id, recorded_on, amount_vnd, invoice_id "
                    "FROM payment_events WHERE result = 'recorded' ORDER BY created_at DESC"
                )
            ]
        if "payment_requests" in existing_tables:
            payment_requests = [
                dict(
                    request_id=row["request_id"],
                    invoice_id=row["invoice_id"],
                    amount_vnd=row["amount_vnd"],
                    reference=row["reference"],
                    status="needs_reconciliation" if row["status"] == "needs_review" else row["status"],
                )
                for row in db.execute(
                    "SELECT request_id, invoice_id, amount_vnd, reference, status "
                    "FROM payment_requests ORDER BY created_at DESC"
                )
            ]
    finally:
        db.close()
    invoices, payables, promises, warnings = [], [], [], []
    remaining = {}
    settled_budget = {}
    for row in bills:
        key, amount = row["bill_id"], row["amount_vnd"]
        paid = row["status"] == "paid"
        if row["direction"] == "receivable":
            rec = amount if paid else min(amount, received_map.get(key, 0))
            remaining[key] = max(0, amount - rec)
            settled_budget[key] = rec
            invoices.append(dict(invoice_id=key, customer_id=row["title"], total_vnd=amount,
                                 received_vnd=rec, due_on=row["due_date"] or ""))
        else:
            if not paid and not row["due_date"]:
                warnings.append(f"{key} chưa có hạn trả, chưa tính vào dự báo.")
            payables.append(dict(payable_id=key, description=row["title"], amount_vnd=amount,
                                 due_on=row["due_date"] or "", status="paid" if paid else "open"))
    pending = []
    for row in schedule:
        key = row["bill_id"]
        if row["status"] == "pending_review" and remaining.get(key):
            pending.append(row)
        if row["status"] != "scheduled" or not row["due_date"]:
            continue
        settled_left = settled_budget.get(key, 0)
        if settled_left >= row["amount_vnd"]:
            settled_budget[key] = settled_left - row["amount_vnd"]
            promises.append(dict(invoice_id=key, promise_id=row["promise_id"], amount_vnd=row["amount_vnd"],
                                 expected_on=row["due_date"], status="received", version=1, evidence=""))
            continue
        if not remaining.get(key):
            continue
        amount = min(row["amount_vnd"] - settled_left, remaining[key])
        settled_budget[key] = 0
        remaining[key] -= amount
        promises.append(dict(invoice_id=key, promise_id=row["promise_id"], amount_vnd=amount,
                             expected_on=row["due_date"], status="approved", version=1, evidence=""))
    state = dict(pending_promises=pending, data_mode=mode, balance_vnd=balance, invoices=invoices, promises=promises, payables=payables,
                warnings=warnings, ledger=ledger_rows, payment_requests=payment_requests)
    return state, items, stock_warnings


def calculate(as_of, promise_id, delay_days):
    if as_of is None:
        db = connect()
        try:
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='workspace_demo_clock'").fetchone():
                setting = db.execute("SELECT as_of FROM workspace_demo_clock WHERE id=1").fetchone()
                as_of = date.fromisoformat(setting[0]) if setting else None
        finally:
            db.close()
    anchor = as_of or datetime.now(timezone(timedelta(hours=7))).date()
    if anchor.year >= 9999:
        raise HTTPException(422, "Ngày quá xa.")
    state, items, warnings = read_state(anchor)
    if delay_days and not promise_id:
        raise HTTPException(422, "Chọn lời hẹn trước khi mô phỏng.")
    if promise_id and not any(p["promise_id"] == promise_id and p["status"] == "approved" and p["expected_on"] > anchor.isoformat()
                              for p in state["promises"]):
        raise HTTPException(422, "Lời hẹn không có lịch thu tương lai hợp lệ.")
    args = (anchor, state["balance_vnd"], state["promises"], state["payables"])
    base = forecast_cashflow(*args)
    result = forecast_cashflow(*args, {promise_id: delay_days}) if delay_days else base
    metrics = [compute_inventory_metrics(anchor, **item) for item in items]
    state["warnings"].extend(warnings)
    advisory = None if state["warnings"] else build_decision_advisory(result, metrics)
    return dict(**state, as_of=anchor.isoformat(), baseline=base, **result,
                inventory_source="sqlite", items=metrics, decision_advisory=advisory)


@router.get("/forecast/cashflow")
@router.get("/cashflow")
def cashflow(as_of: date | None = None, promise_id: str | None = None,
             delay_days: int = Query(0, ge=0, le=365)):
    return calculate(as_of, promise_id, delay_days)


class Scenario(BaseModel):
    promise_id: str = Field(min_length=1)
    delay_days: int = Field(ge=0, le=365, strict=True)
    as_of: date | None = None


@router.post("/cashflow/scenarios")
def scenario(body: Scenario):
    return calculate(body.as_of, body.promise_id, body.delay_days)


@router.get("/forecast/inventory")
def inventory(cash=Depends(cashflow)):
    return {key: cash[key] for key in (
        "as_of", "inventory_source", "data_mode", "items", "minimum_vnd",
        "warnings", "decision_advisory"
    )}


@router.get("/invoices")
def invoices(cash=Depends(cashflow)):
    return {"invoices": cash["invoices"]}
