"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, Check, Copy, Info, Loader2, MessageSquareShare, Send, X } from "lucide-react";
import { dmy, vnd } from "@/lib/format";
import { sendZaloCsMessage } from "@/lib/auth";
import { useToast } from "@/components/ui/ToastProvider";

export type ZaloReminderTarget = {
  recipient: string;
  invoiceId: string;
  amountVnd: number;
  expectedOn: string | null;
  kind: "remind_due" | "ask_date";
};

type ZaloReminderDialogProps = {
  target: ZaloReminderTarget | null;
  zaloOaConnected: boolean;
  onConnectOa: () => Promise<void>;
  onClose: () => void;
};

function buildTemplate(target: ZaloReminderTarget): string {
  if (target.kind === "ask_date") {
    return (
      `Chào ${target.recipient.split("·")[0].trim()},\n` +
      `Bên em xin phép xác nhận lại lịch thanh toán phần còn lại ${vnd(target.amountVnd)} của hóa đơn ${target.invoiceId} (chị có hẹn "tuần sau").\n` +
      `Chị cho em xin ngày chuyển khoản dự kiến cụ thể để bên em sắp xếp kế hoạch nhập nguyên liệu cà phê nhé. Em cảm ơn chị nhiều ạ!`
    );
  }
  return (
    `Chào ${target.recipient.split("·")[0].trim()},\n` +
    `Em xin phép nhắc lịch thanh toán đợt 1 hóa đơn ${target.invoiceId} số tiền ${vnd(target.amountVnd)} theo lịch hẹn ngày ${dmy(target.expectedOn)}.\n` +
    `Chị chuyển khoản theo mã đối soát DEMO-QR-001 giúp em để hệ thống tự động gạch nợ nhanh nhất nhé. Em cảm ơn chị nhiều ạ!`
  );
}

export function ZaloReminderDialog({ target, zaloOaConnected, onConnectOa, onClose }: ZaloReminderDialogProps) {
  const { notify } = useToast();
  const [content, setContent] = useState("");
  const [copied, setCopied] = useState(false);
  const [zaloUserId, setZaloUserId] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (target) {
      setContent(buildTemplate(target));
      setCopied(false);
      setSending(false);
    }
  }, [target]);

  useEffect(() => {
    if (!target) return;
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
  }, [target, onClose]);

  if (!target || typeof document === "undefined") return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      notify("success", "Đã sao chép nội dung – Sẵn sàng gửi qua Zalo.");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      notify("error", "Không thể truy cập Clipboard", "Vui lòng bôi đen nội dung trong ô và nhấn Ctrl+C.");
    }
  }

  async function handleSendDirect() {
    if (!zaloUserId.trim()) {
      notify("warning", "Thiếu Zalo User ID người nhận", "Nhập Zalo user_id khách hàng đã quan tâm OA để gửi trực tiếp.");
      return;
    }
    setSending(true);
    try {
      const res = await sendZaloCsMessage(zaloUserId.trim(), content);
      notify(
        "success",
        "Đã gửi tin nhắn trực tiếp qua Zalo OA v3.0",
        res.data?.message_id ? `Mã tin nhắn: ${res.data.message_id}` : "Zalo OA xác nhận gửi thành công.",
      );
      onClose();
    } catch (err) {
      notify("error", "Gửi tin Zalo OA thất bại", (err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zalo-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#101828]/45 p-4 backdrop-blur-[1px]"
    >
      <div className="my-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#EAECF0] bg-white p-5 shadow-[0_14px_38px_rgba(32,33,36,0.22)]">
        <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFF5F5] text-[#D71920]">
              <MessageSquareShare className="h-5 w-5" />
            </div>
            <div>
              <h2 id="zalo-dialog-title" className="text-[16px] font-bold text-[#101828]">
                {target.kind === "ask_date" ? "Soạn tin Zalo hỏi ngày thanh toán" : "Nhắc nợ Zalo 1-Click"}
              </h2>
              <p className="text-[12px] text-[#475467]">Kiểm tra và chỉnh sửa nội dung trước khi sao chép gửi qua Zalo</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại nhắc nợ Zalo"
            className="rounded-lg p-1 text-[#475467] hover:bg-[#F2F4F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Structured Info Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3 text-[12px]">
          <div>
            <span className="text-[#475467]">Người nhận</span>
            <p className="font-semibold text-[#101828]">{target.recipient}</p>
          </div>
          <div>
            <span className="text-[#475467]">Mã hóa đơn</span>
            <p className="font-mono font-bold text-[#A90F16]">{target.invoiceId}</p>
          </div>
          <div>
            <span className="text-[#475467]">Số tiền cần thu</span>
            <p className="tabular-nums font-bold text-[#101828]">{vnd(target.amountVnd)}</p>
          </div>
          <div>
            <span className="text-[#475467]">Ngày hẹn</span>
            <p className={`font-semibold ${target.expectedOn ? "text-[#A90F16]" : "text-[#B45309]"}`}>
              {target.expectedOn ? dmy(target.expectedOn) : "Chưa xác định"}
            </p>
          </div>
        </div>

        {/* Editable Message Content */}
        <div className="mt-4">
          <label className="block text-[12px] font-semibold text-[#101828]">
            Nội dung tin nhắn (có thể chỉnh sửa)
            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#EAECF0] bg-white p-3 text-[13px] leading-relaxed text-[#101828] focus:border-[#D71920]"
            />
          </label>
        </div>

        {/* Live Zalo OA Direct Send or Connect Prompt */}
        {zaloOaConnected ? (
          <div className="mt-3 rounded-xl border border-[#D71920]/30 bg-[#FFF5F5] p-3">
            <p className="text-[12px] font-bold text-[#BE151C]">Gửi trực tiếp qua Zalo OA v3.0 (Đã kết nối)</p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={zaloUserId}
                onChange={(e) => setZaloUserId(e.target.value)}
                placeholder="Nhập Zalo user_id khách hàng (VD: 2468458835296117922)"
                className="flex-1 rounded-lg border border-[#EAECF0] bg-white px-2.5 py-1.5 font-mono text-[12px]"
              />
              <button
                type="button"
                disabled={sending || !zaloUserId.trim() || !content.trim()}
                onClick={handleSendDirect}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#D71920] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#BE151C] disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Gửi qua OA
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-[#FFF5F5] bg-[#F9FAFB] px-3 py-2 text-[11px] text-[#475467]">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D71920]" />
              <span>
                Nút <strong>Sao chép</strong> chỉ đưa nội dung vào clipboard. Nếu muốn gửi trực tiếp từ hệ thống, hãy cấp quyền Zalo OA.
              </span>
            </div>
            <button
              type="button"
              onClick={onConnectOa}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D71920]/35 bg-white px-2 py-1 text-[11px] font-semibold text-[#D71920] hover:bg-[#FFF5F5]"
            >
              <Building2 className="h-3 w-3" />
              Kết nối OA
            </button>
          </div>
        )}

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#EAECF0] bg-white px-4 py-2 text-[13px] font-medium text-[#475467] hover:bg-[#F9FAFB]"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#D71920] px-4 py-2 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#A90F16]"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Đã sao chép!" : "Sao chép nội dung Zalo"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
