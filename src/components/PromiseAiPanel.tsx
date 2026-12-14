"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MessageSquareShare,
  Shield,
  Sparkles,
} from "lucide-react";
import {
  API_BASE,
  confirmPromise,
  extractPromises,
  remaining,
  reviewDue,
  type Cashflow,
  type ExtractResponse,
  type PaymentPromise,
} from "@/lib/api";
import { previewPII, type PIIPreview } from "@/lib/ai01";
import { dmy, vnd } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

const DEMO_ZALO_MSG =
  "Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau.";

type PromiseAiPanelProps = {
  cf: Cashflow;
  asOf: string;
  onMutated: () => Promise<void>;
  onOpenZalo: (opts: {
    recipient: string;
    invoiceId: string;
    amountVnd: number;
    expectedOn: string | null;
    kind: "remind_due" | "ask_date";
  }) => void;
  onQaS04Update: (status: "pass" | "fail", detail: string) => void;
};

/** Render text highlighting PII tokens ([NAME_1], [PHONE_1]) and key evidence spans in yellow. */
function HighlightedMessage({ text, evidences, showPiiTokens }: { text: string; evidences: string[]; showPiiTokens: boolean }) {
  const tokens: Array<{ value: string; kind: "plain" | "pii" | "evidence" }> = [];
  const piiRegex = /(\[(?:NAME|PHONE|EMAIL|BANK_ACC)_\d+\])/g;

  // First highlight evidence substrings if provided
  let segments: Array<{ value: string; isEvidence: boolean }> = [{ value: text, isEvidence: false }];
  for (const ev of evidences.filter(Boolean)) {
    const next: typeof segments = [];
    for (const seg of segments) {
      if (seg.isEvidence) {
        next.push(seg);
        continue;
      }
      const idx = seg.value.indexOf(ev);
      if (idx === -1) {
        next.push(seg);
      } else {
        if (idx > 0) next.push({ value: seg.value.slice(0, idx), isEvidence: false });
        next.push({ value: ev, isEvidence: true });
        if (idx + ev.length < seg.value.length) {
          next.push({ value: seg.value.slice(idx + ev.length), isEvidence: false });
        }
      }
    }
    segments = next;
  }

  for (const seg of segments) {
    if (!showPiiTokens) {
      tokens.push({ value: seg.value, kind: seg.isEvidence ? "evidence" : "plain" });
      continue;
    }
    const parts = seg.value.split(piiRegex);
    for (const part of parts) {
      if (!part) continue;
      if (piiRegex.test(part)) {
        tokens.push({ value: part, kind: "pii" });
      } else {
        tokens.push({ value: part, kind: seg.isEvidence ? "evidence" : "plain" });
      }
      piiRegex.lastIndex = 0;
    }
  }

  return (
    <span>
      {tokens.map((t, i) => {
        if (t.kind === "pii") {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center rounded-md border border-[#D71920]/35 bg-[#FFF5F5] px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#A90F16]"
            >
              {t.value}
            </span>
          );
        }
        if (t.kind === "evidence") {
          return (
            <mark key={i} className="rounded bg-[#FFFBEB] px-1 py-0.5 font-medium text-[#101828] ring-1 ring-[#D97706]/60">
              {t.value}
            </mark>
          );
        }
        return <span key={i}>{t.value}</span>;
      })}
    </span>
  );
}

export function PromiseAiPanel({ cf, asOf, onMutated, onOpenZalo, onQaS04Update }: PromiseAiPanelProps) {
  const { notify } = useToast();
  const [message, setMessage] = useState(DEMO_ZALO_MSG);
  const [piiMode, setPiiMode] = useState(false);
  const [piiPreview, setPiiPreview] = useState<PIIPreview | null>(null);
  const [piiLoading, setPiiLoading] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [autoSave, setAutoSave] = useState(true);
  const [extractResult, setExtractResult] = useState<ExtractResponse | null>(null);
  const [extractError, setExtractError] = useState("");
  const [savingIdx, setSavingIdx] = useState<number | null>(null);
  const [savedIndices, setSavedIndices] = useState<Record<number, boolean>>({});

  // Inline review date state for pending_promises (P-02)
  const [pendingDates, setPendingDates] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const openInvoices = cf.invoices.filter((i) => remaining(i) > 0);
  const primaryInvoice = openInvoices[0] ?? cf.invoices[0] ?? null;

  // Fetch live PII preview when Soi PII switch is ON or message changes
  useEffect(() => {
    if (!piiMode || !message.trim()) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPiiLoading(true);
    previewPII(message, API_BASE, ctrl.signal)
      .then((res) => {
        setPiiPreview(res);
      })
      .catch((err) => {
        if ((err as Error).name !== "AbortError") {
          notify("error", "Không thể xem trước dữ liệu che PII", (err as Error).message);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setPiiLoading(false);
      });
    return () => ctrl.abort();
  }, [piiMode, message, notify]);

  async function handleExtract() {
    if (!message.trim()) return;
    setExtracting(true);
    setExtractError("");
    setSavedIndices({});
    try {
      const ctx = primaryInvoice
        ? {
            invoice_id: primaryInvoice.invoice_id,
            remaining_vnd: remaining(primaryInvoice) || primaryInvoice.total_vnd,
            sent_at: `${asOf}T09:00:00+07:00`,
            auto_save: autoSave,
          }
        : {
            invoice_id: "INV-001",
            remaining_vnd: 45_000_000,
            sent_at: `${asOf}T09:00:00+07:00`,
            auto_save: autoSave,
          };
      const res = await extractPromises(message, ctx);
      setExtractResult(res);
      setPiiPreview({ sanitized_message: res.sanitized_message, pii_redacted: res.pii_redacted });
      if (res.promises.length > 0) {
        if (autoSave) {
          const autoMarked: Record<number, boolean> = {};
          res.promises.forEach((p, idx) => {
            if (p.expected_on) autoMarked[idx] = true;
          });
          setSavedIndices(autoMarked);
          await onMutated();
        }
        notify(
          "success",
          autoSave
            ? `AI tự động tách & đồng bộ ${res.promises.length} lời hẹn vào sổ dự báo`
            : `AI trích xuất thành công ${res.promises.length} lời hẹn`,
          `Đã che ${res.pii_redacted.length} thực thể PII (${res.pii_redacted.map((p) => p.token).join(", ") || "không có"}).`,
        );
        onQaS04Update(
          "pass",
          `Che ${res.pii_redacted.map((p) => p.token).join(", ") || "PII"} · Tách ${res.promises.length} đợt (${res.promises.map((p) => vnd(p.amount_vnd)).join(" + ")}).`,
        );
      } else if (res.error) {
        notify("warning", "AI yêu cầu nhập thủ công", res.error.message);
      } else {
        notify("info", "Không tìm thấy lời hẹn thanh toán mới", res.warnings?.[0]);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setExtractError(msg);
      notify("error", "Trích xuất AI thất bại", msg);
    } finally {
      setExtracting(false);
    }
  }

  async function handleApproveExtracted(idx: number) {
    if (!extractResult || !primaryInvoice) return;
    const item = extractResult.promises[idx];
    if (!item.expected_on) {
      notify("warning", "Khoản chưa xác định ngày", "P-02 có ngày mơ hồ ('tuần sau') nên không thể duyệt trực tiếp vào dự báo.");
      return;
    }
    setSavingIdx(idx);
    try {
      await confirmPromise({
        invoice_id: primaryInvoice.invoice_id,
        amount_vnd: item.amount_vnd,
        expected_on: item.expected_on,
        evidence: item.evidence,
      });
      setSavedIndices((prev) => ({ ...prev, [idx]: true }));
      await onMutated();
      notify("success", "Đã lưu lời hẹn vào sổ dự báo", `${vnd(item.amount_vnd)} ngày ${dmy(item.expected_on)}.`);
    } catch (err) {
      notify("warning", "Backend từ chối ghi trùng/vượt dư nợ", (err as Error).message);
    } finally {
      setSavingIdx(null);
    }
  }

  async function handleConfirmPendingDate(promiseId: string) {
    const dueDate = pendingDates[promiseId];
    if (!dueDate) {
      notify("warning", "Chọn ngày thanh toán", "Vui lòng chọn ngày xác nhận cho khoản đang chờ.");
      return;
    }
    setReviewingId(promiseId);
    try {
      await reviewDue(promiseId, dueDate);
      await onMutated();
      notify("success", `Đã xác nhận ngày thanh toán cho ${promiseId}`, `Đưa vào dự báo dòng tiền ngày ${dmy(dueDate)}.`);
    } catch (err) {
      notify("error", "Không thể xác nhận ngày", (err as Error).message);
    } finally {
      setReviewingId(null);
    }
  }

  const evidences = extractResult?.promises.map((p) => p.evidence) ?? ["20 triệu", "tuần sau"];
  const activeSanitized = piiPreview?.sanitized_message ?? extractResult?.sanitized_message ?? "";
  const activePiiTokens = piiPreview?.pii_redacted ?? extractResult?.pii_redacted ?? [];

  return (
    <div className="space-y-4">
      {/* Section A: AI Promise Extraction + PII Inspector */}
      <div className="m3-card border-[#D71920]/30 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#D71920] text-white">
                <Sparkles className="h-4 w-4" />
              </span>
              <h2 className="text-[18px] font-bold text-[#101828]">Bước 4 · AI Trích xuất Lời hẹn &amp; Bảo vệ PII</h2>
            </div>
            <p className="mt-1 text-[13px] text-[#475467]">
              Dán tin nhắn Zalo của khách hàng. AI01 tự động che dữ liệu nhạy cảm (<code className="rounded bg-[#FFF5F5] px-1 text-[11px] font-semibold text-[#A90F16]">[NAME_1]</code>, <code className="rounded bg-[#FFF5F5] px-1 text-[11px] font-semibold text-[#A90F16]">[PHONE_1]</code>) trước khi AI02 tách lời hẹn và đối chiếu bằng chứng.
            </p>
          </div>

          {/* Công tắc Soi PII */}
          <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#D71920]/35 bg-[#FFF5F5]/70 px-3 py-1.5 transition hover:bg-[#FFF5F5]">
            {piiMode ? <Eye className="h-4 w-4 text-[#A90F16]" /> : <EyeOff className="h-4 w-4 text-[#475467]" />}
            <span className="text-[12px] font-bold text-[#A90F16]">Soi PII</span>
            <button
              type="button"
              role="switch"
              aria-checked={piiMode}
              onClick={() => setPiiMode((v) => !v)}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                piiMode ? "bg-[#D71920]" : "bg-[#D0D5DD]"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                  piiMode ? "translate-x-4.5" : "translate-x-0.5"
                }`}
              />
            </button>
          </label>
        </div>

        {/* Message Input */}
        <div className="mt-4">
          <label className="block text-[12px] font-semibold text-[#101828]">
            Tin nhắn Zalo từ khách hàng
            <textarea
              rows={3}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setExtractResult(null);
              }}
              maxLength={8000}
              placeholder="Nhập hoặc dán tin nhắn khách hẹn thanh toán qua Zalo..."
              className="mt-1.5 w-full rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3 text-[13.5px] leading-relaxed text-[#101828] focus:border-[#D71920] focus:bg-white"
            />
          </label>

          {/* Visual PII Comparison Panel when Soi PII is ON */}
          {piiMode && (
            <div className="mt-3 rounded-xl border border-[#D71920]/35 bg-[#F9FAFB] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#A90F16]">
                  <Shield className="h-4 w-4" />
                  Chế độ Soi PII · Đối chiếu dữ liệu gốc &amp; bản gửi AI
                </div>
                {piiLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D71920]" />}
              </div>
              <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <div className="rounded-lg border border-[#EAECF0] bg-white p-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475467]">Tin nhắn gốc (Tại máy SME)</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#101828]">{message}</p>
                </div>
                <div className="rounded-lg border border-[#D71920]/30 bg-[#FFF5F5]/35 p-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#A90F16]">
                    Bản đã che PII gửi AI (Giữ nguyên số tiền &amp; ngày)
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#101828]">
                    {activeSanitized ? (
                      <HighlightedMessage text={activeSanitized} evidences={evidences} showPiiTokens={true} />
                    ) : (
                      <span className="text-[#475467]">Đang phân tích bộ lọc AI01…</span>
                    )}
                  </p>
                </div>
              </div>
              {activePiiTokens.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[#475467]">Thực thể đã ẩn danh:</span>
                  {activePiiTokens.map((t) => (
                    <span
                      key={t.token}
                      className="inline-flex items-center gap-1 rounded-full border border-[#D71920]/30 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#A90F16]"
                    >
                      {t.token} <span className="font-sans font-normal text-[#475467]">({t.type})</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Extract CTA Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12px] text-[#475467]">
              Hóa đơn ngữ cảnh:{" "}
              <strong className="text-[#101828]">
                {primaryInvoice ? `${primaryInvoice.invoice_id} (còn nợ ${vnd(remaining(primaryInvoice))})` : "INV-001"}
              </strong>{" "}
              · Mốc gửi: <strong className="text-[#101828]">{dmy(asOf)}</strong>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] px-2.5 py-1.5 text-[11.5px] font-medium text-[#344054]">
                <input
                  type="checkbox"
                  checked={autoSave}
                  onChange={(e) => setAutoSave(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#D71920]"
                />
                <span>Tự động duyệt &amp; đồng bộ sổ</span>
              </label>
              <button
                type="button"
                onClick={handleExtract}
                disabled={extracting || !message.trim()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#D71920] px-4 py-2 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16] disabled:opacity-50 cursor-pointer"
              >
                {extracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {extracting ? "AI đang phân tích & đồng bộ…" : "Phân tích bằng AI"}
              </button>
            </div>
          </div>
        </div>

        {extractError && (
          <div role="alert" className="mt-3 rounded-xl border border-[#DC2626]/35 bg-[#FEF2F2] p-3 text-[12px] text-[#991B1B]">
            {extractError}
          </div>
        )}

        {/* Fresh Extraction Draft Results */}
        {extractResult && (
          <div className="mt-4 space-y-2.5 border-t border-[#EAECF0] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-bold text-[#101828]">
                Kết quả AI trích xuất ({extractResult.promises.length} đợt thanh toán)
              </p>
              <span className="rounded-full bg-[#FFF5F5] px-2.5 py-0.5 text-[11px] font-semibold text-[#A90F16]">
                Chế độ: {extractResult.ai_mode === "ai" ? "AI Structured Output" : extractResult.ai_mode === "local" ? "Quy tắc cục bộ AI02" : "Nhập tay"}
              </span>
            </div>

            {extractResult.warnings?.map((w) => (
              <div key={w} className="rounded-lg border border-[#D97706]/50 bg-[#FFFBEB] px-3 py-2 text-[12px] text-[#78350F]">
                {w}
              </div>
            ))}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {extractResult.promises.map((p, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-3.5 ${
                    p.needs_review
                      ? "border-[#D97706]/60 bg-[#FFFBEB]/35"
                      : "border-[#16A34A]/35 bg-[#F0FDF4]/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        p.needs_review ? "bg-[#FFFBEB] text-[#B45309]" : "bg-[#F0FDF4] text-[#16A34A]"
                      }`}
                    >
                      {p.needs_review ? "Chờ xác nhận ngày" : "Đủ điều kiện duyệt"}
                    </span>
                    <span className="tabular-nums text-[11px] font-semibold text-[#475467]">
                      Confidence: {Math.round(p.confidence * 100)}%
                    </span>
                  </div>

                  <p className="tabular-nums mt-2 text-[20px] font-bold text-[#101828]">{vnd(p.amount_vnd)}</p>
                  <p className="mt-0.5 text-[12px] text-[#475467]">
                    Ngày dự kiến:{" "}
                    <strong className={p.expected_on ? "text-[#A90F16]" : "text-[#B45309]"}>
                      {p.expected_on ? dmy(p.expected_on) : "Chưa xác định (không tự đưa vào dự báo)"}
                    </strong>
                  </p>

                  <div className="mt-2 rounded-lg border border-[#D97706]/50 bg-[#FFFBEB]/80 px-2.5 py-1.5 text-[12px] text-[#101828]">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#B45309]">Evidence: </span>
                    &ldquo;<HighlightedMessage text={p.evidence} evidences={[]} showPiiTokens={true} />&rdquo;
                  </div>

                  <div className="mt-2.5 flex justify-end">
                    {p.expected_on ? (
                      <button
                        type="button"
                        disabled={savingIdx === idx || savedIndices[idx]}
                        onClick={() => handleApproveExtracted(idx)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#D71920] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#A90F16] disabled:opacity-50"
                      >
                        {savingIdx === idx ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {savedIndices[idx] ? "Đã ghi sổ" : "Duyệt vào lịch thu"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenZalo({
                            recipient: "Chị Lan · Quán Cà Phê Mộc",
                            invoiceId: primaryInvoice?.invoice_id ?? "INV-001",
                            amountVnd: p.amount_vnd,
                            expectedOn: null,
                            kind: "ask_date",
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D97706] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#B45309] hover:bg-[#FFFBEB]"
                      >
                        <MessageSquareShare className="h-3.5 w-3.5" />
                        Yêu cầu khách xác nhận ngày
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Section B: Active Ledger Promise Cards (P-01 & P-02 from Backend SQLite) */}
      <div className="m3-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-bold text-[#101828]">Danh sách Lời hẹn trên Sổ công nợ (Backend)</h3>
            <p className="text-[12px] text-[#475467]">
              Chỉ các khoản đã duyệt có ngày cụ thể mới được cộng vào đường dự báo dòng tiền 7 ngày.
            </p>
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Scheduled / Completed Promises (e.g., PROM-001 / P-01) */}
          {cf.promises.map((p: PaymentPromise) => {
            const isReceived = p.status === "completed";
            return (
              <div
                key={p.promise_id}
                className={`flex flex-col justify-between rounded-xl border p-4 ${
                  isReceived
                    ? "border-[#16A34A]/40 bg-[#F0FDF4]/35"
                    : "border-[#D71920]/35 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-bold text-[#A90F16]">
                      {p.promise_id} · {p.invoice_id}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isReceived
                          ? "bg-[#F0FDF4] text-[#16A34A]"
                          : "bg-[#FFF5F5] text-[#A90F16]"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {isReceived ? "Đã nhận (Received)" : "Đã duyệt"}
                    </span>
                  </div>

                  <p className="tabular-nums mt-2 text-[22px] font-bold text-[#101828]">{vnd(p.amount_vnd)}</p>
                  <p className="mt-1 text-[12px] text-[#475467]">
                    Ngày dự kiến thu: <strong className="text-[#101828]">{dmy(p.expected_on)}</strong>
                  </p>
                  <p className="mt-1 text-[11px] text-[#475467]">
                    {isReceived
                      ? "Khoản thu đã được ghi nhận vào Tiền mặt thực tế qua đối soát QR, không tính lặp trong dự báo."
                      : "Đang nằm trong đường Dự báo cơ sở 7 ngày."}
                  </p>
                </div>

                {!isReceived && (
                  <div className="mt-3 border-t border-[#EAECF0] pt-3">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenZalo({
                          recipient: "Chị Lan · Quán Cà Phê Mộc",
                          invoiceId: p.invoice_id,
                          amountVnd: p.amount_vnd,
                          expectedOn: p.expected_on,
                          kind: "remind_due",
                        })
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#D71920] px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-[#A90F16]"
                    >
                      <MessageSquareShare className="h-3.5 w-3.5" />
                      Tạo tin nhắc Zalo 1-Click
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Pending Review Promises (e.g., PROM-002 / P-02 — vague date, excluded from forecast) */}
          {cf.pending_promises?.map((pp) => (
            <div
              key={pp.promise_id}
              className="flex flex-col justify-between rounded-xl border border-[#D97706]/65 bg-[#FFFBEB]/35 p-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-bold text-[#B45309]">
                    {pp.promise_id} · {pp.bill_id}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309] border border-[#D97706]/50">
                    <AlertTriangle className="h-3 w-3" />
                    Chờ xác nhận ngày
                  </span>
                </div>

                <p className="tabular-nums mt-2 text-[22px] font-bold text-[#101828]">{vnd(pp.amount_vnd)}</p>
                <p className="mt-1 text-[12px] text-[#78350F]">
                  Ngày thanh toán: <strong>Chưa xác định</strong>
                </p>
                <div className="mt-1.5 rounded-lg border border-[#D97706]/50 bg-[#FFFBEB] px-2.5 py-1.5 text-[12px] text-[#101828]">
                  <span className="text-[10px] font-bold uppercase text-[#B45309]">Evidence: </span>
                  <mark className="rounded bg-[#D97706]/35 px-1 font-medium">&ldquo;tuần sau&rdquo;</mark> — Không đưa vào dự báo cơ sở để tránh ảo giác tiền về.
                </div>
              </div>

              <div className="mt-3 space-y-2 border-t border-[#D97706]/30 pt-3">
                <button
                  type="button"
                  onClick={() =>
                    onOpenZalo({
                      recipient: "Chị Lan · Quán Cà Phê Mộc",
                      invoiceId: pp.bill_id,
                      amountVnd: pp.amount_vnd,
                      expectedOn: null,
                      kind: "ask_date",
                    })
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#D97706] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#B45309] transition hover:bg-[#FFFBEB]"
                >
                  <MessageSquareShare className="h-3.5 w-3.5" />
                  Yêu cầu khách xác nhận ngày (Zalo)
                </button>

                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    aria-label={`Chọn ngày xác nhận cho ${pp.promise_id}`}
                    value={pendingDates[pp.promise_id] || ""}
                    onChange={(e) =>
                      setPendingDates((prev) => ({ ...prev, [pp.promise_id]: e.target.value }))
                    }
                    className="flex-1 rounded-lg border border-[#EAECF0] bg-white px-2 py-1 text-[12px]"
                  />
                  <button
                    type="button"
                    disabled={reviewingId === pp.promise_id || !pendingDates[pp.promise_id]}
                    onClick={() => handleConfirmPendingDate(pp.promise_id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#101828] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D2939] disabled:opacity-45"
                  >
                    {reviewingId === pp.promise_id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CalendarCheck className="h-3 w-3" />
                    )}
                    Duyệt ngày
                  </button>
                </div>
              </div>
            </div>
          ))}

          {cf.promises.length === 0 && (!cf.pending_promises || cf.pending_promises.length === 0) && (
            <div className="col-span-full rounded-xl border border-dashed border-[#EAECF0] bg-[#F9FAFB] p-5 text-center text-[13px] text-[#475467]">
              Chưa có lời hẹn nào trên sổ công nợ. Hãy bấm <strong>Phân tích bằng AI</strong> ở trên để trích xuất từ tin nhắn Zalo.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
