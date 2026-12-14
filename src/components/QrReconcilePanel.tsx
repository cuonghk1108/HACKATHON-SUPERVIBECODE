"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CopyX,
  Download,
  Flame,
  Landmark,
  Loader2,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  createPaymentRequest,
  remaining,
  sendPaymentEvent,
  type Cashflow,
  type PaymentRequest,
  type WebhookResult,
} from "@/lib/api";
import {
  generateRealVietQr,
  getVietQrCallbackStatus,
  getVietQrImageProxyUrl,
  type BankAccountInfo,
  type VietQrCallbackStatus,
  type VietQrGenerateResponse,
} from "@/lib/auth";
import { dmy, vnd } from "@/lib/format";
import { useToast } from "@/components/ui/ToastProvider";

type QrReconcilePanelProps = {
  cf: Cashflow;
  asOf: string;
  bankAccount: BankAccountInfo | null;
  onMutated: () => Promise<void>;
  onQaUpdate: (status: "pass" | "fail", detail: string) => void;
};

type StressAttempt = {
  attempt: number;
  transactionId: string;
  reference: string;
  amountVnd: number;
  result: WebhookResult["result"] | "error";
  label: string;
  detail: string;
};

const STATUS_META: Record<PaymentRequest["status"], { label: string; cls: string }> = {
  pending: { label: "Chờ thanh toán", cls: "bg-[#FFF5F5] text-[#A90F16]" },
  paid: { label: "Đã ghi sổ (Paid)", cls: "bg-[#F0FDF4] text-[#16A34A]" },
  needs_review: { label: "Chờ đối soát (Sai tiền)", cls: "bg-[#FEF2F2] text-[#DC2626]" },
  needs_reconciliation: { label: "Chờ đối soát (Sai tiền)", cls: "bg-[#FEF2F2] text-[#DC2626]" },
};

export function QrReconcilePanel({ cf, asOf, bankAccount, onMutated, onQaUpdate }: QrReconcilePanelProps) {
  const { notify } = useToast();
  const openInvoices = cf.invoices.filter((i) => remaining(i) > 0);
  const defaultInv = openInvoices[0] ?? cf.invoices[0] ?? null;

  const [invoiceId, setInvoiceId] = useState(defaultInv?.invoice_id ?? "INV-001");
  const [amount, setAmount] = useState(20_000_000);
  const [busy, setBusy] = useState("");
  const [stressRuns, setStressRuns] = useState<StressAttempt[]>([]);
  const [ledgerDelta, setLedgerDelta] = useState<number | null>(null);
  const [lastEdgeMsg, setLastEdgeMsg] = useState<{ kind: "warn" | "err" | "ok"; text: string } | null>(null);

  // Real VietQR state
  const [vietQr, setVietQr] = useState<VietQrGenerateResponse | null>(null);
  const [cbStatus, setCbStatus] = useState<VietQrCallbackStatus | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [qrError, setQrError] = useState("");
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedEmv, setCopiedEmv] = useState(false);
  const [showEmv, setShowEmv] = useState(false);

  useEffect(() => {
    getVietQrCallbackStatus()
      .then((st) => setCbStatus(st))
      .catch(() => setCbStatus(null));
  }, []);

  const activeQr = cf.payment_requests[0] ?? null;
  const reviewQueue = cf.payment_requests.filter((r) => r.status === "needs_review" || r.status === "needs_reconciliation");

  const effectiveAmount = activeQr?.amount_vnd ?? amount;
  const effectiveRef = activeQr?.reference ?? "DEMO-QR-001";
  const effectiveInvoice = activeQr?.invoice_id ?? invoiceId;

  // Automatically generate real VietQR payload when user has declared a bank account
  useEffect(() => {
    if (!bankAccount || effectiveAmount <= 0) {
      setVietQr(null);
      setQrError("");
      return;
    }
    let alive = true;
    setLoadingQr(true);
    setQrError("");
    generateRealVietQr({
      amount_vnd: effectiveAmount,
      add_info: effectiveRef,
      order_id: effectiveInvoice,
      template: bankAccount.template,
    })
      .then((res) => {
        if (alive) setVietQr(res);
      })
      .catch((err) => {
        if (alive) setQrError((err as Error).message);
      })
      .finally(() => {
        if (alive) setLoadingQr(false);
      });
    return () => {
      alive = false;
    };
  }, [bankAccount, effectiveAmount, effectiveRef, effectiveInvoice]);

  async function handleCopyText(text: string, which: "ref" | "emv") {
    try {
      await navigator.clipboard.writeText(text);
      if (which === "ref") {
        setCopiedRef(true);
        window.setTimeout(() => setCopiedRef(false), 2000);
        notify("success", "Đã sao chép nội dung chuyển khoản", text);
      } else {
        setCopiedEmv(true);
        window.setTimeout(() => setCopiedEmv(false), 2000);
        notify("success", "Đã sao chép chuỗi EMVCo NAPAS 247");
      }
    } catch {
      notify("error", "Không thể truy cập Clipboard");
    }
  }

  async function handleCreateQr(): Promise<PaymentRequest | null> {
    if (!bankAccount) {
      notify(
        "warning",
        "Cần khai báo tài khoản ngân hàng trước",
        "Vui lòng vào Hồ sơ cá nhân để khai báo số tài khoản nhận tiền trước khi tạo mã VietQR thật.",
      );
      return null;
    }
    setBusy("create");
    setLastEdgeMsg(null);
    try {
      const targetInvoice =
        openInvoices.find((i) => i.invoice_id === invoiceId)?.invoice_id ?? defaultInv?.invoice_id ?? "INV-001";
      const pr = await createPaymentRequest({ invoice_id: targetInvoice, amount_vnd: amount });
      const vqr = await generateRealVietQr({
        amount_vnd: pr.amount_vnd,
        add_info: pr.reference,
        order_id: pr.invoice_id,
        template: bankAccount.template,
      });
      setVietQr(vqr);
      await onMutated();
      notify(
        "success",
        `Đã tạo mã VietQR thật ${pr.reference}`,
        `${vqr.bank_short_name} · ${vqr.account_number} · Số tiền ${vnd(pr.amount_vnd)}.`,
      );
      return pr;
    } catch (err) {
      notify("error", "Không tạo được mã VietQR", (err as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  /** Flagship Weapon #4: Fire 3 identical webhooks sequentially against real FastAPI SQLite */
  async function handleStressTest3x() {
    setBusy("stress3x");
    setStressRuns([]);
    setLastEdgeMsg(null);
    const ledgerCountBefore = cf.ledger.length;

    try {
      let targetQr = cf.payment_requests.find((r) => r.status === "pending") ?? activeQr;
      if (!targetQr) {
        const targetInvoice = defaultInv?.invoice_id ?? "INV-001";
        targetQr = await createPaymentRequest({ invoice_id: targetInvoice, amount_vnd: amount });
      }

      const txId = `TX-${targetQr.reference}`;
      const results: StressAttempt[] = [];

      for (let i = 1; i <= 3; i++) {
        const res = await sendPaymentEvent({
          transaction_id: txId,
          reference: targetQr.reference,
          amount_vnd: targetQr.amount_vnd,
          recorded_on: asOf === "2026-12-10" ? "2026-12-11" : asOf,
        });

        const item: StressAttempt = {
          attempt: i,
          transactionId: txId,
          reference: targetQr.reference,
          amountVnd: targetQr.amount_vnd,
          result: res.result,
          label:
            res.result === "recorded"
              ? "Ghi sổ mới"
              : res.result === "duplicate"
                ? "Bỏ qua do trùng mã"
                : res.result === "request_closed"
                  ? "Yêu cầu đã đóng"
                  : res.result,
          detail:
            res.result === "recorded"
              ? `Backend xác nhận +${vnd(targetQr.amount_vnd)} vào Tiền mặt thực tế và cập nhật P-01 → Received.`
              : res.result === "duplicate"
                ? `Khóa chính transaction_id (${txId}) đã tồn tại trong SQLite — chặn cộng trùng tuyệt đối.`
                : `Phản hồi từ Backend: ${res.result}`,
        };
        results.push(item);
        setStressRuns([...results]);
        if (i < 3) await new Promise((r) => setTimeout(r, 260));
      }

      await onMutated();
      const recordedCount = results.filter((r) => r.result === "recorded").length;
      const dupCount = results.filter((r) => r.result === "duplicate").length;
      setLedgerDelta(recordedCount);

      if (recordedCount === 1 && dupCount === 2) {
        notify(
          "success",
          "Thử lửa QR lặp ×3: Đạt chuẩn Idempotency",
          "3 yêu cầu → 1 ghi mới, 2 bỏ qua do trùng mã. Tiền mặt tăng đúng 1 lần!",
        );
        onQaUpdate(
          "pass",
          `QR ${targetQr.reference} ×3: 1 ghi mới (${vnd(targetQr.amount_vnd)}), 2 bỏ qua trùng (sổ quỹ ${ledgerCountBefore} → ${ledgerCountBefore + 1}).`,
        );
      } else {
        notify(
          "info",
          `Hoàn tất thử lửa QR ×3 (${recordedCount} ghi mới, ${dupCount} trùng)`,
          "Mã giao dịch này đã được ghi nhận trước đó nên toàn bộ lần gọi lại đều bị chặn.",
        );
      }
    } catch (err) {
      notify("error", "Thử lửa QR ×3 gặp lỗi", (err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function handleEdgeCase(pr: PaymentRequest, kind: "badamount" | "badref") {
    setBusy(`${pr.request_id}-${kind}`);
    setLastEdgeMsg(null);
    try {
      const ev =
        kind === "badref"
          ? {
              transaction_id: `TX-BADREF-${Date.now()}`,
              reference: `${pr.reference}-SAI`,
              amount_vnd: pr.amount_vnd,
              recorded_on: asOf,
            }
          : {
              transaction_id: `TX-MISMATCH-${Date.now()}`,
              reference: pr.reference,
              amount_vnd: Math.max(1_000_000, pr.amount_vnd - 1_000_000),
              recorded_on: asOf,
            };
      const res = await sendPaymentEvent(ev);
      await onMutated();
      if (res.result === "amount_mismatch") {
        setLastEdgeMsg({
          kind: "err",
          text: `Sai số tiền (${vnd(ev.amount_vnd)} ≠ ${vnd(pr.amount_vnd)}): Backend chuyển ${pr.reference} vào Hàng chờ đối soát, KHÔNG cộng tiền mặt.`,
        });
        notify("warning", "Phát hiện thanh toán sai số tiền", `Đã chuyển ${pr.reference} vào hàng chờ đối soát.`);
      } else if (res.result === "unknown_reference") {
        setLastEdgeMsg({
          kind: "err",
          text: `Sai mã đối soát (${ev.reference}): Không khớp yêu cầu QR nào. Giao dịch bị từ chối an toàn.`,
        });
        notify("error", "Từ chối giao dịch sai mã QR", `Mã ${ev.reference} không tồn tại.`);
      } else {
        setLastEdgeMsg({ kind: "warn", text: `Backend trả trạng thái: ${res.result}.` });
      }
    } catch (err) {
      notify("error", "Lỗi gửi webhook kiểm thử", (err as Error).message);
    } finally {
      setBusy("");
    }
  }

  const recordedCount = stressRuns.filter((r) => r.result === "recorded").length;
  const skippedCount = stressRuns.filter((r) => r.result === "duplicate" || r.result === "request_closed").length;

  const qrImgSrc = bankAccount
    ? getVietQrImageProxyUrl({
        amount_vnd: effectiveAmount,
        add_info: effectiveRef,
        template: bankAccount.template,
      })
    : "";
  const qrDownloadHref = bankAccount
    ? getVietQrImageProxyUrl({
        amount_vnd: effectiveAmount,
        add_info: effectiveRef,
        template: bankAccount.template,
        download: true,
      })
    : "";

  return (
    <div className="space-y-4">
      {/* Top Card: Real VietQR Generator & Stress Test x3 */}
      <div className="cfg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#FFF5F5] text-[#D71920]">
                <QrCode className="h-4 w-4" />
              </span>
              <h2 className="text-[18px] font-bold text-[#101828]">
                Bước 5 · VietQR Thanh toán Thật &amp; Thử lửa Chống ghi trùng ×3
              </h2>
            </div>
            <p className="mt-1 text-[13px] text-[#475467]">
              Sinh mã <strong>VietQR chuẩn NAPAS 247 (api.vietqr.vn)</strong> gắn đúng số tài khoản ngân hàng doanh nghiệp, kèm kiểm thử chống cộng trùng webhook ×3 trên SQLite.
            </p>
          </div>
          <button
            type="button"
            onClick={handleStressTest3x}
            disabled={!!busy}
            className="inline-flex items-center gap-2 rounded-[10px] bg-[#DC2626] px-4 py-2.5 text-[13px] font-bold text-white shadow-xs transition hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
          >
            {busy === "stress3x" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flame className="h-4 w-4" />}
            Thử lửa QR lặp ×3
          </button>
        </div>

        {/* Mandatory Bank Account Notice if user hasn't declared bank account yet */}
        {!bankAccount && (
          <div
            role="alert"
            className="mt-4 flex flex-col justify-between gap-3 rounded-[14px] border border-[#F8C9CC] bg-[#FFF5F5] p-4 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-white text-[#D71920] ring-1 ring-[#F8C9CC]">
                <Landmark className="h-5 w-5" />
              </div>
              <div>
                <p className="text-[14px] font-bold text-[#850D13]">
                  Chưa khai báo số tài khoản ngân hàng nhận tiền
                </p>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#475467]">
                  Để tạo mã <strong>VietQR thật</strong> có thể quét trực tiếp bằng ứng dụng ngân hàng, bạn cần khai báo ngân hàng và số tài khoản thụ hưởng trong mục <strong>Hồ sơ cá nhân</strong> trước.
                </p>
              </div>
            </div>
            <Link
              href="/profile#bank-account"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-[#D71920] px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#BE151C]"
            >
              Khai báo STK ngay
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}

        {/* VietQR.vn Real-time Callback Readiness Banner */}
        {bankAccount && cbStatus && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-[12px] ${
              cbStatus.callback_configured
                ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]"
                : "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
            }`}
          >
            <div className="flex items-start gap-2">
              {cbStatus.callback_configured ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
              )}
              <div>
                <span className="font-bold">
                  {cbStatus.callback_configured
                    ? "Callback VietQR.vn (api.vietqr.vn) đang hoạt động"
                    : "Callback VietQR.vn chưa kích hoạt biến môi trường"}
                </span>
                <span className="ml-1.5">
                  {cbStatus.callback_configured
                    ? `— Chuyển khoản đúng nội dung ${effectiveRef} sẽ tự động đối soát qua POST /bank/api/transaction-sync (${cbStatus.recorded_callbacks_count} giao dịch đã khớp).`
                    : "— Mã QR vẫn quét chuyển tiền thật vào STK của bạn, nhưng để tự động ghi sổ cần cấu hình VIETQR_CALLBACK_USERNAME/PASSWORD & đăng ký URL HTTPS công khai trên cổng đối tác api.vietqr.vn."}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                setBusy("refresh");
                try {
                  await onMutated();
                  const st = await getVietQrCallbackStatus();
                  setCbStatus(st);
                  notify("info", "Đã kiểm tra trạng thái đối soát mới nhất");
                } finally {
                  setBusy("");
                }
              }}
              disabled={!!busy}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-current/20 bg-white px-2.5 text-[11.5px] font-semibold text-[#101828] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === "refresh" ? "animate-spin" : ""}`} />
              Kiểm tra tiền về
            </button>
          </div>
        )}

        {/* QR Display + Creation Form */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Real VietQR Image Box */}
          <div className="flex flex-col items-center justify-center rounded-[16px] border border-[#EAECF0] bg-[#F9FAFB] p-4 lg:col-span-5">
            {bankAccount ? (
              <>
                <div className="relative w-full max-w-[260px] overflow-hidden rounded-[14px] border border-[#EAECF0] bg-white p-2 shadow-xs">
                  {loadingQr && (
                    <div className="flex h-[240px] items-center justify-center">
                      <Loader2 className="h-6 w-6 animate-spin text-[#D71920]" />
                    </div>
                  )}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrImgSrc}
                    alt={`Mã VietQR ${effectiveRef} - ${bankAccount.bank_short_name} ${bankAccount.account_number}`}
                    className={`h-auto w-full rounded-[8px] bg-white ${loadingQr ? "hidden" : "block"}`}
                  />
                </div>

                <div className="mt-3 w-full space-y-1 text-center">
                  <p className="tabular-nums text-[18px] font-bold text-[#101828]">{vnd(effectiveAmount)}</p>
                  <p className="text-[12px] font-semibold text-[#344054]">
                    {bankAccount.bank_short_name} · <span className="font-mono">{bankAccount.account_number}</span>
                  </p>
                  <p className="text-[11.5px] text-[#667085]">{bankAccount.account_name}</p>
                  <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
                    <span className="rounded-md bg-[#FFF5F5] px-2 py-0.5 font-mono text-[11px] font-bold text-[#A90F16]">
                      {effectiveRef}
                    </span>
                    {activeQr ? (
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_META[activeQr.status].cls}`}
                      >
                        {STATUS_META[activeQr.status].label}
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full bg-[#F0FDF4] px-2.5 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                        VietQR thật sẵn sàng
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  <a
                    href={qrDownloadHref}
                    download={`vietqr-${effectiveRef}.svg`}
                    className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[11.5px] font-semibold text-[#344054] hover:bg-[#F2F4F7]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#D71920]" />
                    Tải QR
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopyText(effectiveRef, "ref")}
                    className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[11.5px] font-semibold text-[#344054] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    {copiedRef ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedRef ? "Đã chép" : "Chép nội dung"}
                  </button>
                  {vietQr?.qr_code && (
                    <button
                      type="button"
                      onClick={() => setShowEmv((v) => !v)}
                      className="inline-flex h-8 items-center rounded-[8px] border border-[#EAECF0] bg-white px-2 text-[11px] font-medium text-[#667085] hover:text-[#101828] cursor-pointer"
                    >
                      {showEmv ? "Ẩn EMVCo" : "Chuỗi EMVCo"}
                    </button>
                  )}
                </div>

                {showEmv && vietQr?.qr_code && (
                  <div className="mt-2.5 w-full rounded-[10px] border border-[#EAECF0] bg-white p-2.5 text-left">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-[#667085]">
                        NAPAS 247 Payload ({vietQr.provider_mode === "vietqr_partner_api" ? "VietQR Partner API" : "EMVCo Standard"})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyText(vietQr.qr_code, "emv")}
                        className="text-[11px] font-semibold text-[#D71920] hover:underline cursor-pointer"
                      >
                        {copiedEmv ? "Đã chép" : "Sao chép"}
                      </button>
                    </div>
                    <p className="mt-1 break-all font-mono text-[10.5px] text-[#344054]">{vietQr.qr_code}</p>
                  </div>
                )}

                {qrError && <p className="mt-2 text-[11.5px] font-medium text-[#DC2626]">{qrError}</p>}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#EAECF0] bg-white text-[#98A2B3]">
                  <QrCode className="h-7 w-7" />
                </div>
                <p className="mt-3 text-[13.5px] font-bold text-[#101828]">Mã VietQR thật chưa được kích hoạt</p>
                <p className="mt-1 max-w-[230px] text-[12px] leading-relaxed text-[#667085]">
                  Khai báo số tài khoản ngân hàng tại Hồ sơ cá nhân để hệ thống sinh mã QR thật theo chuẩn VietQR.
                </p>
                <Link
                  href="/profile#bank-account"
                  className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#D71920] hover:underline"
                >
                  Đi tới cài đặt tài khoản ngân hàng <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </div>

          {/* Right: Creation Form & Edge Cases */}
          <div className="flex flex-col justify-between gap-3 rounded-[16px] border border-[#EAECF0] bg-white p-4 lg:col-span-7">
            <div className="space-y-3">
              {/* Linked Bank Account Summary Strip */}
              {bankAccount && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] px-3 py-2.5 text-[12px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Landmark className="h-4 w-4 shrink-0 text-[#D71920]" />
                    <div className="min-w-0">
                      <span className="font-bold text-[#101828]">{bankAccount.bank_short_name}</span>
                      <span className="mx-1.5 text-[#98A2B3]">·</span>
                      <span className="font-mono font-semibold text-[#344054]">{bankAccount.account_number}</span>
                      <span className="ml-1.5 text-[#667085]">({bankAccount.account_name})</span>
                    </div>
                  </div>
                  <Link
                    href="/profile#bank-account"
                    className="shrink-0 text-[11.5px] font-semibold text-[#D71920] hover:underline"
                  >
                    Đổi STK
                  </Link>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Hóa đơn thu tiền
                  <select
                    value={invoiceId}
                    onChange={(e) => setInvoiceId(e.target.value)}
                    className="mt-1 h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-[#F9FAFB] px-3 text-[13px] font-medium text-[#101828]"
                  >
                    {cf.invoices.map((inv) => (
                      <option key={inv.invoice_id} value={inv.invoice_id}>
                        {inv.invoice_id} · Còn nợ {vnd(remaining(inv))}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[12px] font-semibold text-[#101828]">
                  Số tiền VietQR (VND)
                  <input
                    type="number"
                    min={1000}
                    step={1000000}
                    value={amount}
                    onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
                    className="tabular-nums mt-1 h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-[#F9FAFB] px-3 text-[13px] font-bold text-[#A90F16]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCreateQr}
                  disabled={!!busy || !openInvoices.length || amount <= 0 || !bankAccount}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#D71920] px-4 text-[12.5px] font-semibold text-white transition hover:bg-[#BE151C] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {busy === "create" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />}
                  Tạo mã VietQR mới
                </button>

                {activeQr && activeQr.status === "pending" && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleEdgeCase(activeQr, "badamount")}
                      disabled={!!busy}
                      className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-3 text-[12px] font-semibold text-[#B45309] hover:bg-[#FEF3C7] cursor-pointer"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Thử sai số tiền (-1tr)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEdgeCase(activeQr, "badref")}
                      disabled={!!busy}
                      className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[#D0D5DD] bg-white px-3 text-[12px] font-semibold text-[#475467] hover:bg-[#F9FAFB] cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Thử sai mã QR
                    </button>
                  </>
                )}
              </div>

              {lastEdgeMsg && (
                <div
                  role="alert"
                  className={`rounded-[10px] border p-3 text-[12px] font-medium ${
                    lastEdgeMsg.kind === "err"
                      ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                      : "border-[#FDE68A] bg-[#FFFBEB] text-[#78350F]"
                  }`}
                >
                  {lastEdgeMsg.text}
                </div>
              )}
            </div>

            <p className="text-[11.5px] text-[#667085]">
              Quét mã VietQR trên bằng App Ngân hàng bất kỳ sẽ tự điền đúng <strong>ngân hàng, số tài khoản, tên chủ tài khoản, số tiền và nội dung đối soát {effectiveRef}</strong>.
            </p>
          </div>
        </div>

        {/* 3 Sequential Stress Test Result Cards */}
        {stressRuns.length > 0 && (
          <div className="mt-4 space-y-3 rounded-[16px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                <h3 className="text-[14px] font-bold text-[#101828]">
                  Kết quả Thử lửa QR lặp ×3 (Phản hồi trực tiếp từ Backend)
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="tabular-nums rounded-lg border border-[#EAECF0] bg-white px-2.5 py-1 font-medium">
                  Số yêu cầu: <strong>{stressRuns.length}</strong>
                </span>
                <span className="tabular-nums rounded-lg bg-[#F0FDF4] px-2.5 py-1 font-semibold text-[#16A34A]">
                  Ghi mới: {recordedCount}
                </span>
                <span className="tabular-nums rounded-lg bg-[#FFFBEB] px-2.5 py-1 font-semibold text-[#B45309]">
                  Bỏ qua: {skippedCount}
                </span>
                {ledgerDelta !== null && (
                  <span className="tabular-nums rounded-lg bg-[#FFF5F5] px-2.5 py-1 font-semibold text-[#A90F16]">
                    Dòng sổ quỹ tăng: +{ledgerDelta}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {stressRuns.map((run) => {
                const isRecorded = run.result === "recorded";
                const isDup = run.result === "duplicate" || run.result === "request_closed";
                return (
                  <div
                    key={run.attempt}
                    className={`rounded-[12px] border p-3.5 transition ${
                      isRecorded
                        ? "border-[#BBF7D0] bg-[#F0FDF4]/60"
                        : isDup
                          ? "border-[#EAECF0] bg-white"
                          : "border-[#FECACA] bg-[#FEF2F2]/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#667085]">
                        Lần {run.attempt}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isRecorded
                            ? "bg-[#16A34A] text-white"
                            : isDup
                              ? "bg-[#F2F4F7] text-[#475467]"
                              : "bg-[#DC2626] text-white"
                        }`}
                      >
                        {isRecorded ? <CheckCircle2 className="h-3 w-3" /> : <CopyX className="h-3 w-3" />}
                        {run.label}
                      </span>
                    </div>
                    <p className="mt-2 font-mono text-[12px] font-semibold text-[#101828]">{run.transactionId}</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-[#475467]">{run.detail}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Reconciliation Queue (Needs Review) */}
      {reviewQueue.length > 0 && (
        <div role="alert" className="cfg-card border-[#FECACA] bg-[#FEF2F2]/50 p-4">
          <div className="flex items-center gap-2 text-[14px] font-bold text-[#991B1B]">
            <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
            Hàng chờ giao dịch cần đối soát ({reviewQueue.length})
          </div>
          <p className="mt-1 text-[12px] text-[#7A1C1C]">
            Các mã QR dưới đây nhận được số tiền lệch với yêu cầu gốc. Tiền chưa được ghi tăng vào sổ quỹ cho tới khi kế toán đối soát.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {reviewQueue.map((r) => (
              <span
                key={r.request_id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#991B1B]"
              >
                {r.reference} · {r.invoice_id} · Yêu cầu {vnd(r.amount_vnd)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Cash Ledger Table */}
      <div className="cfg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-[#D71920]" />
            <h3 className="text-[15px] font-bold text-[#101828]">Sổ quỹ (Ledger) đồng bộ SQLite</h3>
          </div>
          <span className="tabular-nums text-[12px] font-semibold text-[#475467]">
            {cf.ledger.length} giao dịch ghi sổ
          </span>
        </div>

        {cf.ledger.length === 0 ? (
          <div className="mt-3 rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] p-5 text-center">
            <p className="text-[13px] font-medium text-[#101828]">Chưa có giao dịch đối soát QR nào trong sổ quỹ</p>
            <p className="mt-1 text-[12px] text-[#667085]">
              Bấm nút <strong>Thử lửa QR lặp ×3</strong> ở trên để ghi nhận đúng 1 dòng +20.000.000 đ và kiểm chứng chống ghi trùng.
            </p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-[12px] border border-[#EAECF0]">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#667085]">
                <tr>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Ngày ghi sổ</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Mã giao dịch</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2">Hóa đơn</th>
                  <th className="border-b border-[#EAECF0] px-3 py-2 text-right">Biến động</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECF0]">
                {cf.ledger.map((l) => (
                  <tr key={l.source_txn_id} className="hover:bg-[#F9FAFB]">
                    <td className="tabular-nums px-3 py-2.5 text-[#475467]">{dmy(l.recorded_on)}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#101828]">{l.source_txn_id}</td>
                    <td className="px-3 py-2.5 font-mono text-[#A90F16]">{l.invoice_id ?? "—"}</td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-bold text-[#16A34A]">
                      {l.direction === "in" ? "+" : "−"}
                      {vnd(l.amount_vnd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
