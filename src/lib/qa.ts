export type QaScenarioId = "S01" | "S02" | "S03" | "S04" | "S05" | "S06" | "S07";

export async function verifyDemoWorkbook(bytes: Uint8Array): Promise<void> {
  const { unzipSync, strFromU8 } = await import("fflate");
  const entries = unzipSync(bytes);
  const parser = new DOMParser();
  function xml(path: string): Document {
    if (!entries[path]) throw new Error("Thiếu thành phần XLSX " + path);
    const document = parser.parseFromString(strFromU8(entries[path]), "application/xml");
    if (document.querySelector("parsererror")) throw new Error("XML bảng tính không hợp lệ.");
    return document;
  }
  const names = Array.from(xml("xl/workbook.xml").getElementsByTagName("sheet"), (el) => el.getAttribute("name"));
  if (names.join(",") !== "TongHop,CongNoBanHang,TonKhoCanhBao") throw new Error("Sai danh mục ba bảng nghiệm thu.");
  const rows = (index: number) => Array.from(xml("xl/worksheets/sheet" + index + ".xml").getElementsByTagName("row"),
    (row) => Array.from(row.getElementsByTagName("c"), (cell) => cell.textContent ?? ""));

  const summary = new Map(rows(1).map(([label, value]) => [label, value]));
  const expected = {
    "Ngày mốc": "2026-12-11", "Doanh thu": "45000000", "Đã thu": "20000000",
    "Phải thu": "25000000", "Phải trả": "60000000", "Tiền mặt": "50000000",
    "Đáy dòng tiền 7 ngày": "-10000000",
  };
  for (const [label, value] of Object.entries(expected)) {
    if (summary.get(label) !== value) throw new Error("Bảng tổng hợp lệch ở chỉ tiêu " + label);
  }
  const invoice = rows(2).find((row) => row[1] === "INV-001");
  if (invoice?.[0] !== "ORD-001" || invoice.slice(4, 7).join(",") !== "45000000,20000000,25000000") {
    throw new Error("Số tiền hóa đơn INV-001 trên Excel bị lệch.");
  }
  const coffee = rows(3).find((row) => row[0] === "COF001");
  if (coffee?.slice(2, 5).join(",") !== "13,19,12") throw new Error("Tồn kho và đề xuất nhập COF001 trên Excel bị lệch.");
}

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
    criteria: "Xuất COF001 28 → 13 và MIL001 40 → 15. Xuất lặp trả 409 và tải PDF INV-001.",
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
    criteria: "Ba webhook đồng thời tạo một dòng sổ. Quỹ 50 triệu, phải thu 25 triệu. Kiểm tra cả giao dịch lệch.",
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
