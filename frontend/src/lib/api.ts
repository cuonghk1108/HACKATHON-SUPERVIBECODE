/**
 * Frontend client for the FE01 API.
 * Endpoints: "API tối thiểu" in CashFlow_Guard_AI_Ke_hoach_trien_khai.pdf.
 * Extraction response: AI01 schema, docs/ai01/extract_response.schema.json.
 * Every other request/response shape is PROPOSED from the plan's table fields
 * (invoices, payment_promises, ...) and must be confirmed by Bách (BE02/BE03).
 */
import type { PIIPreview } from "./ai01";
import * as mock from "../mocks/db.ts";

/** AI02 can run independently while the ledger is still simulated. */
export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";
export const USE_AI02 = !USE_MOCKS || process.env.NEXT_PUBLIC_USE_AI02 === "true";
export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "").replace(/\/$/, "");

// --- AI01 schema ---
export type ExtractedPromise = {
  amount_vnd: number;
  expected_on: string | null;
  confidence: number;
  evidence: string;
  needs_review: boolean;
  status: "draft" | "pending_review";
};
export type ExtractResponse = {
  ai_mode: "ai" | "local" | "manual";
  warnings?: string[];
  sanitized_message: string;
  pii_redacted: PIIPreview["pii_redacted"];
  promises: ExtractedPromise[];
  error: { code: string; message: string } | null;
};

// --- PROPOSED shapes (plan table fields) ---
export type Invoice = {
  invoice_id: string;
  customer_id: string;
  total_vnd: number;
  received_vnd: number;
  due_on: string;
};
export type PaymentPromise = {
  promise_id: string;
  invoice_id: string;
  amount_vnd: number;
  expected_on: string;
  evidence: string;
  version: number;
  status: "draft" | "approved" | "superseded" | "completed";
};
export type Payable = { payable_id: string; description: string; due_on: string; amount_vnd: number; status: "open" | "paid" };
export type LedgerEntry = { source_txn_id: string; recorded_on: string; direction: "in" | "out"; amount_vnd: number; invoice_id: string | null };
export type PaymentRequest = { request_id: string; invoice_id: string; amount_vnd: number; reference: string; status: "pending" | "paid" | "needs_review" };
export type ForecastPoint = { date: string; balance_vnd: number };
export type Cashflow = {
  as_of: string;
  balance_vnd: number;
  invoices: Invoice[];
  promises: PaymentPromise[];
  payables: Payable[];
  ledger: LedgerEntry[];
  payment_requests: PaymentRequest[];
  forecast: ForecastPoint[];
};
/** What-if: one approved promise arrives delay_days later. */
export type ScenarioRequest = { promise_id: string; delay_days: number };
export type PaymentRequestCreate = { invoice_id: string; amount_vnd: number };
/** Simulated provider event sent to POST /payments/webhook. */
export type WebhookEvent = { transaction_id: string; reference: string; amount_vnd: number };
export type WebhookResult = { result: "recorded" | "duplicate" | "unknown_reference" | "amount_mismatch" | "request_closed" };
export type ConfirmRequest = { invoice_id: string; amount_vnd: number; expected_on: string; evidence: string };

export class ApiError extends Error {}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được máy chủ. Kiểm tra backend rồi thử lại.");
  }
  if (!res.ok) {
    const detail = await res.json().then((j) => (typeof j?.detail === "string" ? j.detail : ""), () => "");
    throw new ApiError(detail || `Máy chủ trả lỗi ${res.status}.`);
  }
  return res.json();
}

type ExtractionContext = { invoice_id: string; remaining_vnd: number; sent_at: string };
export const extractPromises = (message: string, context?: ExtractionContext): Promise<ExtractResponse> =>
  USE_AI02 ? call("POST", "/promises/extract", { message, ...context }) : mock.extract(message);

export type InvoiceDraft = {
  doc_id: string;
  extract_mode: "pdf_text_fastpath" | "vision_fallback";
  ai_mode: ExtractResponse["ai_mode"];
  latency_ms: number;
  status: "needs_review";
  extracted: {
    supplier_name: string | null;
    invoice_no: string | null;
    issued_on: string | null;
    due_on: string | null;
    total_vnd: number | null;
    items: Array<{sku: string | null; description: string | null; quantity: number | null;
      unit_price_vnd: number | null; amount_vnd: number | null}>;
  } | null;
  confidence: number | null;
  warnings: string[];
  error: ExtractResponse["error"];
};

export async function extractInvoice(file: File): Promise<InvoiceDraft> {
  if (file.size > 5 * 1024 * 1024) throw new ApiError("Tệp vượt giới hạn 5 MiB.");
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(API_BASE + "/api/inbound-docs/extract", {
    method: "POST", body: form, cache: "no-store",
  });
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new ApiError(typeof error?.detail === "string" ? error.detail : "Không đọc được hóa đơn.");
  }
  return res.json();
}

export const confirmPromise = (req: ConfirmRequest): Promise<PaymentPromise> =>
  USE_MOCKS ? mock.confirm(req) : call("POST", "/promises/confirm", req);

export const getCashflow = (): Promise<Cashflow> => (USE_MOCKS ? mock.cashflow() : call("GET", "/cashflow"));

export const runScenario = (req: ScenarioRequest): Promise<{ forecast: ForecastPoint[] }> =>
  USE_MOCKS ? mock.scenario(req) : call("POST", "/cashflow/scenarios", req);

export const createPaymentRequest = (req: PaymentRequestCreate): Promise<PaymentRequest> =>
  USE_MOCKS ? mock.createRequest(req) : call("POST", "/payment-requests", req);

export const sendPaymentEvent = (ev: WebhookEvent): Promise<WebhookResult> =>
  USE_MOCKS ? mock.webhook(ev) : call("POST", "/payments/webhook", ev);

/** NOT in FE01: reset endpoint path is a placeholder until Bách ships BE04 reset. */
export const resetDemo = (): Promise<unknown> => (USE_MOCKS ? mock.reset() : call("POST", "/demo/reset"));

/** Remaining receivable of an invoice. */
export const remaining = (inv: Invoice) => inv.total_vnd - inv.received_vnd;
