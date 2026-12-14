"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileSearch, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { getSuperAdminAuditLogs } from "@/lib/superadmin";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Alert, Badge } from "@/components/ui/Primitives";

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function AuditLogsBody() {
  const [action, setAction] = useState("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminAuditLogs({ action, q, page, page_size: 25 });
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [action, q, page]);

  useEffect(() => {
    load();
  }, [load]);

  const chain = data?.chain_integrity;
  const pag = data?.pagination;

  return (
    <div className="space-y-4">
      {/* Cryptographic Hash Chain Verification Banner */}
      {chain && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-[14px] border p-4 ${
            chain.valid ? "border-[#BBF7D0] bg-[#F0FDF4]" : "border-[#FECACA] bg-[#FEF2F2]"
          }`}
        >
          <div className="flex items-center gap-3">
            {chain.valid ? (
              <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
            )}
            <div className="text-[13px]">
              <p className={`font-bold ${chain.valid ? "text-[#14532D]" : "text-[#991B1B]"}`}>
                {chain.valid
                  ? `Chuỗi băm toàn vẹn Audit Log hợp lệ (${chain.checked_count} bản ghi SHA-256 liên kết)`
                  : `CẢNH BÁO: Phát hiện đứt gãy chuỗi băm tại ${chain.broken_event_id}`}
              </p>
              <p className="text-[12px] text-[#475569]">
                Bảo vệ bởi SQLite Append-Only Triggers (cấm UPDATE / DELETE). Không thể xóa hoặc chỉnh sửa lịch sử kiểm toán.
              </p>
            </div>
          </div>
          <Badge tone={chain.valid ? "success" : "danger"} dot>
            <Lock className="h-3 w-3" /> Immutable Ledger
          </Badge>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#E2E8F0] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm Event ID, hành động, target ID, lý do..."
            className="h-9 w-72 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-[13px]"
          />
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-[9px] border border-[#E2E8F0] px-2.5 text-[12.5px]"
          >
            <option value="all">Tất cả hành động</option>
            {(data?.available_actions || []).map((a: string) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
          Kiểm tra &amp; Làm mới
        </Button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      <div className="overflow-hidden rounded-[16px] border border-[#E2E8F0] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3.5 py-2.5">Event ID &amp; Hash</th>
                <th className="px-3 py-2.5">Actor</th>
                <th className="px-3 py-2.5">Hành động</th>
                <th className="px-3 py-2.5">Đối tượng</th>
                <th className="px-3 py-2.5">Lý do &amp; Metadata</th>
                <th className="px-3.5 py-2.5">IP &amp; Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.logs || []).map((row: any) => (
                <tr key={row.event_id} className="hover:bg-[#F8FAFC]">
                  <td className="px-3.5 py-2.5">
                    <p className="font-mono font-bold text-[#0F172A]">{row.event_id}</p>
                    <p className="font-mono text-[10px] text-[#94A3B8]" title={row.entry_hash}>
                      sha256:{String(row.entry_hash).slice(0, 12)}…
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={row.actor_role === "SUPER_ADMIN" ? "brand" : "neutral"}>{row.actor_role}</Badge>
                    <p className="mt-0.5 text-[11.5px] text-[#64748B]">{row.actor_email || row.actor_id || "system"}</p>
                  </td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-[#0F172A]">{row.action}</td>
                  <td className="px-3 py-2.5 font-mono text-[11.5px] text-[#475569]">
                    {row.target_type}
                    {row.target_id ? ` · ${row.target_id}` : ""}
                  </td>
                  <td className="px-3 py-2.5 max-w-[300px]">
                    <p className="text-[#334155]">{row.reason || "—"}</p>
                    {row.metadata_json && (
                      <p className="mt-0.5 truncate font-mono text-[10.5px] text-[#64748B]" title={row.metadata_json}>
                        {row.metadata_json}
                      </p>
                    )}
                  </td>
                  <td className="tabular-nums px-3.5 py-2.5 text-[11.5px] text-[#64748B]">
                    <p>{fmtDt(row.created_at)}</p>
                    <p className="font-mono text-[10.5px]">IP: {row.ip_address || "—"}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {pag && (
          <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-[12.5px] text-[#64748B]">
            <span className="inline-flex items-center gap-1.5">
              <FileSearch className="h-3.5 w-3.5" />
              Tổng <strong>{pag.total}</strong> bản ghi · Trang {pag.page}/{pag.total_pages}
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
    </div>
  );
}

export default function SuperAdminAuditLogsPage() {
  return (
    <SuperAdminShell
      title="Audit Logs Bất biến"
      subtitle="Nhật ký kiểm toán quản trị nối chuỗi SHA-256 chống chỉnh sửa trái phép"
      breadcrumbs={[{ label: "Bảo mật" }, { label: "Audit Logs" }]}
    >
      {() => <AuditLogsBody />}
    </SuperAdminShell>
  );
}
