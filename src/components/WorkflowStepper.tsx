"use client";

import { CheckCircle2, FileScan, FileSpreadsheet, QrCode, ScanBarcode, Sparkles } from "lucide-react";

export type StepId = 1 | 2 | 3 | 4 | 5;

const STEPS: Array<{
  id: StepId;
  shortTitle: string;
  subtitle: string;
  Icon: typeof FileSpreadsheet;
  highlight?: boolean;
}> = [
  { id: 1, shortTitle: "Excel & Đơn hàng", subtitle: "Kiểm lỗi SKU · ORD-001", Icon: FileSpreadsheet },
  { id: 2, shortTitle: "Kho & PDF", subtitle: "Barcode · INV-001", Icon: ScanBarcode },
  { id: 3, shortTitle: "OCR Hóa đơn đầu vào", subtitle: "IN-2026-01 · 60tr", Icon: FileScan },
  { id: 4, shortTitle: "AI Lời hẹn & Dự báo", subtitle: "PII · What-if · Kép", Icon: Sparkles, highlight: true },
  { id: 5, shortTitle: "QR ×3 & Báo cáo", subtitle: "Chống trùng · Sổ quỹ", Icon: QrCode },
];

type WorkflowStepperProps = {
  activeStep: StepId;
  onSelectStep: (step: StepId) => void;
  completedSteps: Record<StepId, boolean>;
};

export function WorkflowStepper({ activeStep, onSelectStep, completedSteps }: WorkflowStepperProps) {
  return (
    <nav aria-label="Quy trình vận hành tài chính 5 bước" className="cfg-card overflow-x-auto p-1.5">
      <ol className="flex min-w-[740px] items-stretch gap-1.5">
        {STEPS.map((step) => {
          const isActive = activeStep === step.id;
          const isDone = completedSteps[step.id];
          const Icon = step.Icon;

          return (
            <li key={step.id} className="flex-1">
              <button
                type="button"
                onClick={() => onSelectStep(step.id)}
                aria-current={isActive ? "step" : undefined}
                className={`relative flex w-full items-center gap-2.5 rounded-[12px] px-3 py-2.5 text-left transition-colors duration-150 cursor-pointer ${
                  isActive
                    ? "bg-[#D71920] text-white shadow-xs"
                    : step.highlight
                      ? "bg-[#FFF5F5] text-[#A90F16] hover:bg-[#FCE7E8]"
                      : "bg-white text-[#101828] hover:bg-[#F9FAFB]"
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-[12px] font-bold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : isDone
                        ? "bg-[#F0FDF4] text-[#16A34A]"
                        : step.highlight
                          ? "bg-[#FCE7E8] text-[#D71920]"
                          : "bg-[#F2F4F7] text-[#475467]"
                  }`}
                >
                  {isDone && !isActive ? <CheckCircle2 className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        isActive ? "text-white/85" : "text-[#667085]"
                      }`}
                    >
                      Bước {step.id}
                    </span>
                    {step.highlight && !isActive && (
                      <span className="rounded bg-[#D71920] px-1 py-0.2 text-[9px] font-bold text-white">AI</span>
                    )}
                    {isDone && isActive && <CheckCircle2 className="h-3.5 w-3.5 text-[#F0FDF4]" />}
                  </div>
                  <p className="truncate text-[13px] font-semibold leading-snug">{step.shortTitle}</p>
                  <p
                    className={`truncate text-[11px] leading-tight ${
                      isActive ? "text-white/85" : "text-[#667085]"
                    }`}
                  >
                    {step.subtitle}
                  </p>
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
