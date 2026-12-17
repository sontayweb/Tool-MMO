# ARMS Enterprise (`arms-enterprise` v4.0 — Full Exchange Platform · 20/20 Epics)
**Multi-Platform Account Resource Warehouse, Live-Checkers, Outlook OAuth2 Vault, Boxphone Farm, Vendor PnL, KMS Envelope Encryption & Atomic Exchange API (Shopee, TikTok, Facebook, Mail)**

---

## 1. Tổng Quan Kiến Trúc (Medallion Data Warehouse)

**ARMS Enterprise** là hệ thống Kho Dữ liệu (Data Warehouse) kết hợp Kiểm định Tài khoản Tự động (Automated Live-Check Engine) theo mô hình **Medallion 2 Tầng (`RAW` → `CORE`)**:

```
[Nguồn Nạp: Google Drive / Sheets / Excel / Local .txt]
                      │
                      ▼
       ┌──────────────────────────────┐
       │   1. TẦNG RAW (Bronze)       │
       │   Collection: raw_accounts   │
       │   - Lưu nguyên trạng & mã hóa│
       │   - Deduplicate theo SHA-256 │
       └──────────────┬───────────────┘
                      │
      ┌───────────────┴───────────────┐
      ▼                               ▼
[Shopee: Qua Live-Checker]    [TikTok / Mail / FB: Qua Quality Gate]
(Login API + Cookie Refresh   (UsernameNormalizer + PlatformRules +
 + Auto-Heal Playwright)       Consensus Merge + AES-256-GCM)
      │                               │
      ├─► LIVE ──────────────────────►┼─► ┌──────────────────────────┐
      │   (Thăng hạng lên CORE)       │   │  2. TẦNG CORE (Gold)     │
      │                               │   │  Collection: accounts    │
      └─► DEAD / IVS (2, 9, 98)       │   │  - Sẵn sàng Bán / Xuất   │
          (Giữ ở RAW + Xuất Claim)    │   │  - Bảo vệ SOLD / USED    │
                                      │   └──────────────────────────┘
```

---

## 2. Cấu Trúc Thư Mục Monorepo Chuẩn

```text
arms-enterprise/
├── apps/
│   ├── api/                  # (@arms/api) NestJS 11 REST API, RBAC, Drive Ingress, Checker Lease, Mail Vault, Farm/PnL, KMS & Atomic Exchange API
│   ├── web/                  # (@arms/web) Next.js 16 + Tailwind v4 Modular 7-Tab Operations Dashboard (page.tsx 333 lines), Telemetry, Vendor PnL & KMS Status
│   ├── worker/               # (@arms/worker) BullMQ Background Worker & Automated Cron (Nightly Sanitation 03:00 + Daily Gzip Backup 03:30)
│   └── shopee-checker/       # (Python V4.0) Unified CLI (`arms_cli.py`): Shopee Sync + Proxy Pool, Outlook OAuth2 Harvester, IVS Unlocker, Cookie Keep-Alive, Mail Health & OTP Bridge, TikTok oEmbed Checker
├── packages/
│   └── shared/               # (@arms/shared) Mongoose Schemas (+Vendor PnL), KMS Envelope AES-256-GCM Crypto (V1+V2), Smart AccountParser (AUTO), Domain Rules
├── apps-script/              # Google Apps Script (Code.gs v2.5.0) đồng bộ trực tiếp từ Google Sheets
├── config/
│   └── credentials/          # Chứa google_token.json & client_secret_*.json (Git-ignored)
├── scripts/
│   └── ops/                  # 6 công cụ vận hành chuẩn: ecosystem_health_check.py, rebuild_dwh_clean.mjs, check_dwh_stats.py, check_real_stats.py, start-services.ps1, start-tunnel.ps1
├── docs/
│   ├── ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md  # Cẩm nang Kiến trúc & Khôi phục ngữ cảnh 5 phút
│   ├── ARMS_LONG_TERM_ROADMAP_BACKLOG.csv                # Lộ trình 20 Epic dài hạn (V2.0 -> V4.0)
│   ├── ARMS_E11_OUTLOOK_EMAIL_VERIFICATION_BLUEPRINT.md  # Thiết kế tích hợp Xác minh Email Outlook (3-Tier Waterfall)
│   └── ARMS_V2_AUDIT_AND_REBUILD_BLUEPRINT.md            # Tài liệu Kiểm toán & Bản thiết kế chi tiết ARMS V2
├── archive/
│   └── legacy-v1/            # Lưu trữ toàn bộ script debug, log dry-run và tài liệu lịch sử giai đoạn V1
├── data/                     # [BẢO VỆ TUYỆT ĐỐI - RULE 1] Dữ liệu tài khoản & 136 file .txt đã gom
├── backups/                  # [BẢO VỆ TUYỆT ĐỐI - RULE 1] Các bản Snapshot sao lưu MongoDB (.json.gz)
├── exports/                  # [BẢO VỆ TUYỆT ĐỐI - RULE 1] Các file Excel/TXT xuất hàng
├── uploads/                  # [BẢO VỆ TUYỆT ĐỐI - RULE 1] Bộ nhớ đệm tải file
├── AGENTS.md                 # 13 Quy tắc Vàng bắt buộc cho Developer & AI Agent
├── ecosystem.config.js       # Cấu hình PM2 Production cho API & Worker
└── package.json              # Cấu hình npm workspaces gốc
```

---

## 3. Quy Tắc Sống Còn Khi Phát Triển (Tóm tắt từ `AGENTS.md`)

Mọi lập trình viên và AI Agent làm việc trên dự án **BẮT BUỘC** đọc kỹ [AGENTS.md](./AGENTS.md) trước khi sửa code:

1. **Bảo vệ dữ liệu tuyệt đối (Rule 1 & Rule 2)**:
   - **CẤM** chạy `dropDatabase`, `drop`, `deleteMany`, `TRUNCATE` trên DB chính (`arms`).
   - **CẤM** xóa/sửa các file trong `data/`, `exports/`, `uploads/`, `backups/`.
   - Mọi kịch bản test phải chạy trên mock hoặc DB cô lập (`arms_test`).
2. **Bảo vệ tài khoản đã bán / đã dùng (`SOLD` / `USED` Protection)**:
   - Không một luồng nạp (`Ingest`, `Drive Sync`, `Sanitation`) hay luồng kiểm tra (`Shopee Checker`) nào được phép ghi đè `status` của tài khoản đang là `SOLD` hoặc `USED` quay về `AVAILABLE`.
3. **Khóa định danh đa nền tảng (`{ platform, username_normalized }`)**:
   - Mọi truy vấn sửa/xóa/bán trên `accounts` bắt buộc phải kèm `platform` (không chỉ truy vấn mỗi `username_normalized`) để tránh xung đột chéo giữa Shopee và TikTok.
4. **Quy tắc Vàng nhận diện nền tảng (Rule 13)**:
   - Thứ tự ưu tiên bất biến: `default_platform` từ nguồn nạp → Cookie độc quyền (`SPC_F=`, `.shopee.vn` cho Shopee; `ttwid=`, `odin_tt=` cho TikTok; `c_user=` + `xs=` cho Facebook) → Tên File/Sheet → Fallback `'SHOPEE'` (`PLATFORM_FALLBACK_DEFAULT`).
5. **Tránh xung đột MongoDB Code 40**:
   - Trong mọi lệnh `bulkWrite` / `updateOne` có `upsert: true`, **không bao giờ** đặt cùng một trường (như `platform` hoặc `status`) ở cả `$set` và `$setOnInsert`.

---

## 4. Hướng Dẫn Khởi Chạy Nhanh

### 4.1. Build, Kiểm Tra Sức Khỏe Hệ Sinh Thái & Chạy Development
```powershell
# 1. Kiểm tra sức khỏe toàn hệ sinh thái (chỉ đọc, < 3 giây)
python scripts/ops/ecosystem_health_check.py

# 2. Build toàn bộ 4 workspace (shared, api, worker, web)
npm run build

# 3. Chạy đồng thời API (Port 4000), Worker và Web UI (Port 3000)
npm run dev

# 4. Điều phối toàn bộ Python Tools qua 1 lệnh CLI duy nhất
python apps/shopee-checker/arms_cli.py status
python apps/shopee-checker/arms_cli.py shopee-sync --concurrency 2 --proxy-file apps/shopee-checker/data/proxies.txt
python apps/shopee-checker/arms_cli.py mail-harvest --target ivs_pending --limit 50 --workers 3
python apps/shopee-checker/arms_cli.py mail-health --limit 0 --workers 10
python apps/shopee-checker/arms_cli.py ivs-unlock --limit 395 --workers 10
python apps/shopee-checker/arms_cli.py cookie-keepalive --limit 100
python apps/shopee-checker/arms_cli.py tiktok-check --limit 100 --workers 8
```

> **Lưu ý hạ tầng Windows cho `apps/worker` (BullMQ)**: BullMQ yêu cầu Redis `>= 5.0.0` (bản Redis for Windows cũ `3.0.504` không hỗ trợ Redis Streams). Nếu cần chạy hàng đợi BullMQ song song trên máy Windows, khuyến nghị nâng cấp sang Memurai hoặc Redis 7 qua Docker/WSL; toàn bộ `apps/api`, `apps/web` và `arms_cli.py` hoạt động độc lập 100% không bị phụ thuộc bản Redis này.

### 4.2. Chạy Kiểm Thử (Unit Tests)
```bash
# Test Backend Checker Service (Node.js Test Runner)
node --test apps/api/test/accounts-checker.unit.spec.mjs

# Test Python Shopee Checker Worker
cd apps/shopee-checker
python -m pytest tests/
```

### 4.3. Khởi Chạy Python Shopee Live-Checker Worker
```bash
cd apps/shopee-checker
python shopee_arms_sync.py --api-url http://localhost:4000/api --concurrency 4
```

---

## 5. Tài Liệu Tham Chiếu Chuyên Sâu & Bàn Giao Kế Thừa (Single Source of Truth)
- [docs/ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md](./docs/ARMS_MASTER_ARCHITECTURE_AND_CONTINUITY_BIBLE.md) — **Cẩm nang Kiến trúc Tổng thể (theo tư duy Sở Giao Dịch MXV), Quy trình Khôi phục Ngữ cảnh 5 phút & Định hướng Hội đồng 5 Chuyên gia**.
- [docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv](./docs/ARMS_LONG_TERM_ROADMAP_BACKLOG.csv) — **Bảng Lộ trình Phát triển Dài hạn & Backlog Kỹ thuật (CSV mở bằng Excel / Google Sheets / Jira)**.
- [AGENTS.md](./AGENTS.md) — 13 Quy tắc Vàng về An toàn Dữ liệu, UX/UI và Chuẩn hóa Nền tảng.
- [docs/ARMS_V2_AUDIT_AND_REBUILD_BLUEPRINT.md](./docs/ARMS_V2_AUDIT_AND_REBUILD_BLUEPRINT.md) — Báo cáo kiểm toán toàn diện & Bản thiết kế kiến trúc ARMS V2 Enterprise.
- [archive/legacy-v1/README.md](./archive/legacy-v1/README.md) — Danh mục lưu trữ các script và tài liệu lịch sử từ phiên bản V1.
