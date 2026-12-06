# HACKATHON-SUPERVIBECODE

CashFlow Guard AI • Đội 6 Super Vibecode • AI01 — Võ Xuân Cường

AI01 tạo bản xem trước của tin nhắn thu nợ. Backend che tên, số điện thoại, email và số tài khoản theo ngữ cảnh. Frontend nhận văn bản đã che và danh sách thẻ, giữ nguyên tiền và ngày để chủ cửa hàng kiểm tra trước khi trích lời hẹn.

## Chạy tại thư mục gốc

Dùng Python 3.12. Trên PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

Mở [Swagger UI](http://127.0.0.1:8000/docs) hoặc thử riêng bộ lọc với `python backend/preview_ai01.py M05`. Bộ lọc dùng thư viện chuẩn Python. Máy chủ demo nhận giao diện cục bộ tại cổng 3000.

## Xem trước lời hẹn

Gửi `POST /api/promises/sanitize` với Content-Type `application/json`. Trường `message` nhận 1–8.000 ký tự, có ít nhất một ký tự khác khoảng trắng. Phản hồi lỗi 422 dùng thông báo chung để tránh trả lại nguyên tin nhắn.

```json
{"message":"Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau"}
```

Kết quả HTTP 200:

```json
{
  "sanitized_message": "Thứ Sáu này [NAME_1] ([PHONE_1]) trả trước 20 triệu, phần còn lại tuần sau",
  "pii_redacted": [
    {"type": "NAME", "token": "[NAME_1]"},
    {"type": "PHONE", "token": "[PHONE_1]"}
  ]
}
```

Thẻ đánh số riêng theo loại trong từng tin. Một số điện thoại xuất hiện nhiều lần có thể dùng chung thẻ. Phản hồi chỉ có hai trường trên. Dữ liệu tiền, ngày, trạng thái và bằng chứng trong [mẫu AI02](docs/ai01/examples/m05_split.json) là dữ liệu giả lập cho bước trích xuất sau này.

## Bách · FastAPI và AI02

Máy chủ mẫu dùng danh bạ giả lập trong [main.py](backend/app/main.py). Khi ghép vào ứng dụng chung, đăng ký router một lần. Ví dụ khi thư mục chạy là `backend`:

```python
from app.routers.ai01 import get_contacts, router

app.include_router(router)
app.dependency_overrides[get_contacts] = load_contacts_for_current_shop
```

Hàm do backend cung cấp phải trả về hai nhóm tên thuộc cửa hàng đã xác thực, ví dụ `(("Lan", "Hùng"), ("Thanh",))`. Nhóm thứ hai dành cho từ đa nghĩa trong ngữ cảnh “nhờ … liên hệ”. Nếu ứng dụng đã có prefix `/api`, đăng ký router trực tiếp vào app để tránh lặp prefix. Đường dẫn của router đã có `/api/promises`.

Khi triển khai `POST /api/promises/extract`, gọi trực tiếp `sanitize_pii(message, contact_names=names, contextual_names=aliases)` từ `app.services.pii_filter` trên máy chủ. Chỉ dùng `sanitized_message` làm nội dung tin gửi mô hình và đối chiếu với bản đã xem trước. Dùng thời điểm gửi và số dư nợ từ nguồn nghiệp vụ để tính ngày và tiền. AI01 chạy cục bộ, không ghi DB hay gọi dịch vụ AI.

## Việt · Next.js

Dùng [hàm TypeScript](frontend/src/lib/ai01.ts) từ màn “Soi dữ liệu gửi AI”. Khi dùng chung origin hoặc đã có proxy, bỏ qua tham số URL. Với hai cổng chạy riêng:

```ts
import { previewPII } from "./lib/ai01";

const result = await previewPII(message, "http://127.0.0.1:8000");
const preview = result.sanitized_message;
const tags = result.pii_redacted;
```

Hiển thị bản xem trước dưới dạng văn bản. Hủy yêu cầu đang chờ bằng AbortSignal khi người dùng đổi tin nhắn. Khi lỗi, giữ form và cho sửa. Với tên lạ hoặc tài khoản tách nhóm bất quy tắc, cho người dùng rà soát trước khi gửi.

## Anh · Dữ liệu nghiệm thu

- [P1–P5](fixtures/pii_cases.json) và [M01–M20](fixtures/messages_20.json) chứa đầu vào và đáp án mẫu.
- [1.536 ca AI01](fixtures/ai01/pii_1536.jsonl) bao gồm 24 nghiệp vụ, 96 mẫu câu và 16 cách viết thông tin cá nhân. Kiểm thử gửi từng tin qua FastAPI rồi so toàn văn với `expected_masked`. Mọi định danh trong dữ liệu thử đều là giả lập.
- [Mẫu phản hồi AI02](docs/ai01/examples/) và [JSON Schema](docs/ai01/extract_response.schema.json) giúp thống nhất hợp đồng duyệt lời hẹn. API xem trước chỉ xử lý phần che dữ liệu.

Tỷ lệ khớp của bộ mẫu dùng làm mốc kiểm thử hồi quy. Tên ngoài danh bạ, từ đa nghĩa và định dạng số mới cần kiểm thêm bằng dữ liệu được phép sử dụng.
