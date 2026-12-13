"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ForecastChart } from "@/components/ForecastChart";
import { QrPanel } from "@/components/QrPanel";
import { reviewDue, getCashflow, remaining, resetDemo, USE_MOCKS, type Cashflow } from "@/lib/api";
import { dmy, vnd } from "@/lib/format";

export default function DashboardPage() {
  const [cf, setCf] = useState<Cashflow | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(
    () =>
      getCashflow()
        .then((c) => {
          setCf(c);
          setError("");
        })
        .catch((e) => setError(`Không tải được dòng tiền: ${(e as Error).message}`)),
    [],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!cf) return error ? <div className="alert err" role="alert">{error}</div> : <div className="card muted">Đang tải dòng tiền…</div>;

  async function onReset() {
    if (!window.confirm("Đặt lại toàn bộ dữ liệu demo về trạng thái ban đầu?")) return;
    try {
      await resetDemo();
      await refresh();
    } catch (e) {
      setError(`Không đặt lại được dữ liệu: ${(e as Error).message}`);
    }
  }

  const receivable = cf.invoices.reduce((t, i) => t + remaining(i), 0);
  const toReview = cf.payment_requests.filter((r) => r.status === "needs_review");
  const scheduled = cf.promises.filter((p) => p.status === "approved").reduce((t, p) => t + p.amount_vnd, 0);
  const unscheduled = Math.max(receivable - scheduled, 0);
  const pending = cf.pending_promises ?? [];
  const low = cf.forecast.reduce<Cashflow["forecast"][number] | null>((m, p) => (!m || p.balance_vnd < m.balance_vnd ? p : m), null);
  const payable = cf.payables.filter((p) => p.status === "open").reduce((t, p) => t + p.amount_vnd, 0);

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Tổng quan · {dmy(cf.as_of)}</p>
          <h1>Dòng tiền và công nợ</h1>
          <p className="muted">
            Dự báo nếu khách trả đúng hẹn.{" "}
            {!USE_MOCKS && `${cf.data_mode === "demo" ? "Sổ mẫu" : "Sổ hiện tại"} trên PostgreSQL. QR là thanh toán giả lập.`}
          </p>
        </div>
        <span className="row">
          {!USE_MOCKS && <button onClick={refresh}>Cập nhật sổ</button>}
          {(USE_MOCKS || cf.data_mode === "demo") && <button className="secondary" onClick={onReset}>Đặt lại demo</button>}
        </span>
      </header>
      {USE_MOCKS && <div className="alert warn">Đang dùng API giả lập (mock). Mọi số liệu là dữ liệu giả lập.</div>}
      {error && <div className="alert err" role="alert">{error}</div>}
      {toReview.length > 0 && (
        <div className="alert err" role="alert">
          Hàng chờ đối soát: {toReview.map((r) => `${r.reference} (${vnd(r.amount_vnd)}, ${r.invoice_id})`).join("; ")}. Tiền chưa được ghi nhận cho tới khi kiểm tra.
        </div>
      )}
      {unscheduled > 0 && (
        <div className="alert warn">
          {vnd(unscheduled)} công nợ chưa có ngày hẹn đã duyệt nên chưa đưa vào dự báo. {pending.length ? <a href="#pending">Nhập ngày thu</a> : <Link href="/">Duyệt lời hẹn</Link>} để làm rõ.
        </div>
      )}

      {pending.length > 0 && (
        <div className="card" id="pending">
          <h2>Lời hẹn chờ ngày thu</h2>
          <p className="muted">Khách chưa nói rõ ngày. Nhập ngày đã thống nhất để đưa khoản này vào dự báo.</p>
          {pending.map((p) => (
            <form key={p.promise_id} className="row pending" onSubmit={async (e) => {
              e.preventDefault();
              const day = String(new FormData(e.currentTarget).get("day"));
              try { await reviewDue(p.promise_id, day); await refresh(); }
              catch (err) { setError((err as Error).message); }
            }}>
              <span>{p.bill_id} · <strong>{vnd(p.amount_vnd)}</strong> <span className="badge warn">Chờ xác nhận</span></span>
              <label>Ngày thu <input type="date" name="day" min={cf.as_of} required /></label>
              <button type="submit">Duyệt ngày hẹn</button>
            </form>
          ))}
        </div>
      )}

      <div className="stats">
        <div className={`card ${low && low.balance_vnd < 0 ? "neg" : "ok"}`}>
          <div className="muted">{low && low.balance_vnd < 0 ? `Thiếu tiền · dự báo ${cf.forecast.length} ngày` : `Dự báo ${cf.forecast.length} ngày`}</div>
          <div className="stat">{!low ? "Chưa có" : low.balance_vnd < 0 ? vnd(-low.balance_vnd) : "Đủ tiền"}</div>
          <div className="stat-note">{low && low.balance_vnd < 0 ? `Vào ngày ${dmy(low.date)}` : "Không có ngày âm quỹ"}</div>
        </div>
        <div className="card"><div className="muted">Số dư thực</div><div className="stat">{vnd(cf.balance_vnd)}</div><div className="stat-note">Tiền đã về tài khoản</div></div>
        <div className="card wait"><div className="muted">Công nợ phải thu</div><div className="stat">{vnd(receivable)}</div><div className="stat-note">{unscheduled > 0 ? `${vnd(unscheduled)} chưa có ngày hẹn` : "Đã có lịch thu"}</div></div>
        <div className="card"><div className="muted">Phải trả chưa trả</div><div className="stat">{vnd(payable)}</div><div className="stat-note">Nhà cung cấp, chi phí</div></div>
      </div>

      <ForecastChart stock={cf} forecast={cf.forecast} promises={cf.promises} />

      <div className="card">
        <h2>Công nợ phải thu</h2>
        <table>
          <thead><tr><th>Hóa đơn</th><th>Khách</th><th className="num">Tổng</th><th className="num">Đã nhận</th><th className="num">Còn lại</th><th className="num">Đã hẹn</th><th className="num">Cần làm rõ</th><th>Hạn</th></tr></thead>
          <tbody>
            {cf.invoices.map((i) => {
              const promised = cf.promises.filter((p) => p.invoice_id === i.invoice_id && p.status === "approved").reduce((t, p) => t + p.amount_vnd, 0);
              const unclear = Math.max(remaining(i) - promised, 0);
              return (
                <tr key={i.invoice_id}>
                  <td>
                    {i.invoice_id}{" "}
                    {i.received_vnd > 0 && remaining(i) > 0 && <span className="badge warn">Đã trả một phần</span>}
                    {remaining(i) === 0 && <span className="badge ok">Đã thu đủ</span>}
                  </td>
                  <td>{i.customer_id}</td>
                  <td className="num">{vnd(i.total_vnd)}</td>
                  <td className="num">{vnd(i.received_vnd)}</td>
                  <td className="num"><strong>{vnd(remaining(i))}</strong></td>
                  <td className="num">{vnd(promised)}</td>
                  <td className="num">{unclear > 0 ? <span className="badge warn">{vnd(unclear)}</span> : "0 ₫"}</td>
                  <td>{dmy(i.due_on)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {cf.promises.some((p) => p.status === "approved") && (
          <p className="muted">
            Lịch hẹn đã duyệt: {cf.promises.filter((p) => p.status === "approved").map((p) => `${vnd(p.amount_vnd)} ngày ${dmy(p.expected_on)} (${p.invoice_id})`).join("; ")}
          </p>
        )}
      </div>

      <QrPanel cf={cf} onChange={refresh} />

      <div className="card">
        <h2>Khoản phải trả</h2>
        <table>
          <thead><tr><th>Khoản</th><th>Hạn trả</th><th className="num">Số tiền</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {cf.payables.map((p) => (
              <tr key={p.payable_id}><td>{p.description}</td><td>{dmy(p.due_on)}</td><td className="num">{vnd(p.amount_vnd)}</td><td>{p.status === "open" ? <span className="badge warn">Chưa trả</span> : <span className="badge ok">Đã trả</span>}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Sao kê</h2>
        {cf.ledger.length === 0 ? (
          <p className="muted">Chưa có giao dịch.</p>
        ) : (
          <table>
            <thead><tr><th>Ngày</th><th>Mã giao dịch</th><th>Hóa đơn</th><th className="num">Số tiền</th></tr></thead>
            <tbody>
              {cf.ledger.map((l) => (
                <tr key={l.source_txn_id}><td>{dmy(l.recorded_on)}</td><td>{l.source_txn_id}</td><td>{l.invoice_id ?? ""}</td><td className="num">{l.direction === "in" ? "+" : "−"}{vnd(l.amount_vnd)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
