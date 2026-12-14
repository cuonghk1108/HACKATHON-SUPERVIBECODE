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
import { getOperationsReportUrl, type SystemHealth } from "@/lib/api";
import type { EnterpriseUser } from "@/lib/auth";
import { dmy } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type DemoControlBarProps = {
  asOf: string;
  onToggleDate: () => void;
  onReset: (preset: "demo" | "s01_start" | "live_empty") => Promise<void>;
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

  async function handleConfirmReset(preset: "demo" | "s01_start" | "live_empty") {
    setResetting(true);
    try {
      await onReset(preset);
      setConfirmOpen(false);
      notify(
        "success",
        preset === "live_empty"
          ? "Đã chuyển sang sổ dữ liệu thực tế trống (LIVE)"
          : preset === "s01_start"
            ? "Đã đặt lại kịch bản từ đầu S01–S07"
            : "Đã đặt lại dữ liệu Demo chuẩn",
        preset === "live_empty"
          ? "Số dư và sổ công nợ đã làm sạch để bạn nhập dữ liệu doanh nghiệp thật."
          : preset === "s01_start"
            ? "Tồn kho COF001 đặt về 28 thùng để trình diễn xuất kho Barcode trực tiếp."
            : "Toàn bộ số dư (30 triệu), công nợ, tồn kho và dự báo đã đồng bộ lại từ Backend.",
      );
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
            <div className="my-auto max-h-[90vh] w-full max-w-md overflow-y-auto rounded-[18px] border border-[#EAECF0] bg-white p-6 shadow-[0_20px_44px_-8px_rgba(16,24,40,0.24)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FEF2F2] text-[#DC2626]">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 id="reset-dialog-title" className="text-[16px] font-bold text-[#101828]">
                      Quản lý chế độ dữ liệu sổ cái
                    </h2>
                    <p className="text-[12.5px] text-[#667085]">
                      Thao tác này cập nhật sổ dữ liệu trong SQLite và đồng bộ lại toàn bộ giao diện.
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

              <div className="mt-4 space-y-2 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] p-3.5 text-[12.5px] text-[#475467]">
                <p className="font-semibold text-[#101828]">Dữ liệu mẫu chuẩn khi khôi phục:</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    Tiền mặt thực tế: <strong className="text-[#101828]">30.000.000 đ</strong>
                  </li>
                  <li>Hóa đơn INV-001 (45tr), Phải trả PAY-001 (60tr hạn 12/12)</li>
                  <li>Lời hẹn PROM-001 (20tr ngày 11/12) &amp; PROM-002 (25tr chờ xác nhận)</li>
                  <li>Xóa lịch sử QR, sổ quỹ và lô nhập Excel thử nghiệm cũ</li>
                </ul>
              </div>

              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("live_empty")}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[#16A34A] px-4 text-[13px] font-semibold text-white transition hover:bg-[#15803D] disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
                  Bắt đầu sổ thực tế trống (Chế độ LIVE)
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("demo")}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[#D71920] px-4 text-[13px] font-semibold text-white transition hover:bg-[#BE151C] disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Reset dữ liệu mẫu SME2 (COF001 = 13 thùng)
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => handleConfirmReset("s01_start")}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] border border-[#F8C9CC] bg-[#FFF5F5] px-4 text-[13px] font-semibold text-[#A90F16] transition hover:bg-[#FCE7E8] disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Reset từ đầu S01–S07 (COF001 = 28 thùng)
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setConfirmOpen(false)}
                  className="mt-1 h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-white px-4 text-[13px] font-medium text-[#475467] hover:bg-[#F9FAFB] cursor-pointer"
                >
                  Hủy bỏ
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
