/**
 * MOCK backend, frontend only. Stands in for BE02/BE03/AI02/AI03 until they exist.
 * Switched off with NEXT_PUBLIC_USE_MOCKS=false (see src/lib/api.ts).
 * State lives in localStorage so the demo survives a page reload.
 */
import type { Cashflow, ConfirmRequest, ExtractResponse, ForecastPoint, PaymentPromise, PaymentRequest, PaymentRequestCreate, ScenarioRequest, WebhookEvent, WebhookResult } from "../lib/api.ts";

export class MockError extends Error {}

type State = Omit<Cashflow, "forecast"> & { seen_txn: string[]; seq: number };

/** Demo data from CLAUDE.md / plan: balance 30M, invoice 45M, payable 60M due Saturday 12/12. */
export function seed(): State {
  return {
    as_of: "2026-12-10", // sent_at of fixtures/messages_20.json
    balance_vnd: 30_000_000,
    invoices: [{ invoice_id: "INV-001", customer_id: "KH-MOCK-01", total_vnd: 45_000_000, received_vnd: 0, due_on: "2026-12-15" }],
    promises: [],
    payables: [{ payable_id: "PAY-MOCK-01", description: "Tiền hàng nhà cung cấp", due_on: "2026-12-12", amount_vnd: 60_000_000, status: "open" }],
    ledger: [],
    payment_requests: [],
    seen_txn: [],
    seq: 1,
  };
}

const KEY = "cfg-mock-db";
let mem: State | null = null;
export function load(): State {
  if (!mem) {
    const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    mem = saved ? JSON.parse(saved) : seed();
  }
  return mem!;
}
export function save(s: State) {
  mem = s;
  if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(s));
}
const later = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), 400));

// Copied from docs/ai01/examples (AI01). Only these two demo messages are "extracted" by the mock.
const EXAMPLES: Record<string, ExtractResponse> = {
  "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau": {
    ai_mode: "ai",
    sanitized_message: "Thứ Sáu này [NAME_1] ([PHONE_1]) trả trước 20 triệu, phần còn lại tuần sau",
    pii_redacted: [{ type: "NAME", token: "[NAME_1]" }, { type: "PHONE", token: "[PHONE_1]" }],
    promises: [
      { amount_vnd: 20_000_000, expected_on: "2026-12-11", evidence: "Thứ Sáu này [NAME_1] ([PHONE_1]) trả trước 20 triệu", confidence: 0.95, needs_review: false, status: "draft" },
      { amount_vnd: 25_000_000, expected_on: null, evidence: "phần còn lại tuần sau", confidence: 0.65, needs_review: true, status: "pending_review" },
    ],
    error: null,
  },
  "Tuần sau anh chuyển 20 triệu nhé em": {
    ai_mode: "ai",
    sanitized_message: "Tuần sau anh chuyển 20 triệu nhé em",
    pii_redacted: [],
    promises: [{ amount_vnd: 20_000_000, expected_on: null, evidence: "Tuần sau anh chuyển 20 triệu", confidence: 0.65, needs_review: true, status: "pending_review" }],
    error: null,
  },
};

export function extract(message: string): Promise<ExtractResponse> {
  return later(
    EXAMPLES[message.trim()] ?? {
      ai_mode: "manual",
      sanitized_message: message,
      pii_redacted: [],
      promises: [],
      error: { code: "AI_UNAVAILABLE", message: "AI chưa trích được tin này (bản mock chỉ hỗ trợ tin mẫu M05, M09). Vui lòng nhập các đợt thanh toán để duyệt." },
    },
  );
}

/** Money promised by approved promises but not yet received. */
export const scheduled = (s: State, invoice_id: string) =>
  s.promises.filter((p) => p.invoice_id === invoice_id && p.status === "approved").reduce((t, p) => t + p.amount_vnd, 0);

export function confirmSync(s: State, req: ConfirmRequest): PaymentPromise {
  const inv = s.invoices.find((i) => i.invoice_id === req.invoice_id);
  if (!inv) throw new MockError("Không tìm thấy hóa đơn.");
  if (!Number.isInteger(req.amount_vnd) || req.amount_vnd <= 0) throw new MockError("Số tiền phải là số nguyên dương.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.expected_on)) throw new MockError("Cần chọn ngày hẹn trước khi duyệt.");
  const open = inv.total_vnd - inv.received_vnd - scheduled(s, inv.invoice_id);
  if (req.amount_vnd > open) throw new MockError(`Số tiền vượt phần còn nợ chưa có lịch (${open.toLocaleString("vi-VN")} ₫). Khoản này cần đối soát lại.`);
  const p: PaymentPromise = { ...req, promise_id: `PRM-${s.seq++}`, version: 1, status: "approved" };
  s.promises.push(p);
  return p;
}

export async function confirm(req: ConfirmRequest) {
  const s = load();
  const p = confirmSync(s, req);
  save(s);
  return later(p);
}

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * End-of-day balance = start + expected inflow - expected outflow (plan, "Cách tính").
 * Inflow per invoice is capped at what is still owed, so received cash is never forecast again.
 * shortcut: promises/payables dated before as_of are ignored, ask AI03 how overdue items should count.
 */
export function forecastOf(s: State, delay?: ScenarioRequest, days = 7): ForecastPoint[] {
  const inflow = new Map<string, number>();
  for (const inv of s.invoices) {
    let left = inv.total_vnd - inv.received_vnd;
    s.promises
      .filter((p) => p.invoice_id === inv.invoice_id && p.status === "approved")
      .map((p) => [p.promise_id === delay?.promise_id ? shift(p.expected_on, delay.delay_days) : p.expected_on, p.amount_vnd] as const)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([d, amt]) => {
        const take = Math.min(amt, left);
        left -= take;
        inflow.set(d, (inflow.get(d) ?? 0) + take);
      });
  }
  let balance = s.balance_vnd;
  return Array.from({ length: days }, (_, i) => {
    const date = shift(s.as_of, i);
    const out = s.payables.filter((p) => p.status === "open" && p.due_on === date).reduce((t, p) => t + p.amount_vnd, 0);
    balance += (inflow.get(date) ?? 0) - out;
    return { date, balance_vnd: balance };
  });
}

export const snapshot = (s: State): Cashflow => {
  const { seen_txn: _a, seq: _b, ...rest } = s;
  return { ...rest, forecast: forecastOf(s) };
};
export const cashflow = () => later(snapshot(load()));
export const scenario = (req: ScenarioRequest) => later({ forecast: forecastOf(load(), req) });

export function createRequestSync(s: State, req: PaymentRequestCreate): PaymentRequest {
  const inv = s.invoices.find((i) => i.invoice_id === req.invoice_id);
  if (!inv) throw new MockError("Không tìm thấy hóa đơn.");
  if (!Number.isInteger(req.amount_vnd) || req.amount_vnd <= 0 || req.amount_vnd > inv.total_vnd - inv.received_vnd)
    throw new MockError("Số tiền QR phải lớn hơn 0 và không vượt phần còn nợ.");
  const n = s.seq++;
  const pr: PaymentRequest = { ...req, request_id: `PR-${n}`, reference: `CFG${String(n).padStart(4, "0")}`, status: "pending" };
  s.payment_requests.push(pr);
  return pr;
}

/** Simulated provider event: a transaction is recorded once, mismatches go to review (BE03 criteria). */
export function webhookSync(s: State, ev: WebhookEvent): WebhookResult {
  if (s.seen_txn.includes(ev.transaction_id)) return { result: "duplicate" };
  const pr = s.payment_requests.find((r) => r.reference === ev.reference);
  if (!pr) return { result: "unknown_reference" };
  s.seen_txn.push(ev.transaction_id);
  if (pr.status !== "pending") return { result: "request_closed" };
  if (ev.amount_vnd !== pr.amount_vnd) {
    pr.status = "needs_review";
    return { result: "amount_mismatch" };
  }
  const inv = s.invoices.find((i) => i.invoice_id === pr.invoice_id)!;
  pr.status = "paid";
  inv.received_vnd += ev.amount_vnd;
  s.balance_vnd += ev.amount_vnd;
  s.ledger.push({ source_txn_id: ev.transaction_id, recorded_on: s.as_of, direction: "in", amount_vnd: ev.amount_vnd, invoice_id: inv.invoice_id });
  // Settle approved promises (earliest first) so received cash leaves the forecast.
  let left = ev.amount_vnd;
  for (const p of s.promises.filter((p) => p.invoice_id === inv.invoice_id && p.status === "approved").sort((a, b) => a.expected_on.localeCompare(b.expected_on))) {
    const take = Math.min(left, p.amount_vnd);
    left -= take;
    p.amount_vnd -= take;
    if (p.amount_vnd === 0) p.status = "completed";
    else if (take) p.version++;
  }
  return { result: "recorded" };
}

const mutate = <T,>(fn: (s: State) => T) => {
  const s = load();
  const out = fn(s);
  save(s);
  return later(out);
};
export const createRequest = (req: PaymentRequestCreate) => mutate((s) => createRequestSync(s, req));
export const webhook = (ev: WebhookEvent) => mutate((s) => webhookSync(s, ev));
export const reset = () => {
  save(seed());
  return later({ ok: true });
};
