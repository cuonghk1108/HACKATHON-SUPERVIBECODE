<p align="center">
  <img src="frontend/public/brand/cashflow-guard-logo.png" width="156" alt="Logo CashFlow Guard AI">
</p>

# CashFlow Guard AI

**Biết ngày nào quỹ có thể thiếu tiền trước khi chốt đơn nhập hàng.**

CashFlow Guard AI là không gian làm việc dành cho hộ kinh doanh và nhà phân phối nhỏ có bán chịu. Ứng dụng kết nối đơn Excel, xuất kho, hóa đơn, lời hẹn thanh toán và đối soát QR để chủ cơ sở thấy tác động của một khoản thu trễ lên quyết định nhập hàng.

**Đội 6 Super Vibecode · GDG-HUST Internal Hackathon 2026 · SME2**

![Next.js](https://img.shields.io/badge/Next.js-111827?style=for-the-badge&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-075985?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-087F72?style=for-the-badge&logo=fastapi&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Google Gemini](https://img.shields.io/badge/Gemini-3858E9?style=for-the-badge&logo=googlegemini&logoColor=white)
![pytest](https://img.shields.io/badge/pytest-2F4858?style=for-the-badge&logo=pytest&logoColor=white)

## Mục lục

- [Giới thiệu](#giới-thiệu)
- [Vấn đề và giải pháp](#vấn-đề-và-giải-pháp)
- [Mục tiêu dự án](#mục-tiêu-dự-án)
- [Tính năng](#tính-năng)
- [AI và dự báo tài chính](#ai-và-dự-báo-tài-chính)
- [Kiến trúc hệ thống](#kiến-trúc-hệ-thống)
- [Công nghệ sử dụng](#công-nghệ-sử-dụng)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Giao diện](#giao-diện)
- [Cơ sở dữ liệu](#cơ-sở-dữ-liệu)
- [Tài liệu API](#tài-liệu-api)
- [Cài đặt và chạy dự án](#cài-đặt-và-chạy-dự-án)
- [Biến môi trường](#biến-môi-trường)
- [Tích hợp VietQR và Zalo](#tích-hợp-vietqr-và-zalo)
- [Bảo mật](#bảo-mật)
- [Kiểm thử](#kiểm-thử)
- [Triển khai](#triển-khai)
- [Đội ngũ phát triển](#đội-ngũ-phát-triển)
- [Lộ trình](#lộ-trình)
- [Xử lý sự cố](#xử-lý-sự-cố)
- [Đóng góp](#đóng-góp)
- [Giấy phép](#giấy-phép)
- [Liên hệ](#liên-hệ)

## Giới thiệu

Người dùng đầu tiên mà đội hướng đến là nhà cung cấp nguyên liệu cho quán cà phê. Nhân viên nhận đơn từ Excel và trừ tồn khi giao hàng. Người giữ công nợ theo dõi khách trả từng đợt. Chủ cơ sở xem quỹ để quyết định có nên mua thêm nguyên liệu trước khi nhà cung cấp đến hạn thu tiền. Dự án kết nối ba việc đó trên cùng một bộ dữ liệu.

Mỗi lời hẹn có thể lần về hóa đơn, số tiền, ngày dự kiến và trạng thái duyệt. Khi tiền thực về qua một giao dịch đã đối soát, sổ ghi nhận khoản thu và dự báo cần loại phần đã nhận khỏi dòng tiền dự kiến. Người dùng vẫn quyết định duyệt lời hẹn, xác nhận chứng từ và xử lý khoản lệch.

## Vấn đề và giải pháp

Bảng tồn kho có thể báo sắp hết hàng trong khi một khoản thu lớn mới chỉ là lời hẹn trong tin nhắn. Nếu chủ cơ sở dùng lời hẹn như số dư thực, họ có thể đặt hàng rồi thiếu tiền đến hạn. CashFlow Guard AI đặt dự báo quỹ cạnh nhu cầu nhập hàng và cho phép thử ngày khách trả chậm trước khi quyết định.

| Kịch bản giả lập ngày 12/12/2026 | Đáy quỹ trước chi nhập | Nếu chi thêm 14,4 triệu để nhập đủ |
| --- | ---: | ---: |
| Khách trả đúng hẹn 20 triệu | −10 triệu đồng | −24,4 triệu đồng |
| Khách trả chậm ba ngày | −30 triệu đồng | −44,4 triệu đồng |

Giả định quỹ ban đầu là 30 triệu đồng, nhà cung cấp đến hạn 60 triệu ngày 12/12, khoản thu 20 triệu dự kiến vào 11/12 và chi phí nhập được trả trước hoặc trong ngày 12/12. COF001 còn 13 thùng, ngưỡng đặt lại là 19 thùng, và mức mục tiêu 25 thùng cần mua thêm 12 thùng. Chia lô làm giảm chi ngay, nhưng khoản thiếu quỹ vẫn cần được xử lý. Số liệu dùng để trình diễn, chưa đo tác động ở doanh nghiệp thật.

## Mục tiêu dự án

1. Chuẩn hóa dữ liệu đơn và tái sử dụng khi xuất kho, ghi nhận hóa đơn và lập báo cáo.
2. Giúp người phụ trách công nợ kiểm tra ngày, số tiền và chứng từ trước khi duyệt lời hẹn.
3. Cho chủ cơ sở so sánh số dư dự kiến bảy ngày giữa đúng hẹn và trả trễ.
4. Theo dõi giao dịch đã ghi nhận, giao dịch trùng và giao dịch cần đối soát theo trạng thái.
5. Tạo luồng trình diễn lặp lại được bằng bộ dữ liệu giả lập và chế độ AI cục bộ.

## Tính năng

| Nhóm nghiệp vụ | Có trong mã nguồn | Điều kiện sử dụng |
| --- | --- | --- |
| Đơn hàng và tồn kho | Xem trước tệp Excel, xác nhận nhập, hỗ trợ quét mã khi xuất và tải PDF hóa đơn mẫu | Dùng danh mục mã hàng và mẫu nhập. PDF phục vụ demo và đối chiếu vận hành. |
| Hóa đơn đầu vào và công nợ | Trích trường từ tài liệu, duyệt khoản phải trả, quản lý hóa đơn và hẹn thu, xuất báo cáo XLSX | Người dùng đối chiếu tổng tiền, ngày hạn và chứng từ trước khi duyệt. |
| Dòng tiền và Cảnh báo Kép | Dự báo bảy ngày, mô phỏng trễ hẹn và đối chiếu với nhu cầu nhập kho | Cần tồn hiện tại, khoản thu đã duyệt và chi đến hạn. |
| Trích lời hẹn | Xem trước phần che dữ liệu, tách số tiền và ngày, đưa câu chưa rõ vào hàng chờ | Có chế độ cục bộ. Mô hình bên ngoài cần khóa và cấu hình. |
| Tài khoản | Email/mật khẩu, hồ sơ, quản lý phiên, ngân hàng và sự kiện bảo mật. Có luồng Google OAuth | Đăng ký địa chỉ callback cho Google. Kiểm tra cấu hình gửi hướng dẫn đặt lại mật khẩu ở môi trường triển khai. |
| Quản trị cấp hệ thống | Đăng nhập riêng, thiết lập TOTP, quản lý người dùng, tổ chức, gói dịch vụ, nhật ký và tình trạng hệ thống | Khởi tạo tài khoản quản trị bằng cấu hình riêng. Rà quyền theo vai trò trong môi trường thử nghiệm. |
| VietQR và Zalo OA | Tạo yêu cầu thanh toán, nhận callback đối tác, nhận sự kiện Zalo OA và hỗ trợ nhắn qua OA | Dùng thông tin thử nghiệm được cấp và xác minh tích hợp trước khi làm việc với khách thật. |

Luồng demo đề xuất gồm nhập Excel, xuất kho, duyệt khoản chi, duyệt hẹn thu, mô phỏng trả trễ rồi kiểm tra một giao dịch QR giả lập. Giữ nguyên mốc ngày và bộ dữ liệu khi đối chiếu kết quả giữa các màn hình.

## AI và dự báo tài chính

| Phần | Đầu vào → đầu ra | Quy tắc cần giữ |
| --- | --- | --- |
| AI01 · Che thông tin cá nhân | Tin nhắn → văn bản đã che và thẻ nhận diện | Kiểm tra lại văn bản đã lọc trước khi chuyển ra nhà cung cấp mô hình. |
| AI02 · Trích lời hẹn | Tin nhắn, thời điểm gửi, hóa đơn và dư nợ → đề xuất từng đợt | Ngày kiểu “tuần sau” cần để trống nếu chưa rõ. Lời hẹn có ngày nhưng còn điều kiện vẫn có thể cần duyệt. |
| AI02 · Đọc chứng từ | PDF hoặc ảnh → trường dự thảo như tổng tiền và hạn trả | PDF có lớp chữ có thể xử lý cục bộ. OCR ảnh qua mô hình cần cấu hình. Người dùng duyệt khoản chi sau đối chiếu. |
| AI03 · Dự báo | Quỹ thực, thu chi theo ngày và dữ liệu tồn → dự báo bảy ngày và cảnh báo | Khoản đã ghi nhận vào quỹ chỉ được tính một lần. Kịch bản trả trễ dùng để xem tác động, lịch thu gốc giữ nguyên. |
| AI04 · Đánh giá | 20 tin giả lập có đáp án → báo cáo tiền, ngày và trạng thái | [Kết quả đã lưu](docs/ai_eval_report.md) mô tả lượt chạy cục bộ. Xem phần [Kiểm thử](#kiểm-thử) để biết trạng thái chạy lại. |

Có thể dùng `AI02_MODE=local` để chạy bộ mẫu. Với chế độ `auto`, chọn Gemini hoặc OpenAI ở backend và dùng khóa của nhà cung cấp tương ứng. Bản nháp AI phải qua kiểm tra hóa đơn, số tiền và ngày trước khi trở thành lịch thu.

Repository còn lưu ảnh mẫu AI05 và các script OCR ảnh chat. Manifest frontend hiện hành thiếu gói OCR mà các script này cần, nên hướng dẫn cài đặt bên dưới tập trung vào nhập tin văn bản và đọc chứng từ theo luồng AI02.

## Kiến trúc hệ thống

```mermaid
flowchart TD
    Web["Giao diện Next.js và quản trị"] -->|"Yêu cầu /api cùng nguồn"| API["FastAPI và xử lý nghiệp vụ"]
    API --> DB[("SQLite: sổ quỹ, kho và tài khoản")]
    API -->|"Trích xuất khi bật nhà cung cấp"| AI["Gemini hoặc OpenAI"]
    API -->|"Cấp quyền OA và gửi tin"| Zalo["Zalo Official Account"]
    QR["Đối tác VietQR"] -->|"Callback đã xác thực"| API
    Google["Google OAuth"] -->|"Callback đăng nhập"| API
```

Next.js chuyển tiếp đường dẫn API và callback về FastAPI. Backend kiểm tra quyền ở các tuyến được bảo vệ, xác thực dữ liệu, ghi các thay đổi nghiệp vụ và tính dự báo. SQLite lưu số dư, tồn kho và trạng thái. Các tích hợp bên ngoài tham gia theo cấu hình của từng môi trường. Xem [cấu hình chuyển tiếp](frontend/next.config.mjs), [điểm vào FastAPI](backend/app/main.py) và [mô-đun cơ sở dữ liệu](backend/app/database.py).

## Công nghệ sử dụng

| Lớp | Công nghệ trong cấu hình hiện hành | Vai trò |
| --- | --- | --- |
| Giao diện | Next.js 16.5, React 19, TypeScript, Tailwind CSS 4 | Trang ứng dụng, điều hướng và trạng thái thao tác. |
| Thành phần trực quan | Recharts, ZXing, Lucide React | Biểu đồ, quét mã và biểu tượng giao diện. |
| Máy chủ | Python, FastAPI, Pydantic, Uvicorn, HTTPX | Xử lý API, kiểm tra đầu vào, phục vụ HTTP và gọi dịch vụ ngoài. |
| Lưu trữ | SQLite | Sổ giao dịch, tồn kho, thông tin tài khoản và nhật ký. |
| Chứng từ | pypdf, pypdfium2, Pillow | Đọc lớp chữ PDF và chuẩn bị trang/ảnh cho trích xuất. |
| AI | Quy tắc cục bộ, Gemini hoặc OpenAI qua cấu hình | Trích lời hẹn và dự thảo dữ liệu chứng từ. |
| Kiểm thử | pytest, FastAPI TestClient, trình chạy test tích hợp của Node.js | Đối chiếu nghiệp vụ và kiểm thử hồi quy. |
| Triển khai | Docker, Docker Compose, Caddy trong cấu hình VPS | Tách frontend và backend, duy trì dữ liệu, thiết lập proxy HTTPS. |

Dockerfile dùng Node 25 và Python 3.12. Các phụ thuộc frontend được khóa trong [frontend/package-lock.json](frontend/package-lock.json). Thư viện backend nằm trong [requirements.txt](backend/requirements.txt), bộ kiểm thử có [tệp phụ thuộc riêng](backend/requirements-test.txt).

## Cấu trúc thư mục

```text
backend/
  app/
    routers/         API nghiệp vụ, AI, xác thực và tích hợp
    services/        Dự báo, xử lý dữ liệu, bảo mật và kết nối nhà cung cấp
  scripts/           Khởi tạo quản trị cấp hệ thống
frontend/
  src/app/           Các trang Next.js
  src/components/    Thành phần giao diện, tài khoản và quản trị
  src/lib/           Mã gọi API
  public/brand/      Nhận diện sản phẩm
docs/                Tài liệu thiết kế, triển khai và kết quả AI04
fixtures/            Tin nhắn giả lập, PDF mẫu và dữ liệu dự báo
scripts/             Điểm vào triển khai, script kiểm tra và đánh giá
deploy/              Cấu hình VPS, proxy và mẫu môi trường
tests/               Các bài kiểm thử backend
```

## Giao diện

| Đường dẫn | Người dùng và chức năng |
| --- | --- |
| `/` và `/dashboard` | Workspace vận hành, dự báo dòng tiền và theo dõi công nợ. |
| `/login`, `/register`, `/forgot-password` | Đăng nhập, đăng ký và khôi phục quyền truy cập. |
| `/profile` và `/security` | Hồ sơ, tài khoản ngân hàng, phiên đăng nhập và sự kiện bảo mật. |
| `/superadmin/login` và `/superadmin/dashboard` | Lối vào riêng và bảng điều khiển quản trị. |
| `/superadmin/organizations`, `/superadmin/payments`, `/superadmin/audit-logs` | Tổ chức, thanh toán và nhật ký quản trị. |

README dùng logo có trong mã nguồn. Bộ ảnh giao diện cần bổ sung gồm workspace, dự báo trễ hẹn, màn xử lý giao dịch lệch và trang quản trị. Khi chụp, dùng dữ liệu mẫu và kiểm tra ảnh không có tin nhắn, thông tin ngân hàng hoặc khóa thật.

## Cơ sở dữ liệu

| Nhóm | Một số bảng | Dữ liệu lưu |
| --- | --- | --- |
| Quỹ và công nợ | `accounts`, `bills`, `promises` | Số dư, hóa đơn và các đợt hẹn thanh toán. |
| Vận hành | `import_batches`, `orders`, `order_items`, `stock_movements`, `approved_inbound_docs` | Lô nhập, đơn và dòng hàng, biến động kho, chứng từ đã duyệt. |
| Thanh toán | `payment_requests`, `payment_events` | Mã tham chiếu, sự kiện và trạng thái đối soát. |
| Đăng nhập | `users`, `auth_providers`, `auth_sessions`, `security_events` | Định danh, phiên và hoạt động bảo mật. |
| Quản trị | `organizations`, `organization_members`, `admin_sessions`, `organization_subscriptions`, `audit_logs` | Thành viên, quyền vận hành, gói dịch vụ và nhật ký. |

Các bảng được khởi tạo trong [database.py](backend/app/database.py), [inventory.sql](backend/app/inventory.sql) và các [mô-đun xử lý](backend/app/services/). Chọn tệp riêng cho dữ liệu demo. Khởi tạo mẫu chỉ áp dụng với sổ mới. Sự hiện diện của bảng tổ chức là cơ sở triển khai, còn quyền truy cập từng đối tượng tài chính theo tổ chức cần kiểm chứng xuyên suốt.

## Tài liệu API

Sau khi chạy máy chủ, mở [Swagger UI](http://127.0.0.1:8000/docs) để xem kiểu dữ liệu, yêu cầu xác thực và kết quả trả về.

| Phương thức và đường dẫn | Mục đích |
| --- | --- |
| `GET /api/healthz` | Kiểm tra dịch vụ đang phản hồi. |
| `POST /api/orders/import/preview`, `POST /api/orders/import/commit` | Kiểm tra trước và xác nhận nhập đơn Excel. |
| `POST /api/inventory/fulfill`, `GET /api/invoices/{invoice_id}/pdf` | Chốt xuất kho và lấy hóa đơn mẫu. |
| `POST /api/inbound-docs/extract`, `POST /api/inbound-docs/approve` | Đọc chứng từ và duyệt khoản phải trả. |
| `POST /api/promises/sanitize`, `POST /api/promises/extract` | Xem trước nội dung đã che và trích lời hẹn. |
| `GET /api/cashflow`, `GET /api/forecast/inventory`, `POST /api/cashflow/scenarios` | Xem quỹ, tồn và mô phỏng trễ. |
| `GET /api/ledger/summary`, `GET /api/reports/operations.xlsx` | Xem số liệu sổ và tải báo cáo. |
| `POST /api/payment-requests`, `POST /api/vietqr/generate` | Tạo yêu cầu và dữ liệu QR. |
| `POST /api/token_generate`, `POST /bank/api/transaction-sync` | Cấp token cho đối tác và nhận giao dịch VietQR. |
| `GET /api/auth/me`, `GET /api/superadmin/dashboard` | Xem phiên đăng nhập và dữ liệu quản trị cho phiên được phép. |
| `GET /api/zalo/status`, `POST /api/zalo/webhook` | Xem trạng thái cấu hình và nhận sự kiện Zalo OA có chữ ký. |

## Cài đặt và chạy dự án

Cần Git, Node.js 25 với npm và Python 3.12. Dùng quyền truy cập repository do đội cấp. Cài gói Node từ thư mục frontend vì lockfile nằm ở đó. Chạy lệnh Python từ thư mục gốc.

```powershell
git clone https://github.com/cuonghk1108/HACKATHON-SUPERVIBECODE.git
cd HACKATHON-SUPERVIBECODE
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm --prefix frontend ci
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
if (!(Test-Path frontend/.env.local)) { Copy-Item frontend/.env.example frontend/.env.local }
```

Với macOS và Linux, dùng `python3 -m venv .venv` và chạy `./.venv/bin/python`. Chỉ sao chép tệp mẫu khi cấu hình đích chưa có.

**Backend demo.** Trong `backend/.env`, đặt `CASHFLOW_DB_PATH=backend/data/cashflow-demo.sqlite3`, `CASHFLOW_INIT=demo` và `AI02_MODE=local`. Khi chạy HTTP cục bộ, đặt `APP_ENV=development` và `COOKIE_SECURE=false`. Hai thao tác đặt lại sổ và QR giả lập cần `CASHFLOW_ENABLE_DEMO_MUTATIONS=true` trên ledger demo riêng. Giữ công tắc này tắt ở môi trường dùng chung.

**Frontend kết nối API.** Trong `frontend/.env.local`, đặt `NEXT_PUBLIC_USE_MOCKS=false`, `NEXT_PUBLIC_USE_AI02=true` và `BACKEND_INTERNAL_URL=http://127.0.0.1:8000`. Để `NEXT_PUBLIC_API_BASE=` trống nhằm dùng đường dẫn API cùng nguồn.

Chạy hai cửa sổ lệnh từ thư mục gốc:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

```powershell
npm --prefix frontend run dev
```

Mở [ứng dụng](http://localhost:3000), [dashboard](http://localhost:3000/dashboard) và [kiểm tra API](http://127.0.0.1:8000/api/healthz). SQLite tự tạo cấu trúc khi mở sổ mới. Luồng này dùng hai tiến trình và không cần tiến trình xử lý nền riêng.

Để build và chạy frontend từ manifest đã khóa, dùng `npm --prefix frontend run build` rồi `npm --prefix frontend run start`. Duy trì backend ở địa chỉ đã cấu hình cho proxy.

## Biến môi trường

Xem mẫu [backend](backend/.env.example), [frontend](frontend/.env.example) và [VPS](deploy/vps/env.example). Chỉ đưa tham số dành cho trình duyệt vào biến bắt đầu bằng `NEXT_PUBLIC_`. Khóa API, mật khẩu và token phải nằm ở backend hoặc kho bí mật của môi trường chạy.

| Biến | Dùng khi nào |
| --- | --- |
| `CASHFLOW_DB_PATH`, `CASHFLOW_INIT` | Chọn tệp sổ và cách khởi tạo `empty` hoặc `demo` khi tạo mới. |
| `APP_ENV`, `COOKIE_SECURE`, `APP_URL`, `FRONTEND_URL`, `BACKEND_URL`, `CORS_ORIGINS` | Địa chỉ ứng dụng, cookie và danh sách nguồn được phép. |
| `SESSION_SECRET`, `JWT_SECRET` | Khóa ký ở máy chủ. Dùng giá trị riêng cho môi trường chia sẻ. |
| `AI02_MODE`, `AI_PROVIDER`, `GEMINI_MODEL`, `GEMINI_API_KEY`, `OPENAI_MODEL`, `OPENAI_API_KEY` | Chọn cục bộ hoặc mô hình, cấu hình khóa cho nhà cung cấp được chọn. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Bật Google OAuth với đúng URL callback đã đăng ký. |
| `VIETQR_API_BASE`, `VIETQR_USERNAME`, `VIETQR_PASSWORD` | Cấu hình gọi VietQR từ máy chủ khi dùng đối tác. |
| `VIETQR_CALLBACK_USERNAME`, `VIETQR_CALLBACK_PASSWORD`, `VIETQR_CALLBACK_TOKEN_TTL`, `VIETQR_CALLBACK_SIGN_SECRET` | Thông tin cấp quyền và xác minh callback theo cấu hình đối tác. |
| `ZALO_APP_ID`, `ZALO_APP_SECRET`, `ZALO_OA_SECRET_KEY`, `ZALO_REDIRECT_URI`, `ZALO_OA_ACCESS_TOKEN`, `ZALO_OA_REFRESH_TOKEN` | Cấu hình App, OA, OAuth và xác minh sự kiện. |
| `SUPERADMIN_BOOTSTRAP_EMAIL`, `SUPERADMIN_BOOTSTRAP_PASSWORD`, `SUPERADMIN_BOOTSTRAP_NAME` | Khởi tạo quản trị qua môi trường riêng. |
| `CASHFLOW_ENABLE_DEMO_MUTATIONS` | Bật reset và QR mô phỏng trên sổ thử nghiệm cục bộ. |
| `NEXT_PUBLIC_USE_MOCKS`, `NEXT_PUBLIC_USE_AI02`, `NEXT_PUBLIC_API_BASE`, `BACKEND_INTERNAL_URL` | Chọn chế độ dữ liệu và đích chuyển tiếp API. |
| `NEXT_PUBLIC_AS_OF`, `NEXT_PUBLIC_SITE_URL` | Mốc thời gian demo và địa chỉ dùng trong thông tin trang. |

Khởi động lại backend sau khi đổi biến. Nếu đổi cấu hình public hoặc đích proxy của bản build, build lại frontend theo môi trường đích.

## Tích hợp VietQR và Zalo

### Đối soát VietQR

1. Tạo yêu cầu thanh toán gắn với khoản phải thu và lưu mã tham chiếu.
2. Sinh thông tin QR để bên trả dùng mã đúng. Khi tạo QR, quỹ chưa thay đổi.
3. Đối tác lấy token callback qua `POST /api/token_generate`, sau đó gửi sự kiện thanh toán vào `POST /bank/api/transaction-sync`.
4. Backend xác minh callback và kiểm tra mã giao dịch, mã tham chiếu, số tiền và trạng thái. Bản phát lại cùng giao dịch được nhận diện là trùng. Khoản lệch tiền chuyển sang chờ đối soát và giữ nguyên số dư.
5. Kiểm tra nhật ký và giao dịch đã khớp trước khi cập nhật thủ công. Xác minh webhook lặp, sai số tiền và yêu cầu đã đóng ở môi trường thử nghiệm.

| Môi trường | Cách dùng |
| --- | --- |
| Demo | Dữ liệu giả lập. Tuyến `POST /api/payments/webhook` cần bật riêng cho sổ local dùng thử. |
| Thử nghiệm tích hợp | Tài khoản test do đối tác cấp nếu có, callback HTTPS và sổ tách biệt. |
| Vận hành thật | Cần quyền đối tác, bảo vệ callback, biên bản thử lại và quy trình theo dõi giao dịch lệch. |

### Nhận tin từ Zalo Official Account

Liên kết ứng dụng Zalo với OA, đăng ký địa chỉ chuyển hướng OAuth chính xác và cấu hình webhook sự kiện khách gửi tin văn bản. Dùng `GET /api/zalo/status` để xem tình trạng cấu hình. Backend yêu cầu chữ ký hợp lệ trước khi xử lý. Kết nối OA thật cần quyền từ Zalo và kiểm thử trên endpoint đã cấu hình. Luồng dán tin văn bản ở workspace có thể trình diễn bằng dữ liệu giả lập.

## Bảo mật

- Mật khẩu dùng scrypt với muối riêng. Tuyến tài khoản có kiểm tra phiên, chống CSRF và giới hạn quyền cho các thao tác được bảo vệ.
- Super Admin có luồng phiên riêng và hỗ trợ TOTP. Cần kiểm thử việc cấp, thu hồi quyền và xem nhật ký trước khi đưa vào môi trường dùng chung.
- Pydantic kiểm tra kiểu dữ liệu đầu vào. Các truy vấn sổ quan trọng truyền tham số riêng.
- VietQR có kiểm tra giao dịch trùng và sai số tiền. Zalo kiểm tra chữ ký, App ID và giới hạn kích thước webhook.
- Chỉ chuyển tin hoặc tài liệu đến mô hình khi được phép. Xem văn bản đã che và kiểm tra chứng từ trước khi bật xử lý qua nhà cung cấp.
- Bật cookie bảo mật cho HTTPS, giới hạn CORS, bảo vệ khóa và giữ thao tác demo tắt ở hệ thống dùng chung.

Điều kiện còn cần nghiệm thu trước khi dùng dữ liệu tài chính thật gồm quyền truy cập từng đối tượng theo tổ chức, quyền gửi tin OA, khả năng chống phát lại callback, rà soát phụ thuộc, sao lưu và thử phục hồi. Kết quả bản thi dựa trên phạm vi thử nghiệm đã ghi nhận.

## Kiểm thử

Tạo cấu hình thử nghiệm tách biệt. Dùng AI cục bộ, dữ liệu giả lập và không nạp khóa nhà cung cấp thật vào lượt chạy test.

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python.exe -m pytest -q tests/test_ai01.py tests/test_preview_api.py
node --test frontend/src/mocks/db.test.ts
```

| Nhóm | Bài kiểm tra |
| --- | --- |
| Che thông tin và trích lời hẹn | [Tin mẫu](fixtures/messages_20.json), [kiểm thử xem trước](tests/test_preview_api.py) và [script đối chiếu lô](scripts/check_ai02.py). |
| Tồn, dự báo và sổ | [Kiểm thử dự báo](tests/test_forecast.py), [tích hợp AI03](tests/test_ai03_integration.py) và [kiểm thử sổ](tests/test_ledger_api.py). |
| Xác thực và quản trị | [Kiểm thử tài khoản](tests/test_enterprise_auth_security.py), [quản trị](tests/test_superadmin_control_center.py) và [hàng rào an toàn](tests/test_security_controls.py). |
| Callback | [VietQR](tests/test_vietqr_callback.py) và [Zalo](tests/test_zalo_openapi.py). |
| AI04 | [Báo cáo đã lưu](docs/ai_eval_report.md) và [chi tiết từng ca](docs/ai_eval_report.json). Script đánh giá hiện cần khôi phục giao diện `usage_log` trong cổng gọi AI để chạy lại trên bản mã này. |

Báo cáo AI04 ghi nhận **20/20 tin đúng số tiền**, **17/17 đợt đúng ngày cụ thể** và **7/7 đợt cần duyệt đúng trạng thái và ngày**. Trung bình **7,73 ms/tin** qua TestClient, chế độ local với 20 tin giả lập. Lượt chạy này chưa dùng để suy ra hiệu năng hoặc độ chính xác với dữ liệu thật.

## Triển khai

| Môi trường | Cấu hình |
| --- | --- |
| Máy phát triển | Chạy FastAPI và Next.js trong hai cửa sổ. Có thể dùng `docker compose up -d --build` với cấu hình SQLite local. |
| Thử nghiệm tích hợp | Dùng ổ dữ liệu riêng, quyền test và HTTPS. Kiểm tra quyền truy cập, callback và trạng thái giao dịch. |
| VPS | Dùng [compose.vps.yaml](compose.vps.yaml), [Caddyfile](deploy/vps/Caddyfile) và [mẫu môi trường](deploy/vps/env.example). Xác minh cổng, tên miền và dữ liệu trước khi phát hành. |

```bash
docker compose --env-file .env.vps -f compose.vps.yaml config --quiet
docker compose --env-file .env.vps -f compose.vps.yaml up -d --build
docker compose --env-file .env.vps -f compose.vps.yaml ps
docker compose --env-file .env.vps -f compose.vps.yaml logs --tail=100
```

Giữ ổ dữ liệu SQLite giữa các lần cập nhật. Tạo bản sao lưu nhất quán và thử mở lại trên môi trường tách biệt trước khi thay đổi schema. Theo dõi `/api/healthz`, trạng thái container và giao dịch chờ đối soát. [Hướng dẫn VPS cũ](docs/deployment/personal-vps.md) có ví dụ PostgreSQL. Khi có khác biệt, dùng Compose và mô-đun dữ liệu của bản mã đang chạy.

Các lệnh `npm run build` và `npm start` ở gốc dành cho môi trường quản lý ứng dụng Node.js, thông qua [script build](scripts/build-panel.mjs) và [điểm vào server](server.js). Cài gói theo lockfile frontend khi cần tái tạo đúng phiên bản.

## Đội ngũ phát triển

| Thành viên | Vai trò | Phụ trách chính |
| --- | --- | --- |
| **Võ Xuân Cường** | **Đội trưởng, AI, dự báo tài chính và định hướng UI/UX** | Điều phối và chốt hướng kỹ thuật, xây dựng AI và dự báo, thống nhất trải nghiệm giữa workspace và Super Admin, phối hợp tích hợp. |
| **Ngô Trần Bách** | Phát triển backend và tích hợp QR | Xây dựng API, xử lý nghiệp vụ máy chủ, dữ liệu và QR, phối hợp đối chiếu sổ và kiểm tra toàn vẹn. |
| **Lê Quốc Việt** | Phát triển frontend và tích hợp | Triển khai trang và thành phần giao diện, kết nối API, quản lý trạng thái, xử lý tương thích và lỗi liên thông. |
| **Chu Trọng Anh** | Nghiên cứu và đảm bảo chất lượng | Nghiên cứu yêu cầu, chuẩn bị dữ liệu mẫu, xây dựng và chạy kịch bản, ghi lỗi và xác minh lại. |
| **Ngô Thị Thu Phương** | Nội dung và trình diễn sản phẩm | Biên tập hồ sơ, hướng dẫn sử dụng, xây dựng kịch bản demo và đối chiếu thông tin trình bày với nhóm kỹ thuật. |

## Lộ trình

| Trạng thái | Hạng mục |
| --- | --- |
| Đã triển khai trong mã | Workspace đơn, kho và công nợ, AI cục bộ, dự báo, xuất báo cáo, giao diện quản trị và các tuyến VietQR/Zalo. |
| Cần kiểm chứng | Cài đặt sạch, kết nối đối tác, chạy lại AI04, cách ly tổ chức, phục hồi dữ liệu và trọn luồng demo trên cùng một commit. |
| Dự kiến | Thử với 3–5 cơ sở phù hợp, đo thời gian và lỗi trước/sau, thu thập phản hồi theo từng vai trò và chuẩn bị triển khai có kiểm soát. |

## Xử lý sự cố

| Triệu chứng | Cách kiểm tra |
| --- | --- |
| `npm ci` báo thiếu lockfile | Chạy `npm --prefix frontend ci`, lockfile được lưu ở frontend. |
| Trang vẫn hiện số liệu mẫu hoặc không gọi được API | Kiểm tra chế độ mock, đường dẫn chuyển tiếp, tình trạng backend và biến public. Với cookie đăng nhập, dùng nhất quán một địa chỉ frontend. |
| Sổ có dữ liệu ngoài dự kiến | Kiểm tra `CASHFLOW_DB_PATH` và tệp đang mở. `CASHFLOW_INIT` tác động khi tạo sổ mới. Dùng sổ riêng để chạy thử. |
| Google hoặc Zalo từ chối chuyển hướng | So sánh giao thức, tên miền, cổng và đường dẫn callback với giá trị đã đăng ký. |
| Tạo QR nhưng quỹ chưa đổi | Xem webhook đã xác thực chưa, tham chiếu và số tiền có khớp không. Kiểm tra hàng chờ đối soát trước khi xử lý lại. |
| AI hết thời gian hoặc yêu cầu kiểm tra tay | Kiểm tra chế độ và khóa tại backend. Dùng local với bộ tin mẫu khi cần trình diễn lặp lại. |
| Tài liệu cũ yêu cầu PostgreSQL | Đối chiếu module cơ sở dữ liệu và Compose hiện hành. Mặc định bản này dùng SQLite. |

## Đóng góp

1. Tạo nhánh cho một thay đổi cụ thể từ nhánh hiện hành của đội.
2. Mô tả hành vi mong đợi và cách kiểm tra khi có thay đổi nghiệp vụ hoặc sửa lỗi.
3. Chạy kiểm thử liên quan với dữ liệu giả lập. Ghi lệnh, kết quả và giới hạn vào yêu cầu gộp mã.
4. Nhờ thành viên phụ trách rà soát khi thay đổi quyền, dữ liệu hoặc đối soát. Giữ khóa, dữ liệu khách và bản sổ ngoài Git.

Sử dụng quyền repository do đội cấp. Trao đổi với đội trước khi tái sử dụng hoặc phân phối mã.

## Giấy phép

Dự án hiện chưa công bố giấy phép sử dụng mã nguồn.

## Liên hệ

Trao đổi qua kênh nội bộ của **Đội 6 Super Vibecode** hoặc liên hệ **Võ Xuân Cường**, đội trưởng, về kỹ thuật, tài liệu và trình diễn.
