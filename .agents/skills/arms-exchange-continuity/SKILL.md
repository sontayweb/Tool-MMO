---
name: arms-exchange-continuity
description: Chuyên gia kiến trúc Sở Giao Dịch Tài Nguyên Số (MXV Exchange Mindset), quản trị lộ trình dài hạn ARMS Enterprise, khôi phục ngữ cảnh tức thì (Zero-Context-Loss) và kiểm soát Medallion DWH (raw_accounts -> accounts Core).
---

# ARMS Enterprise — Exchange Architecture & Continuity Skill

Khi người dùng yêu cầu tiếp tục phát triển dự án, rà soát lộ trình, bàn giao hoặc xây dựng phân hệ mới trên **`arms-enterprise`**, bạn BẮT BUỘC thực hiện theo quy trình chuẩn sau:

## 1. Quy trình Khôi phục Ngữ cảnh Tức thì (5-Minute Resume Protocol)
Trước khi viết code hoặc đề xuất giải pháp, hãy đọc 3 tệp Sổ cái Kiến trúc:
1. `d:\sontayweb\arms-platform\AGENTS.md` (14 Quy tắc Vàng vận hành hệ thống).
2. `d:\sontayweb\arms-platform\docs\ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md` (Cẩm nang Kiến trúc Tổng thể theo tư duy Sở Giao Dịch Hàng Hóa MXV & Hội đồng 5 Chuyên gia).
3. `d:\sontayweb\arms-platform\docs\ARMS_LONG_TERM_ROADMAP_BACKLOG.csv` (Sổ cái Backlog 20 Epic `ARMS-E01` -> `ARMS-E20`).

## 2. Các Bất biến Kiến trúc (Architectural Invariants)
1. **Medallion Data Warehouse (`RAW` -> `CORE`)**:
   - Mọi dữ liệu thô nạp từ file `.txt`, Excel, Google Drive phải được băm `row_hash` (SHA-256) lưu vào `raw_accounts` (`pipeline_status: 'PENDING_CHECK' | 'PROMOTED' | 'ERROR_CLAIM'`) và mã hóa AES-256-GCM.
   - Khi tài khoản Shopee qua kiểm định `LIVE` (`error_code === 0`), cập nhật `data_layer: 'CORE'`, `legacy_unverified: false`, `promoted_at` và lưu `fresh_cookies` vào `cookie_enc` & `shopee_cookies_enc`.
2. **Chống Bán Trùng Tuyệt Đối (Anti-Double-Spend Lock)**:
   - Mọi lệnh `updateOne` / `bulkWrite` trong `ScanService`, `AccountsService.ingestAccounts`, `AccountsSanitationService.autoFixCorrupted` và `AccountsCheckerService.reportSingleResult` đều phải có điều kiện bảo vệ `status: { $nin: ['SOLD', 'USED'] }`.
   - Khóa định danh luôn là cặp `{ platform, username_normalized }`.
3. **Chống Chết Oan Hàng Loạt (Circuit Breaker)**:
   - Mã lỗi tạm thời của Shopee (`89` Captcha, `429` Rate Limit, `-1` Timeout) phải được gán `health_status: 'SOFT_DEAD'` (giữ nguyên `status: 'AVAILABLE'`) và nhả khỏi `leased_usernames` để Worker retry sau khi chạy Playwright Auto-Heal.
4. **Kỷ luật Thư mục Sạch**:
   - Thư mục gốc `d:\sontayweb\arms-platform\` chỉ giữ đúng 8 file cốt lõi (`.env`, `.gitignore`, `AGENTS.md`, `README.md`, `ecosystem.config.js`, `package.json`, `package-lock.json`, `tsconfig.json`).
   - `apps/shopee-checker/` là trung tâm Worker & CLI V2.5 (`arms_cli.py`, `shopee_arms_sync.py`, `batch_mail_harvest.py`, `cookie_keepalive.py`, `mail_health_checker.py`, `tiktok_health_checker.py`, `checker_engine/`, `data/`, `tests/`).

## 3. Cổng Kiểm Chứng Bắt Buộc Sau Khi Sửa Code (Verification Gates)
Trước khi bàn giao bất kỳ tính năng nào, chạy kiểm chứng trên DB cô lập (`*_test`) và kiểm tra chỉ đọc hệ sinh thái:
- `npm --workspace=@arms/shared test`
- `node --test apps/api/test/accounts-checker.unit.spec.mjs`
- `node --test apps/api/test/dwh-pipeline-e2e.spec.mjs`
- `node --test apps/api/test/full-system-audit.e2e.spec.mjs`
- `node --test apps/api/test/http-api-full.e2e.spec.mjs`
- `python -m pytest apps/shopee-checker/tests/`
- `python scripts/ops/ecosystem_health_check.py`
- Và cập nhật cột `Trang_Thai` trong `docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv` khi hoàn tất một Epic.
