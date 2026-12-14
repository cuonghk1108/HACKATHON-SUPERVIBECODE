"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, Lock, ShieldCheck, TrendingUp } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

type AuthSplitLayoutProps = {
  children: ReactNode;
  eyebrow?: string;
  headline?: string;
  description?: string;
};

export function AuthSplitLayout({
  children,
  eyebrow = "Nền tảng Tài chính Doanh nghiệp",
  headline = "Kiểm soát dòng tiền. Thấu hiểu tài chính. Chủ động tương lai.",
  description = "Theo dõi thu chi, phân tích công nợ và dự báo dòng tiền 7 ngày theo thời gian thực với lớp bảo vệ dữ liệu chuẩn doanh nghiệp.",
}: AuthSplitLayoutProps) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-white lg:flex-row">
      {/* Mobile Compact Brand Header */}
      <div className="flex items-center justify-between border-b border-[#EAECF0] bg-white px-5 py-4 lg:hidden">
        <Link href="/" className="focus-visible:rounded-lg">
          <BrandLogo size="sm" showText={true} />
        </Link>
        <Link
          href="/"
          className="text-[13px] font-semibold text-[#475467] transition hover:text-[#D71920]"
        >
          Trang chủ
        </Link>
      </div>

      {/* Left Brand Panel (Desktop 50%) */}
      <aside className="relative hidden w-1/2 flex-col justify-between overflow-hidden border-r border-[#EAECF0] bg-[#F9FAFB] px-12 py-12 xl:px-16 lg:flex">
        {/* Subtle Architectural Financial Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.45]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #EAECF0 1px, transparent 1px), linear-gradient(to bottom, #EAECF0 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse 85% 75% at 25% 20%, black 40%, transparent 100%)",
          }}
        />
        {/* Subtle top crimson brand accent line */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-[#D71920]" />

        <div className="relative z-10">
          <Link href="/" className="inline-block focus-visible:rounded-xl">
            <BrandLogo size="lg" showText={true} showTagline={true} />
          </Link>

          <div className="mt-12 max-w-[500px]">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#F8C9CC] bg-[#FFF5F5] px-3 py-1 text-[12px] font-semibold text-[#A90F16]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#D71920]" />
              {eyebrow}
            </span>

            <h1 className="mt-5 text-[34px] font-bold leading-[1.2] tracking-[-0.02em] text-[#101828] xl:text-[38px]">
              {headline}
            </h1>
            <p className="mt-4 text-[15px] leading-[1.65] text-[#475467]">{description}</p>
          </div>

          {/* Illustrative Financial Intelligence Preview (Explicitly labeled as illustration) */}
          <div className="mt-9 max-w-[500px] rounded-[20px] border border-[#EAECF0] bg-white p-5 shadow-[0_8px_28px_rgba(16,24,40,0.06)]">
            <div className="flex items-center justify-between gap-2 border-b border-[#F2F4F7] pb-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#FFF5F5] text-[#D71920]">
                  <TrendingUp className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[13px] font-bold text-[#101828]">Mô phỏng Dự báo Dòng tiền 7 ngày</p>
                  <p className="text-[11px] text-[#667085]">Hình minh họa kiến trúc phân tích thanh khoản</p>
                </div>
              </div>
              <span className="rounded-full border border-[#EAECF0] bg-[#F9FAFB] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#475467]">
                Minh họa
              </span>
            </div>

            {/* Clean SVG Cashflow Curve Visualization */}
            <div className="mt-4">
              <svg viewBox="0 0 420 120" className="h-[112px] w-full" role="img" aria-label="Biểu đồ minh họa dự báo dòng tiền">
                <line x1="0" y1="25" x2="420" y2="25" stroke="#F2F4F7" strokeWidth="1" />
                <line x1="0" y1="60" x2="420" y2="60" stroke="#F2F4F7" strokeWidth="1" />
                <line x1="0" y1="92" x2="420" y2="92" stroke="#F8C9CC" strokeDasharray="4 4" strokeWidth="1.2" />
                <path
                  d="M 10 68 C 70 55, 110 42, 165 48 C 225 54, 270 30, 330 26 C 365 24, 390 22, 412 18"
                  fill="none"
                  stroke="#D71920"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <path
                  d="M 10 68 C 70 55, 110 42, 165 48 C 225 54, 270 30, 330 26 C 365 24, 390 22, 412 18 L 412 115 L 10 115 Z"
                  fill="#FFF5F5"
                  fillOpacity="0.65"
                />
                <path
                  d="M 10 74 C 75 70, 125 66, 185 78 C 240 88, 290 74, 345 64 C 375 58, 395 56, 412 52"
                  fill="none"
                  stroke="#667085"
                  strokeDasharray="5 4"
                  strokeWidth="1.8"
                />
                <circle cx="165" cy="48" r="4" fill="#FFFFFF" stroke="#D71920" strokeWidth="2.5" />
                <circle cx="330" cy="26" r="4.5" fill="#D71920" stroke="#FFFFFF" strokeWidth="2" />
              </svg>
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#667085]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#D71920]" />
                  Dòng tiền dự báo
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 border-t-2 border-dashed border-[#667085]" />
                  Kịch bản trì hoãn What-if
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-[#16A34A]">
                  <ArrowUpRight className="h-3 w-3" />
                  Cảnh báo sớm 48–72h
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 border-t border-[#F2F4F7] pt-3.5 text-[11.5px]">
              <div className="rounded-[10px] bg-[#F9FAFB] px-3 py-2">
                <p className="text-[#667085]">Xác thực</p>
                <p className="mt-0.5 font-bold text-[#101828]">OAuth 2.0 + PKCE</p>
              </div>
              <div className="rounded-[10px] bg-[#F9FAFB] px-3 py-2">
                <p className="text-[#667085]">Bảo vệ phiên</p>
                <p className="mt-0.5 font-bold text-[#101828]">HttpOnly Cookie</p>
              </div>
              <div className="rounded-[10px] bg-[#F9FAFB] px-3 py-2">
                <p className="text-[#667085]">Bảo vệ PII</p>
                <p className="mt-0.5 font-bold text-[#101828]">Che cục bộ AI01</p>
              </div>
            </div>
          </div>
        </div>

        {/* Trust Footer */}
        <div className="relative z-10 mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-[#EAECF0] pt-5 text-[12px] text-[#667085]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#D71920]" />
              Xác minh chữ ký RS256 JWKS
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-4 w-4 text-[#475467]" />
              Kiểm soát phiên &amp; Audit Log
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
              Chống gộp tài khoản tự động
            </span>
          </div>
        </div>
      </aside>

      {/* Right Authentication Panel (Desktop 50%, Mobile 100%) */}
      <main className="flex flex-1 flex-col items-center justify-center bg-white px-5 py-8 sm:px-10 lg:w-1/2 lg:py-12">
        <div className="w-full max-w-[440px]">{children}</div>
      </main>
    </div>
  );
}
