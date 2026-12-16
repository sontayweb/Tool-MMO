# ARMS Shopee Live-Checker Worker V2 (`apps/shopee-checker`)

Phân hệ Worker Python đa luồng chuyên trách kiểm định tài khoản Shopee (`LIVE` / `WRONG_PASS` / `BANNED` / `IVS_VERIFY`), tự động làm mới Cookie sống (`fresh_cookies`) và tự chữa lành phiên bảo mật (`Auto-Heal`) bằng Playwright cho hệ thống **ARMS Enterprise**.

---

## 1. Cấu Trúc Thư Mục Chuẩn

```text
apps/shopee-checker/
├── checker_engine/
│   ├── config.py             # Cấu hình URL Shopee API & Enum AccountStatus
│   ├── hasher.py             # Thuật toán băm mật khẩu chuẩn Shopee (SHA256(MD5(password)))
│   ├── header_pool.py        # Quản lý Thread-safe Header Pool (x-sap-sec, af-ac-enc-sz-token)
│   ├── header_refresher.py   # Playwright Auto-Heal bắt Security Headers mới đặt lên đầu Pool (index 0)
│   ├── logger.py             # Cấu hình Loguru chuẩn UTF-8
│   ├── parser.py             # Bóc tách dòng định dạng tài khoản Shopee
│   ├── proxy_pool.py         # Quản lý xoay Proxy (HTTP/SOCKS5)
│   └── shopee_api.py         # Gọi API Shopee qua curl_cffi (TLS Chrome120 impersonation)
├── data/
│   └── header_pool.json      # Kho lưu trữ Security Headers hợp lệ
├── tests/
│   ├── test_arms_sync_worker.py
│   ├── test_hasher.py
│   └── test_parser.py
├── shopee_arms_sync.py       # Entrypoint chính kết nối với Backend ARMS API (/api/accounts/checker/*)
├── requirements.txt          # Danh sách thư viện Python
└── README.md                 # Tài liệu hướng dẫn phân hệ
```

*(Lưu ý: Toàn bộ phần app FastAPI/Next.js 14 độc lập cũ và các script thử nghiệm lẻ đã được lưu trữ gọn vào [`archive/legacy-v1/shopee-checker-standalone/`](../../archive/legacy-v1/shopee-checker-standalone)).*

---

## 2. Cơ Chế Vận Hành Cốt Lõi V2

1. **Daemon Heartbeat Độc Lập**: Luồng nền riêng biệt gửi tín hiệu nhịp tim mỗi 5 giây về `POST /api/accounts/checker/heartbeat`, giữ trạng thái **"Worker Trực Chiến"** trên Web UI luôn xanh ngay cả khi đang chạy Auto-Heal Playwright.
2. **Định Tuyến Login Thông Minh (`email` / `phone` / `username`)**: Tự động nhận diện định danh có chứa `@`, số điện thoại Việt Nam (`09...`, `84...`) hay `username` để gửi đúng trường JSON lên Shopee API.
3. **Auto-Heal Có Cooldown 60s + Tự Động Retry**: Khi gặp mã `89` (Captcha) hoặc mã `1` (Header hết hạn), chỉ 1 luồng duy nhất mở Playwright Chromium bắt bộ `x-sap-sec` mới đặt lên `header_pool.json[0]`, sau đó tự động retry lại tài khoản trước khi báo kết quả.
4. **Thu Thập & Mã Hóa Cookie Sống (`fresh_cookies`)**: Khi tài khoản `LIVE` (Code `0`), hợp nhất toàn bộ Cookie (`SPC_F`, `csrftoken`, `SPC_EC`, `SPC_ST`...) gửi về Backend để mã hóa AES-256-GCM và thăng hạng tài khoản từ tầng `RAW` sang `CORE`.

---

## 3. Lệnh Khởi Chạy & Kiểm Thử

```bash
# Chạy kiểm thử tự động (19 unit tests)
python -m pytest tests/

# Khởi chạy Worker trực chiến (4 luồng song song)
python shopee_arms_sync.py --api-url http://localhost:4000/api --concurrency 4
```
