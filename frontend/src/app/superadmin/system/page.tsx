"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle2, Cpu, Database, RefreshCw, Server, TriangleAlert } from "lucide-react";
import { getSuperAdminSystemHealth } from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Alert, Badge } from "@/components/ui/Primitives";

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}g ${m}p ${s}s` : m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function SystemHealthBody() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminSystemHealth();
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

  const t = data?.telemetry;
  const db = data?.database;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] text-[#64748B]">
          Toàn bộ thông số đo trực tiếp từ FastAPI Runtime Middleware và SQLite Engine (không giả lập số liệu).
        </p>
        <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
          Đo lại ngay
        </Button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {t && (
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">API Uptime</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#16A34A]">{fmtUptime(t.uptime_seconds)}</p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Requests / phút</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#0F172A]">{t.requests_per_minute}</p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Latency Avg / P95</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#0F172A]">
              {t.avg_latency_ms} / {t.p95_latency_ms} ms
            </p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Tỷ lệ lỗi 5xx (5p)</p>
            <p className={`tabular-nums mt-1.5 text-[22px] font-bold ${t.error_rate_pct > 0 ? "text-[#DC2626]" : "text-[#16A34A]"}`}>
              {t.error_rate_pct}%
            </p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Bộ nhớ tiến trình (RSS)</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#0F172A]">
              {t.process_memory_mb != null ? `${t.process_memory_mb} MB` : "N/A"}
            </p>
          </div>
        </div>
      )}

      {/* Services Status Matrix */}
      {data?.services && (
        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
            <Server className="h-4 w-4 text-[#DC2626]" />
            <h2 className="text-[15.5px] font-bold text-[#0F172A]">Trạng thái Dịch vụ &amp; Tích hợp</h2>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.services.map((svc: any) => (
              <div key={svc.name} className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-[#0F172A]">{svc.name}</span>
                  {svc.status === "operational" ? (
                    <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                  ) : (
                    <TriangleAlert className="h-4 w-4 text-[#D97706]" />
                  )}
                </div>
                <p className="mt-1.5 text-[12px] text-[#475569]">{svc.detail}</p>
                <div className="mt-2">
                  <Badge tone={svc.status === "operational" ? "success" : "warning"} dot>
                    {svc.status === "operational" ? "Hoạt động" : "Cần cấu hình env"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Database Tables Monitoring */}
      {db && (
        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[#DC2626]" />
              <h2 className="text-[15.5px] font-bold text-[#0F172A]">
                Giám sát Cơ sở dữ liệu ({db.engine} · {db.path} · {db.size_kb} KB)
              </h2>
            </div>
            <Badge tone="neutral">{db.table_count} bảng</Badge>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {db.tables.map((tb: any) => (
              <div key={tb.table} className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <p className="truncate font-mono text-[11.5px] font-semibold text-[#334155]" title={tb.table}>
                  {tb.table}
                </p>
                <p className="tabular-nums mt-0.5 text-[16px] font-bold text-[#0F172A]">{tb.rows} dòng</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default function SuperAdminSystemPage() {
  return (
    <SuperAdminShell
      title="System Health Center"
      subtitle="Giám sát sức khỏe API, SQLite, độ trễ và trạng thái tích hợp thời gian thực"
      breadcrumbs={[{ label: "Hệ thống" }, { label: "System Health" }]}
    >
      {() => <SystemHealthBody />}
    </SuperAdminShell>
  );
}
