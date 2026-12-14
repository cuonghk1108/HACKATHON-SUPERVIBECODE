"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Eye,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MailCheck,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  changeUserRoleBySuperAdmin,
  getSuperAdminUserDetail,
  listSuperAdminUsers,
  userActionWithReason,
} from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Alert, Badge, Modal } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function UsersContent() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [q, setQ] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState(searchParams.get("status") || "all");
  const [verified, setVerified] = useState("all");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Detail Drawer
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Action Modal (mandatory reason + confirmation)
  const [pendingAction, setPendingAction] = useState<{
    userId: string;
    userName: string;
    kind: "lock" | "unlock" | "soft-delete" | "revoke-sessions" | "require-verification" | "change-role";
    currentRole?: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [targetRole, setTargetRole] = useState("user");
  const [reauthPassword, setReauthPassword] = useState("");
  const [runningAction, setRunningAction] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await listSuperAdminUsers({ q, role, status, verified, sort, page, page_size: 15 });
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q, role, status, verified, sort, page]);

  useEffect(() => {
    load();
  }, [load]);

  async function openDetail(userId: string) {
    setDetailUserId(userId);
    setLoadingDetail(true);
    try {
      const d = await getSuperAdminUserDetail(userId);
      setDetail(d);
    } catch (err) {
      notify("error", "Không tải được chi tiết người dùng", (err as Error).message);
      setDetailUserId(null);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function executePendingAction() {
    if (!pendingAction) return;
    if (actionReason.trim().length < 5) {
      notify("warning", "Thiếu lý do thực hiện", "Vui lòng nhập lý do tối thiểu 5 ký tự để ghi Audit Log.");
      return;
    }
    setRunningAction(true);
    try {
      if (pendingAction.kind === "change-role") {
        await changeUserRoleBySuperAdmin(pendingAction.userId, {
          role: targetRole,
          reason: actionReason.trim(),
          current_password: reauthPassword || undefined,
        });
        notify("success", "Đã cập nhật quyền người dùng", `Role mới: ${targetRole.toUpperCase()}`);
      } else {
        await userActionWithReason(pendingAction.userId, pendingAction.kind, actionReason.trim());
        notify("success", "Đã thực thi thao tác quản trị", "Sự kiện đã được ghi vào Audit Log bất biến.");
      }
      setPendingAction(null);
      setActionReason("");
      setReauthPassword("");
      await load();
      if (detailUserId === pendingAction.userId) {
        openDetail(pendingAction.userId);
      }
    } catch (err) {
      notify("error", "Thao tác bị từ chối", (err as Error).message);
    } finally {
      setRunningAction(false);
    }
  }

  const users = data?.users || [];
  const pag = data?.pagination;

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-[14px] border border-[#E2E8F0] bg-white p-3.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm theo User ID, họ tên hoặc email..."
            className="h-9 w-full rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-[13px] focus:border-[#DC2626] focus:bg-white focus:outline-none"
          />
        </div>
        <select
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px] font-medium"
        >
          <option value="all">Tất cả Role</option>
          <option value="super_admin">SUPER_ADMIN</option>
          <option value="admin">ADMIN</option>
          <option value="accountant">ACCOUNTANT</option>
          <option value="user">USER</option>
        </select>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px] font-medium"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="active">Đang hoạt động</option>
          <option value="locked">Bị khóa</option>
          <option value="disabled">Vô hiệu hóa / Soft-deleted</option>
          <option value="pending_approval">Chờ phê duyệt</option>
        </select>
        <select
          value={verified}
          onChange={(e) => {
            setVerified(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px] font-medium"
        >
          <option value="all">Mọi xác minh</option>
          <option value="verified">Đã xác minh Email</option>
          <option value="unverified">Chưa xác minh Email</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="h-9 rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px] font-medium"
        >
          <option value="newest">Mới nhất</option>
          <option value="oldest">Cũ nhất</option>
          <option value="last_login">Đăng nhập gần nhất</option>
          <option value="name">Tên A–Z</option>
        </select>
        <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
          Tải lại
        </Button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {/* Server-Paginated Users Table */}
      <div className="overflow-hidden rounded-[16px] border border-[#E2E8F0] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Người dùng</th>
                <th className="px-3 py-3">Role</th>
                <th className="px-3 py-3">Trạng thái</th>
                <th className="px-3 py-3">Tổ chức / Gói</th>
                <th className="px-3 py-3">Đăng ký / Đăng nhập</th>
                <th className="px-4 py-3 text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                    <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#DC2626]" />
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                    Không tìm thấy tài khoản nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                users.map((u: any) => (
                  <tr key={u.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3">
                      <p className="font-bold text-[#0F172A]">{u.full_name}</p>
                      <p className="text-[12px] text-[#64748B]">{u.email || "Chưa có email"}</p>
                      <p className="font-mono text-[10.5px] text-[#94A3B8]">{u.id}</p>
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={u.role === "super_admin" ? "brand" : u.role === "admin" ? "info" : "neutral"}>
                        {String(u.role).toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1 items-start">
                        <Badge
                          tone={u.status === "active" ? "success" : u.status === "locked" ? "danger" : "warning"}
                          dot
                        >
                          {u.status === "active" ? "Hoạt động" : u.status === "locked" ? "Bị khóa" : u.status}
                        </Badge>
                        <span className="text-[11px] text-[#64748B]">
                          {u.email_verified ? "✓ Đã xác minh" : "Chưa xác minh"} · {u.active_sessions} phiên
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[12px] text-[#334155]">
                      <p className="font-medium">{u.org_name || "Cá nhân"}</p>
                      <p className="text-[11px] text-[#64748B]">
                        Gói: {u.plan_code || "starter"} {u.bank_short_name ? `· QR ${u.bank_short_name}` : ""}
                      </p>
                    </td>
                    <td className="tabular-nums px-3 py-3 text-[12px] text-[#475569]">
                      <p>Tạo: {fmtDt(u.created_at)}</p>
                      <p className="text-[11px] text-[#64748B]">Login: {fmtDt(u.last_login_at)}</p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => openDetail(u.id)}>
                          Chi tiết
                        </Button>
                        {u.role !== "super_admin" && (
                          <Link
                            href={`/superadmin/users/${encodeURIComponent(u.id)}/impersonate`}
                            title="Xem giao diện người dùng (Read-only)"
                            className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#E2E8F0] bg-white px-2.5 text-[12px] font-semibold text-[#334155] hover:border-[#FECACA] hover:text-[#DC2626]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Xem UI
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {pag && (
          <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-[12.5px] text-[#64748B]">
            <span>
              Tổng <strong className="text-[#0F172A]">{pag.total}</strong> người dùng · Trang{" "}
              <strong className="text-[#0F172A]">{pag.page}</strong> / {pag.total_pages}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Trước
              </Button>
              <Button variant="outline" size="sm" disabled={page >= pag.total_pages} onClick={() => setPage((p) => p + 1)}>
                Sau
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* User Detail Slide-over Drawer */}
      {detailUserId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết người dùng"
          className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/45 backdrop-blur-[1px]"
        >
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
              <div>
                <h2 className="text-[16px] font-bold text-[#0F172A]">Hồ sơ Quản trị Người dùng</h2>
                <p className="font-mono text-[11.5px] text-[#64748B]">{detailUserId}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailUserId(null)}
                className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {loadingDetail || !detail ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-7 w-7 animate-spin text-[#DC2626]" />
                </div>
              ) : (
                <>
                  <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[16px] font-bold text-[#0F172A]">{detail.user.full_name}</p>
                        <p className="text-[13px] text-[#64748B]">{detail.user.email || "Chưa có email"}</p>
                      </div>
                      <Badge tone={detail.user.status === "active" ? "success" : "danger"} dot>
                        {detail.user.status}
                      </Badge>
                    </div>
                    {detail.bank_account_masked && (
                      <p className="mt-2 text-[12px] text-[#334155]">
                        VietQR: <strong>{detail.bank_account_masked.bank_short_name}</strong> ·{" "}
                        <code className="font-mono">{detail.bank_account_masked.account_masked}</code> ({detail.bank_account_masked.account_name})
                      </p>
                    )}
                  </div>

                  {/* Sensitive Admin Actions */}
                  <div className="space-y-2">
                    <p className="text-[12px] font-bold uppercase tracking-wide text-[#64748B]">Thao tác Quản trị (Có Audit Log)</p>
                    <div className="flex flex-wrap gap-2">
                      {detail.user.status === "active" ? (
                        <Button
                          variant="danger"
                          size="sm"
                          leftIcon={<Lock className="h-3.5 w-3.5" />}
                          onClick={() =>
                            setPendingAction({ userId: detail.user.id, userName: detail.user.full_name, kind: "lock" })
                          }
                        >
                          Khóa tài khoản
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          leftIcon={<Unlock className="h-3.5 w-3.5" />}
                          onClick={() =>
                            setPendingAction({ userId: detail.user.id, userName: detail.user.full_name, kind: "unlock" })
                          }
                        >
                          Mở khóa / Khôi phục
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<LogOut className="h-3.5 w-3.5" />}
                        onClick={() =>
                          setPendingAction({ userId: detail.user.id, userName: detail.user.full_name, kind: "revoke-sessions" })
                        }
                      >
                        Thu hồi phiên
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<MailCheck className="h-3.5 w-3.5" />}
                        onClick={() =>
                          setPendingAction({
                            userId: detail.user.id,
                            userName: detail.user.full_name,
                            kind: "require-verification",
                          })
                        }
                      >
                        Yêu cầu xác minh lại
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<Shield className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setTargetRole(detail.user.role);
                          setPendingAction({
                            userId: detail.user.id,
                            userName: detail.user.full_name,
                            kind: "change-role",
                            currentRole: detail.user.role,
                          });
                        }}
                      >
                        Đổi Role
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-[#DC2626]"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() =>
                          setPendingAction({ userId: detail.user.id, userName: detail.user.full_name, kind: "soft-delete" })
                        }
                      >
                        Soft Delete
                      </Button>
                    </div>
                  </div>

                  {/* Security Events */}
                  <div>
                    <h3 className="text-[13.5px] font-bold text-[#0F172A]">Lịch sử bảo mật ({detail.security_events.length})</h3>
                    <ul className="mt-2 space-y-1.5 text-[12px]">
                      {detail.security_events.slice(0, 8).map((ev: any) => (
                        <li key={ev.id} className="rounded-[9px] border border-[#E2E8F0] p-2.5">
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-[#0F172A]">{ev.description}</span>
                            <span className="tabular-nums shrink-0 text-[11px] text-[#64748B]">{fmtDt(ev.created_at)}</span>
                          </div>
                          <p className="font-mono text-[10.5px] text-[#64748B]">{ev.event_type} · IP {ev.ip_address || "—"}</p>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Audit History */}
                  <div>
                    <h3 className="text-[13.5px] font-bold text-[#0F172A]">Lịch sử thay đổi quyền &amp; quản trị ({detail.audit_history.length})</h3>
                    <ul className="mt-2 space-y-1.5 text-[12px]">
                      {detail.audit_history.length === 0 ? (
                        <p className="text-[#64748B]">Chưa có thao tác quản trị nào lên tài khoản này.</p>
                      ) : (
                        detail.audit_history.map((a: any) => (
                          <li key={a.event_id} className="rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                            <div className="flex justify-between">
                              <span className="font-bold text-[#991B1B]">{a.action}</span>
                              <span className="tabular-nums text-[11px] text-[#64748B]">{fmtDt(a.created_at)}</span>
                            </div>
                            <p className="mt-0.5 text-[#334155]">Lý do: {a.reason || "—"}</p>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation + Mandatory Reason Modal */}
      <Modal
        open={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        title={`Xác nhận thao tác: ${pendingAction?.kind || ""}`}
        subtitle={`Đối tượng: ${pendingAction?.userName || ""} (${pendingAction?.userId || ""}). Thao tác sẽ được ghi vĩnh viễn vào Audit Log.`}
      >
        <div className="space-y-3.5">
          {pendingAction?.kind === "change-role" && (
            <>
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[#334155]">Quyền mới (Role)</label>
                <select
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="h-10 w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]"
                >
                  <option value="user">USER</option>
                  <option value="accountant">ACCOUNTANT</option>
                  <option value="admin">ADMIN</option>
                  <option value="super_admin">SUPER_ADMIN</option>
                </select>
              </div>
              {(targetRole === "super_admin" || pendingAction.currentRole === "super_admin") && (
                <div>
                  <label className="mb-1 block text-[12.5px] font-semibold text-[#991B1B]">
                    <KeyRound className="mr-1 inline h-3.5 w-3.5" />
                    Xác thực lại mật khẩu Super Admin (bắt buộc cho quyền SUPER_ADMIN)
                  </label>
                  <input
                    type="password"
                    value={reauthPassword}
                    onChange={(e) => setReauthPassword(e.target.value)}
                    placeholder="Nhập mật khẩu Super Admin hiện tại"
                    className="h-10 w-full rounded-[10px] border border-[#FECACA] px-3 text-[13.5px]"
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label className="mb-1 block text-[12.5px] font-semibold text-[#334155]">
              Lý do thực hiện (bắt buộc, tối thiểu 5 ký tự)
            </label>
            <textarea
              rows={3}
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="VD: Phát hiện truy cập bất thường theo yêu cầu kiểm toán nội bộ..."
              className="w-full rounded-[10px] border border-[#D0D5DD] p-3 text-[13px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setPendingAction(null)} disabled={runningAction}>
              Hủy bỏ
            </Button>
            <Button variant="danger" loading={runningAction} onClick={executePendingAction}>
              Xác nhận thực thi
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function SuperAdminUsersPage() {
  return (
    <SuperAdminShell
      title="Quản lý Người dùng Toàn hệ thống"
      subtitle="Tìm kiếm, lọc, phân trang máy chủ, khóa/mở khóa, thu hồi phiên và Impersonation có kiểm toán"
      breadcrumbs={[{ label: "Người dùng" }]}
    >
      {() => (
        <Suspense fallback={<Loader2 className="h-6 w-6 animate-spin text-[#DC2626]" />}>
          <UsersContent />
        </Suspense>
      )}
    </SuperAdminShell>
  );
}
