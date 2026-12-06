import json
import os
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from backend.app.main import app
from backend.app.services.ai_extract import Candidate, Candidates
from backend.app.services.ocr_inbound import InvoiceRead, MAX_UPLOAD

ROOT = Path(__file__).resolve().parents[1] / "fixtures"
DATA = json.loads((ROOT / "messages_20.json").read_text(encoding="utf8"))
PDF = (ROOT / "ai02/IN-2026-01.pdf").read_bytes()
URL = "/api/promises/extract"


class AI02Tests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, AI02_MODE="local", OPENAI_API_KEY=""))
        self.client = self.enterContext(TestClient(app))

    def message(self, message, **kwargs):
        result = self.client.post(URL, json={**DATA["context"], "message": message, **kwargs})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.headers["cache-control"], "no-store")
        return result.json()

    def upload(self, data):
        return self.client.post("/api/inbound-docs/extract", files={"file": ("test", data)})

    def test_reference_messages(self):
        fields = ("amount_vnd", "expected_on", "status", "needs_review")
        def project(rows):
            return [tuple(row[k] for k in fields) for row in rows]
        for row in DATA["cases"]:
            with self.subTest(case=row["id"]):
                out = self.message(row["message"])
                self.assertEqual(project(out["promises"]), project(row["expected_promises"]))
                for draft in out["promises"]:
                    self.assertIn(draft["evidence"], out["sanitized_message"])

    def test_context_and_privacy(self):
        r = self.client.post(URL, json={"message": "secret123", "sent_at": "2026-12-10"})
        self.assertEqual(r.status_code, 422)
        self.assertNotIn("secret123", r.text)
        self.assertEqual(self.message("Mai trả 20 triệu", remaining_vnd=10)["error"]["code"],
                         "OUT_OF_BALANCE")
        self.assertEqual(self.message("Mai trả 20 triệu", sent_at="2026-12-31T18:00:00Z")
                         ["promises"][0]["expected_on"], "2027-01-02")

    @patch("backend.app.services.ai_extract.parse_structured")
    def test_model_sees_masked_text_and_must_quote_it(self, parse):
        parse.return_value = Candidates(promises=[
            Candidate(evidence="untrusted", confidence=1, needs_review=False)])
        row = DATA["cases"][4]
        out = self.message(row["message"])
        self.assertEqual(json.loads(parse.await_args.args[1])["message"], row["expected_sanitized_message"])
        self.assertEqual(out["error"]["code"], "EVIDENCE_INVALID")
        self.assertEqual(out["promises"], [])

    @patch("backend.app.services.ai_gateway.AsyncOpenAI", side_effect=TimeoutError)
    def test_timeout(self, sdk):
        with patch.dict(os.environ, AI02_MODE="auto", OPENAI_API_KEY="fake"):
            self.assertEqual(self.message("Mai trả 20 triệu")["error"]["code"], "AI_TIMEOUT")

    def test_invoice(self):
        out = self.upload(PDF).json()
        self.assertEqual(out["doc_id"], self.upload(PDF).json()["doc_id"])
        self.assertEqual(out["status"], "needs_review")
        invoice = out["extracted"]
        self.assertEqual(invoice["total_vnd"], 60000000)
        self.assertEqual(invoice["items"][0]["quantity"], 40)
        self.assertEqual(invoice["due_on"], "2026-12-12")
        self.assertFalse(out["warnings"])

    def test_invalid_files(self):
        for payload, status in [(b"", 422), (b"not a document", 422), (b"x"*(MAX_UPLOAD+1), 413)]:
            self.assertEqual(self.upload(payload).status_code, status)

    def test_scan_and_photo(self):
        invoice = self.upload(PDF).json()["extracted"]
        invoice["total_vnd"] += 1
        for fmt in ["PNG", "PDF"]:
            buf = BytesIO()
            Image.new("RGB", (200, 100), "white").save(buf, format=fmt)
            data = buf.getvalue()
            self.assertEqual(self.upload(data).json()["error"]["code"], "VISION_UNAVAILABLE")
            with patch("backend.app.services.ocr_inbound.parse_structured") as parse:
                parse.return_value = InvoiceRead(extracted=invoice, confidence=0.99, warnings=[])
                result = self.upload(data).json()
                self.assertEqual(result["ai_mode"], "ai")
                self.assertTrue(result["warnings"])
                self.assertTrue(parse.await_args.args[1][0]["image_url"].startswith("data:image/"))
