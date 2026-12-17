export class UsernameNormalizer {
  /**
   * Normalizes a username by:
   * 1. Removing control characters, tabs, and newlines.
   * 2. Trimming leading and trailing whitespaces.
   * 3. Converting to lowercase.
   * Returns empty string if invalid or empty.
   */
  static normalize(username: unknown): string {
    if (typeof username !== 'string') {
      if (username !== null && username !== undefined) {
        return UsernameNormalizer.cleanString(String(username));
      }
      return '';
    }
    return UsernameNormalizer.cleanString(username);
  }

  private static cleanString(str: string): string {
    // Remove control characters, tab, newline, carriage return, zero-width & BOM
    // \x00-\x1F and \x7F-\x9F
    const cleaned = str.replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200D\uFEFF]/g, '');
    return cleaned.trim().toLowerCase();
  }

  /**
   * Strips BOM, zero-width, and control characters while preserving original casing
   */
  static stripInvisible(str: string): string {
    if (typeof str !== 'string') return '';
    return str.replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200D\uFEFF]/g, '').trim();
  }

  static readonly INVALID_USERNAMES = new Set([
    'stt', 'stt.', 'no', 'no.', 'username', 'user', 'account', 'tai khoan', 'tài khoản',
    'ten dang nhap', 'tên đăng nhập', 'tendangnhap', 'tk', 'password', 'pass', 'mat khau', 'mật khẩu', 'mk',
    'cookie', 'cookies', 'token', 'email', 'mail', 'pass mail', 'mail pass',
    'status', 'trang thai', 'trạng thái', 'tong cong', 'tổng cộng', 'tong', 'tổng',
    'ghi chu', 'ghi chú', 'note', 'stt/user', 'stt/ten', 'ngay', 'ngày', 'date',
    'phone', 'sdt', 'sđt', 'so dien thoai', 'thong tin acc', 'thông tin acc',
    'ten nguoi nhan', 'tên người nhận', 'n/a', 'none', 'null', 'undefined',
    'proxy', 'ip', 'order', 'don hang', 'đơn hàng', 'ma don', 'mã đơn', 'nick', 'acc',
    'true', 'false', 'profilename', 'shopee', 'tiktok', 'facebook', 'website', 'logo',
    'hashtags', 'signout', 'unauthorized', 'invalidrequest', 'restaurantdetail', 'bkt'
  ]);

  static isValid(username: string, platform?: string): boolean {
    const normalized = this.normalize(username);
    if (!normalized || normalized.length < 2) return false;

    // 1. Kiểm tra từ khóa Header / Tiêu đề bảng & Lỗi công thức Excel
    if (this.INVALID_USERNAMES.has(normalized)) return false;
    if (/^#(value!|ref!|n\/a|name\?|div\/0!|null!|num!)$/i.test(normalized)) return false;

    // 2. Loại bỏ các dòng là đường phân cách (---, ===, ***, ...)
    if (/^[_\-=\*\.\,\#\s]+$/.test(normalized)) return false;

    // 3. Loại bỏ IPv4 / Proxy (118.70.187.200 hoặc 118.70.187.200:57964), ngày tháng (19.08, 04/09) và mã đơn (ORDER:...)
    if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(normalized)) return false;
    if (/^\d{1,4}(?:[./-]\d{1,4}){1,2}$/.test(normalized)) return false;
    if (/^order:/i.test(normalized) || normalized.includes(':')) return false;

    // 4. Loại bỏ số STT thuần túy (trừ Facebook numeric UID 10-20 chữ số khi platform === 'FACEBOOK')
    const upperPlatform = (platform || '').toUpperCase();
    if (/^\d+$/.test(normalized)) {
      if (upperPlatform === 'FACEBOOK' && /^\d{10,20}$/.test(normalized)) {
        return true;
      }
      return false;
    }

    // 5. Loại bỏ chuỗi chứa khoảng trắng hoặc ký tự lạ (*, !, ?, =, ;, |, <, >)
    if (/[\s\*!\?=;\\|<>]/.test(normalized)) return false;

    // 6. Loại bỏ chuỗi là URL hoặc Cookie bị paste nhầm vào ô username (case-insensitive)
    if (
      normalized.startsWith('http://') ||
      normalized.startsWith('https://') ||
      /spc_f=|spc_ec=|spc_st=|\.shopee\.vn|ttwid=|odin_tt=|passport_csrf_token|c_user=/i.test(normalized)
    ) {
      return false;
    }

    // 7. Loại bỏ Session Token / Device Artifact / UUID / Chuỗi rác quá dài
    const maxLen = normalized.includes('@') || upperPlatform === 'MAIL' ? 64 : (upperPlatform === 'FACEBOOK' ? 50 : 35);
    if (normalized.startsWith('m.c') || normalized.length > maxLen || /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(normalized)) {
      return false;
    }

    return true;
  }
}

export const HEADER_ALIASES: Record<string, string[]> = {
  username: ["username", "user", "account", "account_id", "tai khoan", "tk", "tên đăng nhập", "tendangnhap"],
  password: ["password", "pass", "mat khau", "mk", "mật khẩu"],
  cookie: ["cookie", "cookies", "spc_f", "shopee_cookie", "cookie shopee", "cookies shopee"],
  token: ["token", "access_token", "accesstoken"],
  email: ["email", "mail", "hòm thư", "homthu"],
  email_password: ["email_password", "mail_pass", "pass mail", "mat khau mail", "mật khẩu mail", "emailpass", "mailpass"]
};

export class HeaderMapper {
  static mapHeader(rawHeader: string): string | null {
    if (!rawHeader) return null;
    const cleanStr = (s: string) => s.trim().toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\s\-_]/g, '');

    const normalized = cleanStr(rawHeader);

    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      for (const alias of aliases) {
        if (normalized === cleanStr(alias)) {
          return field;
        }
      }
    }
    return null;
  }
}
