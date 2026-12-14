"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Link2, QrCode, RefreshCw, ShieldCheck, Webhook } from "lucide-react";
import { getSuperAdminTransactions } from "@/lib/superadmin";
import { vnd } from "@/lib/format";
import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { Button } from "@/components/ui/Button";
import { Alert, Badge } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

export function FinanceMonitorBody({ focusVietQr = false }: { focusVietQr?: boolean }) {
  const { notify } = useToast();
  const [q, setQ] = useState("");
  const [result, setResult] = useState("all");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedPath, setCopiedPath] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getSuperAdminTransactions(q, result);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q, result]);

  useEffect(() => {
    load();
  }, [load]);

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPath(key);
      window.setTimeout(() => setCopiedPath(""), 2000);
      notify("success", "Đã sao chép Endpoint", text);
    } catch {
      notify("error", "Không thể truy cập Clipboard");
    }
  }

  const s = data?.summary;
  const vqrCb = data?.vietqr_callback;
  const vqrLogs: any[] = data?.vietqr_callback_logs || [];
  const publicBase =
    vqrCb?.public_base_url ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "https://cashflowguardai.click";
  const tokenEndpointUrl = vqrCb?.public_endpoints?.token_generate || `${publicBase}/api/token_generate`;
  const syncEndpointUrl = vqrCb?.public_endpoints?.transaction_sync || `${publicBase}/bank/api/transaction-sync`;

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Chính sách Toàn vẹn Tài chính (Zero Manual Override)">
        Để bảo vệ tính chính xác của sổ cái, Super Admin chỉ được phép giám sát, đối soát bằng chứng và phát hiện bất thường — hệ thống <strong>không cho phép</strong> tự ý đổi trạng thái giao dịch sang PAID nếu thiếu bằng chứng thanh toán hợp lệ từ Callback ngân hàng / VietQR.vn.
      </Alert>

      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Tổng giá trị đã ghi sổ</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#16A34A]">{vnd(s.recorded_value_vnd)}</p>
            <p className="text-[12px] text-[#64748B]">{s.recorded_count} giao dịch thành công</p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">VietQR Chờ / Đã thu / Lệch</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#0F172A]">
              {s.pending_qr_count} / {s.paid_qr_count} / <span className="text-[#DC2626]">{s.needs_review_qr_count}</span>
            </p>
            <p className="text-[12px] text-[#64748B]">{s.configured_vietqr_accounts} tài khoản VietQR đã khai báo</p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Bất thường / Trùng mã</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#DC2626]">{s.anomaly_count}</p>
            <p className="text-[12px] text-[#64748B]">Webhook bị chặn hoặc sai tiền</p>
          </div>
          <div className="rounded-[14px] border border-[#E2E8F0] bg-white p-4">
            <p className="text-[11px] font-bold uppercase text-[#64748B]">Callback VietQR.vn</p>
            <p className="tabular-nums mt-1.5 text-[22px] font-bold text-[#0F172A]">
              {vqrCb?.total_callbacks_received ?? 0}
            </p>
            <p className="text-[12px] text-[#64748B]">
              {vqrCb?.callback_configured ? "Đã cấu hình Basic + Bearer" : "Chưa đặt VIETQR_CALLBACK_*"}
            </p>
          </div>
        </div>
      )}

      {/* Official VietQR.vn Partner Callback Integration Status */}
      {vqrCb && (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-[#DC2626]" />
              <h2 className="text-[15.5px] font-bold text-[#0F172A]">
                Cổng Callback chính thức VietQR.vn (api.vietqr.vn)
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={vqrCb.callback_configured ? "success" : "warning"} dot>
                {vqrCb.callback_configured ? "Callback sẵn sàng nhận tiền thật" : "Cần cấu hình VIETQR_CALLBACK_* trong .env"}
              </Badge>
              <Badge tone={vqrCb.partner_api_configured ? "success" : "neutral"}>
                {vqrCb.partner_api_configured ? "Partner Generate QR: Bật" : "Generate QR: EMVCo Standard"}
              </Badge>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#64748B]">
                  1. API Cấp Token (Basic Auth → Bearer {vqrCb.token_ttl_seconds}s)
                </span>
                <button
                  type="button"
                  onClick={() => copyText(tokenEndpointUrl, "tok")}
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#DC2626] hover:underline cursor-pointer"
                >
                  {copiedPath === "tok" ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedPath === "tok" ? "Đã chép" : "Sao chép"}
                </button>
              </div>
              <p className="mt-1.5 break-all font-mono text-[12.5px] font-semibold text-[#0F172A]">
                POST {tokenEndpointUrl}
              </p>
              <p className="mt-1 text-[11.5px] text-[#64748B]">
                Alias hỗ trợ: <code className="font-mono">/vqr/api/token_generate</code> · Xác thực bằng <code className="font-mono">VIETQR_CALLBACK_USERNAME</code> / <code className="font-mono">VIETQR_CALLBACK_PASSWORD</code>.
              </p>
            </div>

            <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#64748B]">
                  2. API Nhận Biến động Số dư (Bearer Token)
                </span>
                <button
                  type="button"
                  onClick={() => copyText(syncEndpointUrl, "sync")}
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#DC2626] hover:underline cursor-pointer"
                >
                  {copiedPath === "sync" ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedPath === "sync" ? "Đã chép" : "Sao chép"}
                </button>
              </div>
              <p className="mt-1.5 break-all font-mono text-[12.5px] font-semibold text-[#0F172A]">
                POST {syncEndpointUrl}
              </p>
              <p className="mt-1 text-[11.5px] text-[#64748B]">
                Alias hỗ trợ: <code className="font-mono">/vqr/api/transaction-sync</code> · Tự tách mã <code className="font-mono">DEMO-QR-xxx</code>, đối chiếu số tiền và chống cộng trùng SQLite.
              </p>
            </div>
          </div>

          {!vqrCb.callback_configured && (
            <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-[12px] text-[#92400E]">
              <Link2 className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Để VietQR.vn đẩy giao dịch thật về hệ thống: thiết lập <code className="font-mono font-bold">VIETQR_CALLBACK_USERNAME</code> và <code className="font-mono font-bold">VIETQR_CALLBACK_PASSWORD</code> trong <code className="font-mono">backend/.env</code>, triển khai trên domain HTTPS công khai (hoặc Cloudflare Tunnel khi test) và đăng ký 2 endpoint trên trong cổng đối tác <strong>api.vietqr.vn</strong>.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#E2E8F0] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tra cứu mã giao dịch, mã đối soát QR, mã hóa đơn..."
            className="h-9 w-72 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-[13px]"
          />
          <select
            value={result}
            onChange={(e) => setResult(e.target.value)}
            className="h-9 rounded-[9px] border border-[#E2E8F0] px-2.5 text-[12.5px]"
          >
            <option value="all">Mọi kết quả</option>
            <option value="recorded">Đã ghi sổ (recorded)</option>
            <option value="duplicate">Chặn trùng (duplicate)</option>
            <option value="amount_mismatch">Sai số tiền (amount_mismatch)</option>
            <option value="unknown_reference">Sai mã QR (unknown_reference)</option>
          </select>
        </div>
        <Button variant="outline" size="sm" loading={loading} onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
          Làm mới
        </Button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {/* VietQR Payment Requests */}
      <div className={`rounded-[16px] border border-[#E2E8F0] bg-white p-5 ${focusVietQr ? "ring-1 ring-[#DC2626]/20" : ""}`}>
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <QrCode className="h-4 w-4 text-[#DC2626]" />
          <h2 className="text-[15.5px] font-bold text-[#0F172A]">Yêu cầu Thanh toán VietQR ({data?.payment_requests?.length || 0})</h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Mã yêu cầu</th>
                <th className="px-3 py-2">Mã đối soát QR</th>
                <th className="px-3 py-2">Hóa đơn</th>
                <th className="px-3 py-2 text-right">Số tiền</th>
                <th className="px-3 py-2">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.payment_requests || []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-[#64748B]">Chưa có yêu cầu VietQR nào được tạo.</td>
                </tr>
              ) : (
                data.payment_requests.map((r: any) => (
                  <tr key={r.request_id}>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#0F172A]">{r.request_id}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#991B1B]">{r.reference}</td>
                    <td className="px-3 py-2.5 font-mono">{r.invoice_id}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold">{vnd(r.amount_vnd)}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={r.status === "paid" ? "success" : r.status === "needs_review" ? "danger" : "warning"} dot>
                        {r.status}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live VietQR.vn Transaction-Sync Callback Log */}
      <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <Webhook className="h-4 w-4 text-[#DC2626]" />
          <h2 className="text-[15.5px] font-bold text-[#0F172A]">
            Nhật ký Callback VietQR.vn Transaction-Sync ({vqrLogs.length})
          </h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Mã GD Ngân hàng</th>
                <th className="px-3 py-2">Reference / OrderId</th>
                <th className="px-3 py-2">TK nhận (ẩn)</th>
                <th className="px-3 py-2 text-right">Số tiền</th>
                <th className="px-3 py-2">Loại</th>
                <th className="px-3 py-2">Kết quả đối soát</th>
                <th className="px-3 py-2">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {vqrLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-[#64748B]">
                    Chưa có callback biến động số dư nào gửi từ VietQR.vn tới <code className="font-mono">/bank/api/transaction-sync</code>.
                  </td>
                </tr>
              ) : (
                vqrLogs.map((log: any) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#0F172A]">
                      <div>{log.transaction_id}</div>
                      {log.reference_number && (
                        <div className="text-[11px] font-normal text-[#64748B]">Ref: {log.reference_number}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      <div className="font-semibold text-[#991B1B]">{log.matched_reference || log.order_id || "—"}</div>
                      {log.content && (
                        <div className="max-w-[220px] truncate text-[11px] font-sans text-[#64748B]" title={log.content}>
                          {log.content}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#334155]">{log.bank_account_masked}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold">{vnd(log.amount_vnd)}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={log.trans_type === "C" ? "success" : "neutral"}>
                        {log.trans_type === "C" ? "Ghi có (C)" : `Ghi nợ (${log.trans_type})`}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge
                        tone={
                          log.reconcile_result === "recorded"
                            ? "success"
                            : log.reconcile_result === "duplicate" || log.reconcile_result === "ignored_debit"
                              ? "warning"
                              : "danger"
                        }
                        dot
                      >
                        {log.reconcile_result}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11.5px] text-[#64748B] whitespace-nowrap">
                      {String(log.created_at || "").replace("T", " ").slice(0, 19)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Webhook Events & Anomaly Log */}
      <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
          <h2 className="text-[15.5px] font-bold text-[#0F172A]">Nhật ký Sổ cái Đối soát &amp; Bất thường ({data?.payment_events?.length || 0})</h2>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
              <tr>
                <th className="px-3 py-2">Transaction ID</th>
                <th className="px-3 py-2">Reference</th>
                <th className="px-3 py-2">Hóa đơn</th>
                <th className="px-3 py-2 text-right">Số tiền</th>
                <th className="px-3 py-2">Kết quả đối soát</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(data?.payment_events || []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-[#64748B]">Chưa có sự kiện webhook giao dịch nào.</td>
                </tr>
              ) : (
                data.payment_events.map((ev: any) => (
                  <tr key={ev.transaction_id}>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#0F172A]">{ev.transaction_id}</td>
                    <td className="px-3 py-2.5 font-mono">{ev.reference}</td>
                    <td className="px-3 py-2.5 font-mono">{ev.invoice_id || "—"}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold">{vnd(ev.amount_vnd)}</td>
                    <td className="px-3 py-2.5">
                      <Badge
                        tone={ev.result === "recorded" ? "success" : ev.result === "duplicate" ? "warning" : "danger"}
                        dot
                      >
                        {ev.result === "amount_mismatch" && <AlertTriangle className="h-3 w-3" />}
                        {ev.result}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function SuperAdminTransactionsPage() {
  return (
    <SuperAdminShell
      title="Giám sát Giao dịch & Đối soát"
      subtitle="Theo dõi dòng tiền nền tảng, callback VietQR.vn và phát hiện bất thường"
      breadcrumbs={[{ label: "Tài chính" }, { label: "Giao dịch" }]}
    >
      {() => <FinanceMonitorBody />}
    </SuperAdminShell>
  );
}
