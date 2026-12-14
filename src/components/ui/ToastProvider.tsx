"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";

export type ToastKind = "success" | "error" | "warning" | "info";

type ToastItem = {
  id: string;
  kind: ToastKind;
  title: string;
  description?: string;
};

type ToastContextValue = {
  notify: (kind: ToastKind, title: string, description?: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

const STYLES: Record<ToastKind, { border: string; bg: string; iconColor: string; Icon: typeof CheckCircle2 }> = {
  success: { border: "border-[#BBF7D0]", bg: "bg-white", iconColor: "text-[#16A34A]", Icon: CheckCircle2 },
  error: { border: "border-[#FECACA]", bg: "bg-white", iconColor: "text-[#DC2626]", Icon: XCircle },
  warning: { border: "border-[#FDE68A]", bg: "bg-white", iconColor: "text-[#D97706]", Icon: AlertTriangle },
  info: { border: "border-[#F8C9CC]", bg: "bg-white", iconColor: "text-[#D71920]", Icon: Info },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (kind: ToastKind, title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, kind, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4800);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
      >
        {toasts.map((t) => {
          const { border, bg, iconColor, Icon } = STYLES[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className={`pointer-events-auto flex items-start gap-3 rounded-[12px] border ${border} ${bg} p-3.5 shadow-[0_10px_24px_-4px_rgba(16,24,40,0.12)] transition-all`}
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold leading-snug text-[#101828]">{t.title}</p>
                {t.description && (
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#475467]">{t.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Đóng thông báo"
                className="rounded-md p-1 text-[#667085] transition hover:bg-[#F2F4F7] hover:text-[#101828] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
