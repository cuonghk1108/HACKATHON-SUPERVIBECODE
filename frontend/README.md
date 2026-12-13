# Frontend CashFlow Guard AI (Việt)

Next.js 16 + TypeScript + Recharts. Trang giới thiệu `/`, `/review` duyệt lời hẹn, `/dashboard` dòng tiền, công nợ và QR mô phỏng.

## Chạy từ thư mục gốc

Cần Node ≥ 20.9, Python ≥ 3.11 và Docker Compose.

```bash
npm ci
npm run init      # cài backend, khởi động PostgreSQL, tạo schema và build
npm run test:frontend
npm run dev       # http://localhost:3000
```

## Công tắc mock

Các biến được đọc lúc build. Xem [hướng dẫn AI02](../README.md) để chạy kết hợp.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `NEXT_PUBLIC_USE_MOCKS` | `false` | `false` hoặc bỏ trống: gọi FastAPI thật. `true`: dùng `src/mocks/db.ts` trong trình duyệt. |
| `NEXT_PUBLIC_USE_AI02` | `false` | Bật trong .env.example để gọi AI thật khi sổ và QR dùng mock. |
| `NEXT_PUBLIC_API_BASE` | rỗng | Origin FastAPI, ví dụ `http://127.0.0.1:8000`. |

Khi bật mock, mọi màn hình có dải cảnh báo "API giả lập". Dữ liệu mock lưu trong `localStorage` và trở về trạng thái sạch bằng nút **Đặt lại demo**.

## Chạy với PostgreSQL

`npm run init` chỉ tạo `.env.local` nếu chưa có. Bật FastAPI bằng `npm run backend:dev` theo hướng dẫn tại README gốc. `NEXT_PUBLIC_AS_OF=2026-12-10` dùng cho sổ demo, bỏ trống khi dùng ngày hiện tại. Dashboard gọi backend PostgreSQL cho sổ, khoản chờ, kho, what-if, QR (`/payment-requests`), webhook (`/payments/webhook`) và đặt lại demo (`/demo/reset`). QR hiển thị theo chuẩn VietQR; đặt `NEXT_PUBLIC_VIETQR_BIN` và `NEXT_PUBLIC_VIETQR_ACCOUNT` để dùng tài khoản thật.

## Kịch bản demo chỉ dùng mock (NEXT_PUBLIC_USE_MOCKS=true, NEXT_PUBLIC_USE_AI02=false)

1. `/review`: bấm **Trích xuất lời hẹn** với tin mẫu M05. Hai khoản hiện ra: 20.000.000 ₫ ngày 11/12/2026, và 25.000.000 ₫ chưa rõ ngày (Chờ xác nhận). Bấm **Xác nhận** khoản 20 triệu.
2. `/dashboard`: số dư 30.000.000 ₫, công nợ 45.000.000 ₫, cần làm rõ 25.000.000 ₫. Dự báo đúng hẹn thiếu 10.000.000 ₫ ngày 12/12/2026.
3. What-if chọn khoản 20 triệu trễ 3 ngày: thiếu 30.000.000 ₫ ngày 12/12/2026.
4. **Tạo QR** (mặc định 20.000.000 ₫), bấm **Khách thanh toán**: số dư **50.000.000 ₫**, công nợ còn **25.000.000 ₫**, sao kê có một dòng, dự báo vẫn thiếu 10 triệu (không cộng trùng).
5. Ca lỗi: **Gửi lại sự kiện** (không cộng lại), **Sai mã** (không ghi nhận), **Sai số tiền** (vào hàng chờ đối soát). Tin nhắn không có mẫu sẽ hiện "AI không khả dụng" và cho nhập tay.

## Hợp đồng API frontend đang dùng

Đường dẫn theo mục "API tối thiểu" trong kế hoạch triển khai, thêm tiền tố `/api` như router AI01. Kiểu dữ liệu nằm hết trong `src/lib/api.ts`.

| Gọi | Nguồn | Trạng thái |
|---|---|---|
| `POST /api/promises/extract` | Tin nhắn, mã hóa đơn, dư nợ và thời điểm gửi | AI02 |
| `POST /api/inbound-docs/extract` | multipart, trường file | AI02 |
| POST /api/bills/{bill_id}/promises | amount_vnd, due_date, source_message | Ghi lịch thu |
| PATCH /api/promises/{promise_id} | due_date | Duyệt lịch chờ |
| GET /api/cashflow | as_of | Sổ, khoản chờ, dự báo, kho, cảnh báo |
| POST /api/cashflow/scenarios | as_of, promise_id, delay_days | Mô phỏng cùng ngày mốc, không ghi sổ |

## Bàn giao FE05 (14/12/2026)

- Build sạch: `npm ci && npm run build` chạy được, các trang `/`, `/review`, `/dashboard`, `/login` trả 200, server không báo lỗi.
- `npm run test:frontend`: 7/7 test đạt, gồm kịch bản demo từ dữ liệu sạch: sau QR 20 triệu số dư 50.000.000 ₫, công nợ còn 25.000.000 ₫, sự kiện trùng chỉ tính một lần, dự báo không cộng trùng.
- Chưa kiểm tra tự động: luồng với FastAPI + PostgreSQL thật (cần Docker) và console trình duyệt. Việt (QA) chạy lại kịch bản demo ở trên trên backend thật trước khi nộp.
- Nộp bài: Cường.
