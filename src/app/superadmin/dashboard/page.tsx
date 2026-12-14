"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  CreditCard,
  Lock,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSuperAdminDashboard } from "@/lib/superadmin";
import { vnd, vndShort } from "@/lib/format";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Alert, Badge } from "@/components/ui/Primitives";
import { Button } from "@/components/ui/Button";

const RANGE_OPTIONS = [
  { key: "1d", label: "Hôm nay" },
  { key: "7d", label: "7 ngày" },
  { key: "30d", label: "30 ngày" },
  { key: "90d", label: "90 ngày" },
  { key: "month", label: "Tháng này" },
  { key: "year", label: "Năm nay" },
];

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function DashboardBody() {
  const [rangeKey, setRangeKey] = useState("30d");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminDashboard({
        range_key: rangeKey,
        from_date: rangeKey === "custom" ? fromDate : undefined,
        to_date: rangeKey === "custom" ? toDate : undefined,
      });
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [rangeKey, fromDate, toDate]);

  useEffect(() => {
    load();
  }, [load]);

  const k = data?.kpis;
  const timeline = (data?.charts?.timeline || []).map((pt: any) => ({
    ...pt,
    label: pt.date.slice(5),
  }));

  return (
    <div className="space-y-5">
      {/* Filter & Refresh Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#E2E8F0] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setRangeKey(opt.key)}
              className={`h-8 rounded-[8px] px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                rangeKey === opt.key
                  ? "bg-[#DC2626] text-white"
                  : "bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9]"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <div className="flex items-center gap-1.5 pl-1">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                if (e.target.value && toDate) setRangeKey("custom");
              }}
              aria-label="Từ ngày"
              className="h-8 rounded-[8px] border border-[#E2E8F0] px-2 text-[12px]"
            />
            <span className="text-[12px] text-[#64748B]">→</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                if (fromDate && e.target.value) setRangeKey("custom");
              }}
              aria-label="Đến ngày"
              className="h-8 rounded-[8px] border border-[#E2E8F0] px-2 text-[12px]"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          {data?.updated_at && (
            <span className="tabular-nums text-[12px] text-[#64748B]">
              Cập nhật: <strong className="text-[#0F172A]">{fmtTime(data.updated_at)}</strong>
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            loading={loading}
            onClick={load}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {/* Primary KPI Grid (100% Real DB Data) */}
      {loading && !k ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <div key={n} className="h-[116px] animate-pulse rounded-[14px] border border-[#E2E8F0] bg-white p-4" />
          ))}
        </div>
      ) : k ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <KpiTile
            label="Tổng người dùng"
            value={String(k.total_users)}
            sub={`+${k.new_users_today} mới hôm nay · ${k.active_users} hoạt động`}
            icon={<Users className="h-4 w-4 text-[#DC2626]" />}
            href="/superadmin/users"
          />
          <KpiTile
            label="Tổ chức & Gói hoạt động"
            value={`${k.total_organizations} / ${k.active_subscriptions}`}
            sub={`Doanh thu gói: ${vndShort(k.platform_revenue_vnd)}`}
            icon={<Building2 className="h-4 w-4 text-[#0F172A]" />}
            href="/superadmin/organizations"
          />
          <KpiTile
            label="Tổng giá trị giao dịch"
            value={vnd(k.total_transaction_value_vnd)}
            sub={`${k.total_transactions} sự kiện · ${k.successful_transactions} thành công · ${k.failed_transactions} lỗi`}
            icon={<ArrowLeftRight className="h-4 w-4 text-[#16A34A]" />}
            href="/superadmin/transactions"
          />
          <KpiTile
            label="Cảnh báo bảo mật & Khóa"
            value={`${k.security_alerts} / ${k.locked_users}`}
            sub={`Audit Logs bất biến: ${k.audit_events_total} bản ghi`}
            icon={<ShieldAlert className="h-4 w-4 text-[#DC2626]" />}
            tone={k.security_alerts > 0 ? "danger" : "neutral"}
            href="/superadmin/security"
          />
          <KpiTile
            label="Người dùng mới hôm nay"
            value={String(k.new_users_today)}
            sub={`Chờ xác minh: ${k.pending_users} tài khoản`}
            icon={<UserPlus className="h-4 w-4 text-[#0F172A]" />}
            href="/superadmin/users"
          />
          <KpiTile
            label="Tài khoản bị khóa"
            value={String(k.locked_users)}
            sub="Tự động thu hồi toàn bộ phiên"
            icon={<Lock className="h-4 w-4 text-[#D97706]" />}
            href="/superadmin/users?status=locked"
          />
          <KpiTile
            label="Doanh thu gói định kỳ (MRR)"
            value={vnd(k.platform_revenue_vnd)}
            sub={`${k.active_subscriptions} đăng ký đang hiệu lực`}
            icon={<CreditCard className="h-4 w-4 text-[#16A34A]" />}
            href="/superadmin/subscriptions"
          />
          <KpiTile
            label="Trạng thái hệ thống"
            value={k.system_status === "healthy" ? "Ổn định" : "Cần kiểm tra"}
            sub={`API latency: ${data.telemetry.avg_latency_ms} ms · ${data.telemetry.requests_per_minute} req/phút`}
            icon={<Activity className="h-4 w-4 text-[#16A34A]" />}
            tone={k.system_status === "healthy" ? "success" : "danger"}
            href="/superadmin/system"
          />
        </div>
      ) : null}

      {/* Real Data Visualizations */}
      {data && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* User Growth & Login Activity */}
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 xl:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15.5px] font-bold text-[#0F172A]">Tăng trưởng người dùng &amp; Hoạt động đăng nhập</h2>
                <p className="text-[12px] text-[#64748B]">
                  Dữ liệu thực từ SQLite ({data.range.from} → {data.range.to})
                </p>
              </div>
              <TrendingUp className="h-4 w-4 text-[#DC2626]" />
            </div>
            <div className="mt-4 h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timeline} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#F1F5F9" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="logins" name="Lượt đăng nhập" stroke="#0F172A" fill="#E2E8F0" fillOpacity={0.45} strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="new_users" name="Người dùng mới" stroke="#DC2626" fill="#FEE2E2" fillOpacity={0.65} strokeWidth={2.2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Transaction Outcomes & Plan Revenue */}
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 xl:col-span-5">
            <h2 className="text-[15.5px] font-bold text-[#0F172A]">Tỷ lệ Giao dịch &amp; Doanh thu theo Gói</h2>
            <p className="text-[12px] text-[#64748B]">Tổng hợp trực tiếp từ sổ thanh toán và gói tổ chức</p>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {(data.charts.tx_outcomes || []).map((item: any) => (
                <div key={item.key} className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                  <p className="text-[11px] font-semibold text-[#64748B]">{item.name}</p>
                  <p
                    className={`tabular-nums mt-1 text-[20px] font-bold ${
                      item.key === "success" ? "text-[#16A34A]" : item.key === "failed" ? "text-[#DC2626]" : "text-[#D97706]"
                    }`}
                  >
                    {item.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 h-[160px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.plan_breakdown || []} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#F1F5F9" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="subscriber_count" name="Số tổ chức đăng ký" fill="#DC2626" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Recent Immutable Audit Logs Snapshot */}
      {data?.recent_audits && (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div>
              <h2 className="text-[15.5px] font-bold text-[#0F172A]">Hoạt động Quản trị Gần nhất (Audit Log)</h2>
              <p className="text-[12px] text-[#64748B]">Mọi thao tác quản trị được nối chuỗi SHA-256 chống sửa đổi</p>
            </div>
            <Link href="/superadmin/audit-logs" className="text-[12.5px] font-semibold text-[#DC2626] hover:underline">
              Xem toàn bộ Audit Logs →
            </Link>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                <tr>
                  <th className="px-3 py-2">Event ID</th>
                  <th className="px-3 py-2">Hành động</th>
                  <th className="px-3 py-2">Đối tượng</th>
                  <th className="px-3 py-2">Lý do</th>
                  <th className="px-3 py-2">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {data.recent_audits.map((row: any) => (
                  <tr key={row.event_id} className="hover:bg-[#F8FAFC]">
                    <td className="px-3 py-2.5 font-mono text-[11.5px] font-semibold text-[#0F172A]">{row.event_id}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={row.action.includes("denied") || row.action.includes("failed") || row.action.includes("locked") ? "danger" : "neutral"}>
                        {row.action}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-[#475569]">
                      {row.target_type}
                      {row.target_id ? ` · ${row.target_id}` : ""}
                    </td>
                    <td className="px-3 py-2.5 text-[#334155]">{row.reason || "—"}</td>
                    <td className="tabular-nums px-3 py-2.5 text-[12px] text-[#64748B]">{fmtTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiTile({
  label,
  value,
  sub,
  icon,
  href,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  href: string;
  tone?: "neutral" | "success" | "danger";
}) {
  return (
    <Link
      href={href}
      className={`group flex flex-col justify-between rounded-[14px] border bg-white p-4 transition hover:border-[#DC2626]/40 hover:shadow-xs ${
        tone === "danger" ? "border-[#FECACA]" : tone === "success" ? "border-[#BBF7D0]" : "border-[#E2E8F0]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#64748B]">{label}</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#F8FAFC]">{icon}</span>
      </div>
      <p className="tabular-nums mt-2.5 truncate text-[23px] font-bold tracking-tight text-[#0F172A]">{value}</p>
      <p className="mt-1.5 truncate text-[12px] text-[#64748B]">{sub}</p>
    </Link>
  );
}

export default function SuperAdminDashboardPage() {
  return (
    <SuperAdminShell
      title="Overview Dashboard"
      subtitle="Giám sát toàn bộ nền tảng CashFlow Guard AI theo thời gian thực"
      breadcrumbs={[{ label: "Tổng quan" }]}
    >
      {() => <DashboardBody />}
    </SuperAdminShell>
  );
}
