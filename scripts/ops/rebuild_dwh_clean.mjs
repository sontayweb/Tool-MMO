#!/usr/bin/env node
/**
 * ARMS Enterprise — Non-Destructive Clean DWH Rebuild & Reclassification Engine
 *
 * SAFETY GUARANTEES (AGENTS.md Rules 1, 2, 10, 12, 13, 14):
 * - NEVER drops or modifies the source / production `arms` database.
 * - HARD-BLOCKS writing directly to a database named `arms` (must write to a clean
 *   target DB like `arms_rebuild_test` or `arms_v2_clean` for zero-downtime blue-green cutover).
 * - Preserves 100% of SOLD/USED sales history, consumption, health_status, and harvested
 *   `custom_metadata.mail_oauth2` tokens.
 * - Re-parses every record's raw source (`raw.values` / `raw.raw_text`) through the upgraded
 *   @arms/shared AccountParser & PlatformRules with accurate multi-platform classification
 *   (Exclusive Cookies -> Tab Name -> File Name -> Content -> Fallback SHOPEE).
 * - Moves unfixable junk/proxy/header/order rows to `quarantine_junk_accounts` and logs
 *   consensus-merged duplicates to `quarantine_merged_duplicates` (zero data loss).
 *
 * Usage:
 *   node scripts/ops/rebuild_dwh_clean.mjs \
 *     --snapshot data/backups/arms_dwh_snapshot_2026-11-21T16-45-05-707Z.json.gz \
 *     --target-uri mongodb://localhost:27018/arms_rebuild_test \
 *     [--report-out path/to/report.json]
 *
 *   Or reading directly from live MongoDB (read-only):
 *   node scripts/ops/rebuild_dwh_clean.mjs \
 *     --source-uri mongodb://localhost:27017/arms \
 *     --target-uri mongodb://localhost:27017/arms_v2_clean
 */

import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import mongoose from 'mongoose';
import {
  AccountSchema,
  AccountParser,
  CryptoService,
  PlatformRules,
  UsernameNormalizer,
  PLATFORM_FALLBACK_DEFAULT
} from '../../packages/shared/dist/index.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const key = k.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const STATUS_RANK = {
  SOLD: 6,
  USED: 5,
  AVAILABLE: 4,
  ERROR: 3,
  BLACKLISTED: 2,
  TRASH: 1
};

const HEALTH_RANK = {
  LIVE: 5,
  IVS_PENDING: 4,
  SOFT_DEAD: 3,
  DEAD: 2,
  UNKNOWN: 1
};

function mergeRecords(existing, incoming) {
  const merged = { ...existing };

  // Status precedence: SOLD > USED > AVAILABLE > ERROR > BLACKLISTED > TRASH
  const exRank = STATUS_RANK[existing.status] || 0;
  const inRank = STATUS_RANK[incoming.status] || 0;
  if (inRank > exRank) {
    merged.status = incoming.status;
    if (incoming.consumption) merged.consumption = incoming.consumption;
  } else if (!merged.consumption && incoming.consumption) {
    merged.consumption = incoming.consumption;
  }

  // Health precedence: LIVE > IVS_PENDING > SOFT_DEAD > DEAD > UNKNOWN
  const exHRank = HEALTH_RANK[existing.health_status || 'UNKNOWN'] || 0;
  const inHRank = HEALTH_RANK[incoming.health_status || 'UNKNOWN'] || 0;
  if (inHRank > exHRank) {
    merged.health_status = incoming.health_status;
    merged.health_checked_at = incoming.health_checked_at || merged.health_checked_at;
  }

  // Prefer CORE data_layer
  if (incoming.data_layer === 'CORE') {
    merged.data_layer = 'CORE';
    merged.legacy_unverified = false;
  }

  // Consensus credential healing: keep existing, fill missing from incoming
  if (!merged.password_enc && incoming.password_enc) merged.password_enc = incoming.password_enc;
  if (!merged.cookie_enc && incoming.cookie_enc) merged.cookie_enc = incoming.cookie_enc;
  if (!merged.shopee_cookies_enc && incoming.shopee_cookies_enc) merged.shopee_cookies_enc = incoming.shopee_cookies_enc;
  if (!merged.token_enc && incoming.token_enc) merged.token_enc = incoming.token_enc;
  if (!merged.session_token && incoming.session_token) merged.session_token = incoming.session_token;
  if (!merged.email && incoming.email) merged.email = incoming.email;
  if (!merged.email_password_enc && incoming.email_password_enc) merged.email_password_enc = incoming.email_password_enc;
  if (!merged.recovery_email && incoming.recovery_email) merged.recovery_email = incoming.recovery_email;
  if (!merged.mail_health_status && incoming.mail_health_status) merged.mail_health_status = incoming.mail_health_status;
  if (!merged.phone && incoming.phone) merged.phone = incoming.phone;
  if (!merged.machine_id && incoming.machine_id) merged.machine_id = incoming.machine_id;
  if ((merged.coins === undefined || merged.coins === null || merged.coins === 0) && incoming.coins) {
    merged.coins = incoming.coins;
  }

  // Canonical status <-> health_status alignment (never override SOLD/USED)
  if (merged.status !== 'SOLD' && merged.status !== 'USED') {
    const hasMergedCreds = !!(
      merged.password_enc ||
      merged.cookie_enc ||
      merged.shopee_cookies_enc ||
      merged.token_enc ||
      merged.session_token
    );
    if (merged.health_status === 'LIVE') {
      merged.status = 'AVAILABLE';
    } else if (merged.health_status === 'DEAD' || merged.health_status === 'IVS_PENDING') {
      merged.status = hasMergedCreds ? 'ERROR' : 'BLACKLISTED';
    } else if (merged.health_status === 'SOFT_DEAD' && hasMergedCreds) {
      merged.status = 'AVAILABLE';
    }
  }

  // Preserve custom_metadata (especially mail_oauth2 and check_response)
  const mergedMeta = { ...(incoming.custom_metadata || {}), ...(existing.custom_metadata || {}) };
  if (!mergedMeta.mail_oauth2 && incoming.custom_metadata?.mail_oauth2) {
    mergedMeta.mail_oauth2 = incoming.custom_metadata.mail_oauth2;
  }
  if (!mergedMeta.check_response && incoming.custom_metadata?.check_response) {
    mergedMeta.check_response = incoming.custom_metadata.check_response;
  }
  if (Object.keys(mergedMeta).length > 0) merged.custom_metadata = mergedMeta;

  // Quality flags
  merged.quality = {
    has_cookie: !!(merged.cookie_enc || merged.shopee_cookies_enc),
    has_token: !!(merged.token_enc || merged.session_token),
    has_email: !!merged.email,
    parse_errors: [],
    last_check_at: merged.quality?.last_check_at || incoming.quality?.last_check_at,
    last_check_result: merged.quality?.last_check_result || incoming.quality?.last_check_result
  };

  // Merge tags (strip old fix_failed/unfixable tags if merged clean)
  const tagSet = new Set([...(existing.tags || []), ...(incoming.tags || [])]);
  tagSet.delete('fix_failed_duplicate');
  tagSet.delete('unfixable_invalid_username');
  tagSet.delete('unfixable_excel_empty_row');
  tagSet.add('dwh_v2_rebuilt');
  merged.tags = Array.from(tagSet);

  // Keep earliest first_scan_at
  const exFirst = existing.metadata?.first_scan_at ? new Date(existing.metadata.first_scan_at) : null;
  const inFirst = incoming.metadata?.first_scan_at ? new Date(incoming.metadata.first_scan_at) : null;
  if (exFirst && inFirst && inFirst < exFirst) {
    merged.metadata = { ...merged.metadata, first_scan_at: inFirst };
  }

  return merged;
}

async function main() {
  loadDotEnv();
  const args = parseArgs(process.argv);

  const snapshotPath = args['snapshot'];
  const sourceUri = args['source-uri'];
  const targetUri = args['target-uri'];
  const reportOut = args['report-out'];
  const copyOps = Boolean(args['copy-ops-collections']);

  if ((!snapshotPath && !sourceUri) || !targetUri) {
    console.error('Usage: node scripts/ops/rebuild_dwh_clean.mjs --snapshot <file.json.gz>|--source-uri <uri> --target-uri <uri> [--report-out <report.json>]');
    process.exit(1);
  }

  // HARD SAFETY LOCK (Rule 1): Never allow writing directly to DB named `arms`
  const targetDbName = targetUri.split('/').pop().split('?')[0];
  if (!targetDbName || targetDbName.toLowerCase() === 'arms') {
    console.error(`SAFETY BLOCK (Rule 1): Refusing to write directly into production DB "${targetDbName}". Use a new target DB name such as "arms_v2_clean" or "arms_rebuild_test".`);
    process.exit(2);
  }

  const cryptoService = new CryptoService(process.env.ENCRYPTION_KEY_BASE64);
  const safeDecrypt = (enc) => {
    if (!enc) return '';
    try {
      return cryptoService.decrypt(enc);
    } catch {
      return '';
    }
  };
  const safeEncrypt = (plain) => (plain ? cryptoService.encrypt(plain) : undefined);

  // 1. Load source records (read-only)
  let sourceAccounts = [];
  if (snapshotPath) {
    console.log(`[1/4] Reading snapshot (READ-ONLY): ${snapshotPath}`);
    const gz = fs.readFileSync(snapshotPath);
    const json = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
    sourceAccounts = Array.isArray(json) ? json : (json.data?.accounts || json.accounts || []);
  } else {
    console.log(`[1/4] Reading source MongoDB (READ-ONLY): ${sourceUri}`);
    const srcConn = await mongoose.createConnection(sourceUri).asPromise();
    sourceAccounts = await srcConn.db.collection('accounts').find({}).toArray();
    await srcConn.close();
  }

  console.log(`      Loaded ${sourceAccounts.length.toLocaleString()} source account records.`);

  const beforeStats = {
    total: sourceAccounts.length,
    by_platform: {},
    by_status: {},
    by_platform_status: {}
  };

  // Pre-scan sheets & workbooks across ALL rows to detect proxy/order sheets and pure TikTok Shop workbooks/tabs
  const sheetRowsMap = new Map();
  const workbookSignals = new Map();
  const sheetSignals = new Map();
  const SP_COOKIE_RE = /SPC_F=|SPC_ST=|SPC_EC=|\.shopee\.vn/i;
  const TT_COOKIE_RE = /ttwid=|odin_tt=|perf_feed_cache=|passport_csrf_token=/i;
  const TT_ORD18_RE = /\b57[6-9]\d{15}\b/;
  const TT_DOT6_RE = /\b[a-z]{3,18}[._]\d{6}\b/;

  const bumpSignal = (map, k, doc, rawText) => {
    let s = map.get(k);
    if (!s) {
      s = { total: 0, liveIvs: 0, spCk: 0, ttCk: 0, ttOrd: 0, ttK4a: 0, ttDot6: 0 };
      map.set(k, s);
    }
    s.total++;
    if (doc.health_status === 'LIVE' || doc.health_status === 'IVS_PENDING') s.liveIvs++;
    if (SP_COOKIE_RE.test(rawText) || doc.shopee_cookies_enc) s.spCk++;
    if (TT_COOKIE_RE.test(rawText)) s.ttCk++;
    if (TT_ORD18_RE.test(rawText)) s.ttOrd++;
    if (rawText.includes('@K4a')) s.ttK4a++;
    if (TT_DOT6_RE.test(rawText)) s.ttDot6++;
  };

  for (const doc of sourceAccounts) {
    const sf = doc.metadata?.source_file || '';
    const ss = doc.metadata?.source_sheet || '';
    const key = `${sf}:::${ss}`;
    const rawText = typeof doc.raw?.raw_text === 'string'
      ? doc.raw.raw_text
      : (Array.isArray(doc.raw?.values) ? doc.raw.values.join(' | ') : '');

    if (sf) bumpSignal(workbookSignals, sf, doc, rawText);
    bumpSignal(sheetSignals, key, doc, rawText);

    if (!sheetRowsMap.has(key)) sheetRowsMap.set(key, []);
    const arr = sheetRowsMap.get(key);
    if (arr.length < 40) {
      if (Array.isArray(doc.raw?.values) && doc.raw.values.length > 0) {
        arr.push(doc.raw.values);
      } else if (doc.raw?.raw_text) {
        arr.push([doc.raw.raw_text]);
      }
    }
  }
  const sheetClassCache = new Map();
  for (const [key, sampleRows] of sheetRowsMap.entries()) {
    const [sf, ss] = key.split(':::');
    sheetClassCache.set(key, AccountParser.classifySheet(sf, ss, sampleRows));
  }

  // Identify pure TikTok Shop workbooks & tabs (0 Shopee cookies AND 0 Shopee LIVE/IVS proven by API)
  const pureTikTokWorkbooks = new Set();
  for (const [sf, s] of workbookSignals.entries()) {
    if (
      s.liveIvs === 0 &&
      s.spCk === 0 &&
      s.total >= 20 &&
      (s.ttOrd > 0 || (s.ttK4a + s.ttDot6) / s.total >= 0.40)
    ) {
      pureTikTokWorkbooks.add(sf);
    }
  }
  const pureTikTokSheets = new Set();
  for (const [key, s] of sheetSignals.entries()) {
    if (
      s.liveIvs === 0 &&
      s.spCk === 0 &&
      s.total >= 10 &&
      (s.ttCk > 0 || s.ttOrd > 0 || s.ttK4a / s.total >= 0.30 || s.ttDot6 / s.total >= 0.60)
    ) {
      pureTikTokSheets.add(key);
    }
  }
  console.log(`      Detected ${pureTikTokWorkbooks.size} pure TikTok Shop workbooks and ${pureTikTokSheets.size} pure TikTok Shop sheets.`);

  // 2. Re-parse & Reclassify every record
  console.log('[2/4] Re-parsing & reclassifying all records with upgraded @arms/shared engine...');
  const cleanMap = new Map(); // `${platform}:${username_normalized}` -> clean doc
  const quarantineJunk = [];
  const mergedDuplicates = [];

  const transitions = {}; // `${oldPlatform}->${newPlatform}` -> count
  let recoveredUsernames = 0;
  let preservedMailOauth = 0;
  let preservedSoldUsed = 0;

  for (const doc of sourceAccounts) {
    const rawOldPlat = (doc.platform || 'OTHER').toUpperCase();
    const oldPlatform = ['SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL', 'OTHER'].includes(rawOldPlat)
      ? rawOldPlat
      : (rawOldPlat.startsWith('TIKTOK') ? 'TIKTOK' : PLATFORM_FALLBACK_DEFAULT);
    const oldStatus = doc.status || 'AVAILABLE';
    beforeStats.by_platform[oldPlatform] = (beforeStats.by_platform[oldPlatform] || 0) + 1;
    beforeStats.by_status[oldStatus] = (beforeStats.by_status[oldStatus] || 0) + 1;
    const psKey = `${oldPlatform}:${oldStatus}`;
    beforeStats.by_platform_status[psKey] = (beforeStats.by_platform_status[psKey] || 0) + 1;

    const sf = doc.metadata?.source_file || '';
    const ss = doc.metadata?.source_sheet || '';
    const isProtected = oldStatus === 'SOLD' || oldStatus === 'USED';
    const isHighValueProtected = isProtected || ['LIVE', 'IVS_PENDING'].includes(doc.health_status || '') || !!doc.custom_metadata?.mail_oauth2;
    if (isProtected) preservedSoldUsed++;

    // Decrypt existing cookie to check exclusive cookie fingerprint if raw didn't retain cookie
    const existingCookiePlain = safeDecrypt(doc.cookie_enc) || safeDecrypt(doc.shopee_cookies_enc);
    const cookiePlatFromDb = AccountParser.detectExclusiveCookiePlatform(existingCookiePlain);

    // Ground-truth protection: if Shopee Login API already proved LIVE or IVS_PENDING on this account,
    // lock platform to SHOPEE regardless of filename ambiguity!
    const isProvenShopeeByApi = oldPlatform === 'SHOPEE' && ['LIVE', 'IVS_PENDING'].includes(doc.health_status || '');

    // Check if source sheet is a pure Proxy / Order sheet (only quarantine if NOT high-value protected)
    const sheetKey = `${sf}:::${ss}`;
    const sheetClass = sheetClassCache.get(sheetKey);
    const hasRawValues = Array.isArray(doc.raw?.values) && doc.raw.values.length > 0;
    const hasRawText = typeof doc.raw?.raw_text === 'string' && doc.raw.raw_text.trim().length > 0;

    // Sheet-level & Workbook-level TikTok Shop propagation:
    // If the sheet or entire workbook is proven pure TikTok Shop (0 Shopee cookies & 0 Shopee LIVE/IVS),
    // propagate TIKTOK to sibling tabs/rows (e.g. NN-Đặt Đơn T6 tabs `file 2`, `File lấy data`, `thông tin xong`, and `18/1`).
    const isSheetOrWorkbookTikTok =
      !isProvenShopeeByApi &&
      !cookiePlatFromDb &&
      !sheetClass?.is_non_account_sheet &&
      (
        pureTikTokSheets.has(sheetKey) ||
        pureTikTokWorkbooks.has(sf) ||
        (sheetClass && sheetClass.platform === 'TIKTOK' && ['COOKIE', 'TAB', 'CONTENT'].includes(sheetClass.confidence))
      );
    const sheetHintPlatform = isSheetOrWorkbookTikTok ? 'TIKTOK' : undefined;

    let parsed = null;
    const ctx = {
      source_file: sf,
      source_tab: ss,
      default_platform: isProvenShopeeByApi ? 'SHOPEE' : (cookiePlatFromDb || sheetHintPlatform || 'AUTO')
    };

    if (hasRawValues) {
      parsed = AccountParser.parseRow(doc.raw.values, doc.raw?.row_number || 1, ctx);
    } else if (hasRawText) {
      parsed = AccountParser.parseLine(doc.raw.raw_text, doc.raw?.row_number || 1, ctx);
    }

    // If raw parsing failed/was absent, validate existing document fields cleanly
    let finalPlatform = PLATFORM_FALLBACK_DEFAULT;
    let finalUsername = '';
    let finalUsernameNorm = '';
    let usernameChanged = false;
    let isValidRecord = false;
    let junkReason = '';

    if (parsed && parsed.is_valid && parsed.username_normalized) {
      finalPlatform = (parsed.platform && parsed.platform !== 'OTHER') ? parsed.platform : (cookiePlatFromDb || oldPlatform || PLATFORM_FALLBACK_DEFAULT);
      finalUsername = parsed.username;
      finalUsernameNorm = parsed.username_normalized;
      usernameChanged = finalUsernameNorm !== UsernameNormalizer.normalize(doc.username || '');
      isValidRecord = true;
    } else {
      // Fallback: check if existing doc username (without dup_ prefix) is valid and not from proxy sheet
      const existingUser = UsernameNormalizer.stripInvisible(doc.username || '');
      const existingNorm = UsernameNormalizer.normalize(existingUser);
      const inferredPlat = cookiePlatFromDb
        || AccountParser.matchKeywordPlatform(ss)
        || AccountParser.matchKeywordPlatform(sf)
        || (PlatformRules.isValidEmail(existingUser) ? 'MAIL' : oldPlatform);

      if (
        !sheetClass?.is_non_account_sheet &&
        existingNorm &&
        !existingNorm.startsWith('dup_') &&
        !existingNorm.startsWith('junk_') &&
        PlatformRules.isValidUsername(inferredPlat, existingNorm) &&
        UsernameNormalizer.isValid(existingNorm, inferredPlat)
      ) {
        finalPlatform = inferredPlat === 'OTHER' ? PLATFORM_FALLBACK_DEFAULT : inferredPlat;
        finalUsername = existingUser;
        finalUsernameNorm = existingNorm;
        isValidRecord = true;
      } else {
        junkReason = parsed?.error_reason || sheetClass?.reason || 'UNFIXABLE_JUNK_RECORD';
      }
    }

    // If record is junk AND NOT high-value protected (SOLD/USED/LIVE/IVS_PENDING/mail_oauth2) -> quarantine cleanly
    if (!isValidRecord && !isHighValueProtected) {
      quarantineJunk.push({
        original_id: doc._id,
        old_platform: oldPlatform,
        old_username: doc.username,
        old_status: oldStatus,
        reason: junkReason,
        source_file: sf,
        source_sheet: ss,
        raw_text: (doc.raw?.raw_text || '').slice(0, 300),
        quarantined_at: new Date()
      });
      continue;
    }

    // Protected SOLD/USED/LIVE/IVS/OAuth2 fallback even if username was legacy
    if (!isValidRecord && isHighValueProtected) {
      finalPlatform = oldPlatform;
      finalUsername = doc.username || `legacy_protected_${String(doc._id).slice(-6)}`;
      finalUsernameNorm = UsernameNormalizer.normalize(finalUsername);
    }

    if (usernameChanged) recoveredUsernames++;
    const transKey = `${oldPlatform}->${finalPlatform}`;
    transitions[transKey] = (transitions[transKey] || 0) + 1;

    // Build clean rebuilt record (carefully handling password when username changed from email -> real user!)
    const passwordEnc = parsed?.password
      ? safeEncrypt(parsed.password)
      : (!usernameChanged ? doc.password_enc : undefined);
    const cookieEnc = parsed?.cookie
      ? safeEncrypt(parsed.cookie)
      : doc.cookie_enc;
    const tokenEnc = parsed?.token
      ? safeEncrypt(parsed.token)
      : doc.token_enc;
    const sessionToken = parsed?.session_token
      ? safeEncrypt(parsed.session_token)
      : doc.session_token;
    const email = parsed?.email || (PlatformRules.isValidEmail(doc.email || '') ? doc.email : undefined);
    const emailPasswordEnc = parsed?.email_password
      ? safeEncrypt(parsed.email_password)
      : doc.email_password_enc;
    const recoveryEmail = parsed?.recovery_email || doc.recovery_email || doc.custom_metadata?.recovery_email;

    const mergedCustomMeta = { ...(doc.custom_metadata || {}), ...(parsed?.custom_metadata || {}) };
    if (doc.custom_metadata?.mail_oauth2) {
      mergedCustomMeta.mail_oauth2 = doc.custom_metadata.mail_oauth2;
      preservedMailOauth++;
    }
    if (doc.custom_metadata?.check_response) {
      mergedCustomMeta.check_response = doc.custom_metadata.check_response;
    }

    const hasCoreCreds = !!(passwordEnc || cookieEnc || doc.shopee_cookies_enc || tokenEnc || sessionToken);
    let finalStatus = oldStatus;
    if (!isProtected) {
      const hs = doc.health_status || 'UNKNOWN';
      if (hs === 'LIVE') {
        finalStatus = 'AVAILABLE';
      } else if (hs === 'DEAD' || hs === 'IVS_PENDING') {
        finalStatus = hasCoreCreds ? 'ERROR' : 'BLACKLISTED';
      } else if (!hasCoreCreds) {
        finalStatus = 'BLACKLISTED';
      } else if (oldStatus === 'BLACKLISTED' && (usernameChanged || oldPlatform !== finalPlatform)) {
        // Rescued previously mis-parsed duplicate/corrupted/misclassified account
        finalStatus = 'AVAILABLE';
      }
    }

    const cleanTags = Array.from(new Set([
      ...(doc.tags || []).filter(t => !['fix_failed_duplicate', 'unfixable_invalid_username', 'unfixable_excel_empty_row'].includes(t)),
      finalPlatform.toLowerCase(),
      'dwh_v2_rebuilt'
    ]));

    const rebuiltDoc = {
      platform: finalPlatform,
      username: finalUsername,
      username_normalized: finalUsernameNorm,
      password_enc: passwordEnc,
      cookie_enc: cookieEnc,
      shopee_cookies_enc: doc.shopee_cookies_enc,
      token_enc: tokenEnc,
      session_token: sessionToken,
      machine_id: parsed?.machine_id || doc.machine_id,
      phone: parsed?.phone || doc.phone,
      coins: parsed?.custom_metadata?.coins ?? doc.coins,
      email,
      email_password_enc: emailPasswordEnc,
      recovery_email: recoveryEmail,
      mail_health_status: doc.mail_health_status,
      custom_metadata: Object.keys(mergedCustomMeta).length > 0 ? mergedCustomMeta : undefined,
      raw: doc.raw,
      raw_enc: doc.raw_enc,
      metadata: {
        ...(doc.metadata || {}),
        first_scan_at: doc.metadata?.first_scan_at ? new Date(doc.metadata.first_scan_at) : new Date(),
        last_scan_at: doc.metadata?.last_scan_at ? new Date(doc.metadata.last_scan_at) : new Date()
      },
      data_layer: doc.data_layer || (finalPlatform === 'SHOPEE' && doc.health_status !== 'LIVE' ? 'RAW' : 'CORE'),
      legacy_unverified: doc.legacy_unverified ?? (finalPlatform === 'SHOPEE' && doc.health_status !== 'LIVE'),
      status: finalStatus,
      health_status: doc.health_status || 'UNKNOWN',
      health_checked_at: doc.health_checked_at ? new Date(doc.health_checked_at) : undefined,
      consumption: doc.consumption,
      quality: {
        has_cookie: !!(cookieEnc || doc.shopee_cookies_enc),
        has_token: !!(tokenEnc || sessionToken),
        has_email: !!email,
        parse_errors: [],
        last_check_at: doc.quality?.last_check_at ? new Date(doc.quality.last_check_at) : undefined,
        last_check_result: doc.quality?.last_check_result
      },
      tags: cleanTags,
      history: (doc.history || []).slice(-20)
    };

    const compositeKey = `${finalPlatform}:${finalUsernameNorm}`;
    if (cleanMap.has(compositeKey)) {
      const merged = mergeRecords(cleanMap.get(compositeKey), rebuiltDoc);
      cleanMap.set(compositeKey, merged);
      mergedDuplicates.push({
        platform: finalPlatform,
        username_normalized: finalUsernameNorm,
        merged_from_old_username: doc.username,
        merged_from_old_platform: oldPlatform,
        source_file: sf,
        source_sheet: ss
      });
    } else {
      cleanMap.set(compositeKey, rebuiltDoc);
    }
  }

  const rebuiltList = Array.from(cleanMap.values());

  // 3. Write into clean target DB (STRICT ZERO-DROP NON-DESTRUCTIVE GUARD - Rule 1)
  console.log(`[3/4] Writing ${rebuiltList.length.toLocaleString()} clean accounts + ${quarantineJunk.length.toLocaleString()} quarantined junk into ${targetUri}...`);
  const targetConn = await mongoose.createConnection(targetUri).asPromise();
  try {
    const TargetAccount = targetConn.model('Account', AccountSchema);
    const junkCol = targetConn.db.collection('quarantine_junk_accounts');
    const dupCol = targetConn.db.collection('quarantine_merged_duplicates');

    // Non-destructive guard (Rule 1): NEVER call drop()/dropDatabase()/deleteMany().
    // Require a fresh empty target DB so existing databases remain 100% intact.
    const existingTargetCount = await TargetAccount.countDocuments({});
    if (existingTargetCount > 0) {
      console.error(`NON-DESTRUCTIVE GUARD (Rule 1): Target DB "${targetDbName}" already contains ${existingTargetCount.toLocaleString()} accounts. Refusing to drop or overwrite! Specify a fresh empty DB name (e.g. arms_v2).`);
      process.exit(3);
    }

    await TargetAccount.createIndexes();

    // Insert in chunks of 1000
    for (let i = 0; i < rebuiltList.length; i += 1000) {
      const chunk = rebuiltList.slice(i, i + 1000);
      await TargetAccount.insertMany(chunk, { ordered: false });
    }
    for (let i = 0; i < quarantineJunk.length; i += 2000) {
      await junkCol.insertMany(quarantineJunk.slice(i, i + 2000), { ordered: false });
    }
    for (let i = 0; i < mergedDuplicates.length; i += 2000) {
      await dupCol.insertMany(mergedDuplicates.slice(i, i + 2000), { ordered: false });
    }

    // Optional: Copy operational collections from source MongoDB for full Blue-Green drop-in cutover
    const copiedOps = {};
    if (copyOps && sourceUri) {
      const opsCollections = ['raw_accounts', 'auditlogs', 'teams', 'users', 'apikeys', 'scanbatches', 'system_settings', 'worker_heartbeats'];
      const srcOpsConn = await mongoose.createConnection(sourceUri).asPromise();
      try {
        const existingCols = new Set((await srcOpsConn.db.listCollections().toArray()).map(c => c.name));
        for (const colName of opsCollections) {
          if (!existingCols.has(colName)) continue;
          const targetColExisting = await targetConn.db.collection(colName).countDocuments({});
          if (targetColExisting > 0) {
            copiedOps[colName] = targetColExisting;
            continue;
          }
          const docs = await srcOpsConn.db.collection(colName).find({}).toArray();
          if (docs.length > 0) {
            for (let i = 0; i < docs.length; i += 1000) {
              await targetConn.db.collection(colName).insertMany(docs.slice(i, i + 1000), { ordered: false });
            }
          }
          copiedOps[colName] = docs.length;
        }
      } finally {
        await srcOpsConn.close();
      }
    }

    // 4. Verify integrity directly from target MongoDB!
    console.log('[4/4] Running post-rebuild integrity verification queries on target MongoDB...');
    const [
      totalAfter,
      byPlatformAgg,
      byPlatformStatusAgg,
      corruptedAfter,
      tiktokCookieInShopee,
      tiktokTabInShopee,
      proxyInAccounts,
      pureSttInAccounts,
      availableButDeadOrIvs,
      liveInTarget,
      ivsInTarget,
      oauth2InTarget,
      nnDatDonInShopee
    ] = await Promise.all([
      TargetAccount.countDocuments({}),
      TargetAccount.aggregate([{ $group: { _id: '$platform', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      TargetAccount.aggregate([{ $group: { _id: { p: '$platform', s: '$status' }, count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      TargetAccount.countDocuments(PlatformRules.getCorruptedMongoFilter('ALL', false)),
      TargetAccount.countDocuments({ platform: 'SHOPEE', 'raw.raw_text': /ttwid=|odin_tt=|perf_feed_cache=/i }),
      TargetAccount.countDocuments({ platform: 'SHOPEE', 'metadata.source_sheet': /tiktok/i }),
      TargetAccount.countDocuments({ username: /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/ }),
      TargetAccount.countDocuments({ platform: { $ne: 'FACEBOOK' }, username: /^\d+$/ }),
      TargetAccount.countDocuments({ status: 'AVAILABLE', health_status: { $in: ['DEAD', 'IVS_PENDING'] } }),
      TargetAccount.countDocuments({ health_status: 'LIVE' }),
      TargetAccount.countDocuments({ health_status: 'IVS_PENDING' }),
      TargetAccount.countDocuments({ 'custom_metadata.mail_oauth2': { $exists: true, $ne: null } }),
      TargetAccount.countDocuments({ platform: 'SHOPEE', 'metadata.source_file': 'NN-Đặt Đơn T6' })
    ]);

    const afterByPlatform = {};
    byPlatformAgg.forEach(x => { afterByPlatform[x._id] = x.count; });
    const afterByPlatformStatus = {};
    byPlatformStatusAgg.forEach(x => { afterByPlatformStatus[`${x._id.p}:${x._id.s}`] = x.count; });

    const report = {
      target_db: targetDbName,
      executed_at: new Date().toISOString(),
      before: beforeStats,
      after: {
        clean_accounts: totalAfter,
        quarantined_junk: quarantineJunk.length,
        consensus_merged_duplicates: mergedDuplicates.length,
        accounting_check: totalAfter + quarantineJunk.length + mergedDuplicates.length === sourceAccounts.length,
        by_platform: afterByPlatform,
        by_platform_status: afterByPlatformStatus
      },
      recovery_metrics: {
        recovered_real_usernames: recoveredUsernames,
        platform_transitions: transitions,
        preserved_sold_used: preservedSoldUsed,
        preserved_mail_oauth2: oauth2InTarget,
        preserved_live_accounts: liveInTarget,
        preserved_ivs_accounts: ivsInTarget
      },
      integrity_audit: {
        active_corrupted_after_rebuild: corruptedAfter,
        tiktok_cookie_leaked_in_shopee: tiktokCookieInShopee,
        tiktok_tab_leaked_in_shopee: tiktokTabInShopee,
        proxy_ip_leaked_in_accounts: proxyInAccounts,
        pure_stt_leaked_in_accounts: pureSttInAccounts,
        available_but_dead_or_ivs: availableButDeadOrIvs,
        nn_dat_don_t6_in_shopee: nnDatDonInShopee
      },
      copied_operational_collections: copiedOps
    };

    console.log('\n=== DWH REBUILD SUMMARY ===');
    console.log(JSON.stringify(report, null, 2));

    if (reportOut) {
      fs.mkdirSync(path.dirname(path.resolve(reportOut)), { recursive: true });
      fs.writeFileSync(reportOut, JSON.stringify(report, null, 2), 'utf8');
      console.log(`\nReport written to: ${reportOut}`);
    }
  } finally {
    await targetConn.close();
  }
}

main().catch((err) => {
  console.error('REBUILD FAILED:', err);
  process.exit(1);
});
