import { UsernameNormalizer } from './username.normalizer.js';
import { PlatformRules, PLATFORM_FALLBACK_DEFAULT, SupportedPlatform } from './domain-rules.js';

export interface IParsedAccountLine {
  raw: string;
  line_number: number;
  platform: SupportedPlatform;
  username: string;
  username_normalized: string;
  password?: string;
  phone?: string;
  cookie?: string;
  token?: string;
  session_token?: string;
  machine_id?: string;
  email?: string;
  email_password?: string;
  recovery_email?: string;
  custom_metadata?: Record<string, any>;
  is_valid: boolean;
  error_reason?: string;
}

export interface ISheetClassification {
  platform: SupportedPlatform;
  confidence: 'COOKIE' | 'TAB' | 'FILE' | 'CONTENT' | 'FALLBACK';
  is_non_account_sheet: boolean;
  reason?: string;
  cookie_votes: Record<string, number>;
}

/**
 * Safely extracts plain string text from ExcelJS / Google Sheets cell values
 * (handles formula result=0, richText arrays, hyperlinks, Date, Error objects, BOM).
 */
export function extractCellText(c: any): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return c.toISOString();
  if (typeof c === 'object') {
    if (c.error !== undefined && c.error !== null) return String(c.error).trim();
    if (c.result !== undefined && c.result !== null) {
      if (typeof c.result === 'object' && (c.result as any).error) {
        return String((c.result as any).error).trim();
      }
      return String(c.result).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    }
    if (Array.isArray(c.richText)) {
      return c.richText.map((r: any) => r?.text || '').join('').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    }
    if (c.text !== undefined && c.text !== null) {
      return String(c.text).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    }
    if (c.hyperlink !== undefined && c.hyperlink !== null) {
      return String(c.hyperlink).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    }
    return '';
  }
  return String(c).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}

const SHOPEE_COOKIE_RE = /spc_f=|spc_ec=|spc_st=|\.shopee\.vn/i;
const TIKTOK_COOKIE_RE = /ttwid=|odin_tt=|passport_csrf_token|perf_feed_cache=/i;
const TIKTOK_SHOP_ORDER_RE = /\b57[6-9]\d{15}\b/;
const TIKTOK_AUTO_HANDLE_RE = /(?:^|[|\t,\s])user\d{12,}(?:$|[|\t,\s])/i;
const TIKTOK_REG_HANDLE_RE = /(?:^|[|\t,\s])[a-z]{3,18}[._]\d{6}(?:$|[|\t,\s])/i;
const TIKTOK_REG_PASS_RE = /@K4a/;
const FB_COOKIE_RE = /c_user=\d+/i;
const FB_COOKIE_PAIR_RE = /(?:xs|datr)=/i;
const FB_TOKEN_RE = /\beaa[a-z0-9]{25,}/i;
const FB_URL_RE = /(?:https?:\/\/)?(?:www\.|m\.)?facebook\.com\/(?:profile\.php\?id=\d+|[a-zA-Z0-9.]+)/i;
const ANY_COOKIE_RE = /spc_f=|spc_ec=|spc_st=|\.shopee\.vn|ttwid=|odin_tt=|passport_csrf_token|perf_feed_cache=|c_user=\d+/i;
const PHONE_RE = /^\+?(?:84|0)\d{8,11}$/;
const PROXY_RE = /^\d{1,3}(?:\.\d{1,3}){3}:\d+/;
const MACHINE_PREFIX_RE = /^(?:mã|may|máy|box|f)\s*\d+$/i;
const MACHINE_ID_RE = /^(?:p\d+k\d+|f\d+|máy\s*\d+|may\s*\d+|box\s*\d+|mã\s*\d+)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADER_OR_JUNK_RE = /^(?:#value!|#ref!|#n\/a|#name\?|#div\/0!|#null!|#num!|[_\-=\*\.\,\#]+|stt\.?|no\.?|tài khoản|tai khoan|username|user|tên đăng nhập|ten dang nhap|thông tin acc|thong tin acc|tên người nhận|ten nguoi nhan|mật khẩu|mat khau|password|email|cookie|trạng thái|trang thai|lượt\s*\d+|luot\s*\d+|order:.*)$/i;

export class AccountParser {
  /**
   * Matches explicit platform keywords in a single filename or tab name.
   * TikTok / Facebook / Mail are checked before Shopee so "tiktok shop" maps to TIKTOK, not SHOPEE.
   */
  static matchKeywordPlatform(name?: string): SupportedPlatform | null {
    if (!name) return null;
    const text = name.toLowerCase().trim();
    if (!text) return null;

    if (/tiktok|tik\s*tok|ac[c]?\s*tiktok|tt[_\s-]?shop|\bacc[_\s-]*tt\b|\btt[_\s-]*acc\b|\bnick[_\s-]*tt\b|douyin/i.test(text)) {
      return 'TIKTOK';
    }
    if (/\bfacebook\b|(?:\b|_)fb(?:\b|_)|ac[c]?\s*fb|\bvia\s*fb\b|\bclone\s*fb\b/i.test(text)) {
      return 'FACEBOOK';
    }
    if (/\bhotmail\b|\boutlook\b|\bgmail\b|\bmail\s*(?:gốc|goc|ban|reg|trash|live)\b|\b(?:acc|kho)\s*mail\b/i.test(text)) {
      return 'MAIL';
    }
    if (/shopee|shoppee|shoppe|shopper|shopi|\bnick\s*shop\b|\bthu\s*xu\b|\bnhặt\s*xu\b|\bnhat\s*xu\b|\brửa\s*xu\b|\brua\s*xu\b|\bchia\s*nick\b|\bxu\b/i.test(text)) {
      return 'SHOPEE';
    }
    return null;
  }

  /**
   * Checks ONLY exclusive platform cookies / Graph tokens (never shared signals like @smvmail/@fviainboxes or M.C...)
   */
  static detectExclusiveCookiePlatform(text: string): SupportedPlatform | null {
    if (!text) return null;
    const raw = text.toLowerCase();
    if (SHOPEE_COOKIE_RE.test(raw)) return 'SHOPEE';
    if (TIKTOK_COOKIE_RE.test(raw)) return 'TIKTOK';
    if (FB_COOKIE_RE.test(raw) && FB_COOKIE_PAIR_RE.test(raw)) return 'FACEBOOK';
    if (FB_TOKEN_RE.test(text)) return 'FACEBOOK';
    if (FB_URL_RE.test(text)) return 'FACEBOOK';
    return null;
  }

  /**
   * Tự động phát hiện nền tảng dựa trên Quy Tắc Vàng (Rule 13):
   * 1. default_platform từ Nguồn Nạp (trừ 'AUTO') ← TỐI THƯỢNG
   * 2. Chữ ký Cookie ĐỘC QUYỀN (Shopee / TikTok / Facebook)
   * 3. Tên Sheet/Tab nguồn (ưu tiên Tab cụ thể trước Tên File workbook đa nền tảng)
   * 4. Tên File nguồn
   * 5. Fallback mặc định: PLATFORM_FALLBACK_DEFAULT ('SHOPEE')
   */
  static detectPlatform(
    text: string,
    context?: { source_file?: string; source_tab?: string; default_platform?: string }
  ): SupportedPlatform {
    // BƯỚC 1: Nguồn Nạp Chỉ Định Platform — TỐI THƯỢNG (ngoại trừ 'AUTO')
    if (context?.default_platform) {
      const upper = context.default_platform.toUpperCase();
      if (upper !== 'AUTO' && ['SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL'].includes(upper)) {
        return upper as SupportedPlatform;
      }
    }

    // BƯỚC 2: Chữ ký Cookie Độc Quyền — KHÔNG dùng domain email hay token máy M.C...
    const cookiePlat = AccountParser.detectExclusiveCookiePlatform(text);
    if (cookiePlat) return cookiePlat;

    // BƯỚC 2B: Dấu hiệu cấu trúc độc quyền TikTok Shop (0% trùng với Shopee LIVE/IVS):
    // - Mã đơn TikTok Shop 18 chữ số (576..579...)
    // - Handle tự sinh TikTok (user + >=12 chữ số)
    // - Batch reg TikTok Shop (handle dạng ten.6số / ten_6số kèm pass @K4a...)
    if (
      TIKTOK_SHOP_ORDER_RE.test(text) ||
      TIKTOK_AUTO_HANDLE_RE.test(text) ||
      (TIKTOK_REG_HANDLE_RE.test(text) && TIKTOK_REG_PASS_RE.test(text))
    ) {
      return 'TIKTOK';
    }

    // BƯỚC 3A: Tên Tab / Sheet cụ thể (ví dụ workbook "SHOPI 20-12" có tab "tong accc tiktok" -> TIKTOK)
    const tabPlat = AccountParser.matchKeywordPlatform(context?.source_tab);
    if (tabPlat) return tabPlat;

    // BƯỚC 3B: Tên File nguồn
    const filePlat = AccountParser.matchKeywordPlatform(context?.source_file);
    if (filePlat) return filePlat;

    // BƯỚC 4: Fallback chuẩn hệ thống
    return PLATFORM_FALLBACK_DEFAULT;
  }

  /**
   * Phân loại tổng thể 1 Worksheet/Tab bằng cách soi đồng thời Cookie độc quyền, Tên Tab, Tên File và cấu trúc dòng mẫu.
   * Dùng cho Drive Sync / Multi-Platform Workbooks để chống nhiễm chéo và loại bỏ sheet Proxy/Order.
   */
  static classifySheet(
    fileName: string,
    tabName: string,
    sampleRows: any[][]
  ): ISheetClassification {
    const cookieVotes: Record<string, number> = { SHOPEE: 0, TIKTOK: 0, FACEBOOK: 0 };
    let nonEmptyRows = 0;
    let proxyRows = 0;
    let orderHeaderRows = 0;
    let mailOnlyRows = 0;
    let tiktokShopRows = 0;

    for (const row of sampleRows.slice(0, 40)) {
      const cells = (row || []).map(extractCellText).filter(Boolean);
      if (cells.length === 0) continue;
      nonEmptyRows++;

      const joined = cells.join('|');
      const cp = AccountParser.detectExclusiveCookiePlatform(joined);
      if (cp && cookieVotes[cp] !== undefined) {
        cookieVotes[cp]++;
      }

      if (
        !cp &&
        (TIKTOK_SHOP_ORDER_RE.test(joined) ||
          TIKTOK_AUTO_HANDLE_RE.test(joined) ||
          (TIKTOK_REG_HANDLE_RE.test(joined) && TIKTOK_REG_PASS_RE.test(joined)))
      ) {
        tiktokShopRows++;
      }

      if (PROXY_RE.test(cells[0])) {
        proxyRows++;
      } else if (/^order:/i.test(cells[0])) {
        orderHeaderRows++;
      }

      // Check pure single-cell mail rows (e.g. email@outlook.com|pass|M.C...|uuid)
      if (cells.length === 1 && cells[0].includes('|')) {
        const firstPart = cells[0].split('|')[0]?.trim() || '';
        if (PlatformRules.isValidEmail(firstPart) && !cp) {
          mailOnlyRows++;
        }
      } else if (cells.length >= 2 && PlatformRules.isValidEmail(cells[0]) && !cp) {
        mailOnlyRows++;
      }
    }

    // Phát hiện sheet rác thuần Proxy hoặc Order-ID
    if (nonEmptyRows >= 3 && (proxyRows / nonEmptyRows) >= 0.6) {
      return {
        platform: 'OTHER',
        confidence: 'CONTENT',
        is_non_account_sheet: true,
        reason: `PROXY_LIST_SHEET (${proxyRows}/${nonEmptyRows} rows)`,
        cookie_votes: cookieVotes
      };
    }
    if (nonEmptyRows >= 3 && (orderHeaderRows / nonEmptyRows) >= 0.6) {
      return {
        platform: 'OTHER',
        confidence: 'CONTENT',
        is_non_account_sheet: true,
        reason: `ORDER_ID_SHEET (${orderHeaderRows}/${nonEmptyRows} rows)`,
        cookie_votes: cookieVotes
      };
    }

    // 1. Exclusive cookie votes
    const totalCookieVotes = cookieVotes.SHOPEE + cookieVotes.TIKTOK + cookieVotes.FACEBOOK;
    if (totalCookieVotes > 0) {
      const sorted = Object.entries(cookieVotes).sort((a, b) => b[1] - a[1]);
      if (sorted[0][1] > 0 && sorted[0][1] / totalCookieVotes >= 0.7) {
        return {
          platform: sorted[0][0] as SupportedPlatform,
          confidence: 'COOKIE',
          is_non_account_sheet: false,
          cookie_votes: cookieVotes
        };
      }
    }

    // 2. Tab name keyword
    const tabPlat = AccountParser.matchKeywordPlatform(tabName);
    if (tabPlat) {
      return {
        platform: tabPlat,
        confidence: 'TAB',
        is_non_account_sheet: false,
        cookie_votes: cookieVotes
      };
    }

    // 2B. TikTok Shop structural rows (when 0 Shopee cookies on sheet)
    if (cookieVotes.SHOPEE === 0 && nonEmptyRows >= 2 && (tiktokShopRows / nonEmptyRows) >= 0.4) {
      return {
        platform: 'TIKTOK',
        confidence: 'CONTENT',
        is_non_account_sheet: false,
        cookie_votes: cookieVotes
      };
    }

    // 3. Pure mail-only content sheet (when tab has no Shopee/TikTok/FB keyword)
    if (nonEmptyRows >= 3 && (mailOnlyRows / nonEmptyRows) >= 0.75) {
      return {
        platform: 'MAIL',
        confidence: 'CONTENT',
        is_non_account_sheet: false,
        cookie_votes: cookieVotes
      };
    }

    // 4. File name keyword
    const filePlat = AccountParser.matchKeywordPlatform(fileName);
    if (filePlat) {
      return {
        platform: filePlat,
        confidence: 'FILE',
        is_non_account_sheet: false,
        cookie_votes: cookieVotes
      };
    }

    return {
      platform: PLATFORM_FALLBACK_DEFAULT,
      confidence: 'FALLBACK',
      is_non_account_sheet: false,
      cookie_votes: cookieVotes
    };
  }

  private static isExplicitDefaultPlatform(context?: { default_platform?: string }): boolean {
    if (!context?.default_platform) return false;
    const upper = context.default_platform.toUpperCase();
    return upper !== 'AUTO' && ['SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL'].includes(upper);
  }

  /**
   * Bóc tách 1 dòng văn bản (hoặc 1 chuỗi Pipe)
   */
  static parseLine(
    rawLine: string,
    lineNumber = 1,
    context?: { source_file?: string; source_tab?: string; default_platform?: string }
  ): IParsedAccountLine {
    const trimmed = UsernameNormalizer.stripInvisible(rawLine || '');
    if (!trimmed) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'EMPTY_LINE'
      };
    }

    // Chặn ngay dòng Proxy (IP:PORT:USER:PASS), Order-ID, hoặc Header
    if (PROXY_RE.test(trimmed)) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'INVALID_PROXY_ROW'
      };
    }
    if (/^order:/i.test(trimmed)) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'INVALID_ORDER_ROW'
      };
    }

    let platform = AccountParser.detectPlatform(trimmed, context);

    let separator = '|';
    if (trimmed.includes('|')) separator = '|';
    else if (trimmed.includes('\t')) separator = '\t';
    else if (trimmed.includes(';') && !trimmed.includes(':') && !ANY_COOKIE_RE.test(trimmed)) separator = ';';
    else if (trimmed.includes(':') && (trimmed.match(/:/g) || []).length <= 4 && !trimmed.startsWith('http') && !PROXY_RE.test(trimmed)) separator = ':';

    const parts = trimmed.split(separator).map(s => UsernameNormalizer.stripInvisible(s));

    if (parts.length === 0 || !parts[0]) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform,
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'MISSING_USERNAME'
      };
    }

    if (HEADER_OR_JUNK_RE.test(parts[0]) && parts.length <= 2) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'INVALID_FORMULA_OR_HEADER'
      };
    }

    let startIndex = 2;
    let username = parts[0];
    let password = parts[1] || '';
    let phone: string | undefined;
    let cookie: string | undefined;
    let token: string | undefined;
    let sessionToken: string | undefined;
    let machineId: string | undefined;
    let email: string | undefined;
    let emailPassword: string | undefined;
    let recoveryEmail: string | undefined;
    const customMetadata: Record<string, any> = {};

    // Case 1: Phone-first TikTok/Boxphone line: 84...|[]|username|email|pass|M.C...
    if (PHONE_RE.test(parts[0]) && parts.length >= 4 && (parts[1] === '[]' || parts[1] === '' || PlatformRules.isValidUsername('TIKTOK', parts[1]))) {
      const uIdx = (parts[1] === '[]' || parts[1] === '') ? 2 : 1;
      phone = parts[0];
      username = parts[uIdx] || '';
      if (parts[uIdx + 1] && PlatformRules.isValidEmail(parts[uIdx + 1])) {
        email = parts[uIdx + 1];
        password = (parts[uIdx + 2] && !parts[uIdx + 2].startsWith('M.C')) ? parts[uIdx + 2] : '';
        startIndex = uIdx + 3;
      } else {
        password = parts[uIdx + 1] || '';
        startIndex = uIdx + 2;
      }
    }
    // Case 2: Double STT: 0|25|username|pass|...
    else if (/^\d{1,5}$/.test(parts[0]) && /^\d{1,5}$/.test(parts[1] || '') && parts.length >= 4 && !PlatformRules.isValidEmail(parts[2] || '') && !(parts[2] || '').startsWith('M.C')) {
      username = parts[2];
      password = parts[3] || '';
      startIndex = 4;
    }
    // Case 3: Single STT hoặc mã máy ở cột 0 (VD: 60 | cgweh128ve | pass hoặc f02 | user | pass hoặc 1 | mail@hotmail.com | pass)
    else if (
      (/^\d{1,5}$/.test(parts[0]) || MACHINE_PREFIX_RE.test(parts[0])) &&
      parts.length >= 3 &&
      !(parts[1] || '').startsWith('M.C') &&
      (!PlatformRules.isValidEmail(parts[1] || '') || platform === 'MAIL' || !AccountParser.isExplicitDefaultPlatform(context))
    ) {
      if (MACHINE_PREFIX_RE.test(parts[0])) {
        machineId = parts[0];
      }
      username = parts[1];
      password = parts[2] || '';
      startIndex = 3;
    }

    // Nếu username chính là 1 email hợp lệ (VD: argelahudonkcw@outlook.com|pass|M.C...|uuid)
    // và không có cookie Shopee/TikTok/FB và không bị default_platform khóa cứng -> phân loại chuẩn là MAIL
    if (PlatformRules.isValidEmail(username)) {
      if (!email) email = username;
      if (!AccountParser.isExplicitDefaultPlatform(context) && !AccountParser.detectExclusiveCookiePlatform(trimmed)) {
        platform = 'MAIL';
      }
    }

    for (let i = startIndex; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;

      // 1. Nhận diện Cookie độc quyền (Shopee / TikTok / Facebook)
      if (ANY_COOKIE_RE.test(part)) {
        cookie = part;
        continue;
      }

      // 2. Nhận diện Session Artifact / Token Boxphone (Dạng M.C506_BAY... hoặc JWT/Token dài)
      if (part.startsWith('M.C') || (part.length > 60 && !part.includes('@') && !part.includes(' '))) {
        sessionToken = part;
        token = part;
        continue;
      }

      // 3. Nhận diện Email hợp lệ (dùng RFC validator thay vì .includes('@') để tránh bắt nhầm password chứa '@')
      if (PlatformRules.isValidEmail(part)) {
        if (!email) {
          email = part;
          if (i + 1 < parts.length) {
            const nextPart = parts[i + 1];
            const isCookieOrSpecial = ANY_COOKIE_RE.test(nextPart) ||
              PHONE_RE.test(nextPart) ||
              MACHINE_ID_RE.test(nextPart) ||
              UUID_RE.test(nextPart) ||
              /^n\/a$/i.test(nextPart) ||
              PlatformRules.isValidEmail(nextPart);
            if (nextPart && !nextPart.startsWith('M.C') && !isCookieOrSpecial && nextPart.length < 50) {
              emailPassword = nextPart;
              i++;
            }
          }
        } else if (part.toLowerCase() !== email.toLowerCase()) {
          if (!recoveryEmail) {
            recoveryEmail = part;
            customMetadata['recovery_email'] = part;
          } else {
            customMetadata[`alias_email_${i}`] = part;
          }
        }
        continue;
      }

      // 4. Nhận diện Mã Máy Boxphone (Dạng p2k1, f02, Box 1, Máy 1)
      if (MACHINE_ID_RE.test(part)) {
        machineId = part;
        continue;
      }

      // 5. Nhận diện Số điện thoại (+84..., 84..., 0...)
      if (PHONE_RE.test(part)) {
        phone = part;
        continue;
      }

      // 6. Nhận diện UUID thiết bị
      if (UUID_RE.test(part)) {
        customMetadata['device_uuid'] = part;
        continue;
      }

      // 7. Nhận diện Token thường (hoặc FB EAA token)
      if (!token && (FB_TOKEN_RE.test(part) || (part.length >= 30 && !cookie && !part.includes(' ')))) {
        token = part;
        continue;
      }

      // 8. Nếu chưa có pass mail và gặp chuỗi hợp lệ
      if (email && !emailPassword && part.length < 35 && !part.includes(' ') && !/^n\/a$/i.test(part)) {
        emailPassword = part;
        continue;
      }

      // Gom các trường còn lại vào metadata
      customMetadata[`extra_field_${i}`] = part;
    }

    if (parts.length >= 6 && !cookie && ANY_COOKIE_RE.test(parts[5])) {
      cookie = parts[5];
    }

    const cleanDisplayUsername = UsernameNormalizer.stripInvisible(username);
    const usernameNorm = UsernameNormalizer.normalize(cleanDisplayUsername);
    const isValid = PlatformRules.isValidUsername(platform, usernameNorm) && UsernameNormalizer.isValid(usernameNorm, platform);

    return {
      raw: rawLine,
      line_number: lineNumber,
      platform,
      username: cleanDisplayUsername,
      username_normalized: usernameNorm,
      password: password || undefined,
      phone: phone || undefined,
      cookie: cookie || undefined,
      token: token || undefined,
      session_token: sessionToken || undefined,
      machine_id: machineId || undefined,
      email: email || undefined,
      email_password: emailPassword || undefined,
      recovery_email: recoveryEmail || undefined,
      custom_metadata: Object.keys(customMetadata).length > 0 ? customMetadata : undefined,
      is_valid: isValid,
      error_reason: isValid ? undefined : 'INVALID_USERNAME'
    };
  }

  /**
   * Bóc tách 1 hàng mảng Cell từ Google Sheets / Excel (Column-Agnostic & Anti-Corruption)
   */
  static parseRow(
    row: any[],
    lineNumber = 1,
    context?: { source_file?: string; source_tab?: string; default_platform?: string }
  ): IParsedAccountLine {
    const cleanCells: string[] = (row || []).map(extractCellText);
    const rawLine = cleanCells.join('|');
    const nonEmpty = cleanCells.filter(c => c.length > 0);

    if (nonEmpty.length === 0) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: AccountParser.detectPlatform(rawLine, context),
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'EMPTY_ROW'
      };
    }

    // 0. Chặn sớm Proxy / Order-ID / Header / dòng chỉ có STT
    const firstNonEmpty = nonEmpty[0];
    if (PROXY_RE.test(firstNonEmpty)) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'INVALID_PROXY_ROW'
      };
    }
    if (/^order:/i.test(firstNonEmpty)) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'INVALID_ORDER_ROW'
      };
    }
    if (nonEmpty.length === 1 && /^\d+$/.test(firstNonEmpty)) {
      return {
        raw: rawLine,
        line_number: lineNumber,
        platform: 'OTHER',
        username: '',
        username_normalized: '',
        is_valid: false,
        error_reason: 'EMPTY_STT_ROW'
      };
    }
    if (HEADER_OR_JUNK_RE.test(firstNonEmpty)) {
      // Đảm bảo không bỏ nhầm hàng có dữ liệu thực ở các cột sau nếu chỉ là dấu '-' hay STT
      const hasRealCredentialLater = cleanCells.some(c =>
        ANY_COOKIE_RE.test(c) || PlatformRules.isValidEmail(c) || c.includes('|')
      );
      if (!hasRealCredentialLater || /^(?:thông tin acc|thong tin acc|tên đăng nhập|ten dang nhap|tài khoản|tai khoan|username|stt)$/i.test(firstNonEmpty)) {
        return {
          raw: rawLine,
          line_number: lineNumber,
          platform: 'OTHER',
          username: '',
          username_normalized: '',
          is_valid: false,
          error_reason: 'INVALID_FORMULA_OR_HEADER'
        };
      }
    }

    let platform = AccountParser.detectPlatform(rawLine, context);

    // 0.1 Dòng chỉ có 1 ô duy nhất chứa dấu '|' (VD: ['ductoan120120|Toan131120@|+84...|0|0'], ['yn9962|anhyeuem.99'], ['mail@outlook.com|pass|M.C...|uuid'])
    if (nonEmpty.length === 1 && nonEmpty[0].includes('|')) {
      const parsed = AccountParser.parseLine(nonEmpty[0], lineNumber, context);
      parsed.raw = rawLine;
      return parsed;
    }

    // 0.2 Dòng có 2 ô: [STT hoặc Mã máy, chuỗi_pipe_đầy_đủ]
    if (nonEmpty.length === 2 && (/^\d{1,5}$/.test(nonEmpty[0]) || MACHINE_PREFIX_RE.test(nonEmpty[0])) && nonEmpty[1].includes('|')) {
      const parsed = AccountParser.parseLine(nonEmpty[1], lineNumber, context);
      if (MACHINE_PREFIX_RE.test(nonEmpty[0]) && !parsed.machine_id) {
        parsed.machine_id = nonEmpty[0];
      }
      parsed.raw = rawLine;
      return parsed;
    }

    // 0.3 Ô dữ liệu đầu tiên (sau STT / mã máy / ô trống) chứa chuỗi "user|pass..." (VD: ['f02', '93h1ult3ub|Sam11223344', 'email|pass|M.C...|uuid'] hoặc ['user|pass|email|mailpass', 'Duyên', 'Không Mã'])
    let firstDataIdx = -1;
    let leadingMachineId = '';
    for (let i = 0; i < cleanCells.length; i++) {
      const c = cleanCells[i];
      if (!c) continue;
      if (MACHINE_PREFIX_RE.test(c) && firstDataIdx === -1 && i <= 1) {
        leadingMachineId = c;
        continue;
      }
      if (/^\d{1,5}$/.test(c) && firstDataIdx === -1 && i <= 1) {
        continue;
      }
      firstDataIdx = i;
      break;
    }

    if (firstDataIdx !== -1 && cleanCells[firstDataIdx].includes('|')) {
      const firstCell = cleanCells[firstDataIdx];
      const firstToken = firstCell.split('|')[0]?.trim() || '';
      if (
        firstToken &&
        !firstToken.startsWith('M.C') &&
        !ANY_COOKIE_RE.test(firstToken) &&
        (!PlatformRules.isValidEmail(firstToken) || platform === 'MAIL') &&
        PlatformRules.isValidUsername(platform, firstToken)
      ) {
        const parsed = AccountParser.parseLine(firstCell, lineNumber, {
          ...context,
          // Giữ platform đã phát hiện trên toàn dòng (phòng trường hợp cookie nằm ở ô sau)
          default_platform: context?.default_platform && context.default_platform.toUpperCase() !== 'AUTO'
            ? context.default_platform
            : platform
        });
        if (leadingMachineId && !parsed.machine_id) parsed.machine_id = leadingMachineId;
        const extraMeta: Record<string, any> = { ...(parsed.custom_metadata || {}) };

        // Thu thập thêm email / pass mail / token / cookie / note từ các ô còn lại (unpack cả ô chứa '|')
        for (let i = 0; i < cleanCells.length; i++) {
          if (i === firstDataIdx) continue;
          const c = cleanCells[i];
          if (!c || c === leadingMachineId) continue;
          const tokens = c.includes('|') ? c.split('|').map(s => UsernameNormalizer.stripInvisible(s)) : [c];
          for (let t = 0; t < tokens.length; t++) {
            const sp = tokens[t];
            if (!sp || /^n\/a$/i.test(sp)) continue;
            if (ANY_COOKIE_RE.test(sp) && !parsed.cookie) {
              parsed.cookie = sp;
            } else if (sp.startsWith('M.C') || (sp.length > 60 && !sp.includes('@') && !sp.includes(' '))) {
              if (!parsed.session_token) parsed.session_token = sp;
              if (!parsed.token) parsed.token = sp;
            } else if (PlatformRules.isValidEmail(sp)) {
              if (!parsed.email) {
                parsed.email = sp;
                const nextSp = tokens[t + 1];
                if (nextSp && !PlatformRules.isValidEmail(nextSp) && !nextSp.startsWith('M.C') && !ANY_COOKIE_RE.test(nextSp) && !UUID_RE.test(nextSp) && nextSp.length < 50) {
                  parsed.email_password = nextSp;
                  t++;
                }
              } else if (sp.toLowerCase() !== parsed.email.toLowerCase() && !parsed.recovery_email) {
                parsed.recovery_email = sp;
                extraMeta['recovery_email'] = sp;
              }
            } else if (UUID_RE.test(sp)) {
              extraMeta['device_uuid'] = sp;
            } else if (MACHINE_ID_RE.test(sp) && !parsed.machine_id) {
              parsed.machine_id = sp;
            } else if (PHONE_RE.test(sp) && !parsed.phone) {
              parsed.phone = sp;
            } else if (parsed.email && !parsed.email_password && sp.length < 35 && !sp.includes(' ') && c.includes('|')) {
              parsed.email_password = sp;
            }
          }
        }

        if (Object.keys(extraMeta).length > 0) parsed.custom_metadata = extraMeta;
        parsed.raw = rawLine;
        return parsed;
      }
    }

    // 0.4 Mở rộng (Unpack) các ô gộp dạng "email|passMail|M.C...|uuid" hoặc "user|pass|email|pass|cookie" ở cột >= 2
    // KHÔNG BAO GIỜ vứt bỏ cột 0/1 (username/password) như bug pipeCell cũ!
    const cells: string[] = [];
    for (let i = 0; i < cleanCells.length; i++) {
      const c = cleanCells[i];
      if (
        i >= 2 &&
        c.includes('|') &&
        (c.split('|').some(p => PlatformRules.isValidEmail(p.trim())) || c.includes('M.C') || ANY_COOKIE_RE.test(c))
      ) {
        const unpacked = c.split('|').map(s => UsernameNormalizer.stripInvisible(s));
        cells.push(...unpacked);
      } else {
        cells.push(c);
      }
    }

    let username = '';
    let password = '';
    let phone = '';
    let cookie = '';
    let token = '';
    let sessionToken = '';
    let email = '';
    let emailPassword = '';
    let recoveryEmail = '';
    let machineId = '';
    let product = '';
    let note = '';
    let coins = '';
    const customMetadata: Record<string, any> = {};

    // 1. Phân tích TikTok Boxphone có SĐT ở cột 0: SĐT | [] | Username | Email | Pass | M.C...
    if (PHONE_RE.test(cells[0]) && (cells[1] === '[]' || cells[1] === '' || /^[a-zA-Z0-9._]{2,24}$/.test(cells[1]))) {
      const uIdx = (cells[1] === '[]' || cells[1] === '') ? 2 : 1;
      phone = cells[0];
      username = cells[uIdx] || '';
      if (cells[uIdx + 1] && PlatformRules.isValidEmail(cells[uIdx + 1])) {
        email = cells[uIdx + 1];
        if (cells[uIdx + 2] && !cells[uIdx + 2].startsWith('M.C')) password = cells[uIdx + 2];
      } else {
        password = cells[uIdx + 1] || '';
      }
      for (let i = uIdx; i < cells.length; i++) {
        if (cells[i].startsWith('M.C')) {
          sessionToken = cells[i];
          token = cells[i];
        } else if (UUID_RE.test(cells[i])) {
          customMetadata['device_uuid'] = cells[i];
        }
      }
    }
    // 2. Phân tích TikTok/Shopee có STT ở cột 0 + Token M.C...: STT | Username | Pass | Email | PassMail | M.C...
    else if (/^\d{1,5}$/.test(cells[0]) && cells.length >= 4 && cells.some(c => c.startsWith('M.C'))) {
      username = cells[1] || '';
      password = cells[2] || '';
      for (let i = 3; i < cells.length; i++) {
        if (PlatformRules.isValidEmail(cells[i])) {
          if (!email) {
            email = cells[i];
            let nextIdx = i + 1;
            while (nextIdx < cells.length && cells[nextIdx].toLowerCase() === email.toLowerCase()) nextIdx++;
            if (nextIdx < cells.length && cells[nextIdx] && !PlatformRules.isValidEmail(cells[nextIdx]) && !cells[nextIdx].startsWith('M.C') && !UUID_RE.test(cells[nextIdx]) && cells[nextIdx].length < 40) {
              emailPassword = cells[nextIdx];
            }
          } else if (cells[i].toLowerCase() !== email.toLowerCase() && !recoveryEmail) {
            recoveryEmail = cells[i];
            customMetadata['recovery_email'] = cells[i];
          }
        } else if (cells[i].startsWith('M.C')) {
          sessionToken = cells[i];
          token = cells[i];
        } else if (UUID_RE.test(cells[i])) {
          customMetadata['device_uuid'] = cells[i];
        }
      }
    }
    // 3. Phân tích Double STT trong Shopee: 0 | 25 | Username | Pass | Phone | Email | PassMail | Cookie
    // Chỉ áp dụng khi cells[2] thực sự là username hợp lệ (tránh nhầm dòng đặt đơn "1 | 1 | NN Vĩnh Đạt Triệu | ... | user|pass")
    else if (/^\d+$/.test(cells[0]) && /^\d+$/.test(cells[1]) && cells.length >= 5 && PlatformRules.isValidUsername(platform, cells[2])) {
      username = cells[2];
      password = cells[3] || '';
      phone = PHONE_RE.test(cells[4]) ? cells[4] : '';
      for (let i = 4; i < cells.length; i++) {
        if (PlatformRules.isValidEmail(cells[i])) {
          if (!email) {
            email = cells[i];
            if (i + 1 < cells.length && cells[i + 1] && !PlatformRules.isValidEmail(cells[i + 1]) && !ANY_COOKIE_RE.test(cells[i + 1])) {
              emailPassword = cells[i + 1];
            }
          } else if (cells[i].toLowerCase() !== email.toLowerCase() && !recoveryEmail) {
            recoveryEmail = cells[i];
            customMetadata['recovery_email'] = cells[i];
          }
        }
        if (ANY_COOKIE_RE.test(cells[i])) {
          cookie = cells[i];
        }
      }
    }
    // 4. Định dạng 6 cột chuẩn Shopee: [STT?], Username, Password, [Phone?], Email, Pass Mail, Cookie
    else if (cells.length >= 6 && ANY_COOKIE_RE.test(cells[5])) {
      if (/^\d+$/.test(cells[0]) && PlatformRules.isValidEmail(cells[3])) {
        username = cells[1];
        password = cells[2];
        email = cells[3];
        emailPassword = cells[4];
        cookie = cells[5];
      } else {
        username = cells[0];
        password = cells[1];
        phone = PHONE_RE.test(cells[2]) ? cells[2] : '';
        email = PlatformRules.isValidEmail(cells[3]) ? cells[3] : '';
        emailPassword = !PlatformRules.isValidEmail(cells[4]) ? cells[4] : '';
        cookie = cells[5];
      }
      for (let k = 6; k < cells.length; k++) {
        const val = cells[k];
        if (val.toLowerCase().includes('xu') || (/^\d+$/.test(val) && Number(val) <= 500000)) {
          coins = val;
          break;
        }
      }
    }
    // 5. Định dạng 7 cột chuẩn Shopee (có thể có recovery email ở cột 5)
    else if (cells.length >= 7 && ANY_COOKIE_RE.test(cells[6])) {
      if (/^\d+$/.test(cells[0])) {
        username = cells[1];
        password = cells[2];
        phone = PHONE_RE.test(cells[3]) ? cells[3] : '';
        email = PlatformRules.isValidEmail(cells[4]) ? cells[4] : '';
        emailPassword = !PlatformRules.isValidEmail(cells[5]) ? cells[5] : '';
        cookie = cells[6];
      } else {
        username = cells[0];
        password = cells[1];
        phone = PHONE_RE.test(cells[2]) ? cells[2] : '';
        if (PlatformRules.isValidEmail(cells[3])) {
          email = cells[3];
          if (PlatformRules.isValidEmail(cells[4]) && cells[4].toLowerCase() !== email.toLowerCase()) {
            recoveryEmail = cells[4];
            customMetadata['recovery_email'] = cells[4];
          } else {
            emailPassword = cells[4];
            if (PlatformRules.isValidEmail(cells[5]) && cells[5].toLowerCase() !== email.toLowerCase()) {
              recoveryEmail = cells[5];
              customMetadata['recovery_email'] = cells[5];
            }
          }
        } else if (PlatformRules.isValidEmail(cells[4])) {
          email = cells[4];
          emailPassword = !PlatformRules.isValidEmail(cells[5]) ? cells[5] : '';
        }
        cookie = cells[6];
      }
      for (let k = 7; k < cells.length; k++) {
        const val = cells[k];
        if (val.toLowerCase().includes('xu') || (/^\d+$/.test(val) && Number(val) <= 500000)) {
          coins = val;
          break;
        }
      }
    }
    // 6. Content-Aware Dynamic Parsing (dùng PlatformRules.isValidEmail thay vì .includes('@'))
    else {
      let emailIdx = -1;
      for (let i = 0; i < cells.length; i++) {
        if (PlatformRules.isValidEmail(cells[i])) {
          email = cells[i];
          emailIdx = i;
          break;
        }
      }

      if (emailIdx !== -1) {
        // Bỏ qua các ô trùng chính email đó ngay kế tiếp (VD: sheet 4/7 có [email, email, passMail, M.C...])
        let afterStartIdx = emailIdx + 1;
        while (afterStartIdx < cells.length && cells[afterStartIdx].toLowerCase() === email.toLowerCase()) {
          afterStartIdx++;
        }

        if (afterStartIdx < cells.length && cells[afterStartIdx]) {
          const nextCell = cells[afterStartIdx];
          const isCookieOrSpecial = ANY_COOKIE_RE.test(nextCell) ||
            PHONE_RE.test(nextCell) ||
            UUID_RE.test(nextCell) ||
            nextCell.startsWith('M.C') ||
            /^n\/a$/i.test(nextCell) ||
            PlatformRules.isValidEmail(nextCell);
          if (!isCookieOrSpecial && nextCell.length < 50) {
            emailPassword = nextCell;
            afterStartIdx++;
          }
        }

        const beforeCells = cells.slice(0, emailIdx).filter(c => c.length > 0);
        // Bỏ qua toàn bộ các cột số thuần / mã máy ở đầu (VD: tong.xlsx có [40800 (xu), 45 (STT), username, pass, phone])
        let bStart = 0;
        while (
          bStart < beforeCells.length - 1 &&
          (/^\d{1,7}$/.test(beforeCells[bStart]) || MACHINE_PREFIX_RE.test(beforeCells[bStart]))
        ) {
          if (MACHINE_PREFIX_RE.test(beforeCells[bStart]) && !machineId) {
            machineId = beforeCells[bStart];
          } else if (/^\d{4,6}$/.test(beforeCells[bStart]) && !coins && bStart === 0 && /^\d{1,4}$/.test(beforeCells[bStart + 1] || '')) {
            coins = beforeCells[bStart];
          }
          bStart++;
        }
        const trimmedBefore = beforeCells.slice(bStart);
        if (trimmedBefore.length >= 2) {
          username = trimmedBefore[0];
          password = trimmedBefore[1];
          for (let bIdx = 2; bIdx < trimmedBefore.length; bIdx++) {
            const bc = trimmedBefore[bIdx];
            if (!phone && PHONE_RE.test(bc)) phone = bc;
            else if (!cookie && ANY_COOKIE_RE.test(bc)) cookie = bc;
            else if (!machineId && MACHINE_ID_RE.test(bc)) machineId = bc;
          }
        } else if (trimmedBefore.length === 1) {
          username = trimmedBefore[0];
        } else if (beforeCells.length === 0) {
          // Email ở ngay cột đầu tiên -> Tài khoản MAIL thuần (nếu không bị default_platform ép cứng)
          username = email;
          password = emailPassword;
          if (!AccountParser.isExplicitDefaultPlatform(context) && !AccountParser.detectExclusiveCookiePlatform(rawLine)) {
            platform = 'MAIL';
          }
        }

        const afterCells = cells.slice(afterStartIdx);
        afterCells.forEach((c) => {
          if (!c || /^n\/a$/i.test(c)) return;
          if (ANY_COOKIE_RE.test(c)) {
            if (!cookie) cookie = c;
          } else if (c.startsWith('M.C') || (c.length > 60 && !c.includes('@') && !c.includes(' '))) {
            if (!sessionToken) sessionToken = c;
            if (!token) token = c;
          } else if (UUID_RE.test(c)) {
            customMetadata['device_uuid'] = c;
          } else if (PlatformRules.isValidEmail(c)) {
            if (c.toLowerCase() !== email.toLowerCase() && !recoveryEmail) {
              recoveryEmail = c;
              customMetadata['recovery_email'] = c;
            }
          } else if (MACHINE_ID_RE.test(c)) {
            machineId = c;
          } else if (!phone && PHONE_RE.test(c)) {
            phone = c;
          } else if (c.toLowerCase().includes('xu') || (/^\d+$/.test(c) && Number(c) <= 500000)) {
            coins = c;
          } else if (!product && c.length > 2 && isNaN(Number(c)) && !c.includes('=')) {
            product = c;
          } else {
            note += (note ? ' | ' : '') + c;
          }
        });
      } else {
        let uIdx = 0;
        while (uIdx < cells.length && !cells[uIdx]) uIdx++;
        if (uIdx < cells.length && (/^\d+$/.test(cells[uIdx]) || MACHINE_PREFIX_RE.test(cells[uIdx])) && uIdx + 1 < cells.length) {
          if (MACHINE_PREFIX_RE.test(cells[uIdx])) machineId = cells[uIdx];
          uIdx++;
        }
        username = cells[uIdx] || '';
        password = cells[uIdx + 1] || '';
        for (let k = uIdx + 2; k < cells.length; k++) {
          const c = cells[k];
          if (!c || /^n\/a$/i.test(c)) continue;
          if (ANY_COOKIE_RE.test(c)) {
            cookie = c;
          } else if (c.startsWith('M.C') || (c.length > 60 && !c.includes('@') && !c.includes(' '))) {
            sessionToken = c;
            token = c;
          } else if (UUID_RE.test(c)) {
            customMetadata['device_uuid'] = c;
          } else if (!phone && PHONE_RE.test(c)) {
            phone = c;
          } else if (MACHINE_ID_RE.test(c)) {
            machineId = c;
          } else if (c.toLowerCase().includes('xu') || (/^\d+$/.test(c) && Number(c) <= 500000)) {
            coins = c;
          }
        }
      }
    }

    // Không bao giờ nhận URL (http://, https://) làm mật khẩu (VD: Báo cáo seeding Facebook có link bài viết/profile ở cột 1)
    if (password && /^https?:\/\//i.test(password.trim())) {
      password = '';
    }

    // 7. Fallback cứu hộ cho các bảng đặt đơn hoặc seeding có ô "username|password" nằm ở cột sau (VD: NN-Đặt Đơn T6 | Tháng 6, Báo cáo seeding team Mai)
    if (!PlatformRules.isValidUsername(platform, username) || !password) {
      const embeddedUserPassCell = cleanCells.find(c => {
        if (!c || !c.includes('|')) return false;
        const p = c.split('|').map(s => UsernameNormalizer.stripInvisible(s));
        return (
          p.length >= 2 &&
          p[0] &&
          p[1] &&
          !/^https?:\/\//i.test(p[1]) &&
          !PlatformRules.isValidEmail(p[0]) &&
          !p[0].startsWith('M.C') &&
          PlatformRules.isValidUsername(platform, p[0])
        );
      });
      if (embeddedUserPassCell) {
        const subParsed = AccountParser.parseLine(embeddedUserPassCell, lineNumber, {
          ...context,
          default_platform: context?.default_platform && context.default_platform.toUpperCase() !== 'AUTO'
            ? context.default_platform
            : platform
        });
        if (subParsed.is_valid) {
          username = subParsed.username;
          password = subParsed.password || password;
          if (!email && subParsed.email) email = subParsed.email;
          if (!emailPassword && subParsed.email_password) emailPassword = subParsed.email_password;
          if (!cookie && subParsed.cookie) cookie = subParsed.cookie;
          if (!phone && subParsed.phone) phone = subParsed.phone;
        }
      }
    }

    // Quét bổ sung Cookie & Phone nếu chưa tìm thấy ở các cột bất kỳ
    if (!cookie) {
      const cookieCell = cells.find(c => ANY_COOKIE_RE.test(c));
      if (cookieCell) cookie = cookieCell;
    }
    if (!phone) {
      const phoneCell = cells.find(c => PHONE_RE.test(c) && c !== username);
      if (phoneCell) phone = phoneCell;
    }

    // Loại trừ username bị lệch format (cho phép @ khi platform === 'MAIL')
    if (
      username &&
      (
        (platform !== 'MAIL' && username.includes('@')) ||
        ANY_COOKIE_RE.test(username) ||
        username.length > (platform === 'MAIL' ? 64 : (platform === 'FACEBOOK' ? 50 : 35))
      )
    ) {
      username = '';
    }

    if (coins) customMetadata['coins'] = coins;
    if (product) customMetadata['product'] = product;
    if (note) customMetadata['note'] = note;

    const cleanDisplayUsername = UsernameNormalizer.stripInvisible(username);
    const usernameNorm = UsernameNormalizer.normalize(cleanDisplayUsername);
    const isValid = PlatformRules.isValidUsername(platform, usernameNorm) && UsernameNormalizer.isValid(usernameNorm, platform);

    return {
      raw: rawLine,
      line_number: lineNumber,
      platform,
      username: cleanDisplayUsername,
      username_normalized: usernameNorm,
      password: password || undefined,
      phone: phone || undefined,
      cookie: cookie || undefined,
      token: token || undefined,
      session_token: sessionToken || undefined,
      machine_id: machineId || undefined,
      email: email || undefined,
      email_password: emailPassword || undefined,
      recovery_email: recoveryEmail || undefined,
      custom_metadata: Object.keys(customMetadata).length > 0 ? customMetadata : undefined,
      is_valid: isValid,
      error_reason: isValid ? undefined : 'INVALID_USERNAME'
    };
  }

  static parseText(content: string, context?: { source_file?: string; source_tab?: string; default_platform?: string }): IParsedAccountLine[] {
    const lines = content.split(/\r?\n/);
    const results: IParsedAccountLine[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (UsernameNormalizer.stripInvisible(line).length === 0) continue;
      results.push(AccountParser.parseLine(line, i + 1, context));
    }

    return results;
  }
}
