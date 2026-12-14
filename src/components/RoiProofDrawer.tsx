"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Award, Clock, Coins, Info, ShieldAlert, TrendingUp, X } from "lucide-react";
import type { QaCheckItem, QaScenarioId } from "@/lib/qa";
import { QaCertificatePanel } from "@/components/QaCertificatePanel";

type RoiProofDrawerProps = {
  open: boolean;
  onClose: () => void;
  checks: QaCheckItem[];
  asOf: string;
  onUpdateCheck: (id: QaScenarioId, status: "pass" | "fail", detail: string) => void;
  onAfterQaRun?: () => Promise<void>;
};

export function RoiProofDrawer({ open, onClose, checks, asOf, onUpdateCheck, onAfterQaRun }: RoiProofDrawerProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hồ sơ minh chứng ROI và Chứng chỉ QA"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[100] flex justify-end bg-[#101828]/45 backdrop-blur-[1px]"
    >
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-[-10px_0_32px_rgba(32,33,36,0.2)]">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[#EAECF0] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF5F5] text-[#A90F16]">
              <Award className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-[#101828]">Hồ sơ Minh chứng ROI &amp; Chứng chỉ QA</h2>
              <p className="text-[12px] text-[#475467]">Đội 6 – Super Vibecode · Internal Hackathon GDGoC HUST</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Evidence Drawer"
            className="rounded-lg p-1.5 text-[#475467] hover:bg-[#F2F4F7]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {/* ROI Benchmark Card */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#101828]">Thẻ Giá trị Kinh tế (ROI) cho SME2</h3>
              <span className="rounded-md bg-[#FFF5F5] px-2 py-0.5 text-[10px] font-semibold text-[#A90F16]">
                Ước tính theo phương pháp đánh giá dự án
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#475467]">
                  <Clock className="h-3.5 w-3.5 text-[#D71920]" />
                  Thời gian xử lý 1 chu trình đơn
                </div>
                <p className="tabular-nums mt-1.5 text-[20px] font-bold text-[#A90F16]">~15 phút → ~90 giây</p>
                <p className="mt-0.5 text-[11px] text-[#475467]">Nhập Excel → Barcode → OCR → AI Lời hẹn → QR</p>
              </div>

              <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#475467]">
                  <TrendingUp className="h-3.5 w-3.5 text-[#16A34A]" />
                  Tốc độ vận hành cải thiện
                </div>
                <p className="tabular-nums mt-1.5 text-[20px] font-bold text-[#16A34A]">&gt; 85%</p>
                <p className="mt-0.5 text-[11px] text-[#475467]">Giảm nhập liệu lặp và đối soát thủ công</p>
              </div>

              <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#475467]">
                  <ShieldAlert className="h-3.5 w-3.5 text-[#DC2626]" />
                  Cảnh báo sớm thiếu hụt tiền
                </div>
                <p className="tabular-nums mt-1.5 text-[20px] font-bold text-[#101828]">48 – 72 giờ</p>
                <p className="mt-0.5 text-[11px] text-[#475467]">Phát hiện trước ngày đáo hạn NCC 12/12</p>
              </div>

              <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#475467]">
                  <Coins className="h-3.5 w-3.5 text-[#B45309]" />
                  Chi phí AI dự kiến
                </div>
                <p className="tabular-nums mt-1.5 text-[20px] font-bold text-[#101828]">15 – 30 nghìn đ</p>
                <p className="mt-0.5 text-[11px] text-[#475467]">Mỗi 100 đơn hàng (kết hợp PDF Fastpath + AI02)</p>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[#EAECF0] bg-white p-3 text-[11px] leading-relaxed text-[#475467]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D71920]" />
              <span>
                <strong>Ghi chú minh bạch:</strong> Các chỉ số ROI trên là số đo nội bộ và ước tính theo mô hình đánh giá tài liệu dự án trên kịch bản SME2, không phải số liệu khảo sát thực nghiệm độc lập trên diện rộng.
              </span>
            </div>
          </section>

          <hr className="border-[#EAECF0]" />

          {/* QA Certificate Panel */}
          <QaCertificatePanel checks={checks} asOf={asOf} onUpdateCheck={onUpdateCheck} onAfterRun={onAfterQaRun} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
