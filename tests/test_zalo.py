import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from backend.app.main import app


class ZaloTests(unittest.TestCase):
    def test_signed_delivery_review_extract(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {
            "CASHFLOW_DB_PATH": str(Path(folder)/"db.sqlite3"), "ZALO_APP_ID":"app",
            "ZALO_OA_ID":"oa", "ZALO_OA_SECRET":"test-secret", "ZALO_REVIEW_TOKEN":"review",
            "AI02_MODE":"local",
        }), TestClient(app) as client:
            event = dict(app_id="app", timestamp="1796864400000",recipient={"id":"oa"},
                         event_name="user_send_text",message={"msg_id":"01","text":"Lan (0901234567) mai trả 20 triệu"})
            def deliver(valid=True):
                body = json.dumps(event,ensure_ascii=False).encode()
                sig = hashlib.sha256(b"app"+body+event["timestamp"].encode()+b"test-secret").hexdigest()
                return client.post("/api/zalo/webhook",content=body,
                                   headers={"X-ZEvent-Signature":"mac="+(sig if valid else "bad")})
            self.assertEqual(deliver(False).status_code,403)
            self.assertEqual(deliver().status_code,200)
            self.assertEqual(deliver().status_code,200)
            event["recipient"]["id"]="other"
            self.assertEqual(deliver().status_code,403)
            self.assertEqual(client.get("/api/zalo/inbox").status_code,401)
            rows=client.get("/api/zalo/inbox",headers={"Authorization":"Bearer review"}).json()
            self.assertEqual(len(rows),1)
            self.assertNotIn("0901234567",rows[0]["masked"])
            out=client.post("/api/promises/extract",json=dict(message=rows[0]["masked"],
                sent_at=rows[0]["sent_at"],invoice_id="INV-001",remaining_vnd=45000000)).json()
            self.assertEqual(out["promises"][0]["amount_vnd"],20000000)
