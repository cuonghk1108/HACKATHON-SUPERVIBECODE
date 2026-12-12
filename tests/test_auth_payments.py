import unittest

from fastapi.testclient import TestClient

from backend.app.main import app
from tests.postgres_test_utils import isolated_postgres_schema


class AuthPaymentTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(isolated_postgres_schema())
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def sign_up(self, email="owner@example.com"):
        res = self.client.post("/api/auth/register", json={"email": email, "password": "correct horse"})
        self.assertEqual(res.status_code, 201)
        return {"Authorization": "Bearer " + res.json()["token"]}

    def test_register_login_me_logout(self):
        auth = self.sign_up("Owner@Example.com ")
        self.assertEqual(self.client.get("/api/auth/me", headers=auth).json()["email"], "owner@example.com")
        again = self.client.post("/api/auth/register", json={"email": "owner@example.com", "password": "x" * 8})
        self.assertEqual(again.status_code, 409)
        wrong = self.client.post("/api/auth/login", json={"email": "owner@example.com", "password": "wrong pass"})
        nobody = self.client.post("/api/auth/login", json={"email": "no@example.com", "password": "wrong pass"})
        self.assertEqual((wrong.status_code, nobody.status_code), (401, 401))
        ok = self.client.post("/api/auth/login", json={"email": "owner@example.com", "password": "correct horse"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(self.client.post("/api/auth/logout", headers=auth).status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me", headers=auth).status_code, 401)
        self.assertNotIn("password_hash", ok.text)

    def test_qr_payment_reaches_demo_numbers_once(self):
        self.assertEqual(self.client.post("/api/payment-requests",
                                          json={"invoice_id": "INV-001", "amount_vnd": 1}).status_code, 401)
        auth = self.sign_up()
        too_much = self.client.post("/api/payment-requests", headers=auth,
                                    json={"invoice_id": "INV-001", "amount_vnd": 45_000_001})
        self.assertEqual(too_much.status_code, 422)
        pr = self.client.post("/api/payment-requests", headers=auth,
                              json={"invoice_id": "INV-001", "amount_vnd": 20_000_000}).json()
        self.assertEqual(pr["status"], "pending")

        event = {"transaction_id": "TXN-1", "reference": pr["reference"], "amount_vnd": 20_000_000}
        self.assertEqual(self.client.post("/api/payments/webhook", json=event).json(), {"result": "recorded"})
        self.assertEqual(self.client.post("/api/payments/webhook", json=event).json(), {"result": "duplicate"})
        late = {**event, "transaction_id": "TXN-2"}
        self.assertEqual(self.client.post("/api/payments/webhook", json=late).json(), {"result": "request_closed"})
        unknown = {**event, "transaction_id": "TXN-3", "reference": "NOPE"}
        self.assertEqual(self.client.post("/api/payments/webhook", json=unknown).json(),
                         {"result": "unknown_reference"})

        summary = self.client.get("/api/ledger/summary").json()
        self.assertEqual((summary["bank_balance_vnd"], summary["unpaid_receivables_vnd"]),
                         (50_000_000, 25_000_000))
        cash = self.client.get("/api/cashflow?as_of=2026-12-10").json()
        self.assertEqual(cash["invoices"][0]["received_vnd"], 20_000_000)
        self.assertEqual([p["promise_id"] for p in cash["promises"]], [])  # PROM-001 settled, not forecast twice
        self.assertEqual(len(cash["ledger"]), 1)
        self.assertEqual(cash["payment_requests"][0]["status"], "paid")

        self.assertEqual(self.client.post("/api/demo/reset", headers=auth).json(), {"ok": True})
        summary = self.client.get("/api/ledger/summary").json()
        self.assertEqual((summary["bank_balance_vnd"], summary["unpaid_receivables_vnd"]),
                         (30_000_000, 45_000_000))

    def test_amount_mismatch_goes_to_review_without_cash(self):
        auth = self.sign_up()
        pr = self.client.post("/api/payment-requests", headers=auth,
                              json={"invoice_id": "INV-001", "amount_vnd": 20_000_000}).json()
        res = self.client.post("/api/payments/webhook",
                               json={"transaction_id": "T", "reference": pr["reference"], "amount_vnd": 19_000_000})
        self.assertEqual(res.json(), {"result": "amount_mismatch"})
        cash = self.client.get("/api/cashflow?as_of=2026-12-10").json()
        self.assertEqual((cash["balance_vnd"], cash["payment_requests"][0]["status"]), (30_000_000, "needs_review"))


if __name__ == "__main__":
    unittest.main()
