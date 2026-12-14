import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export const metadata = {
  title: "Chính sách quyền riêng tư",
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#F9FAFB]">
      <header className="sticky top-0 z-30 border-b border-[#EAECF0] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4">
          <Link href="/">
            <BrandLogo size="sm" showText={true} />
          </Link>
          <Link href="/login" className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#D71920] hover:underline">
            <ArrowLeft className="h-4 w-4" />
            Quay lại đăng nhập
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-10">
        <div className="cfg-card p-7 sm:p-10">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#A90F16]">
            <ShieldCheck className="h-4 w-4 text-[#D71920]" />
            Tài liệu pháp lý &amp; bảo mật dữ liệu
          </div>
          <h1 className="mt-2 text-[28px] font-bold tracking-tight text-[#101828]">
            Chính sách Quyền riêng tư
          </h1>
          <p className="mt-2 text-[14px] text-[#667085]">
            Áp dụng cho nền tảng CashFlow Guard AI · Bảo vệ dữ liệu tài chính và thông tin cá nhân (PII).
          </p>

          <div className="mt-8 space-y-6 text-[14.5px] leading-relaxed text-[#344054]">
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">1. Phạm vi dữ liệu Google OAuth 2.0</h2>
              <p className="mt-2">
                Khi bạn chọn <strong>Tiếp tục với Google</strong>, CashFlow Guard AI chỉ yêu cầu ba quyền tối thiểu theo chuẩn OpenID Connect:{" "}
                <code className="rounded bg-[#F2F4F7] px-1.5 py-0.5 text-[13px]">openid</code>,{" "}
                <code className="rounded bg-[#F2F4F7] px-1.5 py-0.5 text-[13px]">email</code> và{" "}
                <code className="rounded bg-[#F2F4F7] px-1.5 py-0.5 text-[13px]">profile</code>. Hệ thống không yêu cầu quyền đọc Gmail, Google Drive hay Google Calendar.
              </p>
            </section>
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">2. Bảo vệ phiên đăng nhập &amp; mật khẩu</h2>
              <p className="mt-2">
                Mật khẩu người dùng được băm bằng thuật toán <strong>scrypt</strong> kèm muối ngẫu nhiên, không bao giờ lưu dạng văn bản thuần. Phiên làm việc sử dụng cookie <strong>HttpOnly</strong> kèm cơ chế chống CSRF và cho phép thu hồi từ xa tại Trung tâm Bảo mật.
              </p>
            </section>
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">3. Ẩn danh dữ liệu nhạy cảm (PII)</h2>
              <p className="mt-2">
                Trước khi trích xuất lời hẹn thanh toán bằng AI, mô-đun AI01 tự động thay thế tên cá nhân, số điện thoại và thông tin định danh khách hàng bằng các mã ẩn danh cục bộ.
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
