# BÁO CÁO KIỂM TOÁN TOÀN DIỆN & BẢN THIẾT KẾ TÁI CẤU TRÚC ARMS V2 ENTERPRISE

> **Phạm vi tài liệu**: Tổng hợp kết quả kiểm toán mã nguồn thực tế theo từng dòng code trên toàn bộ monorepo `d:\sontayweb\toolMMO` (`apps/api`, `apps/web`, `apps/worker`, `apps/shopee-checker`, `packages/shared`, `apps-script/Code.gs`, thư mục gốc) đối soát với cơ sở dữ liệu MongoDB thực tế (`arms`) và kho tệp `.txt` đã gom tại [data/collected_accounts_txt](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt); đồng thời xác lập bản thiết kế kiến trúc mục tiêu **ARMS V2 Enterprise** theo chuẩn **Medallion Data Warehouse** (`raw_accounts` → Quality Gate → `accounts` Core).
>
> **Nguyên tắc an toàn dữ liệu**: Tài liệu này tuân thủ nghiêm ngặt [AGENTS.md](file:///d:/sontayweb/toolMMO/AGENTS.md) (**Rule 1 – Rule 13**). Toàn bộ khóa bí mật, token và mật khẩu mẫu đều được che mờ (`<REDACTED>`).

---

## PHẦN 1 — TỔNG QUAN ĐIỀU HÀNH & HIỆN TRẠNG THỰC TẾ

### 1.1. Kết Luận Kiểm Toán Cốt Lõi
Hệ thống hiện tại (ARMS V1) đã tích tụ nhiều đợt vá chắp nóng dẫn đến gãy kiến trúc ở cả 4 tầng (**Bảo mật & RBAC**, **Hợp đồng API FE ↔ BE**, **Tầng Dữ liệu & Parser/Worker**, **Python Shopee Checker**):
* **Tổng số nhóm lỗi đã kiểm chứng theo mã nguồn**:
  * **Backend, Worker & Shared** (`apps/api`, `apps/worker`, `packages/shared`): **15 nhóm CRITICAL**, **10 nhóm HIGH**, **5 nhóm MEDIUM**.
  * **Frontend & Hợp đồng FE ↔ BE** (`apps/web` ↔ `apps/api`): **8 nhóm CRITICAL**, **6 nhóm HIGH**, **10 nhóm MEDIUM**.
  * **Python Shopee Checker, Google Apps Script & Monorepo** (`apps/shopee-checker`, `apps-script/Code.gs`, thư mục gốc): **6 nhóm CRITICAL**, **5 nhóm HIGH**, **3 nhóm MEDIUM**.
* **Kết luận kiến trúc**: Không nên tiếp tục vá đắp trên bộ khung V1 (vốn bị nhân đôi module xuất file/dọn dẹp, monolith `page.tsx` dài `2.013` dòng, crash MongoDB Code 40 ở 3 cửa ngõ nạp, 6 API gọi từ UI bị `404`, và các lỗ hổng bảo mật làm vô hiệu hóa mã hóa AES-256). **Giải pháp tối ưu nhất là giữ nguyên 100% dữ liệu thực tế trong DB `arms` và 136 file `.txt`, đồng thời xây lại sạch trên khung ARMS V2 Enterprise.**

### 1.2. Hiện Trạng Cơ Sở Dữ Liệu Thực Tế (`mongodb://localhost:27017/arms`)

Số liệu đối soát trực tiếp từ các collection đang tồn tại trong DB `arms`:

| Collection | Số lượng bản ghi | Ghi chú trạng thái thực tế |
| :--- | :---: | :--- |
| `accounts` | **57.977** | Kho tổng hợp đang gộp chung dữ liệu thô chưa lọc và dữ liệu đã lọc |
| `teams` | **5** | Danh sách team đã tạo nhưng `UsersService.getTeams` đang bỏ qua |
| `auditlogs` | **215** | Chứa log hệ thống; có rủi ro lộ thay đổi `payload` từ `updateUser` |
| `migration_backups` | **1.742** | Dữ liệu backup di trú trước đây |
| `users` | **0** | Chưa có user động trong DB, hệ thống đang chạy bằng backdoor preset cứng |
| `apikeys` | **0** | Do `ApiKeysService.validateKey()` chưa từng được nối vào Guard |
| `scanbatches` | **0** | Các batch quét không lưu vết đầy đủ hoặc bị gãy do Redis/Code 40 |
| `exportjobs` | **0** | Luồng BullMQ Export gãy hoàn toàn |

Phân rã chi tiết `57.977` tài khoản trong `accounts`:

| Nền tảng (`platform`) | Trạng thái (`status`) | Sức khỏe (`health_status`) | Số lượng | Độ phủ dữ liệu thực tế (`non-empty`) |
| :--- | :--- | :--- | :---: | :--- |
| `SHOPEE` | `AVAILABLE` | `UNKNOWN` | **43.284** | Tổng Shopee: **50.561** (`pass`: 48.689, `cookie`: 27.869, `email`: 41.182, `phone`: 28.170, `raw`: 50.561) |
| `SHOPEE` | `BLACKLISTED` | `UNKNOWN` | **7.233** | — |
| `SHOPEE` | `ERROR` | `DEAD` | **37** | Kết quả kiểm tra từ đợt chạy Shopee Checker trước |
| `SHOPEE` | `ERROR` | `IVS_PENDING` | **6** | Tài khoản đúng mật khẩu, đang chờ OTP Email |
| `SHOPEE` | `AVAILABLE` | `LIVE` | **1** | Tài khoản đã xác thực sống qua Shopee Login |
| `MAIL` | `AVAILABLE` | `UNKNOWN` | **6.114** | Tổng Mail: **7.414** (`pass`: 7.413, `email`: 53, `raw`: 7.414) |
| `MAIL` | `BLACKLISTED` | `UNKNOWN` | **1.300** | — |
| `TIKTOK` | `AVAILABLE` | `UNKNOWN` | **1** | Có `pass`: 1, `cookie`: 0, `raw`: 1 |
| `FACEBOOK` | `BLACKLISTED` | `UNKNOWN` | **1** | Có `pass`: 1, `cookie`: 0, `raw`: 1 |

> **Nhận xét dữ liệu thực tế**: `43.284` tài khoản Shopee đang nằm ở `AVAILABLE` nhưng `health_status = UNKNOWN` (chưa kiểm tra login sống/chết) và dùng chung bảng với tài khoản đã verify `LIVE` hoặc tài khoản `SOLD`. Đây là lý do bắt buộc phải tách **Tầng RAW** và **Tầng CORE**.

### 1.3. Hiện Trạng Kho Tệp `.txt` Đã Gom Tại `data/collected_accounts_txt`

Tất cả tệp `.txt` rải rác trên máy đã được **Copy an toàn** (bảo toàn 100% bản gốc theo Rule 1) về [data/collected_accounts_txt](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt), ghi danh mục chi tiết tại [manifest.csv](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt/manifest.csv):

| Thư mục phân loại | Số file đã copy | Bản trùng bỏ qua (SHA-256) | Tổng số dòng | Ghi chú xác thực nguồn |
| :--- | :---: | :---: | :---: | :--- |
| [shopee](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt/shopee) | **125** | 17 | **3.900** | 123 file có chữ ký `.shopee.vn`/`SPC_F=` (gồm cả 7 file đặt nhầm tên `tiktok`) + 2 file order Shopee không cookie |
| [tiktok](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt/tiktok) | **8** | 0 | **322** | Các file TikTok đã xác thực |
| [chua_gan_nhan](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt/chua_gan_nhan) | **3** | 0 | **902** | `700.txt`, `100 acc.txt`, `New Text Document.txt` (chờ xác định nền tảng trước khi nạp) |
| **Tổng cộng** | **136** | **17** | **5.124** | `manifest.csv` chứa đủ **153 dòng** đối soát (`COPIED` + `SKIPPED_EXACT_DUPLICATE`) |

### 1.4. So Sánh Quyết Định: Vá Tiếp V1 Hay Đập Xây Lại Sạch ARMS V2?

| Tiêu chí kỹ thuật | Tiếp tục vá nóng trên ARMS V1 | Đập code xây sạch ARMS V2 (Giữ nguyên 100% DB `arms` + 136 `.txt`) |
| :--- | :--- | :--- |
| **Xung đột kiến trúc** | Tồn tại song song 2 hệ Export, 2 hệ Sanitation, 2 Next.js app trùng port `3000`, BullMQ/Redis treo API | **1 luồng duy nhất** cho mỗi nghiệp vụ; bỏ `apps/worker` & app rác trong `apps/shopee-checker` |
| **Kho sạch bán hàng** | Nick chưa lọc (`UNKNOWN`), nick lỗi, nick bán lại (`SOLD` bị Checker/Sanitation hồi sinh) nằm chung 1 bảng | **Tách vật lý `raw_accounts` → `accounts` (Core)**: Core chỉ chứa hàng đã qua kiểm định |
| **Bảo mật & Phân quyền** | Lộ mật khẩu bản rõ ở `raw`, `AuditLog`, `users` cleartext; backdoor cứng không khóa được | `bcryptjs`, tắt backdoor trên Prod, chặn trả `raw` bản rõ cho mọi role xem/báo cáo, kích hoạt thật `ApiKeysService` |
| **Độ tin cậy giao diện** | `page.tsx` dài `2.013` dòng; `6` API 404; `3` nút tải file 401; Dashboard hiển thị số 0 và số liệu bịa | Tách route App Router độc lập; mọi nút download tải bằng Blob kèm Bearer; 100% số liệu thật từ MongoDB |
| **Chi phí bảo trì dài hạn** | Rất cao — sửa chỗ này gãy chỗ kia do thiếu DTO validation và test hợp đồng | Sạch sẽ, chuẩn DTO (`class-validator`), có test tự động trên DB cô lập `arms_test` |

---

## PHẦN 2 — HỒ SƠ KIỂM TOÁN LỖI CHI TIẾT TỪNG DÒNG CODE

### 2.1. Nhóm Lỗi Bảo Mật & Lộ Dữ Liệu (CRITICAL)

| Mã | Mức độ | Vị trí chính xác (File & Dòng) | Mô tả lỗi kỹ thuật & Tác động thực tế |
| :--- | :---: | :--- | :--- |
| **SEC-01** | CRITICAL | [jwt-auth.guard.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/auth/jwt-auth.guard.ts#L11-L30), [auth.module.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/auth/auth.module.ts#L13), [ecosystem.config.js](file:///d:/sontayweb/toolMMO/ecosystem.config.js#L14-L15), [shopee_arms_sync.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/shopee_arms_sync.py#L33), [active_drive_ingress.js](file:///d:/sontayweb/toolMMO/active_drive_ingress.js#L40), [scratch_test_pipeline.js](file:///d:/sontayweb/toolMMO/scratch_test_pipeline.js#L103) | Hardcode giá trị mặc định cho Master `ARMS_API_KEY` (dùng so sánh `===` không an toàn timing) cấp thẳng quyền `OWNER / ALL` cho mọi endpoint, và hardcode `JWT_SECRET` dự phòng. Ngoài ra `ecosystem.config.js` commit thẳng khóa production (`<REDACTED>`) lên Git → bất kỳ ai đọc được repo đều giả mạo được JWT quyền `OWNER`. |
| **SEC-02** | CRITICAL | [users.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/users/users.service.ts#L51-L96), [auth.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/auth/auth.service.ts#L18-L58) | Mật khẩu user lưu trực tiếp bản rõ trong trường `password_hash` (không dùng `bcrypt`/`argon2`). Nghiêm trọng hơn: `AuthService` giữ 6 user mặc định (`owner`, `manager`, `nv_hanoi`, `nv_tiktok`, `viewer`, `auditor`) và nhánh `else if (preset)` luôn cho phép đăng nhập bằng mật khẩu cứng mặc định ngay cả khi tài khoản `owner` trong DB đã bị khóa (`DISABLED`) hoặc đã đổi mật khẩu. |
| **SEC-03** | CRITICAL | [users.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/users/users.service.ts#L104-L112), [audit.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/audit/audit.controller.ts#L13-L41) | `updateUser()` ghi nguyên object `payload` (bao gồm `payload.password` bản rõ) vào `AuditLog.details.changes`. Trong khi đó `GET /audit-logs` cho phép `VIEWER`/`AUDITOR` xem và `GET /audit-logs/system-logs` không gắn `@Roles()` → mọi user đăng nhập đều đọc được mật khẩu vừa đổi của người khác. |
| **SEC-04** | CRITICAL | [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L298-L301), [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L663-L699), [shopee-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/shopee-drive.service.ts#L522-L526), [tiktok-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/tiktok-drive.service.ts#L345-L349), [scan.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/scan/scan.service.ts#L331-L335), [scan.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/scan.processor.ts#L232-L236) | Toàn bộ 5 luồng nạp đều mã hóa AES-256 vào `*_enc`, **nhưng ngay dòng dưới lại ghi nguyên mật khẩu/cookie/token bản rõ vào `raw.raw_text` và `raw.values`**. Ở chiều đọc, `formatAccount()` che `password`/`cookie`/`token` đối với `VIEWER` & `AUDITOR` ở dòng 663–675 nhưng **trả thẳng `raw: account.raw` chưa lọc ở dòng 690**, vô hiệu hóa hoàn toàn cả mã hóa lẫn phân quyền. |
| **SEC-05** | CRITICAL | [api-keys.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/api-keys/api-keys.service.ts#L111), [jwt-auth.guard.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/auth/jwt-auth.guard.ts#L9-L39) | Hàm `validateKey()` trong `ApiKeysService` là **dead code 100%** (không được gọi ở bất kỳ đâu). `JwtAuthGuard` không đọc header `x-arms-service-key` → toàn bộ key `arms_live_*` tạo từ giao diện đều lỗi `401`, ép các worker phải dùng khóa master quyền `OWNER`. |
| **SEC-06** | CRITICAL | [accounts.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.controller.ts#L53), [accounts.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.controller.ts#L236-L272) | Thiếu `@Roles()` trên `POST /accounts/checker/lease` (`VIEWER`/`AUDITOR` có thể gọi API để rút mật khẩu Shopee đã giải mã), `POST /accounts/ingest` và `POST /accounts/checker/report-single` (`VIEWER` có thể ghi đè trạng thái kho). Đồng thời `POST /accounts/sanitation/clean` cho phép `MANAGER` chạy `HARD_DELETE` dù `POST /accounts/trash/empty` chỉ dành cho `OWNER`. |
| **SEC-07** | CRITICAL | [google-sheets.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/google-sheets.controller.ts#L77), [scan.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/scan.processor.ts#L369-L389) | `ScanProcessor` gọi `fetch(batch.callback_url, ...)` không qua kiểm tra URL whitelist (lỗ hổng **SSRF**) và đính kèm thẳng `process.env.ARMS_API_KEY` quyền `OWNER` vào body JSON gửi ra ngoài. |
| **SEC-08** | CRITICAL | `DANH_SACH_TAI_KHOAN_LOI.txt`, `audit_corrupted_accounts.txt`, `700 Acc tiktok 4.2026.xlsx`, `tiktok_analysis_data.json`, `scratch_test_parser.ts`, [test_chrome_playwright_vs_dynamic.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/tests/test_chrome_playwright_vs_dynamic.py#L112-L116), [test_e2e_flow.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/tests/test_e2e_flow.py#L19), [check_sync_progress_details.js](file:///d:/sontayweb/toolMMO/check_sync_progress_details.js#L11), [debug_api_call.js](file:///d:/sontayweb/toolMMO/debug_api_call.js#L4) | Hơn `32.000` dòng tài khoản thật (user, pass, pass mail Hotmail, cookie `SPC_F`, token `M.C...`), file Excel `20.5 MB` và mật khẩu đăng nhập hệ thống đang được **commit trực tiếp vào Git**. Ngoài ra tệp Google OAuth `client_secret_*.json` & `google_token.json` (đã gitignore) nằm lộ thiên ở thư mục gốc. |

### 2.2. Nhóm Lỗi Backend API, Worker, Parser & MongoDB

| Mã | Mức độ | Vị trí chính xác (File & Dòng) | Mô tả lỗi kỹ thuật & Tác động thực tế |
| :--- | :---: | :--- | :--- |
| **BE-01** | CRITICAL | [scan.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/scan/scan.service.ts#L324), [scan.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/scan/scan.service.ts#L362), [scan.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/scan.processor.ts#L226), [scan.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/scan.processor.ts#L306), [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L589), [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L617) | **Crash MongoDB Code 40 (Path Conflict) trên cả 3 cửa ngõ nạp**: Đặt cùng một trường (`platform` ở `scan.service` & `scan.processor`; `status` ở `ingestAccounts`) vào cả `$set` lẫn `$setOnInsert` → mọi thao tác Offline Import Commit, BullMQ Excel Scan và API Ingest có bản ghi mới hoặc có `status` đều nổ `MongoBulkWriteError`. |
| **BE-02** | CRITICAL | [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L139-L489) (`:139, :173, :213, :406, :426, :447, :469, :489`) | **Thiếu khóa `platform` trên toàn bộ 8 hàm đọc/sửa/bán/xóa/khôi phục**: Khóa duy nhất là `{ platform: 1, username_normalized: 1 }` nhưng truy vấn chỉ lọc `{ username_normalized }` → bán hoặc xóa nick Shopee làm hỏng luôn nick TikTok trùng tên, đồng thời buộc MongoDB quét toàn bảng (`COLLSCAN`). |
| **BE-03** | CRITICAL | [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L100), [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L260-L307), [accounts-sanitation.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-sanitation.service.ts#L321) | **Lỗi hồi sinh nick đã bán (`SOLD`/`USED`/`BLACKLISTED` → `AVAILABLE`)**: Checker lọc `{ status: { $ne: 'TRASH' } }` nên quét cả nick đã bán; khi `LIVE` thì ép cứng `status = 'AVAILABLE'` (gây bán trùng khách!), khi lỗi thì ép thành `ERROR`. Tương tự `autoFixByFilter()` của Sanitation gán `AVAILABLE` cho mọi nick có core creds bất kể trước đó đang `SOLD` hay `USED`. |
| **BE-04** | CRITICAL | [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L168-L200), [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L259-L307) | **Bom `$nin` 50.000 phần tử & Race-Condition**: `leaseAccounts` gửi nguyên mảng `leased_usernames` vào `$nin` mỗi batch `10` nick (phình tiệm cận `16MB` BSON). Ngoài ra do `await find()` nhả event loop trước khi gọi `leased_usernames.add()`, 2 luồng gọi đồng thời nhận trùng y hệt 1 lô; không có `lease_expires_at` nên worker chết giữa chừng là mất nick khỏi phiên; không lưu cookie sống mới về DB; lỗi tạm thời (`89`, `1`, `429`) bị đánh vĩnh viễn thành `ERROR / DEAD`. |
| **BE-05** | CRITICAL | [backup.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/backup/backup.service.ts#L164-L170) | **Restore Snapshot crash**: `restoreSnapshot()` chỉ lọc `{ username_normalized }` (thiếu `platform`) và chạy `$set: acc` khi `acc` chứa nguyên `_id` chuỗi → nổ lỗi MongoDB `immutable field '_id'`. |
| **BE-06** | CRITICAL | [export.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/export.processor.ts#L40-L48), [export.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/export.processor.ts#L115-L123) | **Xuất nhầm mật khẩu nick vào cột Mật khẩu Email**: `emailpassword` khớp `includes('password')` ở dòng 115 trước khi tới `includes('emailpassword')` ở dòng 121. Worker cũng bỏ qua các filter `platform`, `team`, `machine_id`, `tags`, `data_quality` và không loại `TRASH`. |
| **BE-07** | CRITICAL | [account.parser.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/account.parser.ts#L254), [account.parser.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/account.parser.ts#L377), [account.parser.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/account.parser.ts#L628), [username.normalizer.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/username.normalizer.ts#L33-L54) | **Lệch chuẩn kiểm duyệt Username (`UsernameNormalizer.isValid` vs `PlatformRules`)**: `AccountParser` gọi `UsernameNormalizer.isValid()` vốn không chặn số STT thuần (`66`, `114`), không lọc ký tự lỗi (`#VALUE!`, dấu cách, `*`), lại chặn nhầm username Facebook `36–50` ký tự; trong khi dòng 619 xóa `username = ''` nếu có `@`, làm hỏng luồng nạp nền tảng `MAIL`. |
| **BE-08** | CRITICAL | [tiktok-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/tiktok-drive.service.ts#L188), [shopee-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/shopee-drive.service.ts#L260) | **Nạp trùng chéo Shopee & TikTok với file chứa từ `"farm"`**: `TikTokDriveService` nhận file chứa `"farm"` là TikTok, nhưng `ShopeeDriveService` không loại trừ `"farm"` → mọi file Drive có chữ `"farm"` bị nạp 2 lần vào cả 2 nền tảng. |
| **BE-09** | HIGH | [queue.module.ts](file:///d:/sontayweb/toolMMO/apps/api/src/common/queue/queue.module.ts#L16-L33), [worker queue.module.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/common/queue/queue.module.ts#L16-L33), [scan.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/scan.processor.ts#L22-L53) | **Tắc nghẽn Redis/BullMQ & Tải cả bảng vào RAM**: Cổng mặc định lệch (`6380` vs `.env.example` `6379`), thiếu `maxRetriesPerRequest: null` và timeout nên API treo cứng khi Redis tắt; `ScanProcessor` load toàn bộ collection `accounts` vào RAM mỗi job scan và mở thêm client `ioredis` không có `.on('error')`. Chia sẻ file qua `process.cwd()` dễ gãy khi chạy API & Worker khác thư mục. |
| **BE-10** | HIGH | [exports.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/exports/exports.controller.ts), [accounts-export.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-export.service.ts), [sanitization.processor.ts](file:///d:/sontayweb/toolMMO/apps/worker/src/sanitization.processor.ts#L15-L49) | **Nhân đôi module xung đột logic**: Có 2 luồng Export tách biệt (`BullMQ /exports` thiếu bảo vệ team/platform/audit vs sync streaming) và 2 luồng Sanitation (`sanitization.processor.ts` chạy 3h sáng check sai độ dài `>60`, đặt `ERROR` thay vì `BLACKLISTED`, xóa sạch cờ `has_cookie`/`has_token` thành `false`, và crash `$strLenCP` nếu username `null`). |
| **BE-11** | HIGH | [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L41-L63), [accounts-checker.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-checker.service.ts#L319-L426) | **Phiên Checker bay màu khi restart & `exportClaimReport` mất dữ liệu**: Trạng thái phiên lưu RAM bị mất khi restart, bị ghi đè chéo nếu 2 người cùng bấm quét; bỏ qua `params.team`; đóng trạng thái `COMPLETED` ngay lúc phát hết lô cuối dù worker chưa check xong; `exportClaimReport` đọc từ `recent_results` vốn bị cắt tối đa `500` dòng (mất toàn bộ lỗi trước đó), bỏ qua `session_id`, không lọc theo `team`, và nếu mảng lỗi trống sẽ xuất nhầm toàn bộ nick `ERROR` lịch sử trong DB. |
| **BE-12** | HIGH | [accounts-sanitation.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-sanitation.service.ts#L68-L194), [backup.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/backup/backup.service.ts#L38-L64) | **Rủi ro OOM & Hỏng vòng lặp Sanitation**: Không có `try/catch` quanh `updateOne` trong vòng lặp cursor (`autoFixByFilter` gãy toàn bộ nếu đụng `E11000`); ghi đè mất toàn bộ `custom_metadata` cũ; cursor không timeout guard; `ensurePreDestructiveSnapshot` load toàn bộ DB vào RAM rồi `zlib.gzipSync()` làm nghẽn event loop. |
| **BE-13** | HIGH | [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L664-L667), [accounts-export.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-export.service.ts#L162-L200) | **Lỗi giải mã không bắt ngoại lệ làm sập trang & hỏng file Excel**: Thiếu `try/catch` quanh `decrypt()` ở `formatAccount` (trừ `session_token`) và `accounts-export.service.ts` — chỉ 1 chuỗi lỗi là HTTP 500 cả trang; `accounts-export.service` thiếu các cột `phone`, `coins`, `health_status`, `tags`. |
| **BE-14** | HIGH | [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L62-L112), [audit.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/audit/audit.service.ts#L60-L103) | **Regex Injection / ReDoS & Sai logic ghép Query**: Người dùng truyền ký tự `[` vào `search` gây `SyntaxError` 500; `delete filter.status` khi lọc `corrupted` phá hủy bộ lọc status; không giới hạn trần `limit` (`?limit=1000000` làm nghẽn RAM); `AuditService` đẩy cả điều kiện `actor` và `platform` vào chung 1 `$or` biến phép `AND` thành `OR`. |
| **BE-15** | HIGH | [scan.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/scan/scan.service.ts#L132-L484), [shopee-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/shopee-drive.service.ts#L120-L551), [tiktok-drive.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/integrations/tiktok-drive.service.ts#L92-L375) | **Lỗi Ingestion File & Google Drive**: Preview offline trả plaintext chưa che mật khẩu; trùng lặp ngay trong cùng 1 file gây `E11000`; file rác lưu vĩnh viễn trong `uploads/` không xóa sau preview/lỗi; đọc `.xls` bằng parser `.xlsx` gây crash; Drive Sync ghi đè `SOLD`/`USED`, giới hạn cứng vùng đọc `A1:Z50000`, `TokTokDrive` xuất XLSX giới hạn `10MB` và lệch `row_number + 1`. |
| **BE-16** | HIGH | [account.parser.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/account.parser.ts#L63-L619), [domain-rules.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/domain-rules.ts#L127-L211) | **Lỗi bóc tách cột nghiêm trọng trong Parser**: `file.includes('tt')` nhận nhầm từ tiếng Việt (`thong_tin`, `dat_don`); `file.includes('xu')` chạy trước TikTok; dòng 412 `includes('máy 1')` xóa mất toàn bộ tài khoản thuộc **Máy 1 và Máy 10–19**; dòng 550 lấy nhầm **Cookie Shopee ghi vào `email_password_enc`** khi cột sau Email là Cookie; dòng 287 biến số `0`/công thức Excel thành chuỗi JSON; kiểm tra `spc_f=` phân biệt hoa thường; `getCorruptedMongoFilter` dùng regex sai với Facebook và chỉ check số 1–4 chữ số. |
| **BE-17** | HIGH | [schemas.ts](file:///d:/sontayweb/toolMMO/packages/shared/src/schemas.ts#L163-L364) | **Thiếu Compound Index nóng & Phình chỉ mục**: Thiếu index trên `createdAt`, `{ platform, status, metadata.team, createdAt }`, `{ platform, status, health_status }`, `{ status, consumption.sold_at }`, `key_hash`. Ngược lại `AccountSchema` ôm tới **18 index** (kèm text index nặng không bao giờ dùng); `history` & `row_errors` không giới hạn `$slice`; thiếu trường `consumption.unit_price`, `metadata.notes`, `ScanBatch.platform`, `AuditLog.platform`. |
| **BE-18** | MEDIUM | [main.ts](file:///d:/sontayweb/toolMMO/apps/api/src/main.ts#L5-L53), [accounts.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts.service.ts#L353-L395), [accounts-sanitation.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/accounts/accounts-sanitation.service.ts#L37-L46), [audit.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/audit/audit.service.ts#L234) | Không có `class-validator` DTO thật nên payload sai kiểu gây 500; CORS mở `*`; `main.ts` in `MONGODB_URI` ra stdout; thứ tự nạp `.env` ngược giữa `main.ts` và `queue.module.ts`; `getCrmStats()` hardcode `5000đ`/nick và cắt top 20 khách / 100 đơn; Sanitation chạy aggregation đếm trùng vốn luôn bằng `0` do đã có Unique Index; `AuditService` đọc sai tên trường `duplicate_rows`; nhiều nơi vẫn hardcode `'SHOPEE'` thay vì dùng `PLATFORM_FALLBACK_DEFAULT`. |

### 2.3. Nhóm Lỗi Frontend & Hợp Đồng API FE ↔ BE (`apps/web`)

| Mã | Mức độ | Vị trí chính xác (File & Dòng) | Mô tả lỗi thực tế & Hậu quả trên UI |
| :--- | :---: | :--- | :--- |
| **FE-01** | CRITICAL | [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L295-L344), [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L439-L455), [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L427-L675), [AccountSanitationView.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/AccountSanitationView.tsx#L352) | **6 endpoint gọi từ FE KHÔNG TỒN TẠI trên BE (404 cứng)**: `POST /accounts/mark-sold` (đúng: `/bulk-sold`), `POST /accounts/mark-used` (đúng: `/bulk-used`), `POST /accounts/lookup-bulk` (làm **toàn bộ Tab Tra Cứu Nhanh chết 100%**), `GET /accounts/duplicates/scan`, `POST /accounts/duplicates/clean`, `POST /accounts/bulk-tag`. |
| **FE-02** | CRITICAL | [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L85-L93), [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L147), [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L961) | **Nhập sai mật khẩu tự F5 mất thông báo lỗi**: API `/auth/login` trả HTTP `401`, nhưng `request()` bắt mọi `401` rồi gọi `window.location.reload()` → người dùng không bao giờ đọc được `loginError`. |
| **FE-03** | CRITICAL | [LiveCheckerModal.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/LiveCheckerModal.tsx#L215-L216), [next.config.ts](file:///d:/sontayweb/toolMMO/apps/web/next.config.ts#L1-L7) | **Nút Xuất Khiếu Nại Shop lỗi kép 404 + 401**: Gọi relative `/api/accounts/checker/export-claim` dù `next.config.ts` không có `rewrites()` (404), và đọc sai khóa `localStorage.getItem('token')` thay vì `'arms_token'` (401). |
| **FE-04** | CRITICAL | [SmartExportDialog.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/SmartExportDialog.tsx#L108-L148), [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L374-L377), [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L510-L512) | **3 nút tải file lỗi 401 Unauthorized**: Mở `<a href>` trực tiếp nên không gửi được Header `Authorization: Bearer` (SmartExport Excel, Backup Download `?token=`, Export Job Download). SmartExport Excel còn bỏ qua `limit` và gọi `bulk-sold` song song gây race-condition. |
| **FE-05** | CRITICAL | [DashboardOverview.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/dashboard/DashboardOverview.tsx#L41-L66), [DashboardOverview.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/dashboard/DashboardOverview.tsx#L190-L195), [SalesChart.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/dashboard/SalesChart.tsx#L19-L28), [PlatformDonut.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/dashboard/PlatformDonut.tsx#L41-L78), [Sidebar.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/layout/Sidebar.tsx#L87) | **Toàn bộ Overview Dashboard hiển thị số `0` và số liệu giả**: Đọc sai đường dẫn JSON (`stats.available` thay vì `stats.by_status.AVAILABLE`, `analytics.platforms` thay vì `analytics.by_platform`, `top_buyers` không tồn tại), bịa tỷ lệ `live = available * 0.85`, và `SalesChart` luôn vẽ mảng tĩnh tháng 8 (`52000 → 58100`, `+14.2%/tháng`). |
| **FE-06** | CRITICAL | [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L158-L1546), [exports.controller.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/exports/exports.controller.ts#L17-L25), [exports.service.ts](file:///d:/sontayweb/toolMMO/apps/api/src/modules/exports/exports.service.ts#L21-L52) | **Tab Xuất File (`exports`) gãy 6 lớp**: Đọc `res.exports` thay vì `res.jobs` (lịch sử luôn trống), đọc sai tên field (`id`, `format`, `total_count`, `created_at`), gửi `'TXT'` hoa nên BE kiểm tra `.startsWith('txt')` trả `false` sinh ra `.xlsx`, bỏ qua checkbox `mark_as_used_after_export`, worker bỏ qua `platform`, link tải 401. |
| **FE-07** | CRITICAL | [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L1716-L1875) | **Tab API Keys Gateway tạo khóa vô hiệu**: Tạo key `arms_live_*` nhưng không có guard nào xác thực header `x-arms-service-key`. |
| **FE-08** | CRITICAL | [CrmDashboardView.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/crm/CrmDashboardView.tsx#L236), [AccountDetailModal.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/AccountDetailModal.tsx#L393-L402) | **CRM "Xem nick" & Chi tiết đơn bán hỏng**: Ấn "Xem nick" tìm theo `sold_to` luôn ra 0 dòng vì `findAll()` không search `consumption.sold_to` và `phone`; `AccountDetailModal` đọc `sales_metadata` nhưng BE lưu ở `consumption` và bỏ sót luôn khi `formatAccount()`. |
| **FE-09** | HIGH | [AccountFilters.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/AccountFilters.tsx#L57-L303), [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L355-L573), [api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts#L217-L261) | Bộ lọc `date_from`, `date_to`, `source_file`, `managed_by`, `team` không được gửi lên BE; gõ Enter trong ô `Machine ID` ghi đè nhầm giá trị vào ô `search`. |
| **FE-10** | HIGH | [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L125-L397), [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L1578-L2007) | **Đua request (Double/Triple Fetch) & Lệch vùng chọn**: Mỗi lần đổi bộ lọc hoặc chuyển tab bắn 2–3 request trùng nhau; đổi trang không xóa `selectedUsernames` nên thao tác hàng loạt bắn nhầm sang các nick ở trang trước đang bị ẩn. |
| **FE-11** | HIGH | [DriveIngressHub.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/ingress/DriveIngressHub.tsx#L34-L574), [page.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/app/page.tsx#L213-L226) | Mất nút kết nối Google Drive OAuth khi ngắt kết nối; poll liên tục mỗi `2.5s` kể cả lúc rảnh; tuyên bố sai về tự tạo snapshot trước sync; spinner kẹt khi lỗi; thiếu `'ingress'` trong `validTabs` nên F5 bị đá về Overview. |
| **FE-12** | HIGH | [BulkActionBar.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/BulkActionBar.tsx#L29), [FarmMatrixView.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/farm/FarmMatrixView.tsx#L21-L42), [LiveCheckerModal.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/accounts/LiveCheckerModal.tsx#L87-L256) | `BulkActionBar` nhận `onBlacklist` nhưng không vẽ nút; `FarmMatrixView` dùng `setTimeout(..., 1200)` giả lập ADB `0` thiết bị; `LiveCheckerModal` kẹt mode `'SELECTED'` khi bỏ tích hết, rò rỉ `setInterval`, ngừng poll Heartbeat khi idle và lọc `"Chỉ LỖI"` thiếu `CAPTCHA`/`FAILED`. |
| **FE-13** | HIGH | [Sidebar.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/layout/Sidebar.tsx#L91-L166), [TopBar.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/layout/TopBar.tsx#L97), [globals.css](file:///d:/sontayweb/toolMMO/apps/web/src/app/globals.css#L1) | **Lệch RBAC FE/BE (bẫy 403)**: Cho `MANAGER` thấy nút Tạo/Xóa User, Restore/Delete Backup, API Keys (`OWNER` only) và cho `MEMBER`/`VIEWER` thấy CRM, Import, Xuất Nhanh. Ngoài ra `globals.css` thiếu `@custom-variant dark` cho Tailwind v4 nên nút đổi Sáng/Tối bị gãy màu. |
| **FE-14** | MEDIUM | `page.tsx`, `AccountDetailModal.tsx`, `AddAccountModal.tsx`, `SystemLogsView.tsx`, `GoogleDriveSyncModal.tsx` | Đăng xuất chỉ xóa `arms_token` không xóa role/team; boot app không gọi `api.me()` kiểm tra token hết hạn; ConfirmDialog thiếu trạng thái `loading` (dễ double-submit); nhãn kéo-thả file không có handler `onDrop`; còn 2 modal thừa chứa bug lặp vô tận và tệp text rác `# VintageRestore...txt` nằm ngay trong `apps/web/src/app/`. |

### 2.4. Nhóm Lỗi Python Shopee Checker & Google Apps Script

| Mã | Mức độ | Vị trí chính xác (File & Dòng) | Mô tả lỗi kỹ thuật & Tác động thực tế |
| :--- | :---: | :--- | :--- |
| **PY-01** | CRITICAL | [shopee_arms_sync.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/shopee_arms_sync.py#L198-L243), [header_refresher.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/checker_engine/header_refresher.py#L89-L130), [requirements.txt](file:///d:/sontayweb/toolMMO/apps/shopee-checker/requirements.txt#L1-L14) | **Pipeline Auto-Heal gãy 5 điểm**: (1) Gặp mã `89`/`1` chạy Playwright xong **không check lại nick đó** mà báo thẳng `CAPTCHA`/`FAILED` lên BE thành `DEAD`; (2) `header_refresher` chèn session mới vào **cuối** `header_pool.json` trong khi worker luôn lấy phần tử **`[0]`**; (3) `base_header` đọc 1 lần đầu batch nên các thread đang chạy không nhận header mới; (4) Không có cooldown nên 4 thread mở 4 Chromium nối tiếp (`asyncio.run` trong worker thread); (5) `requirements.txt` **thiếu `playwright`**, và `header_refresher` lưu cả entry rỗng token vào [header_pool.json](file:///d:/sontayweb/toolMMO/apps/shopee-checker/data/header_pool.json#L18-L34). |
| **PY-02** | CRITICAL | [shopee_arms_sync.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/shopee_arms_sync.py#L251-L274) | **Heartbeat bị block trong vòng lặp chính**: `send_heartbeat()` nằm nối tiếp sau `run_once()`, nên bất kỳ batch nào quá 12 giây hoặc Auto-Heal chạy 30 giây đều làm UI báo Worker mất kết nối. |
| **PY-03** | CRITICAL | [shopee_arms_sync.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/shopee_arms_sync.py#L187-L220), [shopee_api.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/checker_engine/shopee_api.py#L207-L254) | **Bỏ đi Cookie sống & Sai trường Login**: Không gửi `res.cookies` về DB khi nick `LIVE`; gọi API lấy Xu bị thiếu `SPC_F`/`csrftoken` gốc; tài khoản không có email bị gán thẳng username/SĐT vào key JSON `"email"` làm Shopee từ chối login (báo sai pass oan). |
| **PY-04** | HIGH | [shopee_api.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/checker_engine/shopee_api.py#L233-L371), [shopee_arms_sync.py](file:///d:/sontayweb/toolMMO/apps/shopee-checker/shopee_arms_sync.py#L242-L244) | **Sai phát hiện Timeout & Nuốt Exception**: `curl_cffi` ném `"Operation timed out..."` nhưng code kiểm tra `"timeout" in str(e)` → trượt thành `FAILED (-1)`; HTML 403/5xx làm vỡ `resp.json()`; `concurrent.futures.wait()` không gọi `.result()` nên thread chết âm thầm, rò rỉ nick không báo cáo; `report_single()` lỗi mạng không retry; thiếu `ProxyManager` và `RateLimiter`; lệch fingerprint `chrome120` vs `Chrome/151`. |
| **PY-05** | HIGH | `apps/shopee-checker/api_backend/`, `apps/shopee-checker/web_dashboard/`, [docker-compose.yml](file:///d:/sontayweb/toolMMO/apps/shopee-checker/docker-compose.yml) | **Mang nguyên 1 hệ thống FastAPI + Next.js 14 chết & trùng cổng**: Bộ code standalone cũ đi kèm có FastAPI không auth lộ `password_plain`, crash import `outlook_tool.mail_reader`, rò rỉ file tạm `.xlsx`, và app Next.js 14 + docker-compose trùng cổng `3000` và `27017` với ARMS chính. |
| **GAS-01** | CRITICAL/HIGH | [Code.gs](file:///d:/sontayweb/toolMMO/apps-script/Code.gs#L112-L2184) | Gọi endpoint `lookup-bulk` (`:1882`) không tồn tại (`404`); đọc sai key `ARMS_BASE_URL` (`:2125, :2173`) thay vì `ARMS_API_BASE_URL` (`:112`); check status `=== 200` (`:2156`) khi BE trả `201`; gọi `SpreadsheetApp.getUi()` (`:1399`) làm sập trigger chạy ngầm; lệch DTO `by_quality`; check `'spc_f='` phân biệt hoa thường; FastScan quét cả Google Drive cá nhân không giới hạn thời gian. |

### 2.5. Rác Monorepo & Lệch Phiên Bản Thư Viện (MEDIUM)
* **74 tệp theo dõi tại thư mục gốc**: Trong đó có `41` script `.js`, `2` script `.ts`, `1` script `.py`, `6` file `.txt` log/tài khoản, `11` file `.md` rời rạc, `2` file PM2 (`ecosystem.config.js` & `.cjs` đều hardcode đường dẫn Windows), `1` script tunnel hardcode URL ngrok. Nhiều script `.js` kết nối thẳng vào MongoDB production (`arms`), một số trỏ nhầm `arms-v4` hoặc `arms-test-1`.
* **Lệch cấu hình monorepo**: [docker-compose.yml](file:///d:/sontayweb/toolMMO/docker-compose.yml#L29) map Redis cổng `6380:6379` trong khi `.env.example` ghi `6379`; root `package.json` cài Jest 30 / TS 5.3 / `@types/node` 20 trong khi `apps/api` dùng Jest 29 / TS 5.7 / `@types/node` 22; `googleapis` bị cài dư ở root dù không app nào dùng trực tiếp từ đó.

---

## PHẦN 3 — KIẾN TRÚC MỤC TIÊU ARMS V2 ENTERPRISE (MEDALLION DATA WAREHOUSE)

### 3.1. Nguyên Tắc Thiết Kế Cốt Lõi (Tuân Thủ [AGENTS.md](file:///d:/sontayweb/toolMMO/AGENTS.md))
1. **Tách biệt vật lý 2 tầng dữ liệu (`raw_accounts` → `accounts` Core)** + bảng trạng thái phiên bền vững (`checker_sessions`, `worker_heartbeats`): Kho bán hàng Core chỉ tiếp nhận tài sản đã kiểm định đạt chuẩn; toàn bộ rác, hàng trùng nhiều shop, và nick lỗi đòi bảo hành nằm cô lập tại tầng Raw.
2. **Loại bỏ hoàn toàn phần trùng lặp & hạ tầng không cần thiết**: Xóa `apps/worker` (BullMQ/Redis gây treo & lệch cổng) — xử lý Excel/TXT streaming và dọn kho trực tiếp qua service chuẩn hóa trong `apps/api` (có chunking + progress trong MongoDB). Gỡ bỏ toàn bộ app dư (`api_backend/`, `web_dashboard/`, `docker-compose.yml` cũ) bên trong `apps/shopee-checker/`.
3. **1 nguồn chân lý duy nhất (Single Source of Truth)**:
   * 1 bộ `PlatformRules` + `AccountParser` chuẩn xác trong `packages/shared`.
   * 1 luồng Export Streaming chuẩn (chạy qua `fetch -> Blob` kèm Bearer auth).
   * 1 Guard bảo mật thống nhất (JWT dùng `bcryptjs` + Service API Key hash SHA-256 kiểm tra scope thật).
4. **Không bao giờ lưu hoặc trả dữ liệu nhạy cảm bản rõ**: Mật khẩu người dùng băm `bcryptjs`; mật khẩu/cookie/token tài khoản mã hóa AES-256-GCM; xóa bỏ hoàn toàn việc lưu `raw.raw_text` chứa bản rõ đối với dữ liệu đã mã hóa và không bao giờ trả trường `raw` qua DTO người xem.

### 3.2. Sơ Đồ Kiến Trúc Tổng Thể (Medallion Architecture)

```mermaid
flowchart LR
    subgraph Ingress["1. Nguồn Nạp Đa Kênh"]
        I1["136 File .TXT Cục Bộ - data/collected_accounts_txt"]
        I2["Upload Excel / TXT / CSV - Preview trước khi Commit"]
        I3["Google Drive Sync - Shopee / TikTok OAuth2"]
    end

    subgraph Bronze["2. Tầng RAW - Collection raw_accounts"]
        R1["Parser V2 + Chuẩn hóa Platform - Mã hóa AES-256 pass và cookie"]
        R2["Trạng thái: PENDING_CHECK / CHECKING / ERROR_CLAIM / DUPLICATE_IN_CORE / PROMOTED"]
    end

    subgraph Gate["3. Cổng Kiểm Định & Cấp Phát Nguyên Tử"]
        Q1["checker_sessions - MongoDB findOneAndUpdate + lease TTL"]
        Q2["Python Worker V2 apps/shopee-checker - Đa luồng, Heartbeat 5s, Auto-Heal + Retry"]
    end

    subgraph Silver["4. Tầng CORE - Collection accounts"]
        C1["Golden Master Inventory - Unique platform + username_normalized"]
        C2["Vòng đời: AVAILABLE -> SOLD / USED / ERROR / TRASH (Chặn ghi đè SOLD)"]
    end

    subgraph Gold["5. Ứng Dụng & Khai Thác"]
        G1["1-Click Xuất Khiếu Nại Shop - Excel / TXT từ raw_accounts"]
        G2["Smart Export Streaming - Tải Blob kèm Bearer Token"]
        G3["Dashboard & CRM Thật 100% - Doanh thu thực + Truy ngược nguồn"]
    end

    I1 & I2 & I3 --> R1 --> R2
    R2 -->|"Cấp lô nguyên tử"| Q1 -->|"Lease batch"| Q2
    Q2 -->|"Lỗi vĩnh viễn (Code 2 / F02)"| R2
    R2 -->|"Lọc ERROR_CLAIM"| G1
    Q2 -->|"LIVE (Code 0) + Xu + Cookie mới"| C1
    I3 -->|"TikTok / Mail hợp lệ"| C1
    C1 --> C2 --> G2 & G3
```

### 3.3. Luồng Xử Lý Checker Nguyên Tử (Atomic Lease → Auto-Heal & Retry → Promote)

```mermaid
sequenceDiagram
    participant UI as "Web Dashboard (/checker)"
    participant API as "NestJS API (V2)"
    participant DB as "MongoDB (checker_sessions / raw_accounts / accounts)"
    participant PY as "Python Worker V2 (Daemon + Pool)"
    participant SP as "Shopee API + Playwright"

    loop "Mỗi 5s (Daemon Thread riêng biệt)"
        PY->>API: "POST /api/v2/checker/heartbeat (active_threads, mode)"
        API->>DB: "Upsert worker_heartbeats"
    end

    UI->>API: "POST /api/v2/checker/sessions (target_layer: RAW | CORE, mode)"
    API->>DB: "Tạo session RUNNING trong checker_sessions"
    API-->>UI: "Trả session_id"

    loop "Polling lô chưa kiểm tra"
        PY->>API: "POST /api/v2/checker/lease (worker_id, batch_size)"
        API->>DB: "findOneAndUpdate nguyên tử trên PENDING hoặc lease đã hết TTL"
        DB-->>API: "Danh sách nick (giải mã pass trong RAM)"
        API-->>PY: "Batch tài khoản + session_id"

        PY->>SP: "Login (gửi đúng email / phone / username + SPC_F động)"
        alt "Gặp lỗi 89 (Captcha) hoặc 1 (Header Block)"
            PY->>SP: "Auto-Heal Lock (Cooldown 60s) -> Mở Playwright lấy header mới -> Ghi đầu pool"
            PY->>SP: "Tự động Retry lại chính tài khoản vừa gặp 89/1"
        end

        alt "Kết quả LIVE (Code 0)"
            PY->>SP: "Lấy Shopee Xu bằng tập Cookie đầy đủ (merged req + resp)"
            PY->>API: "POST /api/v2/checker/report (LIVE, coins, fresh_cookies)"
            API->>DB: "Promote RAW -> CORE (Chặn ghi đè nếu Core đã SOLD/USED; lưu cookie mới)"
        else "Sai Pass (Code 2) / Khóa F02 (Code 9) / OTP (Code 98)"
            PY->>API: "POST /api/v2/checker/report (status, raw_response)"
            API->>DB: "Giữ ở raw_accounts (ERROR_CLAIM) hoặc giữ nguyên status ở Core"
        else "Lỗi mạng / Timeout sau Retry"
            PY->>API: "POST /api/v2/checker/report (RETRYABLE)"
            API->>DB: "Mở khóa lease để lượt sau kiểm tra lại (tối đa retry_count)"
        end
    end
```

### 3.4. Cấu Trúc Thư Mục Monorepo Mục Tiêu (Sau Khi Dọn Sạch)

```text
d:\sontayweb\toolMMO\
├── apps\
│   ├── api\                         # NestJS Backend duy nhất (REST API + Streaming Export + Drive Sync + Local TXT Importer)
│   ├── web\                         # Next.js App Router V2 (Tách route độc lập, bỏ monolith page.tsx)
│   └── shopee-checker\              # CHỈ giữ đúng Engine + Worker đồng bộ (gỡ bỏ api_backend/, web_dashboard/, docker-compose cũ)
│       ├── checker_engine\
│       ├── data\                    # header_pool.json chuẩn, proxies.txt (gitignore)
│       ├── tests\
│       ├── shopee_arms_sync.py
│       └── requirements.txt         # Bao gồm cả curl_cffi, playwright, loguru, pytest
├── packages\
│   └── shared\                      # Single Source of Truth: Schemas, Domain Rules V2, Parser V2, CryptoService
├── docs\                            # Tài liệu kiến trúc chuẩn
├── data\                            # Gitignored: collected_accounts_txt/, backups/
├── scripts\                         # Tối đa 2-3 script vận hành an toàn (migrate, seed owner); xóa 41 script rác ở root
├── .env.example                     # Đồng bộ chuẩn cổng Redis/Mongo/Keys
└── package.json                     # Đồng bộ phiên bản TS/Jest giữa root và apps/*
```

---

## PHẦN 4 — THIẾT KẾ CƠ SỞ DỮ LIỆU & SCHEMA CHI TIẾT (MONGODB)

Tất cả tên collection tuân thủ quy ước nhất quán và loại bỏ việc lưu thông tin nhạy cảm dạng bản rõ.

### 4.1. Collection `raw_accounts` (Tầng Bronze — Staging & Đối Soát Nhà Cung Cấp)

| Trường | Kiểu dữ liệu | Mô tả & Quy tắc |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Khóa chính bản ghi nhập |
| `batch_id` | `ObjectId` | Tham chiếu tới `ingest_batches._id` |
| `platform` | `String` (Enum) | `SHOPEE` \| `TIKTOK` \| `FACEBOOK` \| `MAIL` \| `OTHER` |
| `username` | `String` | Tên tài khoản gốc đã kiểm duyệt |
| `username_normalized` | `String` | Chuẩn hóa lowercase + bỏ ký tự ẩn |
| `password_enc` | `String` | AES-256-GCM (KHÔNG lưu bản rõ) |
| `cookie_enc` | `String` | AES-256-GCM |
| `token_enc` | `String` | AES-256-GCM |
| `session_token_enc` | `String` | AES-256-GCM |
| `email` | `String` | Email khôi phục (nếu hợp lệ theo RFC) |
| `email_password_enc` | `String` | AES-256-GCM |
| `phone` | `String` | Số điện thoại |
| `machine_id` | `String` | Mã máy (nếu có) |
| `coins` | `Number` | Số xu ban đầu hoặc sau khi check |
| `raw_enc` | `String` | Lưu chuỗi dòng gốc **ĐÃ MÃ HÓA AES-256** (tuyệt đối không lưu bản rõ `raw_text`) |
| `row_hash` | `String` | SHA-256 của dòng gốc đã chuẩn hóa (chống nạp trùng y hệt trong cùng 1 lô) |
| `source` | `Object` | `{ channel: 'LOCAL_TXT' | 'UPLOAD' | 'GDRIVE' | 'API', file_name, sheet_name, row_number, vendor_name, team }` |
| `pipeline_status` | `String` (Enum) | `PENDING_CHECK` \| `CHECKING` \| `LIVE_READY` \| `PROMOTED` \| `ERROR_CLAIM` \| `DUPLICATE_IN_CORE` \| `DUPLICATE_SOLD_IN_CORE` \| `INVALID_TRASH` |
| `lease` | `Object` | `{ session_id, worker_id, leased_at, expires_at }` (phục vụ cấp phát nguyên tử & tự thu hồi khi worker rớt) |
| `retry_count` | `Number` | Số lần thử lại khi gặp lỗi mạng/Captcha (mặc định `0`, tối đa `3`) |
| `check_result` | `Object` | `{ status, error_code, error_msg, checked_at, latency_ms, raw_response }` |
| `core_account_id` | `ObjectId` | Trỏ tới `accounts._id` sau khi đã Promote hoặc đối chiếu trùng ở Core |
| `createdAt`, `updatedAt` | `Date` | Mongoose timestamps |

**Chỉ mục bắt buộc trên `raw_accounts`:**
1. `{ batch_id: 1, row_hash: 1 }` (Unique trong từng batch nạp)
2. `{ pipeline_status: 1, platform: 1, "lease.expires_at": 1, createdAt: 1 }` (Tối ưu tốc độ **Atomic Lease** hàng triệu dòng mà không cần `$nin`)
3. `{ platform: 1, username_normalized: 1 }` (Truy xuất lịch sử đa nhà cung cấp)
4. `{ "source.team": 1, pipeline_status: 1, createdAt: -1 }` (Lọc UI theo team & trang thái)

### 4.2. Collection `accounts` (Tầng Core — Kho Thành Phẩm Đã Kiểm Định)

Giữ tương thích ngược với cấu trúc trường đang phục vụ `57.977` bản ghi hiện hữu, bổ sung truy xuất nguồn và tối ưu xuống còn **8 chỉ mục tinh gọn** (thay cho 18 index phình to ở V1):

| Trường mới / Sửa đổi so với V1 | Kiểu dữ liệu | Mục đích chuẩn doanh nghiệp |
| :--- | :--- | :--- |
| `legacy_unverified` | `Boolean` | Gắn `true` cho các bản ghi cũ trước V2 có `health_status = 'UNKNOWN'` để chặn bán nhầm ở Smart Export trước khi chạy qua Checker |
| `origin_batch_id` | `ObjectId` | Batch đầu tiên đưa nick này vào Core |
| `raw_source_ids` | `[ObjectId]` | Mảng tối đa `20` (`$slice`) trỏ ngược tới các bản ghi nguồn trong `raw_accounts` |
| `promoted_at` | `Date` | Thời điểm kiểm định đạt chuẩn lên Core |
| `raw_enc` | `String` | Thay thế `raw.raw_text` bản rõ bằng dữ liệu đã mã hóa AES-256 |
| `shopee_cookies_enc` | `String` | Lưu JSON cookie sống mới nhất dạng mã hóa (`SPC_EC`, `SPC_ST`, `SPC_F`, `SPC_U`) thu được khi Checker login `LIVE` |
| `consumption.unit_price` | `Number` | Giá bán thực tế từng nick để tính **Doanh thu & Biểu đồ CRM thật 100%** (xóa bỏ con số cứng `5000đ`) |
| `metadata.notes` | `String` | Khai báo tường minh trong Schema (V1 query nhưng quên khai báo) |
| `history` | `[AccountHistory]` | Giới hạn cứng `$push: { history: { $each: [...], $slice: -50 } }` chống chạm trần 16MB BSON |

**Chiến lược 8 Index tinh gọn trên `accounts`:**
1. `{ platform: 1, username_normalized: 1 }` (`unique: true`)
2. `{ platform: 1, status: 1, "metadata.team": 1, createdAt: -1 }` (Phục vụ mọi truy vấn `GET /accounts` có phân trang & sort)
3. `{ platform: 1, status: 1, health_status: 1, legacy_unverified: 1 }` (Phục vụ Re-check Core & Smart Export lọc nick sống)
4. `{ status: 1, "consumption.sold_at": -1 }` (Phục vụ CRM Stats & Biểu đồ Sales Chart 7D/30D/90D thật)
5. `{ "metadata.source_file": 1, status: 1 }`
6. `{ "metadata.source_sheet": 1, status: 1 }`
7. `{ email: 1 }` (`sparse: true`)
8. `{ phone: 1 }` (`sparse: true`)

### 4.3. Các Collection Điều Phối & Quản Trị Còn Lại

| Collection | Mục đích & Thiết kế chuẩn |
| :--- | :--- |
| `checker_sessions` | Thay thế biến RAM `this.session`: lưu `session_code`, `target_layer` (`RAW` \| `CORE`), `mode`, `filter`, `status` (`RUNNING` \| `PAUSED` \| `STOPPED` \| `COMPLETED`), `counters` (atomic `$inc` trong MongoDB: `total`, `checked`, `live`, `wrong_pass`, `banned`, `ivs`, `retryable`, `total_coins`), `owner_username`, `started_at`, `completed_at`. |
| `worker_heartbeats` | Lưu theo `worker_id` (unique): `worker_name`, `active_threads`, `proxies_loaded`, `current_session_id`, `last_seen_at` (dùng để kiểm tra sống/chết trong `< 15s`). |
| `ingest_batches` | Thay `scanbatches` cũ: bổ sung `target_layer`, `platform`, `source_channel`, `row_errors` giới hạn `$slice: 200`. |
| `users` | Lưu `password_hash` băm bằng `bcryptjs` (salt rounds `>= 10`), `role`, `team`, `status` (`ACTIVE` \| `DISABLED`). Tắt hoàn toàn preset backdoor khi `NODE_ENV=production` (hoặc tạo duy nhất 1 lệnh CLI `seed-owner` có đổi mật khẩu lần đầu). |
| `api_keys` | Giữ cấu trúc SHA-256 `key_hash` (`unique: true`), `scopes`, `team`, `expires_at`, `status` và **đấu nối thật vào Guard**. |
| `audit_logs` | Thêm lớp làm sạch tự động (`sanitizeAuditDetails`) loại bỏ mọi key `password`, `cookie`, `token`, `apiKey` trước khi lưu DB; giới hạn quyền đọc chỉ dành cho `OWNER` & `AUDITOR`. |

---

## PHẦN 5 — HỢP ĐỒNG REST API V2 CHUẨN HÓA (UNIFIED CONTRACT)

Tất cả request đều được kiểm tra runtime qua `ValidationPipe` với DTO `class-validator` chặt chẽ (chặn `limit > 200`, escape Regex an toàn bằng `escapeRegExp`, trả về đúng mã HTTP chuẩn).

| Phân hệ | Method & Endpoint | Quyền (`@Roles` / Key) | Input DTO / Hành vi chuẩn hóa | Output / Sửa lỗi từ V1 |
| :--- | :--- | :--- | :--- | :--- |
| **Auth** | `POST /api/auth/login` | Public | `{ username, password }` kiểm tra `bcryptjs` | Login sai trả `401`, FE **không reload trang** trên `/login` |
| **Auth** | `GET /api/auth/me` | JWT | Không tham số | FE gọi khi khởi động để kiểm tra token còn sống trước khi render |
| **Raw & Local TXT** | `POST /api/raw/local-txt/scan` | `OWNER`, `MANAGER` | `{ dir_path, platform_override?, deduplicate_sha256 }` | Đọc thử thư mục `data/collected_accounts_txt` (Preview Mới/Trùng/Rác, không lộ pass bản rõ) |
| **Raw & Local TXT** | `POST /api/raw/local-txt/commit` | `OWNER`, `MANAGER` | `{ files[], platform_mode }` | Nạp hàng loạt các file `.txt` đã chọn vào `raw_accounts` theo chunk 1.000 dòng |
| **Raw & Upload** | `POST /api/raw/upload` | `OWNER`, `MANAGER` | `multipart/form-data` (`file`, `mode: preview \| commit`, `platform`) | Giới hạn dung lượng Multer, tự xóa file tạm trong `uploads/` bằng `finally`, chống trùng nội bộ file |
| **Raw** | `GET /api/raw/accounts` | `OWNER`, `MANAGER`, `MEMBER` | `batch_id`, `platform`, `pipeline_status`, `search`, `limit <= 200`, `skip` | Cô lập team cho `MEMBER`, che thông tin nhạy cảm theo role |
| **Core** | `GET /api/accounts` | JWT (mọi role) | `platform`, `status`, `health_status`, `data_quality`, `date_from`, `date_to`, `search`, `limit <= 200` | Bắt buộc có filter `platform`; `search` tìm được cả **`phone`** và **`consumption.sold_to`** |
| **Core** | `POST /api/accounts/lookup-bulk` | `OWNER`, `MANAGER`, `MEMBER` | `{ platform?, identifiers[] }` | **Khôi phục thật Tab Tra Cứu Nhanh** đang chết `404` |
| **Core** | `POST /api/accounts/bulk-sold`<br>`POST /api/accounts/bulk-used`<br>`POST /api/accounts/bulk-blacklist`<br>`POST /api/accounts/bulk-tag` | `OWNER`, `MANAGER` (`MEMBER` tùy cấu hình) | Bắt buộc `{ platform, usernames[], ... }` | Sửa triệt để lỗi thiếu `platform` & 2 route sai tên ở V1; hỗ trợ chọn lọc phạm vi theo trang |
| **Core Export** | `POST /api/accounts/export` | `OWNER`, `MANAGER` | `{ platform, status, health_status, quantity?, template_pattern, format: XLSX \| TXT, mark_as_sold?, sold_to?, unit_price? }` | **Hợp nhất 1 luồng Export duy nhất**, nhận Bearer Header trả thẳng Blob (hết 401), hỗ trợ `quantity` (limit), thực hiện `bulk-sold` **sau khi** tạo file xong trong cùng giao dịch an toàn |
| **Checker** | `POST /api/checker/sessions`<br>`POST /api/checker/sessions/:id/stop`<br>`GET /api/checker/sessions/:id` | `OWNER`, `MANAGER`, `MEMBER` | `{ target_layer: 'RAW' \| 'CORE', mode, usernames?, filter? }` | Phiên lưu MongoDB; loại trừ mặc định `SOLD`/`USED`/`TRASH`; phân trang `recent_results` |
| **Checker Worker** | `POST /api/checker/heartbeat`<br>`POST /api/checker/lease`<br>`POST /api/checker/report` | Service Key (`CHECKER_WORKER`) hoặc Master API Key | `lease`: `{ worker_id, batch_size }` (`findOneAndUpdate` nguyên tử)<br>`report`: `{ session_id, raw_id?, status, error_code, coins?, fresh_cookies?, raw_response }` | Xóa bỏ bom `$nin`, xử lý Promote `RAW → CORE` + cập nhật `shopee_cookies_enc`, tách `RETRYABLE` khỏi `ERROR_CLAIM` |
| **Claim Export** | `POST /api/checker/claim-export` | `OWNER`, `MANAGER` | `{ session_id?, batch_id?, format: XLSX \| TXT }` | Truy vấn trực tiếp `raw_accounts` theo `pipeline_status = ERROR_CLAIM` (không còn bị cắt 500 dòng RAM), phân quyền theo team, trả file Blob |
| **Sanitation** | `GET /api/sanitation/stats`<br>`POST /api/sanitation/auto-fix`<br>`POST /api/sanitation/clean` | `OWNER` (`MANAGER` cho `auto-fix`) | `{ platform, include_inactive? }` | `auto-fix` tuyệt đối bảo vệ `SOLD`/`USED`; `clean` (Hard Delete) chỉ cho `OWNER` và bắt buộc snapshot streaming |
| **Dashboard & CRM** | `GET /api/analytics/overview`<br>`GET /api/analytics/crm` | JWT (`OWNER`/`MANAGER` cho CRM) | `period: 7d \| 30d \| 90d` | Tính thật 100% từ DB (`by_status`, `by_platform`, `by_health`, `sales_series` theo `consumption.sold_at`, doanh thu thật theo `unit_price`) |
| **Drive Sync** | `GET /api/integrations/drive/auth-url`<br>`GET /api/integrations/drive/callback`<br>`POST /api/integrations/drive/sync` | `OWNER`, `MANAGER` | Đủ vòng OAuth callback và nút Connect trên UI | Toàn bộ nick hút từ Drive đổ vào `raw_accounts`, có khóa loại trừ từ `"farm"` đồng bộ giữa Shopee & TikTok |
| **Admin** | `/api/users`, `/api/teams`, `/api/api-keys`, `/api/audit-logs`, `/api/backups` | Chuẩn hóa `@Roles('OWNER')` cho các tác vụ nhạy cảm | `ApiKeys` có scope thật; `Backup` tải qua Blob Bearer Header & restore bỏ `_id` lọc theo `{ platform, username_normalized }` | Khớp 100% giữa menu hiển thị trên FE và Guard trên BE |

---

## PHẦN 6 — THIẾT KẾ PYTHON SHOPEE CHECKER V2 (`apps/shopee-checker`)

### 6.1. Giải Quyết Triệt Để Toàn Bộ Lỗi Đã Phát Hiện Ở V1

1. **Tách Luồng Heartbeat Riêng Biệt (Daemon Thread)**:
   * Khởi chạy `threading.Thread(target=self._heartbeat_loop, daemon=True)` gửi ping mỗi **5 giây** (kèm `active_threads`, `current_session_id`, `proxies_count`).
   * Đảm bảo dù batch chính đang chạy hoặc Auto-Heal mở trình duyệt mất 30 giây, đèn báo trên Web Dashboard vẫn giữ màu xanh **Trực Chiến** chính xác.
2. **Cơ Chế Auto-Heal Chống Thundering Herd + Tự Retry**:
   * Dùng mẫu **Double-Checked Locking** kết hợp `self._last_heal_at` (cooldown **60 giây**) và `self._heal_version`: khi 4 luồng cùng gặp mã `89`/`1`, chỉ **đúng 1 luồng** thực thi làm mới session; 3 luồng còn lại chờ xong lock thấy `_heal_version` đã tăng thì lấy ngay header mới, không bao giờ mở 4 Chromium liên tiếp.
   * Chạy Playwright refresh trong **tiến trình riêng biệt (`subprocess`) hoặc 1 event loop cô lập**, luôn đóng `browser.close()` trong `finally`, chỉ lưu vào `header_pool.json` khi thu đủ `x_sap_sec` và `af_ac_enc_sz_token` khác rỗng.
   * Ghi file `header_pool.json` theo nguyên tắc **ghi đè nguyên tử (`os.replace`)** và chèn session mới nhất lên **vị trí `[0]`** (hoặc xoay tua chỉ mục hợp lệ trong `HeaderPoolManager.get_next()`).
   * **Tự động Retry tối đa 1 lần** với header mới ngay sau khi Auto-Heal thành công trước khi kết luận tài khoản lỗi.
3. **Định Tuyến Chính Xác Định Danh Đăng Nhập (`email` vs `phone` vs `username`)**:
   * Nếu chuỗi định danh chứa `@` → gửi key JSON `"email"`.
   * Nếu chỉ gồm số (SĐT `84...`/`0...`) → gửi key `"phone"`.
   * Còn lại → gửi key `"username"`. Loại bỏ hoàn toàn lỗi Shopee từ chối login do nhét username vào `"email"`.
4. **Gộp Cookie Đầy Đủ & Đồng Bộ Cookie Sống Về Kho Core**:
   * Trộn `merged_cookies = {**req_cookies, **resp.cookies}` để gọi `get_user_coins_summary_sync` (đảm bảo luôn có `SPC_F`, `csrftoken`, `SPC_EC`, `SPC_ST`), kiểm tra `coin_json.get("error") == 0` trước khi đọc Xu.
   * Khi login `LIVE`, trích xuất chuỗi cookie sống (`SPC_EC=...; SPC_ST=...; SPC_F=...`) gửi kèm trong payload `/api/checker/report` để Backend mã hóa lưu vào `accounts.shopee_cookies_enc` + `cookie_enc`.
5. **Tích Hợp Đầy Đủ `ProxyManager`, `RateLimiter` & Quản Lý Lỗi Thread**:
   * Sửa `ProxyManager`: thêm `threading.Lock()`, hỗ trợ đúng proxy `ip:port:user:pass`, kiểm tra `resp.status_code == 200` khi xoay IP, chỉ cập nhật timestamp sau khi xoay thành công.
   * Sửa `RateLimiter`: dùng `time.monotonic()` thay cho `time.time()`.
   * Dùng `concurrent.futures.as_completed(futures)` và gọi `fut.result()` cho mọi task để bắt 100% ngoại lệ (không làm kẹt nick ở trạng thái `CHECKING`).
   * Bổ sung `report_single()` cơ chế thử lại **3 lần (exponential backoff)** nếu API Backend tạm ngắt kết nối.
   * Sửa nhận diện timeout (`"timed out" in msg or "timeout" in msg`), kiểm tra HTTP status trước `resp.json()`, bổ sung `playwright` vào [requirements.txt](file:///d:/sontayweb/toolMMO/apps/shopee-checker/requirements.txt).

### 6.2. Bảng Phân Loại Mã Lỗi Shopee V2 (`checker_engine/shopee_api.py` → Backend)

| Mã HTTP / Mã Shopee | Phân loại Worker | Hành động tại Backend & Đích lưu |
| :--- | :--- | :--- |
| `error == 0` | `LIVE` | Gửi kèm `coins` + `fresh_cookies` → **Promote `RAW → CORE`** (`AVAILABLE` / `LIVE`) |
| `error == 2` | `WRONG_PASS` | Lỗi vĩnh viễn → Giữ tại `raw_accounts` với `ERROR_CLAIM` (`WRONG_PASS`), sẵn sàng Xuất Khiếu Nại |
| `error == 9` hoặc chứa `f02` | `BANNED` | Lỗi vĩnh viễn → Giữ tại `raw_accounts` với `ERROR_CLAIM` (`BANNED_F02`), lưu nguyên văn JSON Shopee |
| `error == 98` | `IVS_VERIFY` | Đúng pass, vướng OTP Mail → Đánh dấu `ERROR_CLAIM` / `IVS_PENDING` (riêng 1 nhóm không gộp nhầm die pass) |
| `error == 25` | `RISK_ABNORMAL` | Cảnh báo bất thường Shopee → Gắn rõ `RISK_CODE_25` trong `ERROR_CLAIM` (hiện đầy đủ chi tiết) |
| `error == 89` hoặc `error == 1` | `CAPTCHA` / `HEADER_BLOCK` | Kích hoạt **Auto-Heal + Retry tại chỗ**. Nếu vẫn lỗi sau retry → báo `RETRYABLE` (mở lease cho lượt sau/proxy khác, **không đánh `DEAD`**) |
| HTTP `429` / HTTP `403` / `5xx` | `RATE_LIMIT` / `HTTP_ERROR` | Xoay proxy, ngủ backoff; báo `RETRYABLE` nếu vượt số lần thử trong batch |
| Lỗi `timed out` / Mất mạng | `TIMEOUT` | Báo `RETRYABLE` → Mở khóa lease (khi `retry_count >= 3` mới chuyển `FAILED_NETWORK`) |

---

## PHẦN 7 — THIẾT KẾ FRONTEND NEXT.JS APP ROUTER V2 (`apps/web`)

### 7.1. Kiến Trúc Tách Route Độc Lập (Xóa Monolith `page.tsx` 2.013 Dòng)

Thay thế file `apps/web/src/app/page.tsx` dài `2.013` dòng bằng cấu trúc App Router chuẩn Next.js với Auth Guard dùng chung:

| Đường dẫn URL | Chức năng chính | Quyền hiển thị trên Sidebar |
| :--- | :--- | :--- |
| `/login` | Đăng nhập sạch (`api.login`), xử lý lỗi 401 tại chỗ không reload trang | Public |
| `/overview` | Dashboard tổng quan: **100% KPI thật**, Donut thật (`by_platform` + `by_health`), Sales Chart 7D/30D/90D từ `consumption.sold_at`, Top Buyer thật | Mọi role đã đăng nhập |
| `/raw` | **Kho Raw (Staging)**: Đọc/nạp 136 file `.txt` cục bộ, Upload file Excel/TXT, xem `PENDING_CHECK`, `ERROR_CLAIM`, `DUPLICATE_IN_CORE`, nút 1-Click Xuất Khiếu Nại Shop | `OWNER`, `MANAGER`, `MEMBER` |
| `/core` | **Kho Core (Thành phẩm)**: Quản lý tài sản đã Verify (`AVAILABLE`, `SOLD`, `USED`, `TRASH`), lọc đủ `date_from`/`date_to`/`phone`/`team`, xóa vùng chọn khi chuyển trang/filter, nút **Smart Export** tải Blob an toàn | Mọi role (ẩn nút mutating/export với `VIEWER`/`AUDITOR`) |
| `/checker` | Trung tâm điều hành **Shopee Live Checker** (hỗ trợ lọc trên Kho Raw hoặc Re-check Kho Core), Đèn báo Worker thực tế, luồng Streaming | `OWNER`, `MANAGER`, `MEMBER` |
| `/lookup` | **Tra Cứu Nhanh Hàng Loạt** (`/accounts/lookup-bulk` hoạt động thật trên cả Raw & Core) | `OWNER`, `MANAGER`, `MEMBER` |
| `/sanitation` | Làm sạch & Cứu hộ dữ liệu lỗi cấu trúc (bảo vệ tuyệt đối `SOLD`/`USED`) | `OWNER`, `MANAGER` |
| `/ingress` | Đồng bộ Google Drive (bổ sung nút **Kết nối OAuth**, chỉ poll `2.5s` khi đang `SYNCING`, tự động hiện tiến độ thật) | `OWNER`, `MANAGER` |
| `/crm` | Doanh thu thật theo `unit_price`, Top khách hàng, drill-down **"Xem nick"** tìm đúng `consumption.sold_to` | `OWNER`, `MANAGER` |
| `/settings/users`<br>`/settings/api-keys`<br>`/settings/backups`<br>`/settings/logs` | Quản lý User/Team RBAC (đồng bộ `/teams`), API Keys thật (`arms_live_*`), Sao lưu/Khôi phục qua Blob, Nhật ký Audit Logs | Khớp 100% với `@Roles` BE (`OWNER` cho User/Key/Backup) |

### 7.2. Chuẩn Hóa Kỹ Thuật Frontend V2
* **1 API Client duy nhất ([lib/api.ts](file:///d:/sontayweb/toolMMO/apps/web/src/lib/api.ts))**:
  * Tạo hàm dùng chung `downloadBlob(path, options, filename)` xử lý tải mọi file `.xlsx`/`.txt`/`.json.gz` qua `fetch` có `Authorization: Bearer` (loại bỏ hoàn toàn `<a href>` bị `401`).
  * Xóa toàn bộ `fetch()` rời rạc trong component; thống nhất 1 khóa `arms_token`; cấu hình proxy/rewrites hoặc luôn đi qua `BASE_URL`.
  * Nếu HTTP `401` xảy ra khi đang ở `/login` → ném lỗi hiển thị UI; chỉ xóa storage & điều hướng về `/login` khi phiên đang đăng nhập bị hết hạn.
* **Khởi động an toàn**: Khi mở app, nếu có `arms_token`, gọi `api.me()` trước khi render dashboard để tránh màn hình nháy rồi bị văng. Khi Logout, xóa đủ `token`, `role`, `team`, `display_name`.
* **Sửa Dark/Light Mode Tailwind v4**: Thêm `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));` ngay đầu [globals.css](file:///d:/sontayweb/toolMMO/apps/web/src/app/globals.css).
* **Loại bỏ thành phần giả & rác**: Gỡ bỏ [FarmMatrixView.tsx](file:///d:/sontayweb/toolMMO/apps/web/src/components/farm/FarmMatrixView.tsx) (cho tới khi có backend ADB thật), xóa `GoogleDriveSyncModal.tsx`, `TikTokDriveSyncModal.tsx`, và xóa tệp text rác `# VintageRestore - Restore Old and Damag.txt` trong `apps/web/src/app/`.

---

## PHẦN 8 — BẢO MẬT, DỌN SẠCH GIT & DI TRÚ DỮ LIỆU KHÔNG MẤT MÁT (ZERO DATA LOSS)

### 8.1. Checklist Xoay Đổi Bí Mật Khẩn Cấp (Secret Rotation)
Do `ARMS_API_KEY`, `JWT_SECRET` và hơn `32.000` dòng tài khoản đã từng xuất hiện trong lịch sử commit của repo `sontayweb/Tool-MMO`:
1. Kiểm tra trạng thái repo trên GitHub (**Private** hay **Public**). Nếu từng để **Public**, bắt buộc chạy `git filter-repo` dọn sạch lịch sử và force-push, đồng thời coi toàn bộ khóa cũ đã lộ.
2. Sinh mới `ARMS_API_KEY` (64 hex chars), `JWT_SECRET` (64 hex chars), và đánh giá lại `ENCRYPTION_KEY` (lưu ý: nếu đổi `ENCRYPTION_KEY`, phải chạy script giải mã bằng khóa cũ rồi mã hóa lại bằng khóa mới trên DB backup trước!).
3. Thu hồi và tạo lại OAuth Client Secret trên Google Cloud Console nếu tệp `client_secret_*.json` từng chia sẻ ra ngoài, chuyển cấu hình sang biến môi trường.
4. Xóa bỏ hoàn toàn preset backdoor (`owner / <REDACTED_DEFAULT_PASS>`); tạo tài khoản quản trị thật trong collection `users` với mật khẩu mạnh băm `bcryptjs`.

### 8.2. Dọn Sạch Rác Thư Mục Gốc
Di chuyển/xóa khỏi Git theo danh sách kiểm toán:
* Xóa toàn bộ **41 script `.js`**, **2 script `.ts`**, **1 script `.py`**, **6 file `.txt` log/tài khoản** (`DANH_SACH_TAI_KHOAN_LOI.txt`, `audit_corrupted_accounts.txt`...), **file Excel 20.5MB** (`700 Acc tiktok 4.2026.xlsx`), **JSON mẫu tài khoản** (`tiktok_analysis_data.json`, `storage_test.json`), **11 file `.md` rời rạc** (chỉ giữ lại `README.md`, `AGENTS.md` và thư mục `docs/` chuẩn hóa).
* Hợp nhất 1 file PM2 duy nhất không chứa bí mật và dùng đường dẫn tương đối (`ecosystem.config.cjs`).

### 8.3. Chiến Lược Di Trú An Toàn 57.977 Bản Ghi Hiện Có (Tuân Thủ [Rule 1](file:///d:/sontayweb/toolMMO/AGENTS.md) & [Rule 2](file:///d:/sontayweb/toolMMO/AGENTS.md))

| Giai đoạn di trú | Thao tác thực tế | Đảm bảo an toàn |
| :--- | :--- | :--- |
| **Bước 0 — Backup Toàn Phần** | Chạy `mongodump --db arms` + tạo snapshot `.json.gz` lưu ra ngoài thư mục Git trước khi đụng bất kỳ collection nào. | Không bao giờ dùng `dropDatabase`, `drop`, `deleteMany`. |
| **Bước 1 — Thử Nghiệm Cô Lập** | Nạp bản dump vào database test riêng biệt `arms_test` (Rule 2) để chạy toàn bộ script di trú & bộ test V2 trước. | Không chạm vào `arms` production cho tới khi `arms_test` pass 100%. |
| **Bước 2 — Xử Lý `57.977` Bản Ghi Cũ** | Toàn bộ `57.977` bản ghi đang ở `arms.accounts` được giữ nguyên vẹn; chỉ chạy cập nhật an toàn gắn `legacy_unverified: true` cho các nick đang có `health_status: 'UNKNOWN'` (hoặc sao chép bản chưa check sang `raw_accounts` nếu bạn chọn tách hẳn). | Nick đang `LIVE` / `SOLD` / `USED` được giữ nguyên tại Core; không bị mất `history`, `metadata`, hay `password_enc`. |
| **Bước 3 — Nạp `136` File `.txt` Đã Gom** | Dùng tính năng **Local TXT Importer V2** chạy chế độ `preview` trước trên [data/collected_accounts_txt](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt) (`125` Shopee, `8` TikTok, `3` chưa gắn nhãn sau khi bạn xác nhận nền tảng), đối chiếu chéo với `accounts` Core (không đụng nick đã `SOLD`), rồi `commit` vào `raw_accounts`. | Bảo toàn `100%` file gốc, chống nạp trùng qua SHA-256 & `row_hash`. |

---

## PHẦN 9 — LỘ TRÌNH THỰC THI 6 PHA & TIÊU CHÍ NGHIỆM THU (DoD)

| Pha | Nội dung triển khai chi tiết | Tiêu chí nghiệm thu (Definition of Done) |
| :--- | :--- | :--- |
| **Pha 0: Bảo mật, Dọn Repo & Khóa Bí Mật** | - Xoay đổi `ARMS_API_KEY`, `JWT_SECRET`, tạo `.env` chuẩn.<br>- Dọn 74 file rác & data nhạy cảm khỏi root; xóa `apps/worker` & phần app trùng lặp trong `apps/shopee-checker`.<br>- Chạy `mongodump` backup DB `arms` và dựng DB test `arms_test`. | - `git status` sạch, `0` bí mật trong code.<br>- Xác nhận có bản backup đầy đủ trước mọi sửa đổi.<br>- Đồng bộ xong version TS/Jest trên `package.json`. |
| **Pha 1: Tầng Shared V2 & Schemas MongoDB** | - Sửa triệt để `AccountParser`, `UsernameNormalizer`, `PlatformRules` (fix Máy 1/10–19, `email_password`, `tt`, uppercase `SPC_F=`, số STT).<br>- Khai báo `RawAccountSchema`, `CheckerSessionSchema`, `WorkerHeartbeatSchema`, tối ưu `8` index trên `AccountSchema`. | - Bộ Unit Test cho Parser & Domain Rules đạt `100% PASS` trên toàn bộ mẫu biên thực tế (bao gồm mẫu các file `.txt` Shopee/TikTok). |
| **Pha 2: Backend NestJS V2 (Auth, Raw, Core, Export, Checker)** | - Băm mật khẩu `bcryptjs`, tắt backdoor cứng, đấu nối `ApiKeysService` vào Guard, sửa `AuditLog` scrubber.<br>- Xây `RawAccountsModule` + `LocalTxtImporter`, sửa 8 hàm thiếu `platform`, sửa 3 lỗi Path Conflict Code 40, hoàn thiện `AccountsCheckerService` dùng DB `checker_sessions` + Atomic Lease + Promote `RAW → CORE` + lưu `shopee_cookies_enc`.<br>- Xây 1 luồng Export Blob Streaming chuẩn và 1 luồng `SanitationService` an toàn. | - Không còn bất kỳ truy vấn nào thiếu `platform` hay chứa regex chưa escape.<br>- Bộ Test tích hợp chạy trên `arms_test` pass `100%` tất cả luồng CRUD, Export, Backup/Restore, Promote, Claim Export. |
| **Pha 3: Python Shopee Checker V2** | - Tách daemon Heartbeat `5s`, Auto-Heal cooldown `60s` + tự retry, sửa mapping `email`/`phone`/`username`, gộp full cookie lấy Xu & gửi `fresh_cookies` về BE, bổ sung `ProxyManager` + `RateLimiter` + retry `report_single`, cập nhật `requirements.txt`. | - Bộ Pytest trên môi trường mock & thực tế đạt `100% PASS`.<br>- Chạy thực tế kiểm thử trên lô nhỏ thấy: Auto-Heal xong tự retry thành công, cookie mới lưu về DB, đèn Web luôn sáng xanh. |
| **Pha 4: Frontend Next.js App Router V2** | - Chia module route (`/overview`, `/raw`, `/core`, `/checker`, `/lookup`, `/sanitation`, `/ingress`, `/crm`, `/settings/*`), xóa `page.tsx` monolith.<br>- Chuẩn hóa `downloadBlob()`, sửa `globals.css` Tailwind v4, dựng lại 100% biểu đồ & KPI thật, đồng bộ RBAC UI với BE. | - `npm --prefix apps/web run build` đạt `0` lỗi TypeScript.<br>- Kiểm thử trình duyệt E2E trên toàn bộ route: **0 lỗi `404`**, **0 lỗi `401`** khi tải file, Dark/Light mode hoạt động chuẩn. |
| **Pha 5: Di Trú Dữ Liệu, Nạp 136 File TXT & Nghiệm Thu Toàn Hệ Thống** | - Chạy di trú an toàn gắn nhãn dữ liệu `57.977` bản ghi.<br>- Preview → Commit **136 file `.txt`** vào `raw_accounts` và chạy Checker lọc `LIVE → CORE` + `Xuất Khiếu Nại Shop`. | - Đối soát số lượng DB trước và sau di trú **khớp 100% không mất 1 bản ghi**.<br>- Toàn bộ chu trình từ nạp `.txt` → `raw_accounts` → Shopee Checker → `accounts` Core → Smart Export bán hàng chạy trơn tru end-to-end. |

---

## PHẦN 10 — BẢNG CHỐT QUYẾT ĐỊNH TRƯỚC KHI KHỞI CÔNG

Trước khi thực hiện bước sửa code hoặc dọn thư mục nào (tuân thủ [Rule 3](file:///d:/sontayweb/toolMMO/AGENTS.md)), bạn vui lòng xác nhận **4 quyết định** sau:

| STT | Hạng mục cần bạn chốt | Phương án đề xuất chuẩn | Ghi chú lựa chọn của bạn |
| :---: | :--- | :--- | :--- |
| **1** | **Tách vật lý `raw_accounts` → `accounts` (Core)** và **xây sạch ARMS V2** | Đồng ý làm theo bản thiết kế Phần 3–9 (giữ nguyên toàn bộ `57.977` bản ghi DB gốc & `136` file `.txt`) | *(Chốt / Điều chỉnh)* |
| **2** | **Cách xử lý `43.284` nick Shopee `AVAILABLE/UNKNOWN` cũ trong DB** | **Phương án A (An toàn nhất)**: Giữ nguyên trong `accounts`, đánh dấu `legacy_unverified: true` (khóa không cho Smart Export bán cho tới khi chạy Checker qua `LIVE`).<br>**Phương án B**: Backup xong tách hết `UNKNOWN` cũ sang `raw_accounts` để bảng `accounts` chỉ còn hàng đã verify. | *(Chọn A hay B)* |
| **3** | **Phạm vi phân hệ trong V2** | Giữ & làm chuẩn: `Overview`, `Kho Raw (+ Local TXT)`, `Kho Core`, `Shopee Checker`, `Tra Cứu Nhanh`, `Sanitation`, `Drive Sync`, `CRM & Smart Export`, `Quản trị (User/API Key/Backup/Logs)`.<br>- **Google Apps Script (`Code.gs`)**: Bạn còn dùng song song với Drive Sync trên Web không để tôi sửa luôn cho khớp V2?<br>- **Farm Matrix**: Xóa hẳn khỏi UI hay giữ dạng module chờ phát triển sau? | *(Xác nhận giúp `Code.gs` & `Farm Matrix`)* |
| **4** | **Trạng thái GitHub Repo & `3` file chưa gắn nhãn** | - Repo `sontayweb/Tool-MMO` đang **Private** hay **Public**? (Nếu Public cần dọn lịch sử Git).<br>- 3 file trong [chua_gan_nhan](file:///d:/sontayweb/toolMMO/data/collected_accounts_txt/chua_gan_nhan) (`700.txt`, `100 acc.txt`, `New Text Document.txt`) thuộc nền tảng nào (`SHOPEE` hay `TIKTOK`) để nạp đúng kho? | *(Xác nhận trước Pha 5)* |
