"use client";
import { useState } from "react";
import { extractInvoice, type InvoiceDraft } from "@/lib/api";
import { vnd } from "@/lib/format";

export function InboundDraft() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<InvoiceDraft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const invoice = result?.extracted;

  async function extract() {
    if (!file) return;
    setBusy(true);
    setResult(null);
    setError("");
    try {
      setResult(await extractInvoice(file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Đọc hóa đơn mua hàng</h2>
      <div className="row">
        <label>PDF, JPG hoặc PNG · tối đa 5 MiB
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onChange={e => {
            setFile(e.target.files?.[0] ?? null);
            setError("");
            setResult(null);
          }} />
        </label>
        <button onClick={extract} disabled={busy || !file}>{busy ? "Đang đọc…" : "Đọc hóa đơn"}</button>
      </div>
      {error && <p role="alert" className="alert err">{error}</p>}
      {result && <div key={result.doc_id}>
        <p className="muted">{result.extract_mode === "pdf_text_fastpath" ? "PDF có lớp chữ" : "Ảnh / PDF scan"} · {result.latency_ms} ms · Bản nháp chưa ghi sổ</p>
        {result.error && <p className="alert warn">{result.error.message}</p>}
        {result.warnings.map((warning, i) => <p className="alert warn" key={i}>{warning}</p>)}
        <div className="row">
          <label>Nhà cung cấp<input defaultValue={invoice?.supplier_name ?? ""} /></label>
          <label>Số hóa đơn<input defaultValue={invoice?.invoice_no ?? ""} /></label>
          <label>Ngày lập<input type="date" defaultValue={invoice?.issued_on ?? ""} /></label>
          <label>Hạn trả<input type="date" defaultValue={invoice?.due_on ?? ""} /></label>
          <label>Tổng tiền (VND)<input type="number" min="1" defaultValue={invoice?.total_vnd ?? ""} /></label>
        </div>
        {!!invoice?.items.length && <table>
          <thead><tr><th>Mặt hàng</th><th>Số lượng</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
          <tbody>{invoice.items.map((line, i) => <tr key={i}>
            <td>{line.sku ?? line.description ?? "—"}</td><td>{line.quantity ?? "—"}</td>
            <td>{line.unit_price_vnd == null ? "—" : vnd(line.unit_price_vnd)}</td>
            <td>{line.amount_vnd == null ? "—" : vnd(line.amount_vnd)}</td>
          </tr>)}</tbody>
        </table>}
        <p className="muted">Chỉnh sửa tại đây chỉ để đối chiếu. Khi đổi tệp hoặc tải lại trang, bản nháp sẽ mất.</p>
      </div>}
    </section>
  );
}
