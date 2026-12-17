# Tài Liệu Hướng Dẫn Vận Hành Chi Tiết — ARMS Enterprise V4.0
*(Chuẩn vận hành hàng ngày cho Quản trị & Nhân sự MMO — Multi-Platform Account DWH)*

---

## 1. Thông Tin Truy Cập & Kiến Trúc Dữ Liệu
- **Web Dashboard**: `http://localhost:3000`
- **API & Swagger Docs**: `http://localhost:4000/api/docs`
- **Database Production**: `mongodb://localhost:27017/arms_v2` (**53.123 tài khoản sạch · 0/7 lỗi toàn vẹn**)
  - **SHOPEE**: `34.939` TK (`2.109 AVAILABLE`, `931 LIVE`, `4.371 IVS_PENDING`, `31.005` có cookie)
  - **TIKTOK**: `17.684` TK (`17.663 AVAILABLE`, `49 LIVE` đã kiểm định pilot)
  - **MAIL**: `486` TK (`466 AVAILABLE`)
  - **FACEBOOK**: `14` TK (`14 AVAILABLE` — 100% UID `1000...`)
  - **OAuth2 Mail Vault**: `1.323 / 1.323 TOKEN_ACTIVE` (100% sống khỏe)
- **Tài khoản quản trị mặc định**: `owner` / `password123`

---

## 2. Hướng Dẫn Thao Tác Từng Chức Năng Trên Web Dashboard (7 Tab Cốt Lõi)

### 2.1. Đăng Nhập & Phân Quyền (`Login`)
1. Truy cập `http://localhost:3000`, nhập Tên đăng nhập & Mật khẩu.
2. Hệ thống tự động áp dụng phân quyền RBAC (`OWNER`, `MANAGER`, `MEMBER`, `VIEWER`) và cô lập dữ liệu theo Đội nhóm (`team`). Quyền `VIEWER` bị ẩn toàn bộ mật khẩu và cột dữ liệu thô (`raw`).

### 2.2. Tab 1 — Tổng Quan Kho (`Tổng Quan Kho`)
- **Dải Telemetry V4.0**: Theo dõi realtime số OAuth2 Token, nick IVS sẵn token mở khóa, tổng Shopee Cookie và số bản ghi rác đã cách ly.
- **5 Thẻ KPI**: Tổng Kho, Sẵn Sàng Bán (`AVAILABLE`), Đã Xuất Bán (`SOLD`), Đã Dùng Nuôi (`USED`), Khóa/Hỏng (`BLACKLIST`).
- **Biểu đồ Tỷ Trọng Nền Tảng & Sức Khỏe Kiểm Định**: Tách bạch rõ `Live`, `IVS/Soft`, `Dead` và `Chưa check`.
- **Sổ cái Vendor PnL (Top 6 Nguồn Lớn Nhất)**: Theo dõi tồn kho, tỷ lệ `LIVE`, `IVS`, `Lỗi/Claim` và lợi nhuận ròng theo từng nguồn nhập.
- **Chế độ Sáng / Tối**: Bấm nút **Chế Độ Sáng / Tối** ở góc dưới bên trái Sidebar hoặc biểu tượng Mặt trời trên TopBar.

### 2.3. Tab 2 — Kho Tài Khoản (`Kho Tài Khoản`)
- **Chuyển phân hệ 1-Click**: Chọn `TẤT CẢ KHO`, `SHOPEE`, `TIKTOK MMO`, `FACEBOOK`, hoặc `HÒM MAIL`.
- **Tìm kiếm & Bộ lọc chi tiết**: Tìm theo username/SĐT/file nguồn (nhấn `Enter`), lọc theo Trạng thái, Chất lượng, Mã máy (`p2k1`...) hoặc khoảng ngày quét.
- **Chip lọc nhanh 1-Click**:
  - `🟢 Sẵn Sàng (AVAILABLE)` — hàng có thể xuất bán/nuôi ngay.
  - `💚 Đang Sống (LIVE)` — tài khoản đã kiểm định sống.
  - `🟠 Chờ Mở Khóa (IVS)` — nick Shopee đúng pass đang chờ xác minh email.
  - `✨ Full Info (Pass + Cookie)`, `🍪 Có Cookie`, `🔑 Có Token`, `📧 Có Email`.
- **Chi tiết & Copy nhanh**: Bấm **`Xem`** trên từng dòng để mở hộp thoại xem/ẩn mật khẩu, copy 1-click (`User|Pass`, `User|Pass|Mail|PassMail`, `Full Pipe Format`) và kiểm tra dòng dữ liệu gốc (`Raw Record`). Nhấn **`ESC`** để đóng nhanh mọi hộp thoại.

### 2.4. Xuất Kho Thông Minh (`Xuất Nhanh` trên TopBar)
1. Nhấn nút cam **`Xuất Nhanh`** ở thanh trên cùng.
2. Nhập tên khách hàng/đối tác, chọn nền tảng, số lượng, đơn giá, định dạng tệp (`.txt` hoặc `.xlsx`) và mẫu chuỗi xuất (có khung **Live Preview** xem trước).
3. Tick **"Chỉ xuất các tài khoản đã kiểm tra sống (LIVE)"** nếu bán hàng tuyển; giữ nguyên dấu tick **"Tự động ghi nhận chuyển đổi trạng thái SOLD"** để khóa chống bán trùng tuyệt đối.
4. Nhấn **Xác Nhận Xuất Kho & Tải File**.

### 2.5. Thêm Tài Khoản Lẻ & Kiểm Tra Shopee Trực Tiếp
- **`Thêm Tài Khoản`**: Nhập lẻ từng tài khoản kèm Pass, Email, SĐT, Xu, Cookie — tự động chuẩn hóa và mã hóa AES-256-GCM.
- **`Kiểm Tra Shopee`**: Chọn chế độ tốc độ (`An toàn 2 luồng` / `Cân bằng 4 luồng` / `Turbo 6 luồng`) và nguồn cần kiểm tra (`Chưa Kiểm Tra`, `Check Lại Nick Lỗi`, `Toàn Bộ Kho Shopee`) rồi bấm **Bắt Đầu Kiểm Tra** (kết hợp chạy worker `arms_cli.py shopee-sync`).

### 2.6. Tab 3 — Tra Cứu Nhanh (`Tra Cứu Nhanh`)
1. Dán danh sách username (mỗi dòng 1 nick) và nhấn **Tra Cứu Ngay**.
2. Kiểm tra ngay nền tảng, nhãn sức khỏe (`LIVE`/`IVS`/`DEAD`), trạng thái (`AVAILABLE`/`SOLD`), bấm nút **`Copy`** để lấy nhanh `user|pass` hoặc **`Chi tiết`** để xem hồ sơ đầy đủ.

### 2.7. Tab 4 — Kéo Data Drive (`Kéo Data Drive`)
1. Chọn phân hệ **ĐỒNG BỘ SHOPEE**, **ĐỒNG BỘ TIKTOK** hoặc **HẸN GIỜ & CRON**.
2. Đảm bảo trạng thái `OAuth: Sẵn Sàng`, sau đó bấm **Bắt Đầu Quét Ngay** để kéo tự động từ Google Drive / Google Sheets.

### 2.8. Tab 5 — Nhập File Offline / TXT (`Nhập File Offline / TXT`)
- **Kho 136 File `.txt` cục bộ (`data/collected_accounts_txt`)**: Bấm **Phân Tích Kho .TXT** để xem trước số dòng mới/trùng, rồi bấm **Nạp Vào Kho (RAW & CORE)**.
- **Tải file `.xlsx` / `.txt` từ máy**: Giữ chế độ **`Tự Nhận Diện` (AUTO)** để tự phân loại đa nền tảng và tự loại bỏ Proxy/rác, bấm **Xem Trước Dữ Liệu (Preview)** trước khi nạp.

### 2.9. Tab 6 — Cứu Hộ & Dọn Rác (`Cứu Hộ & Dọn Rác`)
- Quét tự động vi phạm Domain Rules, thiếu dữ liệu cốt lõi, Thùng rác (Recycle Bin), Blacklist và Nhóm trùng lặp.
- Luôn bảo vệ tuyệt đối tài khoản `SOLD` / `USED` không bao giờ bị ghi đè hay khôi phục nhầm về `AVAILABLE`.

### 2.10. Tab 7 — Sao Lưu Snapshot & KMS V4.0 (`Sao Lưu Snapshot`)
- Hiển thị trạng thái **KMS AES-256-GCM Key Ring** (`Direct V1 + V2 Ready`) và lịch tự động sao lưu `03:30` hàng ngày.
- Bấm **Tạo Bản Snapshot Mới** để tạo bản nén `.json.gz`, bấm **Tải về** để cất trữ ngoài hoặc **Phục hồi** khi xảy ra sự cố.

---

## 3. Bộ Lệnh Công Cụ Tự Động Hóa Python (`arms_cli.py`)

```powershell
# Kiểm tra số liệu & sức khỏe toàn hệ sinh thái (Read-Only)
python apps/shopee-checker/arms_cli.py status

# Kiểm tra & xoay vòng toàn bộ OAuth2 Refresh Token
python apps/shopee-checker/arms_cli.py mail-health --limit 0 --workers 10

# Mở khóa tự động Shopee IVS_PENDING đã có sẵn OAuth2 Token qua Graph API
python apps/shopee-checker/arms_cli.py ivs-unlock --limit 395 --workers 10

# Thu hoạch thêm OAuth2 Token cho kho Hotmail/IVS chưa có token
python apps/shopee-checker/arms_cli.py mail-harvest --target ivs_pending --limit 50 --workers 3

# Chạy Worker Kiểm Tra Shopee (có hỗ trợ Rotating Proxy & Order Scanner)
python apps/shopee-checker/arms_cli.py shopee-sync --concurrency 2 --delay 0.8

# Nuôi Cookie Auth Shopee sống & đồng bộ Xu không cần Login lại
python apps/shopee-checker/arms_cli.py cookie-keepalive --limit 100 --workers 4

# Kiểm tra sống/chết kho TikTok (TikTok Official oEmbed API, chống SlardarWAF)
python apps/shopee-checker/arms_cli.py tiktok-check --limit 200 --workers 6
```

---

## 4. Lưu Ý Vận Hành & An Toàn Dữ Liệu
1. **Khóa bảo vệ dữ liệu (Rule 1)**: Không xóa/sửa thủ công trong các thư mục `data/`, `backups/`, `exports/`, `uploads/`.
2. **Hạ tầng `apps/worker` trên Windows**: BullMQ yêu cầu Redis `>= 5.0.0` (nếu máy đang dùng Redis Windows cũ `3.0.504`, hãy nâng cấp sang Memurai hoặc Redis 7 trên Docker/WSL khi cần bật hàng đợi BullMQ và lịch Cron tự động; API, Web Dashboard, MongoDB `arms_v2` và `arms_cli.py` hoạt động độc lập 100%).
3. **Thao tác nhanh**: Nhấn `Enter` để tìm kiếm, nhấn `ESC` để đóng mọi hộp thoại, kiểm tra định kỳ `python scripts/ops/ecosystem_health_check.py`.
