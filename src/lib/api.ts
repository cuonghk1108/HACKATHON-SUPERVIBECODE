/** FastAPI ledger, AI, inventory, QR, and operations client. */
import type { PIIPreview } from "./ai01";
import * as mock from "../mocks/db.ts";

/** Always default to live Backend API; only use mocks when NEXT_PUBLIC_USE_MOCKS is explicitly "true". */
export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "true";
export const USE_AI02 = !USE_MOCKS || process.env.NEXT_PUBLIC_USE_AI02 !== "false";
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

// --- Core Ledger & Cashflow shapes ---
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
  status: "draft" | "approved" | "superseded" | "completed" | "received";
};
export type PendingPromise = {
  promise_id: string;
  bill_id: string;
  amount_vnd: number;
  due_date?: string | null;
  status?: string;
};
export type Payable = {
  payable_id: string;
  description: string;
  due_on: string;
  amount_vnd: number;
  status: "open" | "paid";
};
export type LedgerEntry = {
  source_txn_id: string;
  recorded_on: string;
  direction: "in" | "out";
  amount_vnd: number;
  invoice_id: string | null;
};
export type PaymentRequest = {
  request_id: string;
  invoice_id: string;
  amount_vnd: number;
  reference: string;
  status: "pending" | "paid" | "needs_review" | "needs_reconciliation";
};
export type ForecastPoint = { date: string; balance_vnd: number };
export type StockMetricItem = {
  sku: string;
  stock: number;
  avg_daily?: number;
  lead_days?: number;
  reorder_point: number;
  order_qty: number;
  unit_cost?: number;
  cost_vnd?: number;
  days_of_supply?: number;
  stockout_date?: string | null;
  formula_explain: string;
  lead_history_known?: boolean;
};
export type DecisionAdvisory = {
  level: "critical_cash_conflict" | "cash_only" | "watch" | "ok";
  after_full_vnd: number;
  after_first_vnd: number;
  funding_gap_vnd: number;
  collect_first: string | null;
  orders: Array<{ sku: string; first_qty: number; later_qty: number; first_cost_vnd: number }>;
};
export type StockView = {
  items?: StockMetricItem[];
  warnings?: string[];
  decision_advisory?: null | DecisionAdvisory;
  minimum_vnd?: number;
  minimum_on?: string;
  priority_promise_id?: string | null;
};
export type Cashflow = StockView & {
  data_mode?: string;
  inventory_source?: string;
  pending_promises?: PendingPromise[];
  as_of: string;
  balance_vnd: number;
  invoices: Invoice[];
  promises: PaymentPromise[];
  payables: Payable[];
  ledger: LedgerEntry[];
  payment_requests: PaymentRequest[];
  forecast: ForecastPoint[];
  baseline?: {
    forecast: ForecastPoint[];
    minimum_vnd: number;
    minimum_on: string;
    priority_promise_id: string | null;
  };
};

export type ScenarioRequest = { promise_id: string; delay_days: number };
export type PaymentRequestCreate = { invoice_id: string; amount_vnd: number };
export type WebhookEvent = { transaction_id: string; reference: string; amount_vnd: number; recorded_on?: string };
export type WebhookResult = {
  result: "recorded" | "duplicate" | "unknown_reference" | "amount_mismatch" | "request_closed";
  transaction_id?: string;
};
export type ConfirmRequest = { invoice_id: string; amount_vnd: number; expected_on: string; evidence: string };

// --- Workspace Operational Types ---
export type SystemHealth = {
  status: "ok" | "degraded";
  backend: { connected: boolean; service: string };
  database: { connected: boolean; engine: string; mode: string; balance_vnd: number };
  ai: { ready: boolean; mode: string; provider: string; model: string };
  zalo: { configured: boolean; oa_connected?: boolean; app_id?: string | null };
  server_time: string;
};

export type ExcelPreviewRow = {
  sheet: string;
  row: number;
  order_id: string;
  customer_name: string;
  sku: string;
  product_name?: string;
  qty: number | string;
  unit_price_vnd: number | null;
  line_total_vnd: number | null;
  valid: boolean;
  error: string | null;
};

export type ExcelPreviewResponse = {
  sheet: string;
  order_id: string;
  customer_name: string;
  rows: ExcelPreviewRow[];
  valid_count: number;
  error_count: number;
  total_vnd: number;
  can_commit: boolean;
  filename: string;
  file_size: number;
  file_hash: string;
  is_duplicate: boolean;
  duplicate_info: { order_id: string; filename: string; created_at: string; total_vnd: number } | null;
};

export type ExcelCommitResponse = {
  http_status?: number;
  status: "committed" | "duplicate";
  message: string;
  order_id: string;
  customer_name?: string;
  total_vnd: number;
  file_hash: string;
  items?: ExcelPreviewRow[];
};

export type OrderRecord = {
  order_id: string;
  customer_name: string;
  status: string;
  total_vnd: number;
  invoice_id: string | null;
  file_hash: string | null;
  created_at: string;
  items: Array<{
    sku: string;
    product_name: string;
    qty: number;
    unit_price_vnd: number;
    line_total_vnd: number;
  }>;
};

export type InventoryProduct = {
  sku: string;
  barcode: string;
  name: string;
  unit_cost_vnd: number;
  unit_price_vnd: number;
  safety_stock: number;
  target_stock: number;
  stock: number;
  ord001_fulfilled_qty: number;
  order_fulfilled_qty?: number;
  order_qty?: number;
  in_ai03: boolean;
};

export type FulfillResponse = {
  http_status?: number;
  status: "partial" | "fulfilled" | "already_fulfilled";
  sku: string;
  barcode: string;
  product_name: string;
  order_id: string;
  invoice_id: string | null;
  invoice_total_vnd: number;
  quantity: number;
  stock_before: number;
  stock_after: number;
  message: string;
};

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
    items: Array<{
      sku: string | null;
      description: string | null;
      quantity: number | null;
      unit_price_vnd: number | null;
      amount_vnd: number | null;
    }>;
  } | null;
  confidence: number | null;
  warnings: string[];
  error: ExtractResponse["error"];
};

export type ApproveInboundResponse = {
  http_status?: number;
  status: "approved" | "already_approved";
  payable_id: string;
  amount_vnd: number;
  due_on: string;
  message: string;
};

export class ApiError extends Error {}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, handledConflict?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được API của ứng dụng. Kiểm tra máy chủ và thử lại.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok && !(res.status === 409 && handledConflict && data?.status === handledConflict)) {
    throw new ApiError(typeof data?.detail === "string" ? data.detail : `Máy chủ trả lỗi HTTP ${res.status}.`);
  }
  return handledConflict ? { ...data, http_status: res.status } : data;
}

export const getHealth = (): Promise<SystemHealth> => call("GET", "/health");

type ExtractionContext = { invoice_id: string; remaining_vnd: number; sent_at: string; auto_save?: boolean };
export const extractPromises = (message: string, context?: ExtractionContext): Promise<ExtractResponse> =>
  USE_AI02 ? call("POST", "/promises/extract", { message, ...context }) : mock.extract(message);

export async function extractInvoice(file: File): Promise<InvoiceDraft> {
  if (file.size > 5 * 1024 * 1024) throw new ApiError("Tệp vượt giới hạn 5 MiB.");
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/inbound-docs/extract`, {
      method: "POST",
      body: form,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được dịch vụ OCR Backend.");
  }
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new ApiError(typeof error?.detail === "string" ? error.detail : "Không đọc được hóa đơn.");
  }
  return res.json();
}

export const approveInboundDoc = (payload: {
  doc_id: string;
  supplier_name: string;
  invoice_no: string;
  due_on: string;
  total_vnd: number;
}): Promise<ApproveInboundResponse> => call("POST", "/inbound-docs/approve", payload, "already_approved");

export async function previewExcelOrder(file: File): Promise<ExcelPreviewResponse> {
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/orders/import/preview`, {
      method: "POST",
      body: form,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được dịch vụ nhập Excel Backend.");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(typeof err?.detail === "string" ? err.detail : `Lỗi đọc tệp Excel (${res.status}).`);
  }
  return res.json();
}

export async function commitExcelOrder(file: File): Promise<ExcelCommitResponse> {
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/orders/import/commit`, {
      method: "POST",
      body: form,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được dịch vụ lưu đơn hàng Backend.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok && !(res.status === 409 && data?.status === "duplicate")) {
    throw new ApiError(typeof data?.detail === "string" ? data.detail : `Không thể ghi nhận đơn hàng (${res.status}).`);
  }
  return { ...data, http_status: res.status };
}

export const getOrders = (): Promise<{ orders: OrderRecord[]; batches: Array<{ file_hash: string; filename: string; order_id: string; total_vnd: number; created_at: string }> }> =>
  call("GET", "/orders");

export const getInventoryProducts = (asOf?: string, orderId?: string): Promise<{ as_of: string; products: InventoryProduct[] }> => {
  const query = new URLSearchParams();
  if (asOf) query.set("as_of", asOf);
  if (orderId) query.set("order_id", orderId);
  return call("GET", "/inventory/products?" + query);
};

export const fulfillByBarcode = (payload: {
  barcode_or_sku: string;
  quantity: number;
  order_id?: string;
  moved_on?: string;
}): Promise<FulfillResponse> => call("POST", "/inventory/fulfill", payload, "already_fulfilled");

export const savePendingPromise = (invoiceId: string, amount: number, evidence: string) =>
  call<{ promise_id: string }>("POST", "/bills/" + encodeURIComponent(invoiceId) + "/promises", {
    amount_vnd: amount, due_date: null, source_message: evidence,
  });

export async function confirmPromise(req: ConfirmRequest): Promise<PaymentPromise> {
  if (USE_MOCKS) return mock.confirm(req);
  const saved = await call<{ promise_id: string }>("POST", "/bills/" + encodeURIComponent(req.invoice_id) + "/promises", {
    amount_vnd: req.amount_vnd,
    due_date: req.expected_on,
    source_message: req.evidence,
  });
  return { ...req, promise_id: saved.promise_id, version: 1, status: "approved" };
}

export const reviewDue = (id: string, due_date: string) =>
  call("PATCH", "/promises/" + encodeURIComponent(id), { due_date });

const defaultDay = process.env.NEXT_PUBLIC_AS_OF || "2026-12-10";
export const getCashflow = (asOf?: string): Promise<Cashflow> => {
  if (USE_MOCKS) return mock.cashflow();
  const targetDay = asOf || defaultDay;
  return call("GET", "/cashflow" + (targetDay ? "?as_of=" + encodeURIComponent(targetDay) : ""));
};

export const runScenario = (req: ScenarioRequest & { as_of?: string }): Promise<StockView & { forecast: ForecastPoint[] }> =>
  USE_MOCKS ? mock.scenario(req) : call("POST", "/cashflow/scenarios", req);

export const createPaymentRequest = (req: PaymentRequestCreate): Promise<PaymentRequest> =>
  USE_MOCKS ? mock.createRequest(req) : call("POST", "/payment-requests", req);

export const sendPaymentEvent = (ev: WebhookEvent): Promise<WebhookResult> =>
  USE_MOCKS ? mock.webhook(ev) : call("POST", "/payments/webhook", ev);

export type DemoPreset = "demo" | "cash_only" | "watch" | "ok" | "s01_start" | "live_empty";

export const resetDemo = (preset: DemoPreset = "demo"): Promise<{ ok: boolean; preset?: string }> =>
  USE_MOCKS ? (mock.reset() as Promise<{ ok: boolean }>) : call("POST", "/demo/reset", { preset });

export const setDemoClock = (asOf: string): Promise<{ as_of: string }> =>
  USE_MOCKS ? Promise.resolve({ as_of: asOf }) : call("POST", "/demo/clock", { as_of: asOf });

export const getInvoicePdfUrl = (invoiceId: string, download = false) =>
  `${API_BASE}/api/invoices/${encodeURIComponent(invoiceId)}/pdf${download ? "?download=true" : ""}`;

export const getOperationsReportUrl = (asOf: string) =>
  `${API_BASE}/api/reports/operations.xlsx?as_of=${encodeURIComponent(asOf)}`;

export const getSampleExcelUrl = (kind: "valid" | "error") =>
  `${API_BASE}/api/orders/sample-excel/${kind}`;

export const getSampleInboundPdfUrl = () =>
  `${API_BASE}/api/inbound-docs/sample/IN-2026-01.pdf`;

/** Remaining receivable of an invoice. */
export const remaining = (inv: Invoice) => Math.max(0, inv.total_vnd - inv.received_vnd);
