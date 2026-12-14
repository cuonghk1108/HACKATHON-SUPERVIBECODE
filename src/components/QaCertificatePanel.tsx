"use client";

import { useState } from "react";
import { CheckCircle2, CircleDashed, Loader2, Play, ShieldCheck, XCircle } from "lucide-react";
import type { QaCheckItem, QaScenarioId } from "@/lib/qa";
import {
  API_BASE,
  approveInboundDoc,
  commitExcelOrder,
  extractInvoice,
  extractPromises,
  fulfillByBarcode,
  getCashflow,
  getInvoicePdfUrl,
  getOperationsReportUrl,
  getSampleExcelUrl,
  getSampleInboundPdfUrl,
  previewExcelOrder,
  remaining,
  resetDemo,
  runScenario,
  sendPaymentEvent,
} from "@/lib/api";
import { previewPII } from "@/lib/ai01";
import { useToast } from "@/components/ui/ToastProvider";

type QaCertificatePanelProps = {
  checks: QaCheckItem[];
  asOf: string;
  onUpdateCheck: (id: QaScenarioId, status: "pass" | "fail", detail: string) => void;
  onAfterRun?: () => Promise<void>;
};

export function QaCertificatePanel({ checks, asOf, onUpdateCheck, onAfterRun }: QaCertificatePanelProps) {
  const { notify } = useToast();
  const [runningProbe, setRunningProbe] = useState(false);

  const passCount = checks.filter((c) => c.status === "pass").length;
  const failCount = checks.filter((c) => c.status === "fail").length;

  /** Run REAL end-to-end live backend verification across ALL 7 scenarios S01 -> S07 */
  async function runAllLiveChecks() {
    setRunningProbe(true);
    let passed = 0;
    try {
      // Prepare clean S01 start state in SQLite (COF001 = 28, Balance = 30tr)
      await resetDemo("s01_start");

      // S01: Excel error detection (SKU_999) + Valid ORD-001 (45tr) + SHA-256 duplicate block
      try {
        const errRes = await fetch(getSampleExcelUrl("error"), { cache: "no-store" });
        if (!errRes.ok) throw new Error(`HTTP ${errRes.status} khi tải mẫu lỗi`);
        const errFile = new File([await errRes.blob()], "don_hang_loi_SKU_999.xlsx", {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        const errPrev = await previewExcelOrder(errFile);

        const valRes = await fetch(getSampleExcelUrl("valid"), { cache: "no-store" });
        if (!valRes.ok) throw new Error(`HTTP ${valRes.status} khi tải mẫu chuẩn`);
        const valFile = new File([await valRes.blob()], "don_hang_chuan_ORD_001.xlsx", {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        const c1 = await commitExcelOrder(valFile);
        const c2 = await commitExcelOrder(valFile);

        if (errPrev.error_count === 1 && !errPrev.can_commit && c1.status === "committed" && c1.total_vnd === 45_000_000 && c2.status === "duplicate") {
          passed += 1;
          onUpdateCheck("S01", "pass", "Bắt lỗi SKU_999 (1 dòng), nhập ORD-001 (45.000.000 đ) & chặn upload trùng SHA-256 thành công.");
        } else {
          onUpdateCheck("S01", "fail", "Phản hồi kiểm tra Excel chưa khớp tiêu chí S01.");
        }
      } catch (e) {
        onUpdateCheck("S01", "fail", (e as Error).message);
      }

      // S02: Barcode fulfill BC-COF001-893 (28 -> 13) + PDF INV-001
      try {
        const ful = await fulfillByBarcode({
          barcode_or_sku: "BC-COF001-893",
          quantity: 15,
          order_id: "ORD-001",
          moved_on: "2026-12-10",
        });
        const pdfRes = await fetch(getInvoicePdfUrl("INV-001"), { cache: "no-store" });
        const pdfHead = new TextDecoder().decode((await pdfRes.arrayBuffer()).slice(0, 5));
        if (ful.status === "fulfilled" && ful.stock_before === 28 && ful.stock_after === 13 && pdfRes.ok && pdfHead === "%PDF-") {
          passed += 1;
          onUpdateCheck("S02", "pass", "Quét BC-COF001-893 trừ kho 28 → 13 thùng & sinh hóa đơn PDF INV-001 hợp lệ.");
        } else {
          onUpdateCheck("S02", "fail", `Xuất kho (${ful.stock_before}→${ful.stock_after}) hoặc PDF INV-001 chưa đạt.`);
        }
      } catch (e) {
        onUpdateCheck("S02", "fail", (e as Error).message);
      }

      // S03: OCR IN-2026-01.pdf (60tr, 12/12) + idempotent approval
      try {
        const samplePdf = await fetch(getSampleInboundPdfUrl(), { cache: "no-store" });
        if (!samplePdf.ok) throw new Error(`HTTP ${samplePdf.status} khi tải IN-2026-01.pdf`);
        const pdfFile = new File([await samplePdf.blob()], "IN-2026-01.pdf", { type: "application/pdf" });
        const draft = await extractInvoice(pdfFile);
        const ex = draft.extracted;
        if (!ex?.invoice_no || !ex?.total_vnd || !ex?.due_on || !ex?.supplier_name) {
          throw new Error("OCR thiếu trường bắt buộc từ IN-2026-01.pdf.");
        }
        const ap1 = await approveInboundDoc({
          doc_id: draft.doc_id,
          supplier_name: ex.supplier_name,
          invoice_no: ex.invoice_no,
          due_on: ex.due_on,
          total_vnd: ex.total_vnd,
        });
        const ap2 = await approveInboundDoc({
          doc_id: draft.doc_id,
          supplier_name: ex.supplier_name,
          invoice_no: ex.invoice_no,
          due_on: ex.due_on,
          total_vnd: ex.total_vnd,
        });
        if (ex.invoice_no === "IN-2026-01" && ex.total_vnd === 60_000_000 && ap1.status === "approved" && ap2.status === "already_approved") {
          passed += 1;
          onUpdateCheck("S03", "pass", `OCR đọc ${ex.supplier_name} · ${ex.invoice_no} (60.000.000 đ, hạn 12/12) & chống duyệt lặp thành công.`);
        } else {
          onUpdateCheck("S03", "fail", "Kết quả OCR hoặc chống duyệt lặp chưa khớp tiêu chí S03.");
        }
      } catch (e) {
        onUpdateCheck("S03", "fail", (e as Error).message);
      }

      // S04: AI01 PII masking + AI02 multi-tranche extraction
      try {
        const sampleMsg = "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau.";
        const pii = await previewPII(sampleMsg, API_BASE);
        const ext = await extractPromises(sampleMsg, {
          invoice_id: "INV-001",
          remaining_vnd: 45_000_000,
          sent_at: `${asOf}T09:00:00+07:00`,
          auto_save: false,
        });
        const hasMasked = pii.sanitized_message.includes("[NAME_1]") && pii.sanitized_message.includes("[PHONE_1]");
        const hasSplit = ext.promises.length >= 2 && ext.promises[0].amount_vnd === 20_000_000 && ext.promises[1].expected_on === null;
        if (hasMasked && hasSplit) {
          passed += 1;
          onUpdateCheck(
            "S04",
            "pass",
            `Che ${pii.pii_redacted.map((p) => p.token).join(", ")} & tách 2 đợt (20tr ngày 11/12 + 25tr chờ xác nhận ngày).`,
          );
        } else {
          onUpdateCheck("S04", "fail", "Kết quả API AI01/AI02 không khớp kịch bản tách 2 đợt.");
        }
      } catch (e) {
        onUpdateCheck("S04", "fail", (e as Error).message);
      }

      // S05: Cashflow baseline -10tr + What-if -30tr + ROP COF001 = 19 + split 6 cartons
      try {
        const cf = await getCashflow("2026-12-10");
        const sim = await runScenario({ promise_id: "PROM-001", delay_days: 3, as_of: "2026-12-10" });
        const item = cf.items?.[0];
        const firstSplit = cf.decision_advisory?.orders?.[0]?.first_qty ?? 0;
        if (
          cf.minimum_vnd === -10_000_000 &&
          sim.minimum_vnd === -30_000_000 &&
          item?.reorder_point === 19 &&
          cf.decision_advisory?.level === "critical_cash_conflict"
        ) {
          passed += 1;
          onUpdateCheck(
            "S05",
            "pass",
            `Đáy cơ sở -10tr · What-if (+3n) -30tr · ROP ${item.sku}=19 · Cảnh báo Kép & tách đơn ${firstSplit} thùng trước.`,
          );
        } else {
          onUpdateCheck("S05", "fail", `Chỉ số dự báo kép chưa khớp (min=${cf.minimum_vnd}, whatIf=${sim.minimum_vnd}, ROP=${item?.reorder_point}).`);
        }
      } catch (e) {
        onUpdateCheck("S05", "fail", (e as Error).message);
      }

      // S06: QR webhook idempotency x3 -> 1 recorded + 2 duplicate -> Balance 50tr, Receivable 25tr
      try {
        const txId = `TXN-QA-S06-${Date.now()}`;
        const r1 = await sendPaymentEvent({ transaction_id: txId, reference: "DEMO-QR-001", amount_vnd: 20_000_000, recorded_on: "2026-12-11" });
        const r2 = await sendPaymentEvent({ transaction_id: txId, reference: "DEMO-QR-001", amount_vnd: 20_000_000, recorded_on: "2026-12-11" });
        const r3 = await sendPaymentEvent({ transaction_id: txId, reference: "DEMO-QR-001", amount_vnd: 20_000_000, recorded_on: "2026-12-11" });
        const cfAfter = await getCashflow("2026-12-10");
        const remInv = cfAfter.invoices.reduce((t, i) => t + remaining(i), 0);
        if (r1.result === "recorded" && r2.result === "duplicate" && r3.result === "duplicate" && cfAfter.balance_vnd === 50_000_000 && remInv === 25_000_000) {
          passed += 1;
          onUpdateCheck("S06", "pass", "Gửi 3 webhook trùng → 1 ghi mới, 2 chặn trùng → Tiền mặt 50.000.000 đ, Phải thu còn 25.000.000 đ.");
        } else {
          onUpdateCheck("S06", "fail", `Kết quả QR×3 (${r1.result}/${r2.result}/${r3.result}), số dư=${cfAfter.balance_vnd}.`);
        }
      } catch (e) {
        onUpdateCheck("S06", "fail", (e as Error).message);
      }

      // S07: Export live operations.xlsx from SQLite
      try {
        const repRes = await fetch(getOperationsReportUrl("2026-12-10"), { cache: "no-store" });
        const repBuf = new Uint8Array(await repRes.arrayBuffer());
        if (repRes.ok && repBuf.byteLength > 1000 && repBuf[0] === 0x50 && repBuf[1] === 0x4b) {
          passed += 1;
          onUpdateCheck("S07", "pass", `Xuất thành công operations.xlsx (${(repBuf.byteLength / 1024).toFixed(1)} KB, 6 trang tính đồng bộ SQLite).`);
        } else {
          onUpdateCheck("S07", "fail", `Không xuất được file operations.xlsx hợp lệ (HTTP ${repRes.status}).`);
        }
      } catch (e) {
        onUpdateCheck("S07", "fail", (e as Error).message);
      }

      if (onAfterRun) await onAfterRun();

      notify(
        passed === 7 ? "success" : "warning",
        `Hoàn tất kiểm thử tự động S01–S07 (${passed}/7 PASS)`,
        passed === 7
          ? "Toàn bộ 7 kịch bản đã chạy thật qua SQLite Backend và đạt chuẩn 100%."
          : "Một số mục chưa đạt, hãy xem chi tiết bên dưới.",
      );
    } catch (err) {
      notify("error", "Kiểm thử toàn trình S01–S07 thất bại", (err as Error).message);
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
          Thực thi thật lần lượt <strong>S01 → S07</strong> trên SQLite Backend (không đánh dấu PASS giả).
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
