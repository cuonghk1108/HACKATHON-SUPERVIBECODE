import Link from "next/link";
import { ArrowLeft, FileText } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export const metadata = {
  title: "Điều khoản sử dụng",
};

export default function TermsPage() {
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
            <FileText className="h-4 w-4 text-[#D71920]" />
            Quy định vận hành hệ thống
          </div>
          <h1 className="mt-2 text-[28px] font-bold tracking-tight text-[#101828]">
            Điều khoản Sử dụng
          </h1>
          <p className="mt-2 text-[14px] text-[#667085]">
            Điều khoản sử dụng dịch vụ phần mềm quản trị dòng tiền và vận hành doanh nghiệp CashFlow Guard AI.
          </p>

          <div className="mt-8 space-y-6 text-[14.5px] leading-relaxed text-[#344054]">
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">1. Tài khoản &amp; Phân quyền</h2>
              <p className="mt-2">
                Mỗi tài khoản mới mặc định được cấp quyền người dùng chuẩn (User). Việc liên kết tài khoản Google phải được chủ tài khoản xác nhận thủ công trong Trung tâm Bảo mật; hệ thống không tự động gộp tài khoản trùng email.
              </p>
            </section>
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">2. Toàn vẹn dữ liệu tài chính</h2>
              <p className="mt-2">
                Các gợi ý dự báo dòng tiền, phân tích tồn kho (ROP) và trích xuất hóa đơn OCR là công cụ hỗ trợ ra quyết định; người dùng có trách nhiệm kiểm duyệt trước khi ghi nhận vào sổ công nợ chính thức.
              </p>
            </section>
            <section>
              <h2 className="text-[17px] font-bold text-[#101828]">3. An toàn truy cập</h2>
              <p className="mt-2">
                Người dùng có thể theo dõi danh sách thiết bị đang đăng nhập, nhật ký bảo mật và chủ động đăng xuất toàn bộ thiết bị bất cứ lúc nào tại mục Tài khoản &amp; Bảo mật.
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
