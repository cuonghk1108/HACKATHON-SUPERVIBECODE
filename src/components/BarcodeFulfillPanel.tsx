"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Package,
  ScanBarcode,
  X,
} from "lucide-react";
import {
  fulfillByBarcode,
  getInventoryProducts,
  getInvoicePdfUrl,
  type FulfillResponse,
  type InventoryProduct,
} from "@/lib/api";
import { vnd } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type BarcodeFulfillPanelProps = {
  asOf: string;
  onMutated: () => Promise<void>;
  onQaUpdate: (status: "pass" | "fail", detail: string) => void;
  onNextStep: () => void;
};

export function BarcodeFulfillPanel({ asOf, onMutated, onQaUpdate, onNextStep }: BarcodeFulfillPanelProps) {
  const { notify } = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [scanFlash, setScanFlash] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("BC-COF001-893");
  const [qty, setQty] = useState(15);
  const [orderId, setOrderId] = useState("ORD-001");

  const [products, setProducts] = useState<InventoryProduct[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<FulfillResponse | null>(null);
  const [error, setError] = useState("");
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const stopCamera = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    controlsRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      const src = videoRef.current.srcObject as MediaStream | null;
      src?.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
  }, []);

  // Strictly release camera stream on unmount / step switch
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const loadProducts = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await getInventoryProducts(asOf);
      setProducts(res.products);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingList(false);
    }
  }, [asOf]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  async function startCamera() {
    setCameraError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Trình duyệt hoặc môi trường hiện tại không hỗ trợ Camera API. Vui lòng nhập mã Barcode thủ công.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);

      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const reader = new BrowserMultiFormatReader();

      // Wait a tick for video element to mount
      window.setTimeout(async () => {
        if (!videoRef.current) {
          stopCamera();
          return;
        }
        try {
          const controls = await reader.decodeFromStream(stream, videoRef.current, (decoded) => {
            if (decoded) {
              const code = decoded.getText().trim();
              setBarcodeInput(code);
              setScanFlash(true);
              window.setTimeout(() => setScanFlash(false), 1800);
              notify("success", `Đã nhận diện mã vạch: ${code}`, "Kiểm tra số lượng và bấm Xác nhận xuất kho.");
              stopCamera();
            }
          });
          controlsRef.current = controls;
        } catch (decodeErr) {
          setCameraError(`Không khởi tạo được bộ giải mã Barcode: ${(decodeErr as Error).message}`);
          stopCamera();
        }
      }, 60);
    } catch (err) {
      const e = err as DOMException;
      if (e?.name === "NotAllowedError" || e?.name === "PermissionDeniedError") {
        setCameraError("Bạn đã từ chối quyền truy cập Camera. Vui lòng cấp quyền hoặc dùng ô nhập mã thủ công bên phải.");
      } else if (e?.name === "NotFoundError") {
        setCameraError("Không phát hiện thiết bị Camera trên máy tính này. Hãy nhập mã vạch thủ công (VD: BC-COF001-893).");
      } else {
        setCameraError(`Không mở được Camera: ${e?.message || "Lỗi thiết bị"}. Hãy nhập mã thủ công.`);
      }
      stopCamera();
    }
  }

  const matchedProduct = products.find(
    (p) =>
      p.sku.toUpperCase() === barcodeInput.trim().toUpperCase() ||
      p.barcode.toUpperCase() === barcodeInput.trim().toUpperCase(),
  );

  async function handleFulfill(e?: React.FormEvent) {
    e?.preventDefault();
    if (!barcodeInput.trim() || qty <= 0) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fulfillByBarcode({
        barcode_or_sku: barcodeInput.trim(),
        quantity: qty,
        order_id: orderId.trim() || "ORD-001",
        moved_on: asOf,
      });
      setResult(res);
      setScanFlash(true);
      window.setTimeout(() => setScanFlash(false), 2000);
      await loadProducts();
      await onMutated();
      notify(
        res.status === "fulfilled" ? "success" : "info",
        res.status === "fulfilled" ? `Xuất kho thành công (${res.sku})` : `Đơn ${res.order_id} đã xuất kho trước đó`,
        res.message,
      );
      onQaUpdate(
        "pass",
        `Xác minh ${res.sku}: tồn ${res.stock_before} → ${res.stock_after} thùng & sẵn sàng PDF ${res.invoice_id}.`,
      );
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify("error", "Xuất kho thất bại", msg);
    } finally {
      setSubmitting(false);
    }
  }

  const expectedAfter = matchedProduct ? matchedProduct.stock - qty : null;
  const pdfInlineUrl = getInvoicePdfUrl("INV-001", false);
  const pdfDownloadUrl = getInvoicePdfUrl("INV-001", true);

  return (
    <div className="space-y-4">
      <div className="m3-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5F5] text-[#D71920]">
                <ScanBarcode className="h-4 w-4" />
              </span>
              <h2 className="text-[18px] font-bold text-[#101828]">Bước 2 · Quét Barcode Xuất kho &amp; Đồng bộ Hóa đơn PDF</h2>
            </div>
            <p className="mt-1 text-[13px] text-[#475467]">
              Quét mã vạch bằng Camera (chỉ bật khi bạn yêu cầu, tự giải phóng khi rời bước) hoặc nhập mã thủ công để trừ kho theo ràng buộc chống trùng <code className="rounded bg-[#F2F4F7] px-1 text-[12px]">ORDER_FULFILL</code> và đồng bộ hóa đơn mẫu <strong>INV-001</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {cameraOn ? (
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2] px-3.5 py-2 text-[12px] font-semibold text-[#DC2626] hover:bg-[#FECACA]"
              >
                <CameraOff className="h-4 w-4" />
                Tắt Camera
              </button>
            ) : (
              <button
                type="button"
                onClick={startCamera}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#D71920] px-3.5 py-2 text-[12px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16]"
              >
                <Camera className="h-4 w-4" />
                Bật Camera quét mã
              </button>
            )}
          </div>
        </div>

        {/* 2-Column Scanner & Fulfillment Form */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Camera Scanner Viewport */}
          <div className="lg:col-span-5">
            <div
              className={`relative flex aspect-[4/3] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border-2 bg-[#101828] transition-all ${
                scanFlash
                  ? "border-[#16A34A] ring-4 ring-[#16A34A]/25"
                  : cameraOn
                    ? "border-[#D71920]"
                    : "border-[#EAECF0]"
              }`}
            >
              {cameraOn ? (
                <>
                  <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
                  {/* Viewfinder reticle */}
                  <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/75">
                    <div className="scanner-beam h-0.5 w-full bg-[#16A34A] shadow-[0_0_8px_#16A34A]" />
                  </div>
                  <div className="pointer-events-none absolute bottom-2.5 rounded-full bg-[#101828]/80 px-3 py-1 text-[11px] font-medium text-white">
                    Đặt mã vạch vào giữa khung hình
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center px-5 text-center text-white/85">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <ScanBarcode className="h-6 w-6 text-[#F19DA2]" />
                  </div>
                  <p className="mt-3 text-[13px] font-semibold text-white">Camera đang tắt (An toàn quyền riêng tư)</p>
                  <p className="mt-1 text-[12px] text-white/70">
                    Bấm <strong>Bật Camera quét mã</strong> khi cần quét trực tiếp hoặc nhập mã Barcode thủ công bên cạnh.
                  </p>
                </div>
              )}
            </div>

            {cameraError && (
              <div role="alert" className="mt-2.5 flex items-start gap-2 rounded-xl border border-[#D97706]/50 bg-[#FFFBEB] p-3 text-[12px] text-[#78350F]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                <span>{cameraError}</span>
              </div>
            )}
          </div>

          {/* Right: Manual Input & Fulfillment Details */}
          <form onSubmit={handleFulfill} className="flex flex-col justify-between gap-3 rounded-2xl border border-[#EAECF0] bg-[#F9FAFB] p-4 lg:col-span-7">
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Mã Barcode hoặc SKU sản phẩm
                  <input
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="VD: BC-COF001-893 hoặc COF001"
                    className="mt-1 w-full rounded-xl border border-[#EAECF0] bg-white px-3 py-2 font-mono text-[13px] font-semibold text-[#101828] focus:border-[#D71920]"
                  />
                </label>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#475467]">Mã nhanh:</span>
                  {products.map((p) => (
                    <button
                      key={p.sku}
                      type="button"
                      onClick={() => {
                        setBarcodeInput(p.barcode);
                        setQty(p.sku === "COF001" ? 15 : 25);
                      }}
                      className="rounded-full border border-[#EAECF0] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#A90F16] hover:border-[#D71920] hover:bg-[#FFF5F5]"
                    >
                      {p.barcode} ({p.sku})
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Số lượng xuất (thùng)
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={qty}
                    onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                    className="tabular-nums mt-1 w-full rounded-xl border border-[#EAECF0] bg-white px-3 py-2 text-[13px] font-semibold text-[#101828]"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Mã đơn hàng tham chiếu
                  <input
                    type="text"
                    value={orderId}
                    onChange={(e) => setOrderId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#EAECF0] bg-white px-3 py-2 font-mono text-[13px] font-semibold text-[#101828]"
                  />
                </label>
              </div>

              {/* Matched Product Live Preview */}
              {matchedProduct ? (
                <div className="rounded-xl border border-[#EAECF0] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="h-4 w-4 text-[#D71920]" />
                      <span className="text-[13px] font-bold text-[#101828]">{matchedProduct.name}</span>
                    </div>
                    <span className="rounded bg-[#FFF5F5] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#A90F16]">
                      {matchedProduct.sku}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-[#F9FAFB] p-2">
                      <p className="text-[11px] text-[#475467]">Tồn hiện tại</p>
                      <p className="tabular-nums text-[16px] font-bold text-[#101828]">{matchedProduct.stock}</p>
                    </div>
                    <div className="rounded-lg bg-[#FFF5F5]/60 p-2">
                      <p className="text-[11px] text-[#475467]">Xuất đơn này</p>
                      <p className="tabular-nums text-[16px] font-bold text-[#D71920]">−{qty}</p>
                    </div>
                    <div
                      className={`rounded-lg p-2 ${
                        expectedAfter !== null && expectedAfter <= matchedProduct.safety_stock + 15
                          ? "bg-[#FFFBEB]"
                          : "bg-[#F0FDF4]/60"
                      }`}
                    >
                      <p className="text-[11px] text-[#475467]">Còn lại dự kiến</p>
                      <p
                        className={`tabular-nums text-[16px] font-bold ${
                          expectedAfter !== null && expectedAfter < 0
                            ? "text-[#DC2626]"
                            : expectedAfter !== null && expectedAfter <= 19
                              ? "text-[#B45309]"
                              : "text-[#16A34A]"
                        }`}
                      >
                        {expectedAfter !== null ? expectedAfter : "—"}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#EAECF0] bg-white p-3 text-[12px] text-[#475467]">
                  Chưa khớp sản phẩm nào với mã <code className="font-mono font-semibold">{barcodeInput || "trống"}</code>.
                </div>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-xl border border-[#DC2626]/35 bg-[#FEF2F2] p-3 text-[12px] font-medium text-[#991B1B]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !barcodeInput.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#D71920] px-4 py-2.5 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Xác nhận xuất kho &amp; Đồng bộ hóa đơn
            </button>
          </form>
        </div>

        {/* Fulfillment Result & Auto-generated PDF Invoice */}
        {result && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-[#16A34A]/35 bg-[#F0FDF4]/70 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#16A34A]" />
                <div>
                  <p className="text-[14px] font-bold text-[#15803D]">
                    {result.sku} ({result.barcode}): Tồn kho {result.stock_before} → {result.stock_after} thùng
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#15803D]/90">{result.message}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPdfPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D71920]/35 bg-white px-3 py-1.5 text-[12px] font-semibold text-[#A90F16] hover:bg-[#FFF5F5]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Xem trước PDF {result.invoice_id}
                </button>
                <a
                  href={pdfDownloadUrl}
                  download={`${result.invoice_id}.pdf`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#15803D]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải PDF ({vnd(result.invoice_total_vnd)})
                </a>
                <button
                  type="button"
                  onClick={onNextStep}
                  className="rounded-lg border border-[#EAECF0] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#101828] hover:bg-[#F9FAFB]"
                >
                  Bước 3: OCR →
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Inventory Stock Table + Quick INV-001 PDF Access */}
      <div className="m3-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-bold text-[#101828]">Tồn kho hiện tại &amp; Chứng từ xuất kho (INV-001)</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPdfPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECF0] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#A90F16] hover:bg-[#FFF5F5]"
            >
              <FileText className="h-3.5 w-3.5" />
              Xem hóa đơn INV-001 (45 tr)
            </button>
            <a
              href={pdfDownloadUrl}
              download="INV-001.pdf"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECF0] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#101828] hover:bg-[#F9FAFB]"
            >
              <Download className="h-3.5 w-3.5" />
              Tải PDF
            </a>
          </div>
        </div>

        {loadingList ? (
          <div className="mt-3 h-24 animate-pulse rounded-xl bg-[#F2F4F7]" />
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-[#EAECF0]">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                <tr>
                  <th className="border-b border-[#EAECF0] px-3 py-2">SKU</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Barcode</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Sản phẩm</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-right">Tồn kho</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-right">Mục tiêu</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-center">Trạng thái ORD-001</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECF0]">
                {products.map((p) => (
                  <tr key={p.sku} className="hover:bg-[#F9FAFB]">
                    <td className="px-3 py-2.5 font-mono font-bold text-[#101828]">{p.sku}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-[#475467]">{p.barcode}</td>
                    <td className="px-3 py-2.5 font-medium text-[#101828]">{p.name}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold text-[#101828]">{p.stock} thùng</td>
                    <td className="tabular-nums px-3 py-2.5 text-right text-[#475467]">{p.target_stock} thùng</td>
                    <td className="px-3 py-2.5 text-center">
                      {p.ord001_fulfilled_qty > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                          Đã xuất {p.ord001_fulfilled_qty} thùng
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                          Chờ xuất kho
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inline PDF Preview Modal */}
      {pdfPreviewOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xem trước hóa đơn PDF INV-001"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPdfPreviewOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-[#101828]/50 p-4 backdrop-blur-[1px]"
          >
            <div className="flex h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#EAECF0] bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#EAECF0] px-4 py-3">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#D71920]" />
                  <strong className="text-[14px] text-[#101828]">Hóa đơn bán hàng INV-001.pdf · 45.000.000 đ</strong>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={pdfInlineUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#EAECF0] px-2.5 py-1 text-[12px] font-medium text-[#A90F16] hover:bg-[#FFF5F5]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Mở tab mới
                  </a>
                  <a
                    href={pdfDownloadUrl}
                    download="INV-001.pdf"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#D71920] px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-[#A90F16]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải PDF
                  </a>
                  <button
                    type="button"
                    onClick={() => setPdfPreviewOpen(false)}
                    className="rounded-lg p-1 text-[#475467] hover:bg-[#F2F4F7]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <iframe title="INV-001.pdf" src={pdfInlineUrl} className="h-full w-full flex-1 bg-[#F9FAFB]" />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
