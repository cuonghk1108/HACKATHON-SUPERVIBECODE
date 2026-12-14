import json
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services.forecast import (
    forecast_cashflow, compute_inventory_metrics, build_decision_advisory,
)

DAY = date(2026, 12, 10)


class ForecastTests(unittest.TestCase):
    def test_after_qr_no_double_count(self):
        paid = dict(promise_id="P-01", expected_on="2026-12-11",
                    amount_vnd=20_000_000, status="received")
        bill = dict(status="open", due_on="2026-12-12", amount_vnd=60_000_000)
        cash = forecast_cashflow(date(2026, 12, 11), 50_000_000, [paid], [bill])
        self.assertEqual(cash["forecast"][1]["balance_vnd"], -10_000_000)
        self.assertIsNone(cash["priority_promise_id"])

    def test_demo_api_and_isolation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(
            os.environ, CASHFLOW_INIT="demo", CASHFLOW_DB_PATH=str(Path(tmp)/"test.db")
        ), TestClient(app) as client:
            query = {"as_of": DAY.isoformat()}
            path = "/api/forecast/cashflow"
            base = client.get(path, params=query).json()
            self.assertEqual([p["balance_vnd"] for p in base["forecast"]],
                             [30_000_000, 50_000_000] + [-10_000_000]*5)
            self.assertEqual(base["minimum_on"], "2026-12-12")
            self.assertNotIn("source_message", str(base))
            delayed = dict(query, promise_id="PROM-001", delay_days=3)
            sim = client.post("/api/cashflow/scenarios", json=delayed).json()
            self.assertEqual([p["balance_vnd"] for p in sim["forecast"]],
                             [30_000_000,30_000_000,-30_000_000,-30_000_000]+[-10_000_000]*3)
            self.assertEqual(client.get(path,params=query).json(), base)
            inv = "/api/forecast/inventory"
            stock = client.get(inv,params=query).json()
            sku = stock["items"][0]
            self.assertEqual([sku[k] for k in ("reorder_point","order_qty","stockout_date","days_of_supply")],
                             [19,12,"2026-12-13",2.6])
            advice = stock["decision_advisory"]
            self.assertEqual(advice["collect_first"],"PROM-001")
            self.assertEqual(advice["after_full_vnd"],-24_400_000)
            self.assertEqual(advice["orders"][0]["first_qty"],6)
            self.assertEqual(advice["funding_gap_vnd"],17_200_000)
            self.assertEqual(client.get(inv,params=delayed).json()["decision_advisory"]["after_full_vnd"],
                             -44_400_000)
            for bad in [dict(delay_days=3),dict(delay_days=-1),dict(promise_id="PROM-002")]:
                self.assertEqual(client.get(path, params={**query,**bad}).status_code,422)

    def test_zero_sales_and_rounded_threshold(self):
        inv = compute_inventory_metrics(DAY,"A",2,[],[],3,4,100)
        self.assertEqual(inv["days_of_supply"],99)
        self.assertIsNone(inv["stockout_date"])
        item = compute_inventory_metrics(DAY,"A",1,[1],[2,3],0,2,100)
        self.assertEqual(item["reorder_point"],1)
        self.assertEqual(item["order_qty"],1)

    def test_day_zero_and_statuses(self):
        ps = [dict(promise_id=str(n), status=status,expected_on=day,amount_vnd=100)
              for n,(status,day) in enumerate([
                  ("received","2026-12-11"),("draft","2026-12-11"),("pending_review",None),
                  ("confirmed","2026-12-10"),("confirmed","2026-12-17")])]
        bills = [dict(status="open",due_on="2026-12-10",amount_vnd=50),
                 dict(status="paid",due_on="2026-12-11",amount_vnd=50)]
        self.assertEqual([p["balance_vnd"] for p in forecast_cashflow(DAY,10,ps,bills)["forecast"]],[10]*7)

    def test_reference_1536(self):
        src = Path(__file__).resolve().parents[1]/"fixtures/ai03/reference.jsonl"
        cases = src.read_text().splitlines()
        self.assertEqual(len(cases),1536)
        for line in cases:
            r = json.loads(line)
            anchor = date.fromisoformat(r["as_of"])
            ps = [dict(promise_id=str(j),status="confirmed",expected_on=p["day"],amount_vnd=p["amount_vnd"])
                  for j,p in enumerate(r["confirmed_schedule"])]
            bills = [dict(status="open",amount_vnd=r["open_payable_vnd"],due_on=r["payable_due"])]
            for index,delay in enumerate([0,3,7]):
                cash = forecast_cashflow(anchor,r["cash_actual"],ps,bills,{p["promise_id"]:delay for p in ps})
                self.assertEqual([p["balance_vnd"] for p in cash["forecast"]],r["balances"][index],r["id"])
                if index == 0:
                    stock,avg,lead,safety,target,cost = r["inventory"]
                    item = compute_inventory_metrics(anchor,"SKU",stock,[avg]*14,[lead],safety,target,cost)
                    self.assertEqual([item[k] for k in ("reorder_point","order_qty","cost_vnd")],
                                     r["stock_expected"],r["id"])
                    self.assertEqual(build_decision_advisory(cash,[item])["level"],r["alert"],r["id"])
