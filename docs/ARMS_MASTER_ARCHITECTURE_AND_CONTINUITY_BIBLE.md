# CẨM NANG KIẾN TRÚC TỔNG THỂ, BÀN GIAO NGỮ CẢNH & LỘ TRÌNH DÀI HẠN ARMS ENTERPRISE
*(Thiết kế theo tiêu chuẩn Sở Giao Dịch Hàng Hóa — Commodity Exchange & Enterprise Data Warehouse)*

> **Mục đích tài liệu**: Tài liệu này đóng vai trò là **"Single Source of Truth" ( Sổ Cái Kiến Trúc & Cẩm Nang Kế Thừa)**. Dù bạn hay bất kỳ kỹ sư / AI Agent nào tạm ngưng dự án 1 tháng, 6 tháng hay 1 năm rồi quay lại, chỉ cần đọc tài liệu này kèm file lộ trình CSV [`docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv`](./ARMS_LONG_TERM_ROADMAP_BACKLOG.csv) là nắm bắt lại **100% mạch kiến trúc, trạng thái dữ liệu và bước phát triển tiếp theo trong vòng 5 phút** mà không bị đứt gãy hay làm lại từ đầu.

---

## PHẦN 1 — TRIẾT LÝ KIẾN TRÚC: ÁP DỤNG TƯ DUY "SỞ GIAO DỊCH HÀNG HÓA (MXV)" VÀO NGÁCH TÀI NGUYÊN SỐ MMO

Trong thị trường MMO truyền thống, hầu hết các đội nhóm vận hành theo kiểu "tạm bợ": gom file `.txt` / Excel rời rạc, copy-paste qua Zalo/Telegram, dẫn đến **5 tử huyệt kinh điển**:
1. **Bán trùng / Xài trùng (Double-Spending)**: Nick đã bán cho khách A lại bị nhân viên B lấy nuôi hoặc bán tiếp cho khách C.
2. **Chết oan hàng loạt (Mass False-Death)**: Tool check dùng 1 IP hoặc 1 bộ Header hết hạn (`x-sap-sec`), dính Captcha Shopee mã `89` hoặc chặn IP mã `1` nhưng lại đánh dấu cả lô 10.000 nick là `DEAD`.
3. **Mất khả năng đối soát Nhà cung cấp (Vendor Settlement Loss)**: Mua 5.000 nick từ nguồn, chết 800 nick nhưng không xuất được bằng chứng JSON phản hồi gốc từ Shopee để bắt đền (Claim) trong thời hạn bảo hành.
4. **Rò rỉ kho hàng nội bộ (Insider Leakage)**: Nhân viên hoặc tool phụ đọc được cột `raw` chứa nguyên mật khẩu/cookie bản rõ.
5. **Đứt mạch phát triển (Context Loss)**: Khi nghỉ một thời gian quay lại, hàng chục script sửa DB nằm ngổn ngang, không biết bản ghi nào đã qua kiểm định, bản ghi nào là hàng thô.

Để giải quyết tận gốc, **ARMS Enterprise** được thiết kế như một **Sở Giao Dịch & Trung Tâm Lưu Ký Tài Nguyên Số (Digital Account Exchange & Depository)**:

| Khái niệm tại Sở Giao Dịch Hàng Hóa (MXV) | Ánh xạ vào Kiến trúc ARMS Enterprise | Cơ chế Kỹ thuật Bảo chứng trong Code |
| :--- | :--- | :--- |
| **1. Tiêu chuẩn hóa Hợp đồng & Phẩm cấp Hàng hóa** *(Commodity Grading & Lot Standardization)* | Phân tầng dữ liệu **Medallion 3 Cấp**:<br>• **Bronze (`RAW`)**: Hàng thô mới nạp chưa kiểm định.<br>• **Silver (`CORE`)**: Hàng đã chuẩn hóa, có Pass/Cookie/Token hợp lệ.<br>• **Gold (`LIVE_VERIFIED`)**: Hàng đã qua Login Checker xác nhận `LIVE`, làm mới Cookie và chấm điểm Xu/Đơn. | Collection `raw_accounts` tách biệt hoàn toàn với `accounts` (`data_layer: 'RAW' \| 'CORE'`, `health_status: 'LIVE' \| 'IVS_PENDING' \| 'SOFT_DEAD' \| 'DEAD'`). |
| **2. Trung tâm Lưu ký & Bù trừ Giao dịch** *(Central Depository & Clearing House)* | **Chống Bán Trùng Tuyệt Đối (Anti-Double-Spend Lock)**:<br>Một tài khoản đã chuyển sang `SOLD` hoặc `USED` là bất biến đối với mọi luồng nạp (`Ingest`), dọn rác (`Sanitation`) hay kiểm tra (`Checker`). | Mọi truy vấn `updateOne` / `bulkWrite` ở tất cả các service đều khóa cứng filter `status: { $nin: ['SOLD', 'USED'] }` và định danh kép `{ platform, username_normalized }`. |
| **3. Kiểm định Chất lượng & Đối soát Bồi hoàn** *(Assay & Vendor Claim Settlement)* | **Live Checker + Bằng chứng Khiếu nại (Proof-of-Fault)**:<br>Mỗi nick chết (`WRONG_PASS` mã 2, `BANNED` mã 9, `IVS` mã 98) đều lưu nguyên văn gói JSON phản hồi từ máy chủ Shopee kèm timestamp để xuất biên bản trừ tiền nguồn bán. | `custom_metadata.check_response` trong `accounts` + `pipeline_status: 'ERROR_CLAIM'` trong `raw_accounts` + API `POST /api/accounts/checker/export-claim`. |
| **4. Ngắt mạch Tự động & Quản trị Rủi ro** *(Circuit Breaker & Risk Engine)* | Khi Shopee siết Anti-Bot (trả mã `89` Captcha, `429` Rate Limit, `-1` Timeout), hệ thống **không gạch chết tài khoản** mà đưa vào `SOFT_DEAD`, kích hoạt Playwright Auto-Heal (cooldown 60s) và tự động Retry. | `AccountsCheckerService.reportSingleResult` (nhánh `SOFT_DEAD` trả lại quyền lease) + `ShopeeArmsSyncWorker` (Auto-Heal Mutex + Retry). |
| **5. Sổ cái Kiểm toán Bất biến** *(Immutable Audit Trail)* | Mọi thao tác xem, sửa, nạp, xuất bán, tạo user đều ghi vào Sổ cái kiểm toán nhưng tự động che mờ (`[REDACTED]`) toàn bộ mật khẩu/khóa bí mật. | `AuditService` + `history[]` nhúng trong từng document `Account`. |

---

## PHẦN 2 — GÓC NHÌN HỘI ĐỒNG 5 CHUYÊN GIA (EXPERT SUBAGENT COUNCIL)

Để hệ thống phát triển bền vững 3–5 năm trong ngách MMO chuyên sâu, kiến trúc được phân rã theo **5 trụ cột chuyên gia**:

### 1. Chuyên gia Kiến trúc Kho Dữ liệu & Sổ cái Giao dịch (DWH & Ledger Architect)
- **Nguyên tắc**: Dữ liệu thô (`raw_accounts`) là **bất biến về nguồn gốc** (Append/Idempotent Upsert theo `raw_line_hash` SHA-256). Không bao giờ xóa dữ liệu gốc khi parser thay đổi, để bất cứ lúc nào cập nhật thuật toán bóc tách mới cũng có thể tái tạo (Replay) lại kho hàng.
- **Định danh Đa nền tảng**: Khóa chính logic luôn là cặp `{ platform, username_normalized }`. Tuyệt đối cấm truy vấn đơn lẻ theo `username_normalized`.
- **Hạch toán Doanh thu Thực (Real-Time PnL)**: Mỗi lô xuất bán lưu `consumption.unit_price`, `consumption.order_id`, `consumption.sold_to`. Về dài hạn (V3.0), bổ sung thêm `cost_price` (giá vốn nhập theo `origin_batch_id`) để tính **Lợi nhuận ròng (Net Margin)** trên từng nguồn cung cấp nick.

### 2. Chuyên gia Anti-Bot, Giao thức & Tự động hóa Kiểm định (Protocol & Anti-Detect Specialist)
- **Thực tế thị trường Black/Grey MMO**:
  - Shopee sử dụng tổ hợp chữ ký thiết bị `af-ac-enc-sz-token`, `x-sap-sec`, `x-sap-ri`, `SPC_F` và TLS/JA3 Fingerprint. Nếu bắn quá 30–50 request từ cùng 1 IP hoặc 1 bộ `x-sap-sec` tĩnh, Shopee sẽ trả mã `89` (Captcha slider) hoặc mã `1`.
  - **Khoảng 30–40% nick Shopee mua từ nguồn có đúng mật khẩu nhưng dính mã `98` hoặc `25` (`IVS_VERIFY` — bắt xác thực link/OTP qua Email gốc)**. Nếu bỏ đi thì lỗ vốn lớn; nếu có **Auto-Mail OTP/Dlink Resolver** đọc thẳng hòm mail (`@hotmail`, `@outlook`, domain mail riêng qua IMAP/POP3/GraphAPI) để click link xác minh tự động, toàn bộ lô nick `IVS_PENDING` này sẽ biến thành nick `LIVE` có Cookie sống giá trị cao.
- **Định hướng kiến trúc**:
  - Tầng 1 (Đã có ở V2.0): `curl_cffi` (`chrome120` TLS impersonation) + Dynamic `SPC_F`/`csrftoken` rotation + Playwright Auto-Heal + Lưu `fresh_cookies` khi `LIVE`.
  - Tầng 2 (V2.5): **Rotating Proxy Pool Manager** (xoay Proxy dân cư / 4G Việt Nam theo từng request hoặc khi gặp mã `89`/`429`) + **Auto-IVS Mail Unlocker** (tự động gọi `send_email_verify_request_sync`, đọc IMAP/GraphAPI lấy link xác nhận Shopee, thu về Cookie `SPC_EC` sống).

### 3. Chuyên gia Điều phối Dàn Farm & Boxphone (Boxphone & Antidetect Farm Architect)
- **Thực tế vận hành**: Dữ liệu của bạn có hàng nghìn tài khoản gắn liền với các mã máy Boxphone (`machine_id`: `p2k1`, `Máy 1`... `Máy 20`) và chuỗi Token phiên thiết bị `M.C...`.
- **Định hướng kiến trúc (V3.0)**:
  - Biến tab **Farm Matrix** từ giao diện theo dõi tĩnh thành **Trạm Điều Phối Thiết Bị (Device Assignment & Session Push Engine)**:
    - Tự động phát hiện máy Boxphone nào đang có nhiều nick `DEAD` / `BANNED` để cảnh báo máy đó đã bị Shopee/TikTok gắn cờ phần cứng (Device Blacklisted).
    - Cấp phát tự động (Auto-Provisioning) nick `AVAILABLE` + `LIVE` từ kho vào từng `machine_id` chưa đủ định mức thông qua API (`x-arms-service-key`).

### 4. Chuyên gia Bảo mật, Mã hóa & Phân quyền (Zero-Trust & Security Architect)
- **Nguyên tắc**:
  - Toàn bộ trường nhạy cảm (`password_enc`, `cookie_enc`, `shopee_cookies_enc`, `token_enc`, `session_token`, `email_password_enc`, `raw_enc`) được mã hóa **AES-256-GCM** kèm `iv` và `authTag` độc lập cho từng trường.
  - Quyền `VIEWER` / `AUDITOR` bị cắt hoàn toàn cả các trường giải mã lẫn trường `raw`.
  - Mật khẩu nhân viên vận hành băm bằng `scrypt` kèm salt ngẫu nhiên 16-byte; AuditLog tự động lọc bỏ trường `password`.
  - Các tool bên ngoài (Python Checker, Tool Nuôi, Web Bán Nick Tự Động) kết nối qua khóa `arms_live_*` được băm SHA-256 trong bảng `apikeys` với phân quyền `scopes` (`READ_ACCOUNTS`, `WRITE_ACCOUNTS`, `CONSUME_ACCOUNTS`).

### 5. Chuyên gia Vận hành & Kế thừa Dự án (Operations & Continuity Lead)
- Thiết lập **Quy trình Đóng băng & Khôi phục Ngữ cảnh (Freeze & Resume Protocol)** bên dưới để dự án không bao giờ rơi vào tình trạng "code rác không ai dám đụng".

---

## PHẦN 3 — QUY TRÌNH BÀN GIAO & KHÔI PHỤC NGỮ CẢNH TỨC THÌ (5-MINUTE RESUME RUNBOOK)

> [!IMPORTANT]
> **KHI BẠN QUAY LẠI DỰ ÁN SAU MỘT THỜI GIAN TẠM NGƯNG (HOẶC GIAO CHO DEV / AI AGENT MỚI), HÃY LÀM ĐÚNG 4 BƯỚC SAU:**

### Bước 1: Các tệp cần đọc đầu tiên (Theo thứ tự ưu tiên)
1. [`AGENTS.md`](../AGENTS.md): 13 Quy tắc Vàng bất biến (Bảo vệ dữ liệu `Rule 1`, Cô lập Test `Rule 2`, Bảo vệ nick đã bán, Quy tắc Vàng nhận diện nền tảng `Rule 13`).
2. [`README.md`](../README.md): Cấu trúc thư mục Monorepo sạch và các lệnh khởi chạy chuẩn.
3. [`docs/ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md`](./ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md) *(File này)*: Kiến trúc tổng thể & trạng thái bàn giao.
4. [`docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv`](./ARMS_LONG_TERM_ROADMAP_BACKLOG.csv): Bảng kế hoạch dài hạn dạng CSV (xem cột `Trang_Thai` để biết hạng mục nào là `COMPLETED`, hạng mục nào là `NEXT_UP`).

### Bước 2: Kiểm tra Sức khỏe Hệ thống trong 60 giây (Health Check)
Chạy chuỗi lệnh kiểm chứng (không chạm vào dữ liệu Production):
```powershell
# 1. Kiểm tra biên dịch toàn bộ Monorepo
npm run build:shared
npm run build:api
npm run build:worker
npm run build:web

# 2. Chạy bộ Unit Test Backend (17 kịch bản) & Python Checker (19 kịch bản)
node --test apps/api/test/accounts-checker.unit.spec.mjs
python -m pytest apps/shopee-checker/tests/test_arms_sync_worker.py apps/shopee-checker/tests/test_parser.py apps/shopee-checker/tests/test_hasher.py
```

### Bước 3: Bản Đồ Dữ Liệu Thực Tế Hiện Tại (Snapshot Bàn Giao V4.0 — 20/20 Epics Completed · Blue-Green `arms_v2`)
- **Database MongoDB Production Hiện Hành (`.env` Single Source of Truth)**: `mongodb://localhost:27017/arms_v2`
  - Collection `accounts`: **53.123 bản ghi sạch (0/7 lỗi toàn vẹn)** (`SHOPEE: 34.939`, `TIKTOK: 17.684`, `MAIL: 486`, `FACEBOOK: 14` — `20.252 AVAILABLE` sau kiểm toán phân loại 217 tệp nguồn).
  - Bảo toàn & kiểm chứng thực tế **100%** tài sản: **`980 LIVE`** (`931` Shopee LIVE + `49` TikTok oEmbed LIVE), `4.371 IVS_PENDING`, **`1.323/1.323` OAuth2 `mail_oauth2` tokens `TOKEN_ACTIVE`** (0 hết hạn, đã xoay vòng token mới), `31.005` nick Shopee có Cookie.
  - Tài liệu hướng dẫn vận hành chi tiết cho nhân sự: [`docs/ARMS_V4_OPERATOR_USER_GUIDE.md`](./ARMS_V4_OPERATOR_USER_GUIDE.md).
  - Collection `quarantine_junk_accounts` (`3.557` bản ghi rác/Proxy/ngày seeding) & `quarantine_merged_duplicates` (`5.568` bản ghi trùng đã hợp nhất đồng thuận).
  - Collection `raw_accounts` (`4.768` bản ghi Bronze), `auditlogs`, `teams` (`5`), `checker_sessions`, `worker_heartbeats`.
  - **Database Rollback Gốc**: `mongodb://localhost:27017/arms` (`62.248` bản ghi) được giữ nguyên vẹn 100% để rollback trong 10 giây.
- **Kho File `.txt` Đã Thu Thập Trên Máy**: `data/collected_accounts_txt/`
  - Tổng cộng **136 file `.txt` độc nhất** (**5.123 dòng**): `shopee/` (125 file), `tiktok/` (8 file), `chua_gan_nhan/` (3 file) — nạp 1-Click tại tab **Nhập File & Quét Trùng**.
- **Hệ Sinh Thái Tool & Cầu Nối Liên Ứng Dụng (`arms-platform` v4.0 ↔ `mmo-automation-suite`)**:
  - **Unified Python CLI (`apps/shopee-checker/arms_cli.py`)**: Điều phối 1 lệnh cho toàn bộ `status`, `shopee-sync` (Proxy Pool + Order Scanner), `mail-harvest` (`#iShowSkip` + `"Use your password"` + Progressive Seed OTP), `mail-health` (OAuth2 rotation + `--bridge-otp` sang `TikTokTool.otps`), `ivs-unlock` (Graph API lọc chuẩn `shp.ee/dlink`, chống link CSKH `help.shopee.vn` & mã bưu điện `700000`), `cookie-keepalive` (chỉ ping cookie auth thực `SPC_EC`/`SPC_ST`, bảo vệ nick `LIVE` chỉ có `SPC_F`), `tiktok-check` (TikTok oEmbed API chống SlardarWAF đạt 49/50 LIVE trong 3 giây).
  - **REST API V4.0 (`apps/api`)**: Ecosystem Overview, Mail Vault, Atomic Exchange Auto-Fulfillment (`E19`), Boxphone Farm Health Alert & Atomic Provisioning (`E15`), Vendor Cost & Real-Time Net Margin PnL (`E16`), KMS Envelope Security Status (`E20`).
  - **Frontend Modular (`apps/web`, `E18`)**: `page.tsx` rút gọn từ **1.537 ➔ 333 dòng (-78.3%)** với 6 module độc lập, kiểm thử trực tiếp trên Chrome qua đủ 7 tab đạt **0 lỗi console / 0 lỗi HTTP**.
  - **KMS Envelope & Auto-Backup (`E20`)**: Multi-Key Ring AES-256-GCM v2 (tương thích ngược V1, đồng bộ Node ↔ Python, xoay khóa `rotateKey` & `rewrapEnvelope` không lộ bản rõ) + Automated Daily Backup 03:30 AM `.json.gz`.
  - **Google Sheets Integration (`apps-script/Code.gs` v2.5.0)**: Đồng bộ đa nền tảng, tra cứu hàng loạt chuẩn, xem thống kê 4 nền tảng realtime.

### Bước 4: Quy ước Tuyệt đối Không Làm Bẩn Thư Mục Gốc
- Thư mục gốc `d:\sontayweb\arms-platform\` chỉ chứa đúng **8 file cấu hình cốt lõi** (`.env`, `.gitignore`, `AGENTS.md`, `README.md`, `ecosystem.config.js`, `package.json`, `package-lock.json`, `tsconfig.json`).
- Toàn bộ script lịch sử giai đoạn V1 nằm trong [`archive/legacy-v1/`](../archive/legacy-v1/README.md) và 25 script thử nghiệm seed/IVS V2 nằm trong [`archive/ops-experiments-v2/`](../archive/ops-experiments-v2/README.md).
- `scripts/ops/` chỉ giữ 6 công cụ vận hành chuẩn (`ecosystem_health_check.py`, `rebuild_dwh_clean.mjs`, `check_dwh_stats.py`, `check_real_stats.py`, `start-services.ps1`, `start-tunnel.ps1`).

---

## PHẦN 4 — LỘ TRÌNH PHÁT TRIỂN DÀI HẠN 4 GIAI ĐOẠN (MASTER ROADMAP)

Toàn bộ 32 hạng mục kỹ thuật chi tiết được liệt kê đầy đủ trong file CSV [`docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv`](./ARMS_LONG_TERM_ROADMAP_BACKLOG.csv) (có thể mở trực tiếp bằng Microsoft Excel hoặc import vào Google Sheets / Jira / Notion). Dưới đây là tóm tắt 4 cột mốc chiến lược:

```mermaid
flowchart LR
    P1["Giai đoạn 1: V2.0 Foundation\n(ĐÃ HOÀN TẤT)\nMedallion RAW->CORE\n136 File TXT Importer\nMulti-thread Checker V2"] --> P2["Giai đoạn 2: V2.5 Ecosystem\n(ĐÃ HOÀN TẤT)\nRotating Proxy Pool\nAuto-IVS & OAuth2 Vault\nCookie Keep-Alive & TikTok"]
    P2 --> P3["Giai đoạn 3: V3.0 Farm & PnL\n(ĐÃ HOÀN TẤT)\nBoxphone Auto-Provisioning\nVendor Cost & Net Margin PnL\nModular Web UI 333 lines"]
    P3 --> P4["Giai đoạn 4: V4.0 Exchange\n(ĐÃ HOÀN TẤT)\nAtomic Auto-Fulfillment API\nKMS Envelope Encryption v2\nAuto-Backup Cron 03:30"]
```

### Giai đoạn 1 — `V2.0 Foundation & Medallion DWH` *(Trạng thái: ĐÃ HOÀN TẤT 100%)*
- Chuẩn hóa Monorepo `arms-enterprise`, dọn sạch 68 file rác ở root vào `archive/legacy-v1/`.
- Thiết lập tầng `raw_accounts` (Bronze) → `accounts` (Core/Gold), vá toàn bộ lỗi MongoDB Code 40, khóa bảo vệ `SOLD`/`USED`.
- Tích hợp bộ nạp 1-Click 136 file `.txt` từ `data/collected_accounts_txt`.
- Nâng cấp Python Shopee Checker V2 (Daemon Heartbeat, Auto-Heal Mutex + Retry, lưu `fresh_cookies`, phân loại login Email/Phone/Username).

### Giai đoạn 2 — `V2.5 Unified Ecosystem (Proxy, Auto-IVS, Cookie Keep-Alive, Mail/TikTok Checkers & Exchange API)` *(Trạng thái: ĐÃ HOÀN TẤT 100%)*
1. **Rotating Proxy Pool Manager (`apps/shopee-checker/checker_engine/proxy_manager.py`, `ARMS-E10`)**:
   - Hỗ trợ `ip:port:user:pass` + 5 nhà cung cấp xoay IP (TMProxy, Shoplike, WWProxy, KiotProxy, Tinsoft), chấm điểm tín nhiệm và tự cách ly proxy lỗi 120s, đấu nối trực tiếp vào `shopee_arms_sync.py`.
2. **Auto-IVS Mail Unlocker & State-Machine OAuth2 Harvester (`outlook_token_harvester.py`, `oauth2_mail_client.py`, `ivs_unlocker.py`, `batch_mail_harvest.py`, `ARMS-E11`)**:
   - Hợp nhất kỹ thuật `#iShowSkip`, chuyển `"Use your password"`, chống ô `#i0118` giả, lọc OTP theo `message_id` + `received_after`, giải mã `email_password_enc` bằng `ArmsCrypto` AES-256-GCM và API `GET/POST /api/accounts/mail-vault/*`.
3. **Cookie Keep-Alive (`cookie_keepalive.py`, `ARMS-E12`), Order Scanner (`ARMS-E13`), Mail Health & OTP Bridge (`mail_health_checker.py`, `ARMS-E14`), TikTok Checker (`tiktok_health_checker.py`, `ARMS-E17`), Atomic Exchange Auto-Fulfillment (`POST /api/accounts/exchange/fulfill-order`, `ARMS-E19`) & Unified CLI (`arms_cli.py`)**.

### Giai đoạn 3 — `V3.0 Boxphone Farm Orchestration, Vendor PnL & Modular Frontend` *(Trạng thái: ĐÃ HOÀN TẤT 100%)*
1. **Boxphone Farm Auto-Provisioning & Health Matrix (`ARMS-E15`)**:
   - `GET /api/accounts/farm/machines` tính `banned_rate` & cảnh báo `health_alert` (`HEALTHY` / `WARNING` / `CRITICAL >= 30%`) + `POST /api/accounts/farm/provision` cấp phát nguyên tử (`findOneAndUpdate`) nick `AVAILABLE` vào từng `machine_id`.
2. **Hệ thống Hạch toán Giá vốn & Đối soát Nguồn Cung (`ARMS-E16`)**:
   - Bổ sung `vendor_name`, `cost_price`, `warranty_hours` vào Schema `Account` & `ScanBatch`; xây dựng `POST /api/accounts/pnl/assign-cost`, `GET /api/accounts/pnl/vendors` và bảng **Vendor PnL** thời gian thực ngay trên `DashboardOverview`.
3. **Modular hóa Frontend (`ARMS-E18`)**:
   - Tách `apps/web/src/app/page.tsx` từ **1.537 ➔ 333 dòng** thành 6 module độc lập (`LoginView`, `AccountsWorkspaceView`, `ImportWorkspaceView`, `LookupWorkspaceView`, `BackupsWorkspaceView`, `AppModals`).

### Giai đoạn 4 — `V4.0 Commercial Digital Exchange & Zero-Trust KMS` *(Trạng thái: ĐÃ HOÀN TẤT 100%)*
1. **Cổng Bán Hàng Tự Động (`ARMS-E19`)**:
   - `POST /api/accounts/exchange/fulfill-order` rút nguyên tử `AVAILABLE` ➔ `SOLD` qua `findOneAndUpdate`, kiểm chứng khớp lệnh đồng thời **0 bán trùng** (TC-06 HTTP E2E PASS).
2. **Envelope Encryption KMS Multi-Key Ring & Auto-Backup (`ARMS-E20`)**:
   - Triển khai định dạng `v2:{keyId}:{wrappedDek}:{dIv}:{dTag}:{ct}` trong `@arms/shared` (`encryptEnvelope`, `rotateKey`, `rewrapEnvelope`, `getKeyStatus`) và đồng bộ 100% giải mã sang Python `ArmsCrypto`; bổ sung `GET /api/backup/security-status` và lịch sao lưu tự động `.json.gz` lúc 03:30 sáng hàng ngày (`apps/worker`).
