# HACKATHON-SUPERVIBECODE

## Nhận tin Zalo OA qua webhook

1. Trong Zalo Developers, dùng ứng dụng được liên kết và cấp quyền với Official Account của cửa hàng. Đăng ký sự kiện tin văn bản khách gửi đến OA (`user_send_text`). [Đặc tả sự kiện Zalo](https://stc-developers.zdn.vn/docs/v2/official-account/webhook/tin-nhan/su-kien-nguoi-dung-gui-tin-nhan).
2. Cấu hình ở backend: `ZALO_APP_ID`, `ZALO_OA_ID`, `ZALO_OA_SECRET` (OA secret key) và `ZALO_REVIEW_TOKEN` (khóa ngẫu nhiên riêng cho người duyệt). Không đưa các khóa này vào Git hoặc biến NEXT_PUBLIC. Khởi động lại FastAPI.
3. Cấu hình URL công khai HTTPS cho callback `POST /api/zalo/webhook`. Chỉ công khai đường dẫn callback; đặt giao diện nhân viên và các API nội bộ sau lớp xác thực. Nếu chạy khác origin, cấu hình CORS cho đúng origin giao diện. Chữ ký được đối chiếu từ nguyên văn body. Tin trùng msg_id của cùng OA chỉ ghi một lần. Kiểm tra bằng tin mới gửi từ một tài khoản khách vào OA.
4. Bật chế độ FastAPI trên frontend, mở **Nhận tin nhắn từ Zalo Official Account**, nhập khóa duyệt, chọn tin, chọn hóa đơn rồi bấm trích xuất. Hộp thư hiển thị tối đa 50 tin gần nhất, ngày gửi quy về giờ Việt Nam. Backend lưu văn bản đã qua bộ lọc AI01 trong SQLite; bộ lọc có thể bỏ sót thông tin ngoài danh bạ. Không lưu ảnh, tên tài khoản gửi hoặc khóa duyệt vào trình duyệt.

Đây là luồng nhận sự kiện mới. Việc nhập lịch sử chat cá nhân, tin thoại và tin ảnh qua webhook nằm ngoài phạm vi triển khai này. Kiểm thử tích hợp nằm tại tests/test_zalo.py.

## AI05 · Đọc ảnh chụp đoạn chat

Tính năng mở rộng theo yêu cầu sau AI04. Tại trang duyệt lời hẹn, mở **Đọc tin nhắn từ ảnh chat**, chọn PNG/JPEG (tối đa 5 MiB và 12 triệu điểm ảnh). Ảnh được đọc bằng Tesseract.js và bộ ngôn ngữ tiếng Việt ngay trong trình duyệt. Worker, WebAssembly và dữ liệu ngôn ngữ được phục vụ từ chính frontend. Lần cài gói npm cần truy cập kho gói; bước OCR không cần OpenAI API key.

Sửa chữ OCR hoặc bôi đen riêng lời khách, nhấn **Dùng nội dung đã kiểm tra**. Với FastAPI, chọn hóa đơn, điền ngày gửi của tin gốc rồi nhấn trích xuất. Không dùng ngày chụp ảnh thay cho ngày gửi. Hãy kiểm tra số tiền và dấu phân cách trước khi duyệt. AI05 không tự nhận diện người gửi trong ảnh có nhiều người tham gia.

Từ thư mục frontend chạy `npm ci`, sau đó `npm run dev` hoặc `npm run build`. Hai lệnh này tự chuẩn bị tài nguyên OCR. Chạy `node scripts/check-chat-ocr.mjs` để kiểm tra ảnh tổng hợp tại fixtures/ai05/chat-mau.png. Kiểm thử này đo một ảnh chữ rõ, chưa đánh giá độ chính xác trên ảnh Zalo thật.

## AI04 · Đánh giá 20 tin nhắn

Từ thư mục gốc, cài `backend/requirements-test.txt` rồi chạy `python scripts/eval_ai_20.py`.
Xem [báo cáo](docs/ai_eval_report.md) và [dữ liệu từng ca](docs/ai_eval_report.json).
Chương trình mặc định chạy local. Để đo OpenAI trên cùng dữ liệu giả lập, cấu hình
OPENAI_API_KEY trong môi trường rồi chạy với `--mode auto --out work/eval-provider`.
Truyền đơn giá VNĐ cho một triệu token qua `--input-vnd-per-million`,
`--cached-vnd-per-million` và `--output-vnd-per-million` để tính phí từ usage thực.
Phép quy đổi giả định một tin cho mỗi đơn. Thiếu usage hoặc đơn giá thì báo chi phí chưa xác định.
Ngưỡng theo PDF là đúng tiền ≥95%, đúng ngày cụ thể ≥90%, an toàn khi cần duyệt
và bảo toàn PII/tiền 100%, độ trễ trung bình dưới 2.500 ms. Lệnh trả mã lỗi khi trượt ngưỡng.

## AI03 · Dự báo quỹ và cảnh báo nhập hàng

Tại thư mục gốc với Python 3.11+, chạy lần lượt

```powershell
python -m pip install -r backend/requirements-test.txt
python -m pytest -q tests
# Chạy thử AI03 với sổ riêng
$env:CASHFLOW_DB_PATH = "backend/data/ai03-demo.sqlite3"
$env:CASHFLOW_INIT = "demo"
python -m uvicorn backend.app.main:app --port 8000
```

Mở [Swagger](http://127.0.0.1:8000/docs) hoặc dùng các liên kết sau khi chạy API với sổ mẫu ban đầu.

| Mốc 10/12/2026 | Đáy quỹ | Nhập 12 thùng | Nhập 6 thùng |
|---|---:|---:|---:|
| [Đúng hẹn](http://127.0.0.1:8000/api/forecast/cashflow?as_of=2026-12-10) | −10 triệu | −24,4 triệu | −17,2 triệu |
| [Trễ 3 ngày](http://127.0.0.1:8000/api/forecast/cashflow?as_of=2026-12-10&promise_id=PROM-001&delay_days=3) | −30 triệu | −44,4 triệu | −37,2 triệu |

[Kho và cảnh báo](http://127.0.0.1:8000/api/forecast/inventory?as_of=2026-12-10) nhận cùng tham số. Đọc items[].formula_explain và decision_advisory. Đợt đầu 6 thùng vẫn thiếu tiền. funding_gap_vnd cho biết phần thiếu nếu trả tiền nhập ngay. collect_first chỉ ra lời hẹn lớn nhất cần đôn đốc, không cộng thêm tiền vào dự báo.

Ngày đầu giữ nguyên số dư SQLite. Sáu ngày sau chỉ cộng lời hẹn đã xếp lịch và trừ khoản phải trả mở đúng hạn. scheduled tương ứng confirmed trong tài liệu. PROM-001 tương ứng P-01. Nếu bỏ as_of, dùng ngày Việt Nam. Thay as_of chỉ đổi mốc tính trên sổ hiện tại, không phục dựng sổ lịch sử.

GET /api/cashflow và POST /api/cashflow/scenarios hỗ trợ hợp đồng FE03. Ví dụ JSON cho POST là `{"as_of":"2026-12-10","promise_id":"PROM-001","delay_days":3}`. baseline giữ đường cơ sở. Mô phỏng không cập nhật lịch gốc.

### Nguồn dữ liệu và giới hạn tích hợp

Mặc định CASHFLOW_INIT=empty tạo sổ mới có số dư 0. Chỉ đặt demo khi tạo sổ thử nghiệm mới. Không tự nạp mẫu cho sổ cũ, kể cả khi đã xóa dữ liệu. Đổi biến môi trường không đặt lại sổ. Với sổ cũ, sao lưu trước khi nâng cấp. Lần mở đầu bổ sung các bảng còn thiếu trong một giao dịch. Yêu cầu SQLite 3.37+ cho bảng STRICT. Nếu tên cột kho không tương thích, quá trình nâng cấp dừng và hoàn tác thay đổi.

Hợp đồng tạm cho BE01/BE02 nằm ở backend/app/inventory.sql. Bên xuất kho ghi một dòng OUT cho mỗi SKU với source_type=ORDER_FULFILL và source_id là mã đơn trong giao dịch xuất kho. Ràng buộc UNIQUE chặn ghi trùng. Ngày moved_on dùng YYYY-MM-DD theo giờ Việt Nam. Không đưa lịch sử bán vào biến động kho lần thứ hai. AI03 đọc tồn IN trừ OUT đến hết ngày as_of, lấy doanh số lượng trong 14 ngày gồm ngày mốc và trung vị thời gian giao của các đơn đã nhận. Dữ liệu quỹ và kho được đọc trong cùng giao dịch. Ngày mốc không phục dựng số dư tài khoản quá khứ.

Khi thiếu lịch sử bán hoặc giao, thiếu biến động, thiếu ngày phải trả hoặc không có kho, kiểm tra warnings và xử lý decision_advisory=null. Tồn âm trả HTTP 409. inventory_source=sqlite chỉ nguồn đọc. data_mode=demo đánh dấu sổ tạo bằng mẫu. Sổ cũ có data_mode=existing, cần tự kiểm tra nguồn dữ liệu. Bộ kiểm thử ghi biến động trực tiếp bằng SQL thay cho API xuất kho chưa có trên main.

Sổ hiện chỉ có trạng thái đã trả hoặc chưa trả, chưa có bảng QR và sao kê nên payment_requests và ledger trả mảng rỗng. Chưa nối giao diện kho hoặc xử lý webhook. Khi thiếu tiền nhưng không cần nhập hàng, API dùng cash_only để tránh báo an toàn.

fixtures/ai03/reference.jsonl trích từ 1.536 tình huống giả lập AI01 V2, bỏ nội dung tin nhắn. Ba dãy số dư lần lượt là đúng hẹn, trễ toàn bộ 3 ngày và không thu trong kỳ. Lịch sử bán, giao hàng được dựng lại từ tốc độ và thời gian giao tham chiếu. Đây là kiểm thử công thức, chưa đo sai số dự đoán trên doanh nghiệp thật.

CashFlow Guard AI • Đội 6 Super Vibecode • AI01 và AI02 — Võ Xuân Cường

## AI02 · Chạy thử trên máy

Dùng Python 3.11+ và Node.js 24. Tại thư mục gốc, mở hai cửa sổ PowerShell. Chỉ sao chép tệp môi trường khi chưa có cấu hình riêng.

```powershell
python -m pip install -r backend/requirements-test.txt
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
python -m uvicorn backend.app.main:app --env-file backend/.env --port 8000
```

```powershell
cd frontend
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm ci
npm run dev
```

Mở http://localhost:3000/dashboard và http://127.0.0.1:8000/docs. Để dùng chung sổ mẫu, chạy backend bằng lệnh AI03 ở đầu tài liệu. Chỉ cần một tiến trình FastAPI. Khi đã có frontend/.env.local, đồng bộ bốn biến theo frontend/.env.example rồi khởi động lại Next.js. Nếu không có .env.local, giao diện mặc định chạy mock.

Trên dashboard, chọn PROM-001 (20 triệu ngày 11/12), thử trễ 3 ngày và kiểm tra đáy quỹ sau nhập đủ là −44,4 triệu. Tắt mô phỏng, duyệt ngày 12/12 cho PROM-002 và kiểm tra đáy quỹ cơ sở tăng lên 15 triệu. Bước duyệt ghi vào sổ SQLite. INV-001 trong sổ mẫu đã phân bổ đủ 45 triệu gồm cả 25 triệu chờ duyệt. Để thử lưu lời hẹn mới, tạo hóa đơn khác bằng POST /api/bills trong Swagger với hướng receivable, sau đó tải lại trang duyệt. QR và đặt lại demo chỉ dùng trong chế độ mô phỏng.

## Ledger backend · FastAPI + SQLite

The ledger API persists bills and collection promises in `backend/data/cashflow.sqlite3` (override with `CASHFLOW_DB_PATH`). On first use it creates a demo account with 30,000,000 VND, an unpaid 45,000,000 VND customer invoice, and an unpaid 60,000,000 VND supplier invoice due Saturday, 12 December 2026. The customer invoice has a scheduled 20,000,000 VND collection and a separate 25,000,000 VND promise pending date review.

- `GET /api/ledger/summary` and `GET /api/debts` show the account balance and unpaid receivable/payable totals.
- `GET /api/bills` lists bills; filter with `?direction=receivable` or `?direction=payable`. `POST /api/bills` saves another bill.
- `GET /api/bills/{bill_id}/promises` lists collection installments. `POST /api/bills/{bill_id}/promises` appends one; omit `due_date` to send it for review.
- `GET /api/promises/vague` lists promises without a confirmed date. `PATCH /api/promises/{promise_id}` with `{"due_date":"2026-12-14"}` confirms a date.

Amounts are integer VND. Collection promises are schedules, not received cash; they do not reduce the unpaid invoice or increase the bank balance. This demo ledger does not yet record receipts or mark bills paid.

### Kịch bản kiểm tra

1. Gọi `POST /api/promises/extract` bằng JSON dưới đây. AI01 che tên và điện thoại trước khi AI02 tách từng đợt. Mở đối chiếu đoạn trích với tin đã che.

```json
{
  "message": "Thứ Sáu này Lan (0901234567) trả trước 20 triệu, phần còn lại tuần sau",
  "sent_at": "2026-12-10T09:00:00+07:00",
  "remaining_vnd": 45000000,
  "invoice_id": "INV-001"
}
```

2. Kiểm tra đợt đầu 20 triệu ngày 11/12/2026 và đợt sau 25 triệu ở trạng thái pending_review. Cụm “tuần sau” chưa xác định ngày. Thời điểm gửi được quy về UTC+7. Nếu chỉ gửi message, ứng dụng demo dùng ba giá trị ngữ cảnh như trên.
3. Tải [hóa đơn mẫu](fixtures/ai02/IN-2026-01.pdf) qua `POST /api/inbound-docs/extract` (multipart, trường file). Đối chiếu 40 × 1.500.000 = 60.000.000 đồng, hạn 12/12/2026. Hóa đơn luôn cần duyệt. Mã doc_id theo SHA-256 giúp nhận biết cùng tệp, chưa chống ghi sổ trùng.

### Phạm vi và dữ liệu

- AI02_MODE=local chạy quy tắc tiếng Việt và đọc PDF có lớp chữ theo nhãn mẫu. Giới hạn 5 MiB, tối đa 5 trang PDF. Ảnh JPEG/PNG và PDF scan cần Vision. Khi thiếu cấu hình, giao diện yêu cầu nhập tay. Kiểm tra ai_mode, error và warnings kể cả khi HTTP 200.
- Để thử mô hình, đặt AI02_MODE=auto và OPENAI_API_KEY trong backend/.env rồi khởi động lại API. Chỉ dùng dữ liệu được phép gửi ra ngoài. Dịch vụ nhận tin đã lọc kèm ngày và dư nợ, hoặc chữ hay ảnh hóa đơn **chưa che thông tin**. Không đưa khóa vào frontend. Chế độ auto thiếu khóa sẽ chạy cục bộ.
- Trước khi triển khai thật, backend cần xác thực người dùng, thay danh bạ demo và lấy dư nợ theo quyền truy cập từ cơ sở dữ liệu. AI02 chỉ trả bản nháp. BE03 phụ trách duyệt, lưu và cập nhật sổ. Điểm 0,85 của quy tắc cục bộ là giá trị quy ước, chưa được hiệu chuẩn.
- Chạy `python -m unittest discover -s tests` và `node --test frontend/src/mocks/db.test.ts` tại thư mục gốc. Kiểm thử dùng 20 ca tham chiếu và phản hồi Vision mô phỏng. Cần đánh giá riêng trên hóa đơn thật trước khi dùng cho nghiệp vụ.

### Chạy lại 3.136 tình huống

Từ thư mục gốc, chạy `python scripts/check_ai02.py`. Chương trình chạy cục bộ với dữ liệu giả lập, ghi đè `AI02_3136.csv` và trả mã thoát 1 nếu có sai lệch hoặc thiếu ca.

- 1.536 ca AI01 chỉ đối chiếu nội dung sau khi che thông tin cá nhân.
- 1.600 ca AI02 gồm 16 nhóm, mỗi nhóm 100 biến thể. Kiểm tra số tiền, ngày, trạng thái, cờ cần duyệt hoặc mã lỗi. Hai nhóm “Dời khoản” và “Vừa gửi” dùng để kiểm tra lại lỗi đã sửa.

Đây là bộ kiểm thử hồi quy trên các mẫu đã biết. Kết quả không đo độ chính xác trên tin nhắn thực tế hay khả năng đọc ảnh của Vision.

## AI01 · Lọc thông tin cá nhân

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
