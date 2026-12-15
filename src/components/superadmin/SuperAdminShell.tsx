"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeftRight,
  Building2,
  ChevronRight,
  CreditCard,
  FileSearch,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import {
  getSuperAdminMe,
  superAdminLogout,
  type SuperAdminProfile,
} from "@/lib/superadmin";
import { BrandLogo } from "@/components/ui/BrandLogo";

type NavItem = {
  href: string;
  label: string;
  Icon: typeof LayoutDashboard;
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

const SUPERADMIN_NAV_GROUPS: NavGroup[] = [
  {
    title: "TỔNG QUAN",
    items: [{ href: "/superadmin/dashboard", label: "Overview Dashboard", Icon: LayoutDashboard }],
  },
  {
    title: "QUẢN LÝ NGƯỜI DÙNG",
    items: [
      { href: "/superadmin/users", label: "Tất cả người dùng", Icon: Users },
      { href: "/superadmin/users?status=locked", label: "Tài khoản bị khóa", Icon: Lock },
    ],
  },
  {
    title: "QUẢN LÝ DOANH NGHIỆP",
    items: [{ href: "/superadmin/organizations", label: "Organizations & Workspaces", Icon: Building2 }],
  },
  {
    title: "QUẢN LÝ TÀI CHÍNH",
    items: [
      { href: "/superadmin/transactions", label: "Giao dịch & Đối soát", Icon: ArrowLeftRight },
      { href: "/superadmin/payments", label: "Thanh toán & VietQR", Icon: QrCode },
    ],
  },
  {
    title: "QUẢN LÝ GÓI DỊCH VỤ",
    items: [{ href: "/superadmin/subscriptions", label: "Subscription Plans", Icon: CreditCard }],
  },
  {
    title: "QUẢN TRỊ HỆ THỐNG",
    items: [{ href: "/superadmin/system", label: "System Health & API", Icon: Activity }],
  },
  {
    title: "BẢO MẬT",
    items: [
      { href: "/superadmin/security", label: "Security Center & MFA", Icon: ShieldAlert },
      { href: "/superadmin/audit-logs", label: "Audit Logs bất biến", Icon: FileSearch },
    ],
  },
  {
    title: "CẤU HÌNH",
    items: [
      { href: "/superadmin/settings", label: "Cấu hình Nền tảng", Icon: Settings },
      { href: "/superadmin/settings/admins", label: "Quản lý Super Admin", Icon: UserCog },
    ],
  },
];

type SuperAdminShellProps = {
  title: string;
  subtitle?: string;
  breadcrumbs: Array<{ label: string; href?: string }>;
  headerActions?: ReactNode;
  children: (admin: SuperAdminProfile) => ReactNode;
};

export function SuperAdminShell({
  title,
  subtitle,
  breadcrumbs,
  headerActions,
  children,
}: SuperAdminShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [checking, setChecking] = useState(true);
  const [admin, setAdmin] = useState<SuperAdminProfile | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let alive = true;
    getSuperAdminMe()
      .then((res) => {
        if (!alive) return;
        if (!res.authenticated || !res.admin) {
          router.replace("/superadmin/login");
          return;
        }
        setAdmin(res.admin);
        setChecking(false);
      })
      .catch(() => {
        if (alive) router.replace("/superadmin/login");
      });
    return () => {
      alive = false;
    };
  }, [router]);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await superAdminLogout();
      router.replace("/superadmin/login");
    } finally {
      setLoggingOut(false);
    }
  }

  if (checking || !admin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-[#DC2626]" />
          <p className="text-[13.5px] font-semibold text-[#0F172A]">
            Đang xác thực phiên Super Admin Control Center…
          </p>
        </div>
      </div>
    );
  }

  const renderSidebar = (isMobile: boolean) => (
    <div className="flex h-full flex-col bg-white">
      {/* Top Crimson Bar + Dedicated Control Center Brand */}
      <div className="h-1 bg-[#DC2626]" />
      <div className="flex h-16 items-center justify-between border-b border-[#E2E8F0] px-4">
        <Link href="/superadmin/dashboard" onClick={() => setMobileOpen(false)} className="flex items-center gap-2.5 min-w-0">
          <BrandLogo size="sm" showText={false} />
          {(!collapsed || isMobile) && (
            <div className="min-w-0 leading-tight">
              <span className="block truncate text-[13.5px] font-bold tracking-tight text-[#0F172A]">
                CashFlow Guard <span className="text-[#DC2626]">AI</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#991B1B]">
                <ShieldCheck className="h-3 w-3 text-[#DC2626]" />
                Super Admin
              </span>
            </div>
          )}
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Đóng sidebar"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Mở rộng sidebar" : "Thu gọn sidebar"}
            className="hidden rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] lg:inline-flex cursor-pointer"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Independent Super Admin Navigation */}
      <nav aria-label="Điều hướng Super Admin" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {SUPERADMIN_NAV_GROUPS.map((group) => (
          <div key={group.title}>
            {(!collapsed || isMobile) && (
              <p className="mb-1.5 px-2.5 text-[10.5px] font-bold uppercase tracking-wider text-[#64748B]">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.Icon;
                const cleanHref = item.href.split("?")[0];
                const isActive =
                  item.href.includes("?")
                    ? false
                    : pathname === cleanHref || (cleanHref !== "/superadmin/settings" && pathname.startsWith(`${cleanHref}/`));
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      title={collapsed && !isMobile ? item.label : undefined}
                      aria-current={isActive ? "page" : undefined}
                      className={`group relative flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] transition-colors ${
                        isActive
                          ? "bg-[#FEF2F2] font-bold text-[#991B1B]"
                          : "font-medium text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                      }`}
                    >
                      {isActive && (
                        <span aria-hidden="true" className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#DC2626]" />
                      )}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? "text-[#DC2626]" : "text-[#64748B] group-hover:text-[#0F172A]"
                        }`}
                      />
                      {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Account Footer (Super Admin Only) */}
      <div className="border-t border-[#E2E8F0] p-3">
        <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#991B1B] text-[12px] font-bold text-white">
              SA
            </div>
            {(!collapsed || isMobile) && (
              <div className="min-w-0 leading-tight">
                <p className="truncate text-[12px] font-bold text-[#0F172A]">{admin.full_name}</p>
                <p className="truncate text-[10.5px] font-semibold text-[#DC2626]">
                  SUPER_ADMIN {admin.mfa_enabled ? "· MFA ON" : "· MFA OFF"}
                </p>
              </div>
            )}
          </div>
          {(!collapsed || isMobile) && (
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              title="Đăng xuất phiên Super Admin"
              className="rounded-lg p-1.5 text-[#64748B] hover:bg-white hover:text-[#DC2626] cursor-pointer"
            >
              {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Independent Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[#E2E8F0] bg-white transition-[width] duration-200 lg:block ${
          collapsed ? "w-[78px]" : "w-[264px]"
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Thanh điều hướng Super Admin"
          className="fixed inset-0 z-50 flex lg:hidden"
        >
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-[#0F172A]/50 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 w-[272px] max-w-[84vw] shadow-2xl">{renderSidebar(true)}</aside>
        </div>
      )}

      {/* Main Control Center Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-xs">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Mở menu quản trị"
                className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[#0F172A] lg:hidden cursor-pointer"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[11.5px] text-[#64748B]">
                  <span className="font-bold text-[#991B1B]">Control Center</span>
                  {breadcrumbs.map((b, i) => (
                    <span key={`${b.label}-${i}`} className="inline-flex items-center gap-1">
                      <ChevronRight className="h-3 w-3 text-[#94A3B8]" />
                      {b.href ? (
                        <Link href={b.href} className="hover:text-[#DC2626]">
                          {b.label}
                        </Link>
                      ) : (
                        <span className="font-medium text-[#334155]">{b.label}</span>
                      )}
                    </span>
                  ))}
                </nav>
                <div className="flex flex-wrap items-baseline gap-2">
                  <h1 className="truncate text-[17px] font-bold text-[#0F172A] sm:text-[19px]">{title}</h1>
                  {subtitle && <span className="hidden text-[12.5px] text-[#64748B] xl:inline">· {subtitle}</span>}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {headerActions}
              {!admin.mfa_enabled && (
                <Link
                  href="/superadmin/security"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-3 text-[12px] font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Bật MFA 2FA
                </Link>
              )}
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-[12.5px] font-semibold text-[#334155] transition hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
              >
                {loggingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1520px] flex-1 px-4 py-5 lg:px-6">{children(admin)}</main>
      </div>
    </div>
  );
}
