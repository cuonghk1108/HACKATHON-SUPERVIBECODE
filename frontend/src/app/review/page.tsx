"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PromiseCard } from "@/components/PromiseCard";
import { extractPromises, getCashflow, remaining, USE_MOCKS, USE_AI02, API_BASE, type ExtractResponse, type ExtractedPromise, type Invoice } from "@/lib/api";
import { previewPII } from "@/lib/ai01";
import { ChatScreenshot } from "@/components/ChatScreenshot";
import { ZaloInbox } from "@/components/ZaloInbox";
import { InboundDraft } from "@/components/InboundDraft";
import { vnd } from "@/lib/format";

const DEMO_MESSAGE = "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau";

export default function ReviewPage() {
  const [message, setMessage] = useState(DEMO_MESSAGE);
  const [sent, setSent] = useState("");
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [manual, setManual] = useState<ExtractedPromise[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [run, setRun] = useState(0); // remounts cards on each extraction
  const [approved, setApproved] = useState(0);
  const [invoiceId, setInvoiceId] = useState("");
  const [sentOn, setSentOn] = useState("");
  const [oaTimestamp, setOaTimestamp] = useState("");
  const [preview, setPreview] = useState("");
  const selected = invoices.find((inv) => inv.invoice_id === invoiceId);

  useEffect(() => {
    getCashflow()
      .then((c) => {
        const open = c.invoices.filter((i) => remaining(i) > 0);
        setInvoices(open);
        if (open.length === 1) setInvoiceId(open[0].invoice_id);
        setSentOn(c.as_of.slice(0, 10));
      })
      .catch((e) => setError(`Không tải được danh sách hóa đơn: ${(e as Error).message}`));
  }, []);

  async function onExtract() {
    setLoading(true);
    setError("");
    setResult(null);
    setManual([]);
    try {
      setResult(await extractPromises(message, selected && sentOn ? {
        invoice_id: selected.invoice_id, remaining_vnd: remaining(selected), sent_at: oaTimestamp.slice(0,10) === sentOn ? oaTimestamp : sentOn + "T09:00:00+07:00",
      } : undefined));
      setSent(message);
      setRun((r) => r + 1);
      setApproved(0);
    } catch (e) {
      setError(`Trích xuất lỗi: ${(e as Error).message} Bạn có thể sửa tin nhắn và thử lại.`);
    } finally {
      setLoading(false);
    }
  }

  // Manual entry when AI is unavailable: evidence is the whole message the user pasted.
  const addManual = () =>
    setManual((m) => [...m, { amount_vnd: 0, expected_on: null, confidence: 0, evidence: result!.sanitized_message, needs_review: true, status: "pending_review" }]);

  return (
    <>
      <h1>Duyệt lời hẹn thanh toán</h1>
      <p className="lede">Dán tin nhắn của khách. AI tách số tiền và ngày hẹn, bạn sửa nếu cần rồi xác nhận. Khoản chưa xác nhận không vào dự báo.</p>
      <div className="split">
      <div>
      {USE_MOCKS && <div className="alert warn">{USE_AI02 ? "AI02 kết nối FastAPI. Công nợ và QR dùng dữ liệu mẫu." : "Đang dùng API giả lập. Kết quả AI và số liệu là dữ liệu mẫu."}</div>}
      <div className="thread">
        <label>
          Khách hàng
          <textarea disabled={loading} value={message} onChange={(e) => {
            setMessage(e.target.value); setPreview(""); setResult(null);
          }} maxLength={8000} />
        </label>
        {USE_AI02 && <div className="row" style={{marginTop: 12}}>
          <label>Hóa đơn
            <select disabled={loading} value={invoiceId} onChange={e => {setInvoiceId(e.target.value); setResult(null);}}>
              <option value="">Chọn hóa đơn</option>
              {invoices.map(inv => <option key={inv.invoice_id} value={inv.invoice_id}>{inv.invoice_id} · {vnd(remaining(inv))}</option>)}
            </select>
          </label>
          <label>Ngày gửi tại Việt Nam
            <input type="date" value={sentOn} disabled={loading} onChange={e => {setSentOn(e.target.value); setResult(null);}} />
          </label>
          <button className="secondary" disabled={loading || !message.trim()} onClick={async () => {
            setLoading(true); setError("");
            try { setPreview((await previewPII(message, API_BASE)).sanitized_message); }
            catch (e) { setError((e as Error).message); }
            finally { setLoading(false); }
          }}>Soi dữ liệu gửi AI</button>
        </div>}
        {preview && <blockquote style={{marginTop: 12}}>{preview}</blockquote>}
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={onExtract} disabled={loading || !message.trim() || (USE_AI02 && (!selected || !sentOn))}>
            {loading ? "Đang trích xuất…" : "Trích xuất lời hẹn"}
          </button>
        </div>
      </div>

      {USE_AI02 && <ZaloInbox disabled={loading} onUse={m=>{
        setMessage(m.masked); setOaTimestamp(m.sent_at); setSentOn(m.sent_at.slice(0,10)); setInvoiceId("");
        setPreview(""); setResult(null); setError("");
      }}/>}
      <ChatScreenshot disabled={loading} onUse={text => {
        setMessage(text); setPreview(""); setResult(null); setError(""); setSentOn(""); setOaTimestamp("");
      }} />
      </div>
      <div>
      {error && <div className="alert err" role="alert">{error}</div>}

      {result && (
        <>
          <div className="card">
            <h2>Tin nhắn gốc</h2>
            <blockquote>{sent}</blockquote>
            <div className="muted">Bản đã che thông tin cá nhân · {result.ai_mode === "local" ? "Xử lý cục bộ" : result.ai_mode === "manual" ? "Cần nhập tay" : "Trích xuất AI"}</div>
            <p style={{ margin: "4px 0" }}>{result.sanitized_message}</p>
            {result.pii_redacted.length > 0 && (
              <div className="row">
                {result.pii_redacted.map((t) => (
                  <span key={t.token} className="badge">{t.token}</span>
                ))}
              </div>
            )}
          </div>

          {result.ai_mode === "manual" && (
            <div className="alert err" role="alert">
              AI không khả dụng ({result.error?.code}): {result.error?.message}{" "}
              <button className="secondary" onClick={addManual}>Thêm khoản thủ công</button>
            </div>
          )}
          {result.warnings?.map(w => <div className="alert warn" key={w}>{w}</div>)}
          {result.ai_mode !== "manual" && result.promises.length === 0 && (
            <div className="alert warn">Không tìm thấy lời hẹn thanh toán trong tin nhắn này.</div>
          )}

          {[...result.promises, ...manual].map((p, i) => (
            <PromiseCard key={`${run}-${i}`} promise={p} local={result.ai_mode === "local"} invoices={USE_AI02 && selected ? [selected] : invoices} onConfirmed={() => setApproved((n) => n + 1)} />
          ))}

          {result.promises.length + manual.length > 0 && (
            <div className={`alert ${approved < result.promises.length + manual.length ? "warn" : "ok"}`} role="status">
              Đã duyệt {approved}/{result.promises.length + manual.length} khoản.
              {approved < result.promises.length + manual.length && " Các khoản chưa duyệt giữ trạng thái chờ xác nhận và chưa vào dự báo."}{" "}
              <Link href="/dashboard">Xem dòng tiền và công nợ →</Link>
            </div>
          )}
        </>
      )}
      {!result && !error && (
        <div className="empty">
          <strong>Kết quả trích xuất hiện ở đây</strong>
          Mỗi lời hẹn kèm câu gốc trong tin nhắn để bạn đối chiếu.
          <ul><li>Số tiền</li><li>Ngày hẹn</li><li>Hóa đơn liên kết</li><li>Độ tin cậy</li></ul>
        </div>
      )}
      </div>
      </div>
      {USE_AI02 && <InboundDraft />}
    </>
  );
}
