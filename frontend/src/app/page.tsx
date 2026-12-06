"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PromiseCard } from "@/components/PromiseCard";
import { extractPromises, getCashflow, USE_MOCKS, type ExtractResponse, type ExtractedPromise, type Invoice } from "@/lib/api";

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

  useEffect(() => {
    getCashflow()
      .then((c) => setInvoices(c.invoices.filter((i) => i.total_vnd > i.received_vnd)))
      .catch((e) => setError(`Không tải được danh sách hóa đơn: ${(e as Error).message}`));
  }, []);

  async function onExtract() {
    setLoading(true);
    setError("");
    setResult(null);
    setManual([]);
    try {
      setResult(await extractPromises(message));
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
      {USE_MOCKS && <div className="alert warn">Đang dùng API giả lập (mock) trong frontend. Kết quả AI và số liệu là dữ liệu mẫu.</div>}
      <div className="card">
        <label>
          Tin nhắn của khách
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={8000} />
        </label>
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={onExtract} disabled={loading || !message.trim()}>
            {loading ? "Đang trích xuất…" : "Trích xuất lời hẹn"}
          </button>
        </div>
      </div>

      {error && <div className="alert err" role="alert">{error}</div>}

      {result && (
        <>
          <div className="card">
            <h2>Tin nhắn gốc</h2>
            <blockquote>{sent}</blockquote>
            <div className="muted">Bản đã che thông tin cá nhân gửi AI:</div>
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
          {result.ai_mode === "ai" && result.promises.length === 0 && (
            <div className="alert warn">Không tìm thấy lời hẹn thanh toán trong tin nhắn này.</div>
          )}

          {[...result.promises, ...manual].map((p, i) => (
            <PromiseCard key={`${run}-${i}`} promise={p} invoices={invoices} onConfirmed={() => setApproved((n) => n + 1)} />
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
    </>
  );
}
