"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] p-6">
      <div role="alert" className="cfg-card max-w-md p-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#DC2626]">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-[18px] font-bold text-[#101828]">Giao diện gặp sự cố tạm thời</h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[#475467]">
          {error.message || "Đã xảy ra lỗi không mong muốn khi hiển thị màn hình. Vui lòng thử tải lại."}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-5 inline-flex items-center gap-2 rounded-[10px] bg-[#D71920] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#BE151C]"
        >
          <RefreshCw className="h-4 w-4" />
          Tải lại hệ thống
        </button>
      </div>
    </div>
  );
}
