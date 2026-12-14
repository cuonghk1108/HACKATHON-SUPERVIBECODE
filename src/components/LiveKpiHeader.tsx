"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, PackageCheck, PackageX, Scale, TrendingDown, Wallet } from "lucide-react";
import { remaining, type Cashflow, type ForecastPoint } from "@/lib/api";
import { dm, vnd, vndShort } from "@/lib/format";

type LiveKpiHeaderProps = {
  cf: Cashflow | null;
  loading: boolean;
  whatIfActive: boolean;
  whatIfForecast: ForecastPoint[] | null;
  onSelectStep: (step: number) => void;
};

function lowestPoint(points: ForecastPoint[]): ForecastPoint | null {
  if (!points.length) return null;
  return points.reduce((min, cur) => (cur.balance_vnd < min.balance_vnd ? cur : min), points[0]);
}

export function LiveKpiHeader({
  cf,
  loading,
  whatIfActive,
  whatIfForecast,
  onSelectStep,
}: LiveKpiHeaderProps) {
  const [pulseKey, setPulseKey] = useState(0);
  const prevSig = useRef<string>("");

  useEffect(() => {
    if (!cf) return;
    const stock0 = cf.items?.[0]?.stock ?? -1;
    const rec = cf.invoices.reduce((t, i) => t + remaining(i), 0);
    const sig = `${cf.balance_vnd}|${rec}|${cf.minimum_vnd}|${stock0}|${whatIfActive}`;
    if (prevSig.current && prevSig.current !== sig) {
      setPulseKey((k) => k + 1);
    }
    prevSig.current = sig;
  }, [cf, whatIfActive]);

  if (loading && !cf) {
    return (
      <section aria-label="Đang tải 4 chỉ số KPI sống" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="cfg-card h-[132px] animate-pulse p-4">
            <div className="h-3.5 w-28 rounded bg-[#EAECF0]" />
            <div className="mt-3.5 h-8 w-44 rounded bg-[#EAECF0]" />
            <div className="mt-3.5 h-3 w-full rounded bg-[#F2F4F7]" />
          </div>
        ))}
      </section>
    );
  }

  if (!cf) return null;

  const receivable = cf.invoices.reduce((t, i) => t + remaining(i), 0);
  const payable = cf.payables.filter((p) => p.status === "open").reduce((t, p) => t + p.amount_vnd, 0);
  const nextPayableDue = cf.payables
    .filter((p) => p.status === "open" && p.due_on)
    .sort((a, b) => a.due_on.localeCompare(b.due_on))[0]?.due_on;
  const qrInflow = cf.ledger.filter((l) => l.direction === "in").reduce((t, l) => t + l.amount_vnd, 0);

  const baseLow = lowestPoint(cf.forecast);
  const simLow = whatIfActive && whatIfForecast ? lowestPoint(whatIfForecast) : null;
  const showWhatIf = Boolean(whatIfActive && simLow);
  const activeLow = simLow ?? baseLow;
  const deltaRisk = baseLow && simLow ? simLow.balance_vnd - baseLow.balance_vnd : 0;

  const primaryStock = cf.items?.[0] ?? null;
  const belowRop = primaryStock ? primaryStock.stock <= primaryStock.reorder_point : false;
  const liquidityDanger = (baseLow?.balance_vnd ?? 0) < 0;

  return (
    <section
      key={pulseKey}
      aria-label="Dải 4 KPI sống đồng bộ Backend"
      className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
    >
      {/* KPI 01: Tiền mặt thực tế */}
      <button
        type="button"
        onClick={() => onSelectStep(5)}
        className="cfg-card cfg-card-hover kpi-updated group flex flex-col justify-between p-4 text-left cursor-pointer"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#FFF5F5] text-[#D71920]">
              <Wallet className="h-4 w-4" />
            </span>
            <span
              className={`inline-flex shrink-0 whitespace-nowrap items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                qrInflow > 0
                  ? "bg-[#F0FDF4] text-[#16A34A]"
                  : liquidityDanger
                    ? "bg-[#FFFBEB] text-[#D97706]"
                    : "bg-[#F0FDF4] text-[#16A34A]"
              }`}
            >
              {qrInflow > 0 ? "Đã đối soát QR" : liquidityDanger ? "Cần thu sớm" : "Thanh khoản tốt"}
            </span>
          </div>

          <p className="mt-3 text-[11.5px] font-semibold uppercase tracking-wide text-[#667085]">
            Tiền mặt thực tế
          </p>

          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              title={vnd(cf.balance_vnd)}
              className="tabular-nums text-[23px] font-bold leading-none tracking-tight text-[#101828]"
            >
              {vnd(cf.balance_vnd)}
            </span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 text-[12px]">
          {qrInflow > 0 ? (
            <span className="inline-flex items-center gap-1 font-medium text-[#16A34A]">
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              +{vndShort(qrInflow)} ({cf.ledger.length} GD QR)
            </span>
          ) : (
            <span className="text-[#667085]">Số dư đầu kỳ SQLite</span>
          )}
          <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-[#D71920] opacity-0 transition group-hover:opacity-100">
            Sổ quỹ →
          </span>
        </div>
      </button>

      {/* KPI 02: Phải thu / Phải trả */}
      <button
        type="button"
        onClick={() => onSelectStep(3)}
        className="cfg-card cfg-card-hover kpi-updated group flex flex-col justify-between p-4 text-left cursor-pointer"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#F2F4F7] text-[#344054]">
              <Scale className="h-4 w-4" />
            </span>
            {nextPayableDue && (
              <span className="inline-flex shrink-0 whitespace-nowrap items-center rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
                Hạn trả {dm(nextPayableDue)}
              </span>
            )}
          </div>

          <p className="mt-3 text-[11.5px] font-semibold uppercase tracking-wide text-[#667085]">
            Phải thu / Phải trả
          </p>

          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="tabular-nums text-[23px] font-bold leading-none tracking-tight text-[#101828]">
              {vndShort(receivable)}
            </span>
            <span className="text-[16px] font-normal text-[#98A2B3]">/</span>
            <span className="tabular-nums text-[23px] font-bold leading-none tracking-tight text-[#D71920]">
              {vndShort(payable)}
            </span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 text-[12px]">
          {payable > receivable ? (
            <span className="inline-flex items-center gap-1 font-medium text-[#B45309]">
              <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
              Lệch trả +{vndShort(payable - receivable)}
            </span>
          ) : (
            <span className="font-medium text-[#16A34A]">Thu đủ bù trả</span>
          )}
          <span className="tabular-nums shrink-0 whitespace-nowrap text-[11px] text-[#667085]">
            {cf.invoices.length} thu · {cf.payables.filter((p) => p.status === "open").length} trả
          </span>
        </div>
      </button>

      {/* KPI 03: Đáy dòng tiền 7 ngày */}
      <button
        type="button"
        onClick={() => onSelectStep(4)}
        className={`cfg-card cfg-card-hover kpi-updated group flex flex-col justify-between p-4 text-left cursor-pointer ${
          (activeLow?.balance_vnd ?? 0) < 0 ? "border-[#FECACA] bg-[#FEF2F2]/40 hover:border-[#DC2626]/60" : ""
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                (activeLow?.balance_vnd ?? 0) < 0 ? "bg-[#FEF2F2] text-[#DC2626]" : "bg-[#F0FDF4] text-[#16A34A]"
              }`}
            >
              <TrendingDown className="h-4 w-4" />
            </span>
            <span
              className={`inline-flex shrink-0 whitespace-nowrap items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                showWhatIf || (baseLow?.balance_vnd ?? 0) < 0
                  ? "bg-[#FEF2F2] text-[#DC2626]"
                  : "bg-[#F0FDF4] text-[#16A34A]"
              }`}
            >
              {showWhatIf ? "What-if bật" : (baseLow?.balance_vnd ?? 0) < 0 ? "Thiếu hụt" : "An toàn"}
            </span>
          </div>

          <p className="mt-3 text-[11.5px] font-semibold uppercase tracking-wide text-[#667085]">
            Đáy dòng tiền 7 ngày
          </p>

          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`tabular-nums text-[23px] font-bold leading-none tracking-tight ${
                (activeLow?.balance_vnd ?? 0) < 0 ? "text-[#DC2626]" : "text-[#16A34A]"
              }`}
            >
              {activeLow ? vnd(activeLow.balance_vnd) : "—"}
            </span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-[12px]">
          {showWhatIf && baseLow && simLow ? (
            <span className="tabular-nums font-semibold text-[#DC2626]">
              Cơ sở {vndShort(baseLow.balance_vnd)} · Rủi ro {vndShort(deltaRisk)} ({dm(simLow.date)})
            </span>
          ) : baseLow ? (
            <span className="text-[#667085]">
              Đáy ngày <strong className="text-[#101828]">{dm(baseLow.date)}</strong> · What-if tắt
            </span>
          ) : (
            <span className="text-[#667085]">Chưa có dữ liệu dự báo</span>
          )}
        </div>
      </button>

      {/* KPI 04: Cảnh báo tồn kho */}
      <button
        type="button"
        onClick={() => onSelectStep(2)}
        className={`cfg-card cfg-card-hover kpi-updated group flex flex-col justify-between p-4 text-left cursor-pointer ${
          belowRop ? "border-[#FDE68A] bg-[#FFFBEB]/40 hover:border-[#D97706]/60" : ""
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                belowRop ? "bg-[#FFFBEB] text-[#D97706]" : "bg-[#F0FDF4] text-[#16A34A]"
              }`}
            >
              {belowRop ? <PackageX className="h-4 w-4" /> : <PackageCheck className="h-4 w-4" />}
            </span>
            <span
              className={`inline-flex shrink-0 whitespace-nowrap items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                belowRop ? "bg-[#FEF2F2] text-[#DC2626]" : "bg-[#F0FDF4] text-[#16A34A]"
              }`}
            >
              {belowRop ? "Dưới ROP" : "Đủ an toàn"}
            </span>
          </div>

          <p className="mt-3 text-[11.5px] font-semibold uppercase tracking-wide text-[#667085]">
            Cảnh báo tồn kho
          </p>

          <div className="mt-1.5 flex items-baseline gap-1.5">
            {primaryStock ? (
              <>
                <span className="tabular-nums text-[23px] font-bold leading-none tracking-tight text-[#101828]">
                  {primaryStock.sku}: {primaryStock.stock}
                </span>
                <span className="text-[13px] font-medium text-[#667085]">thùng</span>
              </>
            ) : (
              <span className="text-[17px] font-semibold text-[#667085]">Chưa có dữ liệu kho</span>
            )}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-[12px]">
          {primaryStock ? (
            <span className="tabular-nums text-[#667085]">
              ROP <strong className="text-[#101828]">{primaryStock.reorder_point}</strong> · Đề xuất nhập{" "}
              <strong className={primaryStock.order_qty > 0 ? "text-[#DC2626]" : "text-[#16A34A]"}>
                {primaryStock.order_qty} thùng
              </strong>
            </span>
          ) : (
            <span className="text-[#667085]">Cần kiểm tra bảng products/movements</span>
          )}
        </div>
      </button>
    </section>
  );
}
