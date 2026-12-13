"use client";
import { useState } from "react";
import { confirmPromise, remaining, type ExtractedPromise, type Invoice } from "@/lib/api";
import { dmy, vnd } from "@/lib/format";

/** One extracted promise: evidence next to editable values, then confirm. */
export function PromiseCard({ promise, invoices, onConfirmed, local }: { promise: ExtractedPromise; invoices: Invoice[]; onConfirmed: () => void; local?: boolean }) {
  const [amount, setAmount] = useState(promise.amount_vnd);
  const [date, setDate] = useState(promise.expected_on ?? "");
  const [invoiceId, setInvoiceId] = useState(invoices.length === 1 ? invoices[0].invoice_id : "");
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState("");

  const invoice = invoices.find((i) => i.invoice_id === invoiceId);
  const over = invoice ? amount > remaining(invoice) : false;
  const done = state === "done";
  const manual = promise.confidence === 0; // manual entries are created with confidence 0

  async function onConfirm() {
    setState("saving");
    setError("");
    try {
      await confirmPromise({ invoice_id: invoiceId, amount_vnd: amount, expected_on: date, evidence: promise.evidence });
      setState("done");
      onConfirmed();
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  return (
    <div className="promise">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        {done ? (
          <span className="badge ok">Đã duyệt</span>
        ) : promise.needs_review ? (
          <span className="badge warn">Chờ xác nhận: ngày hoặc số tiền chưa chắc chắn</span>
        ) : (
          <span className="badge">Bản nháp chờ duyệt</span>
        )}
        <span className="muted">{manual ? "Nhập thủ công" : local ? "Quy tắc cục bộ" : `Độ tin cậy AI: ${Math.round(promise.confidence * 100)}%`}</span>
      </div>
      <div className="muted">Đoạn tin làm căn cứ</div>
      <blockquote>“{promise.evidence}”</blockquote>
      <div className="row">
        <label>
          Số tiền (VND)
          <input
            inputMode="numeric"
            value={amount ? amount.toLocaleString("vi-VN") : ""}
            onChange={(e) => setAmount(Number(e.target.value.replace(/\D/g, "")))}
            disabled={done}
          />
        </label>
        <label>
          Ngày hẹn ({date ? dmy(date) : "chưa rõ, cần nhập"})
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={done} />
        </label>
        <label>
          Hóa đơn
          <select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={done}>
            <option value="">Chọn hóa đơn</option>
            {invoices.map((i) => (
              <option key={i.invoice_id} value={i.invoice_id}>
                {i.invoice_id}, còn nợ {vnd(remaining(i))}
              </option>
            ))}
          </select>
        </label>
        <button onClick={onConfirm} disabled={done || state === "saving" || !amount || !date || !invoiceId}>
          {state === "saving" ? "Đang lưu…" : done ? "Đã xác nhận" : "Xác nhận"}
        </button>
      </div>
      {!date && !done && <p className="muted">Khoản này giữ trạng thái chờ xác nhận cho tới khi bạn nhập ngày hẹn.</p>}
      {over && !done && <div className="alert warn" style={{ marginTop: 12 }}>Số tiền lớn hơn phần còn nợ của {invoiceId} ({vnd(remaining(invoice!))}). Kiểm tra lại trước khi duyệt.</div>}
      {error && <div className="alert err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
    </div>
  );
}
