import test, { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  AccountSchema,
  RawAccountSchema,
  ScanBatchSchema,
  CheckerSessionSchema,
  WorkerHeartbeatSchema,
  CryptoService,
  PlatformRules,
  UsernameNormalizer,
  AccountParser
} from '../../../packages/shared/dist/index.js';
import { ScanService } from '../dist/modules/scan/scan.service.js';
import { AccountsService } from '../dist/modules/accounts/accounts.service.js';
import { AccountsSanitationService } from '../dist/modules/accounts/accounts-sanitation.service.js';
import { AccountsCheckerService } from '../dist/modules/accounts/accounts-checker.service.js';

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://localhost:27017/arms_e2e_test';
const PROD_DB_URI = process.env.PROD_MONGODB_URI || 'mongodb://localhost:27017/arms';

// Rule 2 Safety Guard: Ensure TEST_DB_URI ends with _test
if (!TEST_DB_URI.endsWith('_test')) {
  throw new Error('RULE 2 VIOLATION: Test URI must point to a *_test database!');
}

describe('ARMS Enterprise v2.0 — End-to-End DWH Pipeline Verification (Ingestion -> Rescue -> Shopee Live Checker)', () => {
  let testConn;
  let AccountModel;
  let RawAccountModel;
  let ScanBatchModel;
  let CheckerSessionModel;
  let WorkerHeartbeatModel;

  let cryptoService;
  let mockAuditService;
  let mockBackupService;
  let mockQueue;

  let scanService;
  let accountsService;
  let sanitationService;
  let checkerService;

  before(async () => {
    process.env.ENCRYPTION_KEY_BASE64 = process.env.ENCRYPTION_KEY_BASE64 || Buffer.alloc(32, 7).toString('base64');
    cryptoService = new CryptoService();

    testConn = await mongoose.createConnection(TEST_DB_URI).asPromise();
    assert.ok(testConn.name.endsWith('_test'), 'Connected DB must end with _test');

    AccountModel = testConn.model('Account', AccountSchema);
    RawAccountModel = testConn.model('RawAccount', RawAccountSchema);
    ScanBatchModel = testConn.model('ScanBatch', ScanBatchSchema);
    CheckerSessionModel = testConn.model('CheckerSession', CheckerSessionSchema);
    WorkerHeartbeatModel = testConn.model('WorkerHeartbeat', WorkerHeartbeatSchema);

    // Clean only isolated test collections in arms_e2e_test
    await Promise.all([
      AccountModel.collection.drop().catch(() => {}),
      RawAccountModel.collection.drop().catch(() => {}),
      ScanBatchModel.collection.drop().catch(() => {}),
      CheckerSessionModel.collection.drop().catch(() => {}),
      WorkerHeartbeatModel.collection.drop().catch(() => {})
    ]);

    await Promise.all([
      AccountModel.createIndexes(),
      RawAccountModel.createIndexes()
    ]);

    mockAuditService = {
      record: async () => ({})
    };
    mockBackupService = {
      ensurePreDestructiveSnapshot: async () => ({})
    };
    mockQueue = {
      add: async () => ({})
    };

    scanService = new ScanService(
      ScanBatchModel,
      AccountModel,
      mockQueue,
      cryptoService,
      mockAuditService,
      RawAccountModel
    );

    accountsService = new AccountsService(
      AccountModel,
      cryptoService,
      mockAuditService,
      RawAccountModel
    );

    sanitationService = new AccountsSanitationService(
      AccountModel,
      cryptoService,
      mockAuditService,
      mockBackupService
    );

    checkerService = new AccountsCheckerService(
      AccountModel,
      cryptoService,
      mockAuditService,
      RawAccountModel,
      CheckerSessionModel,
      WorkerHeartbeatModel
    );
  });

  after(async () => {
    if (testConn) {
      await testConn.close();
    }
  });

  // =========================================================================
  // LUỒNG 1: DATA WAREHOUSE INGESTION (KÉO & BÓC TÁCH 136 FILE .TXT THỰC TẾ)
  // =========================================================================
  describe('LUỒNG 1: Data Warehouse Ingestion & 136 Collected .TXT Files', () => {
    it('1.1. Quét và liệt kê đầy đủ 136 file .txt trong data/collected_accounts_txt', async () => {
      const listing = await scanService.listCollectedLocalTxt();
      assert.strictEqual(listing.exists, true);
      assert.strictEqual(listing.total_files, 136, 'Phải nhận diện đúng 136 file .txt đã gom');
      assert.strictEqual(listing.by_folder.shopee.files, 125);
      assert.strictEqual(listing.by_folder.tiktok.files, 8);
      assert.strictEqual(listing.by_folder.chua_gan_nhan.files, 3);
      console.log(`   [LUỒNG 1.1] Tìm thấy ${listing.total_files} files (${listing.total_lines} dòng) tại data/collected_accounts_txt`);
    });

    it('1.2. Chạy Preview & Commit thực tế toàn bộ 136 file .txt vào DB Test (arms_e2e_test) không lỗi Code 40', async () => {
      const preview = await scanService.ingestCollectedLocalTxt(
        { folder: 'ALL', mode: 'preview', target_layer: 'RAW_AND_CORE' },
        { username: 'e2e_tester', role: 'OWNER', team: 'ALL' }
      );

      assert.strictEqual(preview.mode, 'preview');
      assert.strictEqual(preview.files_scanned, 136);
      assert.ok(preview.unique_valid_accounts > 3000, `Số tài khoản hợp lệ sau khử trùng phải > 3000 (Thực tế: ${preview.unique_valid_accounts})`);

      const commit = await scanService.ingestCollectedLocalTxt(
        { folder: 'ALL', mode: 'commit', target_layer: 'RAW_AND_CORE' },
        { username: 'e2e_tester', role: 'OWNER', team: 'ALL' }
      );

      assert.strictEqual(commit.mode, 'commit');
      assert.ok(commit.raw_layer.inserted > 3000, 'Tầng RAW (raw_accounts) phải nạp > 3000 bản ghi');
      assert.ok(commit.core_layer.inserted > 3000, 'Tầng Kho (accounts) phải nạp > 3000 bản ghi');

      // Kiểm tra trong DB Test: Không có bất kỳ số STT thuần nào lọt vào làm username
      const sttInDb = await AccountModel.countDocuments({
        platform: { $in: ['SHOPEE', 'TIKTOK', 'MAIL'] },
        username: /^\d+$/
      });
      assert.strictEqual(sttInDb, 0, 'TUYỆT ĐỐI KHÔNG có số STT thuần nào lọt vào kho tài khoản');

      console.log(`   [LUỒNG 1.2] Nạp 136 file .txt vào arms_e2e_test thành công:`, {
        total_lines_read: commit.total_lines_read,
        unique_valid_accounts: commit.unique_valid_accounts,
        invalid_lines_filtered: commit.invalid_lines,
        by_platform: commit.by_platform,
        raw_inserted: commit.raw_layer.inserted,
        core_inserted: commit.core_layer.inserted,
        pure_number_stt_leaked: sttInDb
      });
    });

    it('1.3. Bảo vệ tài khoản SOLD / USED khi nạp đè lại cùng danh sách (Anti-Double-Spend Lock)', async () => {
      const sampleShopee = await AccountModel.findOne({ platform: 'SHOPEE', status: 'AVAILABLE' }).lean();
      assert.ok(sampleShopee, 'Phải có ít nhất 1 tài khoản Shopee trong DB test');

      // Bán tài khoản này cho Khách VIP
      const soldRes = await accountsService.bulkMarkSold(
        [sampleShopee.username],
        { username: 'sales_admin', role: 'OWNER' },
        'Khach_VIP_MXV',
        'ORD-MXV-001',
        15000,
        'SHOPEE'
      );
      assert.strictEqual(soldRes.modified_count, 1);

      // Cố tình nạp đè lại tài khoản này qua ingestAccounts với status: 'AVAILABLE'
      await accountsService.ingestAccounts(
        [{
          username: sampleShopee.username,
          platform: 'SHOPEE',
          password: 'NewOverwriteAttemptPass',
          status: 'AVAILABLE'
        }],
        { username: 'drive_sync', role: 'MANAGER' }
      );

      // Kiểm tra tài khoản vẫn giữ nguyên SOLD và đơn giá 15.000đ
      const afterReingest = await AccountModel.findOne({
        platform: 'SHOPEE',
        username_normalized: sampleShopee.username_normalized
      }).lean();

      assert.strictEqual(afterReingest.status, 'SOLD', 'Tài khoản đã bán (SOLD) phải được bảo vệ 100% khi nạp đè');
      assert.strictEqual(afterReingest.consumption.sold_to, 'Khach_VIP_MXV');
      assert.strictEqual(afterReingest.consumption.unit_price, 15000);
      console.log(`   [LUỒNG 1.3] Bảo vệ SOLD thành công cho nick [${sampleShopee.username}] (Khách: ${afterReingest.consumption.sold_to})`);
    });
  });

  // =========================================================================
  // LUỒNG 2: TOOL CỨU HỘ & CHUẨN HÓA DỮ LIỆU KÉO XỊT (SANITATION AUTO-FIX)
  // =========================================================================
  describe('LUỒNG 2: Tool Cứu Hộ Dữ Liệu Lệch Cột / Kéo Xịt (AccountsSanitationService)', () => {
    it('2.1. Cứu hộ thành công 4 kịch bản thực chiến: Lệch cột STT, Hợp nhất trùng (Consensus Merge), Dòng rác Excel & Thiếu Pass/Cookie', async () => {
      // Kịch bản A: Lệch cột STT (username bị lưu là "66", nhưng raw.values có đầy đủ User + Pass + Cookie Shopee)
      const corruptedSttDoc = await AccountModel.create({
        username: '66',
        username_normalized: '66',
        platform: 'SHOPEE',
        status: 'AVAILABLE',
        raw: {
          row_number: 66,
          values: ['66', 'shopee_rescued_hero_99', 'HeroPass@2026', 'SPC_F=hero_spc_token; SPC_EC=hero_ec_live', 'hero99@gmail.com'],
          raw_text: '66 | shopee_rescued_hero_99 | HeroPass@2026 | SPC_F=hero_spc_token; SPC_EC=hero_ec_live | hero99@gmail.com'
        }
      });

      // Kịch bản B: Hợp nhất đồng thuận (Nick chính 'shopee_consensus_target' đã có Pass nhưng THIẾU Cookie & SĐT;
      // Bản ghi phụ bị lệch cột STT '77' chứa Cookie mới & SĐT của chính nick này)
      const mainTargetDoc = await AccountModel.create({
        username: 'shopee_consensus_target',
        username_normalized: 'shopee_consensus_target',
        platform: 'SHOPEE',
        status: 'AVAILABLE',
        password_enc: cryptoService.encrypt('MainPass@123'),
        quality: { has_cookie: false, has_email: false, has_token: false }
      });

      const duplicateCorruptedDoc = await AccountModel.create({
        username: '77',
        username_normalized: '77',
        platform: 'SHOPEE',
        status: 'AVAILABLE',
        raw: {
          row_number: 77,
          values: ['77', 'shopee_consensus_target', 'MainPass@123', 'SPC_F=healed_cookie_from_dup; SPC_ST=1', '0988776655', 'healed@outlook.com'],
          raw_text: '77 | shopee_consensus_target | MainPass@123 | SPC_F=healed_cookie_from_dup; SPC_ST=1 | 0988776655 | healed@outlook.com'
        }
      });

      // Kịch bản C: Dòng rác Excel kéo thừa đuôi ("114" | "#VALUE!" | "-") -> Phải bị cô lập vào BLACKLISTED với tag unfixable_excel_empty_row
      const excelJunkDoc = await AccountModel.create({
        username: '114',
        username_normalized: '114',
        platform: 'SHOPEE',
        status: 'AVAILABLE',
        raw: {
          row_number: 114,
          values: ['114', '#VALUE!', '-'],
          raw_text: '114 | #VALUE! | -'
        }
      });

      // Kịch bản D: Có Username hợp lệ trong raw nhưng trắng cả Password lẫn Cookie -> Không được để ở AVAILABLE, phải sang BLACKLISTED
      const noCredsDoc = await AccountModel.create({
        username: '115',
        username_normalized: '115',
        platform: 'SHOPEE',
        status: 'AVAILABLE',
        raw: {
          row_number: 115,
          values: ['115', 'shopee_empty_creds_user', 'onlymail@gmail.com'],
          raw_text: '115 | shopee_empty_creds_user | onlymail@gmail.com'
        }
      });

      // Chạy Auto-Fix cho cả 4 bản ghi lỗi
      const fixRes = await sanitationService.autoFixCorrupted(
        ['66', '77', '114', '115'],
        { username: 'rescue_operator', role: 'OWNER' }
      );

      assert.strictEqual(fixRes.fixed, 1, 'Phải cứu sống hoàn chỉnh 1 tài khoản mới (shopee_rescued_hero_99)');
      assert.strictEqual(fixRes.failed_duplicate, 1, 'Phải phát hiện và hợp nhất 1 bản ghi trùng lặp');
      assert.strictEqual(fixRes.failed_parse, 2, 'Phải cô lập 2 bản ghi rác/thiếu thông tin cốt lõi');

      // Kiểm chứng Kịch bản A: Đã khôi phục thành shopee_rescued_hero_99
      const checkA = await AccountModel.findById(corruptedSttDoc._id).lean();
      assert.strictEqual(checkA.username, 'shopee_rescued_hero_99');
      assert.strictEqual(checkA.status, 'AVAILABLE');
      assert.strictEqual(cryptoService.decrypt(checkA.password_enc), 'HeroPass@2026');
      assert.ok(cryptoService.decrypt(checkA.cookie_enc).includes('SPC_F=hero_spc_token'));

      // Kiểm chứng Kịch bản B: Nick chính đã được bơm Cookie + SĐT + Email từ bản ghi phụ, bản ghi phụ đổi thành dup_... và BLACKLISTED
      const checkBMain = await AccountModel.findById(mainTargetDoc._id).lean();
      assert.strictEqual(checkBMain.quality.has_cookie, true, 'Nick chính phải được bơm Cookie từ bản ghi trùng');
      assert.ok(cryptoService.decrypt(checkBMain.cookie_enc).includes('SPC_F=healed_cookie_from_dup'));
      assert.strictEqual(checkBMain.phone, '0988776655');
      assert.strictEqual(checkBMain.email, 'healed@outlook.com');

      const checkBDup = await AccountModel.findById(duplicateCorruptedDoc._id).lean();
      assert.strictEqual(checkBDup.status, 'BLACKLISTED');
      assert.ok(checkBDup.username.startsWith('dup_shopee_consensus_target_'));
      assert.ok(checkBDup.tags.includes('fix_failed_duplicate'));

      // Kiểm chứng Kịch bản C: Dòng rác Excel 114
      const checkC = await AccountModel.findById(excelJunkDoc._id).lean();
      assert.strictEqual(checkC.status, 'BLACKLISTED');
      assert.ok(checkC.tags.includes('unfixable_excel_empty_row'));

      // Kiểm chứng Kịch bản D: Trắng Pass & Cookie
      const checkD = await AccountModel.findById(noCredsDoc._id).lean();
      assert.strictEqual(checkD.status, 'BLACKLISTED');

      console.log(`   [LUỒNG 2.1] Cứu hộ & Chuẩn hóa thành công 4/4 kịch bản:`, {
        rescued_account: checkA.username,
        consensus_healed_target: checkBMain.username,
        isolated_duplicate: checkBDup.username,
        isolated_excel_junk: checkC.username
      });
    });
  });

  // =========================================================================
  // LUỒNG 3: SHOPEE LIVE-CHECKER PIPELINE (LEASE -> CHECK -> PROMOTE -> CLAIM)
  // =========================================================================
  describe('LUỒNG 3: Shopee Live-Checker Pipeline (RAW -> CORE Promotion & Claim Export)', () => {
    it('3.1. Khởi tạo phiên, cấp lô đa luồng chống trùng (Mutex Lease), xử lý 5 mã phản hồi Shopee & xuất Claim', async () => {
      // 1. Khởi tạo phiên kiểm tra cho 5 tài khoản Shopee cụ thể
      const sampleAccounts = await AccountModel.find({
        platform: 'SHOPEE',
        status: 'AVAILABLE'
      }).limit(5).lean();
      assert.strictEqual(sampleAccounts.length, 5);

      const targetUsers = sampleAccounts.map(a => a.username);
      const sessionStart = await checkerService.startSession(
        { usernames: targetUsers, mode: 'SELECTED' },
        { username: 'checker_admin', role: 'OWNER' }
      );
      assert.strictEqual(sessionStart.status, 'RUNNING');
      assert.strictEqual(sessionStart.total, 5);

      // 2. Gọi leaseAccounts song song từ 2 worker thread cùng lúc để kiểm chứng Mutex Lock chống cấp trùng
      const [lease1, lease2] = await Promise.all([
        checkerService.leaseAccounts(3),
        checkerService.leaseAccounts(3)
      ]);
      const leasedNames1 = lease1.accounts.map(a => a.username);
      const leasedNames2 = lease2.accounts.map(a => a.username);
      const overlap = leasedNames1.filter(u => leasedNames2.includes(u));
      assert.strictEqual(overlap.length, 0, 'Mutex Lock phải đảm bảo 2 luồng gọi đồng thời KHÔNG BAO GIỜ nhận trùng tài khoản');
      assert.strictEqual(leasedNames1.length + leasedNames2.length, 5);

      // 3. Báo cáo 5 kết quả khác nhau từ Shopee Worker:
      // Nick 0: LIVE (error_code: 0) kèm fresh_cookies & 4.500 Xu -> Thăng hạng lên CORE
      await checkerService.reportSingleResult(
        {
          username: targetUsers[0],
          status: 'LIVE',
          error_code: 0,
          coins: 4500,
          fresh_cookies: 'SPC_F=fresh_device_01; csrftoken=fresh_csrf_01; SPC_EC=live_session_token_999',
          elapsed_ms: 185,
          raw_response: { error: 0, data: { userid: 888999 } }
        },
        { username: 'SHOPEE_WORKER' }
      );

      // Nick 1: WRONG_PASS (error_code: 2) -> Chuyển ERROR + DEAD
      await checkerService.reportSingleResult(
        {
          username: targetUsers[1],
          status: 'WRONG_PASS',
          error_code: 2,
          error_msg: 'Sai tài khoản hoặc mật khẩu',
          elapsed_ms: 140,
          raw_response: { error: 2, error_msg: 'Sai tài khoản hoặc mật khẩu' }
        },
        { username: 'SHOPEE_WORKER' }
      );

      // Nick 2: BANNED F02 (error_code: 9) -> Chuyển ERROR + DEAD + Lưu bằng chứng JSON
      await checkerService.reportSingleResult(
        {
          username: targetUsers[2],
          status: 'BANNED',
          error_code: 9,
          error_msg: 'Tài khoản bị khóa F02',
          elapsed_ms: 150,
          raw_response: { error: 9, message: 'Tài khoản bị khóa do vi phạm chính sách Shopee (F02)' }
        },
        { username: 'SHOPEE_WORKER' }
      );

      // Nick 3: IVS_VERIFY (error_code: 98) -> Chuyển ERROR + IVS_PENDING
      await checkerService.reportSingleResult(
        {
          username: targetUsers[3],
          status: 'IVS_VERIFY',
          error_code: 98,
          error_msg: 'Yêu cầu xác minh Email OTP',
          elapsed_ms: 165,
          raw_response: { error: 98, data: { ivs_flow_no: 'FLOW_123' } }
        },
        { username: 'SHOPEE_WORKER' }
      );

      // Nick 4: CAPTCHA tạm thời (error_code: 89) -> Chuyển SOFT_DEAD và nhả khỏi leased_usernames để cho phép retry!
      await checkerService.reportSingleResult(
        {
          username: targetUsers[4],
          status: 'CAPTCHA',
          error_code: 89,
          error_msg: 'Captcha Puzzle Required',
          elapsed_ms: 120,
          raw_response: { error: 89 }
        },
        { username: 'SHOPEE_WORKER' }
      );

      // Kiểm chứng Nick 0 (LIVE -> CORE + Fresh Cookie Encrypted)
      const liveDoc = await AccountModel.findOne({
        platform: 'SHOPEE',
        username_normalized: UsernameNormalizer.normalize(targetUsers[0])
      }).lean();
      assert.strictEqual(liveDoc.status, 'AVAILABLE');
      assert.strictEqual(liveDoc.health_status, 'LIVE');
      assert.strictEqual(liveDoc.data_layer, 'CORE', 'Nick LIVE phải được thăng hạng từ RAW lên CORE');
      assert.strictEqual(liveDoc.legacy_unverified, false);
      assert.strictEqual(liveDoc.coins, 4500);
      assert.ok(cryptoService.decrypt(liveDoc.cookie_enc).includes('SPC_EC=live_session_token_999'));

      // Kiểm chứng Nick 4 (CAPTCHA 89 -> SOFT_DEAD, vẫn giữ AVAILABLE và được cấp phát lại khi gọi leaseAccounts)
      const captchaDoc = await AccountModel.findOne({
        platform: 'SHOPEE',
        username_normalized: UsernameNormalizer.normalize(targetUsers[4])
      }).lean();
      assert.strictEqual(captchaDoc.status, 'AVAILABLE', 'Nick dính Captcha 89 tạm thời KHÔNG ĐƯỢC bị đánh dấu ERROR/DEAD vĩnh viễn');
      assert.strictEqual(captchaDoc.health_status, 'SOFT_DEAD');

      const retryLease = await checkerService.leaseAccounts(5);
      assert.strictEqual(retryLease.accounts.length, 1, 'Nick gặp Captcha 89 phải được tự động nhả lease để Worker retry');
      assert.strictEqual(retryLease.accounts[0].username, targetUsers[4]);

      // Kiểm chứng Xuất Báo Cáo Khiếu Nại (Vendor Claim Report TXT)
      let claimTxt = '';
      const mockRes = {
        setHeader: () => {},
        send: (body) => { claimTxt = body; }
      };
      await checkerService.exportClaimReport({ format: 'TXT' }, { username: 'checker_admin', role: 'OWNER' }, mockRes);
      assert.ok(claimTxt.includes(targetUsers[1]), 'Báo cáo khiếu nại phải chứa nick WRONG_PASS');
      assert.ok(claimTxt.includes(targetUsers[2]), 'Báo cáo khiếu nại phải chứa nick BANNED F02');

      console.log(`   [LUỒNG 3.1] Kiểm thử Shopee Live-Checker hoàn tất:`, {
        promoted_to_core: liveDoc.username,
        coins_synced: liveDoc.coins,
        soft_dead_retriable: captchaDoc.username,
        claim_report_lines: claimTxt.trim().split('\n').length
      });
    });
  });

  // =========================================================================
  // LUỒNG 4: ĐỐI SOÁT CHỈ ĐỌC (READ-ONLY DRY-RUN) TRÊN KHO PRODUCTION `arms`
  // =========================================================================
  describe('LUỒNG 4: Đối soát Chỉ Đọc (Read-Only Dry-Run) trên DB Production arms', () => {
    it('4.1. Phân tích hiện trạng bản ghi trong DB arms và tiềm năng cứu hộ thực tế (0 lệnh ghi)', async (t) => {
      if (process.env.SKIP_PROD_READONLY === '1') {
        t.skip('Bỏ qua đọc Production DB khi chạy chế độ cô lập không bật MongoDB Production service');
        return;
      }
      const prodConn = await mongoose.createConnection(PROD_DB_URI).asPromise();
      try {
        const ProdAccount = prodConn.model('Account', AccountSchema);

        const totalProd = await ProdAccount.countDocuments({ status: { $ne: 'TRASH' } });
        const byStatus = await ProdAccount.aggregate([
          { $group: { _id: { platform: '$platform', status: '$status', health_status: '$health_status' }, count: { $sum: 1 } } },
          { $sort: { count: -1 } }
        ]);

        // Tìm các bản ghi có username bị đánh dấu lỗi theo PlatformRules hiện tại
        const corruptedFilter = PlatformRules.getCorruptedMongoFilter();
        const activeCorruptedDocs = await ProdAccount.find({
          $and: [
            corruptedFilter,
            { status: { $nin: ['BLACKLISTED', 'TRASH'] } }
          ]
        }).select('username platform status raw password_enc cookie_enc token_enc session_token').lean();

        const blacklistedCorruptedDocs = await ProdAccount.find({
          $and: [
            corruptedFilter,
            { status: 'BLACKLISTED' }
          ]
        }).select('username platform status raw password_enc cookie_enc token_enc session_token tags').limit(500).lean();

        // Giả lập bóc tách lại (Dry-Run trong RAM) xem có bao nhiêu bản ghi cứu được
        let activeRescuable = 0;
        let activeUnfixable = 0;
        for (const doc of activeCorruptedDocs) {
          const ctx = { default_platform: doc.platform || 'SHOPEE' };
          let parsed = null;
          if (doc.raw?.values && Array.isArray(doc.raw.values) && doc.raw.values.length > 0) {
            parsed = AccountParser.parseRow(doc.raw.values, 0, ctx);
          } else if (doc.raw?.raw_text) {
            parsed = AccountParser.parseLine(doc.raw.raw_text, 0, ctx);
          }
          if (parsed && parsed.username && PlatformRules.isValidUsername(doc.platform || 'SHOPEE', parsed.username)) {
            activeRescuable++;
          } else {
            activeUnfixable++;
          }
        }

        console.log(`   [LUỒNG 4.1 - ĐỐI SOÁT DB PRODUCTION arms (READ-ONLY)]:`, {
          total_active_in_prod: totalProd,
          breakdown: byStatus,
          active_corrupted_count: activeCorruptedDocs.length,
          active_rescuable_in_ram: activeRescuable,
          active_unfixable_in_ram: activeUnfixable,
          blacklisted_corrupted_sample_count: blacklistedCorruptedDocs.length
        });

        assert.ok(totalProd > 50000, 'Kho Production arms phải còn nguyên vẹn > 50.000 tài khoản');
      } finally {
        await prodConn.close();
      }
    });
  });
});
