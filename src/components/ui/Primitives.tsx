"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type BadgeTone = "brand" | "neutral" | "success" | "warning" | "danger" | "info";

const BADGE_STYLES: Record<BadgeTone, string> = {
  brand: "bg-[#FFF5F5] text-[#A90F16] border-[#F8C9CC]",
  neutral: "bg-[#F2F4F7] text-[#344054] border-[#EAECF0]",
  success: "bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]",
  warning: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  danger: "bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]",
  info: "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]",
};

export function Badge({
  tone = "neutral",
  dot = false,
  className = "",
  children,
}: {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const dotColor: Record<BadgeTone, string> = {
    brand: "bg-[#D71920]",
    neutral: "bg-[#667085]",
    success: "bg-[#16A34A]",
    warning: "bg-[#D97706]",
    danger: "bg-[#DC2626]",
    info: "bg-[#2563EB]",
  };
  return (
    <span
      className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold leading-tight ${BADGE_STYLES[tone]} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotColor[tone]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Alert({
  tone = "info",
  title,
  children,
  className = "",
}: {
  tone?: "success" | "warning" | "danger" | "info";
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const styles = {
    success: {
      wrap: "border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D]",
      icon: "text-[#16A34A]",
      Icon: CheckCircle2,
    },
    warning: {
      wrap: "border-[#FDE68A] bg-[#FFFBEB] text-[#78350F]",
      icon: "text-[#D97706]",
      Icon: AlertTriangle,
    },
    danger: {
      wrap: "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]",
      icon: "text-[#DC2626]",
      Icon: AlertCircle,
    },
    info: {
      wrap: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]",
      icon: "text-[#2563EB]",
      Icon: Info,
    },
  }[tone];
  const Icon = styles.Icon;

  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-[12px] border p-3.5 text-[13px] leading-relaxed ${styles.wrap} ${className}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${styles.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-bold">{title}</p>}
        <div className={title ? "mt-0.5" : ""}>{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[16px] border border-dashed border-[#D0D5DD] bg-[#FCFCFD] px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F2F4F7] text-[#667085]">
        {icon}
      </div>
      <h3 className="mt-3.5 text-[15px] font-bold text-[#101828]">{title}</h3>
      <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-[#667085]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  maxWidth?: string;
}) {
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
      aria-label={title}
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#101828]/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`my-auto max-h-[90vh] w-full overflow-y-auto ${maxWidth} rounded-[18px] border border-[#EAECF0] bg-white p-6 shadow-[0_20px_44px_-8px_rgba(16,24,40,0.2)]`}>
        <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
          <div>
            <h2 className="text-[17px] font-bold text-[#101828]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[13px] text-[#667085]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-lg p-1.5 text-[#667085] transition hover:bg-[#F2F4F7] hover:text-[#101828] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
