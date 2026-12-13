import "./globals.css";
import Link from "next/link";
import { Inter, Space_Grotesk } from "next/font/google";
import { Nav } from "@/components/Nav";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard AI" };

const sans = Inter({ subsets: ["latin", "vietnamese"], variable: "--font-sans" });
const display = Space_Grotesk({ subsets: ["latin", "vietnamese"], weight: ["500", "600"], variable: "--font-display" });

const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");document.documentElement.dataset.theme=t||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={`${sans.variable} ${display.variable}`} suppressHydrationWarning>
      <head>
        {/* Apply the saved or system theme before first paint, so dark mode never flashes white. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <header className="top">
          <Link href="/" className="brand"><i aria-hidden />CashFlow Guard</Link>
          <Nav />
          <span className="sim">Dữ liệu giả lập</span>
          <ThemeToggle />
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
