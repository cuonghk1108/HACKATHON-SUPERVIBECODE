/**
 * Native Node.js v24/v25 Cashflow Forecast, Ledger, Payment Requests, Webhook,
 * Promises, Inventory & Health API Handlers (100% matching TypeScript contracts in src/lib/api.ts).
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

export function computeCashflowSnapshot(asOf = "2026-12-10", delayedPromiseId?: string | null, delayDays = 0) {
  const db = getDb();
  const acc = (db.prepare("SELECT balance_vnd FROM accounts WHERE id = 1").get() as { balance_vnd: number } | undefined) || {
    balance_vnd: 35_000_000,
  };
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
      customer_id: String(b.counterparty),
      total_vnd: Number(b.amount_vnd),
      received_vnd: receivedByInvoice.get(String(b.bill_id)) || 0,
      due_on: String(b.due_date),
    }));

  const payables = bills
    .filter((b) => b.direction === "payable")
    .map((b) => ({
      payable_id: String(b.bill_id),
      description: String(b.counterparty),
      due_on: String(b.due_date),
      amount_vnd: Number(b.amount_vnd),
      status: (b.status === "paid" ? "paid" : "open") as "open" | "paid",
    }));

  const buildForecast = (delayTargetId: string | null, dDays: number) => {
    const pts: Array<{ date: string; balance_vnd: number }> = [];
    let running = Number(acc.balance_vnd);
    let minVal = running;
    let minOn = asOf;

    for (let i = 0; i < 8; i++) {
      const day = addDays(asOf, i);
      let inflow = 0;
      let outflow = 0;

      for (const p of promises) {
        if (!p.due_date || p.status === "cancelled") continue;
        const matchDelay = delayTargetId && (p.promise_id === delayTargetId || p.bill_id === delayTargetId) && dDays > 0;
        const effDate = matchDelay ? addDays(String(p.due_date), dDays) : String(p.due_date);
        if (effDate === day) inflow += Number(p.amount_vnd);
      }
      for (const pay of payables) {
        if (pay.status !== "paid" && pay.due_on === day) outflow += pay.amount_vnd;
      }

      running = running + inflow - outflow;
      if (running < minVal) {
        minVal = running;
        minOn = day;
      }
      pts.push({ date: day, balance_vnd: running });
    }
    return { forecast: pts, minimum_vnd: minVal, minimum_on: minOn };
  };

  const baselineCalc = buildForecast(null, 0);
  const scenarioCalc = delayedPromiseId && delayDays > 0 ? buildForecast(delayedPromiseId, delayDays) : baselineCalc;
  const firstOpenPromise = promises.find((p) => p.due_date && p.status !== "cancelled");
  const priorityPromiseId = firstOpenPromise ? String(firstOpenPromise.promise_id) : null;

  const items = products.map((p) => {
    const stock = Number(p.stock);
    const safety = Number(p.safety_stock);
    const target = Number(p.target_stock);
    const unitCost = Number(p.unit_cost_vnd);
    const avgDaily = Math.max(1, Math.round(safety / 5));
    const leadDays = 3;
    const reorderPoint = safety;
    const orderQty = stock < safety ? Math.max(0, target - stock) : 0;
    const costVnd = orderQty * unitCost;
    const daysOfSupply = Number((stock / avgDaily).toFixed(1));
    return {
      sku: String(p.sku),
      stock,
      avg_daily: avgDaily,
      lead_days: leadDays,
      reorder_point: reorderPoint,
      order_qty: orderQty,
      unit_cost: unitCost,
      cost_vnd: costVnd,
      days_of_supply: daysOfSupply,
      stockout_date: stock < safety ? addDays(asOf, Math.max(1, Math.floor(daysOfSupply))) : null,
      formula_explain: `Tồn ${stock} vs điểm đặt lại ${reorderPoint} (mục tiêu ${target}) → cần nhập ${orderQty} SP.`,
      lead_history_known: true,
    };
  });

  const restockOrders = items
    .filter((it) => it.order_qty > 0)
    .map((it) => {
      const firstQty = Math.ceil(it.order_qty * 0.5);
      return {
        sku: it.sku,
        first_qty: firstQty,
        later_qty: Math.max(0, it.order_qty - firstQty),
        first_cost_vnd: firstQty * (it.unit_cost || 0),
      };
    });

  const totalRestockCost = items.reduce((s, x) => s + (x.cost_vnd || 0), 0);
  const firstBatchCost = restockOrders.reduce((s, x) => s + x.first_cost_vnd, 0);
  const afterFullVnd = scenarioCalc.minimum_vnd - totalRestockCost;
  const afterFirstVnd = scenarioCalc.minimum_vnd - firstBatchCost;
  const fundingGapVnd = Math.max(0, -afterFullVnd);
  const level: "critical_cash_conflict" | "cash_only" | "watch" | "ok" =
    scenarioCalc.minimum_vnd < 0 && totalRestockCost > 0
      ? "critical_cash_conflict"
      : scenarioCalc.minimum_vnd < 0
        ? "cash_only"
        : afterFullVnd < 0 || scenarioCalc.minimum_vnd < 10_000_000
          ? "watch"
          : "ok";

  const warnings: string[] = [];
  if (scenarioCalc.minimum_vnd < 0) {
    warnings.push(`Dự báo thiếu hụt tiền mặt vào ngày ${scenarioCalc.minimum_on} (${scenarioCalc.minimum_vnd.toLocaleString("vi-VN")} đ).`);
  }
  if (restockOrders.length > 0) {
    warnings.push(`Có ${restockOrders.length} mã hàng dưới tồn kho an toàn (tổng chi phí nhập ${totalRestockCost.toLocaleString("vi-VN")} đ).`);
  }

  return {
    data_mode: env("CASHFLOW_INIT", "demo"),
    inventory_source: "sqlite_products",
    as_of: asOf,
    balance_vnd: Number(acc.balance_vnd),
    minimum_vnd: scenarioCalc.minimum_vnd,
    minimum_on: scenarioCalc.minimum_on,
    priority_promise_id: priorityPromiseId,
    forecast: scenarioCalc.forecast,
    baseline: {
      forecast: baselineCalc.forecast,
      minimum_vnd: baselineCalc.minimum_vnd,
      minimum_on: baselineCalc.minimum_on,
      priority_promise_id: priorityPromiseId,
    },
    invoices,
    payables,
    promises: promises
      .filter((p) => Boolean(p.due_date))
      .map((p) => ({
        promise_id: String(p.promise_id),
        invoice_id: String(p.bill_id),
        amount_vnd: Number(p.amount_vnd),
        expected_on: String(p.due_date),
        evidence: String(p.source_message || ""),
        version: 1,
        status: (p.status === "confirmed" ? "approved" : String(p.status)) as "draft" | "approved" | "superseded" | "completed",
      })),
    pending_promises: promises
      .filter((p) => !p.due_date)
      .map((p) => ({
        promise_id: String(p.promise_id),
        bill_id: String(p.bill_id),
        amount_vnd: Number(p.amount_vnd),
        due_date: null,
        status: String(p.status || "pending_review"),
      })),
    payment_requests: paymentRequests.map((r) => ({
      request_id: String(r.request_id),
      invoice_id: String(r.invoice_id),
      amount_vnd: Number(r.amount_vnd),
      reference: String(r.reference),
      status: String(r.status) as "pending" | "paid" | "needs_review",
    })),
    ledger: paymentEvents
      .filter((e) => e.result === "recorded")
      .map((e) => ({
        source_txn_id: String(e.transaction_id),
        recorded_on: String(e.recorded_on),
        direction: "in" as const,
        amount_vnd: Number(e.amount_vnd),
        invoice_id: e.invoice_id ? String(e.invoice_id) : null,
      })),
    items,
    warnings,
    decision_advisory: {
      level,
      after_full_vnd: afterFullVnd,
      after_first_vnd: afterFirstVnd,
      funding_gap_vnd: fundingGapVnd,
      collect_first: invoices[0]?.invoice_id || null,
      orders: restockOrders,
    },
  };
}

export async function handleCashflowAndOpsRoute(req: Request, segments: string[]): Promise<NextResponse | null> {
  const pathStr = "/" + segments.join("/");
  const method = req.method.toUpperCase();
  const db = getDb();
  const url = new URL(req.url);

  if (method === "GET" && pathStr === "/healthz") {
    return jsonRes({ status: "ok", service: "cashflow-guard-ai", engine: `node-sqlite-${process.version}` });
  }

  if (method === "GET" && pathStr === "/health") {
    const acc = (db.prepare("SELECT balance_vnd FROM accounts WHERE id = 1").get() as { balance_vnd: number } | undefined) || {
      balance_vnd: 0,
    };
    const provider = env("AI_PROVIDER", "gemini");
    return jsonRes({
      status: "ok",
      backend: {
        connected: true,
        service: "cashflow-guard-ai (node:sqlite)",
      },
      database: {
        connected: true,
        engine: `SQLite (Node ${process.version})`,
        mode: env("CASHFLOW_INIT", "demo"),
        balance_vnd: Number(acc.balance_vnd),
      },
      ai: {
        ready: true,
        mode: env("AI02_MODE", "local"),
        provider,
        model: provider === "gemini" ? env("GEMINI_MODEL", "gemini-3.8-flash") : env("OPENAI_MODEL", "gpt-4o-mini"),
      },
      zalo: {
        configured: Boolean(env("ZALO_APP_ID")),
        oa_connected: Boolean(env("ZALO_OA_ACCESS_TOKEN")),
        app_id: env("ZALO_APP_ID") || null,
      },
      server_time: nowUtcIso(),
    });
  }

  if (method === "GET" && pathStr === "/cashflow") {
    return jsonRes(computeCashflowSnapshot(url.searchParams.get("as_of") || "2026-12-10"));
  }

  if (method === "POST" && pathStr === "/cashflow/scenarios") {
    const body = (await req.json().catch(() => ({}))) as { as_of?: string; promise_id?: string; invoice_id?: string; delay_days?: number };
    const snap = computeCashflowSnapshot(
      body.as_of || "2026-12-10",
      body.promise_id || body.invoice_id || null,
      Number(body.delay_days || 0),
    );
    return jsonRes({
      forecast: snap.forecast,
      items: snap.items,
      warnings: snap.warnings,
      decision_advisory: snap.decision_advisory,
      minimum_vnd: snap.minimum_vnd,
      minimum_on: snap.minimum_on,
      priority_promise_id: snap.priority_promise_id,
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
    const body = (await req.json().catch(() => ({}))) as { text?: string; message?: string };
    const raw = String(body.text ?? body.message ?? "");
    const masked = raw.replace(/\b0\d{9}\b/g, "[SĐT_ĐÃ_ẨN]");
    return jsonRes({ sanitized_message: masked, masked_text: masked, pii_redacted: [] });
  }

  if (method === "POST" && pathStr === "/promises/extract") {
    const body = (await req.json().catch(() => ({}))) as { message?: string };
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
      warnings: [],
      sanitized_message: msg.replace(/\b0\d{9}\b/g, "[SĐT_ĐÃ_ẨN]"),
      pii_redacted: [],
      promises: [
        {
          amount_vnd: amount,
          expected_on: "2026-12-12",
          confidence: 0.91,
          evidence: msg.slice(0, 140),
          needs_review: false,
          status: "draft",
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
