"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlertTriangle,
  Award,
  CalendarClock,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import { getOperationsReportUrl, type DemoPreset, type SystemHealth } from "@/lib/api";
import type { EnterpriseUser } from "@/lib/auth";
import { dmy } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type DemoControlBarProps = {
  asOf: string;
  onToggleDate: () => void;
  onReset: (preset: DemoPreset) => Promise<void>;
  health: SystemHealth | null;
  healthError: boolean;
  user: EnterpriseUser;
  onLogout: () => Promise<void>;
  onConnectOa: () => Promise<void>;
  onOpenEvidence: () => void;
  qaPassCount: number;
  qaTotalCount: number;
  onExportedXlsx: (ok: boolean, detail: string) => void;
};

export function DemoControlBar({
  asOf,
  onToggleDate,
  onReset,
  health,
  healthError,
  onOpenEvidence,
  qaPassCount,
  qaTotalCount,
  onExportedXlsx,
}: DemoControlBarProps) {
  const { notify } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const isDay11 = asOf === "2026-12-11";
  const backendOk = Boolean(health?.backend?.connected) && !healthError;
  const isDemoMode = health?.database?.mode === "demo";

  useEffect(() => {
    if (!confirmOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !resetting) {
        setConfirmOpen(false);
      }
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmOpen, resetting]);

  async function handleConfirmReset(preset: DemoPreset) {
    setResetting(true);
    try {
      await onReset(preset);
      setConfirmOpen(false);
      const titles: Record<DemoPreset, [string, string]> = {
        demo: [
          "Đã nạp Kịch bản 1: Rủi ro Kép Kho ↔ Tiền",
          "Tiền 30tr, COF001 = 13/19 thùng (dưới ROP), đáy quỹ -10tr, bật What-if +3 ngày xuống -30tr.",
        ],
        cash_only: [
          "Đã nạp Kịch bản 2: Thiếu hụt tiền mặt (Kho an toàn)",
          "Tiền 25tr, phải trả 65tr hạn 12/12 (đáy quỹ -20tr, What-if -40tr), tồn kho COF001 = 35 thùng an toàn.",
        ],
        watch: [
          "Đã nạp Kịch bản 3: Cần theo dõi nhập hàng (Tiền đủ, Kho thấp)",
          "Tiền 75tr an toàn (+55tr đáy quỹ), nhưng COF001 chỉ còn 11/19 thùng dưới ROP cần đặt nhập sớm.",
        ],
        ok: [
          "Đã nạp Kịch bản 4: An toàn toàn diện (Đã đối soát QR)",
          "Tiền 95tr (+20tr đã thu QR vào sổ quỹ), kho COF001 = 32 thùng & dòng tiền 7 ngày dương toàn bộ.",
        ],
        s01_start: [
          "Đã nạp Kịch bản 5: Quy trình từ đầu S01–S07",
          "Tồn kho COF001 đặt về 28 thùng để chạy liền mạch Bước 1 (Excel) → Bước 2 (Barcode/PDF) → Bước 5 (QR).",
        ],
        live_empty: [
          "Đã chuyển sang sổ thực tế trống (Chế độ LIVE)",
          "Số dư và sổ công nợ đã làm sạch để bạn nhập dữ liệu doanh nghiệp thật.",
        ],
      };
      const [t, d] = titles[preset];
      notify("success", t, d);
    } catch (err) {
      notify("error", "Cập nhật chế độ dữ liệu thất bại", (err as Error).message);
    } finally {
      setResetting(false);
    }
  }

  async function handleDownloadXlsx() {
    setExporting(true);
    try {
      const url = getOperationsReportUrl(asOf);
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = "operations.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      onExportedXlsx(true, `Đã xuất operations.xlsx (${(blob.size / 1024).toFixed(1)} KB) mốc ${dmy(asOf)}.`);
      notify("success", "Đã tải báo cáo operations.xlsx", `Bao gồm 6 trang tính đồng bộ từ SQLite mốc ${dmy(asOf)}.`);
    } catch (err) {
      onExportedXlsx(false, `Lỗi tải operations.xlsx: ${(err as Error).message}`);
      notify("error", "Không thể xuất operations.xlsx", (err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Live System Status Pill */}
        <span
          title={
            backendOk
              ? `API · SQLite (${health?.database?.mode || "demo"}) · AI ${health?.ai?.model || "local"}`
              : "Không thể kết nối Backend FastAPI"
          }
          className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold 2xl:inline-flex ${
            backendOk
              ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${backendOk ? "bg-[#16A34A]" : "bg-[#DC2626]"}`} />
          <Activity className="h-3 w-3" />
          <span>{backendOk ? (isDemoMode ? "SQLite Demo" : "SQLite Live") : "API Lỗi"}</span>
        </span>

        {/* Simulated Clock + Date Switch */}
        <div
          title="Mốc ngày tính dự báo dòng tiền 7 ngày và tồn kho"
          className="flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-2.5 text-[12px]"
        >
          <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[#D71920]" />
          <strong className="tabular-nums whitespace-nowrap font-semibold text-[#101828]">{dmy(asOf)}</strong>
          <button
            type="button"
            onClick={onToggleDate}
            title={isDay11 ? "Quay lại mốc 10/12/2026" : "Chuyển mốc sang 11/12/2026"}
            className="whitespace-nowrap rounded-md border border-[#F8C9CC] bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#A90F16] transition hover:bg-[#FFF5F5] cursor-pointer"
          >
            {isDay11 ? "11/12 → 10/12" : "10/12 → 11/12"}
          </button>
        </div>

        {/* Download operations.xlsx */}
        <button
          type="button"
          onClick={handleDownloadXlsx}
          disabled={exporting || !backendOk}
          title="Xuất báo cáo vận hành & dòng tiền operations.xlsx trực tiếp từ SQLite"
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#D0D5DD] bg-white px-2.5 text-[12px] font-semibold text-[#344054] transition hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
        >
          {exporting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D71920]" />
          ) : (
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#16A34A]" />
          )}
          <span className="hidden 2xl:inline whitespace-nowrap">Xuất Excel</span>
        </button>

        {/* ROI & QA Evidence Drawer */}
        <button
          type="button"
          onClick={onOpenEvidence}
          title="Mở hồ sơ minh chứng ROI và Chứng chỉ kiểm thử QA S01–S07"
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#F8C9CC] bg-[#FFF5F5] px-2.5 text-[12px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8] cursor-pointer"
        >
          <Award className="h-3.5 w-3.5 shrink-0 text-[#D71920]" />
          <span className="hidden sm:inline whitespace-nowrap">ROI &amp; QA</span>
          <span className="tabular-nums rounded-full bg-white px-1.5 py-0.2 text-[10.5px] font-bold text-[#A90F16]">
            {qaPassCount}/{qaTotalCount}
          </span>
        </button>

        {/* Data Mode / Reset Modal Trigger */}
        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          disabled={!backendOk}
          title="Chuyển chế độ sổ dữ liệu (Live trống hoặc Reset Demo)"
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#D0D5DD] bg-white px-2.5 text-[12px] font-semibold text-[#344054] transition hover:border-[#F8C9CC] hover:text-[#D71920] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden 2xl:inline whitespace-nowrap">Dữ liệu</span>
        </button>
      </div>

      {/* Reset Confirmation Modal (Portaled to document.body to avoid sticky/backdrop-blur clipping) */}
      {confirmOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-dialog-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !resetting) {
                setConfirmOpen(false);
              }
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#101828]/55 p-4 backdrop-blur-[2px]"
          >
            <div className="my-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[18px] border border-[#EAECF0] bg-white p-6 shadow-[0_20px_44px_-8px_rgba(16,24,40,0.24)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FEF2F2] text-[#DC2626]">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 id="reset-dialog-title" className="text-[16px] font-bold text-[#101828]">
                      Chọn kịch bản Demo &amp; Chế độ sổ cái
                    </h2>
                    <p className="text-[12.5px] text-[#667085]">
                      Nạp trực tiếp dữ liệu SQLite thật để kiểm thử trọn bộ 6 trạng thái dòng tiền &amp; kho.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  disabled={resetting}
                  aria-label="Đóng hộp thoại"
                  className="rounded-lg p-1 text-[#667085] hover:bg-[#F2F4F7] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("demo")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2]/70 p-3 text-left transition hover:border-[#D71920] hover:bg-[#FEF2F2] disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#D71920] px-2 py-0.5 text-[10px] font-bold text-white">TH 1 · ĐỎ KHẨN</span>
                      <span className="text-[13px] font-bold text-[#101828]">Xung đột Kép Kho ↔ Tiền (Chuẩn SME2)</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Tiền 30tr · Phải trả 60tr (12/12) · Lời hẹn PROM-001 (20tr) &amp; PROM-002 (chờ chốt) · COF001 = 13/19 thùng · Đáy -10tr (What-if -30tr).
                    </p>
                  </div>
                  {resetting ? <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin text-[#D71920]" /> : <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-[#D71920]" />}
                </button>

                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("cash_only")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#F8C9CC] bg-white p-3 text-left transition hover:border-[#D71920] hover:bg-[#FFF5F5]/60 disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-bold text-[#DC2626]">TH 2 · THIẾU TIỀN</span>
                      <span className="text-[13px] font-bold text-[#101828]">Thiếu hụt tiền mặt (Kho đủ an toàn)</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Tiền 25tr · Phải trả 65tr · 2 lời hẹn đã chốt ngày (20tr &amp; 25tr) để thử What-if · Đáy -20tr (What-if -40tr) · Kho COF001 = 35/19 an toàn.
                    </p>
                  </div>
                  <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-[#DC2626]" />
                </button>

                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("watch")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB]/60 p-3 text-left transition hover:border-[#D97706] hover:bg-[#FFFBEB] disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#B45309]">TH 3 · CẢNH BÁO KHO</span>
                      <span className="text-[13px] font-bold text-[#101828]">Cần theo dõi nhập hàng (Tiền dồi dào)</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Tiền 75tr · Dòng tiền 7 ngày dương (+55tr) · COF001 chỉ còn 11/19 thùng dưới ROP (đề xuất nhập 14 thùng).
                    </p>
                  </div>
                  <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-[#D97706]" />
                </button>

                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("ok")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#BBF7D0] bg-[#F0FDF4]/60 p-3 text-left transition hover:border-[#16A34A] hover:bg-[#F0FDF4] disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold text-[#15803D]">TH 4 · AN TOÀN</span>
                      <span className="text-[13px] font-bold text-[#101828]">An toàn toàn diện &amp; Đã đối soát QR</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Tiền 95tr (đã thu +20tr qua QR vào sổ quỹ) · Lời hẹn 25tr ngày 14/12 · Kho COF001 = 32/19 an toàn · Đáy quỹ +55tr.
                    </p>
                  </div>
                  <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-[#16A34A]" />
                </button>

                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("s01_start")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] p-3 text-left transition hover:border-[#D71920]/40 hover:bg-[#FFF5F5]/40 disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#F2F4F7] px-2 py-0.5 text-[10px] font-bold text-[#344054]">TH 5 · QUY TRÌNH S01–S07</span>
                      <span className="text-[13px] font-bold text-[#101828]">Bắt đầu từ đầu (COF001 = 28 thùng)</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Chưa nhập đơn Excel, chưa trừ kho ORD-001 — lý tưởng để chạy trọn bộ Bước 1 → Bước 5 trực tiếp.
                    </p>
                  </div>
                  <RotateCcw className="mt-1 h-4 w-4 shrink-0 text-[#475467]" />
                </button>

                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("live_empty")}
                  className="flex w-full items-start justify-between gap-3 rounded-[12px] border border-[#D0D5DD] bg-white p-3 text-left transition hover:border-[#16A34A] hover:bg-[#F0FDF4]/40 disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#101828] px-2 py-0.5 text-[10px] font-bold text-white">TH 6 · LIVE</span>
                      <span className="text-[13px] font-bold text-[#101828]">Sổ thực tế trống (Chế độ vận hành thật)</span>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[#475467]">
                      Làm sạch toàn bộ dữ liệu mẫu (số dư 0 đ) để nhập hóa đơn, công nợ và giao dịch doanh nghiệp thật.
                    </p>
                  </div>
                  <Database className="mt-1 h-4 w-4 shrink-0 text-[#16A34A]" />
                </button>
              </div>

              <div className="mt-4">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setConfirmOpen(false)}
                  className="h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-white px-4 text-[13px] font-medium text-[#475467] hover:bg-[#F9FAFB] cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
