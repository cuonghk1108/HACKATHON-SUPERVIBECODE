"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CopyCheck,
  FileScan,
  FileText,
  Loader2,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import {
  approveInboundDoc,
  extractInvoice,
  getSampleInboundPdfUrl,
  type ApproveInboundResponse,
  type InvoiceDraft,
} from "@/lib/api";
import { dmy, formatBytes, vnd } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type InboundOcrPanelProps = {
  onMutated: () => Promise<void>;
  onQaUpdate: (status: "pass" | "fail", detail: string) => void;
  onNextStep: () => void;
};

export function InboundOcrPanel({ onMutated, onQaUpdate, onNextStep }: InboundOcrPanelProps) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<InvoiceDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState("");
  const [approveResult, setApproveResult] = useState<ApproveInboundResponse | null>(null);

  // Editable form state synced from OCR result
  const [supplier, setSupplier] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [totalVnd, setTotalVnd] = useState<number>(0);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function runExtraction(targetFile: File) {
    setFile(targetFile);
    setError("");
    setApproveResult(null);
    setResult(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(targetFile));

    setBusy(true);
    try {
      const draft = await extractInvoice(targetFile);
      setResult(draft);
      setSupplier(draft.extracted?.supplier_name ?? "");
      setInvoiceNo(draft.extracted?.invoice_no ?? "");
      setIssuedOn(draft.extracted?.issued_on ?? "");
      setDueOn(draft.extracted?.due_on ?? "");
      setTotalVnd(draft.extracted?.total_vnd ?? 0);
      notify(
        "success",
        `Đã số hóa ${targetFile.name}`,
        `Phương thức: ${draft.extract_mode === "pdf_text_fastpath" ? "PDF Text Fastpath" : "Vision OCR"} (${draft.latency_ms} ms).`,
      );
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify("error", "OCR hóa đơn thất bại", msg);
    } finally {
      setBusy(false);
    }
  }

  async function loadSampleInvoice() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(getSampleInboundPdfUrl(), { cache: "no-store" });
      if (!res.ok) throw new Error(`Không tải được mẫu IN-2026-01.pdf (${res.status}).`);
      const blob = await res.blob();
      const sampleFile = new File([blob], "IN-2026-01.pdf", { type: "application/pdf" });
      await runExtraction(sampleFile);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (!result) return;
    if (!supplier.trim() || !invoiceNo.trim() || !dueOn || totalVnd <= 0) {
      setError("Vui lòng kiểm tra đủ Nhà cung cấp, Số hóa đơn, Hạn thanh toán và Tổng tiền trước khi duyệt.");
      return;
    }
    setApproving(true);
    setError("");
    try {
      const res = await approveInboundDoc({
        doc_id: result.doc_id,
        supplier_name: supplier.trim(),
        invoice_no: invoiceNo.trim(),
        due_on: dueOn,
        total_vnd: Math.round(totalVnd),
      });
      setApproveResult(res);
      await onMutated();
      if (res.status === "already_approved") {
        notify("warning", "Chống duyệt trùng chứng từ", res.message);
        onQaUpdate("pass", `OCR ${invoiceNo} (${vnd(totalVnd)}) & xác minh chống duyệt lặp vào ${res.payable_id}.`);
      } else {
        notify("success", `Đã duyệt chứng từ ${invoiceNo}`, res.message);
        onQaUpdate("pass", `OCR ${invoiceNo} (${vnd(totalVnd)}, hạn ${dmy(dueOn)}) đã duyệt vào ${res.payable_id}.`);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify("error", "Không thể duyệt chứng từ", msg);
    } finally {
      setApproving(false);
    }
  }

  return (
    <div className="m3-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5F5] text-[#D71920]">
              <FileScan className="h-4 w-4" />
            </span>
            <h2 className="text-[18px] font-bold text-[#101828]">Bước 3 · OCR Hóa đơn Đầu vào &amp; Duyệt Công nợ Phải trả</h2>
          </div>
          <p className="mt-1 text-[13px] text-[#475467]">
            Số hóa chứng từ nhà cung cấp (<code className="rounded bg-[#F2F4F7] px-1 text-[12px]">IN-2026-01.pdf</code> · 60.000.000 đ · hạn 12/12), cho phép kế toán rà soát chỉnh sửa trước khi duyệt đúng 1 lần vào sổ phải trả.
          </p>
        </div>
        <button
          type="button"
          onClick={loadSampleInvoice}
          disabled={busy || approving}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#D71920]/35 bg-[#FFF5F5] px-3.5 py-2 text-[12px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8]"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
          Nạp &amp; OCR mẫu IN-2026-01.pdf
        </button>
      </div>

      {/* 2-Column Layout */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Column: Upload & Document Preview */}
        <div className="flex flex-col gap-3 lg:col-span-5">
          <div
            onClick={() => fileRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") fileRef.current?.click();
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#EAECF0] bg-[#F9FAFB] p-5 text-center transition hover:border-[#D71920] hover:bg-[#FFF5F5]/30"
          >
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) runExtraction(picked);
                e.target.value = "";
              }}
            />
            <UploadCloud className="h-6 w-6 text-[#D71920]" />
            <p className="mt-2 text-[13px] font-semibold text-[#101828]">Tải hóa đơn PDF, JPG hoặc PNG</p>
            <p className="mt-0.5 text-[11px] text-[#475467]">Tối đa 5 MiB · Tối đa 5 trang PDF</p>
          </div>

          {file && (
            <div className="rounded-xl border border-[#EAECF0] bg-white p-3">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate font-semibold text-[#101828]">{file.name}</span>
                <span className="shrink-0 text-[#475467]">{formatBytes(file.size)}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                    busy
                      ? "bg-[#FFF5F5] text-[#A90F16]"
                      : result
                        ? "bg-[#F0FDF4] text-[#16A34A]"
                        : "bg-[#F2F4F7] text-[#475467]"
                  }`}
                >
                  {busy ? "Đang trích xuất OCR…" : result ? "Hoàn tất trích xuất" : "Sẵn sàng"}
                </span>
                {result && (
                  <span className="inline-flex items-center gap-1 text-[#475467]">
                    <Clock className="h-3 w-3" />
                    {result.latency_ms} ms
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Document Preview Box (Clean PDF sheet card + native image preview) */}
          <div className="flex min-h-[250px] flex-1 flex-col overflow-hidden rounded-xl border border-[#EAECF0] bg-white">
            {previewUrl && file ? (
              file.type === "application/pdf" ? (
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#DC2626]">
                          <FileText className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-[#101828]">{file.name}</p>
                          <p className="text-[11px] text-[#475467]">
                            Chứng từ PDF · {formatBytes(file.size)}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md bg-[#F0FDF4] px-2 py-0.5 text-[10px] font-bold text-[#16A34A]">
                        PDF SẴN SÀNG
                      </span>
                    </div>

                    {result?.extracted ? (
                      <div className="mt-3 space-y-1.5 border-t border-[#EAECF0] pt-3 text-[12px]">
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475467]">Nhà cung cấp:</span>
                          <strong className="text-right text-[#101828]">{result.extracted.supplier_name ?? "—"}</strong>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475467]">Số hóa đơn:</span>
                          <strong className="font-mono text-[#A90F16]">{result.extracted.invoice_no ?? "—"}</strong>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475467]">Hạn thanh toán:</span>
                          <strong className="text-[#DC2626]">{dmy(result.extracted.due_on)}</strong>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475467]">Tổng chứng từ:</span>
                          <strong className="tabular-nums text-[#101828]">
                            {result.extracted.total_vnd != null ? vnd(result.extracted.total_vnd) : "—"}
                          </strong>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-3 text-[12px] text-[#475467]">
                        Đang chờ hoặc trích xuất nội dung văn bản từ lớp chữ PDF…
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#475467]">Đối chiếu bản PDF gốc nếu cần</span>
                    <a
                      href={previewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D71920]/35 bg-[#FFF5F5] px-3 py-1.5 text-[12px] font-semibold text-[#A90F16] hover:bg-[#FCE7E8]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Mở PDF gốc
                    </a>
                  </div>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt={file.name} className="h-[290px] w-full object-contain bg-white p-2" />
              )
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center bg-[#F9FAFB] p-6 text-center">
                <FileText className="h-8 w-8 text-[#98A2B3]" />
                <p className="mt-2 text-[13px] font-medium text-[#475467]">Chưa có chứng từ xem trước</p>
                <p className="mt-1 text-[12px] text-[#667085]">
                  Bấm <strong>Nạp &amp; OCR mẫu IN-2026-01.pdf</strong> hoặc chọn tệp để đối chiếu trực tiếp.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Structured OCR Fields */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#EAECF0] bg-[#F9FAFB] p-4 lg:col-span-7">
          {busy ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12">
              <Loader2 className="h-8 w-8 animate-spin text-[#D71920]" />
              <p className="text-[14px] font-semibold text-[#101828]">Đang chạy đường ống OCR hóa đơn đầu vào…</p>
              <p className="text-[12px] text-[#475467]">Kiểm tra lớp chữ PDF Fastpath → Chuẩn hóa ngày và số tiền VND</p>
            </div>
          ) : !result ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <FileScan className="h-9 w-9 text-[#98A2B3]" />
              <p className="mt-2.5 text-[14px] font-semibold text-[#101828]">Kết quả trích xuất có cấu trúc</p>
              <p className="mt-1 max-w-sm text-[12px] text-[#475467]">
                Sau khi tải hóa đơn, các trường Nhà cung cấp, Số hóa đơn, Ngày lập, Hạn thanh toán và Tổng tiền sẽ hiển thị tại đây để bạn kiểm duyệt trước khi ghi sổ.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* OCR Metadata Badges */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECF0] pb-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-[#FFF5F5] px-2 py-0.5 text-[11px] font-semibold text-[#A90F16]">
                    {result.extract_mode === "pdf_text_fastpath" ? "PDF Text Fastpath" : "Vision OCR Fallback"}
                  </span>
                  <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-[#475467] border border-[#EAECF0]">
                    Chế độ: {result.ai_mode.toUpperCase()}
                  </span>
                  <span className="tabular-nums rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-[#475467] border border-[#EAECF0]">
                    {result.latency_ms} ms
                  </span>
                  {result.confidence != null && (
                    <span className="tabular-nums rounded-md bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                      Độ tin cậy: {Math.round(result.confidence * 100)}%
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] text-[#475467]" title={result.doc_id}>
                  {result.doc_id.slice(0, 16)}…
                </span>
              </div>

              {/* Warnings / Manual Error */}
              {result.error && (
                <div className="flex items-start gap-2 rounded-xl border border-[#D97706]/50 bg-[#FFFBEB] p-3 text-[12px] text-[#78350F]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <span>{result.error.message}</span>
                </div>
              )}
              {result.warnings.length > 0 && (
                <div className="rounded-xl border border-[#D97706]/50 bg-[#FFFBEB] p-3 text-[12px] text-[#78350F]">
                  <p className="font-semibold">Trường cần kiểm tra xác nhận:</p>
                  <ul className="mt-1 list-disc pl-4">
                    {result.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Editable Structured Fields */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-[12px] font-semibold text-[#101828] sm:col-span-2">
                  Nhà cung cấp
                  <input
                    type="text"
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="Nhập tên nhà cung cấp"
                    className={`mt-1 w-full rounded-xl border bg-white px-3 py-2 text-[13px] ${
                      !supplier ? "border-[#D97706] bg-[#FFFBEB]/40" : "border-[#EAECF0]"
                    }`}
                  />
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Số hóa đơn
                  <input
                    type="text"
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value)}
                    placeholder="VD: IN-2026-01"
                    className={`mt-1 w-full rounded-xl border bg-white px-3 py-2 font-mono text-[13px] font-semibold ${
                      !invoiceNo ? "border-[#D97706]" : "border-[#EAECF0]"
                    }`}
                  />
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Tổng tiền (VND)
                  <input
                    type="number"
                    min={1}
                    value={totalVnd || ""}
                    onChange={(e) => setTotalVnd(Number(e.target.value) || 0)}
                    className="tabular-nums mt-1 w-full rounded-xl border border-[#EAECF0] bg-white px-3 py-2 text-[13px] font-bold text-[#A90F16]"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Ngày hóa đơn
                  <input
                    type="date"
                    value={issuedOn}
                    onChange={(e) => setIssuedOn(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#EAECF0] bg-white px-3 py-2 text-[13px]"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Hạn thanh toán {dueOn && <span className="font-normal text-[#DC2626]">({dmy(dueOn)})</span>}
                  <input
                    type="date"
                    value={dueOn}
                    onChange={(e) => setDueOn(e.target.value)}
                    className={`mt-1 w-full rounded-xl border bg-white px-3 py-2 text-[13px] font-semibold ${
                      !dueOn ? "border-[#D97706]" : "border-[#EAECF0]"
                    }`}
                  />
                </label>
              </div>

              {/* Extracted Line Items */}
              {result.extracted?.items && result.extracted.items.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-[#EAECF0] bg-white">
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead className="bg-[#F9FAFB] text-[11px] font-semibold text-[#475467]">
                      <tr>
                        <th className="border-b border-[#EAECF0] px-2.5 py-2">Mặt hàng</th>
                        <th className="border-b border-[#EAECF0] px-2.5 py-2 text-right">SL</th>
                        <th className="border-b border-[#EAECF0] px-2.5 py-2 text-right">Đơn giá</th>
                        <th className="border-b border-[#EAECF0] px-2.5 py-2 text-right">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EAECF0]">
                      {result.extracted.items.map((line, i) => (
                        <tr key={i}>
                          <td className="px-2.5 py-2 font-medium">{line.sku ?? line.description ?? "—"}</td>
                          <td className="tabular-nums px-2.5 py-2 text-right">{line.quantity ?? "—"}</td>
                          <td className="tabular-nums px-2.5 py-2 text-right text-[#475467]">
                            {line.unit_price_vnd != null ? vnd(line.unit_price_vnd) : "—"}
                          </td>
                          <td className="tabular-nums px-2.5 py-2 text-right font-semibold">
                            {line.amount_vnd != null ? vnd(line.amount_vnd) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {error && (
                <div role="alert" className="rounded-xl border border-[#DC2626]/35 bg-[#FEF2F2] p-3 text-[12px] text-[#991B1B]">
                  {error}
                </div>
              )}

              {/* Approve CTA (Idempotent) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-[#475467]">
                  Bấm nhiều lần sẽ kích hoạt kiểm tra chống ghi trùng 60 triệu trên Backend.
                </p>
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={approving}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#D71920] px-4 py-2 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16] disabled:opacity-50"
                >
                  {approving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  {approveResult ? "Thử duyệt lại (Kiểm tra chống trùng)" : "Duyệt chứng từ vào Phải trả"}
                </button>
              </div>

              {approveResult && (
                <div
                  role="status"
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-[12px] ${
                    approveResult.status === "already_approved"
                      ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#78350F]"
                      : "border-[#16A34A]/35 bg-[#F0FDF4] text-[#15803D]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {approveResult.status === "already_approved" ? (
                      <CopyCheck className="h-4 w-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    )}
                    <span className="font-medium">{approveResult.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={onNextStep}
                    className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-[#A90F16] shadow-2xs hover:bg-[#FFF5F5]"
                  >
                    Sang Bước 4: AI Lời hẹn &amp; Dự báo →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
