"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import {
  getCashflow,
  getHealth,
  remaining,
  resetDemo,
  setDemoClock,
  runScenario,
  type Cashflow,
  type DemoPreset,
  type ForecastPoint,
  type StockView,
  type SystemHealth,
} from "@/lib/api";
import { getAuthMe, getZaloLoginUrl, logoutAuth, type EnterpriseUser } from "@/lib/auth";
import { dmy, vnd } from "@/lib/format";
import { INITIAL_QA_CHECKS, type QaCheckItem, type QaScenarioId } from "@/lib/qa";
import { useToast } from "@/components/ui/ToastProvider";
import { AppShell, type NotificationAlertItem } from "@/components/layout/AppShell";
import { DemoControlBar } from "@/components/DemoControlBar";
import { LiveKpiHeader } from "@/components/LiveKpiHeader";
import { WorkflowStepper, type StepId } from "@/components/WorkflowStepper";
import { ExcelImportPanel } from "@/components/ExcelImportPanel";
import { BarcodeFulfillPanel } from "@/components/BarcodeFulfillPanel";
import { InboundOcrPanel } from "@/components/InboundOcrPanel";
import { PromiseAiPanel } from "@/components/PromiseAiPanel";
import { CashflowChartCard } from "@/components/CashflowChartCard";
import { DualAdvisoryCard } from "@/components/DualAdvisoryCard";
import { QrReconcilePanel } from "@/components/QrReconcilePanel";
import { ZaloReminderDialog, type ZaloReminderTarget } from "@/components/ZaloReminderDialog";
import { RoiProofDrawer } from "@/components/RoiProofDrawer";

const STEP_TITLES: Record<StepId, string> = {
  1: "Nhập đơn hàng Excel & Kiểm soát SKU",
  2: "Quét Barcode Xuất kho & Hóa đơn PDF",
  3: "OCR Hóa đơn Đầu vào & Phải trả",
  4: "Tổng quan Dòng tiền & AI Dự báo",
  5: "Đối soát QR & Sổ quỹ",
};

function parseStep(raw: string | null, fallback: StepId): StepId {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return fallback;
}

export function CashflowWorkspace({ initialStep = 4 }: { initialStep?: StepId }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const urlStep = parseStep(searchParams.get("step"), initialStep);
  const welcomeParam = searchParams.get("welcome");

  // Unified Enterprise Auth Gate State
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<EnterpriseUser | null>(null);

  const [asOf, setAsOf] = useState<string>(process.env.NEXT_PUBLIC_AS_OF || "2026-12-10");
  const [activeStep, setActiveStep] = useState<StepId>(urlStep);

  useEffect(() => {
    setActiveStep(urlStep);
  }, [urlStep]);

  const [cf, setCf] = useState<Cashflow | null>(null);
  const [loadingCf, setLoadingCf] = useState(true);
  const [cfError, setCfError] = useState("");

  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [healthError, setHealthError] = useState(false);

  // What-if Simulation State
  const [whatIfActive, setWhatIfActive] = useState(false);
  const [delayDays, setDelayDays] = useState(3);
  const [selectedPromiseId, setSelectedPromiseId] = useState("PROM-001");
  const [whatIfScenario, setWhatIfScenario] = useState<(StockView & { forecast: ForecastPoint[] }) | null>(null);
  const [whatIfLoading, setWhatIfLoading] = useState(false);
  const [whatIfError, setWhatIfError] = useState("");

  // Drawers & Modals
  const [zaloTarget, setZaloTarget] = useState<ZaloReminderTarget | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  // Honest live QA verification state & reset epoch counter
  const [qaChecks, setQaChecks] = useState<QaCheckItem[]>(INITIAL_QA_CHECKS);
  const [resetVersion, setResetVersion] = useState(0);

  const updateQaCheck = useCallback((id: QaScenarioId, status: "pass" | "fail", detail: string) => {
    const now = new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setQaChecks((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status, detail, verifiedAt: now } : item)),
    );
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await getHealth();
      setHealth(h);
      setHealthError(false);
    } catch {
      setHealthError(true);
    }
  }, []);

  const refreshCashflow = useCallback(
    async (overrideDate?: string) => {
      const targetDay = overrideDate || asOf;
      setLoadingCf(true);
      try {
        const data = await getCashflow(targetDay);
        setCf(data);
        setCfError("");
      } catch (err) {
        setCfError((err as Error).message);
      } finally {
        setLoadingCf(false);
      }
    },
    [asOf],
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshCashflow(), refreshHealth()]);
  }, [refreshCashflow, refreshHealth]);

  useEffect(() => {
    let alive = true;
    getAuthMe()
      .then((res) => {
        if (!alive) return;
        if (!res.authenticated || !res.user) {
          router.replace("/login");
          return;
        }
        setUser(res.user);
        setAuthChecking(false);
        if (welcomeParam === "1") {
          notify("success", `Chào mừng ${res.user.full_name}`, "Tài khoản CashFlow Guard AI của bạn đã sẵn sàng.");
        }
      })
      .catch(() => {
        if (!alive) return;
        router.replace("/login");
      });
    return () => {
      alive = false;
    };
  }, [router, welcomeParam, notify]);

  useEffect(() => {
    if (!user) return;
    refreshAll();
  }, [user, refreshAll]);

  // Eligible future approved promises for What-if
  const eligiblePromises = useMemo(() => {
    if (!cf) return [];
    const anchor = cf.forecast[0]?.date ?? asOf;
    return cf.promises.filter((p) => p.status === "approved" && p.expected_on > anchor);
  }, [cf, asOf]);

  const effectivePromiseId = useMemo(() => {
    if (eligiblePromises.some((p) => p.promise_id === selectedPromiseId)) return selectedPromiseId;
    return eligiblePromises[0]?.promise_id ?? "";
  }, [eligiblePromises, selectedPromiseId]);

  useEffect(() => {
    if (whatIfActive && eligiblePromises.length === 0) {
      setWhatIfActive(false);
    }
  }, [whatIfActive, eligiblePromises.length]);

  useEffect(() => {
    if (!whatIfActive || !effectivePromiseId || !cf) {
      setWhatIfScenario(null);
      setWhatIfError("");
      return;
    }
    let alive = true;
    setWhatIfLoading(true);
    setWhatIfError("");
    runScenario({
      promise_id: effectivePromiseId,
      delay_days: delayDays,
      as_of: cf.as_of,
    })
      .then((res) => {
        if (!alive) return;
        setWhatIfScenario(res);
        const low = res.forecast.reduce((m, p) => (p.balance_vnd < m.balance_vnd ? p : m), res.forecast[0]);
        if (low && res.decision_advisory) {
          updateQaCheck(
            "S05",
            "pass",
            `Mô phỏng What-if (+${delayDays} ngày): đáy dòng tiền ${vnd(low.balance_vnd)} · Cảnh báo Kép ${res.decision_advisory.level}.`,
          );
        }
      })
      .catch((err) => {
        if (alive) setWhatIfError((err as Error).message);
      })
      .finally(() => {
        if (alive) setWhatIfLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [whatIfActive, effectivePromiseId, delayDays, cf, updateQaCheck]);

  async function handleToggleDate() {
    const nextDate = asOf === "2026-12-10" ? "2026-12-11" : "2026-12-10";
    try {
      const clock = await setDemoClock(nextDate);
      setAsOf(clock.as_of);
      setWhatIfActive(false);
      notify("info", `Đã chuyển mốc dự báo sang ${dmy(clock.as_of)}`);
    } catch (error) {
      notify("warning", "Chưa đổi được đồng hồ demo", (error as Error).message);
    }
  }

  async function handleReset(preset: DemoPreset) {
    await resetDemo(preset);
    const nextDate = preset === "live_empty" ? new Date().toISOString().slice(0, 10) : "2026-12-10";
    setAsOf(nextDate);
    setWhatIfActive(false);
    setWhatIfScenario(null);
    setDelayDays(3);
    setQaChecks(INITIAL_QA_CHECKS);
    setResetVersion((v) => v + 1);
    await Promise.all([refreshCashflow(nextDate), refreshHealth()]);
  }

  async function handleLogout() {
    await logoutAuth();
    setUser(null);
    router.replace("/login");
  }

  async function handleConnectOa() {
    const { authorize_url } = await getZaloLoginUrl("oa");
    window.location.assign(authorize_url);
  }

  const activeView: StockView | null = whatIfActive && whatIfScenario ? whatIfScenario : cf;
  const priorityPromise =
    cf?.promises.find((p) => p.promise_id === activeView?.decision_advisory?.collect_first) ??
    cf?.promises.find((p) => p.status === "approved") ??
    null;

  // Build REAL financial alerts from live Backend data (never fabricated!)
  const realAlerts = useMemo<NotificationAlertItem[]>(() => {
    if (!cf) return [];
    const list: NotificationAlertItem[] = [];
    const adv = activeView?.decision_advisory;
    if (adv && (adv.level === "critical_cash_conflict" || adv.level === "cash_only")) {
      list.push({
        id: `adv-${adv.level}`,
        severity: "danger",
        title: adv.level === "critical_cash_conflict" ? "Xung đột Kho ↔ Dòng tiền" : "Cảnh báo thiếu hụt tiền mặt",
        description: `Đáy quỹ dự kiến ${vnd(cf.minimum_vnd ?? 0)}. Cần ưu tiên thu hồi công nợ trước khi nhập hàng toàn phần.`,
        timeLabel: `Mốc ${dmy(cf.as_of)}`,
      });
    } else if (adv && adv.level === "watch") {
      list.push({
        id: "adv-watch",
        severity: "warning",
        title: "Tồn kho dưới ngưỡng an toàn (ROP)",
        description: "Có mặt hàng dưới điểm đặt hàng lại, cần lập kế hoạch đặt hàng sớm.",
        timeLabel: `Mốc ${dmy(cf.as_of)}`,
      });
    }
    if (cf.pending_promises && cf.pending_promises.length > 0) {
      list.push({
        id: `pending-${cf.pending_promises.length}`,
        severity: "warning",
        title: `${cf.pending_promises.length} lời hẹn chưa xác định ngày`,
        description: `Tổng ${vnd(cf.pending_promises.reduce((s, p) => s + p.amount_vnd, 0))} chưa được tính vào dự báo dòng tiền.`,
        timeLabel: "Cần xác minh",
      });
    }
    (cf.warnings || []).forEach((w, idx) => {
      list.push({
        id: `warn-${idx}`,
        severity: "info",
        title: "Lưu ý dữ liệu sổ cái",
        description: w,
      });
    });
    return list;
  }, [cf, activeView]);

  const completedSteps: Record<StepId, boolean> = {
    1: qaChecks.find((c) => c.id === "S01")?.status === "pass",
    2: qaChecks.find((c) => c.id === "S02")?.status === "pass",
    3: qaChecks.find((c) => c.id === "S03")?.status === "pass",
    4:
      qaChecks.find((c) => c.id === "S04")?.status === "pass" ||
      qaChecks.find((c) => c.id === "S05")?.status === "pass",
    5: qaChecks.find((c) => c.id === "S06")?.status === "pass",
  };

  const qaPassCount = qaChecks.filter((c) => c.status === "pass").length;

  if (authChecking || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
          <p className="text-[13.5px] font-medium text-[#475467]">Đang xác thực phiên đăng nhập…</p>
        </div>
      </div>
    );
  }

  return (
    <AppShell
      user={user}
      pageTitle={STEP_TITLES[activeStep]}
      breadcrumbs={[
        { label: "CashFlow Guard AI", href: "/dashboard" },
        { label: `Bước ${activeStep}` },
      ]}
      activeStep={activeStep}
      onSelectStep={setActiveStep}
      notifications={realAlerts}
      headerActions={
        <DemoControlBar
          asOf={asOf}
          onToggleDate={handleToggleDate}
          onReset={handleReset}
          health={health}
          healthError={healthError}
          user={user}
          onLogout={handleLogout}
          onConnectOa={handleConnectOa}
          onOpenEvidence={() => setEvidenceOpen(true)}
          qaPassCount={qaPassCount}
          qaTotalCount={qaChecks.length}
          onExportedXlsx={(ok, detail) => updateQaCheck("S07", ok ? "pass" : "fail", detail)}
        />
      }
    >
      <div className="space-y-4">
        {/* Global Backend Error Banner */}
        {cfError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-[13.5px] text-[#991B1B]"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 text-[#DC2626]" />
              <div>
                <p className="font-bold">Không thể đồng bộ dữ liệu tài chính từ Backend</p>
                <p className="text-[12.5px]">{cfError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#FECACA] bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-[#DC2626] transition hover:bg-[#FFF5F5] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Thử kết nối lại
            </button>
          </div>
        )}

        {/* Dải 4 KPI sống */}
        <LiveKpiHeader
          cf={cf}
          loading={loadingCf}
          whatIfActive={whatIfActive}
          whatIfForecast={whatIfScenario?.forecast ?? null}
          onSelectStep={(s) => setActiveStep(s as StepId)}
        />

        {/* Stepper 5 bước */}
        <WorkflowStepper
          activeStep={activeStep}
          onSelectStep={setActiveStep}
          completedSteps={completedSteps}
        />

        {/* Workspace 1-Cửa: Left Operational Panel + Right Live Analytics & Dual Advisory */}
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
          {/* Left Column: Active Step Workflow */}
          <div key={`step-pane-${resetVersion}`} className="space-y-4 xl:col-span-7">
            {activeStep === 1 && (
              <ExcelImportPanel
                onMutated={refreshAll}
                onQaUpdate={(st, detail) => updateQaCheck("S01", st, detail)}
                onNextStep={() => setActiveStep(2)}
              />
            )}

            {activeStep === 2 && (
              <BarcodeFulfillPanel
                asOf={asOf}
                onMutated={refreshAll}
                onQaUpdate={(st, detail) => updateQaCheck("S02", st, detail)}
                onNextStep={() => setActiveStep(3)}
              />
            )}

            {activeStep === 3 && (
              <InboundOcrPanel
                onMutated={refreshAll}
                onQaUpdate={(st, detail) => updateQaCheck("S03", st, detail)}
                onNextStep={() => setActiveStep(4)}
              />
            )}

            {activeStep === 4 && cf && (
              <PromiseAiPanel
                cf={cf}
                asOf={asOf}
                onMutated={refreshAll}
                onOpenZalo={(target) => setZaloTarget(target)}
                onQaS04Update={(st, detail) => updateQaCheck("S04", st, detail)}
              />
            )}

            {activeStep === 5 && cf && (
              <QrReconcilePanel
                cf={cf}
                asOf={asOf}
                bankAccount={user.bank_account ?? null}
                onMutated={refreshAll}
                onQaUpdate={(st, detail) => updateQaCheck("S06", st, detail)}
              />
            )}

            {(activeStep === 4 || activeStep === 5) && !cf && loadingCf && (
              <div className="cfg-card h-72 animate-pulse p-5">
                <div className="h-5 w-56 rounded bg-[#EAECF0]" />
                <div className="mt-4 h-32 w-full rounded-xl bg-[#F2F4F7]" />
              </div>
            )}
          </div>

          {/* Right Column: Always-visible Decision Intelligence & 7-Day Financial Chart */}
          <aside className="space-y-4 xl:col-span-5">
            {cf ? (
              <>
                <DualAdvisoryCard
                  advisory={activeView?.decision_advisory}
                  items={activeView?.items}
                  warnings={activeView?.warnings}
                  baselineForecast={cf.forecast}
                  whatIfActive={whatIfActive}
                  whatIfForecast={whatIfScenario?.forecast ?? null}
                  priorityPromise={priorityPromise}
                  pendingPromises={cf.pending_promises}
                  onOpenZalo={(p) =>
                    setZaloTarget({
                      recipient: "Chị Lan · Quán Cà Phê Mộc",
                      invoiceId: p.invoice_id,
                      amountVnd: p.amount_vnd,
                      expectedOn: p.expected_on,
                      kind: "remind_due",
                    })
                  }
                  onAskPendingDate={(pp) =>
                    setZaloTarget({
                      recipient: "Chị Lan · Quán Cà Phê Mộc",
                      invoiceId: pp.bill_id,
                      amountVnd: pp.amount_vnd,
                      expectedOn: null,
                      kind: "ask_date",
                    })
                  }
                  onGoToStep={(s) => setActiveStep(s)}
                  onViewedFormula={() => {
                    if (cf.items?.[0]?.reorder_point === 19) {
                      updateQaCheck(
                        "S05",
                        "pass",
                        `Đã kiểm tra Cảnh báo Kép & công thức ROP (${cf.items[0].sku}: ROP=19, đề xuất ${cf.items[0].order_qty} thùng).`,
                      );
                    }
                  }}
                />

                <CashflowChartCard
                  asOf={cf.as_of}
                  actualBalanceVnd={cf.balance_vnd}
                  baseline={cf.forecast}
                  whatIfForecast={whatIfScenario?.forecast ?? null}
                  whatIfActive={whatIfActive}
                  whatIfLoading={whatIfLoading}
                  whatIfError={whatIfError}
                  delayDays={delayDays}
                  selectedPromiseId={effectivePromiseId}
                  eligiblePromises={eligiblePromises}
                  onToggleWhatIf={(enabled) => setWhatIfActive(enabled)}
                  onChangeDelay={setDelayDays}
                  onChangePromise={setSelectedPromiseId}
                  onLoadDemoScenario={() => handleReset("demo")}
                />

                {/* Compact Receivable & Payable Ledger Snapshot */}
                <div className="cfg-card p-4">
                  <h3 className="text-[14.5px] font-bold text-[#101828]">Tóm tắt Công nợ Sổ cái (SQLite)</h3>
                  <div className="mt-3 space-y-2 text-[12.5px]">
                    {cf.invoices.map((inv) => (
                      <div
                        key={inv.invoice_id}
                        className="flex items-center justify-between gap-2 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] px-3.5 py-2.5"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#101828]">{inv.invoice_id}</span>
                          <span className="ml-1.5 text-[#667085]">· Phải thu</span>
                          <p className="text-[11.5px] text-[#667085]">
                            Đã thu {vnd(inv.received_vnd)} / {vnd(inv.total_vnd)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="tabular-nums font-bold text-[#101828]">{vnd(remaining(inv))}</p>
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              remaining(inv) === 0
                                ? "bg-[#F0FDF4] text-[#16A34A]"
                                : inv.received_vnd > 0
                                  ? "bg-[#FFFBEB] text-[#D97706]"
                                  : "bg-[#FFF5F5] text-[#A90F16]"
                            }`}
                          >
                            {remaining(inv) === 0
                              ? "Đã thu đủ"
                              : inv.received_vnd > 0
                                ? "Thu một phần"
                                : "Chờ thu"}
                          </span>
                        </div>
                      </div>
                    ))}
                    {cf.payables.map((pay) => (
                      <div
                        key={pay.payable_id}
                        className="flex items-center justify-between gap-2 rounded-[12px] border border-[#EAECF0] bg-white px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#101828]">{pay.payable_id}</span>
                          <span className="ml-1.5 font-semibold text-[#DC2626]">· Phải trả</span>
                          <p className="truncate text-[11.5px] text-[#667085]">
                            {pay.description} · Hạn {dmy(pay.due_on)}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="tabular-nums font-bold text-[#DC2626]">{vnd(pay.amount_vnd)}</p>
                          <span className="inline-block rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10.5px] font-semibold text-[#DC2626]">
                            {pay.status === "open" ? "Chưa trả" : "Đã trả"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="cfg-card h-64 animate-pulse p-5" />
                <div className="cfg-card h-72 animate-pulse p-5" />
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Modals & Drawers */}
      <ZaloReminderDialog
        target={zaloTarget}
        zaloOaConnected={Boolean(user.zalo_oa_connected)}
        onConnectOa={handleConnectOa}
        onClose={() => setZaloTarget(null)}
      />
      <RoiProofDrawer
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
        checks={qaChecks}
        asOf={asOf}
        onUpdateCheck={updateQaCheck}
        onAfterQaRun={async (day) => {
          setAsOf(day);
          setWhatIfActive(false);
          await Promise.all([refreshCashflow(day), refreshHealth()]);
        }}
      />
    </AppShell>
  );
}
