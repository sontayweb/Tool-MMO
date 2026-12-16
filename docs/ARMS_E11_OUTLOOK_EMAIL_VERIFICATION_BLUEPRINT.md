# Tài Liệu Thiết Kế & Triển Khai Chuẩn: Tích Hợp Xác Minh Email Outlook Cho ARMS (`ARMS-E11` & `ARMS-E12`)

> **Phiên bản:** 1.0 (ARMS Enterprise v2.5)
> **Phạm vi:** Tích hợp luồng xác minh Email Outlook (OAuth2 GraphAPI / IMAP XOAUTH2 + Playwright Fallback) vào monorepo `arms-platform` để xử lý tự động các tài khoản có trạng thái `IVS_PENDING` (`IVS_EMAIL_OTP`), bảo toàn dữ liệu theo chuẩn Zero-Trust (`AES-256-GCM`) và khóa chống ghi đè `SOLD / USED`.
> **Liên kết lộ trình:** [ARMS_LONG_TERM_ROADMAP_BACKLOG.csv](./ARMS_LONG_TERM_ROADMAP_BACKLOG.csv) (`ARMS-E11`, `ARMS-E12`, `ARMS-E14`) & [ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md](./ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md).

---

## 1. Bối Cảnh & Dữ Liệu Thực Tế Từ Kho `arms`

Sau đợt kiểm tra toàn bộ kho tài khoản Shopee (`CHK-977048` & `CHK-619313`), dữ liệu thực tế cho thấy:
- Có **`5.303` tài khoản** ở trạng thái `IVS_PENDING` (`IVS_EMAIL_OTP` — đúng mật khẩu, nhưng cần xác minh qua email gốc khi đăng nhập từ thiết bị mới).
- Phân bố thông tin đính kèm của nhóm `5.303` tài khoản này:
  - **`4.782` tài khoản** đã có sẵn Cookie phiên cũ (`cookie_enc`).
  - **`5.292` tài khoản** có địa chỉ email gốc (`@hotmail.com` / `@outlook.com`).
  - **`5.223` tài khoản** có sẵn mật khẩu email (`email_password_enc`).
  - **`206` tài khoản** đã có sẵn Microsoft OAuth2 `refresh_token` (`token_enc` dạng `M.C5...`).

---

## 2. Kiến Trúc Tổng Thể: 3-Tier Waterfall Verification Engine

Để tối ưu hiệu năng, tiết kiệm RAM và tuân thủ chính sách Modern Authentication của Microsoft (đã ngưng Basic Auth IMAP/POP3 từ 16/09/2024 và không hỗ trợ OAuth2 ROPC cho tài khoản cá nhân `/consumers`), hệ thống áp dụng mô hình **Phễu 3 Tầng (3-Tier Waterfall)** dùng chung 1 cơ sở dữ liệu duy nhất `arms`:

```mermaid
flowchart TD
    A["Kho tài khoản IVS_PENDING (5.303 nick)"] --> B{"Tầng 0: Có cookie_enc?"}
    B -- "Có (4.782 nick)" --> C["Cookie Ping API (ARMS-E12)\nGET /api/v4/coin/get_user_coins_summary"]
    C -- "HTTP 200 & Hợp lệ" --> LIVE["Chốt LIVE (CORE)\nCập nhật Xu & giữ Cookie sống"]
    C -- "Cookie hết hạn" --> D{"Tầng 1: Có OAuth2 refresh_token?"}
    B -- "Không" --> D
    D -- "Có (token_enc M.C5...)" --> E["OAuth2 Mail Reader (API thuần)\nPOST /consumers/oauth2/v2.0/token\n-> GraphAPI / IMAP XOAUTH2 (~300ms)"]
    D -- "Chưa có token" --> F["Tầng 2: Outlook OAuth2 Token Harvester\nPlaywright Stealth (ẩn HeadlessChrome)\n-> Thu refresh_token vĩnh viễn vào token_enc"]
    F -- "Thu được refresh_token" --> E
    F -- "Chỉ lấy được Web Session" --> G["Playwright Inbox Fallback\nQuét Tab Other -> Focused"]
    E --> H["Bóc OTP 6 số hoặc Link xác minh\n(shp.ee/dlink / verify)"]
    G --> H
    H --> I["Kích hoạt xác minh & Thu fresh_cookies\n(SPC_EC / SPC_ST)"]
    I -- "Thành công" --> LIVE
    I -- "Chưa nhận được mail / Timeout" --> RETRY["Giữ nguyên IVS_PENDING\nTăng ivs_retry_count (Không đánh DEAD oan)"]
```

---

## 3. Thiết Kế Chi Tiết Từng Tầng & Hợp Đồng Dữ Liệu

### 3.1. Tầng 0 — Cookie Ping (`ARMS-E12`)
- **Mục tiêu:** Kiểm tra nhanh toàn bộ `4.782` tài khoản `IVS_PENDING` có sẵn `cookie_enc` xem phiên cũ còn hoạt động hay không trước khi cần đụng đến hộp thư Outlook.
- **Cơ chế:**
  - Backend bổ sung mode `'COOKIE_PING'` vào `POST /api/accounts/checker/start` (lọc `platform: 'SHOPEE'`, `health_status: { $in: ['IVS_PENDING', 'LIVE'] }`, `cookie_enc: { $nin: [null, ''] }`, `status: { $nin: ['SOLD', 'USED', 'BLACKLISTED', 'TRASH'] }`).
  - Worker gọi `get_user_coins_summary_sync()` bằng `cookie_enc` đã giải mã trong RAM.
  - Nếu phản hồi hợp lệ (`error == 0`), gọi `reportSingleResult({ status: 'LIVE', coins, fresh_cookies })` để thăng hạng thẳng lên `data_layer: 'CORE'`, `status: 'AVAILABLE'`, `health_status: 'LIVE'`.

### 3.2. Tầng 1 — OAuth2 API Mail Reader (`ARMS-E11` Core & `ARMS-E14`)
- **Mục tiêu:** Đọc thư xác minh hoàn toàn qua HTTP/IMAP chuẩn mà **không cần mở trình duyệt**.
- **Luồng kỹ thuật:**
  1. **Đổi `refresh_token` sang `access_token`:**
     - Endpoint: `POST https://login.microsoftonline.com/consumers/oauth2/v2.0/token`
     - Form body: `client_id`, `grant_type=refresh_token`, `refresh_token`, `scope=offline_access https://graph.microsoft.com/Mail.Read` (hoặc `https://outlook.office.com/IMAP.AccessAsUser.All`).
     - Nếu Microsoft trả về `refresh_token` mới (token rotation), cập nhật lại ngay vào `token_enc` (mã hóa AES-256-GCM) trong `arms.accounts`.
  2. **Đọc hộp thư (Ưu tiên GraphAPI, dự phòng IMAP XOAUTH2):**
     - **GraphAPI:** `GET https://graph.microsoft.com/v1.0/me/messages?$top=10&$orderby=receivedDateTime desc&$select=subject,from,receivedDateTime,bodyPreview,body` với header `Authorization: Bearer <access_token>`.
     - **IMAP XOAUTH2:** Kết nối TLS tới `outlook.office365.com:993`, xác thực bằng chuỗi chuẩn `user=<email>\x01auth=Bearer <access_token>\x01\x01` (Base64) qua lệnh `AUTHENTICATE XOAUTH2`, quét thư mục `INBOX` và `Junk`.
  3. **Bóc tách mã OTP / Link xác minh (Kế thừa tinh hoa từ `mail_reader.py`):**
     - Lọc thư theo người gửi/tiêu đề chứa `shopee`, `security.shopee.vn`, `xác minh`, `verify`, `cảnh báo bảo mật` trong khung thời gian mới nhất (≤ 10 phút).
     - Ưu tiên bắt link `shp.ee/dlink`, `shopee.vn/dlink`, `shopee.vn/verify`, thẻ `<a href="...">` có nhãn *"TẠI ĐÂY"* / *"here"*, hoặc mã OTP 6 chữ số đi kèm ngữ cảnh (`mã:`, `code:`, `OTP:`).

### 3.3. Tầng 2 — Outlook OAuth2 Token Harvester (Nâng cấp từ `outlook-tool`)
- **Mục tiêu:** Chỉ chạy cho các tài khoản Hotmail/Outlook chưa có `refresh_token` (chỉ có `email` + `email_password_enc`). Chạy **1 lần duy nhất** để thu `refresh_token` lưu vào `token_enc`, từ đó về sau tài khoản vĩnh viễn chạy ở Tầng 1.
- **Chuẩn bị hạ tầng OAuth2 (1 lần duy nhất):**
  - Đăng ký 1 Public Client App miễn phí trên **Microsoft Entra ID (Azure Portal)** → chọn *Accounts in any organizational directory and personal Microsoft accounts* → bật *Allow public client flows* → thêm Redirect URI `http://localhost` (hoặc `https://login.microsoftonline.com/common/oauth2/nativeclient`) → lưu `OUTLOOK_OAUTH_CLIENT_ID` vào `.env`.
- **3 bản vá bắt buộc khi di cư code từ `outlook-tool` sang `arms-platform`:**
  1. **Triệt tiêu False Positive khi đăng nhập:** Bắt buộc kiểm tra `page.url` sau khi tải Inbox (phải nằm trên `outlook.live.com/mail` và thấy danh sách thư; nếu bị redirect về `login.live.com` hoặc timeout thì trả `False`, tuyệt đối không lưu session lỗi).
  2. **Đồng bộ quét Tab `Other` ➔ `Focused` & Regex `shp.ee/dlink`:** Áp dụng thống nhất cho mọi hàm đọc thư fallback (mail Shopee thường rơi vào tab `Other`).
  3. **Bật Stealth Anti-Headless:** Gắn `extra_http_headers` (`sec-ch-ua` chuẩn Chrome, không chứa `HeadlessChrome`) và `add_init_script` ẩn `navigator.webdriver` + chuẩn hóa `navigator.userAgentData`.

---

## 4. Thiết Kế Schema, API & Cấu Trúc Thư Mục Trong `arms-platform`

### 4.1. Mở rộng Schema MongoDB (`packages/shared/src/schemas.ts`)
Không tạo database rời (`outlook_db` / `ShopeeTool`). Lưu trực tiếp trên collection `accounts` của `arms` (đảm bảo Zero-Trust & khóa `SOLD / USED`):
- `oauth_client_id?: string` — lưu `client_id` gắn với `token_enc` (để hỗ trợ nhiều nguồn Hotmail khác `client_id`).
- `mail_health_status?: 'UNKNOWN' | 'ALIVE' | 'LOCKED' | 'WRONG_PASS' | 'NEEDS_RECOVERY'` — trạng thái riêng của hòm mail đính kèm.
- `ivs_meta?: { retry_count: number; last_attempt_at?: Date; last_error?: string; verified_via?: 'COOKIE_PING' | 'OAUTH2_GRAPH' | 'OAUTH2_IMAP' | 'PLAYWRIGHT_WEB' }`.

### 4.2. Cấu trúc Module trong Monorepo
```text
D:\sontayweb\arms-platform\
├── apps/api/src/modules/accounts/
│   ├── accounts-checker.service.ts       # Thêm mode COOKIE_PING & IVS_UNLOCK; cấp lease kèm email_password & token_enc giải mã trong RAM
│   └── accounts.controller.ts            # POST /api/accounts/checker/report-ivs-result
├── apps/shopee-checker/checker_engine/
│   ├── oauth2_mail_client.py             # [MỚI] Tầng 1: Đổi refresh_token -> GraphAPI / IMAP XOAUTH2 + bóc OTP/Link
│   ├── outlook_token_harvester.py        # [MỚI] Tầng 2: Playwright Stealth OAuth2 PKCE thu refresh_token (kế thừa & vá 3 lỗi từ outlook-tool)
│   ├── ivs_unlocker.py                   # [MỚI] Điều phối luồng gửi yêu cầu xác minh email Shopee -> đọc mail -> kích hoạt link/OTP -> thu fresh_cookies
│   └── proxy_pool.py                     # [ARMS-E10] Xoay proxy HTTP/SOCKS5 cho cả Shopee & Outlook
└── apps/web/src/components/accounts/
    └── LiveCheckerModal.tsx              # Thêm 2 nút chế độ: "Ping Cookie Cũ" & "Giải Khóa IVS (Mail)" + thanh tốc độ SAFE/BALANCED/TURBO
```

### 4.3. Hợp Đồng API Mới (Backend ↔ Worker)
1. **`POST /api/accounts/checker/start`**:
   - Bổ sung `mode`: `'COOKIE_PING' | 'IVS_UNLOCK'`.
   - Khi `mode === 'IVS_UNLOCK'`, điều kiện lọc: `{ platform: 'SHOPEE', health_status: 'IVS_PENDING', status: { $nin: ['SOLD', 'USED', 'BLACKLISTED', 'TRASH'] } }`.
2. **`POST /api/accounts/checker/lease`**:
   - Trong phiên `IVS_UNLOCK`, giải mã trong RAM và cấp thêm `email_password`, `oauth_refresh_token`, `oauth_client_id`, `cookie` (chỉ truyền qua kết nối nội bộ có `x-arms-api-key`, tuyệt đối không log ra console/file).
3. **`POST /api/accounts/checker/report-single`**:
   - Nếu giải IVS thành công (`status: 'LIVE'` kèm `fresh_cookies`, `coins`): thăng hạng `data_layer = 'CORE'`, `status = 'AVAILABLE'`, `health_status = 'LIVE'`, gắn tag `shopee_ivs_unlocked`, lưu `fresh_cookies` mã hóa vào `cookie_enc` & `shopee_cookies_enc`, đồng thời lưu `new_refresh_token` vào `token_enc` nếu có.
   - Nếu mail bị khóa (`MAIL_LOCKED`) hoặc sai mật khẩu mail (`MAIL_WRONG_PASS`): cập nhật `mail_health_status`, giữ nguyên `health_status = 'IVS_PENDING'` để không làm mất tài khoản Shopee gốc.

---

## 5. Kế Hoạch Triển Khai 4 Giai Đoạn & Tiêu Chí Nghiệm Thu (DoD)

| Giai đoạn | Hạng mục triển khai | Thời lượng dự kiến | Tiêu chí nghiệm thu (DoD) |
| :--- | :--- | :---: | :--- |
| **Phase 1 (`ARMS-E12`)** | Thêm mode `COOKIE_PING` ở Backend, Worker & UI; chạy quét `4.782` nick có Cookie cũ | 0.5 ngày | Quét xong `4.782` nick trong < 5 phút, tự động chốt `LIVE` + cập nhật Xu cho toàn bộ nick còn phiên. |
| **Phase 2 (`ARMS-E11` Tier 1)** | Viết `oauth2_mail_client.py` (GraphAPI + IMAP XOAUTH2 + parser OTP/Link) & `ivs_unlocker.py`; chạy thử trên `206` nick có sẵn `M.C5...` | 1 ngày | Unit test PASS 100%; đọc được mail OTP/link Shopee qua API thuần < 1 giây/nick; chuyển hóa thành công nick `IVS_PENDING` sang `LIVE` có `SPC_EC`. |
| **Phase 3 (`ARMS-E11` Tier 2)** | Viết `outlook_token_harvester.py` (di cư từ `outlook-tool` + vá 3 lỗi + OAuth2 PKCE) + ghép `proxy_pool.py` (`ARMS-E10`) | 1.5 ngày | Thu được `refresh_token` (`M.C5...`) lưu mã hóa vào `arms.accounts` không bị False Positive; tự động chuyển về Tầng 1 ở các lần đọc sau. |
| **Phase 4 (UI & Audit)** | Bổ sung tab/nút `Ping Cookie` & `Giải Khóa IVS` trên `LiveCheckerModal.tsx`, thống kê tỷ lệ chuyển đổi trên Dashboard | 0.5 ngày | Build `@arms/api` và `@arms/web` 0 lỗi; AuditLog che toàn bộ mật khẩu/token `[REDACTED]`; khóa tuyệt đối `SOLD / USED`. |

---

## 6. Nguyên Tắc Bảo Mật & Vận Hành Bắt Buộc
1. **Zero Secret Leak:** Không bao giờ ghi `password`, `email_password`, `refresh_token`, `access_token`, hoặc `fresh_cookies` ra `logs/checker.log`, `logs/api.log`, hay `audit_logs`.
2. **Anti-Double-Spend:** Mọi lệnh `updateOne` khi giải IVS bắt buộc có điều kiện `{ status: { $nin: ['SOLD', 'USED'] } }`.
3. **Rate-Limit & Circuit Breaker:** Tách riêng bộ đếm Circuit Breaker cho **Shopee API** và **Microsoft OAuth2/Outlook** để lỗi giới hạn của bên này không làm nghẽn bên kia; giữ mặc định tốc độ **`SAFE`** và cho phép bật/tắt nóng trên Dashboard.
