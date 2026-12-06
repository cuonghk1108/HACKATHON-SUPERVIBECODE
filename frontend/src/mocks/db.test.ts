// Self-check for the mock backend's business rules. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmSync, seed } from "./db.ts";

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
