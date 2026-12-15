"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  FileScan,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  ScanBarcode,
  Shield,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { logoutAuth, type EnterpriseUser } from "@/lib/auth";
import { BrandLogo } from "@/components/ui/BrandLogo";
import type { StepId } from "@/components/WorkflowStepper";

export type NotificationAlertItem = {
  id: string;
  severity: "danger" | "warning" | "info";
  title: string;
  description: string;
  timeLabel?: string;
};

type AppShellProps = {
  user: EnterpriseUser;
  pageTitle: string;
  breadcrumbs: Array<{ label: string; href?: string }>;
  activeStep?: StepId;
  onSelectStep?: (step: StepId) => void;
  headerActions?: ReactNode;
  notifications?: NotificationAlertItem[];
  children: ReactNode;
};

const WORKSPACE_NAV: Array<{
  step: StepId;
  label: string;
  shortDesc: string;
  Icon: typeof LayoutDashboard;
}> = [
  { step: 1, label: "Đơn hàng Excel", shortDesc: "Bước 1 · Kiểm lỗi SKU", Icon: FileSpreadsheet },
  { step: 2, label: "Xuất kho & PDF", shortDesc: "Bước 2 · Barcode · INV-001", Icon: ScanBarcode },
  { step: 3, label: "OCR Hóa đơn đầu vào", shortDesc: "Bước 3 · Công nợ phải trả", Icon: FileScan },
  { step: 4, label: "Tổng quan & AI Dự báo", shortDesc: "Bước 4 · PII · What-if · Kép", Icon: Sparkles },
  { step: 5, label: "Đối soát QR & Sổ quỹ", shortDesc: "Bước 5 · VietQR · Chống trùng ×3", Icon: QrCode },
];

const ROLE_LABELS: Record<string, string> = {
  user: "Thành viên",
  accountant: "Kế toán",
  admin: "Quản trị viên",
  super_admin: "Super Admin",
};

export function AppShell({
  user,
  pageTitle,
  breadcrumbs,
  activeStep,
  onSelectStep,
  headerActions,
  notifications = [],
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readNotifIds, setReadNotifIds] = useState<Record<string, boolean>>({});
  const [loggingOut, setLoggingOut] = useState(false);

  const profileRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const mobileProfileBtnRef = useRef<HTMLButtonElement>(null);
  const mobileNotifBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        profileRef.current &&
        !profileRef.current.contains(target) &&
        !mobileProfileBtnRef.current?.contains(target)
      ) {
        setProfileOpen(false);
      }
      if (
        notifRef.current &&
        !notifRef.current.contains(target) &&
        !mobileNotifBtnRef.current?.contains(target)
      ) {
        setNotifOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setProfileOpen(false);
        setNotifOpen(false);
        setMobileOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const unreadCount = notifications.filter((n) => !readNotifIds[n.id]).length;

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logoutAuth();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  function handleWorkspaceItemClick(step: StepId) {
    setMobileOpen(false);
    if (pathname === "/dashboard" && onSelectStep) {
      onSelectStep(step);
    } else {
      router.push(`/dashboard?step=${step}`);
    }
  }

  const sidebarContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col bg-white">
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between border-b border-[#EAECF0] px-4">
        <Link
          href="/dashboard"
          onClick={() => setMobileOpen(false)}
          className="min-w-0 focus-visible:rounded-lg"
        >
          <BrandLogo size="sm" showText={!collapsed || isMobile} />
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Đóng thanh điều hướng"
            className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F2F4F7] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
            title={collapsed ? "Mở rộng menu" : "Thu gọn menu"}
            className="hidden rounded-lg p-1.5 text-[#667085] transition hover:bg-[#F2F4F7] hover:text-[#101828] lg:inline-flex cursor-pointer"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Grouped Navigation */}
      <nav aria-label="Menu ứng dụng" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
        {/* Financial Operations Group */}
        <div>
          {(!collapsed || isMobile) && (
            <p className="mb-2 px-2.5 text-[11px] font-bold uppercase tracking-wider text-[#667085]">
              Quản trị dòng tiền
            </p>
          )}
          <ul className="space-y-1">
            {WORKSPACE_NAV.map((item) => {
              const Icon = item.Icon;
              const isActive = pathname === "/dashboard" && (activeStep ?? 4) === item.step;
              return (
                <li key={item.step}>
                  <button
                    type="button"
                    onClick={() => handleWorkspaceItemClick(item.step)}
                    title={collapsed && !isMobile ? item.label : undefined}
                    aria-current={isActive ? "page" : undefined}
                    className={`group relative flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left transition-colors duration-150 cursor-pointer ${
                      isActive
                        ? "bg-[#FFF5F5] text-[#A90F16]"
                        : "text-[#344054] hover:bg-[#F9FAFB] hover:text-[#101828]"
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#D71920]"
                      />
                    )}
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 ${
                        isActive ? "text-[#D71920]" : "text-[#667085] group-hover:text-[#344054]"
                      }`}
                    />
                    {(!collapsed || isMobile) && (
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold ${
                              isActive ? "bg-[#D71920] text-white" : "bg-[#F2F4F7] text-[#475467]"
                            }`}
                          >
                            {item.step}
                          </span>
                          <p className={`truncate text-[13.5px] leading-snug ${isActive ? "font-bold" : "font-medium"}`}>
                            {item.label}
                          </p>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#667085]">{item.shortDesc}</p>
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Account & Security Group */}
        <div>
          {(!collapsed || isMobile) && (
            <p className="mb-2 px-2.5 text-[11px] font-bold uppercase tracking-wider text-[#667085]">
              Tài khoản &amp; Bảo mật
            </p>
          )}
          <ul className="space-y-1">
            {[
              { href: "/profile", label: "Hồ sơ cá nhân", desc: "Thông tin & mật khẩu", Icon: User },
              { href: "/security", label: "Trung tâm Bảo mật", desc: "Google · Phiên · Nhật ký", Icon: Shield },
            ].map((item) => {
              const Icon = item.Icon;
              const isActive = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed && !isMobile ? item.label : undefined}
                    aria-current={isActive ? "page" : undefined}
                    className={`group relative flex items-center gap-3 rounded-[10px] px-2.5 py-2.5 transition-colors duration-150 ${
                      isActive
                        ? "bg-[#FFF5F5] text-[#A90F16]"
                        : "text-[#344054] hover:bg-[#F9FAFB] hover:text-[#101828]"
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#D71920]"
                      />
                    )}
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 ${
                        isActive ? "text-[#D71920]" : "text-[#667085] group-hover:text-[#344054]"
                      }`}
                    />
                    {(!collapsed || isMobile) && (
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-[13.5px] leading-snug ${isActive ? "font-bold" : "font-medium"}`}>
                          {item.label}
                        </p>
                        <p className="truncate text-[11px] text-[#667085]">{item.desc}</p>
                      </div>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      {/* Bottom Compact User Card */}
      <div className="border-t border-[#EAECF0] p-3">
        <div className="flex items-center gap-2.5 rounded-[12px] bg-[#F9FAFB] p-2">
          {user.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.avatar_url}
              alt={user.full_name}
              className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-[#EAECF0]"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#D71920] text-[12px] font-bold text-white">
              {(user.full_name || "U").slice(0, 1).toUpperCase()}
            </div>
          )}
          {(!collapsed || isMobile) && (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[12.5px] font-bold text-[#101828]">{user.full_name}</p>
              <p className="truncate text-[11px] text-[#667085]">
                {ROLE_LABELS[user.role] || user.role}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F9FAFB]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[#EAECF0] bg-white transition-[width] duration-200 lg:block ${
          collapsed ? "w-[80px]" : "w-[260px]"
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Thanh điều hướng ứng dụng"
          className="fixed inset-0 z-50 flex lg:hidden"
        >
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-[#101828]/45 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 w-[272px] max-w-[82vw] shadow-2xl">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 border-b border-[#EAECF0] bg-white/95 backdrop-blur-xs">
          <div className="flex min-h-16 flex-col gap-2 px-4 py-2.5 xl:flex-row xl:items-center xl:justify-between lg:px-6">
            {/* Top Row on Mobile/Tablet: Hamburger + Breadcrumbs/Title + Always-visible Bell & Profile */}
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Mở menu điều hướng"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#EAECF0] bg-white text-[#344054] hover:bg-[#F9FAFB] lg:hidden cursor-pointer"
                >
                  <Menu className="h-5 w-5" />
                </button>

                <div className="min-w-0 flex-1">
                  <nav aria-label="Breadcrumb" className="flex items-center gap-1 overflow-hidden text-[11px] text-[#667085] sm:text-[11.5px]">
                    {breadcrumbs.map((b, idx) => (
                      <span key={`${b.label}-${idx}`} className="inline-flex min-w-0 items-center gap-1">
                        {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-[#98A2B3]" />}
                        {b.href ? (
                          <Link href={b.href} className="truncate hover:text-[#D71920]">
                            {b.label}
                          </Link>
                        ) : (
                          <span className="truncate font-medium text-[#475467]">{b.label}</span>
                        )}
                      </span>
                    ))}
                  </nav>
                  <h1 className="truncate text-[15.5px] font-bold leading-snug text-[#101828] sm:text-[18px]">
                    {pageTitle}
                  </h1>
                </div>
              </div>

              {/* Mobile/Tablet Notification & Profile (always in-viewport on 360px-1279px) */}
              <div className="flex shrink-0 items-center gap-1.5 xl:hidden">
                <div className="relative">
                  <button
                    ref={mobileNotifBtnRef}
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setNotifOpen((v) => !v);
                    }}
                    aria-label="Trung tâm cảnh báo tài chính"
                    aria-expanded={notifOpen}
                    className="relative inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#EAECF0] bg-white text-[#475467] transition hover:bg-[#F9FAFB] hover:text-[#101828] cursor-pointer"
                  >
                    <Bell className="h-4 w-4" />
                    {unreadCount > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#D71920] px-1 text-[10px] font-bold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                </div>

                <div className="relative">
                  <button
                    ref={mobileProfileBtnRef}
                    type="button"
                    onClick={() => {
                      setNotifOpen(false);
                      setProfileOpen((v) => !v);
                    }}
                    aria-label="Menu hồ sơ cá nhân"
                    aria-expanded={profileOpen}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECF0] bg-white pl-1.5 pr-2 text-left transition hover:bg-[#F9FAFB] cursor-pointer"
                  >
                    {user.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={user.avatar_url}
                        alt={user.full_name}
                        className="h-6 w-6 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D71920] text-[11px] font-bold text-white">
                        {(user.full_name || "U").slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <ChevronDown className="h-3.5 w-3.5 text-[#667085]" />
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Contextual Toolbar + Desktop Notifications + Desktop Profile Dropdown */}
            <div className={`max-w-full flex-wrap items-center gap-1.5 xl:flex xl:shrink-0 xl:flex-nowrap ${headerActions ? "flex" : "hidden"}`}>
              {headerActions}

              {/* Notification Center (Desktop anchor + shared popover container) */}
              <div ref={notifRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Trung tâm cảnh báo tài chính"
                  aria-expanded={notifOpen}
                  className="relative hidden h-9 w-9 items-center justify-center rounded-[10px] border border-[#EAECF0] bg-white text-[#475467] transition hover:bg-[#F9FAFB] hover:text-[#101828] xl:inline-flex cursor-pointer"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#D71920] px-1 text-[10px] font-bold text-white">
                      {unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="fixed right-4 top-16 z-50 w-[320px] max-w-[calc(100vw-2rem)] rounded-[12px] border border-[#EAECF0] bg-white p-3.5 shadow-[0_12px_28px_-4px_rgba(16,24,40,0.14)] sm:w-[360px] xl:absolute xl:right-0 xl:top-11">
                    <div className="flex items-center justify-between border-b border-[#F2F4F7] pb-2.5">
                      <span className="text-[13.5px] font-bold text-[#101828]">Cảnh báo Tài chính</span>
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            notifications.forEach((n) => (next[n.id] = true));
                            setReadNotifIds(next);
                          }}
                          className="text-[11.5px] font-semibold text-[#D71920] hover:underline cursor-pointer"
                        >
                          Đánh dấu đã đọc
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 max-h-[300px] space-y-2 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="py-5 text-center text-[12.5px] text-[#667085]">
                          Không có cảnh báo rủi ro mới từ hệ thống.
                        </p>
                      ) : (
                        notifications.map((n) => {
                          const isRead = Boolean(readNotifIds[n.id]);
                          return (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => setReadNotifIds((prev) => ({ ...prev, [n.id]: true }))}
                              className={`w-full rounded-[10px] border p-2.5 text-left transition cursor-pointer ${
                                isRead
                                  ? "border-[#EAECF0] bg-white"
                                  : n.severity === "danger"
                                    ? "border-[#FECACA] bg-[#FEF2F2]/60"
                                    : n.severity === "warning"
                                      ? "border-[#FDE68A] bg-[#FFFBEB]/60"
                                      : "border-[#EAECF0] bg-[#F9FAFB]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[12px] font-bold ${
                                    n.severity === "danger"
                                      ? "text-[#DC2626]"
                                      : n.severity === "warning"
                                        ? "text-[#B45309]"
                                        : "text-[#101828]"
                                  }`}
                                >
                                  {n.title}
                                </span>
                                {!isRead && <span className="h-2 w-2 shrink-0 rounded-full bg-[#D71920]" />}
                              </div>
                              <p className="mt-0.5 text-[12px] leading-relaxed text-[#475467]">{n.description}</p>
                              {n.timeLabel && (
                                <p className="mt-1 text-[10.5px] text-[#667085]">{n.timeLabel}</p>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Profile Dropdown (Desktop anchor + shared menu container) */}
              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileOpen((v) => !v)}
                  aria-expanded={profileOpen}
                  className="hidden h-9 items-center gap-2 rounded-[10px] border border-[#EAECF0] bg-white pl-1.5 pr-2.5 text-left transition hover:bg-[#F9FAFB] xl:inline-flex cursor-pointer"
                >
                  {user.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.avatar_url}
                      alt={user.full_name}
                      className="h-6 w-6 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D71920] text-[11px] font-bold text-white">
                      {(user.full_name || "U").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="max-w-[120px] truncate text-[13px] font-semibold text-[#101828]">
                    {user.full_name}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-[#667085]" />
                </button>

                {profileOpen && (
                  <div
                    role="menu"
                    aria-label="Menu tài khoản"
                    className="fixed right-4 top-16 z-50 w-60 max-w-[calc(100vw-2rem)] rounded-[12px] border border-[#EAECF0] bg-white p-1.5 shadow-[0_12px_28px_-4px_rgba(16,24,40,0.14)] xl:absolute xl:right-0 xl:top-11"
                  >
                    <div className="border-b border-[#F2F4F7] px-3 py-2.5">
                      <p className="truncate text-[13.5px] font-bold text-[#101828]">{user.full_name}</p>
                      <p className="truncate text-[12px] text-[#667085]">
                        {user.email || `Tài khoản ${user.auth_method || "doanh nghiệp"}`}
                      </p>
                    </div>
                    <div className="py-1">
                      <Link
                        href="/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] hover:text-[#101828]"
                      >
                        <LayoutDashboard className="h-4 w-4 text-[#667085]" />
                        Dashboard dòng tiền
                      </Link>
                      <Link
                        href="/profile"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] hover:text-[#101828]"
                      >
                        <User className="h-4 w-4 text-[#667085]" />
                        Hồ sơ cá nhân
                      </Link>
                      <Link
                        href="/security"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] hover:text-[#101828]"
                      >
                        <Shield className="h-4 w-4 text-[#667085]" />
                        Tài khoản &amp; Bảo mật
                      </Link>
                    </div>
                    <div className="border-t border-[#F2F4F7] pt-1">
                      <button
                        type="button"
                        disabled={loggingOut}
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                      >
                        {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                        Đăng xuất
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Main Content Area with Max-Width Discipline */}
        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-5 lg:px-6">{children}</main>
      </div>
    </div>
  );
}
