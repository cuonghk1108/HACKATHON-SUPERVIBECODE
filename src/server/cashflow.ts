/**
 * Native Node.js v24/v25 Cashflow Forecast, Ledger, Payment Requests, Webhook,
 * Promises, Inventory & Health API Handlers (100% SQLite-backed, zero Python needed).
 */
import { NextResponse } from "next/server";
import { env, getDb, nowUtcIso, nowVnIso, randomHex, seedDemoLedger } from "./db";

function jsonRes(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function computeCashflowSnapshot(asOf = "2026-12-10", delayedInvoiceId?: string | null, delayDays = 0) {
  const db = getDb();
  const acc = (db.prepare("SELECT balance_vnd FROM accounts WHERE id = 1").get() as { balance_vnd: number } | undefined) || { balance_vnd: 35_000_000 };
  const bills = db.prepare("SELECT * FROM bills ORDER BY due_date ASC").all() as Array<Record<string, unknown>>;
  const promises = db.prepare("SELECT * FROM promises ORDER BY due_date ASC").all() as Array<Record<string, unknown>>;
  const paymentRequests = db.prepare("SELECT * FROM payment_requests ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
  const paymentEvents = db.prepare("SELECT * FROM payment_events ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
  const products = db.prepare("SELECT * FROM products ORDER BY sku ASC").all() as Array<Record<string, unknown>>;

  const receivedByInvoice = new Map<string, number>();
  for (const ev of paymentEvents) {
    if (ev.result === "recorded" && ev.invoice_id) {
      const k = String(ev.invoice_id);
      receivedByInvoice.set(k, (receivedByInvoice.get(k) || 0) + Number(ev.amount_vnd));
    }
  }

  const invoices = bills
    .filter((b) => b.direction === "receivable")
    .map((b) => ({
      invoice_id: String(b.bill_id),
      customer_name: String(b.counterparty),
      total_vnd: Number(b.amount_vnd),
      received_vnd: receivedByInvoice.get(String(b.bill_id)) || 0,
      due_on: String(b.due_date),
    }));

  const payables = bills
    .filter((b) => b.direction === "payable")
    .map((b) => ({
      payable_id: String(b.bill_id),
      supplier_name: String(b.counterparty),
      amount_vnd: Number(b.amount_vnd),
      due_on: String(b.due_date),
      paid: b.status === "paid",
    }));

  const forecast: Array<{
    date: string;
    inflow_vnd: number;
    outflow_vnd: number;
    balance_vnd: number;
    status: "ok" | "risk" | "shortfall";
    items: Array<{ label: string; amount_vnd: number }>;
  }> = [];

  let running = Number(acc.balance_vnd);
  let minimum = running;
  let firstShortfall: string | null = null;
  let peakShortfall = 0;

  for (let i = 0; i < 8; i++) {
    const day = addDays(asOf, i);
    const items: Array<{ label: string; amount_vnd: number }> = [];
    let inflow = 0;
    let outflow = 0;

    for (const p of promises) {
      if (!p.due_date || p.status === "cancelled") continue;
      const effDate = delayedInvoiceId && p.bill_id === delayedInvoiceId && delayDays > 0 ? addDays(String(p.due_date), delayDays) : String(p.due_date);
      if (effDate === day) {
        const amt = Number(p.amount_vnd);
        inflow += amt;
        items.push({ label: `Hẹn thu ${p.bill_id} (${p.promise_id})`, amount_vnd: amt });
      }
    }

    for (const pay of payables) {
      if (!pay.paid && pay.due_on === day) {
        outflow += pay.amount_vnd;
        items.push({ label: `Chi ${pay.supplier_name}`, amount_vnd: -pay.amount_vnd });
      }
    }

    running = running + inflow - outflow;
    if (running < minimum) minimum = running;
    if (running < 0 && !firstShortfall) firstShortfall = day;
    if (running < 0 && Math.abs(running) > peakShortfall) peakShortfall = Math.abs(running);

    const status = running < 0 ? "shortfall" : running < 10_000_000 ? "risk" : "ok";
    forecast.push({ date: day, inflow_vnd: inflow, outflow_vnd: outflow, balance_vnd: running, status, items });
  }

  const lowStock = products
    .filter((p) => Number(p.stock) < Number(p.safety_stock))
    .map((p) => {
      const need = Math.max(0, Number(p.target_stock) - Number(p.stock));
      return {
        sku: String(p.sku),
        name: String(p.name),
        stock: Number(p.stock),
        safety_stock: Number(p.safety_stock),
        target_stock: Number(p.target_stock),
        restock_qty: need,
        restock_cost_vnd: need * Number(p.unit_cost_vnd),
        unit_cost_vnd: Number(p.unit_cost_vnd),
      };
    });
  const totalRestockCost = lowStock.reduce((s, x) => s + x.restock_cost_vnd, 0);

  return {
    as_of: asOf,
    balance_vnd: Number(acc.balance_vnd),
    minimum_vnd: minimum,
    first_shortfall: firstShortfall,
    peak_shortfall_vnd: peakShortfall,
    risk_threshold_vnd: 10_000_000,
    forecast,
    invoices,
    payables,
    promises: promises.map((p) => ({
      promise_id: String(p.promise_id),
      invoice_id: String(p.bill_id),
      amount_vnd: Number(p.amount_vnd),
      expected_on: p.due_date ? String(p.due_date) : null,
      version: 1,
      status: p.status === "confirmed" ? "approved" : String(p.status),
      evidence: String(p.source_message || ""),
    })),
    payment_requests: paymentRequests,
    ledger: paymentEvents.map((e) => ({
      transaction_id: String(e.transaction_id),
      reference: String(e.reference),
      amount_vnd: Number(e.amount_vnd),
      recorded_on: String(e.recorded_on),
      invoice_id: e.invoice_id ? String(e.invoice_id) : "",
      result: String(e.result),
    })),
    low_stock: lowStock,
    total_restock_cost_vnd: totalRestockCost,
    stock_funding_gap_vnd: Math.max(0, totalRestockCost - Math.max(0, minimum)),
    decision_advisory: {
      headline: firstShortfall
        ? `Cảnh báo thiếu hụt tiền mặt vào ngày ${firstShortfall}`
        : "Dòng tiền 7 ngày tới trong ngưỡng an toàn",
      recommended_action: firstShortfall
        ? "Ưu tiên nhắc thu công nợ INV-001 qua VietQR trước kỳ thanh toán NCC."
        : "Tiếp tục theo dõi đối soát VietQR và giữ đệm thanh khoản ≥ 10 triệu đồng.",
      shortfall_vnd: peakShortfall,
      restock_cost_vnd: totalRestockCost,
    },
  };
}

export async function handleCashflowAndOpsRoute(req: Request, segments: string[]): Promise<NextResponse | null> {
  const pathStr = "/" + segments.join("/");
  const method = req.method.toUpperCase();
  const db = getDb();
  const url = new URL(req.url);

  if (method === "GET" && (pathStr === "/healthz" || pathStr === "/health")) {
    return jsonRes({
      status: "ok",
      service: "cashflow-guard-ai",
      engine: `node-sqlite-${process.version}`,
      ai_provider: env("AI_PROVIDER", "gemini"),
      ai_mode: env("AI02_MODE", "local"),
      zalo_configured: Boolean(env("ZALO_APP_ID")),
      server_time: nowUtcIso(),
    });
  }

  if (method === "GET" && pathStr === "/cashflow") {
    return jsonRes(computeCashflowSnapshot(url.searchParams.get("as_of") || "2026-12-10"));
  }

  if (method === "POST" && pathStr === "/cashflow/scenarios") {
    const body = (await req.json().catch(() => ({}))) as { as_of?: string; invoice_id?: string; delay_days?: number };
    const snap = computeCashflowSnapshot(body.as_of || "2026-12-10", body.invoice_id || null, Number(body.delay_days || 0));
    return jsonRes({
      forecast: snap.forecast,
      low_stock: snap.low_stock,
      total_restock_cost_vnd: snap.total_restock_cost_vnd,
      stock_funding_gap_vnd: snap.stock_funding_gap_vnd,
      minimum_vnd: snap.minimum_vnd,
      first_shortfall: snap.first_shortfall,
      peak_shortfall_vnd: snap.peak_shortfall_vnd,
    });
  }

  if (method === "POST" && pathStr === "/payment-requests") {
    const body = (await req.json().catch(() => ({}))) as { invoice_id?: string; amount_vnd?: number };
    const invId = String(body.invoice_id || "INV-001");
    const amt = Math.round(Number(body.amount_vnd || 0));
    if (amt <= 0) return jsonRes({ detail: "Số tiền QR phải lớn hơn 0." }, 422);
    const cnt = (db.prepare("SELECT COUNT(*) AS c FROM payment_requests").get() as { c: number }).c;
    const seq = Number(cnt) + 1;
    const reference = `DEMO-QR-${String(seq).padStart(3, "0")}`;
    const requestId = `PR-${seq}`;
    db.prepare(
      "INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
    ).run(requestId, invId, amt, reference, nowVnIso());
    return jsonRes({ request_id: requestId, invoice_id: invId, amount_vnd: amt, reference, status: "pending" }, 201);
  }

  if (method === "POST" && pathStr === "/payments/webhook") {
    const body = (await req.json().catch(() => ({}))) as {
      transaction_id?: string;
      reference?: string;
      amount_vnd?: number;
      recorded_on?: string;
    };
    const txId = String(body.transaction_id || "").trim();
    const ref = String(body.reference || "").trim();
    const amt = Math.round(Number(body.amount_vnd || 0));
    if (!txId || !ref || amt <= 0) return jsonRes({ detail: "Thiếu thông tin giao dịch." }, 422);

    const seen = db.prepare("SELECT result FROM payment_events WHERE transaction_id = ?").get(txId);
    if (seen) return jsonRes({ result: "duplicate", transaction_id: txId });

    const reqRow = db.prepare("SELECT * FROM payment_requests WHERE reference = ?").get(ref) as Record<string, unknown> | undefined;
    if (!reqRow) return jsonRes({ result: "unknown_reference", transaction_id: txId });

    let result = "recorded";
    if (reqRow.status !== "pending") result = "request_closed";
    else if (amt !== Number(reqRow.amount_vnd)) result = "amount_mismatch";

    const nowIso = nowVnIso();
    db.prepare(
      "INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(txId, ref, amt, result, String(reqRow.invoice_id), body.recorded_on || "2026-12-11", nowIso);

    if (result === "amount_mismatch") {
      db.prepare("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = ?").run(String(reqRow.request_id));
    } else if (result === "recorded") {
      db.prepare("UPDATE payment_requests SET status = 'paid' WHERE request_id = ?").run(String(reqRow.request_id));
      db.prepare("UPDATE accounts SET balance_vnd = balance_vnd + ?, updated_at = ? WHERE id = 1").run(amt, nowIso);
    }
    return jsonRes({ result, transaction_id: txId });
  }

  if (method === "POST" && segments[0] === "bills" && segments[1] && segments[2] === "promises") {
    const body = (await req.json().catch(() => ({}))) as { amount_vnd?: number; due_date?: string | null; source_message?: string };
    const pid = `P-${randomHex(4)}`;
    db.prepare(
      "INSERT INTO promises (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)",
    ).run(pid, segments[1], Math.round(Number(body.amount_vnd || 0)), body.due_date || null, String(body.source_message || ""), nowVnIso());
    return jsonRes({ promise_id: pid }, 201);
  }

  if (method === "PATCH" && segments[0] === "promises" && segments[1]) {
    const body = (await req.json().catch(() => ({}))) as { due_date?: string };
    db.prepare("UPDATE promises SET due_date = ?, status = 'confirmed' WHERE promise_id = ?").run(body.due_date || null, segments[1]);
    return jsonRes({ ok: true, promise_id: segments[1], due_date: body.due_date });
  }

  if (method === "POST" && pathStr === "/promises/sanitize") {
    const body = (await req.json().catch(() => ({}))) as { text?: string };
    const masked = String(body.text || "").replace(/\b0\d{9}\b/g, "[SĐT_ĐÃ_ẨN]");
    return jsonRes({ masked_text: masked, replacements: [] });
  }

  if (method === "POST" && pathStr === "/promises/extract") {
    const body = (await req.json().catch(() => ({}))) as { message?: string; invoice_id?: string };
    const msg = String(body.message || "");
    const amtMatch = msg.match(/(\d+(?:[.,]\d+)?)\s*(triệu|tr|k|nghìn|đ)/i);
    let amount = 20_000_000;
    if (amtMatch) {
      const n = Number(amtMatch[1].replace(",", "."));
      const u = amtMatch[2].toLowerCase();
      amount = u.startsWith("tr") ? Math.round(n * 1_000_000) : u === "k" || u.startsWith("ngh") ? Math.round(n * 1_000) : Math.round(n);
    }
    return jsonRes({
      ai_mode: "local",
      masked_message: msg.replace(/\b0\d{9}\b/g, "[SĐT_ĐÃ_ẨN]"),
      promises: [
        {
          invoice_id: body.invoice_id || "INV-001",
          amount_vnd: amount,
          expected_on: "2026-12-12",
          confidence: 0.91,
          evidence: msg.slice(0, 140),
        },
      ],
      error: null,
    });
  }

  if (method === "GET" && pathStr === "/inventory/products") {
    const rows = db.prepare("SELECT * FROM products ORDER BY sku ASC").all() as Array<Record<string, unknown>>;
    return jsonRes({
      as_of: url.searchParams.get("as_of") || "2026-12-10",
      products: rows.map((p) => ({ ...p, ord001_fulfilled_qty: 0, in_ai03: true })),
    });
  }

  if (method === "POST" && pathStr === "/inventory/fulfill") {
    const body = (await req.json().catch(() => ({}))) as { barcode_or_sku?: string; quantity?: number; order_id?: string };
    const code = String(body.barcode_or_sku || "").trim();
    const qty = Math.max(1, Math.round(Number(body.quantity || 1)));
    const prod = db.prepare("SELECT * FROM products WHERE sku = ? OR barcode = ?").get(code, code) as Record<string, unknown> | undefined;
    if (!prod) return jsonRes({ detail: `Không tìm thấy sản phẩm mã ${code}.` }, 404);
    const before = Number(prod.stock);
    if (before < qty) return jsonRes({ detail: `Tồn kho không đủ (còn ${before}).` }, 422);
    const after = before - qty;
    db.prepare("UPDATE products SET stock = ? WHERE sku = ?").run(after, String(prod.sku));
    return jsonRes({
      status: "fulfilled",
      sku: String(prod.sku),
      barcode: String(prod.barcode),
      product_name: String(prod.name),
      order_id: body.order_id || "ORD-001",
      invoice_id: "INV-001",
      invoice_total_vnd: qty * Number(prod.unit_price_vnd),
      quantity: qty,
      stock_before: before,
      stock_after: after,
      message: `Đã xuất ${qty} ${prod.name} (tồn kho ${before} → ${after}).`,
    });
  }

  if (method === "GET" && pathStr === "/orders") {
    return jsonRes({ orders: [], batches: [] });
  }

  if (method === "POST" && pathStr === "/demo/reset") {
    seedDemoLedger(db);
    return jsonRes({ ok: true, preset: "demo" });
  }

  return null;
}
