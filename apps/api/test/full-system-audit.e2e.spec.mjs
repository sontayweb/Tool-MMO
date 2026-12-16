import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ExcelJS from 'exceljs';
import {
  AccountSchema,
  RawAccountSchema,
  ScanBatchSchema,
  ExportJobSchema,
  CheckerSessionSchema,
  WorkerHeartbeatSchema,
  CryptoService,
  PlatformRules,
  UsernameNormalizer
} from '../../../packages/shared/dist/index.js';
import { ScanService } from '../dist/modules/scan/scan.service.js';
import { AccountsService } from '../dist/modules/accounts/accounts.service.js';
import { AccountsSanitationService } from '../dist/modules/accounts/accounts-sanitation.service.js';
import { AccountsCheckerService } from '../dist/modules/accounts/accounts-checker.service.js';
import { AccountsExportService } from '../dist/modules/accounts/accounts-export.service.js';
import { ExportProcessor } from '../../worker/dist/export.processor.js';

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://localhost:27017/arms_audit_e2e_test';

// Rule 2 Safety Guard
if (!TEST_DB_URI.endsWith('_test')) {
  throw new Error(`RULE 2 VIOLATION: TEST_DB_URI (${TEST_DB_URI}) must end with _test!`);
}

describe('ARMS Full System Bug-Fix Verification E2E Suite (Isolated *_test MongoDB)', () => {
  let conn;
  let AccountModel;
  let RawAccountModel;
  let ScanBatchModel;
  let ExportJobModel;
  let CheckerSessionModel;
  let WorkerHeartbeatModel;

  let cryptoService;
  let scanService;
  let accountsService;
  let sanitationService;
  let checkerService;
  let exportService;
  let exportProcessor;
  let tmpDir;

  before(async () => {
    process.env.ENCRYPTION_KEY_BASE64 = process.env.ENCRYPTION_KEY_BASE64 || Buffer.alloc(32, 9).toString('base64');
    cryptoService = new CryptoService();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arms-e2e-'));
    process.env.EXPORT_DIR = tmpDir;

    conn = await mongoose.createConnection(TEST_DB_URI).asPromise();
    assert.ok(conn.name.endsWith('_test'), 'Connected DB must end with _test');

    AccountModel = conn.model('Account', AccountSchema);
    RawAccountModel = conn.model('RawAccount', RawAccountSchema);
    ScanBatchModel = conn.model('ScanBatch', ScanBatchSchema);
    ExportJobModel = conn.model('ExportJob', ExportJobSchema);
    CheckerSessionModel = conn.model('CheckerSession', CheckerSessionSchema);
    WorkerHeartbeatModel = conn.model('WorkerHeartbeat', WorkerHeartbeatSchema);

    await Promise.all([
      AccountModel.collection.drop().catch(() => {}),
      RawAccountModel.collection.drop().catch(() => {}),
      ScanBatchModel.collection.drop().catch(() => {}),
      ExportJobModel.collection.drop().catch(() => {}),
      CheckerSessionModel.collection.drop().catch(() => {}),
      WorkerHeartbeatModel.collection.drop().catch(() => {})
    ]);
    await Promise.all([AccountModel.createIndexes(), RawAccountModel.createIndexes(), WorkerHeartbeatModel.createIndexes()]);

    const mockAudit = { record: async () => ({}) };
    const mockBackup = { ensurePreDestructiveSnapshot: async () => ({}) };
    const mockQueue = { add: async () => ({}) };

    scanService = new ScanService(ScanBatchModel, AccountModel, mockQueue, cryptoService, mockAudit, RawAccountModel);
    accountsService = new AccountsService(AccountModel, cryptoService, mockAudit, RawAccountModel);
    sanitationService = new AccountsSanitationService(AccountModel, cryptoService, mockAudit, mockBackup);
    checkerService = new AccountsCheckerService(AccountModel, cryptoService, mockAudit, RawAccountModel, CheckerSessionModel, WorkerHeartbeatModel);
    exportService = new AccountsExportService(AccountModel, cryptoService, mockAudit);
    exportProcessor = new ExportProcessor(AccountModel, ExportJobModel, cryptoService);
  });

  after(async () => {
    if (conn) await conn.close();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Multi-Platform Excel Workbook (AUTO mode): isolates SHOPEE / TIKTOK / MAIL, blocks Proxies & preserves real credentials', async () => {
    const wb = new ExcelJS.Workbook();

    // Tab 1: MÁY 1 A750 (SHOPEE, machine_id + user|pass + email|pass|M.C...) + section divider junk
    const ws1 = wb.addWorksheet('MÁY 1 A750');
    ws1.addRow(['-', 'MÁY 1 A750', '', '', 'NÍCH 5K']);
    ws1.addRow(['f02', 'shop_a750_01|Sam11223344', 'arorisursh@hotmail.com|v3GoZFbN|M.C525_BAY.0.U.-CnAcAs3XoWn|9e5f94bc-831f-4abc-9def-1234567890ab']);
    ws1.addRow(['ynhngnhl.620331', '@K4aStB!Pf8m', 'namhosibalo@hotmail.com|tc6LFd37|M.C508_BAY.0.U.-Cq1pvuJ|9e5f94bc-831f-4abc-9def-1234567890ab']);
    ws1.addRow(['trnghi_669299', '@K4aIs3!sYn3', 'girtzpiranlp@hotmail.com', 'girtzpiranlp@hotmail.com|dRNDbofQ|M.C551_BAY.0.U.-Cj09A|9e5f94bc-831f-4abc-9def-1234567890ab']);

    // Tab 2: tong accc tiktok inside a SHOPI workbook -> MUST become TIKTOK!
    const ws2 = wb.addWorksheet('tong accc tiktok');
    ws2.addRow(['ductoan120120|Toan131120@|+84929607038|0|0']);
    ws2.addRow(['sanggshine86', 'Toan131120@', 'muhiparaimey@hotmail.com|VXEGVGpyt26RX2C|M.C550_BAY.0.U.-Cr0sN4bi|9e5f94bc-831f-4abc-9def-1234567890ab']);

    // Tab 3: Generic tab name but rows have exclusive TikTok cookies (gửi chị phương / Hoc viên nhặt xu)
    const ws3 = wb.addWorksheet('Trang tính1');
    ws3.addRow([
      'ngcsnthnh_187516', 'OEJs#yXZ1z98wj6Q6', 'nancybodievg@outlook.com', 'AxnC8NIC',
      'kéo cắt', '', 'phương 2k', 'sđ', '', '', '', '',
      'ngcsnthnh_187516|OEJs#yXZ1z98wj6Q6|nancybodievg@outlook.com|AxnC8NIC|perf_feed_cache={%22expireTimestamp%22:1748397600};ttwid=1%7Cabcdef123456'
    ]);

    // Tab 4: Proxy sheet -> MUST be skipped completely
    const ws4 = wb.addWorksheet('Trang tính2');
    ws4.addRow(['118.70.187.200:57964:YyJYOc:mgPEQF']);
    ws4.addRow(['118.70.187.201:57964:YyJYOc:mgPEQF']);
    ws4.addRow(['118.70.187.202:57964:YyJYOc:mgPEQF']);
    ws4.addRow(['118.70.187.203:57964:YyJYOc:mgPEQF']);

    // Tab 5: Standalone Mail rows in nháp tab -> MUST classify as MAIL
    const ws5 = wb.addWorksheet('nháp');
    ws5.addRow(['', '', '', '', '', '', 'argelahudonkcw@outlook.com|UgwKLax2WmlnX|M.C531_BAY.0.U.-CjArT33|9e5f94bc-831f-4abc-9def-1234567890ab']);

    const xlsxPath = path.join(tmpDir, 'SHOPI 20-12.xlsx');
    await wb.xlsx.writeFile(xlsxPath);

    const res = await scanService.processOfflineFile(xlsxPath, 'SHOPI 20-12.xlsx', 'audit_bot', 'commit', 'AUTO');
    assert.strictEqual(res.mode, 'commit');

    const shopeeAccs = await AccountModel.find({ platform: 'SHOPEE' }).lean();
    const tiktokAccs = await AccountModel.find({ platform: 'TIKTOK' }).lean();
    const mailAccs = await AccountModel.find({ platform: 'MAIL' }).lean();

    assert.strictEqual(shopeeAccs.length, 1, 'Should have 1 clean SHOPEE account (shop_a750_01; no proxy, no divider, no TikTok)');
    assert.strictEqual(tiktokAccs.length, 5, 'Should have 5 clean TIKTOK accounts (2 TikTok Shop @K4a reg + 2 from TikTok tab + 1 from cookie)');
    assert.strictEqual(mailAccs.length, 1, 'Should have 1 standalone MAIL account');

    // Verify NN-Đặt Đơn T6 col-2 pipe-bundle didn't lose username/password and classified as TIKTOK
    const ynh = tiktokAccs.find(a => a.username === 'ynhngnhl.620331');
    assert.ok(ynh, 'ynhngnhl.620331 must exist in TIKTOK (not overwritten by namhosibalo@hotmail.com)');
    assert.strictEqual(cryptoService.decrypt(ynh.password_enc), '@K4aStB!Pf8m');
    assert.strictEqual(ynh.email, 'namhosibalo@hotmail.com');
    assert.strictEqual(cryptoService.decrypt(ynh.email_password_enc), 'tc6LFd37');

    // Verify 4/7 duplicate email col didn't poison email_password
    const trng = tiktokAccs.find(a => a.username === 'trnghi_669299');
    assert.strictEqual(cryptoService.decrypt(trng.email_password_enc), 'dRNDbofQ');

    // Verify gửi chị phương TikTok cookie extracted
    const ngc = tiktokAccs.find(a => a.username === 'ngcsnthnh_187516');
    assert.ok(ngc, 'ngcsnthnh_187516 must be classified as TIKTOK');
    assert.ok(cryptoService.decrypt(ngc.cookie_enc).includes('ttwid='));

    // Verify zero Proxy IP leaked
    const proxyLeak = await AccountModel.countDocuments({ username: /^118\.70\./ });
    assert.strictEqual(proxyLeak, 0, 'Zero proxy IPs may leak into DB');
  });

  it('2. Local TXT 12acctiktokkimoanh19t7.txt classified as SHOPEE (exclusive cookie wins) + listRawAccounts source.file_name search works', async () => {
    const commit = await scanService.ingestCollectedLocalTxt(
      { folder: 'shopee', mode: 'commit', target_layer: 'RAW_AND_CORE' },
      { username: 'audit_bot', role: 'OWNER', team: 'ALL' }
    );
    assert.ok(commit.raw_layer.inserted > 0);

    // Search raw_accounts by source filename (was broken searching top-level source_file!)
    const rawSearch = await scanService.listRawAccounts({ search: '12acctiktokkimoanh19t7.txt', limit: 20 });
    assert.ok(rawSearch.total > 0, 'listRawAccounts must find records by source.file_name');
    for (const doc of rawSearch.accounts) {
      assert.strictEqual(doc.platform, 'SHOPEE', '12acctiktokkimoanh19t7.txt contains .shopee.vn=SPC_F= so MUST be SHOPEE');
    }
  });

  it('3. Preserves custom_metadata.mail_oauth2 on re-ingest & protects SOLD accounts from Sanitation & ExportProcessor', async () => {
    // Seed an account with harvested mail_oauth2 token
    await AccountModel.updateOne(
      { platform: 'SHOPEE', username_normalized: 'shop_a750_01' },
      { $set: { 'custom_metadata.mail_oauth2': { refresh_token: 'SECRET_OAUTH_TOKEN_XYZ', harvested_at: '2026-12-16' } } }
    );

    // Re-ingest via API with new custom_metadata.note -> MUST NOT wipe mail_oauth2!
    await accountsService.ingestAccounts(
      [{ platform: 'SHOPEE', username: 'shop_a750_01', custom_metadata: { note: 'Updated note' } }],
      { username: 'api_bot', role: 'MANAGER', team: 'ALL' }
    );

    const afterIngest = await AccountModel.findOne({ platform: 'SHOPEE', username_normalized: 'shop_a750_01' }).lean();
    assert.strictEqual(afterIngest.custom_metadata.mail_oauth2.refresh_token, 'SECRET_OAUTH_TOKEN_XYZ', 'mail_oauth2 MUST NOT be wiped on re-ingest');
    assert.strictEqual(afterIngest.custom_metadata.note, 'Updated note');

    // Create a SOLD account that has missing_core credentials to prove Sanitation CANNOT delete/blacklist SOLD!
    await AccountModel.create({
      platform: 'SHOPEE',
      username: 'sold_missing_core_01',
      username_normalized: 'sold_missing_core_01',
      status: 'SOLD',
      consumption: { sold_to: 'VIP_CLIENT', order_id: 'ORD-999', unit_price: 20000 }
    });

    await sanitationService.cleanSanitation('missing_core', 'DELETE', { username: 'audit_bot', role: 'OWNER' });
    await sanitationService.cleanSanitation('missing_core', 'BLACKLIST', { username: 'audit_bot', role: 'OWNER' });

    const stillSold = await AccountModel.findOne({ platform: 'SHOPEE', username_normalized: 'sold_missing_core_01' }).lean();
    assert.strictEqual(stillSold.status, 'SOLD', 'Sanitation DELETE/BLACKLIST MUST NEVER touch SOLD accounts');

    // ExportProcessor with markAsUsed=true on status=ALL MUST NOT downgrade SOLD -> USED!
    const expJob = await ExportJobModel.create({
      status: 'PENDING',
      file_format: 'TXT',
      filters: { platform: 'SHOPEE', status: 'ALL', search: 'sold_missing_core_01' },
      mark_as_used_after_export: true,
      managed_by: 'audit_bot'
    });
    await exportProcessor.process({
      data: {
        jobId: expJob._id.toString(),
        filter: { platform: 'SHOPEE', status: 'ALL', search: 'sold_missing_core_01' },
        format: 'txt_user_pass',
        markAsUsed: true,
        managedBy: 'audit_bot'
      }
    });
    const afterExport = await AccountModel.findOne({ platform: 'SHOPEE', username_normalized: 'sold_missing_core_01' }).lean();
    assert.strictEqual(afterExport.status, 'SOLD', 'ExportProcessor markAsUsed MUST NEVER overwrite SOLD to USED');
    // Export file written cleanly inside isolated os.tmpdir() (Rule 1: never touches workspace exports/)
    const doneJob = await ExportJobModel.findById(expJob._id).lean();
    assert.ok(doneJob?.file_path?.startsWith(tmpDir), 'Test export file must stay inside isolated tmpDir');
  });

  it('4. Cross-Platform Isolation: same username on SHOPEE & TIKTOK not flagged as duplicate + bulkMarkSold scoped by platform', async () => {
    await AccountModel.create([
      { platform: 'SHOPEE', username: 'shared_handle_88', username_normalized: 'shared_handle_88', status: 'AVAILABLE' },
      { platform: 'TIKTOK', username: 'shared_handle_88', username_normalized: 'shared_handle_88', status: 'AVAILABLE' }
    ]);

    const dupScan = await accountsService.scanDuplicates();
    assert.strictEqual(dupScan.total_duplicate_groups, 0, 'Same username across different platforms is NOT a duplicate');
    assert.ok(dupScan.cross_platform_shared_usernames >= 1, 'Cross-platform shared count tracked separately');

    // Mark SOLD only on SHOPEE
    await accountsService.bulkMarkSold(['shared_handle_88'], { username: 'sales', role: 'OWNER' }, 'BuyerA', 'ORD-A', 10000, 'SHOPEE');

    const shopeeDoc = await AccountModel.findOne({ platform: 'SHOPEE', username_normalized: 'shared_handle_88' }).lean();
    const tiktokDoc = await AccountModel.findOne({ platform: 'TIKTOK', username_normalized: 'shared_handle_88' }).lean();
    assert.strictEqual(shopeeDoc.status, 'SOLD');
    assert.strictEqual(tiktokDoc.status, 'AVAILABLE', 'Marking SHOPEE SOLD MUST NOT touch TIKTOK account with same username');

    // Attempting to sell already-SOLD SHOPEE account again must modify 0 docs
    const doubleSell = await accountsService.bulkMarkSold(['shared_handle_88'], { username: 'sales2', role: 'OWNER' }, 'BuyerB', 'ORD-B', 10000, 'SHOPEE');
    assert.strictEqual(doubleSell.modified_count, 0, 'Cannot double-sell an already SOLD account');
  });

  it('5. Checker Heartbeat & RawAccount Schema Alignment + Farm Matrix Real Aggregation', async () => {
    checkerService.recordHeartbeat({ worker_name: 'Audit_Worker_01', active_threads: 8, delay: 0.25 });
    await new Promise(r => setTimeout(r, 150));

    const hb = await WorkerHeartbeatModel.findOne({ worker_id: 'Audit_Worker_01' }).lean();
    assert.ok(hb, 'WorkerHeartbeat must persist with worker_id');
    assert.strictEqual(hb.active_threads, 8);
    assert.ok(hb.last_seen_at instanceof Date);

    // Report single result and verify RawAccount schema fields are populated (not dropped by strict mode)
    const rawDoc = await RawAccountModel.findOne({ platform: 'SHOPEE' }).lean();
    assert.ok(rawDoc);
    await checkerService.reportSingleResult(
      { username: rawDoc.username, status: 'LIVE', error_code: 0, coins: 1200, elapsed_ms: 99 },
      { username: 'Audit_Worker_01' }
    );
    await new Promise(r => setTimeout(r, 150));
    const rawAfter = await RawAccountModel.findById(rawDoc._id).lean();
    assert.strictEqual(rawAfter.pipeline_status, 'PROMOTED');
    assert.strictEqual(rawAfter.check_result?.status, 'LIVE');
    assert.strictEqual(rawAfter.check_result?.error_code, 0);
    assert.strictEqual(rawAfter.retry_count, 1);

    // Farm Matrix real aggregation must return F02 from Tab 1
    const farm = await accountsService.getFarmMachines('ALL');
    assert.ok(farm.total_machines >= 1);
    const f02 = farm.machines.find(m => m.machine_id === 'F02');
    assert.ok(f02, 'Farm matrix must aggregate machine_id F02 from MongoDB');
    assert.strictEqual(f02.total_accounts, 1);
  });
});
