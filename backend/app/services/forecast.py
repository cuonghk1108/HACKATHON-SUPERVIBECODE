"""AI03. Pure calculations, integer VND and exact fractions for stock."""
from datetime import date, timedelta
from fractions import Fraction
from math import ceil
from statistics import median


def forecast_cashflow(as_of, actual_cash_vnd, promises, payables, delays=None):
    """Amounts already booked are included in day zero. Only future flows count."""
    delays = delays or {}
    flows = [0] * 7
    eligible = []
    for p in promises:
        if p["status"] not in ("confirmed", "approved", "scheduled") or not p["expected_on"]:
            continue
        offset = (date.fromisoformat(p["expected_on"]) - as_of).days
        if offset <= 0:
            continue
        offset += delays.get(p["promise_id"], 0)
        if 0 < offset < 7:
            flows[offset] += p["amount_vnd"]
            eligible.append(p)
    for bill in payables:
        if bill["status"] == "open" and bill["due_on"]:
            offset = (date.fromisoformat(bill["due_on"]) - as_of).days
            if 0 < offset < 7:
                flows[offset] -= bill["amount_vnd"]
    points = []
    balance = actual_cash_vnd
    for i, flow in enumerate(flows):
        balance += flow
        points.append(dict(date=(as_of + timedelta(days=i)).isoformat(), balance_vnd=balance))
    low = min(points, key=lambda row: row["balance_vnd"])
    priority = max(eligible, key=lambda p: p["amount_vnd"], default=None)
    return dict(forecast=points, minimum_vnd=low["balance_vnd"], minimum_on=low["date"],
                priority_promise_id=priority["promise_id"] if priority else None)


def compute_inventory_metrics(as_of, sku, stock, sales_14d, lead_days, safety, target, unit_cost):
    if len(sales_14d) > 14 or any(type(n) is not int or n < 0 for n in
                                 [stock, safety, target, unit_cost, *sales_14d, *lead_days]):
        raise ValueError("Invalid stock history or quantity")
    avg = Fraction(sum(sales_14d), 14)
    lead = Fraction(median(lead_days)) if lead_days else Fraction(0)
    rop = ceil(avg * lead + safety)
    qty = max(0, target - stock) if stock <= rop else 0
    days = stock / avg if avg else None
    end = (as_of + timedelta(days=ceil(days))).isoformat() if days is not None else None
    cost = qty * unit_cost
    explain = (f"{sku} · ROP = ⌈{sum(sales_14d)}/14 × {float(lead):g} + {safety}⌉ = {rop}. "
               f"Tồn {stock}, mục tiêu {target}, đề xuất {qty} thùng. "
               f"Vốn nhập {cost:,} đ. " + (f"Dự kiến hết hàng {end}." if end else "Chưa xác định ngày hết hàng."))
    return dict(sku=sku, stock=stock, avg_daily=float(avg), lead_days=float(lead),
                reorder_point=rop, order_qty=qty, unit_cost=unit_cost, cost_vnd=cost,
                days_of_supply=float(days) if avg else 99, stockout_date=end,
                formula_explain=explain, lead_history_known=bool(lead_days))


def build_decision_advisory(cash, inventory):
    low = cash["minimum_vnd"]
    after = low - sum(i["cost_vnd"] for i in inventory)
    needs = [i for i in inventory if i["order_qty"]]
    level = ("critical_cash_conflict" if after < 0 else "watch") if needs else (
        "cash_only" if low < 0 else "ok")
    orders = []
    bridge_cost = 0
    for i in needs:
        qty = i["order_qty"]
        first = min(qty, max(6, i["reorder_point"] - i["stock"])) if after < 0 else qty
        cost = first * i["unit_cost"]
        bridge_cost += cost
        orders.append(dict(sku=i["sku"], first_qty=first, later_qty=qty-first, first_cost_vnd=cost))
    return dict(level=level, after_full_vnd=after, after_first_vnd=low-bridge_cost,
                funding_gap_vnd=max(0, bridge_cost-low), orders=orders,
                collect_first=cash["priority_promise_id"] if after < 0 else None)
