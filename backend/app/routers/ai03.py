"""Forecast a single ledger snapshot without editing commitments."""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..database import connect
from ..services.forecast import forecast_cashflow, compute_inventory_metrics, build_decision_advisory

router = APIRouter(prefix="/api", tags=["AI03"])


def inventory_source():
    # Replace through dependency_overrides when the inventory service is available.
    return {"source": "demo", "items": [
        dict(sku="COF001", stock=13, sales_14d=[5]*14, lead_days=[2, 3, 4],
             safety=4, target=25, unit_cost=1_200_000)
    ]}


def snapshot():
    db = connect()
    try:
        db.execute("BEGIN")
        balance = db.execute("SELECT balance_vnd FROM accounts WHERE id=1").fetchone()[0]
        bills = [dict(row) for row in db.execute("SELECT * FROM bills ORDER BY bill_id")]
        schedule = [dict(row) for row in db.execute(
            "SELECT promise_id, bill_id, amount_vnd, due_date, status FROM promises "
            "ORDER BY due_date, promise_id")]
    finally:
        db.close()
    invoices, payables, promises, warnings = [], [], [], []
    remaining = {}
    for row in bills:
        key, amount = row["bill_id"], row["amount_vnd"]
        paid = row["status"] == "paid"
        if row["direction"] == "receivable":
            remaining[key] = 0 if paid else amount
            invoices.append(dict(invoice_id=key, customer_id=row["title"], total_vnd=amount,
                                 received_vnd=amount if paid else 0, due_on=row["due_date"] or ""))
        else:
            if not paid and not row["due_date"]:
                warnings.append(f"{key} chưa có hạn trả, chưa tính vào dự báo.")
            payables.append(dict(payable_id=key, description=row["title"], amount_vnd=amount,
                                 due_on=row["due_date"] or "", status="paid" if paid else "open"))
    for row in schedule:
        key = row["bill_id"]
        if row["status"] != "scheduled" or not row["due_date"] or not remaining.get(key):
            continue
        amount = min(row["amount_vnd"], remaining[key])
        remaining[key] -= amount
        promises.append(dict(invoice_id=key, promise_id=row["promise_id"], amount_vnd=amount,
                             expected_on=row["due_date"], status="approved", version=1, evidence=""))
    return dict(balance_vnd=balance, invoices=invoices, promises=promises, payables=payables,
                warnings=warnings, ledger=[], payment_requests=[])


def calculate(state, as_of, promise_id, delay_days):
    anchor = as_of or datetime.now(timezone(timedelta(hours=7))).date()
    if anchor.year >= 9999:
        raise HTTPException(422, "Ngày quá xa.")
    if delay_days and not promise_id:
        raise HTTPException(422, "Chọn lời hẹn trước khi mô phỏng.")
    if promise_id and not any(p["promise_id"] == promise_id and p["expected_on"] > anchor.isoformat()
                              for p in state["promises"]):
        raise HTTPException(422, "Lời hẹn không có lịch thu tương lai hợp lệ.")
    args = (anchor, state["balance_vnd"], state["promises"], state["payables"])
    base = forecast_cashflow(*args)
    result = forecast_cashflow(*args, {promise_id: delay_days}) if delay_days else base
    return dict(**state, as_of=anchor.isoformat(), baseline=base, **result)


@router.get("/forecast/cashflow")
@router.get("/cashflow")
def cashflow(as_of: date | None = None, promise_id: str | None = None,
             delay_days: int = Query(0, ge=0, le=365), state=Depends(snapshot)):
    return calculate(state, as_of, promise_id, delay_days)


class Scenario(BaseModel):
    promise_id: str = Field(min_length=1)
    delay_days: int = Field(ge=0, le=365, strict=True)
    as_of: date | None = None


@router.post("/cashflow/scenarios")
def scenario(body: Scenario, state=Depends(snapshot)):
    return calculate(state, body.as_of, body.promise_id, body.delay_days)


@router.get("/forecast/inventory")
def inventory(cash=Depends(cashflow), source=Depends(inventory_source)):
    metrics = [compute_inventory_metrics(date.fromisoformat(cash["as_of"]), **item)
               for item in source["items"]]
    return dict(as_of=cash["as_of"], inventory_source=source["source"], items=metrics,
                minimum_vnd=cash["minimum_vnd"], warnings=cash["warnings"],
                decision_advisory=build_decision_advisory(cash, metrics))
