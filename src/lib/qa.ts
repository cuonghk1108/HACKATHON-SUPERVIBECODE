export type QaScenarioId = "S01" | "S02" | "S03" | "S04" | "S05" | "S06" | "S07";

export type QaStatus = "pending" | "pass" | "fail";

export type QaCheckItem = {
  id: QaScenarioId;
  code: string;
  title: string;
  criteria: string;
  status: QaStatus;
  detail: string;
  verifiedAt: string | null;
};

export const INITIAL_QA_CHECKS: QaCheckItem[] = [
  {
    id: "S01",
    code: "S01: Excel",
    title: "Nhập đơn hàng Excel & Chặn lỗi SKU",
    criteria: "Bắt lỗi SKU_999 (sheet/dòng), nhập ORD-001 (45tr) & chặn upload trùng file",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S02",
    code: "S02: Barcode",
    title: "Xuất kho Barcode & Đồng bộ PDF",
    criteria: "Quét/nhập BC-COF001-893 xuất kho (COF001: 28 → 13) & sinh PDF INV-001",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S03",
    code: "S03: PDF/OCR",
    title: "OCR Hóa đơn đầu vào & Chống duyệt lặp",
    criteria: "Đọc IN-2026-01.pdf (60tr, hạn 12/12) & duyệt chứng từ đúng 1 lần",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S04",
    code: "S04: AI & PII",
    title: "Trích xuất lời hẹn AI & Che PII",
    criteria: "Che [NAME_1], [PHONE_1], tách P-01 (20tr, 11/12) & P-02 (25tr, chờ xác nhận)",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S05",
    code: "S05: Dự báo Kép",
    title: "Mô phỏng What-if & Cảnh báo Kép Kho ↔ Tiền",
    criteria: "Đáy cơ sở -10tr, What-if -30tr, ROP COF001 = 19, tách đơn 6 thùng + thu P-01",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S06",
    code: "S06: QR",
    title: "Thử lửa QR lặp ×3 chống ghi trùng",
    criteria: "3 webhook liên tiếp → 1 ghi mới, 2 bỏ qua trùng → Tiền 50tr, Phải thu 25tr",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
  {
    id: "S07",
    code: "S07: Báo cáo XLSX",
    title: "Xuất báo cáo vận hành operations.xlsx",
    criteria: "Tải file operations.xlsx phản ánh đúng số liệu sổ quỹ & tồn kho SQLite",
    status: "pending",
    detail: "Chưa thực thi kiểm chứng trong phiên hiện tại.",
    verifiedAt: null,
  },
];
