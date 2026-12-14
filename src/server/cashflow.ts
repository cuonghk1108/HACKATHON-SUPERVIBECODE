/**
 * Native Node.js v24/v25 Cashflow Forecast, Ledger, Payment Requests, Webhook,
 * Promises, Inventory & Health API Handlers (100% matching TypeScript contracts in src/lib/api.ts).
 */
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { env, getDb, nowUtcIso, nowVnIso, randomHex, seedDemoLedger, type DemoPreset } from "./db";
import {
  buildInvoicePdfBuffer,
  buildSampleInboundPdfBuffer,
  buildXlsxBuffer,
  extractTextFromPdfBuffer,
  parseXlsxBuffer,
} from "./xlsx-pdf";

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
    const sku = String(p.sku);
    const stock = Number(p.stock);
    const reorderPoint = Number(p.safety_stock);
    const target = Number(p.target_stock);
    const unitCost = Number(p.unit_cost_vnd);
    const avgDaily = sku === "COF001" ? 5 : Math.max(1, Math.round(reorderPoint / 4));
    const leadDays = 3;
    const orderQty = stock <= reorderPoint ? Math.max(0, target - stock) : 0;
    const costVnd = orderQty * unitCost;
    const daysOfSupply = Number((stock / avgDaily).toFixed(1));
    return {
      sku,
      stock,
      avg_daily: avgDaily,
      lead_days: leadDays,
      reorder_point: reorderPoint,
      order_qty: orderQty,
      unit_cost: unitCost,
      cost_vnd: costVnd,
      days_of_supply: daysOfSupply,
      stockout_date: stock <= reorderPoint ? addDays(asOf, Math.max(1, Math.floor(daysOfSupply))) : null,
      formula_explain: `Tồn ${stock} thùng vs điểm đặt lại ROP ${reorderPoint} (tốc độ ${avgDaily} thùng/ngày × ${leadDays} ngày giao + đệm an toàn, mục tiêu ${target}) → cần nhập ${orderQty} thùng.`,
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
        : totalRestockCost > 0 || afterFullVnd < 0
          ? "watch"
          : "ok";

  const warnings: string[] = [];
  if (scenarioCalc.minimum_vnd < 0) {
    warnings.push(`Dự báo thiếu hụt tiền mặt vào ngày ${scenarioCalc.minimum_on} (${scenarioCalc.minimum_vnd.toLocaleString("vi-VN")} đ).`);
  }
  if (restockOrders.length > 0) {
    warnings.push(`Có ${restockOrders.length} mã hàng dưới tồn kho an toàn (tổng chi phí nhập ${totalRestockCost.toLocaleString("vi-VN")} đ).`);
  }

  const modeRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'data_mode'").get() as
    | { value_json?: string }
    | undefined;
  let dataMode = env("CASHFLOW_INIT", "demo");
  if (modeRow?.value_json) {
    try {
      const parsed = JSON.parse(modeRow.value_json);
      if (typeof parsed === "string" && parsed) dataMode = parsed;
    } catch {
      // ignore
    }
  }

  return {
    data_mode: dataMode,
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
    const modeRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'data_mode'").get() as
      | { value_json?: string }
      | undefined;
    let dbMode = env("CASHFLOW_INIT", "demo");
    if (modeRow?.value_json) {
      try {
        const parsed = JSON.parse(modeRow.value_json);
        if (typeof parsed === "string" && parsed) dbMode = parsed;
      } catch {
        // ignore
      }
    }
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
        mode: dbMode,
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
    const fulfilledMap = new Map<string, number>();
    const movs = db
      .prepare("SELECT sku, quantity FROM stock_movements WHERE source_type = 'ORDER_FULFILL' AND source_id = 'ORD-001'")
      .all() as Array<{ sku: string; quantity: number }>;
    for (const m of movs) fulfilledMap.set(String(m.sku), Number(m.quantity));
    return jsonRes({
      as_of: url.searchParams.get("as_of") || "2026-12-10",
      products: rows.map((p) => ({
        ...p,
        ord001_fulfilled_qty: fulfilledMap.get(String(p.sku)) || 0,
        in_ai03: true,
      })),
    });
  }

  if (method === "POST" && pathStr === "/inventory/fulfill") {
    const body = (await req.json().catch(() => ({}))) as {
      barcode_or_sku?: string;
      quantity?: number;
      order_id?: string;
      moved_on?: string;
    };
    const code = String(body.barcode_or_sku || "").trim().toUpperCase();
    const qty = Math.max(1, Math.round(Number(body.quantity || 1)));
    const orderId = String(body.order_id || "ORD-001").trim() || "ORD-001";
    const movedOn = String(body.moved_on || "2026-12-10").slice(0, 10);

    const prod = db
      .prepare("SELECT * FROM products WHERE UPPER(sku) = ? OR UPPER(barcode) = ?")
      .get(code, code) as Record<string, unknown> | undefined;
    if (!prod) return jsonRes({ detail: `Không tìm thấy sản phẩm khớp mã '${body.barcode_or_sku}'.` }, 404);

    const sku = String(prod.sku);
    const before = Number(prod.stock);

    const already = db
      .prepare("SELECT quantity FROM stock_movements WHERE sku = ? AND source_type = 'ORDER_FULFILL' AND source_id = ?")
      .get(sku, orderId) as { quantity: number } | undefined;
    if (already) {
      return jsonRes({
        status: "already_fulfilled",
        sku,
        barcode: String(prod.barcode),
        product_name: String(prod.name),
        order_id: orderId,
        invoice_id: "INV-001",
        invoice_total_vnd: 45_000_000,
        quantity: Number(already.quantity),
        stock_before: before + Number(already.quantity),
        stock_after: before,
        message: `Đơn ${orderId} (${sku}) đã được xuất kho trước đó (${already.quantity} thùng). Không trừ kho lặp.`,
      });
    }

    if (before < qty) {
      return jsonRes({ detail: `Tồn kho ${sku} hiện còn ${before} thùng, không đủ để xuất ${qty} thùng.` }, 409);
    }

    const after = before - qty;
    db.prepare("UPDATE products SET stock = ? WHERE sku = ?").run(after, sku);
    db.prepare(
      "INSERT INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on) VALUES (?, 'OUT', ?, 'ORDER_FULFILL', ?, ?)",
    ).run(sku, qty, orderId, movedOn);
    db.prepare("UPDATE orders SET status = 'fulfilled', invoice_id = 'INV-001' WHERE order_id = ?").run(orderId);
    const inv = db.prepare("SELECT bill_id FROM bills WHERE bill_id = 'INV-001'").get();
    if (!inv) {
      db.prepare(
        "INSERT INTO bills (bill_id, direction, counterparty, amount_vnd, due_date, status, created_at) VALUES ('INV-001', 'receivable', 'Quán Cà Phê Mộc (Chị Lan)', 45000000, '2026-12-15', 'open', ?)",
      ).run(nowVnIso());
    }

    return jsonRes({
      status: "fulfilled",
      sku,
      barcode: String(prod.barcode),
      product_name: String(prod.name),
      order_id: orderId,
      invoice_id: "INV-001",
      invoice_total_vnd: 45_000_000,
      quantity: qty,
      stock_before: before,
      stock_after: after,
      message: `Đã xuất ${qty} thùng ${sku} (tồn ${before} → ${after}) và đồng bộ hóa đơn INV-001.`,
    });
  }

  // --- Step 1: Sample Excel Downloads ---
  if (method === "GET" && segments[0] === "orders" && segments[1] === "sample-excel" && segments[2]) {
    const kind = segments[2];
    let rows: Array<Array<string | number>>;
    let filename: string;
    if (kind === "error") {
      rows = [
        ["OrderID", "Customer", "SKU", "Qty", "UnitPrice"],
        ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "COF001", 15, 1_200_000],
        ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "SKU_999", 25, 1_080_000],
      ];
      filename = "don_hang_loi_SKU_999.xlsx";
    } else if (kind === "valid") {
      rows = [
        ["OrderID", "Customer", "SKU", "Qty", "UnitPrice"],
        ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "COF001", 15, 1_200_000],
        ["ORD-001", "Quán Cà Phê Mộc (Chị Lan)", "MIL001", 25, 1_080_000],
      ];
      filename = "don_hang_chuan_ORD_001.xlsx";
    } else {
      return jsonRes({ detail: "Chỉ hỗ trợ mẫu 'valid' hoặc 'error'." }, 404);
    }

    const buf = buildXlsxBuffer([{ name: "DonHang", rows }]);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // --- Step 1: Excel Import Preview & Commit ---
  if (method === "POST" && (pathStr === "/orders/import/preview" || pathStr === "/orders/import/commit")) {
    const isCommit = pathStr === "/orders/import/commit";
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") {
      return jsonRes({ detail: "Vui lòng chọn tệp Excel (.xlsx) hợp lệ." }, 422);
    }
    const arrayBuf = await file.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0) return jsonRes({ detail: "Tệp Excel trống." }, 422);
    if (buf.length > 5 * 1024 * 1024) return jsonRes({ detail: "Tệp vượt giới hạn 5 MiB." }, 413);

    const fileHash = crypto.createHash("sha256").update(buf).digest("hex");
    const filename = (file as File).name || "upload.xlsx";

    const existingBatch = db
      .prepare("SELECT order_id, filename, customer_name, total_vnd, row_count, created_at FROM import_batches WHERE file_hash = ?")
      .get(fileHash) as
      | { order_id: string; filename: string; customer_name: string; total_vnd: number; row_count: number; created_at: string }
      | undefined;

    if (isCommit && existingBatch) {
      return jsonRes({
        status: "duplicate",
        message: `Đã nhận diện tệp trùng (SHA-256 khớp đơn ${existingBatch.order_id}). Không tạo đơn hàng mới.`,
        order_id: existingBatch.order_id,
        file_hash: fileHash,
        total_vnd: Number(existingBatch.total_vnd),
      });
    }

    // Build SKU catalog from SQLite products + SME2 fallback
    const prodRows = db.prepare("SELECT sku, name, unit_price_vnd, unit_cost_vnd FROM products").all() as Array<{
      sku: string;
      name: string;
      unit_price_vnd: number;
      unit_cost_vnd: number;
    }>;
    const catalog = new Map<string, { sku: string; name: string; unit_price_vnd: number }>();
    for (const p of prodRows) {
      catalog.set(String(p.sku).toUpperCase(), {
        sku: String(p.sku).toUpperCase(),
        name: String(p.name),
        unit_price_vnd: Number(p.unit_price_vnd || p.unit_cost_vnd),
      });
    }
    if (!catalog.has("COF001")) {
      catalog.set("COF001", { sku: "COF001", name: "Cà phê Robusta rang mộc (Thùng 10kg)", unit_price_vnd: 1_200_000 });
    }
    if (!catalog.has("MIL001")) {
      catalog.set("MIL001", { sku: "MIL001", name: "Sữa đặc chuyên pha chế (Thùng 48 lon)", unit_price_vnd: 1_080_000 });
    }

    let parsedSheet: { sheetName: string; rows: Array<{ rowNum: number; values: string[] }> };
    try {
      parsedSheet = parseXlsxBuffer(buf);
    } catch (err) {
      return jsonRes({ detail: err instanceof Error ? err.message : "Không đọc được tệp Excel (.xlsx)." }, 422);
    }

    if (parsedSheet.rows.length < 2) {
      return jsonRes({ detail: "File Excel cần có dòng tiêu đề và ít nhất 1 dòng dữ liệu đơn hàng." }, 422);
    }

    const headers = parsedSheet.rows[0].values.map((h) => h.trim().toLowerCase());
    const colOf = (...candidates: string[]) => {
      for (let i = 0; i < headers.length; i++) {
        for (const c of candidates) {
          if (headers[i].includes(c)) return i;
        }
      }
      return -1;
    };

    const idxOrder = colOf("order", "mã đơn", "ma don");
    const idxCust = colOf("customer", "khách", "khach");
    const idxSku = colOf("sku", "mã hàng", "ma hang", "mã sp");
    const idxQty = colOf("qty", "quantity", "số lượng", "so luong");
    const idxPrice = colOf("price", "đơn giá", "don gia");

    if (idxSku < 0 || idxQty < 0) {
      return jsonRes({ detail: "Thiếu cột bắt buộc: SKU và Số lượng (Quantity/Qty)." }, 422);
    }

    const parseIntVal = (s: string): number | null => {
      const cleaned = s.replace(/[^\d-]/g, "");
      if (!cleaned || cleaned === "-") return null;
      const n = Number(cleaned);
      return Number.isSafeInteger(n) ? n : null;
    };

    type ParsedRow = {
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

    const validRows: ParsedRow[] = [];
    const errorRows: ParsedRow[] = [];
    let orderId = "ORD-001";
    let customerName = "Quán Cà Phê Mộc (Chị Lan)";

    for (const r of parsedSheet.rows.slice(1)) {
      const getCol = (idx: number) => (idx >= 0 && idx < r.values.length ? r.values[idx].trim() : "");
      const rowOrder = getCol(idxOrder);
      if (rowOrder) orderId = rowOrder;
      const rowCust = getCol(idxCust);
      if (rowCust) customerName = rowCust;

      const sku = getCol(idxSku).toUpperCase();
      const qtyRaw = getCol(idxQty);
      const qty = parseIntVal(qtyRaw);
      const priceRaw = getCol(idxPrice);
      const priceOverride = priceRaw ? parseIntVal(priceRaw) : null;

      const reasons: string[] = [];
      if (!sku) reasons.push("Thiếu mã SKU.");
      else if (!catalog.has(sku)) reasons.push(`Mã SKU '${sku}' không tồn tại trong danh mục kho.`);
      if (qty === null || qty <= 0) reasons.push(`Số lượng '${qtyRaw}' phải là số nguyên dương.`);

      if (reasons.length > 0) {
        errorRows.push({
          sheet: parsedSheet.sheetName,
          row: r.rowNum,
          order_id: rowOrder || orderId,
          customer_name: rowCust || customerName,
          sku: sku || "—",
          qty: qty ?? qtyRaw,
          unit_price_vnd: priceOverride,
          line_total_vnd: null,
          valid: false,
          error: reasons.join(" "),
        });
      } else {
        const meta = catalog.get(sku)!;
        const unitPrice = priceOverride && priceOverride > 0 ? priceOverride : meta.unit_price_vnd;
        const lineTotal = qty! * unitPrice;
        validRows.push({
          sheet: parsedSheet.sheetName,
          row: r.rowNum,
          order_id: rowOrder || orderId,
          customer_name: rowCust || customerName,
          sku,
          product_name: meta.name,
          qty: qty!,
          unit_price_vnd: unitPrice,
          line_total_vnd: lineTotal,
          valid: true,
          error: null,
        });
      }
    }

    const totalVnd = validRows.reduce((s, r) => s + (r.line_total_vnd || 0), 0);
    const allRows = [...validRows, ...errorRows].sort((a, b) => a.row - b.row);
    const canCommit = errorRows.length === 0 && validRows.length > 0;

    if (!isCommit) {
      return jsonRes({
        sheet: parsedSheet.sheetName,
        order_id: orderId,
        customer_name: customerName,
        rows: allRows,
        valid_count: validRows.length,
        error_count: errorRows.length,
        total_vnd: totalVnd,
        can_commit: canCommit,
        filename,
        file_size: buf.length,
        file_hash: fileHash,
        is_duplicate: Boolean(existingBatch),
        duplicate_info: existingBatch
          ? {
              order_id: existingBatch.order_id,
              filename: existingBatch.filename,
              created_at: existingBatch.created_at,
              total_vnd: Number(existingBatch.total_vnd),
            }
          : null,
      });
    }

    if (!canCommit) {
      return jsonRes(
        { detail: `Tệp còn ${errorRows.length} dòng lỗi (không tự ý sửa dữ liệu). Vui lòng kiểm tra và tải lại tệp đúng.` },
        422,
      );
    }

    const now = nowVnIso();
    const existingOrder = db.prepare("SELECT order_id FROM orders WHERE order_id = ?").get(orderId);
    if (!existingOrder) {
      db.prepare(
        "INSERT INTO orders (order_id, customer_name, status, total_vnd, invoice_id, file_hash, created_at) VALUES (?, ?, 'confirmed', ?, 'INV-001', ?, ?)",
      ).run(orderId, customerName, totalVnd, fileHash, now);
      const insItem = db.prepare(
        "INSERT INTO order_items (order_id, sku, product_name, qty, unit_price_vnd, line_total_vnd) VALUES (?, ?, ?, ?, ?, ?)",
      );
      for (const r of validRows) {
        insItem.run(orderId, r.sku, r.product_name || r.sku, Number(r.qty), Number(r.unit_price_vnd || 0), Number(r.line_total_vnd || 0));
      }
    } else {
      db.prepare("UPDATE orders SET file_hash = ? WHERE order_id = ?").run(fileHash, orderId);
    }

    db.prepare(
      "INSERT INTO import_batches (file_hash, filename, order_id, customer_name, total_vnd, row_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(fileHash, filename, orderId, customerName, totalVnd, validRows.length, now);

    const invExists = db.prepare("SELECT bill_id FROM bills WHERE bill_id = 'INV-001'").get();
    if (!invExists) {
      db.prepare(
        "INSERT INTO bills (bill_id, direction, counterparty, amount_vnd, due_date, status, created_at) VALUES ('INV-001', 'receivable', ?, ?, '2026-12-15', 'open', ?)",
      ).run(customerName, totalVnd, now);
    }

    return jsonRes({
      status: "committed",
      message: `Đã nhập thành công đơn ${orderId} (${validRows.length} dòng hàng, tổng ${totalVnd.toLocaleString("vi-VN")} đ).`,
      order_id: orderId,
      customer_name: customerName,
      total_vnd: totalVnd,
      file_hash: fileHash,
      items: validRows,
    });
  }

  if (method === "GET" && pathStr === "/orders") {
    const orders = db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    const itemsStmt = db.prepare("SELECT sku, product_name, qty, unit_price_vnd, line_total_vnd FROM order_items WHERE order_id = ? ORDER BY id");
    const enriched = orders.map((o) => ({
      ...o,
      items: itemsStmt.all(String(o.order_id)),
    }));
    const batches = db.prepare("SELECT file_hash, filename, order_id, total_vnd, created_at FROM import_batches ORDER BY created_at DESC").all();
    return jsonRes({ orders: enriched, batches });
  }

  // --- Step 2: Real PDF Invoice ---
  if (method === "GET" && segments[0] === "invoices" && segments[1] && segments[2] === "pdf") {
    const invoiceId = segments[1];
    const download = url.searchParams.get("download") === "true";
    const bill = db.prepare("SELECT bill_id, counterparty, amount_vnd, due_date FROM bills WHERE bill_id = ?").get(invoiceId) as
      | { bill_id: string; counterparty: string; amount_vnd: number; due_date: string }
      | undefined;
    const customer = bill?.counterparty || "Quán Cà Phê Mộc (Chị Lan)";
    const totalVnd = bill ? Number(bill.amount_vnd) : 45_000_000;
    const dueOn = bill?.due_date || "2026-12-15";
    const pdfBuf = buildInvoicePdfBuffer(invoiceId, customer, totalVnd, dueOn);
    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${invoiceId}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // --- Step 3: Sample Inbound Invoice PDF ---
  if (method === "GET" && pathStr === "/inbound-docs/sample/IN-2026-01.pdf") {
    const pdfBuf = buildSampleInboundPdfBuffer();
    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="IN-2026-01.pdf"',
        "Cache-Control": "no-store",
      },
    });
  }

  // --- Step 3: Inbound OCR Extraction ---
  if (method === "POST" && pathStr === "/inbound-docs/extract") {
    const started = performance.now();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") {
      return jsonRes({ detail: "Vui lòng chọn tệp hóa đơn PDF hoặc ảnh JPG/PNG." }, 422);
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) return jsonRes({ detail: "Tệp hóa đơn trống." }, 422);
    if (buf.length > 5 * 1024 * 1024) return jsonRes({ detail: "Tệp vượt giới hạn 5 MiB." }, 413);

    const isPdf = buf.subarray(0, 5).toString("ascii") === "%PDF-";
    const text = isPdf ? extractTextFromPdfBuffer(buf) : "";

    const matchField = (labels: string) => {
      const re = new RegExp(`^(?:${labels})[ \\t]*:[ \\t]*(.+)$`, "mi");
      const m = re.exec(text);
      return m ? m[1].trim() : null;
    };
    const parseDate = (v: string | null): string | null => {
      if (!v) return null;
      const dmyMatch = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v);
      if (dmyMatch) {
        return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(2, "0")}`;
      }
      const isoMatch = /(\d{4}-\d{2}-\d{2})/.exec(v);
      return isoMatch ? isoMatch[1] : null;
    };
    const parsePrice = (v: string | null): number | null => {
      if (!v) return null;
      const digits = v.replace(/[^\d]/g, "");
      if (!digits) return null;
      const n = Number(digits);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };

    const supplierName = matchField("Nhà cung cấp|Nha cung cap|NCC|Supplier");
    const invoiceNo = matchField("Số hóa đơn|So hoa don|Số HĐ|Invoice No");
    const issuedOn = parseDate(matchField("Ngày lập|Ngay lap|Ngày hóa đơn|Issued"));
    const dueOn = parseDate(matchField("Hạn thanh toán|Han thanh toan|Hạn trả|Due"));
    const totalVnd = parsePrice(matchField("Tổng cộng|Tong cong|Tổng thanh toán|Tổng tiền|Total"));

    const items: Array<{
      sku: string | null;
      description: string | null;
      quantity: number | null;
      unit_price_vnd: number | null;
      amount_vnd: number | null;
    }> = [];
    for (const line of text.split(/\r?\n/)) {
      const parts = line.split("|").map((s) => s.trim());
      if (parts.length === 4 && /^\d+$/.test(parts[1])) {
        items.push({
          sku: parts[0],
          description: null,
          quantity: Number(parts[1]),
          unit_price_vnd: parsePrice(parts[2]),
          amount_vnd: parsePrice(parts[3]),
        });
      }
    }

    const warnings: string[] = [];
    if (!supplierName) warnings.push("Thiếu nhà cung cấp.");
    if (!invoiceNo) warnings.push("Thiếu số hóa đơn.");
    if (!dueOn) warnings.push("Thiếu hạn thanh toán.");
    if (!totalVnd) warnings.push("Cần nhập tổng tiền dương bằng VND.");

    const docId = `DOC-${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10).toUpperCase()}`;
    const hasParsed = Boolean(supplierName || invoiceNo || totalVnd);
    return jsonRes({
      doc_id: docId,
      extract_mode: isPdf && text.length > 0 ? "pdf_text_fastpath" : "vision_fallback",
      ai_mode: hasParsed ? "local" : "manual",
      latency_ms: Math.max(8, Math.round(performance.now() - started)),
      status: "needs_review",
      extracted: {
        supplier_name: supplierName,
        invoice_no: invoiceNo,
        issued_on: issuedOn,
        due_on: dueOn,
        total_vnd: totalVnd,
        items,
      },
      confidence: hasParsed ? 0.96 : 0.45,
      warnings: hasParsed ? warnings : ["Chưa nhận dạng tự động được văn bản từ ảnh/scan. Vui lòng kiểm tra và điền tay các trường bên phải."],
      error: null,
    });
  }

  // --- Step 3: Idempotent Inbound Invoice Approve ---
  if (method === "POST" && pathStr === "/inbound-docs/approve") {
    const body = (await req.json().catch(() => ({}))) as {
      doc_id?: string;
      supplier_name?: string;
      invoice_no?: string;
      due_on?: string;
      total_vnd?: number;
    };
    const docId = String(body.doc_id || "").trim();
    const supplier = String(body.supplier_name || "").trim();
    const invNo = String(body.invoice_no || "").trim().toUpperCase();
    const dueOn = String(body.due_on || "").trim().slice(0, 10);
    const totalVnd = Math.round(Number(body.total_vnd || 0));
    if (!docId || !supplier || !invNo || !dueOn || totalVnd <= 0) {
      return jsonRes({ detail: "Thiếu thông tin chứng từ bắt buộc để duyệt công nợ." }, 422);
    }

    const docKey = `${docId}::${invNo}`;
    const existing = db
      .prepare("SELECT payable_id, amount_vnd, due_on FROM approved_inbound_docs WHERE doc_key = ? OR invoice_no = ?")
      .get(docKey, invNo) as { payable_id: string; amount_vnd: number; due_on: string } | undefined;
    if (existing) {
      return jsonRes({
        status: "already_approved",
        payable_id: existing.payable_id,
        amount_vnd: Number(existing.amount_vnd),
        due_on: existing.due_on,
        message: `Chứng từ ${invNo} đã được duyệt vào ${existing.payable_id}. Chống ghi trùng công nợ thành công.`,
      });
    }

    const now = nowVnIso();
    const matchingPayable = db
      .prepare("SELECT bill_id FROM bills WHERE direction = 'payable' AND amount_vnd = ? AND due_date = ?")
      .get(totalVnd, dueOn) as { bill_id: string } | undefined;

    if (matchingPayable) {
      const payableId = matchingPayable.bill_id;
      db.prepare("UPDATE bills SET counterparty = ? WHERE bill_id = ?").run(`${supplier} (${invNo})`, payableId);
      db.prepare(
        "INSERT INTO approved_inbound_docs (doc_key, payable_id, invoice_no, supplier_name, amount_vnd, due_on, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(docKey, payableId, invNo, supplier, totalVnd, dueOn, now);
      return jsonRes({
        status: "approved",
        payable_id: payableId,
        amount_vnd: totalVnd,
        due_on: dueOn,
        message: `Đã duyệt chứng từ ${invNo} và đồng bộ vào khoản phải trả ${payableId} (đúng 1 lần, không trùng lặp).`,
      });
    }

    const payableId = `PAYABLE-${invNo}`;
    const billExists = db.prepare("SELECT bill_id FROM bills WHERE bill_id = ?").get(payableId);
    if (!billExists) {
      db.prepare(
        "INSERT INTO bills (bill_id, direction, counterparty, amount_vnd, due_date, status, created_at) VALUES (?, 'payable', ?, ?, ?, 'open', ?)",
      ).run(payableId, `${supplier} (${invNo})`, totalVnd, dueOn, now);
    }
    db.prepare(
      "INSERT OR IGNORE INTO approved_inbound_docs (doc_key, payable_id, invoice_no, supplier_name, amount_vnd, due_on, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(docKey, payableId, invNo, supplier, totalVnd, dueOn, now);

    return jsonRes({
      status: "approved",
      payable_id: payableId,
      amount_vnd: totalVnd,
      due_on: dueOn,
      message: `Đã duyệt chứng từ và tạo khoản phải trả ${payableId} (${totalVnd.toLocaleString("vi-VN")} đ, hạn ${dueOn}).`,
    });
  }

  // --- Operations Report Export (6-sheet operations.xlsx) ---
  if (method === "GET" && pathStr === "/reports/operations.xlsx") {
    const asOf = url.searchParams.get("as_of") || "2026-12-10";
    const cf = computeCashflowSnapshot(asOf);
    const receivable = cf.invoices.reduce((s, i) => s + Math.max(0, i.total_vnd - i.received_vnd), 0);
    const payable = cf.payables.filter((p) => p.status === "open").reduce((s, p) => s + p.amount_vnd, 0);

    const xlsxBuf = buildXlsxBuffer([
      {
        name: "TongQuanKPI",
        rows: [
          ["CashFlow Guard AI - Bao cao Van hanh & Dong tien", "", ""],
          ["Ngay moc du bao", cf.as_of, ""],
          ["Che do du lieu", cf.data_mode, ""],
          ["", "", ""],
          ["Chi so KPI", "Gia tri (VND)", "Ghi chu"],
          ["Tien mat thuc te", cf.balance_vnd, "So du tai khoan hien tai"],
          ["Phai thu con lai", receivable, `${cf.invoices.length} hoa don ban ra`],
          ["Phai tra chua thanh toan", payable, `${cf.payables.length} hoa don dau vao`],
          ["Day dong tien 7 ngay (Co so)", cf.minimum_vnd, `Ngay ${cf.minimum_on}`],
        ],
      },
      {
        name: "DuBao7Ngay",
        rows: [["Ngay", "So du du bao co so (VND)"], ...cf.forecast.map((pt) => [pt.date, pt.balance_vnd])],
      },
      {
        name: "CongNo",
        rows: [
          ["Ma chung tu", "Loai", "Doi tac / Mo ta", "Tong tien (VND)", "Da nhan (VND)", "Han thanh toan", "Trang thai"],
          ...cf.invoices.map((i) => [
            i.invoice_id,
            "Phai thu",
            i.customer_id,
            i.total_vnd,
            i.received_vnd,
            i.due_on,
            i.received_vnd < i.total_vnd ? "Con no" : "Da thu du",
          ]),
          ...cf.payables.map((p) => [
            p.payable_id,
            "Phai tra",
            p.description,
            p.amount_vnd,
            0,
            p.due_on,
            p.status === "open" ? "Chua tra" : "Da tra",
          ]),
        ],
      },
      {
        name: "LoiHenAI",
        rows: [
          ["Ma loi hen", "Hoa don", "So tien (VND)", "Ngay hen", "Trang thai"],
          ...cf.promises.map((pr) => [pr.promise_id, pr.invoice_id, pr.amount_vnd, pr.expected_on, pr.status]),
          ...cf.pending_promises.map((pp) => [pp.promise_id, pp.bill_id, pp.amount_vnd, "Chua xac dinh", "pending_review"]),
        ],
      },
      {
        name: "TonKhoROP",
        rows: [
          ["SKU", "Ton kho", "Diem dat hang (ROP)", "De xuat nhap", "Chi phi uoc tinh (VND)", "Giai thich cong thuc"],
          ...cf.items.map((it) => [it.sku, it.stock, it.reorder_point, it.order_qty, it.cost_vnd, it.formula_explain]),
        ],
      },
      {
        name: "SoQuyQR",
        rows: [
          ["Ngay ghi so", "Ma giao dich", "Hoa don", "Huong", "So tien (VND)"],
          ...cf.ledger.map((l) => [l.recorded_on, l.source_txn_id, l.invoice_id || "", l.direction, l.amount_vnd]),
        ],
      },
    ]);

    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="operations.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  }

  if (method === "POST" && pathStr === "/demo/reset") {
    const body = (await req.json().catch(() => ({}))) as { preset?: string };
    const allowed: DemoPreset[] = ["demo", "cash_only", "watch", "ok", "s01_start", "live_empty"];
    const preset: DemoPreset = allowed.includes(body.preset as DemoPreset) ? (body.preset as DemoPreset) : "demo";
    seedDemoLedger(db, preset);
    const acc = (db.prepare("SELECT balance_vnd FROM accounts WHERE id = 1").get() as { balance_vnd: number } | undefined) || {
      balance_vnd: 0,
    };
    return jsonRes({ ok: true, preset, balance_vnd: Number(acc.balance_vnd) });
  }

  return null;
}
