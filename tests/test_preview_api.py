import json
from pathlib import Path
import unittest

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.routers.ai01 import get_contacts


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.url = "/api/promises/sanitize"

    def test_preview_matches_frontend_example(self):
        message = "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau"
        reply = self.client.post(self.url, json={"message": message},
                                 headers={"Origin": "http://localhost:3000"})
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.headers["cache-control"], "no-store")
        self.assertEqual(reply.headers["access-control-allow-origin"], "http://localhost:3000")
        self.assertEqual(reply.json(), {
            "sanitized_message": "Thứ Sáu này [NAME_1] ([PHONE_1]) trả trước 20 triệu, phần còn lại tuần sau",
            "pii_redacted": [{"type": "NAME", "token": "[NAME_1]"},
                             {"type": "PHONE", "token": "[PHONE_1]"}],
        })

    def test_bad_request_does_not_echo_input(self):
        for body in [{}, {"message": "  "}, {"message": 123}, {"message": "0912345678" * 801},
                     {"message": "0912345678", "contact_names": ["Lan"]}]:
            with self.subTest(keys=list(body)):
                reply = self.client.post(self.url, json=body)
                self.assertEqual(reply.status_code, 422)
                self.assertNotIn("0912345678", reply.text)

    def test_contact_dependency(self):
        self.addCleanup(app.dependency_overrides.__setitem__, get_contacts, app.dependency_overrides[get_contacts])
        app.dependency_overrides[get_contacts] = lambda: (("Quỳnh",), ("An",))
        reply = self.client.post(self.url, json={"message": "Quỳnh nhờ an liên hệ. Thanh toán 20000000."})
        self.assertEqual(reply.json()["sanitized_message"], "[NAME_1] nhờ [NAME_2] liên hệ. Thanh toán 20000000.")

    def test_1536_previews(self):
        fixture = Path(__file__).resolve().parents[1] / "fixtures/ai01/pii_1536.jsonl"
        ids = set()
        with self.client as client, fixture.open(encoding="utf-8") as rows:
            for line in rows:
                case = json.loads(line)
                ids.add(case["id"])
                with self.subTest(case=case["id"]):
                    reply = client.post(self.url, json={"message": case["raw"]})
                    self.assertEqual(reply.status_code, 200)
                    self.assertEqual(reply.json()["sanitized_message"], case["expected_masked"])
        self.assertEqual(len(ids), 1536)
