"use client";

import { useState } from "react";
import { CheckCircle2, CircleDashed, Loader2, Play, ShieldCheck, XCircle } from "lucide-react";
import type { QaCheckItem, QaScenarioId } from "@/lib/qa";
import { API_BASE, extractPromises, getCashflow, runScenario } from "@/lib/api";
import { previewPII } from "@/lib/ai01";
import { useToast } from "@/components/ui/ToastProvider";

type QaCertificatePanelProps = {
  checks: QaCheckItem[];
  asOf: string;
  onUpdateCheck: (id: QaScenarioId, status: "pass" | "fail", detail: string) => void;
};

export function QaCertificatePanel({ checks, asOf, onUpdateCheck }: QaCertificatePanelProps) {
  const { notify } = useToast();
  const [runningProbe, setRunningProbe] = useState(false);

  const passCount = checks.filter((c) => c.status === "pass").length;
  const failCount = checks.filter((c) => c.status === "fail").length;

  /** Run REAL non-mutating live backend verification for S04 & S05 */
  async function runLiveReadChecks() {
    setRunningProbe(true);
    try {
      // S04 Live check: AI01 sanitize + AI02 extract
      const sampleMsg = "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau.";
      const pii = await previewPII(sampleMsg, API_BASE);
      const ext = await extractPromises(sampleMsg, {
        invoice_id: "INV-001",
        remaining_vnd: 45_000_000,
        sent_at: `${asOf}T09:00:00+07:00`,
      });
      const hasMasked = pii.sanitized_message.includes("[NAME_1]") && pii.sanitized_message.includes("[PHONE_1]");
      const hasSplit = ext.promises.length >= 2 && ext.promises[0].amount_vnd === 20_000_000 && ext.promises[1].expected_on === null;
      if (hasMasked && hasSplit) {
        onUpdateCheck(
          "S04",
          "pass",
          `Kiểm chứng API thực tế: Che ${pii.pii_redacted.map((p) => p.token).join(", ")} & tách 2 đợt (20tr 11/12 + 25tr chờ xác nhận).`,
        );
      } else {
        onUpdateCheck("S04", "fail", "Kết quả API AI01/AI02 không khớp kịch bản tách 2 đợt.");
      }

      // S05 Live check: Cashflow + What-if + ROP
      const cf = await getCashflow("2026-12-10");
      const sim = cf.promises.some((p) => p.promise_id === "PROM-001" && p.status === "approved")
        ? await runScenario({ promise_id: "PROM-001", delay_days: 3, as_of: "2026-12-10" })
        : null;
      const item = cf.items?.[0];
      if (item && item.reorder_point === 19 && cf.decision_advisory) {
        const detail = sim
          ? `Đáy cơ sở ${Math.round((cf.minimum_vnd ?? 0) / 1_000_000)}tr · What-if ${Math.round((sim.minimum_vnd ?? 0) / 1_000_000)}tr · ROP ${item.sku}=${item.reorder_point}.`
          : `ROP ${item.sku}=${item.reorder_point} · Đáy quỹ ${Math.round((cf.minimum_vnd ?? 0) / 1_000_000)}tr (PROM-001 đã đối soát).`;
        onUpdateCheck("S05", "pass", detail);
      } else {
        onUpdateCheck("S05", "fail", "Thiếu dữ liệu kho hoặc cảnh báo kép từ /api/cashflow.");
      }

      notify("success", "Đã kiểm chứng trực tiếp S04 & S05 qua FastAPI", "Các mục S01, S02, S03, S06, S07 sẽ tự cập nhật khi bạn thao tác thực tế trên từng bước.");
    } catch (err) {
      notify("error", "Kiểm chứng trực tiếp thất bại", (err as Error).message);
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
            {passCount} PASS
          </span>
          {failCount > 0 && (
            <span className="tabular-nums rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-bold text-[#DC2626]">
              {failCount} FAIL
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FFF5F5] bg-[#F9FAFB] p-3 text-[12px]">
        <span className="text-[#475467]">
          Không tự đánh dấu PASS giả. Trạng thái chỉ chuyển <strong>PASS</strong> sau phản hồi thực tế từ Backend.
        </span>
        <button
          type="button"
          onClick={runLiveReadChecks}
          disabled={runningProbe}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#D71920] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#A90F16] disabled:opacity-50"
        >
          {runningProbe ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          Kiểm thử live S04–S05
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
