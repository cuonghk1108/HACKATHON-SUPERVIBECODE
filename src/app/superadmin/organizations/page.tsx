"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Lock, Plus, RefreshCw, Unlock } from "lucide-react";
import {
  createSuperAdminOrg,
  listSuperAdminOrgs,
  toggleSuperAdminOrgStatus,
} from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert, Badge, EmptyState, Modal } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

function OrgsBody() {
  const { notify } = useToast();
  const [orgs, setOrgs] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [planCode, setPlanCode] = useState("growth");
  const [createReason, setCreateReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await listSuperAdminOrgs(q, status);
      setOrgs(res.organizations || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate() {
    if (orgName.trim().length < 2 || createReason.trim().length < 5) {
      notify("warning", "Thiếu thông tin", "Nhập tên tổ chức và lý do tạo (tối thiểu 5 ký tự).");
      return;
    }
    setSaving(true);
    try {
      await createSuperAdminOrg({ name: orgName.trim(), plan_code: planCode, reason: createReason.trim() });
      notify("success", "Đã tạo tổ chức mới", "Tổ chức và gói dịch vụ đã được ghi Audit Log.");
      setCreateOpen(false);
      setOrgName("");
      setCreateReason("");
      await load();
    } catch (err) {
      notify("error", "Không tạo được tổ chức", (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(org: any) {
    const next = org.status === "active" ? "suspended" : "active";
    const reason = window.prompt(
      `Nhập lý do ${next === "suspended" ? "tạm khóa" : "mở khóa"} tổ chức ${org.name} (tối thiểu 5 ký tự):`,
    );
    if (!reason || reason.trim().length < 5) return;
    try {
      await toggleSuperAdminOrgStatus(org.id, next, reason.trim());
      notify("success", "Đã cập nhật trạng thái tổ chức", `${org.name} → ${next}`);
      await load();
    } catch (err) {
      notify("error", "Thao tác thất bại", (err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#E2E8F0] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm tên tổ chức hoặc slug..."
            className="h-9 w-64 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-[13px]"
          />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="h-9 rounded-[9px] border border-[#E2E8F0] px-2.5 text-[12.5px]"
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="suspended">Tạm khóa</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
            Làm mới
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
            Tạo tổ chức mới
          </Button>
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {orgs.length === 0 && !loading ? (
        <EmptyState
          icon={<Building2 className="h-5 w-5" />}
          title="Chưa có tổ chức doanh nghiệp nào"
          description="Tạo tổ chức đầu tiên để phân tách tenant, quản lý thành viên và gán gói dịch vụ."
          action={
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              Tạo tổ chức đầu tiên
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-[16px] border border-[#E2E8F0] bg-white">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Tổ chức</th>
                <th className="px-3 py-3">Chủ sở hữu</th>
                <th className="px-3 py-3">Thành viên</th>
                <th className="px-3 py-3">Gói dịch vụ</th>
                <th className="px-3 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {orgs.map((o) => (
                <tr key={o.id} className="hover:bg-[#F8FAFC]">
                  <td className="px-4 py-3">
                    <p className="font-bold text-[#0F172A]">{o.name}</p>
                    <p className="font-mono text-[11px] text-[#64748B]">
                      {o.id} · /{o.slug}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-[#334155]">
                    {o.owner_name || "Chưa gán"}
                    {o.owner_email && <p className="text-[11px] text-[#64748B]">{o.owner_email}</p>}
                  </td>
                  <td className="tabular-nums px-3 py-3 font-semibold">{o.member_count}</td>
                  <td className="px-3 py-3">
                    <Badge tone="brand">{o.plan_code}</Badge>
                  </td>
                  <td className="px-3 py-3">
                    <Badge tone={o.status === "active" ? "success" : "danger"} dot>
                      {o.status === "active" ? "Hoạt động" : "Tạm khóa"}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleToggle(o)}
                      leftIcon={o.status === "active" ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                    >
                      {o.status === "active" ? "Tạm khóa" : "Mở khóa"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tạo Tổ chức Doanh nghiệp (Tenant)">
        <div className="space-y-3.5">
          <Input label="Tên doanh nghiệp / tổ chức" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="VD: Công ty TNHH Cà Phê Mộc" />
          <div>
            <label className="mb-1 block text-[13px] font-semibold text-[#334155]">Gói dịch vụ khởi tạo</label>
            <select value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="h-11 w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]">
              <option value="starter">Starter SME (0 đ/tháng)</option>
              <option value="growth">Growth Pro (790.000 đ/tháng)</option>
              <option value="enterprise">Enterprise Control (2.490.000 đ/tháng)</option>
            </select>
          </div>
          <Input label="Lý do khởi tạo (Audit Log)" value={createReason} onChange={(e) => setCreateReason(e.target.value)} placeholder="VD: Onboarding khách hàng doanh nghiệp mới" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" loading={saving} onClick={handleCreate}>Xác nhận tạo</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function SuperAdminOrganizationsPage() {
  return (
    <SuperAdminShell
      title="Quản lý Tổ chức & Workspaces"
      subtitle="Phân tách tenant, quản lý trạng thái hoạt động và gói dịch vụ doanh nghiệp"
      breadcrumbs={[{ label: "Doanh nghiệp" }]}
    >
      {() => <OrgsBody />}
    </SuperAdminShell>
  );
}
