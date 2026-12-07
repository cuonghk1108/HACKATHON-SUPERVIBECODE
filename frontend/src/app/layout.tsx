import "./globals.css";
import { Nav } from "@/components/Nav";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard AI" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <header className="top">
          <strong>CashFlow Guard AI</strong>
          <Nav />
          <span className="badge warn">Dữ liệu giả lập</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
