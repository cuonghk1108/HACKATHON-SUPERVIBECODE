"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CopyCheck,
  Download,
  FileSpreadsheet,
  Loader2,
  ShieldAlert,
  UploadCloud,
  XCircle,
} from "lucide-react";
import {
  commitExcelOrder,
  getOrders,
  getSampleExcelUrl,
  previewExcelOrder,
  type ExcelCommitResponse,
  type ExcelPreviewResponse,
  type OrderRecord,
} from "@/lib/api";
import { formatBytes, vnd } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type ExcelImportPanelProps = {
  onMutated: () => Promise<void>;
  onQaUpdate: (status: "pass" | "fail", detail: string) => void;
  onNextStep: () => void;
};

export function ExcelImportPanel({ onMutated, onQaUpdate, onNextStep }: ExcelImportPanelProps) {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ExcelPreviewResponse | null>(null);
  const [commitResult, setCommitResult] = useState<ExcelCommitResponse | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [sawErrorFile, setSawErrorFile] = useState(false);

  const loadOrders = useCallback(async () => {
    try {
      const data = await getOrders();
      setOrders(data.orders);
    } catch {
      // Ignore silent list fetch failure when backend is down
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function processFile(file: File) {
    setSelectedFile(file);
    setLoading(true);
    setError("");
    setCommitResult(null);
    try {
      const res = await previewExcelOrder(file);
      setPreview(res);
      if (res.error_count > 0) {
        setSawErrorFile(true);
        notify(
          "error",
          `Phát hiện ${res.error_count} dòng lỗi trong ${res.filename}`,
          `Sheet "${res.sheet}" có mã SKU không hợp lệ. Hệ thống không tự ý sửa dữ liệu.`,
        );
      } else if (res.is_duplicate) {
        notify(
          "warning",
          "Nhận diện tệp trùng lặp (SHA-256)",
          `Tệp này đã được nhập trước đó cho đơn ${res.duplicate_info?.order_id}. Không tạo đơn mới.`,
        );
      } else {
        notify("info", `Đã phân tích ${res.filename}`, `${res.valid_count} dòng hợp lệ · Tổng ${vnd(res.total_vnd)}.`);
      }
    } catch (err) {
      setPreview(null);
      const msg = (err as Error).message;
      setError(msg);
      notify("error", "Không thể đọc tệp Excel", msg);
    } finally {
      setLoading(false);
    }
  }

  async function loadSample(kind: "error" | "valid") {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(getSampleExcelUrl(kind), { cache: "no-store" });
      if (!res.ok) throw new Error(`Không tải được file mẫu (${res.status}).`);
      const blob = await res.blob();
      const filename = kind === "error" ? "don_hang_loi_SKU_999.xlsx" : "don_hang_chuan_ORD_001.xlsx";
      const file = new File([blob], filename, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      await processFile(file);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  async function handleCommit() {
    if (!selectedFile) return;
    setCommitting(true);
    setError("");
    try {
      const res = await commitExcelOrder(selectedFile);
      setCommitResult(res);
      await loadOrders();
      await onMutated();
      if (res.status === "duplicate") {
        notify("warning", "Chặn nhập trùng tệp thành công", res.message);
        onQaUpdate("pass", `Đã xác minh chặn trùng SHA-256 cho ${res.order_id} (${vnd(res.total_vnd)}).`);
      } else {
        notify("success", `Đã nhập đơn ${res.order_id}`, res.message);
        onQaUpdate(
          "pass",
          sawErrorFile
            ? `Đã chặn file lỗi SKU_999 và nhập thành công ${res.order_id} (${vnd(res.total_vnd)}).`
            : `Đã nhập thành công ${res.order_id} (${vnd(res.total_vnd)}) qua Backend.`,
        );
      }
      // Refresh preview duplicate status
      const refreshed = await previewExcelOrder(selectedFile);
      setPreview(refreshed);
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify("error", "Commit Import thất bại", msg);
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="m3-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5F5] text-[#D71920]">
                <FileSpreadsheet className="h-4 w-4" />
              </span>
              <h2 className="text-[18px] font-bold text-[#101828]">Bước 1 · Nhập đơn hàng Excel &amp; Kiểm soát SKU</h2>
            </div>
            <p className="mt-1 text-[13px] text-[#475467]">
              Tải tệp <code className="rounded bg-[#F2F4F7] px-1 py-0.5 text-[12px]">.xlsx</code> để kiểm tra từng dòng trước khi ghi nhận vào đơn hàng. Hệ thống chặn mã SKU sai và chống nhập trùng tệp theo mã băm SHA-256.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadSample("error")}
              disabled={loading || committing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/35 bg-[#FEF2F2]/60 px-3 py-1.5 text-[12px] font-semibold text-[#DC2626] transition hover:bg-[#FEF2F2]"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Nạp mẫu lỗi SKU_999
            </button>
            <button
              type="button"
              onClick={() => loadSample("valid")}
              disabled={loading || committing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D71920]/35 bg-[#FFF5F5] px-3 py-1.5 text-[12px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Nạp mẫu chuẩn ORD-001
            </button>
            <a
              href={getSampleExcelUrl("valid")}
              download="don_hang_chuan_ORD_001.xlsx"
              title="Tải tệp Excel chuẩn về máy để thử Drag & Drop"
              className="inline-flex items-center gap-1 rounded-lg border border-[#EAECF0] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#475467] hover:bg-[#F9FAFB] hover:text-[#101828]"
            >
              <Download className="h-3.5 w-3.5" />
              Tải mẫu
            </a>
          </div>
        </div>

        {/* Drag & Drop Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) processFile(dropped);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
          }}
          className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition ${
            dragging
              ? "border-[#D71920] bg-[#FFF5F5]/60"
              : "border-[#EAECF0] bg-[#F9FAFB] hover:border-[#D71920]/60 hover:bg-[#FFF5F5]/25"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) processFile(f);
              e.target.value = "";
            }}
          />
          {loading ? (
            <div className="flex flex-col items-center gap-2 py-2">
              <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
              <p className="text-[13px] font-semibold text-[#101828]">Đang phân tích cấu trúc Excel &amp; đối chiếu danh mục SKU…</p>
            </div>
          ) : (
            <>
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#D71920] shadow-xs">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="mt-2.5 text-[14px] font-semibold text-[#101828]">
                Kéo thả tệp Excel (.xlsx) vào đây hoặc bấm để chọn tệp
              </p>
              <p className="mt-1 text-[12px] text-[#475467]">
                Hỗ trợ chuẩn cột: OrderID, Customer, SKU, Qty, UnitPrice · Dung lượng tối đa 5 MB
              </p>
              {selectedFile && (
                <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#EAECF0] bg-white px-3 py-1 text-[12px] font-medium text-[#101828]">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#16A34A]" />
                  {selectedFile.name} ({formatBytes(selectedFile.size)})
                </span>
              )}
            </>
          )}
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#DC2626]/35 bg-[#FEF2F2] p-3.5 text-[13px] text-[#991B1B]">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
            <div>
              <p className="font-semibold">Lỗi xử lý tệp Excel</p>
              <p className="mt-0.5 text-[12px]">{error}</p>
            </div>
          </div>
        )}
      </div>

      {/* Preview & Validation Table */}
      {preview && (
        <div className="m3-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECF0] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[16px] font-bold text-[#101828]">
                  Xem trước đơn hàng: {preview.order_id}
                </h3>
                {preview.error_count > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-0.5 text-[12px] font-semibold text-[#DC2626]">
                    <XCircle className="h-3.5 w-3.5" />
                    {preview.error_count} dòng lỗi · Chặn nhập
                  </span>
                ) : preview.is_duplicate ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[12px] font-semibold text-[#B45309]">
                    <CopyCheck className="h-3.5 w-3.5" />
                    Tệp trùng SHA-256
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] px-2.5 py-0.5 text-[12px] font-semibold text-[#16A34A]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Hợp lệ · Sẵn sàng Commit
                  </span>
                )}
              </div>
              <p className="mt-1 text-[12px] text-[#475467]">
                Khách hàng: <strong className="text-[#101828]">{preview.customer_name}</strong> · Sheet:{" "}
                <strong className="text-[#101828]">{preview.sheet}</strong> · SHA-256:{" "}
                <code className="rounded bg-[#F2F4F7] px-1 text-[11px]">{preview.file_hash.slice(0, 14)}…</code>
              </p>
            </div>

            <div className="text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475467]">Tổng giá trị hợp lệ</p>
              <p className="tabular-nums text-[22px] font-bold text-[#A90F16]">{vnd(preview.total_vnd)}</p>
            </div>
          </div>

          {/* Explicit Error Banner for invalid SKU */}
          {preview.error_count > 0 && (
            <div role="alert" className="mt-4 rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2]/75 p-4">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-[#991B1B]">
                    Không thể nhập đơn: Phát hiện {preview.error_count} dòng lỗi nghiệp vụ
                  </p>
                  <ul className="mt-1.5 space-y-1 text-[12px] text-[#991B1B]">
                    {preview.rows
                      .filter((r) => !r.valid)
                      .map((r) => (
                        <li key={`${r.sheet}-${r.row}`}>
                          • <strong>Sheet &ldquo;{r.sheet}&rdquo; – Dòng {r.row}</strong> · SKU{" "}
                          <code className="rounded bg-white/80 px-1.5 py-0.5 font-bold text-[#DC2626]">{r.sku}</code>:{" "}
                          {r.error}
                        </li>
                      ))}
                  </ul>
                  <p className="mt-2 text-[12px] text-[#475467]">
                    Hệ thống <strong>không tự ý sửa dữ liệu</strong>. Vui lòng chỉnh sửa mã SKU trong tệp Excel rồi tải lại tệp đúng.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Duplicate Detection Banner */}
          {preview.is_duplicate && preview.duplicate_info && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#D97706]/50 bg-[#FFFBEB] p-3.5 text-[13px] text-[#78350F]">
              <CopyCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <div>
                <p className="font-semibold">Đã nhận diện tệp trùng lặp — Không tạo đơn mới</p>
                <p className="mt-0.5 text-[12px]">
                  Nội dung tệp trùng khớp với lô đã nhập cho đơn <strong>{preview.duplicate_info.order_id}</strong> ({vnd(preview.duplicate_info.total_vnd)}). Bạn vẫn có thể bấm nút bên dưới để xác minh phản hồi chặn trùng từ Backend.
                </p>
              </div>
            </div>
          )}

          {/* Line Items Table */}
          <div className="mt-4 overflow-x-auto rounded-xl border border-[#EAECF0]">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                <tr>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5">Sheet / Dòng</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5">SKU</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5">Sản phẩm / Lỗi</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5 text-right">Số lượng</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5 text-right">Đơn giá</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5 text-right">Thành tiền</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2.5 text-center">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECF0]">
                {preview.rows.map((r) => (
                  <tr
                    key={`${r.sheet}-${r.row}`}
                    className={r.valid ? "bg-white hover:bg-[#F9FAFB]" : "bg-[#FEF2F2]/45"}
                  >
                    <td className="tabular-nums px-3 py-2.5 text-[12px] text-[#475467]">
                      {r.sheet} · Dòng {r.row}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] font-bold text-[#101828]">{r.sku}</td>
                    <td className="px-3 py-2.5">
                      {r.valid ? (
                        <span className="font-medium text-[#101828]">{r.product_name}</span>
                      ) : (
                        <span className="font-semibold text-[#DC2626]">{r.error}</span>
                      )}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-medium">{r.qty}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right text-[#475467]">
                      {r.unit_price_vnd != null ? vnd(r.unit_price_vnd) : "—"}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-semibold text-[#101828]">
                      {r.line_total_vnd != null ? vnd(r.line_total_vnd) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      {r.valid ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                          Hợp lệ
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#DC2626]">
                          Lỗi SKU
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Commit Action Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12px] text-[#475467]">
              Hợp lệ: <strong className="text-[#16A34A]">{preview.valid_count}</strong> · Lỗi:{" "}
              <strong className={preview.error_count > 0 ? "text-[#DC2626]" : "text-[#475467]"}>
                {preview.error_count}
              </strong>
            </div>
            <div className="flex items-center gap-2">
              {preview.error_count > 0 && (
                <button
                  type="button"
                  onClick={() => loadSample("valid")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#D71920] bg-white px-4 py-2 text-[13px] font-semibold text-[#D71920] transition hover:bg-[#FFF5F5]"
                >
                  Tải lại tệp đúng (ORD-001)
                </button>
              )}
              <button
                type="button"
                disabled={!preview.can_commit || committing}
                onClick={handleCommit}
                className="inline-flex items-center gap-2 rounded-xl bg-[#D71920] px-4 py-2 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16] disabled:cursor-not-allowed disabled:bg-[#EAECF0] disabled:text-[#475467]"
              >
                {committing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {preview.is_duplicate ? "Thử Commit lại (Kiểm tra chống trùng)" : "Commit Import đơn hàng"}
              </button>
            </div>
          </div>

          {commitResult && (
            <div
              role="status"
              className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-[13px] ${
                commitResult.status === "duplicate"
                  ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#78350F]"
                  : "border-[#16A34A]/35 bg-[#F0FDF4] text-[#15803D]"
              }`}
            >
              <div className="flex items-center gap-2">
                {commitResult.status === "duplicate" ? (
                  <CopyCheck className="h-4 w-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                )}
                <span className="font-medium">{commitResult.message}</span>
              </div>
              <button
                type="button"
                onClick={onNextStep}
                className="rounded-lg bg-white px-3 py-1 text-[12px] font-semibold text-[#A90F16] shadow-2xs hover:bg-[#FFF5F5]"
              >
                Sang Bước 2: Xuất kho Barcode →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Committed Orders List */}
      <div className="m3-card p-5">
        <h3 className="text-[15px] font-bold text-[#101828]">Đơn hàng đã ghi nhận trên Backend</h3>
        {orders.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-[#EAECF0] bg-[#F9FAFB] p-5 text-center">
            <p className="text-[13px] font-medium text-[#101828]">Chưa có đơn hàng nào được nhập qua Excel</p>
            <p className="mt-1 text-[12px] text-[#475467]">
              Bắt đầu bằng nút <strong>Nạp mẫu lỗi SKU_999</strong> để kiểm thử bắt lỗi, sau đó <strong>Nạp mẫu chuẩn ORD-001</strong> để tạo đơn 45.000.000 đ.
            </p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-[#EAECF0]">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                <tr>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Mã đơn</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Khách hàng</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Chi tiết SKU</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-right">Tổng tiền</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-center">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECF0]">
                {orders.map((o) => (
                  <tr key={o.order_id}>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#A90F16]">{o.order_id}</td>
                    <td className="px-3 py-2.5 text-[#101828]">{o.customer_name}</td>
                    <td className="px-3 py-2.5 text-[12px] text-[#475467]">
                      {o.items.map((it) => `${it.qty} ${it.sku}`).join(" · ")}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-semibold">{vnd(o.total_vnd)}</td>
                    <td className="px-3 py-2.5 text-center">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          o.status === "fulfilled"
                            ? "bg-[#F0FDF4] text-[#16A34A]"
                            : "bg-[#FFF5F5] text-[#A90F16]"
                        }`}
                      >
                        {o.status === "fulfilled" ? "Đã xuất kho" : "Đã xác nhận"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
