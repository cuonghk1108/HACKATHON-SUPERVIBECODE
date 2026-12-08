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
        balance = account["balance_vnd"]
        mode = db.execute("SELECT mode FROM ai03_schema WHERE version=1").fetchone()["mode"]
        items, stock_warnings = read_inventory(db, anchor)
        bills = [dict(row) for row in db.execute("SELECT * FROM bills ORDER BY bill_id")]
        schedule = [dict(row) for row in db.execute(
            "SELECT promise_id, bill_id, amount_vnd, due_date, status FROM promises "
            "ORDER BY due_date, promise_id")]
        events = [dict(row) for row in db.execute(
            "SELECT transaction_id, recorded_on, amount_vnd, bill_id FROM payment_events "
            "WHERE result = 'recorded' ORDER BY recorded_on, transaction_id")]
        requests = [dict(row) for row in db.execute(
            "SELECT request_id, bill_id, amount_vnd, reference, status FROM payment_requests "
            "ORDER BY created_at, request_id")]
    finally:
        db.close()
    invoices, payables, promises, warnings = [], [], [], []
    remaining, received = {}, {}
    for event in events:
        received[event["bill_id"]] = received.get(event["bill_id"], 0) + event["amount_vnd"]
    for row in bills:
        key, amount = row["bill_id"], row["amount_vnd"]
        paid = row["status"] == "paid"
        if row["direction"] == "receivable":
            got = amount if paid else min(received.get(key, 0), amount)
            remaining[key] = amount - got
            invoices.append(dict(invoice_id=key, customer_id=row["title"], total_vnd=amount,
                                 received_vnd=got,
                                 due_on=row["due_date"].isoformat() if row["due_date"] else ""))
        else:
            if not paid and not row["due_date"]:
                warnings.append(f"{key} chưa có hạn trả, chưa tính vào dự báo.")
            payables.append(dict(payable_id=key, description=row["title"], amount_vnd=amount,
                                 due_on=row["due_date"].isoformat() if row["due_date"] else "",
                                 status="paid" if paid else "open"))
    pending = []
    for row in schedule:
        key = row["bill_id"]
        # QR money settles the earliest scheduled promises first so it is not forecast twice.
        if row["status"] == "scheduled" and received.get(key):
            take = min(received[key], row["amount_vnd"])
            received[key] -= take
            row = {**row, "amount_vnd": row["amount_vnd"] - take}
            if not row["amount_vnd"]:
                continue
        if row["status"] == "pending_review" and remaining.get(key):
            pending.append(row)
        if row["status"] != "scheduled" or not row["due_date"] or not remaining.get(key):
            continue
        amount = min(row["amount_vnd"], remaining[key])
        remaining[key] -= amount
        promises.append(dict(invoice_id=key, promise_id=row["promise_id"], amount_vnd=amount,
                             expected_on=row["due_date"].isoformat(), status="approved",
                             version=1, evidence=""))
    state = dict(pending_promises=pending, data_mode=mode, balance_vnd=balance, invoices=invoices, promises=promises, payables=payables,
                warnings=warnings,
                 ledger=[dict(source_txn_id=e["transaction_id"], recorded_on=e["recorded_on"].isoformat(),
                              direction="in", amount_vnd=e["amount_vnd"], invoice_id=e["bill_id"])
                         for e in events],
                 payment_requests=[dict(request_id=r["request_id"], invoice_id=r["bill_id"],
                                        amount_vnd=r["amount_vnd"], reference=r["reference"],
                                        status=r["status"]) for r in requests])
    return state, items, stock_warnings


def calculate(as_of, promise_id, delay_days):
    anchor = as_of or datetime.now(timezone(timedelta(hours=7))).date()
    if anchor.year >= 9999:
        raise HTTPException(422, "Ngày quá xa.")
    state, items, warnings = read_state(anchor)
    if delay_days and not promise_id:
        raise HTTPException(422, "Chọn lời hẹn trước khi mô phỏng.")
    if promise_id and not any(p["promise_id"] == promise_id and p["expected_on"] > anchor.isoformat()
                              for p in state["promises"]):
        raise HTTPException(422, "Lời hẹn không có lịch thu tương lai hợp lệ.")
    args = (anchor, state["balance_vnd"], state["promises"], state["payables"])
    base = forecast_cashflow(*args)
    result = forecast_cashflow(*args, {promise_id: delay_days}) if delay_days else base
    metrics = [compute_inventory_metrics(anchor, **item) for item in items]
    state["warnings"].extend(warnings)
    advisory = None if state["warnings"] else build_decision_advisory(result, metrics)
    return dict(**state, as_of=anchor.isoformat(), baseline=base, **result,
                inventory_source="postgresql", items=metrics, decision_advisory=advisory)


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
