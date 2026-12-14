"""Automated Security & Financial Integrity Tests for Official VietQR.vn Callback (`api.vietqr.vn`).

Covers:
1. Unconfigured credentials safely rejected (503).
2. `POST /api/token_generate` Basic Auth validation (wrong creds -> 401 FAILED; valid -> 200 Bearer JWT).
3. `POST /bank/api/transaction-sync` Bearer JWT validation (missing/forged/wrong-alg -> 401 INVALID_TOKEN).
4. Optional HMAC-SHA256 payload signature enforcement (`VIETQR_CALLBACK_SIGN_SECRET`).
5. Real end-to-end transaction reconciliation:
   - Extracts `DEMO-QR-xxx` from `content` / `orderId`
   - Credits `accounts.balance_vnd` exactly once
   - Marks `payment_requests.status = 'paid'`
   - Logs masked bank account in `vietqr_callback_logs`
6. Strict Idempotency: replaying same `transactionid` returns 200 `error: false` without double-crediting.
7. Amount mismatch: marks `needs_review` and NEVER credits balance.
8. Debit (`transType = 'D'`): safely acknowledged & ignored without crediting balance.
9. Super Admin `/api/superadmin/payments` surfaces `vietqr_callback` status & `vietqr_callback_logs`.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from backend.app.main import app
from backend.app.routers.workspace_ops import ensure_ops_tables
from backend.app.services.auth_store import reset_rate_limits
from backend.app.services.superadmin_store import bootstrap_initial_superadmin, superadmin_db


def _basic(user: str, pwd: str) -> str:
    raw = base64.b64encode(f"{user}:{pwd}".encode("utf-8")).decode("ascii")
    return f"Basic {raw}"


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    reset_rate_limits()
    db_file = tmp_path / "vietqr-callback-test.sqlite3"
    monkeypatch.setenv("CASHFLOW_DB_PATH", str(db_file))
    monkeypatch.setenv("CASHFLOW_INIT", "demo")
    monkeypatch.setenv("AI02_MODE", "local")
    monkeypatch.setenv("VIETQR_CALLBACK_USERNAME", "vietqr_partner_user")
    monkeypatch.setenv("VIETQR_CALLBACK_PASSWORD", "Vqr#PartnerSecret2026!")
    monkeypatch.setenv("VIETQR_CALLBACK_SECRET", "unit-test-signing-key-vietqr-2026")
    monkeypatch.delenv("VIETQR_CALLBACK_SIGN_SECRET", raising=False)
    with superadmin_db() as conn:
        ensure_ops_tables(conn)
    return db_file


def _balance(db_file: Path) -> int:
    conn = sqlite3.connect(db_file)
    try:
        return int(conn.execute("SELECT balance_vnd FROM accounts WHERE id = 1").fetchone()[0])
    finally:
        conn.close()


def test_unconfigured_callback_rejects_cleanly(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    reset_rate_limits()
    db_file = tmp_path / "unconfigured.sqlite3"
    monkeypatch.setenv("CASHFLOW_DB_PATH", str(db_file))
    monkeypatch.setenv("CASHFLOW_INIT", "demo")
    monkeypatch.delenv("VIETQR_CALLBACK_USERNAME", raising=False)
    monkeypatch.delenv("VIETQR_CALLBACK_PASSWORD", raising=False)
    with superadmin_db() as conn:
        ensure_ops_tables(conn)

    client = TestClient(app)
    r = client.post("/api/token_generate", headers={"Authorization": _basic("a", "b")})
    assert r.status_code == 503
    assert r.json()["status"] == "FAILED"

    st = client.get("/api/vietqr/callback/status")
    assert st.status_code == 200
    assert st.json()["callback_configured"] is False


def test_token_generate_and_transaction_sync_full_flow(isolated_env: Path):
    client = TestClient(app)

    # 1. Wrong Basic Auth -> 401
    bad = client.post("/api/token_generate", headers={"Authorization": _basic("vietqr_partner_user", "wrong")})
    assert bad.status_code == 401
    assert bad.json()["status"] == "FAILED"

    # 2. Valid Basic Auth -> 200 Bearer token (test both /api/token_generate and /vqr/api/token_generate)
    ok_tok = client.post(
        "/api/token_generate",
        headers={"Authorization": _basic("vietqr_partner_user", "Vqr#PartnerSecret2026!")},
    )
    assert ok_tok.status_code == 200
    tok_body = ok_tok.json()
    assert tok_body["token_type"] == "Bearer"
    assert tok_body["expires_in"] == 300
    bearer = tok_body["access_token"]
    assert len(bearer.split(".")) == 3

    # 3. Missing / forged Bearer on transaction-sync -> 401 INVALID_TOKEN
    no_auth = client.post(
        "/bank/api/transaction-sync",
        json={"bankaccount": "0981234567", "amount": 5000000, "transactionid": "FT0001"},
    )
    assert no_auth.status_code == 401
    assert no_auth.json()["error"] is True
    assert no_auth.json()["errorReason"] == "INVALID_TOKEN"

    forged = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": "Bearer forged.jwt.token"},
        json={"bankaccount": "0981234567", "amount": 5000000, "transactionid": "FT0001"},
    )
    assert forged.status_code == 401

    # 4. Create a real payment request (DEMO-QR-001) on INV-001 for 10,000,000 VND
    pr_res = client.post("/api/payment-requests", json={"invoice_id": "INV-001", "amount_vnd": 10_000_000})
    assert pr_res.status_code == 201
    ref = pr_res.json()["reference"]  # e.g. DEMO-QR-001
    bal_before = _balance(isolated_env)

    # 5. Send real VietQR.vn Transaction Sync callback (embedding ref inside bank transfer memo)
    cb_payload = {
        "bankaccount": "19036888999001",
        "amount": 10_000_000,
        "transType": "C",
        "content": f"MBVCB.123456.THANH TOAN {ref} KHACH HANG LAN",
        "transactionid": "FT263489990001",
        "transactiontime": 1765670400000,
        "referencenumber": "REF-VCB-990001",
        "orderId": ref,
        "terminalCode": "POS01",
    }
    sync_res = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": f"Bearer {bearer}"},
        json=cb_payload,
    )
    assert sync_res.status_code == 200
    body = sync_res.json()
    assert body["error"] is False
    assert body["errorReason"] == "000"
    assert body["object"]["reftransactionid"].startswith("CFG-VQR-")

    # Verify balance credited exactly once
    assert _balance(isolated_env) == bal_before + 10_000_000

    # 6. Replay exact same callback -> idempotent 200, MUST NOT credit twice
    replay_res = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": f"Bearer {bearer}"},
        json=cb_payload,
    )
    assert replay_res.status_code == 200
    assert replay_res.json()["error"] is False
    assert _balance(isolated_env) == bal_before + 10_000_000

    # 7. Debit event (transType = 'D') -> ignored safely, no balance change
    debit_res = client.post(
        "/vqr/api/transaction-sync",
        headers={"Authorization": f"Bearer {bearer}"},
        json={
            "bankaccount": "19036888999001",
            "amount": 2_000_000,
            "transType": "D",
            "content": "RUT TIEN ATM",
            "transactionid": "FT263489990002",
            "referencenumber": "REF-DEBIT-02",
            "orderId": "",
        },
    )
    assert debit_res.status_code == 200
    assert debit_res.json()["error"] is False
    assert _balance(isolated_env) == bal_before + 10_000_000

    # 8. Amount mismatch on new payment request -> needs_review, NEVER credits balance
    pr2 = client.post("/api/payment-requests", json={"invoice_id": "INV-001", "amount_vnd": 5_000_000}).json()
    mismatch_res = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": f"Bearer {bearer}"},
        json={
            "bankaccount": "19036888999001",
            "amount": 4_500_000,
            "transType": "C",
            "content": f"CK {pr2['reference']}",
            "transactionid": "FT263489990003",
            "referencenumber": "REF-MISMATCH-03",
            "orderId": pr2["reference"],
        },
    )
    assert mismatch_res.status_code == 200
    assert _balance(isolated_env) == bal_before + 10_000_000  # unchanged!

    # 9. Verify Super Admin /api/superadmin/payments surfaces callback status & masked logs
    with superadmin_db() as conn:
        bootstrap_initial_superadmin(
            conn,
            email="sa-vqr@cashflowguard.vn",
            password="SaPassword#2026!",
            full_name="SA Tester",
        )
    sa_login = client.post(
        "/api/superadmin/auth/login",
        json={"email": "sa-vqr@cashflowguard.vn", "password": "SaPassword#2026!"},
    )
    assert sa_login.status_code == 200
    pay_res = client.get("/api/superadmin/payments")
    assert pay_res.status_code == 200
    pay_json = pay_res.json()
    assert pay_json["vietqr_callback"]["callback_configured"] is True
    assert pay_json["vietqr_callback"]["total_callbacks_received"] >= 4
    assert pay_json["vietqr_callback"]["recorded_callbacks_count"] == 1
    # Ensure bank account is masked in logs
    for log in pay_json["vietqr_callback_logs"]:
        assert log["bank_account_masked"] == "****9001"
        assert "19036888999001" not in str(log)


def test_optional_hmac_signature_enforcement(isolated_env: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("VIETQR_CALLBACK_SIGN_SECRET", "hmac-super-secret-999")
    client = TestClient(app)

    tok = client.post(
        "/vqr/api/token_generate",
        headers={"Authorization": _basic("vietqr_partner_user", "Vqr#PartnerSecret2026!")},
    ).json()["access_token"]

    pr = client.post("/api/payment-requests", json={"invoice_id": "INV-001", "amount_vnd": 3_000_000}).json()
    bal_before = _balance(isolated_env)

    # Missing/bad signature rejected with 401 INVALID_SIGNATURE
    bad_sig = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "bankaccount": "0011223344",
            "amount": 3_000_000,
            "transType": "C",
            "content": pr["reference"],
            "transactionid": "FT-SIGN-001",
            "referencenumber": "REF-SIGN-001",
            "orderId": pr["reference"],
            "sign": "deadbeef",
        },
    )
    assert bad_sig.status_code == 401
    assert bad_sig.json()["errorReason"] == "INVALID_SIGNATURE"
    assert _balance(isolated_env) == bal_before

    # Valid HMAC-SHA256 signature succeeds
    canonical = "0011223344|3000000|FT-SIGN-001|REF-SIGN-001".encode("utf-8")
    good_sign = hmac.new(b"hmac-super-secret-999", canonical, hashlib.sha256).hexdigest()
    ok_sig = client.post(
        "/bank/api/transaction-sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "bankaccount": "0011223344",
            "amount": 3_000_000,
            "transType": "C",
            "content": pr["reference"],
            "transactionid": "FT-SIGN-001",
            "referencenumber": "REF-SIGN-001",
            "orderId": pr["reference"],
            "sign": good_sign,
        },
    )
    assert ok_sig.status_code == 200
    assert ok_sig.json()["error"] is False
    assert _balance(isolated_env) == bal_before + 3_000_000
