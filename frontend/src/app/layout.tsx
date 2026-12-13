import "./globals.css";
import Link from "next/link";
import { Inter, Space_Grotesk } from "next/font/google";
import { Nav } from "@/components/Nav";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard AI" };

const sans = Inter({ subsets: ["latin", "vietnamese"], variable: "--font-sans" });
const display = Space_Grotesk({ subsets: ["latin", "vietnamese"], weight: ["500", "600"], variable: "--font-display" });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={`${sans.variable} ${display.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="brand"><i aria-hidden />CashFlow Guard</Link>
          <Nav />
          <span className="sim">Dữ liệu giả lập</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
