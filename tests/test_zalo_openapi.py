"""Tests for Zalo for Developers OpenAPI integration (OAuth v4, OA v3.0, Webhook)."""
import base64
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services import zalo_openapi


class ZaloOpenAPITests(unittest.TestCase):
    def setUp(self):
        self.tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.token_path = str(Path(self.tmp) / "zalo_tokens.json")
        self.env = {
            "ZALO_APP_ID": "1469624529616032354",
            "ZALO_APP_SECRET": "test_secret_key_abc",
            "ZALO_OA_SECRET_KEY": "",
            "ZALO_REDIRECT_URI": "http://127.0.0.1:8000/api/zalo/oauth/callback",
            "ZALO_OA_ACCESS_TOKEN": "",
            "ZALO_OA_REFRESH_TOKEN": "",
            "ZALO_TOKEN_PATH": self.token_path,
            "ZALO_WEBHOOK_STRICT": "false",
        }
        self.enterContext(patch.dict(os.environ, self.env))
        self.client = self.enterContext(TestClient(app))

    def test_status_never_leaks_secret_and_warns_when_equal_to_app_id(self):
        r = self.client.get("/api/zalo/status")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["configured"])
        self.assertEqual(body["app_id"], "1469624529616032354")
        self.assertNotIn("test_secret_key_abc", json.dumps(body))

        with patch.dict(os.environ, {"ZALO_APP_SECRET": "1469624529616032354"}):
            warned = self.client.get("/api/zalo/status").json()
            self.assertTrue(any("trùng với ZALO_APP_ID" in w for w in warned["warnings"]))

    def test_oauth_url_pkce_and_callback_token_exchange(self):
        r = self.client.get("/api/zalo/oauth/url")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertIn("https://oauth.zaloapp.com/v4/oa/permission?", data["authorize_url"])
        self.assertIn("app_id=1469624529616032354", data["authorize_url"])
        state = data["state"]
        stored_verifier = zalo_openapi._PKCE_STATES[state]["code_verifier"]
        expected_challenge = base64.urlsafe_b64encode(
            hashlib.sha256(stored_verifier.encode("ascii")).digest()
        ).decode("ascii").rstrip("=")
        self.assertEqual(data["code_challenge"], expected_challenge)

        captured = {}

        async def fake_post(url, *, form, headers, client=None):
            captured["url"] = url
            captured["form"] = form
            captured["headers"] = headers
            return {"access_token": "AT_123", "refresh_token": "RT_456", "expires_in": "90000"}

        with patch.object(zalo_openapi, "_post_form", side_effect=fake_post):
            cb = self.client.get(
                "/api/zalo/oauth/callback",
                params={"code": "AUTH_CODE_99", "oa_id": "OA_77", "state": state},
            )
        self.assertEqual(cb.status_code, 200, cb.text)
        self.assertEqual(captured["url"], zalo_openapi.ZALO_OA_TOKEN_URL)
        self.assertEqual(captured["headers"]["secret_key"], "test_secret_key_abc")
        self.assertEqual(captured["form"]["code_verifier"], stored_verifier)
        self.assertEqual(captured["form"]["grant_type"], "authorization_code")

        status = self.client.get("/api/zalo/status").json()
        self.assertTrue(status["has_access_token"])
        self.assertTrue(status["has_refresh_token"])
        self.assertEqual(status["oa_id"], "OA_77")

    def test_send_cs_message_uses_oa_v3_endpoint(self):
        zalo_openapi.save_tokens({"access_token": "AT_LIVE"})
        captured = {}

        async def fake_request(method, url, *, headers, json_body=None, client=None):
            captured["method"] = method
            captured["url"] = url
            captured["headers"] = headers
            captured["body"] = json_body
            return {"error": 0, "message": "Success", "data": {"message_id": "MSG_1"}}

        with patch.object(zalo_openapi, "_request_json", side_effect=fake_request):
            res = self.client.post(
                "/api/zalo/messages/send",
                json={"user_id": "2468458835296117922", "text": "Nhac thanh toan hoa don INV-001"},
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(captured["url"], zalo_openapi.ZALO_OA_MESSAGE_CS_URL)
        self.assertEqual(captured["headers"]["access_token"], "AT_LIVE")
        self.assertEqual(captured["body"]["recipient"]["user_id"], "2468458835296117922")

    def test_webhook_mac_verification_and_ai01_ai02_extraction(self):
        payload = {
            "app_id": "1469624529616032354",
            "event_name": "user_send_text",
            "timestamp": "1796868000000",
            "sender": {"id": "USR_01"},
            "message": {
                "msg_id": "m1",
                "text": "Thứ Sáu này Lan (0901234567) trả trước 20 triệu, phần còn lại tuần sau",
            },
        }
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        mac = hashlib.sha256(
            f"{payload['app_id']}{raw.decode('utf-8')}{payload['timestamp']}test_secret_key_abc".encode("utf-8")
        ).hexdigest()

        bad = self.client.post(
            "/api/zalo/webhook",
            content=raw,
            headers={"Content-Type": "application/json", "X-ZEvent-Signature": "mac=deadbeef"},
        )
        self.assertEqual(bad.status_code, 401)

        ok = self.client.post(
            "/api/zalo/webhook",
            content=raw,
            headers={"Content-Type": "application/json", "X-ZEvent-Signature": f"mac={mac}"},
        )
        self.assertEqual(ok.status_code, 200, ok.text)
        out = ok.json()
        self.assertTrue(out["received"])
        self.assertTrue(out["verified"])
        self.assertNotIn("0901234567", json.dumps(out))
        self.assertIn("[PHONE_1]", out["extracted"]["sanitized_message"])
        self.assertGreaterEqual(len(out["extracted"]["promises"]), 1)
