"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  HelpCircle,
  MessageSquareShare,
  Package,
  ShieldAlert,
  X,
} from "lucide-react";
import type { DecisionAdvisory, ForecastPoint, PaymentPromise, PendingPromise, StockMetricItem } from "@/lib/api";
import { dm, vnd, vndShort } from "@/lib/format";

type DualAdvisoryCardProps = {
  advisory: DecisionAdvisory | null | undefined;
  items: StockMetricItem[] | undefined;
  warnings: string[] | undefined;
  baselineForecast: ForecastPoint[];
  whatIfActive: boolean;
  whatIfForecast: ForecastPoint[] | null;
  priorityPromise: PaymentPromise | null;
  pendingPromises?: PendingPromise[];
  onOpenZalo: (promise: PaymentPromise) => void;
  onAskPendingDate?: (pending: PendingPromise) => void;
  onGoToStep: (step: 2 | 4 | 5) => void;
  onViewedFormula?: () => void;
};

export function DualAdvisoryCard({
  advisory,
  items,
  warnings,
  baselineForecast,
  whatIfActive,
  whatIfForecast,
  priorityPromise,
  pendingPromises,
  onOpenZalo,
  onAskPendingDate,
  onGoToStep,
  onViewedFormula,
}: DualAdvisoryCardProps) {
  const [formulaOpen, setFormulaOpen] = useState(false);
  const formulaRef = useRef<HTMLDivElement>(null);
  const firstPending = pendingPromises?.[0] ?? null;

  useEffect(() => {
    if (!formulaOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setFormulaOpen(false);
    }
    function onOutside(e: MouseEvent) {
      if (formulaRef.current && !formulaRef.current.contains(e.target as Node)) {
        setFormulaOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [formulaOpen]);

  const primaryItem = items?.[0] ?? null;
  const baseMin = baselineForecast.length
    ? baselineForecast.reduce((m, p) => (p.balance_vnd < m.balance_vnd ? p : m), baselineForecast[0])
    : null;
  const simMin =
    whatIfActive && whatIfForecast?.length
      ? whatIfForecast.reduce((m, p) => (p.balance_vnd < m.balance_vnd ? p : m), whatIfForecast[0])
      : null;

  const isCritical = advisory?.level === "critical_cash_conflict";
  const isCashOnly = advisory?.level === "cash_only";
  const isWatch = advisory?.level === "watch";

  const firstOrder = advisory?.orders?.[0] ?? null;

  function toggleFormula() {
    const next = !formulaOpen;
    setFormulaOpen(next);
    if (next) onViewedFormula?.();
  }

  return (
    <section
      aria-label="Cảnh báo Kép Kho và Tiền - AI Decision Intelligence"
      className={`relative overflow-visible rounded-2xl border-2 p-5 shadow-[0_4px_16px_rgba(32,33,36,0.08)] transition ${
        isCritical
          ? "border-[#DC2626]/60 bg-gradient-to-br from-[#FFFFFF] via-[#FFFFFF] to-[#FEF2F2]/50"
          : isCashOnly
            ? "border-[#DC2626]/45 bg-white"
            : isWatch
              ? "border-[#D97706]/60 bg-gradient-to-br from-[#FFFFFF] to-[#FFFBEB]/45"
              : "border-[#16A34A]/40 bg-white"
      }`}
    >
      {/* Top Header Strip */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              isCritical || isCashOnly
                ? "bg-[#DC2626] text-white"
                : isWatch
                  ? "bg-[#D97706] text-[#101828]"
                  : "bg-[#16A34A] text-white"
            }`}
          >
            {isCritical ? (
              <AlertOctagon className="h-5 w-5" />
            ) : isCashOnly || isWatch ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <CheckCircle2 className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  isCritical
                    ? "bg-[#FEF2F2] text-[#DC2626]"
                    : isCashOnly
                      ? "bg-[#FEF2F2] text-[#DC2626]"
                      : isWatch
                        ? "bg-[#FFFBEB] text-[#B45309]"
                        : "bg-[#F0FDF4] text-[#16A34A]"
                }`}
              >
                {isCritical
                  ? "RỦI RO CAO · XUNG ĐỘT KHO ↔ TIỀN"
                  : isCashOnly
                    ? "CẢNH BÁO THIẾU HỤT TIỀN MẶT"
                    : isWatch
                      ? "CẦN THEO DÕI NHẬP HÀNG"
                      : "AN TOÀN KHO & DÒNG TIỀN"}
              </span>
              <span className="text-[11px] font-semibold text-[#A90F16]">AI Decision Intelligence</span>
            </div>
            <h3 className="mt-1 text-[17px] font-bold leading-snug text-[#101828]">
              Cảnh báo Kép Kho ↔ Tiền
            </h3>
          </div>
        </div>

        {/* Formula Explanation Popover Trigger */}
        <div ref={formulaRef} className="relative">
          <button
            type="button"
            onClick={toggleFormula}
            aria-expanded={formulaOpen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#D71920]/35 bg-[#FFF5F5] px-3 py-1.5 text-[12px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8] cursor-pointer"
          >
            <Calculator className="h-3.5 w-3.5" />
            Giải thích công thức
            <HelpCircle className="h-3.5 w-3.5" />
          </button>

          {formulaOpen && (
            <div
              role="dialog"
              aria-label="Giải thích công thức ROP và đề xuất nhập hàng"
              className="absolute right-0 top-11 z-40 w-[330px] max-w-[calc(100vw-2.5rem)] sm:w-[370px] rounded-2xl border border-[#EAECF0] bg-white p-4 shadow-[0_12px_32px_rgba(32,33,36,0.2)]"
            >
              <div className="flex items-center justify-between border-b border-[#EAECF0] pb-2">
                <div className="flex items-center gap-1.5">
                  <Calculator className="h-4 w-4 text-[#D71920]" />
                  <strong className="text-[13px] text-[#101828]">Cơ sở toán học (AI03 Exact Fractions)</strong>
                </div>
                <button
                  type="button"
                  onClick={() => setFormulaOpen(false)}
                  aria-label="Đóng popover công thức"
                  className="rounded-md p-1 text-[#475467] hover:bg-[#F2F4F7]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 space-y-2.5 text-[12px] text-[#101828]">
                <div className="rounded-xl border border-[#FFF5F5] bg-[#F9FAFB] p-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                    1. Điểm đặt hàng lại (ROP)
                  </p>
                  <p className="mt-1 font-mono text-[13px] font-bold text-[#A90F16]">
                    ROP = {primaryItem?.avg_daily ?? 5} × {primaryItem?.lead_days ?? 3} + 4 ={" "}
                    {primaryItem?.reorder_point ?? 19} thùng
                  </p>
                  <p className="mt-1 text-[11px] text-[#475467]">
                    Tốc độ bán 14 ngày ({primaryItem?.avg_daily ?? 5} thùng/ngày) × trung vị thời gian giao ({primaryItem?.lead_days ?? 3} ngày) + tồn an toàn (4 thùng).
                  </p>
                </div>

                <div className="rounded-xl border border-[#FFF5F5] bg-[#F9FAFB] p-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                    2. Đề xuất nhập hàng gốc &amp; Vốn cần
                  </p>
                  <p className="mt-1 font-mono text-[13px] font-bold text-[#101828]">
                    Đề xuất gốc = 25 − {primaryItem?.stock ?? 13} = {primaryItem?.order_qty ?? 12} thùng
                  </p>
                  <p className="mt-1 text-[11px] text-[#475467]">
                    Chi phí nhập ước tính: {primaryItem?.order_qty ?? 12} × 1.200.000 đ ={" "}
                    <strong className="text-[#101828]">{vnd(primaryItem?.cost_vnd ?? 14_400_000)}</strong>.
                  </p>
                </div>

                {primaryItem?.formula_explain && (
                  <div className="rounded-xl border border-[#EAECF0] bg-white p-2.5 text-[11px] leading-relaxed text-[#475467]">
                    <span className="font-semibold text-[#101828]">Giải trình từ Backend AI03: </span>
                    {primaryItem.formula_explain}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Warnings if data is incomplete */}
      {warnings && warnings.length > 0 && (
        <div className="mt-3 rounded-xl border border-[#D97706]/50 bg-[#FFFBEB] p-3 text-[12px] text-[#78350F]">
          {warnings.map((w) => (
            <p key={w}>• {w}</p>
          ))}
        </div>
      )}

      {/* Main Executive Statement */}
      <div
        className={`mt-3.5 rounded-xl border p-3.5 ${
          isCritical
            ? "border-[#DC2626]/35 bg-[#FEF2F2]/70"
            : isCashOnly
              ? "border-[#DC2626]/30 bg-[#FEF2F2]/50"
              : isWatch
                ? "border-[#D97706]/45 bg-[#FFFBEB]/70"
                : "border-[#16A34A]/30 bg-[#F0FDF4]/60"
        }`}
      >
        <p className={`text-[13px] font-bold leading-relaxed ${isCritical || isCashOnly ? "text-[#991B1B]" : isWatch ? "text-[#78350F]" : "text-[#15803D]"}`}>
          {isCritical
            ? "Tồn kho đang thấp hơn ngưỡng an toàn, nhưng dòng tiền dự kiến không đủ để nhập hàng theo kế hoạch."
            : isCashOnly
              ? "Dòng tiền dự kiến âm vào ngày đáo hạn thanh toán nhà cung cấp. Cần ưu tiên thu công nợ trước hạn."
              : isWatch
                ? "Tồn kho dưới ngưỡng an toàn (ROP). Dòng tiền cơ sở đủ đáp ứng, cần lập kế hoạch đặt hàng sớm."
                : "Tồn kho và dòng tiền 7 ngày đang ở trạng thái an toàn."}
        </p>
        {isCritical && (
          <p className="mt-1 text-[12px] text-[#475467]">
            <strong>Hậu quả nếu không xử lý:</strong> Nếu không nhập sẽ hết COF001 sau ~{primaryItem?.days_of_supply?.toFixed(1) ?? "2.6"} ngày; nhưng nếu nhập đủ {primaryItem?.order_qty ?? 12} thùng ({vndShort(primaryItem?.cost_vnd ?? 14_400_000)}) ngay lập tức, đáy quỹ ngày {dm(baseMin?.date)} sẽ âm sâu xuống{" "}
            <strong className="tabular-nums text-[#DC2626]">{vnd(advisory.after_full_vnd)}</strong>.
          </p>
        )}
      </div>

      {/* Causal Data Grid: Kho <-> Tiền */}
      <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <div className="rounded-xl border border-[#EAECF0] bg-white p-2.5">
          <div className="flex items-center gap-1 text-[11px] font-medium text-[#475467]">
            <Package className="h-3.5 w-3.5 text-[#B45309]" />
            Tồn {primaryItem?.sku ?? "COF001"} / ROP
          </div>
          <p className="tabular-nums mt-1 text-[15px] font-bold text-[#101828]">
            {primaryItem ? `${primaryItem.stock} / ${primaryItem.reorder_point} thùng` : "—"}
          </p>
          <p className="text-[11px] text-[#475467]">
            Đề xuất: <strong className="text-[#101828]">{primaryItem?.order_qty ?? 0} thùng</strong>
          </p>
        </div>

        <div className="rounded-xl border border-[#EAECF0] bg-white p-2.5">
          <p className="text-[11px] font-medium text-[#475467]">Chi phí nhập ước tính</p>
          <p className="tabular-nums mt-1 text-[15px] font-bold text-[#A90F16]">
            {primaryItem ? vndShort(primaryItem.cost_vnd ?? 0) : "—"}
          </p>
          <p className="text-[11px] text-[#475467]">
            {primaryItem ? vnd(primaryItem.cost_vnd ?? 0) : "Không cần nhập"}
          </p>
        </div>

        <div className="col-span-2 rounded-xl border border-[#EAECF0] bg-white p-2.5 sm:col-span-1">
          <p className="text-[11px] font-medium text-[#475467]">
            Dòng tiền {dm(baseMin?.date)} {whatIfActive ? "(What-if)" : "(Cơ sở)"}
          </p>
          <p
            className={`tabular-nums mt-1 text-[15px] font-bold ${
              (simMin?.balance_vnd ?? baseMin?.balance_vnd ?? 0) < 0 ? "text-[#DC2626]" : "text-[#16A34A]"
            }`}
          >
            {simMin ? vndShort(simMin.balance_vnd) : baseMin ? vndShort(baseMin.balance_vnd) : "—"}
          </p>
          <p className="tabular-nums text-[11px] text-[#475467]">
            {whatIfActive && baseMin ? `Cơ sở: ${vndShort(baseMin.balance_vnd)}` : "Bật What-if để mô phỏng trễ hẹn"}
          </p>
        </div>
      </div>

      {/* 2 Actionable Recommendations */}
      {advisory && (isCritical || isCashOnly || isWatch) && (
        <div className="mt-4 space-y-2">
          <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-[#101828]">
            <ShieldAlert className="h-3.5 w-3.5 text-[#D71920]" />
            Khuyến nghị hành động ưu tiên
          </p>

          {/* Action 1: Collect P-01 or Confirm P-02 date if P-01 already paid */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#D71920]/30 bg-[#FFF5F5]/55 p-3">
            <div className="min-w-0 flex-1">
              {priorityPromise ? (
                <>
                  <p className="text-[13px] font-bold text-[#A90F16]">
                    1. Thu gấp khoản {priorityPromise.promise_id} trị giá {vnd(priorityPromise.amount_vnd)}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#475467]">
                    Đôn đốc khách hàng chuyển khoản đúng hạn {dm(priorityPromise.expected_on)} để chặn kịch bản What-if -30 tr.
                  </p>
                </>
              ) : firstPending ? (
                <>
                  <p className="text-[13px] font-bold text-[#A90F16]">
                    1. Chốt ngày thu khoản {firstPending.promise_id} trị giá {vnd(firstPending.amount_vnd)}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#475467]">
                    Khoản P-01 đã đối soát xong. Cần chốt ngày thanh toán cho khoản còn lại để bù đáy quỹ ngày {dm(baseMin?.date)}.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[13px] font-bold text-[#A90F16]">
                    1. Đẩy nhanh thu hồi công nợ còn lại trước hạn {dm(baseMin?.date)}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#475467]">
                    Kiểm tra sổ công nợ và các khoản phải trả sắp đến hạn để cân đối dòng tiền.
                  </p>
                </>
              )}
            </div>
            {priorityPromise ? (
              <button
                type="button"
                onClick={() => onOpenZalo(priorityPromise)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#D71920] px-3 py-1.5 text-[12px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16]"
              >
                <MessageSquareShare className="h-3.5 w-3.5" />
                Nhắc nợ Zalo 1-Click
              </button>
            ) : firstPending && onAskPendingDate ? (
              <button
                type="button"
                onClick={() => onAskPendingDate(firstPending)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#D71920] px-3 py-1.5 text-[12px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16]"
              >
                <MessageSquareShare className="h-3.5 w-3.5" />
                Hỏi ngày qua Zalo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onGoToStep(4)}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#D71920] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#A90F16]"
              >
                Xem lời hẹn <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Action 2: Split PO to 6 cartons first */}
          {firstOrder && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#EAECF0] bg-white p-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-[#101828]">
                  2. Tách đơn nhập hàng {firstOrder.sku}, ưu tiên {firstOrder.first_qty} thùng trước ({vndShort(firstOrder.first_cost_vnd)})
                </p>
                <p className="mt-0.5 text-[12px] text-[#475467]">
                  Giảm áp lực chi tiền ngay {vndShort((primaryItem?.cost_vnd ?? 14_400_000) - firstOrder.first_cost_vnd)}; hoãn{" "}
                  <strong>{firstOrder.later_qty} thùng</strong> còn lại sau khi thu xong P-01.
                  {advisory.funding_gap_vnd > 0 && (
                    <span className="ml-1 font-medium text-[#DC2626]">
                      (Vẫn cần bù quỹ {vndShort(advisory.funding_gap_vnd)})
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleFormula}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#EAECF0] bg-[#F9FAFB] px-3 py-1.5 text-[12px] font-semibold text-[#101828] hover:border-[#D71920] hover:text-[#A90F16]"
              >
                <Calculator className="h-3.5 w-3.5" />
                Xem công thức
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
