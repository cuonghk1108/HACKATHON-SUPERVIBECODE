# CashFlow Guard AI — Enterprise Red & White Redesign, Google OAuth 2.0 & Security Delivery Report

## 1. Báo cáo Audit Ban đầu (Discovery & Gap Analysis)

### Công nghệ thực tế phát hiện từ mã nguồn (`CashFlowSync/`)
- **Frontend**: Next.js 16.5.0 (App Router, Turbopack), React 19.3.1, TypeScript 7.0.2, Tailwind CSS v4, `lucide-react`, `recharts` 3.11.3, `@zxing/browser`.
- **Backend**: FastAPI, Pydantic v2, Uvicorn, `httpx`, SQLite (`backend/app/database.py`), `pypdf`, `pypdfium2`, `Pillow`.
- **Nghiệp vụ hiện hữu đã bảo toàn 100%**: AI01 Che PII cục bộ, AI02 Trích xuất lời hẹn thanh toán, AI03 Dự báo dòng tiền 7 ngày + What-if + Cảnh báo kép Kho ↔ Tiền (ROP), Sổ công nợ Ledger (`bills`, `promises`, `accounts`), Nhập Excel chống trùng SHA-256, Xuất kho Barcode & Hóa đơn PDF, OCR Hóa đơn đầu vào, Đối soát QR chống trùng ×3, Xuất báo cáo `operations.xlsx`, Zalo OpenAPI v4 & OA v3.0.

### Các vấn đề nghiêm trọng trước khi nâng cấp
1. **Lệch nhận diện thương hiệu**: Toàn bộ ứng dụng sử dụng bảng màu Google Material 3 xanh dương (`#1A73E8`, `#174EA6`, `#E8F0FE`), favicon SVG xanh dương mặc định (`icon.svg`).
2. **Thiếu kiến trúc xác thực Enterprise**: Chỉ hỗ trợ Zalo OAuth, chưa có Email/Mật khẩu, chưa có trang Đăng ký (`/register`), chưa có Quên mật khẩu (`/forgot-password`), chưa có Google OAuth 2.0 thực tế.
3. **Lỗ hổng bảo mật phiên**: Lưu `cfg_zalo_session_token` trong `localStorage` và gặp lỗi Cross-Site Cookie giữa `http://localhost:3000` và `http://127.0.0.1:8000`.
4. **Thiếu quản trị tài khoản & bảo mật**: Không có Hồ sơ cá nhân (`/profile`), Trung tâm Bảo mật (`/security`), Liên kết/Hủy liên kết Google an toàn, Quản lý phiên thiết bị, Nhật ký bảo mật (Audit Log) và phân quyền RBAC tại Backend.
5. **Thiếu bố cục Dashboard thống nhất**: Chưa có Sidebar điều hướng thu gọn được, Breadcrumb, Trung tâm cảnh báo thực tế và Profile Dropdown chuẩn SaaS.

---

## 2. Nhận diện Thương hiệu Đỏ – Trắng & Logo Ứng dụng

- **Logo & Favicon từ ảnh người dùng tải lên**:
  - Logo ứng dụng: `frontend/public/brand/cashflow-guard-logo.png`, `frontend/public/brand/logo-192.png` (component chuẩn hóa `frontend/src/components/ui/BrandLogo.tsx`).
  - Logo tab trình duyệt (Favicon / App Icon): `frontend/src/app/favicon.ico`, `frontend/src/app/icon.png`, `frontend/src/app/apple-icon.png` (đã xóa `icon.svg` xanh dương cũ).
- **Hệ thống màu chính thức** (`frontend/src/app/globals.css`):
  - Primary Red: `#FFF5F5` (50) → `#D71920` (500) → `#BE151C` (600) → `#A90F16` (700) → `#650A0E` (900).
  - Neutral: `#FFFFFF`, `#FCFCFD`, `#F9FAFB`, `#F2F4F7`, `#EAECF0`, `#D0D5DD`, `#98A2B3`, `#667085`, `#475467`, `#344054`, `#1D2939`, `#101828`.
  - Semantic: Success `#16A34A`/`#F0FDF4`, Warning `#D97706`/`#FFFBEB`, Danger `#DC2626`/`#FEF2F2`, Info `#2563EB`/`#EFF6FF`.
- **Typography**: `Be Vietnam Pro` (`vietnamese` subset) đồng nhất toàn hệ thống, kết hợp `.tabular-nums` cho toàn bộ số tiền VND và chỉ số thống kê.
- **Component Library chuẩn hóa** (`frontend/src/components/ui/`): `BrandLogo`, `Button`, `GoogleButton`, `Input`, `PasswordInput`, `SearchInput`, `Badge`, `Alert`, `EmptyState`, `Modal`, `ToastProvider`, và `AppShell`.

---

## 3. Kiến trúc Bảo mật, Google OAuth 2.0 & Database Migration

### Safe Additive SQLite Migration (`backend/app/services/auth_store.py`)
Không sửa đổi hay xóa dữ liệu bất kỳ bảng nghiệp vụ hiện hữu nào (`accounts`, `bills`, `promises`, `products`, `stock_movements`, `sales_history`, `purchase_history`, `zalo_users`, v.v.). Bổ sung an toàn các bảng chuẩn Enterprise:
- `users`: `id`, `email (UNIQUE)`, `email_verified`, `password_hash (scrypt)`, `full_name`, `avatar_url`, `role CHECK IN ('user','accountant','admin','super_admin')`, `status CHECK IN ('active','pending_approval','locked','disabled')`, timestamps.
- `auth_providers`: `UNIQUE(provider, provider_user_id)`, `UNIQUE(user_id, provider)`, khóa ngoại `ON DELETE CASCADE`.
- `auth_sessions`: lưu `token_sha256` (không lưu token thuần), `csrf_token`, `device_label`, `ip_address`, `auth_method`, `remember_me`, `expires_at`, `revoked_at`.
- `oauth_states`: lưu PKCE `code_verifier`, OIDC `nonce`, `state`, `purpose ('login'|'register'|'link')`, `expires_at`.
- `password_reset_tokens`: token băm SHA-256, thời hạn 30 phút, dùng một lần (`used_at`).
- `security_events`: nhật ký kiểm toán bảo mật (không bao giờ lưu mật khẩu, secret hay token).

### Google OAuth 2.0 Production (`backend/app/services/google_oauth.py`)
- Luồng **Authorization Code + PKCE (S256) + State + OIDC Nonce** và **Google Identity Services (GIS) ID Token**.
- Phạm vi tối thiểu: chỉ yêu cầu `openid email profile`.
- Xác minh mật mã **RS256 (RFC 8017 RSASSA-PKCS1-v1_5 + SHA-256 DigestInfo)** đối chiếu trực tiếp với Google JWKS (`https://www.googleapis.com/oauth2/v3/certs`, có cache theo `Cache-Control` và tự làm mới khi xoay vòng `kid`).
- Kiểm tra nghiêm ngặt: `alg == RS256`, chữ ký RSA, `iss`, `aud`, `exp`, `iat`, `nonce`, `sub`, `email`, và `email_verified === true`.
- Tra cứu bằng `google sub` trước, **tuyệt đối không tự động merge tài khoản trùng email** (trả `409 Conflict` hướng dẫn xác minh & liên kết thủ công).
- Chặn hủy liên kết phương thức đăng nhập cuối cùng (`HTTP 400`).

### Same-Origin Cookie Proxy & Chống CSRF
- `frontend/next.config.mjs` cấu hình proxy `/api/:path*` → `http://127.0.0.1:8000/api/:path*`.
- Cookie `cfg_session` thiết lập `HttpOnly`, `SameSite=Lax`, `Secure` khi `APP_ENV=production` hoặc `COOKIE_SECURE=true`.
- Không lưu session token trong `localStorage` (tự động dọn khóa `cfg_zalo_session_token` cũ).
- Mọi thao tác ghi sử dụng cookie phiên đều yêu cầu header `X-CSRF-Token`.

---

## 4. Tài liệu API Xác thực & Bảo mật (`backend/app/routers/auth_enterprise.py`)

| Method | Endpoint | Mô tả & Bảo mật |
|---|---|---|
| `POST` | `/api/auth/register` | Đăng ký Email/Mật khẩu (`role='user'`, chặn chèn `role`, rate limit) |
| `POST` | `/api/auth/login` | Đăng nhập Email/Mật khẩu, chống session fixation, rate limit |
| `POST` | `/api/auth/forgot-password` | Tạo token đặt lại 30 phút dùng 1 lần, không lộ email tồn tại hay không |
| `POST` | `/api/auth/reset-password` | Đổi mật khẩu bằng token 1 lần & thu hồi toàn bộ phiên cũ |
| `GET` | `/api/auth/google/status` | Trạng thái cấu hình Google OAuth công khai (không lộ secret) |
| `GET` | `/api/auth/google/start` | Khởi tạo Google OAuth 2.0 + PKCE + State + Nonce |
| `GET` | `/api/auth/google/callback` | Đổi code tại backend, xác minh RS256 ID Token, xử lý login/register/link |
| `POST` | `/api/auth/google/id-token` | Xác minh trực tiếp Google GIS ID Token tại backend |
| `POST` | `/api/auth/google/link/start` | Khởi tạo liên kết Google cho phiên đã xác thực (CSRF + Auth) |
| `POST` | `/api/auth/google/link/id-token` | Liên kết Google qua ID Token đã xác minh (chặn chiếm `sub` người khác) |
| `DELETE` | `/api/auth/connections/google` | Hủy liên kết Google (chặn nếu là phương thức cuối cùng) |
| `GET` | `/api/auth/me` | Trả thông tin phiên hiện tại, CSRF token, user, trạng thái Google & Zalo |
| `POST` | `/api/auth/logout` | Thu hồi phiên hiện tại và xóa cookie HttpOnly |
| `POST` | `/api/auth/logout-all` | Đăng xuất thiết bị khác hoặc toàn bộ thiết bị |
| `PATCH` | `/api/account/profile` | Cập nhật họ tên/avatar (chặn sửa `role`/`status`) |
| `POST` | `/api/account/password` | Đổi mật khẩu hoặc thiết lập mật khẩu dự phòng, thu hồi phiên khác |
| `GET` | `/api/account/sessions` | Danh sách phiên thiết bị thực tế |
| `DELETE` | `/api/account/sessions/{id}` | Thu hồi một phiên thiết bị cụ thể |
| `GET` | `/api/account/security-events` | Nhật ký hoạt động bảo mật của tài khoản |
| `GET` | `/api/accountant/audit-summary` | RBAC: chỉ `accountant`, `admin`, `super_admin` |
| `GET` | `/api/admin/users` | RBAC: chỉ `admin`, `super_admin` |
| `PATCH` | `/api/admin/users/{id}/role` | RBAC: nâng quyền Admin/Super Admin chỉ dành cho `super_admin` |
| `PATCH` | `/api/admin/users/{id}/status` | RBAC: khóa/mở tài khoản & thu hồi toàn bộ phiên ngay lập tức |
| `GET` | `/api/admin/security-events` | RBAC: nhật ký bảo mật hệ thống cho quản trị viên |

---

## 5. Kết quả Kiểm thử Thực tế (QA Reports)

### A. Kiểm thử Bảo mật & Hồi quy Backend (`pytest`)
- `tests/test_enterprise_auth_security.py`: **5/5 suite PASS (100%)** bao phủ đầy đủ `AUTH001–AUTH010`, `ACC001–ACC007`, T3 Sessions/CSRF/Password Reset/Audit Log, và T4 RBAC.
- Toàn bộ hồi quy nghiệp vụ (`test_ai01`, `test_ai02`, `test_ai03_integration`, `test_forecast`, `test_ledger_api`, `test_preview_api`, `test_zalo_openapi`): **43/43 tests + 1.586 subtests PASS** (khi chạy offline với `AI02_MODE=local`, `AI_PROVIDER=openai`).

### B. Kiểm thử Build & Giao diện Trình duyệt Thực tế (`http://localhost:3000`)
- `npm run build` (Next.js 16.5.0 Turbopack + TypeScript): **PASS (0 lỗi, 16 routes prerendered)**.
- Kiểm thử trình duyệt trực tiếp (Desktop `1440×900` & Mobile `390×844`):
  - **Homepage (`/`)**: PASS — logo tải thành công, favicon đầy đủ, 0 lỗi console/HTTP, 0 tràn ngang (`1433.6px <= 1440px`).
  - **Login (`/login`) & Register (`/register`)**: PASS — bố cục split-screen đỏ trắng, ẩn/hiện mật khẩu, nút Google chuẩn thương hiệu, mobile responsive (`384px <= 390px`).
  - **Same-origin Registration → Dashboard (`/dashboard`)**: PASS — đăng ký thành công (`201 Created` qua `/api/auth/register`), tự động chuyển vào `/dashboard`, cookie HttpOnly duy trì phiên ổn định trên `http://localhost:3000`, 4 KPI sống + Stepper 5 bước + Cảnh báo kép + Biểu đồ Recharts hiển thị đầy đủ, 0 lỗi console/network.
  - **Profile (`/profile`) & Security Center (`/security`)**: PASS — hiển thị hồ sơ, liên kết tài khoản, bảng phiên thiết bị (`Phiên hiện tại`, `Đang hoạt động`, `Thu hồi` hiển thị gọn 1 dòng không vỡ chữ) và nhật ký hoạt động bảo mật thực tế.

---

## 6. Cấu hình Google Cloud Console & Triển khai Production

### Bước cấu hình Google OAuth 2.0 (còn thiếu credentials môi trường)
Hiện tại `backend/.env` chưa có `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET` thật nên nút **"Tiếp tục với Google"** tự động ở trạng thái chờ cấu hình an toàn. Để kích hoạt thực tế:
1. Mở [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → OAuth consent screen** (chọn External/Internal, thêm scopes `openid`, `email`, `profile`).
2. Vào **Credentials → Create Credentials → OAuth client ID → Web application**.
3. Khai báo **Authorized JavaScript origins**:
   - Development: `http://localhost:3000`
   - Production: `https://app.yourdomain.com`
4. Khai báo **Authorized redirect URIs**:
   - Development (qua Next.js proxy same-origin — khuyến nghị): `http://localhost:3000/api/auth/google/callback`
   - Production: `https://app.yourdomain.com/api/auth/google/callback`
5. Điền vào `CashFlowSync/backend/.env` (tuyệt đối không commit file `.env`):
   ```env
   APP_ENV=production
   COOKIE_SECURE=true
   APP_URL=https://app.yourdomain.com
   FRONTEND_URL=https://app.yourdomain.com
   BACKEND_URL=https://api.yourdomain.com
   GOOGLE_CLIENT_ID=<your-web-client-id>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<your-client-secret>
   GOOGLE_REDIRECT_URI=https://app.yourdomain.com/api/auth/google/callback
   SESSION_SECRET=<random-64-hex>
   JWT_SECRET=<random-64-hex>
   ```
6. Khởi động lại FastAPI Backend để kích hoạt ngay nút Google Login / Register / Account Linking.

### Hạng mục chưa bật sẵn trên môi trường local (Minh bạch nghiệm thu)
1. **Google OAuth Credentials thật**: Cần người vận hành điền `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` vào `backend/.env` theo hướng dẫn trên (toàn bộ mã nguồn OAuth 2.0 + xác minh RS256 JWKS đã hoàn thiện và kiểm thử tự động 100%).
2. **Dịch vụ gửi Email SMTP (Quên mật khẩu)**: Endpoint `/api/auth/forgot-password` đã tạo token dùng 1 lần có hạn 30 phút và ghi audit log trong SQLite; cần tích hợp nhà cung cấp SMTP/Transactional Email (Resend, SES, SendGrid) khi lên Production để gửi liên kết đặt lại tới hộp thư người dùng.
3. **Đo Core Web Vitals thực tế (LCP/INP/CLS)**: Cần đo bằng Lighthouse / Chrome User Experience Report trên domain HTTPS Production sau khi triển khai.

### Phương án Rollback
- Vì mọi thay đổi Database đều theo hướng **Additive Migration** (không sửa/xóa bảng ledger/inventory cũ), có thể rollback hoàn toàn bằng `git checkout` phiên bản ứng dụng trước mà không làm mất dữ liệu tài chính SQLite.
- Trước khi triển khai Production, luôn sao lưu tệp SQLite (`backend/data/ai03-demo.sqlite3` hoặc `CASHFLOW_DB_PATH`).
