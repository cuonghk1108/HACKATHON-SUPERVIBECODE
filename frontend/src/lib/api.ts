/** FastAPI ledger, forecast, auth and QR client. */
import type { PIIPreview } from "./ai01";
import * as mock from "../mocks/db.ts";

/** AI02 can run independently while the ledger is still simulated. */
// Real FastAPI by default; the in-browser mock only when explicitly asked for.
export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "true";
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
export type StockView = {
  items?: Array<{sku:string; stock:number; reorder_point:number; order_qty:number; formula_explain:string}>;
  warnings?: string[];
  decision_advisory?: null | {
    level: "critical_cash_conflict" | "cash_only" | "watch" | "ok";
    after_full_vnd:number; after_first_vnd:number; funding_gap_vnd:number;
    collect_first:string | null;
    orders: Array<{sku:string;first_qty:number;later_qty:number;first_cost_vnd:number}>;
  };
};
export type Cashflow = StockView & {
  data_mode?: string;
  pending_promises?: Array<{promise_id:string;bill_id:string;amount_vnd:number}>;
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

// --- Auth (BE04): bearer token kept in localStorage ---
const TOKEN_KEY = "cfg-auth-token";
export type AuthUser = { id: number; email: string };
export const authToken = () => (typeof localStorage === "undefined" ? null : localStorage.getItem(TOKEN_KEY));

export async function signIn(mode: "login" | "register", email: string, password: string): Promise<AuthUser> {
  const out = await call<{ token: string; user: AuthUser }>("POST", `/auth/${mode}`, { email, password });
  localStorage.setItem(TOKEN_KEY, out.token);
  return out.user;
}
export const currentUser = (): Promise<AuthUser> => call("GET", "/auth/me");
export async function signOut() {
  await call("POST", "/auth/logout").catch(() => undefined); // 204 has no JSON body
  localStorage.removeItem(TOKEN_KEY);
}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(authToken() ? { Authorization: `Bearer ${authToken()}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được máy chủ. Vui lòng thử lại sau ít phút.");
  }
  if (!res.ok) {
    if (res.status === 401) localStorage.removeItem(TOKEN_KEY);
    const detail = await res.json().then((j) => (typeof j?.detail === "string" ? j.detail : ""), () => "");
    throw new ApiError(detail || `Máy chủ trả lỗi ${res.status}.`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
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

export async function confirmPromise(req: ConfirmRequest): Promise<PaymentPromise> {
  if (USE_MOCKS) return mock.confirm(req);
  const saved = await call<{promise_id:string}>("POST", "/bills/" + encodeURIComponent(req.invoice_id) + "/promises", {
    amount_vnd:req.amount_vnd, due_date:req.expected_on, source_message:req.evidence
  });
  return {...req,promise_id:saved.promise_id, version:1, status:"approved"};
}

export const reviewDue = (id:string, due_date:string) =>
  call("PATCH", "/promises/" + encodeURIComponent(id), {due_date});

const day = process.env.NEXT_PUBLIC_AS_OF;
export const getCashflow = (): Promise<Cashflow> => USE_MOCKS ? mock.cashflow() :
  call("GET", "/cashflow" + (day ? "?as_of=" + encodeURIComponent(day) : ""));

export const runScenario = (req: ScenarioRequest & {as_of?:string}): Promise<StockView & {forecast:ForecastPoint[]}> =>
  USE_MOCKS ? mock.scenario(req) : call("POST", "/cashflow/scenarios", req);

export const createPaymentRequest = (req: PaymentRequestCreate): Promise<PaymentRequest> =>
  USE_MOCKS ? mock.createRequest(req) : call("POST", "/payment-requests", req);

export const sendPaymentEvent = (ev: WebhookEvent): Promise<WebhookResult> =>
  USE_MOCKS ? mock.webhook(ev) : call("POST", "/payments/webhook", ev);

export const resetDemo = (): Promise<unknown> => (USE_MOCKS ? mock.reset() : call("POST", "/demo/reset"));

/** Remaining receivable of an invoice. */
export const remaining = (inv: Invoice) => inv.total_vnd - inv.received_vnd;
