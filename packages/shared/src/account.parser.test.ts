import { AccountParser, extractCellText } from './account.parser.js';
import { PlatformRules, ShopeeRules, TikTokRules, PLATFORM_FALLBACK_DEFAULT } from './domain-rules.js';
import { UsernameNormalizer } from './username.normalizer.js';

describe('AccountParser & PlatformRules — Real-World Production Forensics Regression Suite', () => {
  describe('1. Platform Detection Golden Rule (Rule 13) & Multi-Platform Workbook Isolation', () => {
    it('enforces explicit default_platform above all else (Rule 13)', () => {
      expect(
        AccountParser.detectPlatform('user|pass|ttwid=abc1234567890', {
          source_file: 'ac_tiktok.xlsx',
          source_tab: 'tong accc tiktok',
          default_platform: 'SHOPEE'
        })
      ).toBe('SHOPEE');
    });

    it('allows AUTO default_platform to detect by exclusive cookies -> tab -> file -> fallback', () => {
      // Exclusive Shopee cookie wins over tiktok filename (12acctiktokkimoanh19t7.txt)
      expect(
        AccountParser.detectPlatform('tuan123|Pass123|.shopee.vn=SPC_F=abcdef123456789012345', {
          source_file: '12acctiktokkimoanh19t7.txt',
          default_platform: 'AUTO'
        })
      ).toBe('SHOPEE');

      // Exclusive TikTok cookie wins over Shopee filename (Hoc viên nhặt xu thủ công 86)
      expect(
        AccountParser.detectPlatform('user5429079630663|@K4a@HGh3Oox|odin_tt=facfcb52f3723c4963d25d6629e4e9f850455a70', {
          source_file: 'Hoc viên nhặt xu thủ công 86',
          source_tab: 'Trang tính1',
          default_platform: 'AUTO'
        })
      ).toBe('TIKTOK');

      // Exclusive TikTok perf_feed_cache cookie wins in gửi chị phương
      expect(
        AccountParser.detectPlatform('ngcsnthnh_187516|OEJs#yXZ1z|perf_feed_cache={%22expireTimestamp%22:1748397600}', {
          source_file: 'gửi chị phương',
          source_tab: 'Trang tính1'
        })
      ).toBe('TIKTOK');

      // Tab name overrides workbook filename in multi-platform workbook SHOPI 20-12
      expect(
        AccountParser.detectPlatform('ductoan120120|Toan131120@|+84929607038|0|0', {
          source_file: 'SHOPI 20-12',
          source_tab: 'tong accc tiktok'
        })
      ).toBe('TIKTOK');

      expect(
        AccountParser.detectPlatform('vminhngthang|Toan131120@|gurbajbyzdra@hotmail.com|DHD5HmKgYN8jyY', {
          source_file: 'SHOPI 20-12',
          source_tab: 'AC TIKTOK '
        })
      ).toBe('TIKTOK');

      // Non-TikTok tab in SHOPI 20-12 falls back to workbook filename -> SHOPEE
      expect(
        AccountParser.detectPlatform('93h1ult3ub|Sam11223344', {
          source_file: 'SHOPI 20-12',
          source_tab: 'MÁY 1 A750'
        })
      ).toBe('SHOPEE');
    });

    it('detects SPC_ST= and Facebook cookies/tokens accurately and never uses @smvmail/M.C... to guess platform', () => {
      expect(AccountParser.detectPlatform('u1|p1|SPC_ST=xyz1234567890abcdef', {})).toBe('SHOPEE');
      expect(AccountParser.detectPlatform('100012345678901|pass|c_user=100012345678901;xs=abc123', {})).toBe('FACEBOOK');
      expect(AccountParser.detectPlatform('100012345678901|pass|EAAGm0PX4ZCpsBA12345678901234567890', {})).toBe('FACEBOOK');
      // Shared signals (@smvmail.com, @fviainboxes.com, M.C...) MUST fall back to PLATFORM_FALLBACK_DEFAULT ('SHOPEE')
      expect(
        AccountParser.detectPlatform('user123|Pass123|test@smvmail.com|M.C508_BAY.0.U.abc', {
          source_file: 'unknown_batch.txt'
        })
      ).toBe(PLATFORM_FALLBACK_DEFAULT);
    });

    it('does not falsely match Vietnamese words containing "xu" (xuất, xử, xuân) as SHOPEE', () => {
      expect(AccountParser.matchKeywordPlatform('file_xuất_tiktok')).toBe('TIKTOK');
      expect(AccountParser.matchKeywordPlatform('danh_sach_xử_lý')).toBeNull();
      expect(AccountParser.matchKeywordPlatform('thu xu shopee')).toBe('SHOPEE');
    });
  });

  describe('2. Anti-Corruption Row Parsing (Fixes NN-Đặt Đơn T6, SHOPI 20-12, gửi chị phương, Proxy/Header)', () => {
    it('FIXES NN-Đặt Đơn T6 (25/6): preserves username & password and classifies TikTok Shop reg batch as TIKTOK', () => {
      const row = [
        'ynhngnhl.620331',
        '@K4aStB!Pf8m',
        'namhosibalo@hotmail.com|tc6LFd37|M.C508_BAY.0.U.-Cq1pvuJ9pTZ8YNR|9e5f94bc-831f-4abc-9def-1234567890ab'
      ];
      const res = AccountParser.parseRow(row, 2, { source_file: 'NN-Đặt Đơn T6', source_tab: '25/6' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('ynhngnhl.620331');
      expect(res.password).toBe('@K4aStB!Pf8m');
      expect(res.email).toBe('namhosibalo@hotmail.com');
      expect(res.email_password).toBe('tc6LFd37');
      expect(res.session_token).toContain('M.C508_BAY');
      expect(res.custom_metadata?.device_uuid).toBe('9e5f94bc-831f-4abc-9def-1234567890ab');
    });

    it('FIXES NN-Đặt Đơn T6 (4/7): skips duplicate email column and extracts actual mail password as TIKTOK', () => {
      const row = [
        'trnghi_669299',
        '@K4aIs3!sYn3',
        'girtzpiranlp@hotmail.com',
        'girtzpiranlp@hotmail.com|dRNDbofQ|M.C551_BAY.0.U.-Cj09A|9e5f94bc-831f-4abc-9def-1234567890ab'
      ];
      const res = AccountParser.parseRow(row, 3, { source_file: 'NN-Đặt Đơn T6', source_tab: '4/7' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('trnghi_669299');
      expect(res.password).toBe('@K4aIs3!sYn3');
      expect(res.email).toBe('girtzpiranlp@hotmail.com');
      expect(res.email_password).toBe('dRNDbofQ');
    });

    it('FIXES NN-Đặt Đơn T6 (5k nick): preserves username & password with 2-part mail|pass cell as TIKTOK', () => {
      const row = ['mnhxun.928208', '@K4a@y2DGtOf', 'arizieinhala@hotmail.com|c5N69F49'];
      const res = AccountParser.parseRow(row, 4, { source_file: 'NN-Đặt Đơn T6', source_tab: '5k nick' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('mnhxun.928208');
      expect(res.password).toBe('@K4a@y2DGtOf');
      expect(res.email).toBe('arizieinhala@hotmail.com');
      expect(res.email_password).toBe('c5N69F49');
    });

    it('FIXES NN-Đặt Đơn T6 (Tháng 6): extracts trailing user|pass cell in TikTok Shop 18-digit order rows as TIKTOK', () => {
      const row = ['1', '1', 'NN Vĩnh Đạt Triệu', 'xk', '3 loc grow do', '579075037761996584', '44', 'Nghiệp', 'Đang Giao', 'vinhdat568237|VinhDat32225@'];
      const res = AccountParser.parseRow(row, 5, { source_file: 'NN-Đặt Đơn T6', source_tab: 'Tháng 6' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('vinhdat568237');
      expect(res.password).toBe('VinhDat32225@');
    });

    it('FIXES SHOPI 20-12 (MÁY 1 A750): preserves machine_id + user|pass when col 2 has email|pass|M.C...', () => {
      const row = [
        'f02',
        '93h1ult3ub|Sam11223344',
        'arorisursh@hotmail.com|v3GoZFbNdnsVG6S|M.C525_BAY.0.U.-CnAcAs3XoWnZhjz|9e5f94bc-831f-4abc-9def-1234567890ab'
      ];
      const res = AccountParser.parseRow(row, 6, { source_file: 'SHOPI 20-12', source_tab: 'MÁY 1 A750' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('SHOPEE');
      expect(res.machine_id).toBe('f02');
      expect(res.username).toBe('93h1ult3ub');
      expect(res.password).toBe('Sam11223344');
      expect(res.email).toBe('arorisursh@hotmail.com');
      expect(res.email_password).toBe('v3GoZFbNdnsVG6S');
      expect(res.session_token).toContain('M.C525_BAY');
    });

    it('FIXES SHOPI 20-12 (ac tiktok chay job): classifies as TIKTOK and preserves real username + password', () => {
      const row = ['sanggshine86', 'Toan131120@', 'muhiparaimey@hotmail.com|VXEGVGpyt26RX2C|M.C550_BAY.0.U.-Cr0sN4bi|9e5f94bc-831f-4abc-9def-1234567890ab'];
      const res = AccountParser.parseRow(row, 7, { source_file: 'SHOPI 20-12', source_tab: 'ac tiktok chay job' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('sanggshine86');
      expect(res.password).toBe('Toan131120@');
      expect(res.email).toBe('muhiparaimey@hotmail.com');
      expect(res.email_password).toBe('VXEGVGpyt26RX2C');
    });

    it('FIXES gửi chị phương: detects TIKTOK from col 12 cookie and extracts cookie + all fields', () => {
      const row = [
        'ngcsnthnh_187516', 'OEJs#yXZ1z98wj6Q6', 'nancybodievg@outlook.com', 'AxnC8NIC',
        'kéo cắt', '', 'phương 2k', 'sđ', '', '', '', '',
        'ngcsnthnh_187516|OEJs#yXZ1z98wj6Q6|nancybodievg@outlook.com|AxnC8NIC|perf_feed_cache={%22expireTimestamp%22:1748397600};ttwid=1%7Cabcdef123456'
      ];
      const res = AccountParser.parseRow(row, 8, { source_file: 'gửi chị phương', source_tab: 'Trang tính1' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('TIKTOK');
      expect(res.username).toBe('ngcsnthnh_187516');
      expect(res.password).toBe('OEJs#yXZ1z98wj6Q6');
      expect(res.email).toBe('nancybodievg@outlook.com');
      expect(res.email_password).toBe('AxnC8NIC');
      expect(res.cookie).toContain('ttwid=');
    });

    it('FIXES Copy of Shopee Thu Nhặt Xu (nháp): classifies standalone single-cell Hotmail as MAIL', () => {
      const row = ['', '', '', '', '', '', 'argelahudonkcw@outlook.com|UgwKLax2WmlnX|M.C531_BAY.0.U.-CjArT33|9e5f94bc-831f-4abc-9def-1234567890ab'];
      const res = AccountParser.parseRow(row, 9, { source_file: 'Copy of Shopee Thu Nhặt Xu', source_tab: 'nháp' });
      expect(res.is_valid).toBe(true);
      expect(res.platform).toBe('MAIL');
      expect(res.username).toBe('argelahudonkcw@outlook.com');
      expect(res.password).toBe('UgwKLax2WmlnX');
    });

    it('FIXES 3INLYCYETN & Chia nick shopper: parses single-cell user|pass and skips STT prefix', () => {
      const single = AccountParser.parseRow(['yn9962|anhyeuem.99'], 2, { source_file: '3INLYCYETN' });
      expect(single.is_valid).toBe(true);
      expect(single.username).toBe('yn9962');
      expect(single.password).toBe('anhyeuem.99');

      const withStt = AccountParser.parseRow(['8', 'aecuo_in5w', 'Xp11223344', 'raicapowerny@hotmail.com', 'HfmAs69WJC'], 3, { source_file: 'Chia nick shopper' });
      expect(withStt.is_valid).toBe(true);
      expect(withStt.username).toBe('aecuo_in5w');
      expect(withStt.password).toBe('Xp11223344');
    });

    it('REJECTS Proxy IP:PORT, ORDER:..., Headers, Section Dividers, and BOM artifacts', () => {
      expect(AccountParser.parseLine('118.70.187.200:57964:YyJYOc:mgPEQF').is_valid).toBe(false);
      expect(AccountParser.parseRow(['118.70.187.200:57964:YyJYOc:mgPEQF']).is_valid).toBe(false);
      expect(AccountParser.parseRow(['ORDER:3INLYCYETN']).is_valid).toBe(false);
      expect(AccountParser.parseRow(['THÔNG TIN ACC', 'TÊN NGƯỜI NHẬN', 'TRẠNG THÁI']).is_valid).toBe(false);
      expect(AccountParser.parseRow(['-', 'MÁY 1 A750', '', '', 'NÍCH 5K']).is_valid).toBe(false);
      expect(AccountParser.parseRow(['lượt 1']).is_valid).toBe(false);
      expect(AccountParser.parseRow(['1']).is_valid).toBe(false);

      // UTF-8 BOM stripped cleanly from display username and header rejection
      const bomHeader = AccountParser.parseLine('\uFEFFTÀI KHOẢN|MẬT KHẨU');
      expect(bomHeader.is_valid).toBe(false);
      const bomAccount = AccountParser.parseLine('\uFEFFminh_user99|Pass123456');
      expect(bomAccount.is_valid).toBe(true);
      expect(bomAccount.username).toBe('minh_user99');
    });

    it('extracts +84 phone numbers and recovery_email properly', () => {
      const tt = AccountParser.parseRow(['ductoan120120|Toan131120@|+84929607038|0|0'], 1, {
        source_file: 'SHOPI 20-12',
        source_tab: 'tong accc tiktok'
      });
      expect(tt.is_valid).toBe(true);
      expect(tt.platform).toBe('TIKTOK');
      expect(tt.phone).toBe('+84929607038');

      const withRecovery = AccountParser.parseLine('shop_u01|Pass@123|main@hotmail.com|MailP1|backup@smvmail.com|.shopee.vn=SPC_F=abcdef123456789012345');
      expect(withRecovery.is_valid).toBe(true);
      expect(withRecovery.email).toBe('main@hotmail.com');
      expect(withRecovery.email_password).toBe('MailP1');
      expect(withRecovery.recovery_email).toBe('backup@smvmail.com');
      expect(withRecovery.cookie).toContain('SPC_F=');
    });

    it('FIXES Báo cáo seeding team Mai (Facebook profile URL + UID|pass) & tong.xlsx (double numeric coins+STT prefix)', () => {
      const fbRow = ['Ngân Hà', 'https://www.facebook.com/profile.php?id=100065471863253', '100065471863253|nguyenlieuchat0321|57XYZ2FA'];
      const fbRes = AccountParser.parseRow(fbRow, 1, { source_file: 'Báo cáo seeding team Mai', source_tab: 'Mai' });
      expect(fbRes.is_valid).toBe(true);
      expect(fbRes.platform).toBe('FACEBOOK');
      expect(fbRes.username).toBe('100065471863253');
      expect(fbRes.password).toBe('nguyenlieuchat0321');

      // Single-word name + profile URL + embedded UID|pass must NOT use URL as password
      const fbSingleWord = ['hytau', 'https://www.facebook.com/nghi.man.376695', '100046881065736|matkhaumoi01|G3FG FCXX'];
      const fbSingleRes = AccountParser.parseRow(fbSingleWord, 2, { source_file: 'Báo cáo seeding team Mai', source_tab: 'Mai' });
      expect(fbSingleRes.is_valid).toBe(true);
      expect(fbSingleRes.platform).toBe('FACEBOOK');
      expect(fbSingleRes.username).toBe('100046881065736');
      expect(fbSingleRes.password).toBe('matkhaumoi01');

      // Date + share post URL seeding report row MUST be rejected as junk (not an account!)
      const fbDateRow = ['19.08', 'https://www.facebook.com/share/p/17GURrNvC2/', 'https://www.facebook.com/share/p/1FTFrroZvd/'];
      const fbDateRes = AccountParser.parseRow(fbDateRow, 3, { source_file: 'Báo cáo seeding team Mai', source_tab: 'Mai' });
      expect(fbDateRes.is_valid).toBe(false);

      const tongRow = ['', '40800', '45', 'd_ixs16hyx', 'Phonghuynhhm98', '84926516742', 'kieuvanm35926@hotmail.com', 'kieuvanzlhb40686', '.shopee.vn=SPC_F=abcdef123456789012345'];
      const tongRes = AccountParser.parseRow(tongRow, 2, { source_file: 'tong.xlsx', source_tab: '30.8 sent' });
      expect(tongRes.is_valid).toBe(true);
      expect(tongRes.platform).toBe('SHOPEE');
      expect(tongRes.username).toBe('d_ixs16hyx');
      expect(tongRes.password).toBe('Phonghuynhhm98');
      expect(tongRes.custom_metadata?.coins).toBe('40800');
      expect(tongRes.cookie).toContain('SPC_F=');
    });
  });

  describe('3. Sheet Classification, extractCellText & Domain Rules', () => {
    it('classifySheet flags proxy sheets, detects TikTok cookie sheets, and respects Tab > File', () => {
      const proxySheet = AccountParser.classifySheet('Bảng tính không có tiêu đề', 'Trang tính2', [
        ['118.70.187.200:57964:YyJYOc:mgPEQF'],
        ['118.70.187.201:57964:YyJYOc:mgPEQF'],
        ['118.70.187.202:57964:YyJYOc:mgPEQF'],
        ['118.70.187.203:57964:YyJYOc:mgPEQF']
      ]);
      expect(proxySheet.is_non_account_sheet).toBe(true);

      const tiktokCookieSheet = AccountParser.classifySheet('Hoc viên nhặt xu thủ công 86', 'Trang tính1', [
        ['user1', 'Pass1', 'a@hotmail.com', 'mp', 'odin_tt=abcdef1234567890'],
        ['user2', 'Pass2', 'b@hotmail.com', 'mp', 'ttwid=1%7Cabcdef1234567890']
      ]);
      expect(tiktokCookieSheet.platform).toBe('TIKTOK');
      expect(tiktokCookieSheet.confidence).toBe('COOKIE');

      const mixedTab = AccountParser.classifySheet('SHOPI 20-12', 'tong accc tiktok', [
        ['ductoan120120|Toan131120@|+84929607038|0|0']
      ]);
      expect(mixedTab.platform).toBe('TIKTOK');
      expect(mixedTab.confidence).toBe('TAB');
    });

    it('extractCellText handles formula result 0, richText, hyperlink, and Date safely', () => {
      expect(extractCellText({ formula: '=A1', result: 0 })).toBe('0');
      expect(extractCellText({ richText: [{ text: 'hello' }, { text: '_world' }] })).toBe('hello_world');
      expect(extractCellText({ text: 'link_text', hyperlink: 'https://example.com' })).toBe('link_text');
      expect(extractCellText('\uFEFF  clean_user  ')).toBe('clean_user');
    });

    it('Domain Rules reject IPv4 proxies and validate SPC_ST= / odin_tt=', () => {
      expect(UsernameNormalizer.isValid('118.70.187.200', 'SHOPEE')).toBe(false);
      expect(PlatformRules.isValidUsername('SHOPEE', '118.70.187.200')).toBe(false);
      expect(PlatformRules.isValidUsername('SHOPEE', 'ORDER:3INLYCYETN')).toBe(false);
      expect(ShopeeRules.isValidCookie('SPC_ST=abcdef1234567890')).toBe(true);
      expect(TikTokRules.isValidCookie('odin_tt=abcdef1234567890')).toBe(true);

      const corruptedAll = PlatformRules.getCorruptedMongoFilter('ALL');
      expect(JSON.stringify(corruptedAll)).toContain('^[a-zA-Z0-9._]{4,30}$');
      expect(JSON.stringify(corruptedAll)).toContain('^[a-zA-Z0-9._]{2,24}$');
    });
  });
});
