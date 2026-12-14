"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, Calendar, Loader2, SlidersHorizontal, TrendingDown } from "lucide-react";
import type { ForecastPoint, PaymentPromise } from "@/lib/api";
import { dm, dmy, vnd, vndShort } from "@/lib/format";

type CashflowChartCardProps = {
  asOf: string;
  actualBalanceVnd: number;
  baseline: ForecastPoint[];
  whatIfForecast: ForecastPoint[] | null;
  whatIfActive: boolean;
  whatIfLoading: boolean;
  whatIfError: string;
  delayDays: number;
  selectedPromiseId: string;
  eligiblePromises: PaymentPromise[];
  onToggleWhatIf: (enabled: boolean) => void;
  onChangeDelay: (days: number) => void;
  onChangePromise: (promiseId: string) => void;
  onLoadDemoScenario?: () => Promise<void>;
};

function addDaysIso(iso: string, days: number): string {
  const dt = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function lowestOf(points: ForecastPoint[]): ForecastPoint | null {
  if (!points.length) return null;
  return points.reduce((m, p) => (p.balance_vnd < m.balance_vnd ? p : m), points[0]);
}

type ChartDatum = {
  isoDate: string;
  label: string;
  actual: number | null;
  baseline: number;
  whatIf: number | null;
};

function CustomTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  const delta = row.whatIf !== null ? row.whatIf - row.baseline : null;

  return (
    <div className="min-w-[220px] rounded-[12px] border border-[#EAECF0] bg-white p-3.5 shadow-[0_10px_24px_-4px_rgba(16,24,40,0.14)]">
      <p className="border-b border-[#F2F4F7] pb-1.5 text-[12.5px] font-bold text-[#101828]">
        Ngày {dmy(row.isoDate)}
      </p>
      <div className="mt-2 space-y-1.5 text-[12px]">
        {row.actual !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[#475467]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#101828]" />
              Tiền thực tế
            </span>
            <strong className="tabular-nums font-bold text-[#101828]">{vnd(row.actual)}</strong>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-[#D71920]" />
            Dự báo cơ sở
          </span>
          <strong className={`tabular-nums font-bold ${row.baseline < 0 ? "text-[#DC2626]" : "text-[#101828]"}`}>
            {vnd(row.baseline)}
          </strong>
        </div>
        {row.whatIf !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[#475467]">
              <span className="h-0.5 w-3 border-t-2 border-dotted border-[#D97706]" />
              What-if trễ hẹn
            </span>
            <strong className={`tabular-nums font-bold ${row.whatIf < 0 ? "text-[#DC2626]" : "text-[#101828]"}`}>
              {vnd(row.whatIf)}
            </strong>
          </div>
        )}
        {delta !== null && delta !== 0 && (
          <div className="mt-1.5 flex items-center justify-between border-t border-[#F2F4F7] pt-1.5 text-[11.5px]">
            <span className="text-[#667085]">Chênh lệch kịch bản</span>
            <strong className="tabular-nums font-bold text-[#DC2626]">{vnd(delta)}</strong>
          </div>
        )}
      </div>
    </div>
  );
}

export function CashflowChartCard({
  asOf,
  actualBalanceVnd,
  baseline,
  whatIfForecast,
  whatIfActive,
  whatIfLoading,
  whatIfError,
  delayDays,
  selectedPromiseId,
  eligiblePromises,
  onToggleWhatIf,
  onChangeDelay,
  onChangePromise,
  onLoadDemoScenario,
}: CashflowChartCardProps) {
  const activePromise = eligiblePromises.find((p) => p.promise_id === selectedPromiseId) ?? eligiblePromises[0] ?? null;
  const shiftedDate = activePromise ? addDaysIso(activePromise.expected_on, delayDays) : null;

  const data: ChartDatum[] = baseline.map((pt, i) => ({
    isoDate: pt.date,
    label: dm(pt.date),
    actual: i === 0 ? actualBalanceVnd : null,
    baseline: pt.balance_vnd,
    whatIf: whatIfActive && whatIfForecast?.[i] ? whatIfForecast[i].balance_vnd : null,
  }));

  const allValues = data.flatMap((d) => [
    d.baseline,
    ...(d.whatIf !== null ? [d.whatIf] : []),
    ...(d.actual !== null ? [d.actual] : []),
    0,
  ]);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const minDomain = rawMin < 0 ? Math.floor((rawMin - 10_000_000) / 10_000_000) * 10_000_000 : -10_000_000;
  const maxDomain = Math.ceil((rawMax + 10_000_000) / 10_000_000) * 10_000_000;

  const baseLow = lowestOf(baseline);
  const simLow = whatIfActive && whatIfForecast ? lowestOf(whatIfForecast) : null;
  const deltaRisk = baseLow && simLow ? simLow.balance_vnd - baseLow.balance_vnd : 0;

  return (
    <div className="cfg-card p-5">
      {/* Header & What-If Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#FFF5F5] text-[#D71920]">
              <TrendingDown className="h-4 w-4" />
            </span>
            <h3 className="text-[16px] font-bold text-[#101828]">Biểu đồ Dòng tiền 7 ngày</h3>
          </div>
          <p className="mt-0.5 text-[12px] text-[#667085]">
            Mốc {dmy(asOf)} · Đơn vị: triệu đồng · Vùng đỏ nhạt cảnh báo số dư âm dưới 0 đ
          </p>
        </div>

        {/* What-If Switch */}
        <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-3 py-1.5 transition hover:border-[#F8C9CC]">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#D71920]" />
          <span className="text-[12px] font-semibold text-[#101828]">Mô phỏng What-if</span>
          <button
            type="button"
            role="switch"
            aria-checked={whatIfActive}
            disabled={!eligiblePromises.length}
            onClick={() => onToggleWhatIf(!whatIfActive)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-40 cursor-pointer ${
              whatIfActive ? "bg-[#D71920]" : "bg-[#D0D5DD]"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                whatIfActive ? "translate-x-4.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </label>
      </div>

      {/* What-If Controls Strip */}
      {eligiblePromises.length > 0 ? (
        <div
          className={`mt-3 rounded-[12px] border p-3 transition ${
            whatIfActive ? "border-[#F8C9CC] bg-[#FFF5F5]/75" : "border-[#EAECF0] bg-[#F9FAFB]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#101828]">Kịch bản trả chậm:</span>
              <select
                value={activePromise?.promise_id || ""}
                onChange={(e) => onChangePromise(e.target.value)}
                disabled={!whatIfActive}
                className="rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 py-1 text-[12px] font-medium text-[#101828] disabled:opacity-60"
              >
                {eligiblePromises.map((p) => (
                  <option key={p.promise_id} value={p.promise_id}>
                    {p.promise_id} ({vndShort(p.amount_vnd)} · hẹn {dm(p.expected_on)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Calendar className="h-3.5 w-3.5 text-[#667085]" />
              <span className="text-[#475467]">Dời thêm:</span>
              <input
                type="range"
                min={1}
                max={6}
                value={delayDays}
                disabled={!whatIfActive}
                onChange={(e) => onChangeDelay(Number(e.target.value))}
                className="h-1.5 w-24 accent-[#D71920] disabled:opacity-50"
              />
              <span className="tabular-nums rounded-md border border-[#D0D5DD] bg-white px-2 py-0.5 font-bold text-[#101828]">
                +{delayDays} ngày
              </span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 5].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      if (!whatIfActive) onToggleWhatIf(true);
                      onChangeDelay(d);
                    }}
                    className={`rounded-md border px-1.5 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                      whatIfActive && delayDays === d
                        ? "border-[#D71920] bg-[#D71920] text-white"
                        : "border-[#EAECF0] bg-white text-[#475467] hover:border-[#F8C9CC] hover:text-[#A90F16]"
                    }`}
                  >
                    +{d}n
                  </button>
                ))}
              </div>
              {shiftedDate && (
                <span className="tabular-nums text-[11.5px] font-semibold text-[#DC2626]">
                  → {dm(shiftedDate)}
                </span>
              )}
              {whatIfLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D71920]" />}
            </div>
          </div>

          {whatIfActive && baseLow && simLow && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#F8C9CC] pt-2 text-[12px]">
              <span className="rounded-[8px] border border-[#EAECF0] bg-white px-2.5 py-1 font-medium text-[#101828]">
                Đúng hẹn: <strong className="tabular-nums text-[#101828]">{vnd(baseLow.balance_vnd)}</strong>
              </span>
              <span className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 font-semibold text-[#DC2626]">
                What-if ({dm(shiftedDate)}): <strong className="tabular-nums">{vnd(simLow.balance_vnd)}</strong>
              </span>
              <span className="tabular-nums text-[11px] font-bold text-[#DC2626]">
                (Rủi ro tăng thêm {vnd(deltaRisk)} · Không sửa sổ gốc)
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] px-3 py-2 text-[12px] text-[#667085]">
          <span>Hiện không còn lời hẹn tương lai đang mở để mô phỏng trả chậm.</span>
          {onLoadDemoScenario && (
            <button
              type="button"
              onClick={() => void onLoadDemoScenario()}
              className="rounded-[8px] border border-[#F8C9CC] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#A90F16] transition hover:bg-[#FFF5F5] cursor-pointer"
            >
              Nạp kịch bản Demo What-if
            </button>
          )}
        </div>
      )}

      {whatIfError && (
        <div
          role="alert"
          className="mt-2.5 flex items-center gap-2 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#991B1B]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#DC2626]" />
          <span>{whatIfError}</span>
        </div>
      )}

      {/* Custom Legend */}
      <div className="mt-3.5 flex flex-wrap items-center gap-4 text-[12px] text-[#475467]">
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-1 w-5 rounded bg-[#101828]" />
          <span className="font-medium text-[#101828]">Tiền thực tế</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-block w-5 border-t-2 border-dashed border-[#D71920]" />
          <span className="font-medium text-[#101828]">Dự báo cơ sở</span>
        </div>
        <div className={`flex items-center gap-1.5 ${whatIfActive ? "opacity-100" : "opacity-45"}`}>
          <span className="inline-block w-5 border-t-2 border-dotted border-[#D97706]" />
          <span className="font-medium text-[#101828]">What-if (Trễ hẹn)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-xs border border-[#FECACA] bg-[#FEF2F2]" />
          <span>Vùng thiếu tiền (&lt; 0 đ)</span>
        </div>
      </div>

      {/* Recharts 3-Line Financial Chart */}
      <div className="mt-3 h-[265px] w-full">
        {data.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] text-[13px] text-[#667085]">
            Chưa có dữ liệu biểu đồ dòng tiền 7 ngày.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 10, right: 16, left: 6, bottom: 4 }}>
              <CartesianGrid stroke="#F2F4F7" strokeDasharray="3 3" vertical={false} />
              <ReferenceArea y1={minDomain} y2={0} fill="#FEF2F2" fillOpacity={0.8} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fill: "#667085" }}
                axisLine={{ stroke: "#EAECF0" }}
                tickLine={false}
              />
              <YAxis
                domain={[minDomain, maxDomain]}
                tick={{ fontSize: 11, fill: "#667085" }}
                axisLine={false}
                tickLine={false}
                width={52}
                tickFormatter={(v: number) => `${Math.round(v / 1_000_000)}tr`}
              />
              <Tooltip content={<CustomTooltip />} />
              <ReferenceLine
                y={0}
                stroke="#DC2626"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                label={{
                  value: "Mốc 0 đ",
                  position: "insideTopRight",
                  fill: "#DC2626",
                  fontSize: 11,
                  fontWeight: 600,
                }}
              />
              {/* Line 2: Baseline Forecast (Brand Red) */}
              <Line
                type="monotone"
                name="Dự báo cơ sở"
                dataKey="baseline"
                stroke="#D71920"
                strokeWidth={2.5}
                strokeDasharray="8 4"
                dot={{ r: 3.5, fill: "#D71920", strokeWidth: 0 }}
                activeDot={{ r: 5.5, fill: "#D71920", stroke: "#FFFFFF", strokeWidth: 2 }}
                isAnimationActive={false}
              />
              {/* Line 3: What-if (Amber Warning Dotted) */}
              {whatIfActive && (
                <Line
                  type="monotone"
                  name="What-if"
                  dataKey="whatIf"
                  stroke="#D97706"
                  strokeWidth={2.5}
                  strokeDasharray="3 3"
                  dot={{ r: 3.5, fill: "#D97706", strokeWidth: 0 }}
                  activeDot={{ r: 5.5, fill: "#D97706", stroke: "#FFFFFF", strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              )}
              {/* Line 1: Actual Cash (Day 0 Deep Neutral Anchor) */}
              <Line
                type="monotone"
                name="Tiền thực tế"
                dataKey="actual"
                stroke="#101828"
                strokeWidth={3.5}
                dot={{ r: 6, fill: "#101828", stroke: "#FFFFFF", strokeWidth: 2 }}
                activeDot={{ r: 7, fill: "#101828", stroke: "#F2F4F7", strokeWidth: 3 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
