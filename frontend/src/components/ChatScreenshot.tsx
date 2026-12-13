"use client";
import { useEffect, useRef, useState } from "react";
import type { Worker } from "tesseract.js";

export function ChatScreenshot({ disabled, onUse }: { disabled: boolean; onUse: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [over, setOver] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  async function read(file: File) {
    setBusy(true);
    setDraft("");
    setNotice("");
    let worker: Worker | undefined;
    let bitmap: ImageBitmap | undefined;
    try {
      if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 5 * 1024 * 1024)
        throw new Error("Chọn ảnh PNG hoặc JPEG tối đa 5 MiB.");
      bitmap = await createImageBitmap(file);
      if (bitmap.width * bitmap.height > 12_000_000)
        throw new Error("Hãy cắt ảnh còn tối đa 12 triệu điểm ảnh.");
      const { createWorker, OEM } = await import("tesseract.js");
      const base = window.location.origin + "/chat-ocr";
      worker = await createWorker("vie", OEM.LSTM_ONLY, {
        workerPath: base + "/worker.min.js", corePath: base + "/tesseract-core-lstm.wasm.js",
        langPath: base, cacheMethod: "none",
      });
      const { data } = await worker.recognize(file);
      setDraft(data.text.trim());
      setNotice(data.text.trim() ? "Đối chiếu số tiền, ngày và người gửi với ảnh gốc. Chỉ giữ lời của khách." : "Chưa đọc được chữ. Hãy cắt riêng đoạn chat hoặc nhập tay.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Không đọc được ảnh.");
    } finally {
      bitmap?.close();
      try { await worker?.terminate(); } finally { setBusy(false); }
    }
  }
  // Paste a screenshot from the clipboard anywhere on the page; plain text pastes are left alone.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith("image/"));
      if (file && !disabled && !busy) { e.preventDefault(); void read(file); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  return <details className="card" open>
    <summary>Đọc tin nhắn từ ảnh chụp đoạn chat</summary>
    <label
      className={`drop${over ? " over" : ""}${busy ? " busy" : ""}`}
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => {
        e.preventDefault(); setOver(false);
        const file = e.dataTransfer.files?.[0]; if (file && !disabled && !busy) void read(file);
      }}
    >
      <span className="drop-art" aria-hidden><i /><i /><i /></span>
      <strong>{busy ? "Đang đọc ảnh…" : over ? "Thả ra là đọc ngay" : "Kéo ảnh chụp đoạn chat vào đây"}</strong>
      <span>hoặc bấm để chọn ảnh, hay dán bằng ⌘V / Ctrl+V · PNG, JPG tối đa 5 MB</span>
      <input type="file" accept="image/png,image/jpeg" disabled={disabled || busy} onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ""; if (file) void read(file);
      }} />
    </label>
    <p role="status" className="muted">{busy ? "Ảnh được đọc ngay trên máy bạn, không gửi đi đâu." : notice}</p>
    {draft && <><label>Sửa nội dung hoặc bôi đen lời của khách
      <textarea ref={field} value={draft} onChange={e => setDraft(e.target.value)} />
    </label><button disabled={disabled || busy} onClick={() => {
      const el = field.current;
      const text = (el && el.selectionEnd > el.selectionStart ? draft.slice(el.selectionStart, el.selectionEnd) : draft).trim();
      if (!text || text.length > 8000) { setNotice("Chọn từ 1 đến 8.000 ký tự."); return; }
      onUse(text); setDraft(""); setNotice("Đã điền tin nhắn. Kiểm tra ngày gửi và hóa đơn trước khi trích lời hẹn.");
    }}>Dùng nội dung đã kiểm tra</button></>}
  </details>;
}
