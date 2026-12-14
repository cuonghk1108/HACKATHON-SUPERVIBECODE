"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  CheckCircle2,
  KeyRound,
  Laptop,
  Link2,
  Loader2,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlink,
} from "lucide-react";
import {
  getAuthMe,
  getSecurityEvents,
  getUserSessions,
  logoutAllDevices,
  revokeUserSession,
  startGoogleAccountLink,
  unlinkGoogleConnection,
  type EnterpriseUser,
  type GooglePublicStatus,
  type SecurityEventRecord,
  type SessionRecord,
} from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { Button, GoogleMark } from "@/components/ui/Button";
import { Alert, Badge, EmptyState, Modal } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function fmtDateTime(iso: string | null | undefined): string {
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

const METHOD_LABEL: Record<string, string> = {
  google: "Google OAuth 2.0",
  password: "Email & Mật khẩu",
  zalo: "Zalo OAuth v4",
};

function SecurityCenterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const linkedParam = searchParams.get("linked");
  const errorParam = searchParams.get("error");

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<EnterpriseUser | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GooglePublicStatus | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [events, setEvents] = useState<SecurityEventRecord[]>([]);

  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [unlinkingGoogle, setUnlinkingGoogle] = useState(false);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [logoutAllModalOpen, setLogoutAllModalOpen] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const [bannerError, setBannerError] = useState(errorParam || "");

  const loadAll = useCallback(async () => {
    const me = await getAuthMe();
    if (!me.authenticated || !me.user) {
      router.replace("/login");
      return;
    }
    setUser(me.user);
    setGoogleStatus(me.google);

    const [sessRes, evRes] = await Promise.all([
      getUserSessions().catch(() => ({ sessions: [] })),
      getSecurityEvents(40).catch(() => ({ events: [] })),
    ]);
    setSessions(sessRes.sessions);
    setEvents(evRes.events);
    setLoading(false);
  }, [router]);

  useEffect(() => {
    loadAll().catch(() => router.replace("/login"));
  }, [loadAll, router]);

  useEffect(() => {
    if (linkedParam === "google") {
      notify("success", "Liên kết Google thành công", "Bạn có thể đăng nhập nhanh bằng tài khoản Google từ lần sau.");
    }
  }, [linkedParam, notify]);

  async function handleLinkGoogle() {
    if (linkingGoogle) return;
    setBannerError("");
    setLinkingGoogle(true);
    try {
      const { authorize_url } = await startGoogleAccountLink();
      window.location.assign(authorize_url);
    } catch (err) {
      setBannerError((err as Error).message);
      setLinkingGoogle(false);
    }
  }

  async function handleConfirmUnlinkGoogle() {
    setUnlinkingGoogle(true);
    setBannerError("");
    try {
      const res = await unlinkGoogleConnection();
      setUser(res.user);
      setUnlinkModalOpen(false);
      notify("success", "Đã hủy liên kết Google", "Phương thức đăng nhập Google đã được gỡ khỏi tài khoản.");
      await loadAll();
    } catch (err) {
      setBannerError((err as Error).message);
      setUnlinkModalOpen(false);
    } finally {
      setUnlinkingGoogle(false);
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setRevokingId(sessionId);
    try {
      const res = await revokeUserSession(sessionId);
      if (res.revoked_self) {
        router.replace("/login");
        return;
      }
      notify("success", "Đã thu hồi phiên đăng nhập", "Thiết bị đó sẽ phải đăng nhập lại.");
      await loadAll();
    } catch (err) {
      notify("error", "Không thể thu hồi phiên", (err as Error).message);
    } finally {
      setRevokingId(null);
    }
  }

  async function handleLogoutAll(keepCurrent: boolean) {
    setLoggingOutAll(true);
    try {
      const res = await logoutAllDevices(keepCurrent);
      setLogoutAllModalOpen(false);
      if (res.signed_out_current) {
        router.replace("/login");
        return;
      }
      notify("success", "Đã đăng xuất các thiết bị khác", `Đã thu hồi ${res.revoked_count} phiên đang hoạt động.`);
      await loadAll();
    } catch (err) {
      notify("error", "Thao tác thất bại", (err as Error).message);
    } finally {
      setLoggingOutAll(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
        <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
      </div>
    );
  }

  const googleConn = user.connections?.google;
  const zaloConn = user.connections?.zalo;
  const emailConn = user.connections?.email_password;

  const validMethodsCount =
    (user.has_password ? 1 : 0) + (googleConn?.connected ? 1 : 0) + (zaloConn?.connected ? 1 : 0);
  const canUnlinkGoogle = Boolean(googleConn?.connected) && validMethodsCount > 1;
  const activeSessions = sessions.filter((s) => s.status === "active");

  return (
    <AppShell
      user={user}
      pageTitle="Trung tâm Bảo mật"
      breadcrumbs={[{ label: "CashFlow Guard AI", href: "/dashboard" }, { label: "Tài khoản & Bảo mật" }]}
    >
      <div className="mx-auto max-w-5xl space-y-6">
        {bannerError && (
          <Alert tone="danger" title="Thông báo bảo mật">
            {bannerError}
          </Alert>
        )}

        {/* Section 1: Account Connections */}
        <section className="cfg-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-[#D71920]" />
                <h2 className="text-[17px] font-bold text-[#101828]">Phương thức đăng nhập &amp; Liên kết tài khoản</h2>
              </div>
              <p className="mt-1 text-[13px] text-[#667085]">
                Hệ thống không tự động gộp tài khoản trùng email và luôn yêu cầu giữ lại ít nhất 1 phương thức xác thực hợp lệ.
              </p>
            </div>
            <Badge tone="neutral">{validMethodsCount} phương thức hoạt động</Badge>
          </div>

          <div className="mt-4 divide-y divide-[#F2F4F7]">
            {/* Google OAuth 2.0 Connection */}
            <div className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#EAECF0] bg-white">
                  <GoogleMark className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-[#101828]">Google OAuth 2.0</h3>
                    {googleConn?.connected ? (
                      <Badge tone="success" dot>
                        Đã liên kết
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Chưa liên kết</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#475467]">
                    {googleConn?.connected
                      ? `${googleConn.email || googleConn.name || "Tài khoản Google"} · Liên kết lúc ${fmtDateTime(googleConn.linked_at)}`
                      : "Liên kết tài khoản Google đã xác minh để đăng nhập nhanh bằng OpenID Connect (chỉ yêu cầu openid, email, profile)."}
                  </p>
                  {googleConn?.connected && !canUnlinkGoogle && (
                    <p className="mt-1 text-[12px] font-medium text-[#D97706]">
                      Đây là phương thức đăng nhập duy nhất — hãy{" "}
                      <Link href="/profile" className="underline">
                        thiết lập mật khẩu
                      </Link>{" "}
                      trước khi hủy liên kết Google.
                    </p>
                  )}
                </div>
              </div>

              <div className="shrink-0">
                {googleConn?.connected ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canUnlinkGoogle}
                    onClick={() => setUnlinkModalOpen(true)}
                    leftIcon={<Unlink className="h-3.5 w-3.5" />}
                  >
                    Hủy liên kết
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={linkingGoogle}
                    disabled={!googleStatus?.configured}
                    onClick={handleLinkGoogle}
                    leftIcon={<GoogleMark className="h-4 w-4" />}
                  >
                    Liên kết Google
                  </Button>
                )}
              </div>
            </div>

            {/* Email & Password Connection */}
            <div className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#F2F4F7] text-[#344054]">
                  <Mail className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-[#101828]">Email &amp; Mật khẩu</h3>
                    {emailConn?.configured ? (
                      <Badge tone="success" dot>
                        Đã thiết lập mật khẩu
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Chưa đặt mật khẩu</Badge>
                    )}
                    {emailConn?.email && (
                      <Badge tone={emailConn.verified ? "info" : "warning"}>
                        {emailConn.verified ? "Email đã xác minh" : "Email chưa xác minh"}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#475467]">
                    {emailConn?.email || "Chưa có địa chỉ email gắn với mật khẩu nội bộ."}
                  </p>
                </div>
              </div>
              <div className="shrink-0">
                <Link
                  href="/profile"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#D0D5DD] bg-white px-3 text-[13px] font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {emailConn?.configured ? "Đổi mật khẩu" : "Thiết lập mật khẩu"}
                </Link>
              </div>
            </div>

            {/* Zalo OAuth Connection */}
            <div className="flex flex-col justify-between gap-4 pt-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#F2F4F7] text-[#344054]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-[#101828]">Zalo OAuth v4 &amp; Zalo OA</h3>
                    {zaloConn?.connected ? (
                      <Badge tone="success" dot>
                        Đã kết nối
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Chưa kết nối</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#475467]">
                    {zaloConn?.connected
                      ? `Tài khoản: ${zaloConn.name || zaloConn.zalo_id} · Liên kết lúc ${fmtDateTime(zaloConn.linked_at)}`
                      : "Hỗ trợ đăng nhập doanh nghiệp và gửi nhắc nợ công nợ CSKH qua Zalo Official Account."}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Active Sessions Management */}
        <section className="cfg-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-[#D71920]" />
                <h2 className="text-[17px] font-bold text-[#101828]">Phiên đăng nhập &amp; Thiết bị</h2>
              </div>
              <p className="mt-1 text-[13px] text-[#667085]">
                Đang có <strong className="text-[#101828]">{activeSessions.length}</strong> phiên hoạt động. Bạn có thể thu hồi từng thiết bị hoặc đăng xuất toàn bộ.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLogoutAllModalOpen(true)}
              leftIcon={<LogOut className="h-3.5 w-3.5 text-[#DC2626]" />}
            >
              Đăng xuất toàn bộ thiết bị
            </Button>
          </div>

          {sessions.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                icon={<Laptop className="h-5 w-5" />}
                title="Chưa có phiên nào được ghi nhận"
                description="Danh sách thiết bị sẽ xuất hiện sau khi bạn đăng nhập bằng Email hoặc Google."
              />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13.5px]">
                <thead className="border-b border-[#EAECF0] bg-[#F9FAFB] text-[11.5px] font-semibold uppercase tracking-wide text-[#667085]">
                  <tr>
                    <th className="px-3.5 py-2.5">Thiết bị &amp; Trình duyệt</th>
                    <th className="px-3.5 py-2.5">Phương thức</th>
                    <th className="px-3.5 py-2.5">Đăng nhập lúc</th>
                    <th className="px-3.5 py-2.5">Hoạt động gần nhất</th>
                    <th className="px-3.5 py-2.5">Trạng thái</th>
                    <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7]">
                  {sessions.map((s) => (
                    <tr key={s.session_id} className="hover:bg-[#FCFCFD]">
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#101828]">{s.device_label}</span>
                          {s.is_current && <Badge tone="brand">Phiên hiện tại</Badge>}
                        </div>
                        {s.ip_address && <p className="mt-0.5 font-mono text-[11px] text-[#667085]">IP: {s.ip_address}</p>}
                      </td>
                      <td className="px-3.5 py-3 text-[#475467]">{METHOD_LABEL[s.auth_method] || s.auth_method}</td>
                      <td className="tabular-nums px-3.5 py-3 text-[12.5px] text-[#475467]">{fmtDateTime(s.created_at)}</td>
                      <td className="tabular-nums px-3.5 py-3 text-[12.5px] text-[#475467]">{fmtDateTime(s.last_active_at)}</td>
                      <td className="px-3.5 py-3">
                        <Badge tone={s.status === "active" ? "success" : s.status === "revoked" ? "danger" : "neutral"} dot>
                          {s.status === "active" ? "Đang hoạt động" : s.status === "revoked" ? "Đã thu hồi" : "Hết hạn"}
                        </Badge>
                      </td>
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        {s.status === "active" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={revokingId === s.session_id}
                            onClick={() => handleRevokeSession(s.session_id)}
                            className="whitespace-nowrap text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                          >
                            Thu hồi
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Section 3: Security Activity Audit Log */}
        <section className="cfg-card p-6">
          <div className="flex items-center justify-between gap-2 border-b border-[#EAECF0] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#D71920]" />
                <h2 className="text-[17px] font-bold text-[#101828]">Nhật ký Hoạt động Bảo mật</h2>
              </div>
              <p className="mt-1 text-[13px] text-[#667085]">
                Ghi nhận các sự kiện đăng nhập, đăng xuất, liên kết Google, đổi mật khẩu và bảo vệ phiên (không lưu mật khẩu hay token).
              </p>
            </div>
            <Badge tone="neutral">{events.length} sự kiện gần đây</Badge>
          </div>

          {events.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="Chưa có nhật ký bảo mật"
                description="Các hoạt động xác thực và thay đổi bảo mật sẽ tự động hiển thị tại đây."
              />
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-[#F2F4F7]">
              {events.map((ev) => (
                <li key={ev.id} className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        ev.severity === "danger"
                          ? "bg-[#FEF2F2] text-[#DC2626]"
                          : ev.severity === "warning"
                            ? "bg-[#FFFBEB] text-[#D97706]"
                            : "bg-[#F0FDF4] text-[#16A34A]"
                      }`}
                    >
                      {ev.severity === "info" ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <ShieldAlert className="h-4 w-4" />
                      )}
                    </span>
                    <div>
                      <p className="text-[13.5px] font-medium text-[#101828]">{ev.description}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#667085]">
                        {ev.event_type}
                        {ev.ip_address ? ` · IP ${ev.ip_address}` : ""}
                      </p>
                    </div>
                  </div>
                  <span className="tabular-nums shrink-0 text-[12px] text-[#667085]">
                    {fmtDateTime(ev.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Confirm Unlink Google Modal */}
      <Modal
        open={unlinkModalOpen}
        onClose={() => setUnlinkModalOpen(false)}
        title="Xác nhận hủy liên kết Google"
        subtitle="Bạn sẽ không thể sử dụng nút 'Tiếp tục với Google' cho tài khoản này cho đến khi liên kết lại."
      >
        <div className="flex justify-end gap-2.5 pt-2">
          <Button variant="outline" onClick={() => setUnlinkModalOpen(false)} disabled={unlinkingGoogle}>
            Hủy bỏ
          </Button>
          <Button variant="danger" loading={unlinkingGoogle} onClick={handleConfirmUnlinkGoogle}>
            Xác nhận hủy liên kết
          </Button>
        </div>
      </Modal>

      {/* Confirm Logout All Devices Modal */}
      <Modal
        open={logoutAllModalOpen}
        onClose={() => setLogoutAllModalOpen(false)}
        title="Đăng xuất phiên trên thiết bị"
        subtitle="Chọn giữ lại phiên hiện tại hoặc đăng xuất hoàn toàn tất cả thiết bị."
      >
        <div className="flex flex-col gap-2.5">
          <Button variant="outline" fullWidth loading={loggingOutAll} onClick={() => handleLogoutAll(true)}>
            Chỉ đăng xuất các thiết bị khác (giữ phiên này)
          </Button>
          <Button variant="danger" fullWidth loading={loggingOutAll} onClick={() => handleLogoutAll(false)}>
            Đăng xuất toàn bộ tất cả thiết bị
          </Button>
          <Button variant="ghost" fullWidth onClick={() => setLogoutAllModalOpen(false)} disabled={loggingOutAll}>
            Đóng
          </Button>
        </div>
      </Modal>
    </AppShell>
  );
}

export default function SecurityPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
        </div>
      }
    >
      <SecurityCenterContent />
    </Suspense>
  );
}
