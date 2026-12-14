import "./globals.css";
import { Be_Vietnam_Pro } from "next/font/google";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/ToastProvider";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-brand",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://cashflowguardai.click"),
  title: {
    default: "CashFlow Guard AI · Nền tảng Quản trị Dòng tiền Thông minh",
    template: "%s · CashFlow Guard AI",
  },
  description:
    "Kiểm soát dòng tiền. Thấu hiểu tài chính. Chủ động tương lai. Nền tảng quản trị dòng tiền, công nợ, kho vận và dự báo tài chính tích hợp AI cho doanh nghiệp.",
  icons: {
    icon: [
      { url: "/brand/logo-192.png", type: "image/png" },
      { url: "/brand/cashflow-guard-logo.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/brand/logo-192.png" }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={beVietnamPro.variable}>
      <body className="min-h-screen bg-[#F9FAFB] text-[#101828] antialiased selection:bg-[#FCE7E8] selection:text-[#850D13]">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
