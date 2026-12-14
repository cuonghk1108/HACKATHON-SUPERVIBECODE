"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Settings, UserCog } from "lucide-react";
import { getSuperAdminSettings, updateSuperAdminSettings } from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert, Badge } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function SettingsBody() {
  const { notify } = useToast();
  const [data, setData] = useState<any>(null);
  const [platformName, setPlatformName] = useState("CashFlow Guard AI");
  const [requireApproval, setRequireApproval] = useState(false);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await getSuperAdminSettings();
      setData(res);
      setPlatformName(res.settings.platform_name || "CashFlow Guard AI");
      setRequireApproval(Boolean(res.settings.require_signup_approval));
      setMaintenanceMode(Boolean(res.settings.maintenance_mode));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave() {
    if (reason.trim().length < 5) {
      notify("warning", "Thiếu lý do thay đổi", "Nhập lý do tối thiểu 5 ký tự để ghi Audit Log.");
      return;
    }
    setSaving(true);
    try {
      await updateSuperAdminSettings({
        settings: {
          platform_name: platformName.trim(),
          require_signup_approval: requireApproval,
          maintenance_mode: maintenanceMode,
        },
        reason: reason.trim(),
      });
      notify("success", "Đã lưu cấu hình nền tảng", "Mọi thay đổi đã được lưu vào Audit Log.");
      setReason("");
      await load();
    } catch (err) {
      notify("error", "Lưu cấu hình thất bại", (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {error && <Alert tone="danger">{error}</Alert>}

      <div className="flex items-center justify-between rounded-[14px] border border-[#FECACA] bg-[#FEF2F2]/60 p-4">
        <div className="flex items-center gap-3">
          <UserCog className="h-5 w-5 text-[#DC2626]" />
          <div>
            <p className="text-[14px] font-bold text-[#991B1B]">Quản trị Danh sách Tài khoản Super Admin &amp; Lời mời</p>
            <p className="text-[12.5px] text-[#475569]">Mời quản trị viên mới, theo dõi trạng thái MFA và bảo vệ Super Admin cuối cùng.</p>
          </div>
        </div>
        <Link
          href="/superadmin/settings/admins"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-[#DC2626] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#991B1B]"
        >
          Quản lý Admins <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* General Settings */}
      <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <Settings className="h-4 w-4 text-[#DC2626]" />
          <h2 className="text-[16px] font-bold text-[#0F172A]">Cấu hình Chung Nền tảng</h2>
        </div>

        <Input label="Tên hiển thị nền tảng" value={platformName} onChange={(e) => setPlatformName(e.target.value)} />

        <div className="space-y-2.5">
          <label className="flex items-center gap-2.5 text-[13.5px] text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={requireApproval}
              onChange={(e) => setRequireApproval(e.target.checked)}
              className="h-4 w-4 accent-[#DC2626]"
            />
            <span>Yêu cầu phê duyệt quản trị cho tài khoản đăng ký mới</span>
          </label>
          <label className="flex items-center gap-2.5 text-[13.5px] text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={maintenanceMode}
              onChange={(e) => setMaintenanceMode(e.target.checked)}
              className="h-4 w-4 accent-[#DC2626]"
            />
            <span>Chế độ bảo trì hệ thống (Maintenance Mode)</span>
          </label>
        </div>

        <Input
          label="Lý do cập nhật cấu hình (bắt buộc cho Audit Log)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="VD: Điều chỉnh chính sách phê duyệt khách hàng doanh nghiệp"
        />

        <div className="flex justify-end">
          <Button variant="primary" loading={saving} onClick={handleSave}>
            Lưu cấu hình nền tảng
          </Button>
        </div>
      </section>

      {/* Integrations Status (No Secrets Displayed) */}
      {data?.integrations && (
        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
          <h2 className="border-b border-[#E2E8F0] pb-3 text-[16px] font-bold text-[#0F172A]">
            Tình trạng Cấu hình Tích hợp (Không hiển thị khóa bí mật)
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-[13px]">
            <div className="rounded-[12px] border border-[#E2E8F0] p-3.5">
              <div className="flex items-center justify-between">
                <strong>Google OAuth 2.0</strong>
                <Badge tone={data.integrations.google_oauth.configured ? "success" : "warning"}>
                  {data.integrations.google_oauth.configured ? "Đã cấu hình" : "Thiếu env"}
                </Badge>
              </div>
              <p className="mt-1 text-[12px] text-[#64748B]">Redirect: {data.integrations.google_oauth.redirect_uri}</p>
            </div>
            <div className="rounded-[12px] border border-[#E2E8F0] p-3.5">
              <div className="flex items-center justify-between">
                <strong>VietQR NAPAS 247</strong>
                <Badge tone="success">
                  {data.integrations.vietqr.partner_configured ? "Partner API" : "EMVCo Standard"}
                </Badge>
              </div>
              <p className="mt-1 text-[12px] text-[#64748B]">API Base: {data.integrations.vietqr.api_base}</p>
            </div>
            <div className="rounded-[12px] border border-[#E2E8F0] p-3.5">
              <div className="flex items-center justify-between">
                <strong>AI Decision Engine</strong>
                <Badge tone="info">{data.integrations.ai.provider}</Badge>
              </div>
              <p className="mt-1 text-[12px] text-[#64748B]">Mode: {data.integrations.ai.mode}</p>
            </div>
            <div className="rounded-[12px] border border-[#E2E8F0] p-3.5">
              <div className="flex items-center justify-between">
                <strong>Email SMTP Service</strong>
                <Badge tone={data.integrations.email_smtp_configured ? "success" : "warning"}>
                  {data.integrations.email_smtp_configured ? "Đã kết nối" : "Chưa cấu hình"}
                </Badge>
              </div>
              <p className="mt-1 text-[12px] text-[#64748B]">Cấu hình qua biến môi trường SMTP_* phía server</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export default function SuperAdminSettingsPage() {
  return (
    <SuperAdminShell
      title="Cấu hình Nền tảng"
      subtitle="Quản trị thiết lập chung, tích hợp thanh toán, AI và chính sách bảo mật"
      breadcrumbs={[{ label: "Cấu hình" }]}
    >
      {() => <SettingsBody />}
    </SuperAdminShell>
  );
}
