"use client";

import { useState } from "react";
import { CheckCircle2, CircleDashed, Loader2, Play, ShieldCheck, XCircle } from "lucide-react";
import { INITIAL_QA_CHECKS, verifyDemoWorkbook, type QaCheckItem, type QaScenarioId } from "@/lib/qa";
import {
  API_BASE,
  approveInboundDoc,
  commitExcelOrder,
  confirmPromise,
  createPaymentRequest,
  extractInvoice,
  extractPromises,
  fulfillByBarcode,
  getCashflow,
  getInvoicePdfUrl,
  getOrders,
  getOperationsReportUrl,
  getSampleExcelUrl,
  getSampleInboundPdfUrl,
  previewExcelOrder,
  remaining,
  resetDemo,
  runScenario,
  savePendingPromise,
  sendPaymentEvent,
  setDemoClock,
} from "@/lib/api";
import { previewPII } from "@/lib/ai01";
import { useToast } from "@/components/ui/ToastProvider";

type QaCertificatePanelProps = {
  checks: QaCheckItem[];
  asOf: string;
  onUpdateCheck: (id: QaScenarioId, status: "pass" | "fail", detail: string) => void;
  onAfterRun?: (asOf: string) => Promise<void>;
};

export function QaCertificatePanel({ onUpdateCheck, onAfterRun }: QaCertificatePanelProps) {
  const { notify } = useToast();
  const [runningProbe, setRunningProbe] = useState(false);
  const [checks, setChecks] = useState(INITIAL_QA_CHECKS);
  const passCount = checks.filter((c) => c.status === "pass").length;
  const failCount = checks.filter((c) => c.status === "fail").length;

  async function runAllLiveChecks() {
    setRunningProbe(true);
    setChecks(INITIAL_QA_CHECKS);
    const day = "2026-12-10";
    let qaDay = day;
    let promiseId = "";
    let passed = 0;

    function requireCheck(condition: unknown, detail: string): asserts condition {
      if (!condition) throw new Error(detail);
    }
    async function getFile(url: string, name: string) {
      const response = await fetch(url, { cache: "no-store" });
      requireCheck(response.ok, "HTTP " + response.status + " khi tải " + name);
      return new File([await response.blob()], name);
    }
    async function run(id: QaScenarioId, step: () => Promise<string>) {
      let status: "pass" | "fail" = "pass";
      let detail: string;
      try {
        detail = await step();
        passed++;
      } catch (error) {
        status = "fail";
        detail = (error as Error).message;
      }
      const verifiedAt = new Date().toLocaleTimeString("vi-VN");
      setChecks((items) => items.map((item) => item.id === id ? { ...item, status, detail, verifiedAt } : item));
      onUpdateCheck(id, status, detail);
    }

    try {
      await resetDemo("s01_start");
      const start = await getCashflow(day);
      requireCheck(start.balance_vnd === 30_000_000 && !start.invoices.length && !start.payables.length &&
        !start.promises.length && !start.pending_promises?.length && !start.payment_requests.length,
      "Dữ liệu khởi đầu phải chỉ có quỹ demo và hàng tồn.");

      await run("S01", async () => {
        const error = await previewExcelOrder(await getFile(getSampleExcelUrl("error"), "orders_sample.xlsx"));
        requireCheck(error.error_count === 1 && error.total_vnd === 45_000_000 && !error.can_commit &&
          error.rows.some((row) => row.row === 5 && row.sku === "SKU_999" && !row.valid), "Lỗi SKU_999 phải nằm ở dòng 5.");
        const valid = await getFile(getSampleExcelUrl("valid"), "orders_sample_corrected.xlsx");
        const imported = await commitExcelOrder(valid);
        const duplicate = await commitExcelOrder(valid);
        const { orders } = await getOrders();
        requireCheck(imported.status === "committed" && imported.total_vnd === 45_000_000 &&
          duplicate.status === "duplicate" && duplicate.http_status === 409 &&
          orders.length === 1 && orders[0].order_id === "ORD-001" &&
          !(await getCashflow(day)).invoices.length, "Đơn, tệp trùng hoặc thời điểm lập hóa đơn chưa khớp.");
        return "Bắt lỗi dòng 5, nhập một đơn ORD-001 trị giá 45 triệu, tải trùng trả 409.";
      });

      await run("S02", async () => {
        const issue = (barcode_or_sku: string, quantity: number) => fulfillByBarcode({
          barcode_or_sku, quantity, order_id: "ORD-001", moved_on: day,
        });
        const coffee = await issue("BC-COF001-893", 15);
        const milk = await issue("MIL001", 25);
        const repeat = await issue("BC-COF001-893", 15);
        const pdf = await getFile(getInvoicePdfUrl("INV-001"), "INV-001.pdf");
        const cf = await getCashflow(day);
        requireCheck(coffee.stock_before === 28 && coffee.stock_after === 13 &&
          milk.stock_before === 40 && milk.stock_after === 15 && milk.invoice_id === "INV-001" &&
          repeat.http_status === 409 && cf.invoices.length === 1 && cf.invoices[0].total_vnd === 45_000_000 &&
          (await pdf.slice(0, 5).text()) === "%PDF-", "Sai số tồn, hóa đơn, mã lặp hoặc định dạng PDF.");
        return "COF001 28 → 13, MIL001 40 → 15, xuất lặp trả 409 và INV-001 tải được.";
      });

      await run("S03", async () => {
        const started = performance.now();
        const draft = await extractInvoice(await getFile(getSampleInboundPdfUrl(), "IN-2026-01.pdf"));
        const ex = draft.extracted;
        requireCheck(ex?.supplier_name && ex.invoice_no === "IN-2026-01" && ex.due_on === "2026-12-12" &&
          ex.total_vnd === 60_000_000 && performance.now() - started < 3000, "Sai số chứng từ, hạn trả, số tiền hoặc quá 3 giây.");
        const payload = { doc_id: draft.doc_id, supplier_name: ex.supplier_name, invoice_no: ex.invoice_no, due_on: ex.due_on, total_vnd: ex.total_vnd };
        const approval = await approveInboundDoc(payload);
        const repeat = await approveInboundDoc(payload);
        const { payables } = await getCashflow(day);
        requireCheck(approval.status === "approved" && repeat.status === "already_approved" && repeat.http_status === 409 &&
          payables.length === 1 && payables[0].amount_vnd === 60_000_000, "Chưa tạo đúng một khoản phải trả.");
        return "Đọc đúng 60 triệu, hạn 12/12 trong dưới 3 giây và chặn duyệt trùng.";
      });

      await run("S04", async () => {
        const message = "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau.";
        const pii = await previewPII(message, API_BASE);
        const result = await extractPromises(message, {
          invoice_id: "INV-001", remaining_vnd: 45_000_000, sent_at: day + "T09:00:00+07:00", auto_save: false,
        });
        const [first, second] = result.promises;
        requireCheck(pii.sanitized_message.includes("[NAME_1] ([PHONE_1])") && result.promises.length === 2 &&
          first?.amount_vnd === 20_000_000 && first.expected_on === "2026-12-11" &&
          second?.amount_vnd === 25_000_000 && second.expected_on === null && second.status === "pending_review",
        "Bản che PII hoặc hai đợt thanh toán chưa đúng.");
        const saved = await confirmPromise({ invoice_id: "INV-001", amount_vnd: first.amount_vnd, expected_on: first.expected_on, evidence: first.evidence });
        const pending = await savePendingPromise("INV-001", second.amount_vnd, second.evidence);
        promiseId = saved.promise_id;
        const state = await getCashflow(day);
        requireCheck(state.promises.length === 1 && state.promises[0].promise_id === promiseId &&
          state.pending_promises?.some((item) => item.promise_id === pending.promise_id && !item.due_date),
        "Khoản chờ và khoản đã duyệt chưa tách đúng trên sổ.");
        return "Che tên và số điện thoại, duyệt 20 triệu, giữ 25 triệu ở danh sách chờ.";
      });

      await run("S05", async () => {
        const baseline = await getCashflow(day);
        const scenario = await runScenario({ promise_id: promiseId, delay_days: 3, as_of: day });
        const item = baseline.items?.find((row) => row.sku === "COF001");
        const split = baseline.decision_advisory?.orders?.find((row) => row.sku === "COF001");
        requireCheck(baseline.forecast.length === 7 && baseline.minimum_on === "2026-12-12" &&
          baseline.minimum_vnd === -10_000_000 && scenario.minimum_on === "2026-12-12" && scenario.minimum_vnd === -30_000_000 &&
          item?.reorder_point === 19 && item.order_qty === 12 && item.stockout_date === "2026-12-13" &&
          split?.first_qty === 6 && baseline.decision_advisory?.after_full_vnd === -24_400_000, "Dự báo hoặc Cảnh báo Kép lệch bảng QA02.");
        return "Khớp hai đáy −10/−30 triệu, hết hàng 13/12, ROP 19 và chia 6 + 6 thùng.";
      });

      await run("S06", async () => {
        qaDay = (await setDemoClock("2026-12-11")).as_of;
        const qr = await createPaymentRequest({ invoice_id: "INV-001", amount_vnd: 20_000_000 });
        const tx = { transaction_id: crypto.randomUUID(), reference: qr.reference, amount_vnd: 20_000_000, recorded_on: "2026-12-11" };
        const results = await Promise.all([1, 2, 3].map(() => sendPaymentEvent(tx)));
        const review = await createPaymentRequest({ invoice_id: "INV-001", amount_vnd: 20_000_000 });
        const mismatch = await sendPaymentEvent({ ...tx, transaction_id: crypto.randomUUID(), reference: review.reference, amount_vnd: 18_000_000 });
        const cf = await getCashflow("2026-12-11");
        const status = cf.promises.find((item) => item.promise_id === promiseId)?.status;
        requireCheck(qr.reference === "DEMO-QR-001" && results.filter((result) => result.result === "recorded").length === 1 &&
          results.filter((result) => result.result === "duplicate").length === 2 && cf.ledger.length === 1 &&
          cf.balance_vnd === 50_000_000 && cf.invoices.reduce((sum, inv) => sum + remaining(inv), 0) === 25_000_000 &&
          status === "received" && cf.minimum_vnd === -10_000_000 && mismatch.result === "amount_mismatch" &&
          cf.payment_requests.some((item) => item.reference === review.reference && item.status === "needs_reconciliation"),
        "Ghi trùng, lệch số dư, lời hẹn hoặc hàng chờ đối soát.");
        return "1 ghi mới, 2 bỏ qua. Tiền 50 triệu, nợ 25 triệu. Khoản 18 triệu vào chờ đối soát.";
      });

      await run("S07", async () => {
        const report = await getFile(getOperationsReportUrl("2026-12-11"), "operations.xlsx");
        await verifyDemoWorkbook(new Uint8Array(await report.arrayBuffer()));
        return "Đọc trực tiếp 3 bảng Excel. Khớp doanh thu, thu tiền, công nợ, quỹ và tồn kho.";
      });

      if (onAfterRun) await onAfterRun(qaDay);
      notify(passed === 7 ? "success" : "warning", "Kiểm thử nghiệp vụ S01–S07", `${passed}/7 kịch bản tự động đạt.`);
    } catch (error) {
      notify("error", "Không thể chạy toàn trình QA", (error as Error).message);
    } finally {
      setRunningProbe(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#D71920]" />
          <h3 className="text-[14px] font-bold text-[#101828]">Chứng chỉ QA Nghiệm thu (S01–S07)</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="tabular-nums rounded-full bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-bold text-[#16A34A]">
            {passCount}/7 PASS
          </span>
          {failCount > 0 && (
            <span className="tabular-nums rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-bold text-[#DC2626]">
              {failCount} FAIL
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F8C9CC] bg-[#FFF5F5]/60 p-3 text-[12px]">
        <span className="text-[#475467]">
          Đặt lại sổ thử nghiệm và kiểm tra tự động S01–S07. Camera, hiển thị PDF và clipboard được kiểm tra khi thao tác trên thiết bị.
        </span>
        <button
          type="button"
          onClick={runAllLiveChecks}
          disabled={runningProbe}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#D71920] px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-[#A90F16] disabled:opacity-50 cursor-pointer"
        >
          {runningProbe ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {runningProbe ? "Đang chạy S01–S07…" : "Chạy toàn bộ S01–S07"}
        </button>
      </div>

      <div className="space-y-2">
        {checks.map((c) => (
          <div
            key={c.id}
            className={`rounded-xl border p-3 transition ${
              c.status === "pass"
                ? "border-[#16A34A]/35 bg-[#F0FDF4]/35"
                : c.status === "fail"
                  ? "border-[#DC2626]/40 bg-[#FEF2F2]/40"
                  : "border-[#EAECF0] bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {c.status === "pass" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                ) : c.status === "fail" ? (
                  <XCircle className="h-4 w-4 shrink-0 text-[#DC2626]" />
                ) : (
                  <CircleDashed className="h-4 w-4 shrink-0 text-[#98A2B3]" />
                )}
                <span className="text-[12px] font-bold text-[#101828]">{c.code}</span>
                <span className="text-[12px] text-[#475467]">· {c.title}</span>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  c.status === "pass"
                    ? "bg-[#16A34A] text-white"
                    : c.status === "fail"
                      ? "bg-[#DC2626] text-white"
                      : "bg-[#F2F4F7] text-[#475467]"
                }`}
              >
                {c.status === "pass" ? "PASS" : c.status === "fail" ? "FAIL" : "CHƯA KIỂM THỬ"}
              </span>
            </div>
            <p className="mt-1 pl-6 text-[11px] text-[#475467]">{c.detail}</p>
            {c.verifiedAt && (
              <p className="mt-0.5 pl-6 text-[10px] text-[#667085]">Xác minh lúc {c.verifiedAt}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
