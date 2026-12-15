"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, ShieldCheck, Trash2, UserCog } from "lucide-react";
import {
  getSuperAdminAdmins,
  inviteSuperAdmin,
  revokeAdminInvitation,
} from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert, Badge, Modal } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function AdminsManagementBody() {
  const { notify } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "super_admin">("admin");
  const [inviteReason, setInviteReason] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminAdmins();
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleInvite() {
    if (!inviteEmail.trim() || inviteReason.trim().length < 5 || !reauthPassword) {
      notify("warning", "Thiếu thông tin", "Điền email, lý do và xác thực lại mật khẩu Super Admin.");
      return;
    }
    setSubmitting(true);
    try {
      await inviteSuperAdmin({
        email: inviteEmail.trim(),
        target_role: inviteRole,
        reason: inviteReason.trim(),
        current_password: reauthPassword,
      });
      notify("success", "Đã tạo lời mời quản trị viên", `Lời mời ${inviteRole.toUpperCase()} gửi cho ${inviteEmail.trim()} đã được ghi Audit Log.`);
      setInviteOpen(false);
      setInviteEmail("");
      setInviteReason("");
      setReauthPassword("");
      await load();
    } catch (err) {
      notify("error", "Tạo lời mời thất bại", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <Alert tone="warning" title="Chính sách Bảo vệ Tài khoản SUPER_ADMIN">
        Hệ thống đang có <strong>{data?.active_superadmin_count ?? "—"}</strong> tài khoản <strong>SUPER_ADMIN</strong> hoạt động. Không thể tự nâng quyền, không thể đăng ký Super Admin công khai và hệ thống tự động chặn khóa/xóa tài khoản Super Admin cuối cùng.
      </Alert>

      {error && <Alert tone="danger">{error}</Alert>}

      {/* Active Admin Accounts */}
      <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
          <div className="flex items-center gap-2">
            <UserCog className="h-4 w-4 text-[#DC2626]" />
            <h2 className="text-[16px] font-bold text-[#0F172A]">Danh sách Tài khoản Quản trị ({data?.admins?.length || 0})</h2>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
              Làm mới
            </Button>
            <Button variant="primary" size="sm" onClick={() => setInviteOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
              Mời Quản trị viên
            </Button>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3.5 py-2.5">Quản trị viên</th>
                <th className="px-3 py-2.5">Role</th>
                <th className="px-3 py-2.5">MFA 2FA</th>
                <th className="px-3 py-2.5">Trạng thái</th>
                <th className="px-3 py-2.5">Phiên quản trị</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.admins || []).map((a: any) => (
                <tr key={a.id}>
                  <td className="px-3.5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#0F172A]">{a.full_name}</span>
                      {a.is_self && <Badge tone="brand">Bạn</Badge>}
                    </div>
                    <p className="text-[12px] text-[#64748B]">{a.email}</p>
                  </td>
                  <td className="px-3 py-3">
                    <Badge tone={a.role === "super_admin" ? "brand" : "info"}>
                      {String(a.role).toUpperCase()}
                    </Badge>
                  </td>
                  <td className="px-3 py-3">
                    <Badge tone={a.mfa_enabled ? "success" : "warning"} dot>
                      {a.mfa_enabled ? "MFA Bật" : "Chưa bật MFA"}
                    </Badge>
                  </td>
                  <td className="px-3 py-3">
                    <Badge tone={a.status === "active" ? "success" : "danger"} dot>
                      {a.status}
                    </Badge>
                  </td>
                  <td className="tabular-nums px-3 py-3 font-semibold text-[#334155]">
                    {a.active_admin_sessions} phiên hoạt động
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Invitations History */}
      <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
          <h2 className="text-[15.5px] font-bold text-[#0F172A]">Lời mời Quản trị ({data?.invitations?.length || 0})</h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Mã lời mời</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Quyền mời</th>
                <th className="px-3 py-2">Lý do</th>
                <th className="px-3 py-2">Trạng thái</th>
                <th className="px-3 py-2 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.invitations || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-[#64748B]">Chưa có lời mời quản trị viên nào.</td>
                </tr>
              ) : (
                data.invitations.map((inv: any) => (
                  <tr key={inv.id}>
                    <td className="px-3 py-2.5 font-mono font-bold">{inv.id}</td>
                    <td className="px-3 py-2.5 font-medium">{inv.email}</td>
                    <td className="px-3 py-2.5"><Badge tone="brand">{String(inv.target_role).toUpperCase()}</Badge></td>
                    <td className="px-3 py-2.5 text-[#475569]">{inv.reason}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={inv.status === "pending" ? "warning" : inv.status === "accepted" ? "success" : "neutral"}>
                        {inv.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {inv.status === "pending" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-[#DC2626]"
                          leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={async () => {
                            try {
                              await revokeAdminInvitation(inv.id);
                              notify("success", "Đã thu hồi lời mời quản trị");
                              load();
                            } catch (err) {
                              notify("error", "Thu hồi lời mời thất bại", (err as Error).message);
                            }
                          }}
                        >
                          Thu hồi
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Mời Tài khoản Quản trị Mới"
        subtitle="Yêu cầu xác thực lại mật khẩu Super Admin và ghi Audit Log bất biến."
      >
        <div className="space-y-3.5">
          <Input label="Email quản trị viên" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="ops.admin@company.vn" />
          <div>
            <label className="mb-1.5 block text-[13.5px] font-semibold text-[#344054]">Quyền cấp phát</label>
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as any)} className="h-11 w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]">
              <option value="admin">ADMIN (Phạm vi giới hạn)</option>
              <option value="super_admin">SUPER_ADMIN (Toàn quyền nền tảng)</option>
            </select>
          </div>
          <Input label="Lý do cấp quyền (Audit Log)" value={inviteReason} onChange={(e) => setInviteReason(e.target.value)} placeholder="VD: Bổ sung quản trị vận hành hệ thống" />
          <PasswordInput label="Xác thực lại mật khẩu Super Admin" value={reauthPassword} onChange={(e) => setReauthPassword(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setInviteOpen(false)}>Hủy</Button>
            <Button variant="primary" loading={submitting} onClick={handleInvite}>Tạo lời mời</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function SuperAdminAdminsSettingsPage() {
  return (
    <SuperAdminShell
      title="Quản lý Tài khoản Super Admin"
      subtitle="Quy trình mời quản trị viên, xác thực lại và bảo vệ Super Admin cuối cùng"
      breadcrumbs={[{ label: "Cấu hình", href: "/superadmin/settings" }, { label: "Quản lý Super Admin" }]}
    >
      {() => <AdminsManagementBody />}
    </SuperAdminShell>
  );
}
