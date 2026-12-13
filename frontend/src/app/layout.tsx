import "./globals.css";
import Link from "next/link";
import { Inter, Space_Grotesk } from "next/font/google";
import { Nav } from "@/components/Nav";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { ReactNode } from "react";

export const metadata = { title: "CashFlow Guard" };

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
          <a className="sim" href="#disclaimer">Dữ liệu giả lập</a>
          <ThemeToggle />
        </header>
        <main>{children}</main>
        <aside id="disclaimer" className="disclaimer" aria-label="Lưu ý">
          <div>
            <strong>Lưu ý</strong>
            <p>
              Đây chỉ là sản phẩm minh hoạ làm cho vòng Internal Hackathon của GDG-HUST. Hiện tại toàn bộ khách hàng, hóa đơn,
              số dư và giao dịch đều là dữ liệu giả lập; thanh toán QR chỉ mô phỏng và không chuyển tiền thật. Số tiền và ngày hẹn đọc từ tin nhắn
              có thể sai, luôn kiểm tra lại trước khi xác nhận. Sản phẩm chưa sẵn sàng cho mục đích tài chính thực tế và vẫn đang
              được tiếp tục hoàn thiện.
            </p>
          </div>
        </aside>
      </body>
    </html>
  );
}
