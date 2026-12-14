"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Eye, Loader2, LogOut, ShieldAlert } from "lucide-react";
import {
  endImpersonationSession,
  getImpersonationSnapshot,
  getSuperAdminUserDetail,
  startImpersonationSession,
} from "@/lib/superadmin";
import { vnd } from "@/lib/format";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Alert, Badge } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function ImpersonateWorkspace({ targetUserId }: { targetUserId: string }) {
  const router = useRouter();
  const { notify } = useToast();

  const [targetInfo, setTargetInfo] = useState<any>(null);
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState(15);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState("");

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<any>(null);

  useEffect(() => {
    getSuperAdminUserDetail(targetUserId)
      .then((res) => setTargetInfo(res.user))
      .catch((err) => setError((err as Error).message));
  }, [targetUserId]);

  async function handleStart() {
    setError("");
    if (reason.trim().length < 8) {
      setError("Vui lòng nhập lý do xem giao diện người dùng (tối thiểu 8 ký tự).");
      return;
    }
    setStarting(true);
    try {
      const started = await startImpersonationSession(targetUserId, {
        reason: reason.trim(),
        duration_minutes: duration,
      });
      setActiveSessionId(started.impersonation_id);
      const snap = await getImpersonationSnapshot(started.impersonation_id);
      setSnapshot(snap);
      notify("info", "Đã bắt đầu phiên Xem giao diện (Read-Only)", "Mọi thao tác ghi đều bị khóa và đã ghi Audit Log.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setStarting(false);
    }
  }

  async function handleEnd() {
    if (!activeSessionId) return;
    setEnding(true);
    try {
      await endImpersonationSession(activeSessionId);
      setActiveSessionId(null);
      setSnapshot(null);
      notify("success", "Đã kết thúc phiên Impersonation", "Nhật ký kết thúc đã được lưu vào Audit Log.");
      router.push("/superadmin/users");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnding(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link
        href="/superadmin/users"
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#64748B] hover:text-[#DC2626]"
      >
        <ArrowLeft className="h-4 w-4" />
        Quay lại danh sách người dùng
      </Link>

      {error && <Alert tone="danger">{error}</Alert>}

      {!snapshot ? (
        <div className="mx-auto max-w-xl rounded-[16px] border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#FEF2F2] text-[#DC2626]">
              <Eye className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-bold text-[#0F172A]">Xác nhận chế độ Xem giao diện Người dùng (Read-Only)</h2>
              <p className="text-[12.5px] text-[#64748B]">
                Chỉ hỗ trợ kiểm tra lỗi hiển thị. Không dùng mật khẩu người dùng, không tắt MFA và không cho phép sửa dữ liệu tài chính.
              </p>
            </div>
          </div>

          {targetInfo && (
            <div className="mt-4 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-[13px]">
              <p className="font-bold text-[#0F172A]">{targetInfo.full_name}</p>
              <p className="text-[#64748B]">
                {targetInfo.email || targetInfo.id} · Role: <strong>{String(targetInfo.role).toUpperCase()}</strong>
              </p>
            </div>
          )}

          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-[12.5px] font-semibold text-[#334155]">
                Lý do kiểm tra / xử lý sự cố (bắt buộc, ghi Audit Log)
              </label>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: Kiểm tra lỗi hiển thị báo cáo dòng tiền theo ticket CSKH #4812"
                className="w-full rounded-[10px] border border-[#D0D5DD] p-3 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12.5px] font-semibold text-[#334155]">Thời hạn phiên tối đa</label>
              <select
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="h-10 w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13px]"
              >
                <option value={10}>10 phút</option>
                <option value={15}>15 phút (Khuyến nghị)</option>
                <option value={30}>30 phút (Tối đa)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="primary" loading={starting} onClick={handleStart} leftIcon={<Eye className="h-4 w-4" />}>
                Bắt đầu phiên Xem giao diện (Read-Only)
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Always-visible Crimson Impersonation Warning Banner */}
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border-2 border-[#DC2626] bg-[#991B1B] px-5 py-3.5 text-white shadow-md"
          >
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#FDE68A]" />
              <div className="text-[13px]">
                <p className="font-bold">
                  CHẾ ĐỘ XEM GIAO DIỆN NGƯỜI DÙNG (READ-ONLY) · {snapshot.target_user?.full_name} ({snapshot.target_user?.email})
                </p>
                <p className="text-[12px] text-white/85">
                  Mã phiên: {snapshot.impersonation.id} · Lý do: {snapshot.impersonation.reason} · Mọi thao tác tài chính &amp; bảo mật đã bị khóa.
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              loading={ending}
              onClick={handleEnd}
              className="border-white bg-white text-[#991B1B] hover:bg-[#FEF2F2]"
              leftIcon={<LogOut className="h-4 w-4" />}
            >
              Kết thúc phiên Impersonation
            </Button>
          </div>

          {/* Read-Only User Experience Mirror */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-bold text-[#0F172A]">Trạng thái Tài khoản Người dùng</h3>
                <Badge tone="brand">Read-Only Mirror</Badge>
              </div>
              <div className="space-y-2 text-[13px]">
                <p>Họ tên: <strong>{snapshot.target_user?.full_name}</strong></p>
                <p>Email: <strong>{snapshot.target_user?.email || "—"}</strong></p>
                <p>Trạng thái: <Badge tone="success">{snapshot.target_user?.status}</Badge></p>
                <p>
                  Tài khoản VietQR:{" "}
                  {snapshot.bank_account_masked
                    ? `${snapshot.bank_account_masked.bank_short_name} (${snapshot.bank_account_masked.account_masked})`
                    : "Chưa khai báo"}
                </p>
                <p>Liên kết OAuth: {snapshot.providers.length ? snapshot.providers.map((p: any) => p.provider).join(", ") : "Chỉ Email/Mật khẩu"}</p>
              </div>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 lg:col-span-7 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                <h3 className="text-[15px] font-bold text-[#0F172A]">Ảnh chụp Không gian Tài chính (Chỉ xem)</h3>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Tiền mặt thực tế</p>
                  <p className="tabular-nums mt-1 text-[16px] font-bold text-[#0F172A]">
                    {vnd(snapshot.workspace_readonly.balance_vnd)}
                  </p>
                </div>
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Đáy dự báo 7 ngày</p>
                  <p className="tabular-nums mt-1 text-[16px] font-bold text-[#DC2626]">
                    {vnd(snapshot.workspace_readonly.minimum_vnd)}
                  </p>
                </div>
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Hóa đơn / Lời hẹn</p>
                  <p className="tabular-nums mt-1 text-[16px] font-bold text-[#0F172A]">
                    {snapshot.workspace_readonly.invoices_count} / {snapshot.workspace_readonly.promises_count}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SuperAdminImpersonatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <SuperAdminShell
      title="Impersonation · Xem giao diện Người dùng"
      subtitle="Phiên hỗ trợ chỉ đọc có giới hạn thời gian và nhật ký kiểm toán"
      breadcrumbs={[{ label: "Người dùng", href: "/superadmin/users" }, { label: "Impersonate" }]}
    >
      {() => <ImpersonateWorkspace targetUserId={id} />}
    </SuperAdminShell>
  );
}
