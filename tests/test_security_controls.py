import os
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.routers import workspace_ops, zalo


def test_demo_mutations_disabled_before_database_access():
    with TestClient(app, client=("127.0.0.1", 50000)) as client:
        with patch.dict(os.environ, CASHFLOW_ENABLE_DEMO_MUTATIONS="false"):
            with patch.object(workspace_ops, "db_session", side_effect=AssertionError("Must not open ledger")):
                assert client.post("/api/demo/reset").status_code == 404
                assert client.post("/api/payments/webhook", json={}).status_code == 404


def test_unsigned_zalo_webhook_stops_before_extraction():
    with TestClient(app) as client:
        with patch.object(zalo, "extract_promises", side_effect=AssertionError("Must not call provider")):
            payload = {"event_name": "user_send_text", "message": {"text": "Tin tổng hợp"}}
            assert client.post("/api/zalo/webhook", json=payload).status_code == 401
            assert client.post("/api/zalo/webhook", content=b"x"*65537).status_code == 413
            assert client.post("/api/zalo/webhook", json=[]).status_code == 400


def test_unknown_zalo_oauth_state_stops_before_token_exchange():
    with TestClient(app) as client:
        with patch.object(zalo, "exchange_code_for_token", side_effect=AssertionError("Must not use OAuth")):
            response = client.get("/api/zalo/oauth/callback", params={"code":"fixture","state":"unknown"})
            assert response.status_code == 400
