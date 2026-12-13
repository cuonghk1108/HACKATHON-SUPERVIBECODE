"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { createPaymentRequest, remaining, sendPaymentEvent, type Cashflow, type PaymentRequest, type WebhookResult } from "@/lib/api";
import { dmy, vnd } from "@/lib/format";
import { vietqrPayload } from "@/lib/vietqr";

/** Scannable VietQR image for one payment request. */
function VietQr({ pr }: { pr: PaymentRequest }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(vietqrPayload(pr.amount_vnd, pr.reference), { margin: 1, width: 128 }).then(setSrc, () => setSrc(""));
  }, [pr.amount_vnd, pr.reference]);
  return src ? <img className="qr-img" src={src} width={108} height={108} alt={`VietQR ${vnd(pr.amount_vnd)}, nội dung ${pr.reference}`} /> : <div className="qr">QR</div>;
}

const OUTCOME: Record<WebhookResult["result"], [string, "ok" | "warn" | "err"]> = {
  recorded: ["Đã ghi nhận thanh toán. Số dư, công nợ và dự báo đã cập nhật.", "ok"],
  duplicate: ["Sự kiện lặp: giao dịch này đã được ghi trước đó nên không cộng lại.", "warn"],
  unknown_reference: ["Sai mã thanh toán: không có yêu cầu QR nào khớp mã. Không ghi nhận tiền.", "err"],
  amount_mismatch: ["Số tiền không khớp yêu cầu QR. Giao dịch đã chuyển vào hàng chờ đối soát.", "err"],
  request_closed: ["Yêu cầu QR này đã đóng. Giao dịch mới cần kiểm tra thủ công.", "warn"],
};
const STATUS: Record<PaymentRequest["status"], [string, string]> = {
  pending: ["Chờ thanh toán", "badge"],
  paid: ["Đã thanh toán", "badge ok"],
  needs_review: ["Chờ đối soát", "badge err"],
};

/** QR payment requests and a simulated payment provider (no real money moves). */
export function QrPanel({ cf, onChange }: { cf: Cashflow; onChange: () => Promise<unknown> }) {
  const open = cf.invoices.filter((i) => remaining(i) > 0);
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<[string, "ok" | "warn" | "err"] | null>(null);
  const inv = open.find((i) => i.invoice_id === invoiceId) ?? open[0];

  // Default QR amount: the next approved promise for the invoice, else what is still owed.
  const suggested = inv
    ? cf.promises.filter((p) => p.invoice_id === inv.invoice_id && p.status === "approved").sort((a, b) => a.expected_on.localeCompare(b.expected_on))[0]?.amount_vnd ?? remaining(inv)
    : 0;
  const qrAmount = amount || suggested;

  async function run(key: string, fn: () => Promise<[string, "ok" | "warn" | "err"]>) {
    setBusy(key);
    try {
      const m = await fn();
      await onChange(); // show the outcome only once the refreshed numbers are on screen
      setMsg(m);
    } catch (e) {
      setMsg([(e as Error).message, "err"]);
    } finally {
      setBusy("");
    }
  }

  const create = () =>
    run("create", async () => {
      const pr = await createPaymentRequest({ invoice_id: inv!.invoice_id, amount_vnd: qrAmount });
      setAmount(0);
      return [`Đã tạo QR ${pr.reference} cho ${vnd(pr.amount_vnd)}.`, "ok"];
    });

  const simulate = (pr: PaymentRequest, kind: "pay" | "resend" | "badref" | "badamount") =>
    run(`${pr.request_id}-${kind}`, async () => {
      const ev =
        kind === "badref"
          ? { transaction_id: `TX-${Date.now()}`, reference: `${pr.reference}X`, amount_vnd: pr.amount_vnd }
          : kind === "badamount"
            ? { transaction_id: `TX-${Date.now()}`, reference: pr.reference, amount_vnd: pr.amount_vnd - 1_000_000 }
            : { transaction_id: `TX-${pr.reference}`, reference: pr.reference, amount_vnd: pr.amount_vnd };
      const r = await sendPaymentEvent(ev);
      return OUTCOME[r.result];
    });

  return (
    <div className="card">
      <h2>Thu tiền qua QR (mô phỏng)</h2>
      {open.length === 0 ? (
        <p className="muted">Không còn hóa đơn cần thu.</p>
      ) : (
        <div className="row" style={{ marginBottom: 12 }}>
          <label>
            Hóa đơn
            <select value={inv?.invoice_id} onChange={(e) => { setInvoiceId(e.target.value); setAmount(0); }}>
              {open.map((i) => <option key={i.invoice_id} value={i.invoice_id}>{i.invoice_id}, còn {vnd(remaining(i))}</option>)}
            </select>
          </label>
          <label>
            Số tiền QR (VND)
            <input inputMode="numeric" value={qrAmount.toLocaleString("vi-VN")} onChange={(e) => setAmount(Number(e.target.value.replace(/\D/g, "")))} />
          </label>
          <button onClick={create} disabled={!!busy || !qrAmount}>{busy === "create" ? "Đang tạo…" : "Tạo QR"}</button>
        </div>
      )}
      {msg && <div className={`alert ${msg[1]}`} role={msg[1] === "err" ? "alert" : "status"}>{msg[0]}</div>}
      {cf.payment_requests.length > 0 && (
        <table>
          <thead><tr><th>Mã QR</th><th>Hóa đơn</th><th className="num">Số tiền</th><th>Trạng thái</th><th>Mô phỏng ngân hàng gửi sự kiện</th></tr></thead>
          <tbody>
            {cf.payment_requests.map((pr) => (
              <tr key={pr.request_id}>
                <td>
                  <VietQr pr={pr} />
                  <div><strong>{pr.reference}</strong></div>
                </td>
                <td>{pr.invoice_id}</td>
                <td className="num">{vnd(pr.amount_vnd)}</td>
                <td><span className={STATUS[pr.status][1]}>{STATUS[pr.status][0]}</span></td>
                <td>
                  <div className="row">
                    <button onClick={() => simulate(pr, "pay")} disabled={!!busy}>Khách thanh toán</button>
                    <button className="secondary" onClick={() => simulate(pr, "resend")} disabled={!!busy}>Gửi lại sự kiện</button>
                    <button className="secondary" onClick={() => simulate(pr, "badref")} disabled={!!busy}>Sai mã</button>
                    <button className="secondary" onClick={() => simulate(pr, "badamount")} disabled={!!busy}>Sai số tiền</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">Mã VietQR chuẩn NAPAS, quét được bằng app ngân hàng (tài khoản nhận là tài khoản demo). Sự kiện thanh toán là mô phỏng, không chuyển tiền thật. Ngày ghi nhận: {dmy(cf.as_of)}.</p>
    </div>
  );
}
