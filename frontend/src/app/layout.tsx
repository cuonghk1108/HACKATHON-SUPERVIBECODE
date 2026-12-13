import "./globals.css";
import { Be_Vietnam_Pro } from "next/font/google";
import { Nav } from "@/components/Nav";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard AI" };

const sans = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600", "700"], variable: "--font-sans" });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={sans.variable}>
      <body>
        <div className="shell">
          <aside className="side">
            <div className="brand">
              <span className="logo" aria-hidden>CF</span>
              <div>
                <strong>CashFlow Guard</strong>
                <small>Trợ lý dòng tiền F&amp;B</small>
              </div>
            </div>
            <Nav />
            <div className="side-foot">
              <strong>Dữ liệu giả lập</strong>
              Số liệu và thanh toán QR chỉ dùng để demo, không chuyển tiền thật.
            </div>
          </aside>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
