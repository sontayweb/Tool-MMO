import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { NestFactory } from '@nestjs/core';

// Load .env before importing AppModule so secrets match real server config
function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}
loadDotEnv();

const TEST_HTTP_DB_URI = process.env.TEST_HTTP_MONGODB_URI || 'mongodb://localhost:27017/arms_http_e2e_test';
if (!TEST_HTTP_DB_URI.endsWith('_test')) {
  throw new Error(`RULE 2 VIOLATION: TEST_HTTP_DB_URI (${TEST_HTTP_DB_URI}) must end with _test!`);
}
process.env.MONGODB_URI = TEST_HTTP_DB_URI;
process.env.ENCRYPTION_KEY_BASE64 = process.env.ENCRYPTION_KEY_BASE64 || Buffer.alloc(32, 5).toString('base64');
process.env.ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
process.env.ARMS_API_KEY = process.env.ARMS_API_KEY || 'test_arms_api_key_2026';

describe('ARMS Full-Stack Real HTTP E2E Test Suite (Live NestJS + Isolated arms_http_e2e_test)', () => {
  let app;
  let baseUrl;
  let jwtToken;
  let tmpDir;
  let cleanConn;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arms-http-e2e-'));
    process.env.EXPORT_DIR = tmpDir;

    // Clean ONLY isolated arms_http_e2e_test before booting NestJS
    cleanConn = await mongoose.createConnection(TEST_HTTP_DB_URI).asPromise();
    assert.ok(cleanConn.name.endsWith('_test'), 'DB name MUST end with _test');
    const cols = await cleanConn.db.listCollections().toArray();
    for (const c of cols) {
      await cleanConn.db.collection(c.name).drop().catch(() => {});
    }

    const { AppModule } = await import('../dist/app.module.js');
    app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}/api`;
  });

  after(async () => {
    if (app) await app.close();
    if (cleanConn) await cleanConn.close();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  async function apiFetch(endpoint, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (jwtToken && !headers['Authorization'] && !headers['x-arms-api-key']) {
      headers['Authorization'] = `Bearer ${jwtToken}`;
    }
    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${endpoint}`, { ...options, headers });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, headers: res.headers, data };
  }

  it('TC-01: Auth Guard blocks unauthenticated requests (401), enforces RBAC (VIEWER -> 403) & accepts Owner JWT + API Key', async () => {
    const unauth = await fetch(`${baseUrl}/accounts`);
    assert.strictEqual(unauth.status, 401, 'Unauthenticated GET /accounts must return 401');

    const badLogin = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'wrong_user', password: 'wrong_password' })
    });
    assert.strictEqual(badLogin.status, 401, 'Wrong credentials must return 401');

    // Verify VIEWER RBAC cannot call destructive bulk-delete (403 Forbidden)
    const viewerLogin = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'viewer', password: 'password123' })
    });
    assert.ok(viewerLogin.status === 200 || viewerLogin.status === 201);
    const viewerForbidden = await fetch(`${baseUrl}/accounts/bulk-delete`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${viewerLogin.data.access_token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ usernames: ['anything'] })
    });
    assert.strictEqual(viewerForbidden.status, 403, 'VIEWER role must get 403 Forbidden on bulk-delete');

    // Login as OWNER
    const goodLogin = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'owner', password: 'password123' })
    });
    assert.ok(goodLogin.status === 200 || goodLogin.status === 201, `Login failed: ${goodLogin.status}`);
    jwtToken = goodLogin.data.access_token;
    assert.ok(jwtToken, 'Login must return JWT access_token');

    // Also verify x-arms-api-key header works for Python workers
    const keyRes = await fetch(`${baseUrl}/accounts/stats`, {
      headers: { 'x-arms-api-key': process.env.ARMS_API_KEY }
    });
    assert.strictEqual(keyRes.status, 200, 'Valid x-arms-api-key must authenticate cleanly');
  });

  it('TC-02: Multi-Platform CRUD + Strict Input Validation (rejects Proxy IP & pure STT)', async () => {
    // Reject Proxy IP as username
    const badProxy = await apiFetch('/accounts', {
      method: 'POST',
      body: JSON.stringify({ platform: 'SHOPEE', username: '118.70.187.200', password: 'Pass123456' })
    });
    assert.strictEqual(badProxy.status, 400, 'Proxy IPv4 username must be rejected with 400');

    // Reject pure STT number on SHOPEE
    const badStt = await apiFetch('/accounts', {
      method: 'POST',
      body: JSON.stringify({ platform: 'SHOPEE', username: '66', password: 'Pass123456' })
    });
    assert.strictEqual(badStt.status, 400, 'Pure numeric STT on SHOPEE must be rejected with 400');

    // Create valid accounts on ALL 4 platforms
    const payloads = [
      { platform: 'SHOPEE', username: 'sp_http_01', password: 'SpPass@123', email: 'sp1@hotmail.com', cookie: '.shopee.vn=SPC_F=abcdef123456789012345' },
      { platform: 'TIKTOK', username: 'tt_http_01', password: 'TtPass@123', email: 'tt1@hotmail.com', cookie: 'ttwid=1%7Cabcdef1234567890' },
      { platform: 'FACEBOOK', username: '100065471863253', password: 'FbPass@123' },
      { platform: 'MAIL', username: 'mail_http_01@outlook.com', password: 'MailPass@123', email: 'mail_http_01@outlook.com' }
    ];
    for (const p of payloads) {
      const r = await apiFetch('/accounts', { method: 'POST', body: JSON.stringify(p) });
      assert.ok(r.status === 200 || r.status === 201, `Failed creating ${p.platform}: ${JSON.stringify(r.data)}`);
    }

    // Verify strict platform filtering & boolean has_cookie filter
    const ttList = await apiFetch('/accounts?platform=TIKTOK');
    assert.strictEqual(ttList.status, 200);
    assert.strictEqual(ttList.data.total, 1);
    assert.strictEqual(ttList.data.accounts[0].username, 'tt_http_01');

    const ckList = await apiFetch('/accounts?has_cookie=true');
    assert.strictEqual(ckList.status, 200);
    assert.strictEqual(ckList.data.total, 2);

    // Update account via PATCH
    const patchRes = await apiFetch('/accounts/sp_http_01?platform=SHOPEE', {
      method: 'PATCH',
      body: JSON.stringify({ coins: 8800, phone: '0912345678' })
    });
    assert.strictEqual(patchRes.status, 200);
    assert.strictEqual(patchRes.data.coins, 8800);
    assert.strictEqual(patchRes.data.phone, '0912345678');
  });

  it('TC-03: Real Multipart Excel Upload (AUTO Multi-Platform Preview & Commit) isolates Shopee/TikTok/FB/Mail & drops Proxies', async () => {
    const wb = new ExcelJS.Workbook();
    const ws1 = wb.addWorksheet('MÁY 1 A750');
    ws1.addRow(['-', 'MÁY 1 A750', '', '', 'NÍCH 5K']);
    ws1.addRow(['f02', 'sp_excel_01|Sam11223344', 'spmail@hotmail.com|MailP1|M.C525_BAY.0.U.-CnAcAs|9e5f94bc-831f-4abc-9def-1234567890ab']);

    const ws2 = wb.addWorksheet('25-6');
    ws2.addRow(['ynhngnhl.620331', '@K4aStB!Pf8m', 'namhosibalo@hotmail.com|tc6LFd37|M.C508_BAY.0.U.-Cq1pvu|9e5f94bc-831f-4abc-9def-1234567890ab']);

    const ws3 = wb.addWorksheet('tong accc tiktok');
    ws3.addRow(['ductoan120120|Toan131120@|+84929607038|0|0']);

    const ws4 = wb.addWorksheet('Mai');
    ws4.addRow(['Ngân Hà', 'https://www.facebook.com/profile.php?id=100088899911122', '100088899911122|fbpass99|2FA']);

    const ws5 = wb.addWorksheet('Trang tính2');
    ws5.addRow(['118.70.187.200:57964:YyJYOc:mgPEQF']);
    ws5.addRow(['118.70.187.201:57964:YyJYOc:mgPEQF']);
    ws5.addRow(['118.70.187.202:57964:YyJYOc:mgPEQF']);

    const ws6 = wb.addWorksheet('nháp');
    ws6.addRow(['', '', '', '', '', '', 'solo_mail@outlook.com|SoloP1|M.C531_BAY.0.U.-CjAr|9e5f94bc-831f-4abc-9def-1234567890ab']);

    const buf = await wb.xlsx.writeBuffer();

    // Step A: Preview over HTTP multipart/form-data
    const fdPreview = new FormData();
    fdPreview.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'SHOPI 20-12.xlsx');
    fdPreview.append('mode', 'preview');
    fdPreview.append('platform', 'AUTO');
    const prevRes = await apiFetch('/scan/upload-offline', { method: 'POST', body: fdPreview });
    assert.ok(prevRes.status === 200 || prevRes.status === 201, `Preview failed: ${JSON.stringify(prevRes.data)}`);
    assert.strictEqual(prevRes.data.summary.new_count, 5, 'Should preview 5 valid accounts across 4 platforms');

    // Step B: Commit over HTTP multipart/form-data
    const fdCommit = new FormData();
    fdCommit.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'SHOPI 20-12.xlsx');
    fdCommit.append('mode', 'commit');
    fdCommit.append('platform', 'AUTO');
    const comRes = await apiFetch('/scan/upload-offline', { method: 'POST', body: fdCommit });
    assert.ok(comRes.status === 200 || comRes.status === 201);
    assert.strictEqual(comRes.data.details.inserted, 5);

    // Verify platform placements via HTTP GET /accounts
    const spCheck = await apiFetch('/accounts/sp_excel_01?platform=SHOPEE');
    assert.strictEqual(spCheck.status, 200);
    assert.strictEqual(spCheck.data.password, 'Sam11223344');

    const ttCheck = await apiFetch('/accounts/ynhngnhl.620331?platform=TIKTOK');
    assert.strictEqual(ttCheck.status, 200);
    assert.strictEqual(ttCheck.data.password, '@K4aStB!Pf8m');

    const fbCheck = await apiFetch('/accounts/100088899911122?platform=FACEBOOK');
    assert.strictEqual(fbCheck.status, 200);
    assert.strictEqual(fbCheck.data.password, 'fbpass99');

    const mailCheck = await apiFetch('/accounts/solo_mail@outlook.com?platform=MAIL');
    assert.strictEqual(mailCheck.status, 200);
  });

  it('TC-04: Bulk Lookup, Cross-Platform Isolation, Anti-Double-Spend & Recycle Bin over HTTP', async () => {
    // Create same username on both SHOPEE and TIKTOK
    await apiFetch('/accounts', { method: 'POST', body: JSON.stringify({ platform: 'SHOPEE', username: 'twin_user_99', password: 'Pass123' }) });
    await apiFetch('/accounts', { method: 'POST', body: JSON.stringify({ platform: 'TIKTOK', username: 'twin_user_99', password: 'Pass123' }) });

    // Duplicate scan must NOT flag cross-platform as duplicate
    const dupRes = await apiFetch('/accounts/duplicates/scan');
    assert.strictEqual(dupRes.status, 200);
    assert.strictEqual(dupRes.data.total_duplicate_groups, 0);
    assert.ok(dupRes.data.cross_platform_shared_usernames >= 1);

    // Bulk Lookup
    const lookupRes = await apiFetch('/accounts/lookup-bulk', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['sp_http_01', 'tt_http_01', 'nonexistent_xyz_999'] })
    });
    assert.ok(lookupRes.status === 200 || lookupRes.status === 201, `Lookup failed: ${lookupRes.status}`);
    assert.strictEqual(lookupRes.data.found_count, 2);
    assert.deepStrictEqual(lookupRes.data.not_found, ['nonexistent_xyz_999']);

    // Sell ONLY SHOPEE twin_user_99
    const soldRes = await apiFetch('/accounts/bulk-sold', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['twin_user_99'], sold_to: 'Khach_Test_HTTP', unit_price: 12000, platform: 'SHOPEE' })
    });
    assert.strictEqual(soldRes.data.modified_count, 1);

    // Double-sell guard
    const doubleSold = await apiFetch('/accounts/bulk-sold', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['twin_user_99'], sold_to: 'Khach_Thu_2', unit_price: 12000, platform: 'SHOPEE' })
    });
    assert.strictEqual(doubleSold.data.modified_count, 0, 'Cannot double-sell SOLD account');

    // TIKTOK twin_user_99 must remain AVAILABLE
    const ttTwin = await apiFetch('/accounts/twin_user_99?platform=TIKTOK');
    assert.strictEqual(ttTwin.data.status, 'AVAILABLE');

    // Soft-delete TIKTOK twin -> Restore from Trash
    const delRes = await apiFetch('/accounts/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['twin_user_99'], platform: 'TIKTOK' })
    });
    assert.strictEqual(delRes.data.deleted_count, 1);

    const restRes = await apiFetch('/accounts/trash/restore', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['twin_user_99'], platform: 'TIKTOK' })
    });
    assert.strictEqual(restRes.data.restored_count, 1);
  });

  it('TC-05: Sanitation Stats, Auto-Fix, SOLD Protection, Live-Checker HTTP Flow & Excel Streaming Export', async () => {
    // Seed a corrupted STT doc directly in test DB
    await cleanConn.db.collection('accounts').insertOne({
      platform: 'SHOPEE',
      username: '88',
      username_normalized: '88',
      status: 'AVAILABLE',
      raw: { row_number: 88, values: ['88', 'rescued_http_user', 'RescuedPass@123', '.shopee.vn=SPC_F=abcdef123456789012345'], raw_text: '88 | rescued_http_user | RescuedPass@123' },
      tags: [],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date()
    });

    const sanStats = await apiFetch('/accounts/sanitation/stats');
    assert.strictEqual(sanStats.status, 200);
    assert.ok(sanStats.data.corrupted >= 1);

    const fixRes = await apiFetch('/accounts/auto-fix', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['88'], platform: 'SHOPEE' })
    });
    assert.ok(fixRes.status === 200 || fixRes.status === 201);
    assert.strictEqual(fixRes.data.fixed, 1);

    // Live-Checker HTTP Lifecycle
    const hb = await apiFetch('/accounts/checker/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ worker_name: 'HTTP_Test_Worker', active_threads: 4, delay: 0.2 })
    });
    assert.ok(hb.status === 200 || hb.status === 201);
    assert.strictEqual(hb.data.success, true);

    const startChk = await apiFetch('/accounts/checker/start', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['sp_http_01'], mode: 'SELECTED' })
    });
    assert.strictEqual(startChk.data.status, 'RUNNING');

    const leaseChk = await apiFetch('/accounts/checker/lease', {
      method: 'POST',
      body: JSON.stringify({ batch_size: 5 })
    });
    assert.strictEqual(leaseChk.data.accounts.length, 1);
    assert.strictEqual(leaseChk.data.accounts[0].password, 'SpPass@123');

    await apiFetch('/accounts/checker/report-single', {
      method: 'POST',
      body: JSON.stringify({ username: 'sp_http_01', status: 'LIVE', error_code: 0, coins: 9900 })
    });

    const stopChk = await apiFetch('/accounts/checker/stop', { method: 'POST' });
    assert.strictEqual(stopChk.data.status, 'STOPPED');

    // Excel Streaming Export with same-day date_from / date_to
    const today = new Date().toISOString().slice(0, 10);
    const excelRes = await apiFetch(`/accounts/export/excel?platform=SHOPEE&date_from=${today}&date_to=${today}`);
    assert.strictEqual(excelRes.status, 200);
    assert.ok((excelRes.headers.get('content-type') || '').includes('spreadsheetml.sheet'));
    assert.ok(excelRes.data.byteLength > 2000, 'Exported Excel binary must be non-empty valid XLSX');

    // Local TXT listing & Analytics Summary & Drive Status
    const txtList = await apiFetch('/scan/local-txt');
    assert.strictEqual(txtList.status, 200);
    assert.strictEqual(txtList.data.total_files, 136);

    const statsRes = await apiFetch('/accounts/stats');
    assert.strictEqual(statsRes.status, 200);
    assert.ok(statsRes.data.by_platform.SHOPEE >= 2);
    assert.ok(statsRes.data.by_platform.TIKTOK >= 3);
    assert.ok(statsRes.data.by_platform.FACEBOOK >= 2);
    assert.ok(statsRes.data.by_platform.MAIL >= 2);
    assert.strictEqual(statsRes.data.by_health.LIVE, 1);
    assert.strictEqual(statsRes.data.top_buyers[0]?.name, 'Khach_Test_HTTP');

    const driveStatus = await apiFetch('/integrations/shopee-drive/status');
    assert.strictEqual(driveStatus.status, 200);
    const ttDriveStatus = await apiFetch('/integrations/tiktok-drive/status');
    assert.strictEqual(ttDriveStatus.status, 200);
  });

  it('TC-06: V2.5 Ecosystem Overview, Mail Vault + SOLD Lock, Atomic Exchange Concurrency & Google Sheets Ping', async () => {
    // 1. Seed 3 AVAILABLE TikTok accounts + 1 Shopee IVS_PENDING Hotmail account
    for (const u of ['ex_tt_01', 'ex_tt_02', 'ex_tt_03']) {
      const r = await apiFetch('/accounts', {
        method: 'POST',
        body: JSON.stringify({ platform: 'TIKTOK', username: u, password: `TtPass@${u}`, email: `${u}@hotmail.com` })
      });
      assert.strictEqual(r.status, 201);
    }
    await cleanConn.db.collection('accounts').insertOne({
      platform: 'SHOPEE',
      username: 'sp_ivs_mail_01',
      username_normalized: 'sp_ivs_mail_01',
      email: 'sp_ivs_mail_01@hotmail.com',
      status: 'ERROR',
      health_status: 'IVS_PENDING',
      tags: [],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date()
    });

    // 2. Ecosystem Overview endpoint
    const eco = await apiFetch('/accounts/ecosystem/overview');
    assert.strictEqual(eco.status, 200);
    assert.strictEqual(eco.data.ecosystem_version, '4.0.0');
    assert.ok(eco.data.shopee.ivs_pending >= 1);
    assert.ok(eco.data.tiktok.available >= 3);
    assert.strictEqual(eco.data.integrity.corrupted_active, 0);

    // 3. Mail Vault Pending & Report-Token (unlocks IVS_PENDING -> LIVE + encrypts cookie)
    const pending = await apiFetch('/accounts/mail-vault/pending?target=ivs_pending&limit=10');
    assert.strictEqual(pending.status, 200);
    assert.ok(pending.data.accounts.some(a => a.username === 'sp_ivs_mail_01'));

    const rep = await apiFetch('/accounts/mail-vault/report-token', {
      method: 'POST',
      body: JSON.stringify({
        username: 'sp_ivs_mail_01',
        platform: 'SHOPEE',
        refresh_token: 'M.C555_HTTP_E2E_TOKEN',
        recovery_email: 'seed_ok@hotmail.com',
        unlocked_live: true,
        fresh_cookies: 'SPC_F=fresh_abc1234567890; SPC_EC=live_cookie_xyz'
      })
    });
    assert.ok(rep.status === 200 || rep.status === 201);
    assert.strictEqual(rep.data.updated, true);

    const unlocked = await apiFetch('/accounts/sp_ivs_mail_01?platform=SHOPEE');
    assert.strictEqual(unlocked.data.health_status, 'LIVE');
    assert.strictEqual(unlocked.data.status, 'AVAILABLE');
    assert.strictEqual(unlocked.data.custom_metadata.mail_oauth2.refresh_token, 'M.C555_HTTP_E2E_TOKEN');
    assert.ok(unlocked.data.cookie.includes('SPC_EC=live_cookie_xyz'));

    // SOLD account MUST be protected from report-token overwrite (twin_user_99 SHOPEE was sold in TC-04)
    const soldProt = await apiFetch('/accounts/mail-vault/report-token', {
      method: 'POST',
      body: JSON.stringify({ username: 'twin_user_99', platform: 'SHOPEE', unlocked_live: true })
    });
    assert.strictEqual(soldProt.data.updated, false);
    assert.strictEqual(soldProt.data.protected_skip, true);

    // 4. Atomic Exchange Auto-Fulfillment (ARMS-E19): 2 CONCURRENT orders requesting 2 each from 3 tagged accounts!
    await apiFetch('/accounts/bulk-tag', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['ex_tt_01', 'ex_tt_02', 'ex_tt_03'], tags: ['exchange_lot_1'], platform: 'TIKTOK' })
    });

    const [ordA, ordB] = await Promise.all([
      apiFetch('/accounts/exchange/fulfill-order', {
        method: 'POST',
        body: JSON.stringify({ platform: 'TIKTOK', quantity: 2, sold_to: 'WebShop_A', unit_price: 8000, tags: ['exchange_lot_1'] })
      }),
      apiFetch('/accounts/exchange/fulfill-order', {
        method: 'POST',
        body: JSON.stringify({ platform: 'TIKTOK', quantity: 2, sold_to: 'WebShop_B', unit_price: 8000, tags: ['exchange_lot_1'] })
      })
    ]);
    assert.ok(ordA.status === 200 || ordA.status === 201);
    assert.ok(ordB.status === 200 || ordB.status === 201);
    assert.strictEqual(ordA.data.fulfilled + ordB.data.fulfilled, 3, 'Concurrent orders must claim exactly 3 unique accounts total');
    const claimedNames = [...ordA.data.accounts, ...ordB.data.accounts].map(a => a.username);
    assert.strictEqual(new Set(claimedNames).size, 3, 'ZERO double-spend across concurrent orders!');
    assert.ok(ordA.data.accounts.every(a => a.status === 'SOLD' && a.password.startsWith('TtPass@')));

    // 5. Google Sheets testConnection ping (tabs: []) returns CONNECTED without dummy batch
    const gsPing = await fetch(`${baseUrl}/integrations/google-sheets/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-arms-api-key': process.env.ARMS_API_KEY },
      body: JSON.stringify({ spreadsheetId: 'test_sheet_id', spreadsheetName: 'PING', tabs: [] })
    });
    const gsJson = await gsPing.json();
    assert.strictEqual(gsPing.status, 201);
    assert.strictEqual(gsJson.ok, true);
    assert.strictEqual(gsJson.status, 'CONNECTED');
  });

  it('TC-07: V3/V4 Boxphone Farm Provisioning (E15), Vendor PnL Net Margin (E16) & KMS Security Status (E20)', async () => {
    // 1. Seed 2 clean Shopee accounts for Farm Provisioning + Vendor Cost PnL
    for (const u of ['farm_sp_01', 'farm_sp_02']) {
      const r = await apiFetch('/accounts', {
        method: 'POST',
        body: JSON.stringify({ platform: 'SHOPEE', username: u, password: `FpPass@${u}`, source_file: 'Vendor_Alpha_Lot1.xlsx' })
      });
      assert.strictEqual(r.status, 201);
    }

    // 2. ARMS-E15: Provision 2 accounts atomically onto Boxphone machine P2K9
    const prov = await apiFetch('/accounts/farm/provision', {
      method: 'POST',
      body: JSON.stringify({ machine_id: 'p2k9', quantity: 2, platform: 'SHOPEE' })
    });
    assert.ok(prov.status === 200 || prov.status === 201);
    assert.strictEqual(prov.data.machine_id, 'P2K9');
    assert.strictEqual(prov.data.provisioned, 2);

    const machines = await apiFetch('/accounts/farm/machines?platform=SHOPEE');
    assert.strictEqual(machines.status, 200);
    const p2k9 = machines.data.machines.find(m => m.machine_id === 'P2K9');
    assert.ok(p2k9 && p2k9.total_accounts === 2 && p2k9.health_alert === 'HEALTHY');

    // 3. ARMS-E16: Assign Vendor Cost & verify Real-Time PnL Net Margin
    await cleanConn.db.collection('accounts').updateMany(
      { username_normalized: { $in: ['farm_sp_01', 'farm_sp_02'] } },
      { $set: { 'metadata.source_file': 'Vendor_Alpha_Lot1.xlsx' } }
    );
    const assign = await apiFetch('/accounts/pnl/assign-cost', {
      method: 'POST',
      body: JSON.stringify({ source_file: 'Vendor_Alpha_Lot1.xlsx', vendor_name: 'Vendor_Alpha', unit_cost_price: 3000, warranty_hours: 48 })
    });
    assert.ok(assign.status === 200 || assign.status === 201);
    assert.strictEqual(assign.data.matched_accounts, 2);
    assert.strictEqual(assign.data.total_cost_assigned, 6000);

    // Sell 1 of the 2 accounts at 10,000 -> Revenue 10,000 - Cost 6,000 = +4,000 Net Margin!
    await apiFetch('/accounts/bulk-sold', {
      method: 'POST',
      body: JSON.stringify({ usernames: ['farm_sp_01'], sold_to: 'Khach_PnL', unit_price: 10000, platform: 'SHOPEE' })
    });

    const pnl = await apiFetch('/accounts/pnl/vendors?platform=SHOPEE');
    assert.strictEqual(pnl.status, 200);
    const alpha = pnl.data.vendors.find(v => v.vendor_name === 'Vendor_Alpha');
    assert.ok(alpha, 'Vendor_Alpha must appear in PnL ledger');
    assert.strictEqual(alpha.total_cost, 6000);
    assert.strictEqual(alpha.total_revenue, 10000);
    assert.strictEqual(alpha.net_margin, 4000);

    // 4. ARMS-E20: KMS Envelope Encryption & Automated Backup Status Endpoint
    const sec = await apiFetch('/backup/security-status');
    assert.strictEqual(sec.status, 200);
    assert.ok(sec.data.kms && sec.data.kms.active_key_id);
    assert.strictEqual(sec.data.backup.automated_daily_schedule, '0 3 * * *');
  });
});
