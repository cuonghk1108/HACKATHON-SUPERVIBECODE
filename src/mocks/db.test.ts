// Self-check for the mock backend's business rules. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmSync, createRequestSync, forecastOf, seed, webhookSync } from "./db.ts";

test("confirm caps promises at the unscheduled remainder of the invoice", () => {
  const s = seed();
  confirmSync(s, { invoice_id: "INV-001", amount_vnd: 20_000_000, expected_on: "2026-12-11", evidence: "x" });
  assert.throws(() => confirmSync(s, { invoice_id: "INV-001", amount_vnd: 25_000_001, expected_on: "2026-12-17", evidence: "y" }));
  confirmSync(s, { invoice_id: "INV-001", amount_vnd: 25_000_000, expected_on: "2026-12-17", evidence: "y" });
  assert.equal(s.promises.length, 2);
});

test("confirm rejects a missing date", () => {
  assert.throws(() => confirmSync(seed(), { invoice_id: "INV-001", amount_vnd: 1, expected_on: "", evidence: "x" }));
});

const at = (f: { date: string; balance_vnd: number }[], date: string) => f.find((p) => p.date === date)!.balance_vnd;

test("demo forecast: on time short 10M, late short 30M on Saturday 12/12", () => {
  const s = seed();
  const p = confirmSync(s, { invoice_id: "INV-001", amount_vnd: 20_000_000, expected_on: "2026-12-11", evidence: "x" });
  assert.equal(at(forecastOf(s), "2026-12-11"), 50_000_000);
  assert.equal(at(forecastOf(s), "2026-12-12"), -10_000_000);
  assert.equal(at(forecastOf(s, { promise_id: p.promise_id, delay_days: 3 }), "2026-12-12"), -30_000_000);
});

test("demo QR 20M: balance 50M, receivable 25M, counted once, no double-counted forecast", () => {
  const s = seed();
  confirmSync(s, { invoice_id: "INV-001", amount_vnd: 20_000_000, expected_on: "2026-12-11", evidence: "x" });
  const pr = createRequestSync(s, { invoice_id: "INV-001", amount_vnd: 20_000_000 });
  const ev = { transaction_id: "TX1", reference: pr.reference, amount_vnd: 20_000_000 };
  assert.equal(webhookSync(s, ev).result, "recorded");
  assert.equal(webhookSync(s, ev).result, "duplicate");
  assert.equal(s.balance_vnd, 50_000_000);
  assert.equal(s.invoices[0].total_vnd - s.invoices[0].received_vnd, 25_000_000);
  assert.equal(s.ledger.length, 1);
  assert.equal(at(forecastOf(s), "2026-12-11"), 50_000_000);
  assert.equal(at(forecastOf(s), "2026-12-12"), -10_000_000);
});

test("wrong code is rejected, wrong amount goes to review, balance untouched", () => {
  const s = seed();
  const pr = createRequestSync(s, { invoice_id: "INV-001", amount_vnd: 20_000_000 });
  assert.equal(webhookSync(s, { transaction_id: "A", reference: "NOPE", amount_vnd: 20_000_000 }).result, "unknown_reference");
  assert.equal(webhookSync(s, { transaction_id: "B", reference: pr.reference, amount_vnd: 19_000_000 }).result, "amount_mismatch");
  assert.equal(pr.status, "needs_review");
  assert.equal(s.balance_vnd, 30_000_000);
});
