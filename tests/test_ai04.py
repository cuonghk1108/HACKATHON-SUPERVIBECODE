import unittest

from scripts.eval_ai_20 import evaluate


class EvaluationTests(unittest.TestCase):
    def test_invented_date_fails_review_even_if_amount_matches(self):
        gold = dict(amount_vnd=20000000, expected_on=None, status="pending_review", needs_review=True)
        case = dict(expected_promises=[gold], expected_tokens=[], expected_sanitized_message="20000000",
                    review_message=False)
        got = dict(promises=[dict(gold, expected_on="2026-12-11")], sanitized_message="20000000")
        scores = evaluate(case, got, True)
        self.assertEqual(scores["amount"], [1,1])
        self.assertEqual(scores["review"], [0,1])
        self.assertEqual(scores["full"], [0,1])

    def test_http_failure_cannot_pass_an_empty_reference(self):
        case = dict(expected_promises=[], expected_tokens=[], expected_sanitized_message="",
                    review_message=False)
        self.assertEqual(evaluate(case, {}, False)["amount"], [0,1])
