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

## Kịch bản demo và số phải thấy (từ dữ liệu sạch)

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
| `POST /api/promises/confirm` `{invoice_id, amount_vnd, expected_on, evidence}` → payment_promise | **Đề xuất** từ bảng `payment_promises` | Chờ BE02 xác nhận |
| `GET /api/cashflow` → `{as_of, balance_vnd, invoices, promises, payables, ledger, payment_requests, forecast}` | **Đề xuất** | Chờ BE02/AI03 |
| `POST /api/cashflow/scenarios` `{promise_id, delay_days}` → `{forecast}` | **Đề xuất** | Chờ AI03 |
| `POST /api/payment-requests` `{invoice_id, amount_vnd}` → payment_request | **Đề xuất** từ bảng `payment_requests` | Chờ BE03 |
| `POST /api/payments/webhook` `{transaction_id, reference, amount_vnd}` → `{result}` | **Đề xuất** | Chờ BE03 |
| `POST /api/demo/reset` | **Không có trong FE01** | Chờ BE04 |

Khi backend chốt khác đề xuất, chỉ cần sửa `src/lib/api.ts` (và mock nếu muốn giữ chế độ offline).
