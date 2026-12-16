/**
 * DOMAIN RULE ENGINE FOR ARMS MULTI-PLATFORM MMO ACCOUNTS
 * Centralized specifications for validation, data integrity, and junk detection.
 */

/**
 * Nền tảng mặc định khi không thể xác định chắc chắn.
 * Hệ thống MMO chủ yếu quản lý Shopee nên mặc định là SHOPEE.
 * TẤT CẢ service đều phải dùng hằng số này thay cho hardcode string.
 */
export const PLATFORM_FALLBACK_DEFAULT = 'SHOPEE' as const;

/** Danh sách các nền tảng được hỗ trợ (Single source of truth) */
export const SUPPORTED_PLATFORMS = ['SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL', 'OTHER'] as const;
export type SupportedPlatform = typeof SUPPORTED_PLATFORMS[number];

export interface IFieldValidationResult {
  isValid: boolean;
  reason?: string;
}

export const ShopeeRules = {
  // Shopee username: 4 to 30 characters, alphanumeric with dots and underscores, cannot be purely numeric or IPv4
  isValidUsername: (u: string): boolean => {
    if (!u || typeof u !== 'string') return false;
    const clean = u.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (clean.length < 4 || clean.length > 30) return false;
    if (/^\d+$/.test(clean)) return false; // Pure machine number or STT
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) return false; // IPv4 proxy address
    if (/^\d{1,4}(?:[./-]\d{1,4}){1,2}$/.test(clean)) return false; // Date/decimal string (19.08, 04.09)
    return /^[a-zA-Z0-9._]{4,30}$/.test(clean);
  },

  // Shopee cookie: Must contain SPC_F / SPC_EC / SPC_ST core identifier or .shopee.vn
  isValidCookie: (c: string): boolean => {
    if (!c || typeof c !== 'string') return false;
    return /SPC_(?:F|EC|ST)=[a-zA-Z0-9._%+\/-]{10,}/i.test(c) || /\.shopee\.vn/i.test(c);
  },

  // Shopee password: 6 to 50 characters, non-whitespace
  isValidPassword: (p: string): boolean => {
    return typeof p === 'string' && p.length >= 6 && p.length <= 50 && !/\s/.test(p);
  },

  // Phone number: Vietnam/International format (9-12 digits, optional leading +)
  isValidPhone: (phone: string): boolean => {
    if (!phone || typeof phone !== 'string') return false;
    return /^\+?(84|0)[0-9]{8,11}$/.test(phone.trim());
  }
};

export const TikTokRules = {
  // TikTok username: 2 to 24 characters, alphanumeric with dots and underscores, not IPv4
  isValidUsername: (u: string): boolean => {
    if (!u || typeof u !== 'string') return false;
    const clean = u.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (clean.length < 2 || clean.length > 24) return false;
    if (/^\d+$/.test(clean)) return false;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) return false;
    if (/^\d{1,4}(?:[./-]\d{1,4}){1,2}$/.test(clean)) return false;
    return /^[a-zA-Z0-9._]{2,24}$/.test(clean);
  },

  // TikTok cookie: Must contain ttwid, odin_tt, passport_csrf_token, perf_feed_cache, or sessionid
  isValidCookie: (c: string): boolean => {
    if (!c || typeof c !== 'string') return false;
    return (
      /ttwid=[a-zA-Z0-9_%-]{10,}/i.test(c) ||
      /odin_tt=[a-zA-Z0-9_%-]{10,}/i.test(c) ||
      /passport_csrf_token=[a-zA-Z0-9_%-]{10,}/i.test(c) ||
      /perf_feed_cache=/i.test(c) ||
      /sessionid=[a-zA-Z0-9]{20,}/i.test(c)
    );
  }
};

export const FacebookRules = {
  // Facebook username or numeric UID (10-20 digits)
  isValidUsername: (u: string): boolean => {
    if (!u || typeof u !== 'string') return false;
    const clean = u.trim();
    if (/^\d{10,20}$/.test(clean)) return true; // Numeric UID
    if (/^\d{1,4}(?:[./-]\d{1,4}){1,2}$/.test(clean)) return false; // Date/decimal string (19.08, 04.09)
    return /^[a-zA-Z0-9.]{5,50}$/.test(clean);
  },

  // Facebook cookie: Must contain c_user and xs
  isValidCookie: (c: string): boolean => {
    if (!c || typeof c !== 'string') return false;
    return /c_user=\d+/i.test(c) && /xs=[^;]+/i.test(c);
  },

  // Facebook token: Starts with EAA
  isValidToken: (t: string): boolean => {
    if (!t || typeof t !== 'string') return false;
    return /^EAA[a-zA-Z0-9]{30,}/.test(t.trim());
  }
};

export const MailRules = {
  // Standard RFC Email specification
  isValidEmail: (e: string): boolean => {
    if (!e || typeof e !== 'string') return false;
    return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(e.trim());
  },

  isValidPassword: (p: string): boolean => {
    return typeof p === 'string' && p.length >= 6 && p.length <= 50;
  }
};

export class PlatformRules {
  /**
   * Universal email validator
   */
  static isValidEmail(email: string): boolean {
    return MailRules.isValidEmail(email);
  }

  /**
   * Universal username validator based on platform specification
   */
  static isValidUsername(platform: string | undefined, username: string): boolean {
    if (!username || typeof username !== 'string') return false;
    const clean = username.replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200D\uFEFF]/g, '').trim();
    if (!clean) return false;

    // Reject known table headers, Excel formula errors, and separators
    if (/^[_\-=\*\.\,\#\s]+$/.test(clean)) return false;
    if (/^#(value!|ref!|n\/a|name\?|div\/0!|null!|num!)$/i.test(clean)) return false;
    if ([
      'stt', 'username', 'user', 'password', 'cookie', 'token', 'email',
      'tai khoan', 'tài khoản', 'thong tin acc', 'thông tin acc',
      'ten nguoi nhan', 'tên người nhận', 'mật khẩu', 'mat khau', 'n/a', 'none'
    ].includes(clean.toLowerCase())) return false;

    // Reject IPv4 / Proxy addresses and order IDs / strings with colons
    if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(clean)) return false;
    if (/^order:/i.test(clean) || clean.includes(':')) return false;

    const upperPlatform = (platform || 'GENERAL').toUpperCase();

    // Reject pure numbers / STT numbers (except Facebook numeric UID 10-20 digits)
    if (/^\d+$/.test(clean)) {
      if (upperPlatform === 'FACEBOOK' && /^\d{10,20}$/.test(clean)) return true;
      return false;
    }

    // Reject Boxphone session tokens mistakenly parsed as username (Rule 10)
    if (/^m\.c/i.test(clean) || /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(clean)) return false;

    // Reject URLs and full cookies mistakenly pasted into username (case-insensitive)
    if (/spc_f=|spc_ec=|spc_st=|\.shopee\.vn|http:\/\/|https:\/\/|ttwid=|odin_tt=|passport_csrf_token|c_user=/i.test(clean)) {
      return false;
    }

    switch (upperPlatform) {
      case 'SHOPEE':
        return ShopeeRules.isValidUsername(clean);
      case 'TIKTOK':
        return TikTokRules.isValidUsername(clean);
      case 'FACEBOOK':
        return FacebookRules.isValidUsername(clean);
      case 'MAIL':
        return MailRules.isValidEmail(clean) || (/^[a-zA-Z0-9._\-]{3,64}$/.test(clean) && !/^\d+$/.test(clean));
      default:
        // General fallback
        return /^[a-zA-Z0-9._\-]{3,35}$/.test(clean) && !/^\d+$/.test(clean);
    }
  }

  /**
   * Determines if an account record possesses core executable credentials
   */
  static hasCoreCredentials(account: {
    password_enc?: string | null;
    cookie_enc?: string | null;
    token_enc?: string | null;
    session_token?: string | null;
  }): boolean {
    return !!(account.password_enc || account.cookie_enc || account.token_enc || account.session_token);
  }

  /**
   * Generates a comprehensive MongoDB query filter to find ALL corrupted / invalid accounts across ALL fields
   */
  static getCorruptedMongoFilter(platform?: string, includeInactive = false): Record<string, any> {
    const upperPlatform = (platform && platform !== 'ALL') ? platform.toUpperCase() : null;

    const conditions: any[] = [
      // 1. Vi phạm quy luật USERNAME theo từng nền tảng cụ thể (kể cả khi lọc ALL)
      {
        $and: [
          { platform: 'SHOPEE' },
          { username: { $not: { $regex: '^[a-zA-Z0-9._]{4,30}$' } } }
        ]
      },
      {
        $and: [
          { platform: 'TIKTOK' },
          { username: { $not: { $regex: '^[a-zA-Z0-9._]{2,24}$' } } }
        ]
      },
      {
        $and: [
          { platform: 'FACEBOOK' },
          { username: { $not: { $regex: '^[a-zA-Z0-9.]{5,50}$|^\\d{10,20}$' } } }
        ]
      },
      {
        $and: [
          { platform: 'MAIL' },
          { username: { $not: { $regex: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$|^[a-zA-Z0-9._\\-]{3,64}$' } } }
        ]
      },
      {
        $and: [
          { platform: { $nin: ['SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL'] } },
          { username: { $not: { $regex: '^[a-zA-Z0-9._\\-]{3,35}$' } } }
        ]
      },
      // STT thuần số (trừ Facebook UID)
      {
        $and: [
          { platform: { $ne: 'FACEBOOK' } },
          { username: { $regex: '^\\s*[0-9]+\\s*$' } }
        ]
      },
      // IPv4 / Proxy bị lọt làm username
      { username: { $regex: '^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}(:\\d+)?$' } },
      // Boxphone token M.C... hoặc chứa dấu : (ORDER:..., proxy)
      { username: { $regex: '^m\\.c|:', $options: 'i' } },
      { username: { $in: [null, ''] } },

      // 2. Vi phạm quy luật EMAIL (Có email nhưng không đúng chuẩn RFC email)
      {
        $and: [
          { email: { $nin: [null, ''] } },
          { email: { $not: { $regex: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$' } } }
        ]
      }
    ];

    const andConditions: any[] = [{ $or: conditions }];
    if (!includeInactive) {
      andConditions.push({ status: { $nin: ['BLACKLISTED', 'TRASH'] } });
    }
    if (upperPlatform) {
      andConditions.push({ platform: upperPlatform });
    }

    return { $and: andConditions };
  }

  /**
   * Generates a MongoDB query filter for accounts missing both password and cookie (and token)
   */
  static getMissingCoreMongoFilter(platform?: string, includeInactive = false): Record<string, any> {
    const andConditions: any[] = [
      { $or: [{ cookie_enc: null }, { cookie_enc: '' }, { cookie_enc: { $exists: false } }] },
      { $or: [{ password_enc: null }, { password_enc: '' }, { password_enc: { $exists: false } }] },
      { $or: [{ token_enc: null }, { token_enc: '' }, { token_enc: { $exists: false } }] },
      { $or: [{ session_token: null }, { session_token: '' }, { session_token: { $exists: false } }] }
    ];
    if (!includeInactive) {
      andConditions.push({ status: { $nin: ['BLACKLISTED', 'TRASH'] } });
    }
    if (platform && platform !== 'ALL') {
      andConditions.push({ platform: platform.toUpperCase() });
    }
    return { $and: andConditions };
  }

  /**
   * Generates a MongoDB query filter for full-info accounts
   */
  static getFullInfoMongoFilter(platform?: string): Record<string, any> {
    const filter: Record<string, any> = {
      password_enc: { $nin: [null, ''] },
      $or: [
        { 'quality.has_cookie': true },
        { cookie_enc: { $nin: [null, ''] } }
      ]
    };
    if (platform && platform !== 'ALL') {
      filter.platform = platform.toUpperCase();
    }
    return filter;
  }
}
