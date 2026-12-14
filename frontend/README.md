# Frontend CashFlow Guard AI (Việt)

Next.js 16 + TypeScript + Recharts. Hai màn hình: `/` duyệt lời hẹn, `/dashboard` dòng tiền, công nợ và QR mô phỏng.

## Chạy

Cần Node ≥ 20.9.

```bash
cd frontend
npm ci
npm test          # kiểm tra nghiệp vụ của mock (số liệu demo, chống cộng trùng, đối soát)
npm run build
npm start         # http://localhost:3000
```

## Công tắc mock

Các biến được đọc lúc build. Xem [hướng dẫn AI02](../README.md) để chạy kết hợp.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `NEXT_PUBLIC_USE_MOCKS` | `true` | `true`: dùng `src/mocks/db.ts` trong trình duyệt. `false`: gọi FastAPI thật. |
| `NEXT_PUBLIC_USE_AI02` | `false` | Bật trong .env.example để gọi AI thật khi sổ và QR dùng mock. |
| `NEXT_PUBLIC_API_BASE` | rỗng | Origin FastAPI, ví dụ `http://127.0.0.1:8000`. |

Khi bật mock, mọi màn hình có dải cảnh báo "API giả lập". Dữ liệu mock lưu trong `localStorage` và trở về trạng thái sạch bằng nút **Đặt lại demo**.

## Chạy với SQLite

Sao chép .env.example thành .env.local trước khi build. Bật FastAPI theo mục AI03 của README gốc. NEXT_PUBLIC_AS_OF=2026-12-10 dùng cho sổ demo, bỏ trống khi dùng ngày hiện tại. Giao diện SQLite không gọi API QR, webhook hoặc reset. Dashboard cho phép duyệt ngày của khoản chờ, xem kho và kiểm tra mức thiếu tiền sau khi tách đơn.

## Kịch bản demo chỉ dùng mock (NEXT_PUBLIC_USE_MOCKS=true, NEXT_PUBLIC_USE_AI02=false)

1. `/`: bấm **Trích xuất lời hẹn** với tin mẫu M05. Hai khoản hiện ra: 20.000.000 ₫ ngày 11/12/2026, và 25.000.000 ₫ chưa rõ ngày (Chờ xác nhận). Bấm **Xác nhận** khoản 20 triệu.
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
