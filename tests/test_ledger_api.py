import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.main import app


class LedgerApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.environment = patch.dict(
            os.environ,
            {"CASHFLOW_INIT":"demo", "CASHFLOW_DB_PATH": str(Path(self.temp_dir.name) / "ledger.sqlite3")},
        )
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def test_seeded_demo_summary_and_unpaid_debts(self):
        summary = self.client.get(
            "/api/ledger/summary", headers={"Origin": "http://localhost:3000"}
        )
        self.assertEqual(summary.status_code, 200)
        self.assertEqual(summary.headers["cache-control"], "no-store")
        self.assertEqual(
            summary.headers["access-control-allow-origin"], "http://localhost:3000"
        )
        self.assertEqual(summary.json(), {
            "bank_balance_vnd": 30_000_000,
            "unpaid_receivables_vnd": 45_000_000,
            "unpaid_payables_vnd": 60_000_000,
            "available_after_payables_vnd": -30_000_000,
        })

        debts = self.client.get("/api/debts").json()
        self.assertEqual(debts["receivable_count"], 1)
        self.assertEqual(debts["payable_count"], 1)
        self.assertEqual({bill["bill_id"] for bill in debts["bills"]}, {"INV-001", "PAY-001"})

    def test_appends_and_separates_vague_promise_until_reviewed(self):
        vague = self.client.get("/api/promises/vague")
        self.assertEqual(vague.status_code, 200)
        self.assertEqual([(item["amount_vnd"], item["status"]) for item in vague.json()],
                         [(25_000_000, "pending_review")])

        resolved = self.client.patch(
            "/api/promises/PROM-002",
            json={"due_date": "2026-12-14"},
            headers={"Origin": "http://localhost:3000"},
        )
        self.assertEqual(resolved.status_code, 200)
        self.assertEqual(
            resolved.headers["access-control-allow-origin"], "http://localhost:3000"
        )
        preflight = self.client.options(
            "/api/promises/PROM-002",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "PATCH",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        self.assertEqual(preflight.status_code, 200)
        self.assertIn("PATCH", preflight.headers["access-control-allow-methods"])
        self.assertEqual(resolved.json()["status"], "scheduled")
        self.assertEqual(resolved.json()["due_date"], "2026-12-14")
        self.assertEqual(self.client.get("/api/promises/vague").json(), [])

    def test_creates_bill_and_rejects_promises_over_invoice_total(self):
        created = self.client.post("/api/bills", json={
            "bill_id": "INV-002",
            "title": "Second customer invoice",
            "direction": "receivable",
            "amount_vnd": 5_000_000,
            "due_date": "2026-12-20",
        })
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.json()["status"], "unpaid")
        self.assertEqual(self.client.post(
            "/api/bills/INV-001/promises", json={"amount_vnd": 1}
        ).status_code, 409)

    def test_appends_promise_without_date_as_pending_review(self):
        bill = self.client.post("/api/bills", json={
            "bill_id": "INV-003",
            "title": "New customer invoice",
            "direction": "receivable",
            "amount_vnd": 8_000_000,
        })
        self.assertEqual(bill.status_code, 201)
        promise = self.client.post(
            "/api/bills/INV-003/promises",
            json={"amount_vnd": 3_000_000, "source_message": "I'll pay next week."},
        )
        self.assertEqual(promise.status_code, 201)
        self.assertIsNone(promise.json()["due_date"])
        self.assertEqual(promise.json()["status"], "pending_review")
