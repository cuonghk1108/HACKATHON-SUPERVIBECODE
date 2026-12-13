"use client";
import { useEffect, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { runScenario, type ForecastPoint, type StockView, type PaymentPromise } from "@/lib/api";
import { dmy, vnd } from "@/lib/format";

const lowest = (f: ForecastPoint[]) => f.reduce((m, p) => (p.balance_vnd < m.balance_vnd ? p : m), f[0]);

function Shortfall({ label, f }: { label: string; f: ForecastPoint[] }) {
  const low = f.length ? lowest(f) : null;
  if (!low) return null;
  return low.balance_vnd < 0 ? (
    <span className="badge err">{label}: thiếu {vnd(-low.balance_vnd)} ngày {dmy(low.date)}</span>
  ) : (
    <span className="badge ok">{label}: không thiếu tiền</span>
  );
}

/** Baseline forecast vs. one approved promise paid late (what-if). */
export function ForecastChart({forecast, promises, stock}: {forecast:ForecastPoint[]; promises:PaymentPromise[]; stock:StockView}) {
  const anchor = forecast[0]?.date;
  const approved = promises.filter((p) => p.status === "approved" && p.expected_on > anchor);
  const [promiseId, setPromiseId] = useState("");
  const [delay, setDelay] = useState(3);
  const [late, setLate] = useState<ForecastPoint[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const selected = approved.find((p) => p.promise_id === promiseId) ? promiseId : "";

  const [scenario, setScenario] = useState<StockView | null>(null);
  useEffect(() => {
    let active = true;
    setLate(null);
    setScenario(null);
    setError("");
    setLoading(Boolean(selected));
    if (!selected) return;
    runScenario({ promise_id: selected, delay_days: delay, as_of: anchor })
      .then((r) => {
        if (active) { setLate(r.forecast); setScenario(r); }
      })
      .catch((e) => { if (active) setError((e as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selected, delay, forecast, anchor]);

  const view = scenario ?? stock;
  const advice = view.decision_advisory;
  const data = forecast.map((p, i) => ({ date: dmy(p.date).slice(0, 5), baseline: p.balance_vnd, late: late?.[i]?.balance_vnd }));
  // Where zero sits in the baseline's range, so the fill turns red below it.
  const vals = forecast.map((p) => p.balance_vnd);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const zero = hi === lo ? 1 : hi / (hi - lo);

  return (
    <div className="card">
      <h2>Dự báo số dư 7 ngày</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        <label>
          What-if: khách trả chậm
          <select value={selected} onChange={(e) => setPromiseId(e.target.value)} disabled={!approved.length}>
            <option value="">{approved.length ? "Không áp dụng" : "Chưa có lời hẹn đã duyệt"}</option>
            {approved.map((p) => (
              <option key={p.promise_id} value={p.promise_id}>{vnd(p.amount_vnd)} hẹn {dmy(p.expected_on)}</option>
            ))}
          </select>
        </label>
        <label>
          Trễ (ngày)
          <input type="number" min={1} max={30} value={delay} onChange={(e) => setDelay(Math.min(30, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))} style={{ width: 80 }} />
        </label>
        {loading && <span className="muted">Đang tính kịch bản…</span>}
      </div>
      {error && <div className="alert err" role="alert">{error}</div>}
      <div className="chart-key"><span><i />Đúng hẹn</span>{late && <span><i className="late" />Trả chậm {delay} ngày</span>}</div>
      <div className="chart" style={{ width: "100%", height: 300 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ left: 0, right: 8, top: 12 }}>
            <defs>
              <linearGradient id="fc-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset={0} stopColor="var(--go)" stopOpacity={0.28} />
                <stop offset={zero} stopColor="var(--go)" stopOpacity={0.06} />
                <stop offset={zero} stopColor="var(--neg)" stopOpacity={0.08} />
                <stop offset={1} stopColor="var(--neg)" stopOpacity={0.3} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--rule)" vertical={false} />
            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: "var(--muted)", fontSize: 13 }} />
            <YAxis axisLine={false} tickLine={false} width={56} tick={{ fill: "var(--muted)", fontSize: 13 }} tickFormatter={(v: number) => `${v / 1_000_000} tr`} />
            <Tooltip formatter={(v) => vnd(Number(v))} contentStyle={{ background: "var(--surface)", border: "1px solid var(--rule)", borderRadius: 10, color: "var(--ink)" }} />
            <ReferenceLine y={0} stroke="var(--ink)" />
            <Area name="Đúng hẹn" dataKey="baseline" type="linear" stroke="var(--ink)" strokeWidth={2.5} fill="url(#fc-fill)" isAnimationActive={false} />
            {late && <Line name={`Trả chậm ${delay} ngày`} dataKey="late" stroke="var(--neg)" strokeWidth={2.5} strokeDasharray="7 4" dot={false} isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="row">
        <Shortfall label="Đúng hẹn" f={forecast} />
        {late && <Shortfall label="Trả chậm" f={late} />}
      </div>
      <p className="muted">Chỉ tính lời hẹn đã duyệt, giới hạn theo số còn nợ. Tiền đã về không được cộng lại vào dự báo.</p>
      {view.items && <>
        <h2>Kho và dòng tiền · {scenario ? "Trễ " + delay + " ngày" : "Đúng hẹn"}</h2>
        {view.warnings?.map((w) => <p key={w} className="alert warn">{w}</p>)}
        {view.items.map((item) => <details key={item.sku}>
          <summary>{item.sku} · Tồn {item.stock} · Ngưỡng đặt {item.reorder_point} · {advice ? "Đề xuất " + item.order_qty : "Cần kiểm tra dữ liệu"}</summary>
          <p>{item.formula_explain}</p>
        </details>)}
        {advice && <div className={advice.funding_gap_vnd ? "alert err" : "alert warn"}>
          <strong>{advice.orders.length ? "Đáy quỹ nếu nhập đủ" : "Đáy quỹ 7 ngày"} {vnd(advice.after_full_vnd)}</strong>
          {advice.collect_first && <p>Ưu tiên đối chiếu khoản thu {advice.collect_first}.</p>}
          {advice.orders.map(o => <p key={o.sku}>{o.sku} · Đợt đầu {o.first_qty} thùng ({vnd(o.first_cost_vnd)}), còn {o.later_qty} thùng.</p>)}
          {advice.funding_gap_vnd > 0 && <p>{advice.orders.length ? "Sau đợt đầu vẫn thiếu" : "Quỹ thiếu"} {vnd(advice.funding_gap_vnd)}.</p>}
        </div>}
      </>}
    </div>
  );
}
