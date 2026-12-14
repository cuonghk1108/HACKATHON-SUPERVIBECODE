"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CreditCard, Plus, RefreshCw } from "lucide-react";
import {
  createSubscriptionPlan,
  getSuperAdminSubscriptions,
  updateSubscriptionPlan,
} from "@/lib/superadmin";
import { vnd } from "@/lib/format";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert, Badge, Modal } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function SubscriptionsBody() {
  const { notify } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [priceVnd, setPriceVnd] = useState("1490000");
  const [cycle, setCycle] = useState<"monthly" | "quarterly" | "yearly">("monthly");
  const [featuresText, setFeaturesText] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminSubscriptions();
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

  async function handleCreatePlan() {
    if (!code.trim() || !name.trim() || reason.trim().length < 5) {
      notify("warning", "Thiếu thông tin", "Điền mã gói, tên gói và lý do tạo.");
      return;
    }
    setSaving(true);
    try {
      await createSubscriptionPlan({
        code: code.trim(),
        name: name.trim(),
        price_vnd: Math.max(0, Number(priceVnd) || 0),
        billing_cycle: cycle,
        features: featuresText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        reason: reason.trim(),
      });
      notify("success", "Đã tạo gói dịch vụ mới");
      setCreateOpen(false);
      setCode("");
      setName("");
      setFeaturesText("");
      setReason("");
      await load();
    } catch (err) {
      notify("error", "Không thể tạo gói", (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePlan(plan: any) {
    const why = window.prompt(
      `Nhập lý do ${plan.is_active ? "ngừng cung cấp" : "mở bán lại"} gói ${plan.name} (tối thiểu 5 ký tự):`,
    );
    if (!why || why.trim().length < 5) return;
    try {
      await updateSubscriptionPlan(plan.code, { is_active: !plan.is_active, reason: why.trim() });
      notify("success", "Đã cập nhật trạng thái gói");
      await load();
    } catch (err) {
      notify("error", "Cập nhật thất bại", (err as Error).message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] text-[#64748B]">
          Mọi thay đổi giá gói và trạng thái gói dịch vụ đều được lưu vết trong lịch sử giá và Audit Log.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
            Làm mới
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
            Tạo gói dịch vụ
          </Button>
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {/* Plans Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {(data?.plans || []).map((p: any) => (
          <div key={p.code} className="flex flex-col justify-between rounded-[16px] border border-[#E2E8F0] bg-white p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12px] font-bold uppercase text-[#991B1B]">{p.code}</span>
                <Badge tone={p.is_active ? "success" : "neutral"} dot>
                  {p.is_active ? "Đang cung cấp" : "Ngừng cung cấp"}
                </Badge>
              </div>
              <h3 className="mt-2 text-[18px] font-bold text-[#0F172A]">{p.name}</h3>
              <p className="tabular-nums mt-1 text-[24px] font-bold text-[#DC2626]">
                {vnd(p.price_vnd)}
                <span className="text-[12px] font-normal text-[#64748B]"> / {p.billing_cycle}</span>
              </p>
              <ul className="mt-4 space-y-1.5 text-[12.5px] text-[#334155]">
                {(p.features || []).map((f: string) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-5 border-t border-[#F1F5F9] pt-3">
              <Button variant="outline" size="sm" fullWidth onClick={() => handleTogglePlan(p)}>
                {p.is_active ? "Ngừng cung cấp gói" : "Kích hoạt lại gói"}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Active Subscriptions Table */}
      <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <CreditCard className="h-4 w-4 text-[#DC2626]" />
          <h2 className="text-[15.5px] font-bold text-[#0F172A]">Danh sách Đăng ký Tổ chức ({data?.subscriptions?.length || 0})</h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Mã đăng ký</th>
                <th className="px-3 py-2">Tổ chức</th>
                <th className="px-3 py-2">Gói</th>
                <th className="px-3 py-2 text-right">Giá trị</th>
                <th className="px-3 py-2">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.subscriptions || []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-[#64748B]">Chưa có đăng ký tổ chức nào.</td>
                </tr>
              ) : (
                data.subscriptions.map((s: any) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2.5 font-mono font-bold">{s.id}</td>
                    <td className="px-3 py-2.5 font-semibold text-[#0F172A]">{s.org_name}</td>
                    <td className="px-3 py-2.5"><Badge tone="brand">{s.plan_name}</Badge></td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold">{vnd(s.price_vnd)}</td>
                    <td className="px-3 py-2.5"><Badge tone={s.status === "active" ? "success" : "warning"}>{s.status}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tạo Gói Dịch vụ mới">
        <div className="space-y-3">
          <Input label="Mã gói (code)" value={code} onChange={(e) => setCode(e.target.value)} placeholder="VD: scale_pro" />
          <Input label="Tên hiển thị" value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: Scale Enterprise" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Giá (VND)" type="number" value={priceVnd} onChange={(e) => setPriceVnd(e.target.value)} />
            <div>
              <label className="mb-1.5 block text-[13.5px] font-semibold text-[#344054]">Chu kỳ</label>
              <select value={cycle} onChange={(e) => setCycle(e.target.value as any)} className="h-12 w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[14px]">
                <option value="monthly">Hàng tháng</option>
                <option value="quarterly">Hàng quý</option>
                <option value="yearly">Hàng năm</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[13px] font-semibold text-[#334155]">Quyền lợi (mỗi dòng 1 tính năng)</label>
            <textarea rows={3} value={featuresText} onChange={(e) => setFeaturesText(e.target.value)} className="w-full rounded-[10px] border border-[#D0D5DD] p-2.5 text-[13px]" />
          </div>
          <Input label="Lý do tạo gói (Audit Log)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="VD: Mở rộng bảng giá doanh nghiệp Q4" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" loading={saving} onClick={handleCreatePlan}>Tạo gói</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function SuperAdminSubscriptionsPage() {
  return (
    <SuperAdminShell
      title="Quản lý Gói dịch vụ (Subscriptions)"
      subtitle="Quản trị bảng giá, quyền lợi tính năng và lịch sử thay đổi giá"
      breadcrumbs={[{ label: "Gói dịch vụ" }]}
    >
      {() => <SubscriptionsBody />}
    </SuperAdminShell>
  );
}
