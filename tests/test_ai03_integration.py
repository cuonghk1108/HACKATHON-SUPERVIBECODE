"""Exercise the API against isolated PostgreSQL schemas, not mocked forecasts."""
import unittest
from contextlib import closing
import psycopg

from fastapi.testclient import TestClient

from backend.app.database import connect
from backend.app.main import app
from tests.postgres_test_utils import isolated_postgres_schema


class Integration(unittest.TestCase):
    def setUp(self):
        self.enterContext(isolated_postgres_schema())
        self.client = self.enterContext(TestClient(app))

    def inventory(self):
        r = self.client.get("/api/forecast/inventory?as_of=2026-12-10")
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_health_endpoint_checks_database(self):
        response = self.client.get("/api/healthz")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_dashboard_contract(self):
        path = "/api/cashflow?as_of=2026-12-10"
        base = self.client.get(path).json()
        self.assertEqual(base["items"], self.inventory()["items"])
        self.assertEqual(base["pending_promises"][0]["promise_id"], "PROM-002")
        self.assertNotIn("source_message", str(base))
        sim = self.client.post("/api/cashflow/scenarios", json={
            "as_of": base["as_of"], "promise_id": "PROM-001", "delay_days": 3
        }).json()
        self.assertEqual(sim["decision_advisory"]["after_full_vnd"], -44_400_000)
        self.assertEqual(self.client.get(path).json(), base)
        self.client.patch("/api/promises/PROM-002", json={"due_date":"2026-12-12"})
        self.assertEqual(self.client.get(path).json()["pending_promises"], [])

    def test_no_seed_on_reopen(self):
        self.inventory()
        with closing(connect()) as db:
            db.execute("DELETE FROM promises")
            db.execute("DELETE FROM bills")
            db.execute("DELETE FROM stock_movements")
            db.execute("UPDATE accounts SET balance_vnd=777")
            db.commit()
        result = self.inventory()
        self.assertEqual(result["minimum_vnd"], 777)
        self.assertIsNone(result["decision_advisory"])
        self.assertEqual(self.client.get("/api/bills").json(), [])

    def test_new_empty_and_existing_database(self):
        with isolated_postgres_schema("empty"):
            self.assertEqual(self.inventory()["items"], [])
            self.assertEqual(self.inventory()["minimum_vnd"], 0)
            with closing(connect()) as db:
                db.execute("DROP TABLE ai03_schema")
                db.execute("DROP TABLE stock_movements CASCADE")
                db.execute("DROP TABLE sales_history CASCADE")
                db.execute("DROP TABLE purchase_history CASCADE")
                db.execute("DROP TABLE products CASCADE")
                db.execute("UPDATE accounts SET balance_vnd=123456")
                db.commit()
            migrated = self.inventory()
            self.assertEqual(migrated["data_mode"], "existing")
            self.assertEqual(migrated["minimum_vnd"], 123456)
            self.assertEqual(migrated["items"], [])
            self.assertIsNone(migrated["decision_advisory"])

    def test_fulfillment_and_replay(self):
        with closing(connect()) as db:
            db.execute("DELETE FROM stock_movements WHERE direction='OUT'")
            db.commit()
            before = self.inventory()
            self.assertEqual(before["items"][0]["stock"], 28)
            self.assertEqual(before["items"][0]["order_qty"], 0)
            sql = """INSERT INTO stock_movements(sku,direction,quantity,source_type,source_id,moved_on)
                     VALUES ('COF001','OUT',15,'ORDER_FULFILL','ORD-001','2026-12-10')"""
            db.execute(sql)
            db.commit()
            with self.assertRaises(psycopg.errors.UniqueViolation):
                db.execute(sql)
            db.rollback()
            db.execute("""INSERT INTO stock_movements(sku,direction,quantity,source_type,source_id,moved_on)
                          VALUES ('COF001','IN',20,'GOODS_RECEIPT','GR-01','2026-12-11')""")
            db.commit()
        after = self.inventory()
        self.assertEqual(after["items"][0]["stock"],13)
        self.assertEqual(after["items"][0]["order_qty"],12)
        self.assertEqual(after["decision_advisory"]["after_full_vnd"],-24_400_000)
        self.assertEqual(self.client.get("/api/forecast/inventory?as_of=2026-12-11")
                         .json()["items"][0]["stock"],33)

    def test_cash_and_history_changes(self):
        self.inventory()
        r = self.client.patch("/api/promises/PROM-002",json={"due_date":"2026-12-12"})
        self.assertEqual(r.status_code,200)
        self.assertEqual(self.inventory()["decision_advisory"]["level"],"watch")
        r = self.client.post("/api/bills",json=dict(title="Expense",direction="payable",
                                                   amount_vnd=20_000_000,due_date="2026-12-12"))
        self.assertEqual(r.status_code,201)
        self.assertEqual(self.inventory()["minimum_vnd"],-5_000_000)
        with closing(connect()) as db:
            db.execute("UPDATE sales_history SET quantity=2")
            db.execute(
                "INSERT INTO sales_history(sku,sale_on,quantity) VALUES ('COF001','2026-11-26',900)"
            )
            db.execute("DELETE FROM purchase_history WHERE po_code='PO-2'")
            db.execute("UPDATE products SET unit_cost_vnd=500000, safety_stock=8")
            db.commit()
        item = self.inventory()["items"][0]
        self.assertEqual((item["avg_daily"], item["lead_days"], item["reorder_point"],item["cost_vnd"]),
                         (2,3.5,15,6_000_000))

    def test_negative_stock_is_blocked(self):
        with closing(connect()) as db:
            db.execute("UPDATE stock_movements SET quantity=99 WHERE direction='OUT'")
            db.commit()
        self.assertEqual(self.client.get("/api/forecast/inventory?as_of=2026-12-10").status_code,409)
