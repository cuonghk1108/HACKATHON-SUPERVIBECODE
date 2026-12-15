"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FileScan,
  FileSpreadsheet,
  Lock,
  Menu,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import { getAuthMe } from "@/lib/auth";
import { BrandLogo } from "@/components/ui/BrandLogo";

const FEATURES = [
  {
    icon: TrendingUp,
    title: "Dự báo dòng tiền 7 ngày & What-if",
    description:
      "Tính toán đường số dư cơ sở theo sổ công nợ thực và mô phỏng kịch bản khách trả chậm để thấy trước điểm đáy thanh khoản.",
  },
  {
    icon: ShieldAlert,
    title: "Cảnh báo Kép Kho ↔ Tiền",
    description:
      "Kết hợp điểm đặt hàng lại (ROP) từ tồn kho thực tế với áp lực chi trả nhà cung cấp, đề xuất tách đơn nhập hợp lý.",
  },
  {
    icon: Sparkles,
    title: "AI Trích xuất Lời hẹn & Che PII",
    description:
      "Tự động che tên và số điện thoại khách hàng cục bộ trước khi AI tách lời hẹn thanh toán và gắn bằng chứng trích dẫn.",
  },
  {
    icon: FileScan,
    title: "OCR Hóa đơn đầu vào PDF & Ảnh",
    description:
      "Số hóa hóa đơn nhà cung cấp qua lớp chữ PDF Fastpath / Vision OCR, cho phép kế toán rà soát trước khi ghi sổ một lần.",
  },
  {
    icon: QrCode,
    title: "Đối soát QR chống ghi trùng",
    description:
      "Sinh mã đối soát theo từng hóa đơn, xử lý webhook giao dịch chuẩn Idempotency chống cộng trùng và tách hàng chờ sai tiền.",
  },
  {
    icon: FileSpreadsheet,
    title: "Kiểm soát Excel & Báo cáo tổng hợp",
    description:
      "Kiểm tra lỗi SKU trước khi nhập đơn, chống trùng tệp bằng mã băm SHA-256 và xuất báo cáo vận hành operations.xlsx nhiều trang.",
  },
];

export default function HomePage() {
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    // Preserve legacy root OAuth callback forwarding (e.g. Zalo redirecting to http://localhost:3000/?code=...&state=...)
    if (typeof window !== "undefined") {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get("code") && qs.get("state")) {
        router.replace(`/login/callback?${qs.toString()}`);
        return;
      }
    }
    let alive = true;
    getAuthMe()
      .then((res) => {
        if (alive && res.authenticated) setAuthenticated(true);
      })
      .catch(() => {
        // Unauthenticated or backend offline on landing
      });
    return () => {
      alive = false;
    };
  }, [router]);

  return (
    <div className="min-h-screen bg-white text-[#101828]">
      {/* Sticky Light Navigation */}
      <header className="sticky top-0 z-40 border-b border-[#EAECF0] bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-5 py-3.5 lg:px-8">
          <Link href="/" className="focus-visible:rounded-xl">
            <BrandLogo size="md" showText={true} />
          </Link>

          <nav aria-label="Điều hướng chính" className="hidden items-center gap-7 md:flex">
            <a href="#gioi-thieu" className="text-[14px] font-medium text-[#475467] transition hover:text-[#D71920]">
              Giới thiệu
            </a>
            <a href="#tinh-nang" className="text-[14px] font-medium text-[#475467] transition hover:text-[#D71920]">
              Tính năng
            </a>
            <a href="#giai-phap" className="text-[14px] font-medium text-[#475467] transition hover:text-[#D71920]">
              Giải pháp
            </a>
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            {authenticated ? (
              <Link
                href="/dashboard"
                className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-[#D71920] px-4 text-[14px] font-semibold text-white shadow-xs transition hover:bg-[#BE151C]"
              >
                Mở Dashboard
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex h-10 items-center rounded-[10px] px-4 text-[14px] font-semibold text-[#344054] transition hover:bg-[#F2F4F7] hover:text-[#101828]"
                >
                  Đăng nhập
                </Link>
                <Link
                  href="/register"
                  className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#D71920] px-4 text-[14px] font-semibold text-white shadow-xs transition hover:bg-[#BE151C]"
                >
                  Bắt đầu sử dụng
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? "Đóng menu" : "Mở menu"}
            className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#EAECF0] text-[#344054] md:hidden cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Menu Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-[#EAECF0] bg-white px-5 py-4 md:hidden">
            <nav className="flex flex-col gap-3">
              <a
                href="#gioi-thieu"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg px-2 py-2 text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Giới thiệu
              </a>
              <a
                href="#tinh-nang"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg px-2 py-2 text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Tính năng
              </a>
              <a
                href="#giai-phap"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg px-2 py-2 text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Giải pháp
              </a>
              <div className="mt-2 flex flex-col gap-2 border-t border-[#EAECF0] pt-3">
                {authenticated ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#D71920] px-4 text-[14px] font-semibold text-white"
                  >
                    Mở Dashboard
                  </Link>
                ) : (
                  <>
                    <Link
                      href="/login"
                      className="inline-flex h-11 items-center justify-center rounded-[10px] border border-[#D0D5DD] bg-white px-4 text-[14px] font-semibold text-[#344054]"
                    >
                      Đăng nhập
                    </Link>
                    <Link
                      href="/register"
                      className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#D71920] px-4 text-[14px] font-semibold text-white"
                    >
                      Bắt đầu sử dụng
                    </Link>
                  </>
                )}
              </div>
            </nav>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section id="gioi-thieu" className="relative overflow-hidden border-b border-[#EAECF0] bg-[#F9FAFB]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "linear-gradient(to right, #EAECF0 1px, transparent 1px), linear-gradient(to bottom, #EAECF0 1px, transparent 1px)",
            backgroundSize: "56px 56px",
            maskImage: "radial-gradient(ellipse 80% 70% at 50% 0%, black 35%, transparent 100%)",
          }}
        />
        <div className="relative mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-12 px-5 py-16 lg:grid-cols-12 lg:px-8 lg:py-24">
          <div className="lg:col-span-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#F8C9CC] bg-[#FFF5F5] px-3.5 py-1 text-[12.5px] font-semibold text-[#A90F16]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#D71920]" />
              CashFlow Guard AI · Financial Intelligence Platform
            </span>
            <h1 className="mt-5 text-[36px] font-bold leading-[1.15] tracking-[-0.025em] text-[#101828] sm:text-[46px]">
              Kiểm soát dòng tiền.{" "}
              <span className="text-[#D71920]">Làm chủ tài chính.</span>
            </h1>
            <p className="mt-5 max-w-[540px] text-[16px] leading-[1.65] text-[#475467]">
              CashFlow Guard AI hỗ trợ doanh nghiệp theo dõi, phân tích và dự báo dòng tiền thông minh, giúp đưa ra quyết định tài chính chủ động hơn.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                href={authenticated ? "/dashboard" : "/register"}
                className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-[#D71920] px-6 text-[15px] font-semibold text-white shadow-xs transition hover:bg-[#BE151C]"
              >
                {authenticated ? "Mở Dashboard vận hành" : "Trải nghiệm hệ thống"}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex h-12 items-center rounded-[10px] border border-[#D0D5DD] bg-white px-6 text-[15px] font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
              >
                Đăng nhập
              </Link>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-[#475467]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                Đăng nhập Google OAuth 2.0
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                Bảo vệ PII trước khi gửi AI
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                Sổ cái &amp; Dự báo thời gian thực
              </span>
            </div>
          </div>

          {/* Right Column: Clearly labeled Dashboard Illustration */}
          <div className="lg:col-span-6">
            <div className="rounded-[20px] border border-[#EAECF0] bg-white p-5 shadow-[0_16px_40px_-12px_rgba(16,24,40,0.1)] sm:p-6">
              <div className="flex items-center justify-between border-b border-[#F2F4F7] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <BrandLogo size="sm" showText={false} />
                  <div>
                    <p className="text-[13.5px] font-bold text-[#101828]">Không gian Quản trị Dòng tiền</p>
                    <p className="text-[11.5px] text-[#667085]">Ảnh minh họa bố cục phân tích sau đăng nhập</p>
                  </div>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-[#F8C9CC] bg-[#FFF5F5] px-2.5 py-0.5 text-[11px] font-semibold text-[#A90F16]">
                  Minh họa UI
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-[12px] border border-[#EAECF0] bg-[#FCFCFD] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#667085]">Theo dõi quỹ</p>
                  <p className="mt-1.5 text-[15px] font-bold text-[#101828]">Đồng bộ Sổ cái</p>
                  <p className="mt-0.5 text-[11px] text-[#16A34A] font-medium">Đối soát QR tức thì</p>
                </div>
                <div className="rounded-[12px] border border-[#EAECF0] bg-[#FCFCFD] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#667085]">Cảnh báo sớm</p>
                  <p className="mt-1.5 text-[15px] font-bold text-[#D71920]">Xung đột Kho ↔ Tiền</p>
                  <p className="mt-0.5 text-[11px] text-[#667085]">Tính ROP &amp; tách đơn</p>
                </div>
                <div className="col-span-2 rounded-[12px] border border-[#EAECF0] bg-[#FCFCFD] p-3 sm:col-span-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#667085]">Mô phỏng rủi ro</p>
                  <p className="mt-1.5 text-[15px] font-bold text-[#101828]">What-if Trễ hẹn</p>
                  <p className="mt-0.5 text-[11px] text-[#667085]">Không sửa sổ gốc</p>
                </div>
              </div>

              {/* Clean Chart Preview */}
              <div className="mt-4 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#101828]">Đường dự báo dòng tiền 7 ngày (Minh họa)</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D71920]">
                    <BarChart3 className="h-3.5 w-3.5" /> 3 lớp dữ liệu
                  </span>
                </div>
                <svg viewBox="0 0 460 120" className="mt-3 h-[110px] w-full" aria-hidden="true">
                  <line x1="0" y1="26" x2="460" y2="26" stroke="#EAECF0" />
                  <line x1="0" y1="62" x2="460" y2="62" stroke="#EAECF0" />
                  <line x1="0" y1="95" x2="460" y2="95" stroke="#F8C9CC" strokeDasharray="4 4" />
                  <path
                    d="M 12 72 L 95 45 L 180 58 L 265 36 L 350 42 L 446 20"
                    fill="none"
                    stroke="#D71920"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 12 72 L 95 66 L 180 92 L 265 82 L 350 64 L 446 50"
                    fill="none"
                    stroke="#475467"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />
                  <circle cx="95" cy="45" r="4" fill="#D71920" />
                  <circle cx="265" cy="36" r="4" fill="#D71920" />
                  <circle cx="446" cy="20" r="4.5" fill="#D71920" stroke="#FFF" strokeWidth="2" />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Sections (Strictly real implemented capabilities) */}
      <section id="tinh-nang" className="mx-auto max-w-[1280px] px-5 py-16 lg:px-8 lg:py-20">
        <div className="max-w-2xl">
          <span className="text-[13px] font-bold uppercase tracking-wider text-[#D71920]">
            Tính năng cốt lõi
          </span>
          <h2 className="mt-2 text-[28px] font-bold tracking-tight text-[#101828] sm:text-[32px]">
            Mọi công cụ kiểm soát dòng tiền trên một nền tảng thống nhất
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-[#475467]">
            Tất cả chức năng dưới đây kết nối trực tiếp với hệ thống Backend FastAPI, SQLite và mô-đun phân tích AI đang vận hành.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <div key={feat.title} className="cfg-card cfg-card-hover p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#FFF5F5] text-[#D71920]">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-[17px] font-bold text-[#101828]">{feat.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-[#475467]">{feat.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Enterprise Security & Architecture Section */}
      <section id="giai-phap" className="border-y border-[#EAECF0] bg-[#F9FAFB]">
        <div className="mx-auto max-w-[1280px] px-5 py-16 lg:px-8 lg:py-20">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <span className="text-[13px] font-bold uppercase tracking-wider text-[#D71920]">
                Kiến trúc Bảo mật Enterprise
              </span>
              <h2 className="mt-2 text-[28px] font-bold tracking-tight text-[#101828] sm:text-[32px]">
                An toàn từ lớp xác thực đến từng bản ghi công nợ
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[#475467]">
                Thiết kế dành riêng cho nghiệp vụ tài chính doanh nghiệp: bảo vệ phiên đăng nhập, phân quyền chặt chẽ ở máy chủ và lưu vết mọi hoạt động bảo mật.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-6">
              <div className="cfg-card p-5">
                <ShieldCheck className="h-5 w-5 text-[#D71920]" />
                <h3 className="mt-3 text-[15px] font-bold text-[#101828]">Google OAuth 2.0 + OIDC</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#475467]">
                  Xác minh chữ ký RS256 JWKS tại backend, hỗ trợ PKCE, State, Nonce và chỉ xin quyền openid, email, profile.
                </p>
              </div>
              <div className="cfg-card p-5">
                <Lock className="h-5 w-5 text-[#101828]" />
                <h3 className="mt-3 text-[15px] font-bold text-[#101828]">Trung tâm Bảo mật &amp; Phiên</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#475467]">
                  Quản lý liên kết tài khoản an toàn, giám sát thiết bị đang hoạt động, nhật ký sự kiện và đăng xuất đa thiết bị.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-white">
        <div className="mx-auto flex max-w-[1280px] flex-col justify-between gap-6 px-5 py-10 sm:flex-row sm:items-center lg:px-8">
          <div>
            <BrandLogo size="sm" showText={true} />
            <p className="mt-2 max-w-md text-[13px] text-[#667085]">
              CashFlow Guard AI · Kiểm soát dòng tiền. Thấu hiểu tài chính. Chủ động tương lai.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-[13.5px] font-medium text-[#475467]">
            <Link href="/login" className="hover:text-[#D71920]">
              Đăng nhập
            </Link>
            <Link href="/register" className="hover:text-[#D71920]">
              Đăng ký
            </Link>
            <Link href="/legal/privacy" className="hover:text-[#D71920]">
              Chính sách quyền riêng tư
            </Link>
            <Link href="/legal/terms" className="hover:text-[#D71920]">
              Điều khoản sử dụng
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
