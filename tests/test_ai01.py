import json
import unicodedata
import unittest
from pathlib import Path

from backend.app.services.pii_filter import sanitize_pii

ROOT = Path(__file__).resolve().parents[1]


def read_json(relative):
    return json.loads((ROOT / relative).read_text(encoding="utf-8"))


DATA = read_json("fixtures/messages_20.json")


class MaskingTests(unittest.TestCase):
    def test_required_p1_p5(self):
        cases = read_json("fixtures/pii_cases.json")
        self.assertEqual([c["id"] for c in cases], [f"P{i}" for i in range(1, 6)])
        for case in cases:
            with self.subTest(case=case["id"]):
                self.assertEqual(sanitize_pii(case["message"])["sanitized_message"],
                                 case["expected"])

    def test_all_twenty_messages(self):
        self.assertEqual([c["id"] for c in DATA["cases"]], [f"M{i:02}" for i in range(1, 21)])
        for case in DATA["cases"]:
            with self.subTest(case=case["id"]):
                out = sanitize_pii(case["message"], DATA["contact_names"])
                self.assertEqual(out["sanitized_message"], case["expected_sanitized_message"])
                self.assertEqual([t["token"] for t in out["pii_redacted"]], case["expected_tokens"])
                for tag in out["pii_redacted"]:
                    self.assertEqual(set(tag), {"type", "token"})
                    self.assertTrue(tag["token"].startswith("[" + tag["type"] + "_"))
                for promise in case["expected_promises"]:
                    self.assertIn(promise["amount_cue"], out["sanitized_message"])

    def test_same_phone_two_spellings(self):
        out = sanitize_pii("0912345678 hoặc +84 912 345 678")
        self.assertEqual(out["sanitized_message"], "[PHONE_1] hoặc [PHONE_1]")
        self.assertEqual(len(out["pii_redacted"]), 1)

    def test_context_beats_phone_prefix_and_preserves_amount(self):
        out = sanitize_pii("STK: 0912345678 20000000 đồng")
        self.assertEqual(out["sanitized_message"], "STK: [BANK_ACC_1] 20000000 đồng")

    def test_no_conflict_with_preexisting_token(self):
        out = sanitize_pii("[PHONE_1] hoặc 0912345678")
        self.assertEqual(out["sanitized_message"], "[PHONE_1] hoặc [PHONE_2]")

    def test_decomposed_vietnamese(self):
        msg = unicodedata.normalize("NFD", "chị Lan trả 15,5tr")
        self.assertEqual(sanitize_pii(msg)["sanitized_message"], "[NAME_1] trả 15,5tr")

    def test_known_name_without_title_and_empty_input(self):
        self.assertEqual(sanitize_pii("Hùng trả 8tr", ["Hùng"])["sanitized_message"],
                         "[NAME_1] trả 8tr")
        self.assertEqual(sanitize_pii(""), {"sanitized_message": "", "pii_redacted": []})

    def test_mock_contract_examples(self):
        for name, idx in [("m05_split", 4), ("m09_review", 8), ("manual_timeout", 4)]:
            case = DATA["cases"][idx]
            example = read_json(f"docs/ai01/examples/{name}.json")
            masked = sanitize_pii(case["message"], DATA["contact_names"])
            self.assertEqual(masked, {k: example[k] for k in masked})
            if example["ai_mode"] == "manual":
                self.assertEqual(example["promises"], [])
                self.assertEqual(example["error"]["code"], "AI_TIMEOUT")
                continue
            self.assertEqual(len(example["promises"]), len(case["expected_promises"]))
            for actual, expected in zip(example["promises"], case["expected_promises"]):
                self.assertIn(actual["evidence"], example["sanitized_message"])
                for key in ("amount_vnd", "expected_on", "needs_review", "status"):
                    self.assertEqual(actual[key], expected[key])


if __name__ == "__main__":
    unittest.main()
