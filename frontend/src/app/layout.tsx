import "./globals.css";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard AI" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <header className="top">
          <strong>CashFlow Guard AI</strong>
          <nav>
            <Link href="/">Duyệt lời hẹn</Link>
            <Link href="/dashboard">Dòng tiền và công nợ</Link>
          </nav>
          <span className="badge warn">Dữ liệu giả lập</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
