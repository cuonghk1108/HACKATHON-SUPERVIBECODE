import { remaining, type Cashflow } from "@/lib/api";
import { dmy, vnd } from "@/lib/format";

type Ev = { date: string; label: string; amount: number };
const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const weekday = (iso: string) => WEEKDAY[new Date(iso + "T00:00:00").getDay()];
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00") - Date.parse(a + "T00:00:00")) / 86_400_000);

/** Approved collections in, open supplier bills out: the dated events behind the forecast. */
export function events(cf: Cashflow): Ev[] {
  const asOf = cf.as_of.slice(0, 10);
  return [
    ...cf.promises.filter((p) => p.status === "approved" && p.expected_on >= asOf)
      .map((p) => ({ date: p.expected_on, label: `Khách trả ${p.invoice_id}`, amount: p.amount_vnd })),
    ...cf.payables.filter((p) => p.status === "open")
      .map((p) => ({ date: p.due_on, label: p.description, amount: -p.amount_vnd })),
  ].sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + vnd(Math.abs(n));

/** Upcoming money in and out, nearest first. */
export function Upcoming({ cf }: { cf: Cashflow }) {
  const asOf = cf.as_of.slice(0, 10);
  const list = events(cf);
  return (
    <div className="card upcoming">
      <h2>Sắp tới</h2>
      {list.length === 0 ? <p className="muted">Chưa có khoản thu hay chi nào có ngày.</p> : (
        <ol>
          {list.map((e, i) => {
            const d = daysBetween(asOf, e.date);
            return (
              <li key={i}>
                <span className="day"><b>{dmy(e.date).slice(0, 5)}</b>{weekday(e.date)}</span>
                <span className="what">{e.label}<small>{d < 0 ? `Quá hạn ${-d} ngày` : d === 0 ? "Hôm nay" : `Còn ${d} ngày`}</small></span>
                <span className={`amt ${e.amount < 0 ? "out" : "in"}`}>{signed(e.amount)}</span>
              </li>
            );
          })}
        </ol>
      )}
      <p className="muted">Khoản thu chỉ tính lời hẹn đã duyệt.</p>
    </div>
  );
}

/** One row per forecast day: balance, change and what caused it. */
export function DayByDay({ cf }: { cf: Cashflow }) {
  const evs = events(cf);
  const low = Math.min(...cf.forecast.map((p) => p.balance_vnd));
  return (
    <div className="card">
      <h2>Diễn biến từng ngày</h2>
      <table className="days">
        <thead><tr><th>Ngày</th><th>Thu, chi trong ngày</th><th className="num">Thay đổi</th><th className="num">Số dư cuối ngày</th></tr></thead>
        <tbody>
          {cf.forecast.map((p, i) => {
            const delta = i === 0 ? 0 : p.balance_vnd - cf.forecast[i - 1].balance_vnd;
            const today = evs.filter((e) => e.date === p.date.slice(0, 10));
            return (
              <tr key={p.date} className={p.balance_vnd === low && low < 0 ? "low" : undefined}>
                <td>{weekday(p.date.slice(0, 10))}, {dmy(p.date.slice(0, 10))}</td>
                <td>{today.length ? today.map((e) => `${e.label} ${signed(e.amount)}`).join(" · ") : <span className="muted">Không có</span>}</td>
                <td className={`num ${delta < 0 ? "out" : delta > 0 ? "in" : ""}`}>{i === 0 ? "Hôm nay" : delta ? signed(delta) : "0 ₫"}</td>
                <td className={`num ${p.balance_vnd < 0 ? "out" : ""}`}><strong>{vnd(p.balance_vnd)}</strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Per invoice: collected, scheduled by approved promise, and still unclear. */
export function Collection({ cf }: { cf: Cashflow }) {
  return (
    <div className="collect">
      {cf.invoices.map((i) => {
        const promised = Math.min(remaining(i), cf.promises.filter((p) => p.invoice_id === i.invoice_id && p.status === "approved").reduce((t, p) => t + p.amount_vnd, 0));
        const unclear = Math.max(remaining(i) - promised, 0);
        const pct = (n: number) => `${(100 * n) / (i.total_vnd || 1)}%`;
        return (
          <div key={i.invoice_id}>
            <div className="collect-head"><strong>{i.invoice_id}</strong><span className="muted">{i.customer_id} · hạn {dmy(i.due_on)}</span><span>{Math.round((100 * i.received_vnd) / (i.total_vnd || 1))}% đã thu</span></div>
            <div className="bar" role="img" aria-label={`Đã thu ${vnd(i.received_vnd)}, đã hẹn ${vnd(promised)}, cần làm rõ ${vnd(unclear)}`}>
              <i className="got" style={{ width: pct(i.received_vnd) }} />
              <i className="set" style={{ width: pct(promised) }} />
              <i className="open" style={{ width: pct(unclear) }} />
            </div>
            <div className="legend">
              <span><i className="got" />Đã thu {vnd(i.received_vnd)}</span>
              <span><i className="set" />Đã hẹn {vnd(promised)}</span>
              <span><i className="open" />Cần làm rõ {vnd(unclear)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
