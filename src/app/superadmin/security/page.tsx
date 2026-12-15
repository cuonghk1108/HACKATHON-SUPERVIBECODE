"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, KeyRound, Laptop, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import {
  blockIpAddress,
  disableSuperAdminMfa,
  enableSuperAdminMfa,
  getSuperAdminSecurity,
  revokeSuperAdminSession,
  setupSuperAdminMfa,
  unblockIpAddress,
  type SuperAdminProfile,
} from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert, Badge } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function SecurityBody({ admin }: { admin: SuperAdminProfile }) {
  const { notify } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // MFA Setup State
  const [mfaEnabled, setMfaEnabled] = useState(admin.mfa_enabled);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disablePw, setDisablePw] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  // Block IP State
  const [ipToBlock, setIpToBlock] = useState("");
  const [ipReason, setIpReason] = useState("");
  const [blockingIp, setBlockingIp] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminSecurity();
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

  async function handleStartMfaSetup() {
    setMfaBusy(true);
    try {
      const res = await setupSuperAdminMfa();
      setMfaSetup(res);
      setBackupCodes(null);
    } catch (err) {
      notify("error", "Không khởi tạo được MFA", (err as Error).message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleConfirmMfaEnable() {
    setMfaBusy(true);
    try {
      const res = await enableSuperAdminMfa(totpCode.trim());
      setMfaEnabled(true);
      setMfaSetup(null);
      setTotpCode("");
      setBackupCodes(res.backup_codes);
      notify("success", "Đã kích hoạt MFA TOTP cho Super Admin", "Hãy lưu trữ an toàn 8 mã dự phòng ngay bây giờ.");
    } catch (err) {
      notify("error", "Kích hoạt MFA thất bại", (err as Error).message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleDisableMfa() {
    setMfaBusy(true);
    try {
      await disableSuperAdminMfa({ current_password: disablePw, code: disableCode.trim() });
      setMfaEnabled(false);
      setDisablePw("");
      setDisableCode("");
      notify("warning", "Đã tắt MFA", "Khuyến nghị bật lại MFA ngay khi hoàn tất bảo trì.");
    } catch (err) {
      notify("error", "Không thể tắt MFA", (err as Error).message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleBlockIp() {
    if (!ipToBlock.trim() || ipReason.trim().length < 5) {
      notify("warning", "Thiếu thông tin", "Nhập địa chỉ IP và lý do chặn (tối thiểu 5 ký tự).");
      return;
    }
    setBlockingIp(true);
    try {
      await blockIpAddress({ ip_address: ipToBlock.trim(), reason: ipReason.trim(), hours: 24 });
      notify("success", `Đã chặn IP ${ipToBlock.trim()}`);
      setIpToBlock("");
      setIpReason("");
      await load();
    } catch (err) {
      notify("error", "Không thể chặn IP", (err as Error).message);
    } finally {
      setBlockingIp(false);
    }
  }

  return (
    <div className="space-y-5">
      {error && <Alert tone="danger">{error}</Alert>}

      {/* Section 1: Real TOTP MFA Management for Super Admin */}
      <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[11px] bg-[#FEF2F2] text-[#DC2626]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[16px] font-bold text-[#0F172A]">Xác thực 2 lớp Super Admin (RFC 6238 TOTP MFA)</h2>
                <Badge tone={mfaEnabled ? "success" : "warning"} dot>
                  {mfaEnabled ? "Đang bật MFA" : "Chưa bật MFA"}
                </Badge>
              </div>
              <p className="text-[12.5px] text-[#64748B]">
                Tương thích Google Authenticator, Microsoft Authenticator, Authy và 1Password.
              </p>
            </div>
          </div>
          {!mfaEnabled && !mfaSetup && (
            <Button variant="primary" size="sm" loading={mfaBusy} onClick={handleStartMfaSetup}>
              Thiết lập MFA 2FA ngay
            </Button>
          )}
        </div>

        {mfaSetup && (
          <div className="mt-4 space-y-3 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2]/40 p-4">
            <p className="text-[13px] font-bold text-[#991B1B]">Bước 1: Thêm khóa bí mật vào ứng dụng Authenticator</p>
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3 font-mono text-[13px]">
              <p className="text-[11px] font-sans text-[#64748B]">Secret Key (Base32):</p>
              <p className="mt-0.5 break-all font-bold text-[#0F172A]">{mfaSetup.secret}</p>
              <p className="mt-2 text-[11px] font-sans text-[#64748B]">OTPAuth URI:</p>
              <p className="mt-0.5 break-all text-[11px] text-[#475569]">{mfaSetup.otpauth_uri}</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-60">
                <Input
                  label="Bước 2: Nhập mã 6 số xác nhận"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                />
              </div>
              <Button variant="primary" loading={mfaBusy} onClick={handleConfirmMfaEnable}>
                Xác nhận bật MFA
              </Button>
            </div>
          </div>
        )}

        {backupCodes && (
          <Alert tone="warning" title="Lưu trữ ngay 8 mã dự phòng dùng một lần (chỉ hiển thị 1 lần)" className="mt-4">
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono text-[12.5px] font-bold">
              {backupCodes.map((c) => (
                <span key={c} className="rounded bg-white px-2.5 py-1 text-center border border-[#FDE68A]">
                  {c}
                </span>
              ))}
            </div>
          </Alert>
        )}

        {mfaEnabled && (
          <div className="mt-4 flex flex-wrap items-end gap-3 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
            <div className="w-60">
              <PasswordInput label="Mật khẩu hiện tại" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} />
            </div>
            <div className="w-48">
              <Input label="Mã TOTP 6 số" value={disableCode} onChange={(e) => setDisableCode(e.target.value)} placeholder="000000" />
            </div>
            <Button variant="outline" loading={mfaBusy} onClick={handleDisableMfa} className="text-[#DC2626]">
              Tắt MFA (Yêu cầu xác thực lại)
            </Button>
          </div>
        )}
      </section>

      {/* Section 2: Active Super Admin Sessions */}
      <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
          <div className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-[#DC2626]" />
            <h2 className="text-[15.5px] font-bold text-[#0F172A]">Phiên Quản trị Super Admin ({data?.admin_sessions?.length || 0})</h2>
          </div>
          <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
            Làm mới
          </Button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Super Admin &amp; Thiết bị</th>
                <th className="px-3 py-2">IP</th>
                <th className="px-3 py-2">MFA</th>
                <th className="px-3 py-2">Trạng thái</th>
                <th className="px-3 py-2 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.admin_sessions || []).map((s: any) => (
                <tr key={s.session_id}>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#0F172A]">{s.email}</span>
                      {s.is_current && <Badge tone="brand">Phiên hiện tại</Badge>}
                    </div>
                    <p className="text-[11.5px] text-[#64748B]">{s.device_label} · Hoạt động {fmtDt(s.last_active_at)}</p>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[12px]">{s.ip_address || "—"}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={s.mfa_verified ? "success" : "neutral"}>{s.mfa_verified ? "Verified" : "Chưa MFA"}</Badge>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={s.status === "active" ? "success" : "danger"} dot>{s.status}</Badge>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {s.status === "active" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-[#DC2626]"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={async () => {
                          try {
                            await revokeSuperAdminSession(s.session_id);
                            notify("success", "Đã thu hồi phiên quản trị");
                            load();
                          } catch (err) {
                            notify("error", "Thu hồi phiên thất bại", (err as Error).message);
                          }
                        }}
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
      </section>

      {/* Section 3: IP Blocklist & Brute Force Detection */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
            <Ban className="h-4 w-4 text-[#DC2626]" />
            <h2 className="text-[15px] font-bold text-[#0F172A]">Danh sách IP bị chặn ({data?.blocked_ips?.length || 0})</h2>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Input label="Địa chỉ IP" value={ipToBlock} onChange={(e) => setIpToBlock(e.target.value)} placeholder="VD: 203.0.113.42" />
            <Input label="Lý do chặn" value={ipReason} onChange={(e) => setIpReason(e.target.value)} placeholder="VD: Brute force đăng nhập" />
          </div>
          <div className="mt-2.5 flex justify-end">
            <Button variant="danger" size="sm" loading={blockingIp} onClick={handleBlockIp}>
              Chặn IP (24 giờ)
            </Button>
          </div>
          <ul className="mt-4 space-y-2 text-[12.5px]">
            {(data?.blocked_ips || []).map((b: any) => (
              <li key={b.ip_address} className="flex items-center justify-between rounded-[10px] border border-[#FECACA] bg-[#FEF2F2]/40 px-3 py-2">
                <div>
                  <span className="font-mono font-bold text-[#991B1B]">{b.ip_address}</span>
                  <p className="text-[11.5px] text-[#475569]">{b.reason}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await unblockIpAddress(b.ip_address);
                      notify("success", `Đã gỡ chặn IP ${b.ip_address}`);
                      load();
                    } catch (err) {
                      notify("error", "Gỡ chặn IP thất bại", (err as Error).message);
                    }
                  }}
                >
                  Gỡ chặn
                </Button>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
            <ShieldAlert className="h-4 w-4 text-[#D97706]" />
            <h2 className="text-[15px] font-bold text-[#0F172A]">Phát hiện Đăng nhập Thất bại &amp; Sự kiện Bảo mật</h2>
          </div>
          <ul className="mt-3 max-h-[300px] space-y-2 overflow-y-auto text-[12.5px]">
            {(data?.security_events || []).slice(0, 20).map((ev: any) => (
              <li key={ev.id} className="rounded-[10px] border border-[#E2E8F0] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">{ev.description}</span>
                  <Badge tone={ev.severity === "danger" ? "danger" : ev.severity === "warning" ? "warning" : "success"}>
                    {ev.severity}
                  </Badge>
                </div>
                <p className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                  {ev.event_type} · {ev.email || "anonymous"} · IP {ev.ip_address || "—"} · {fmtDt(ev.created_at)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

export default function SuperAdminSecurityPage() {
  return (
    <SuperAdminShell
      title="Security Center & MFA"
      subtitle="Quản trị xác thực 2 lớp TOTP, phiên đăng nhập, phát hiện brute-force và IP Blocklist"
      breadcrumbs={[{ label: "Bảo mật" }, { label: "Security Center" }]}
    >
      {(admin) => <SecurityBody admin={admin} />}
    </SuperAdminShell>
  );
}
