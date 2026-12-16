import { Injectable, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { IScanBatch, IAccount, AccountParser, UsernameNormalizer, CryptoService, extractCellText, PLATFORM_FALLBACK_DEFAULT } from '@arms/shared';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service.js';

export interface IOfflineProcessResult {
  mode: 'preview' | 'commit';
  file_name: string;
  total_parsed?: number;
  inserted?: number;
  updated?: number;
  summary: {
    total_parsed: number;
    new_count: number;
    update_available_count: number;
    alert_sold_count: number;
    alert_used_count: number;
    alert_blacklisted_count: number;
    invalid_count: number;
  };
  batch_id?: string;
  preview?: {
    new_accounts: any[];
    update_available: any[];
    alert_sold: any[];
    alert_used: any[];
    alert_blacklisted: any[];
    invalid: any[];
  };
  details?: {
    inserted: number;
    updated: number;
    protected: number;
    errors: number;
  };
}

@Injectable()
export class ScanService {
  constructor(
    @InjectModel('ScanBatch') private readonly batchModel: Model<IScanBatch>,
    @InjectModel('Account') private readonly accountModel: Model<IAccount>,
    @InjectQueue('scan-queue') private readonly scanQueue: Queue,
    private readonly cryptoService: CryptoService,
    private readonly auditService: AuditService,
    @Optional() @InjectModel('RawAccount') private readonly rawAccountModel?: Model<any>
  ) { }

  private computeRawLineHash(platform: string, usernameNorm: string, rawText: string): string {
    return crypto
      .createHash('sha256')
      .update(`${platform}:${usernameNorm}:${(rawText || '').trim()}`)
      .digest('hex');
  }

  private safeCleanupUploadedTempFile(filePath: string) {
    try {
      const normalizedPath = path.resolve(filePath).toLowerCase();
      if (normalizedPath.includes(`${path.sep}uploads${path.sep}`) && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch { }
  }

  async createBatch(
    fileName: string,
    fileSize: number,
    managedBy: string,
    filePath: string,
    extraData?: { callbackUrl?: string; spreadsheetId?: string; platform?: string }
  ) {
    const batch = await this.batchModel.create({
      status: 'PENDING',
      platform: extraData?.platform || 'AUTO',
      file_name: fileName,
      file_size: fileSize,
      total_rows: 0,
      valid_rows: 0,
      new_accounts: 0,
      duplicate_accounts: 0,
      error_rows: 0,
      sheets: [],
      row_errors: [],
      managed_by: managedBy,
      callback_url: extraData?.callbackUrl,
      spreadsheet_id: extraData?.spreadsheetId,
      started_at: new Date()
    });

    await this.scanQueue.add('scan-excel', {
      batchId: batch._id.toString(),
      filePath,
      managedBy
    });

    return batch;
  }

  async getBatches(limit = 20, skip = 0) {
    const total = await this.batchModel.countDocuments();
    const batches = await this.batchModel.find()
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
    return { batches, total };
  }

  async getBatch(id: string) {
    const batch = await this.batchModel.findById(id).exec();
    if (!batch) {
      throw new NotFoundException('Không tìm thấy batch scan');
    }
    return batch;
  }

  async getBatchErrors(id: string) {
    const batch = await this.getBatch(id);
    return batch.row_errors || [];
  }

  // ----------------------------------------------------------------
  // SMART OFFLINE FILE PROCESSOR (Preview & Commit)
  // ----------------------------------------------------------------
  async processOfflineFile(
    filePath: string,
    originalName: string,
    managedBy: string,
    mode: 'preview' | 'commit' = 'preview',
    platform = 'SHOPEE'
  ): Promise<IOfflineProcessResult> {
    if (!fs.existsSync(filePath)) {
      throw new BadRequestException(`Không tìm thấy file tải lên tại: ${filePath}`);
    }

    const requestedPlatform = (platform || 'AUTO').toUpperCase();
    const isAutoPlatform = requestedPlatform === 'AUTO';
    const ext = path.extname(originalName).toLowerCase();
    const parsedLines: any[] = [];

    if (ext === '.txt' || ext === '.csv' || ext === '.tsv') {
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = AccountParser.parseText(content, { source_file: originalName, source_tab: 'Offline Import', default_platform: requestedPlatform });
      lines.forEach(l => parsedLines.push({ ...l, source_sheet: 'Offline Import' }));
    } else if (ext === '.xlsx' || ext === '.xls') {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(filePath);
      for (const worksheet of workbook.worksheets) {
        const sheetName = worksheet.name || 'Offline Import';
        const sheetRows: string[][] = [];
        worksheet.eachRow((row) => {
          const rowArray: string[] = [];
          row.eachCell({ includeEmpty: true }, (c) => {
            rowArray.push(extractCellText(c.value));
          });
          if (rowArray.some(v => v.length > 0)) {
            sheetRows.push(rowArray);
          }
        });

        // Bỏ qua các sheet rác thuần Proxy / Order-ID trong workbook Excel
        const sheetClass = AccountParser.classifySheet(originalName, sheetName, sheetRows);
        if (sheetClass.is_non_account_sheet) continue;

        sheetRows.forEach((rowArray, idx) => {
          const rowNumber = idx + 1;
          if (rowNumber === 1 && sheetRows.length > 1) {
            const joinedHeader = rowArray.join(' ').toLowerCase();
            if (joinedHeader.includes('user') || joinedHeader.includes('tài khoản') || joinedHeader.includes('thông tin acc') || joinedHeader.includes('pass') || rowArray[0]?.toUpperCase() === 'STT') {
              return; // skip header
            }
          }

          const parsed = AccountParser.parseRow(rowArray, rowNumber, {
            source_file: originalName,
            source_tab: sheetName,
            default_platform: requestedPlatform
          });
          parsedLines.push({ ...parsed, source_sheet: sheetName, row_values: rowArray });
        });
      }
    } else {
      // Fallback text parser
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = AccountParser.parseText(content, { source_file: originalName, source_tab: 'Offline Import', default_platform: requestedPlatform });
      lines.forEach(l => parsedLines.push({ ...l, source_sheet: 'Offline Import' }));
    }

    if (parsedLines.length === 0) {
      throw new BadRequestException('File không chứa dữ liệu tài khoản hợp lệ.');
    }

    // Lookup all valid normalized usernames in MongoDB scoped by platform (composite key platform:username_normalized)
    const validLines = parsedLines.filter(l => l.is_valid && l.username_normalized);
    const validUsernames = Array.from(new Set(validLines.map(l => l.username_normalized)));

    const lookupFilter: any = { username_normalized: { $in: validUsernames } };
    if (!isAutoPlatform) lookupFilter.platform = requestedPlatform;
    const existingAccounts = await this.accountModel.find(lookupFilter).exec();

    const existingMap = new Map<string, IAccount>();
    existingAccounts.forEach(acc => existingMap.set(`${acc.platform || PLATFORM_FALLBACK_DEFAULT}:${acc.username_normalized}`, acc));

    // Categorization (with intra-file deduplication keyed by platform:username_normalized)
    const newAccounts: any[] = [];
    const updateAvailable: any[] = [];
    const alertSold: any[] = [];
    const alertUsed: any[] = [];
    const alertBlacklisted: any[] = [];
    const invalidAccounts: any[] = [];
    const seenInFile = new Set<string>();
    const byPlatformCounts: Record<string, number> = {};

    parsedLines.forEach(item => {
      if (!item.is_valid) {
        invalidAccounts.push({
          line_number: item.line_number,
          raw: (item.raw || '').substring(0, 80),
          reason: item.error_reason || 'INVALID'
        });
        return;
      }

      const itemPlatform = isAutoPlatform
        ? ((item.platform && item.platform !== 'OTHER') ? item.platform : PLATFORM_FALLBACK_DEFAULT)
        : requestedPlatform;
      const compositeKey = `${itemPlatform}:${item.username_normalized}`;

      if (seenInFile.has(compositeKey)) {
        return;
      }
      seenInFile.add(compositeKey);
      byPlatformCounts[itemPlatform] = (byPlatformCounts[itemPlatform] || 0) + 1;

      const existing = existingMap.get(compositeKey);
      if (!existing) {
        newAccounts.push({
          line_number: item.line_number,
          raw: item.raw,
          row_values: item.row_values,
          source_sheet: item.source_sheet || 'Offline Import',
          platform: itemPlatform,
          username: item.username,
          username_normalized: item.username_normalized,
          has_password: !!item.password,
          has_cookie: !!item.cookie,
          has_email: !!item.email,
          has_token: !!(item.token || item.session_token),
          phone: item.phone,
          email: item.email,
          recovery_email: item.recovery_email,
          password: item.password,
          cookie: item.cookie,
          token: item.token,
          session_token: item.session_token,
          machine_id: item.machine_id,
          coins: item.custom_metadata?.coins,
          custom_metadata: item.custom_metadata,
          email_password: item.email_password,
          status: 'AVAILABLE'
        });
      } else {
        const detail = {
          line_number: item.line_number,
          raw: item.raw,
          row_values: item.row_values,
          source_sheet: item.source_sheet || 'Offline Import',
          platform: itemPlatform,
          username: existing.username,
          username_normalized: existing.username_normalized,
          current_status: existing.status,
          source_file: existing.metadata?.source_file || 'N/A',
          first_scan_at: existing.metadata?.first_scan_at,
          sold_to: existing.consumption?.sold_to,
          sold_at: existing.consumption?.sold_at,
          new_data: {
            has_cookie: !!item.cookie,
            has_email: !!item.email,
            has_password: !!item.password
          },
          phone: item.phone,
          password: item.password,
          cookie: item.cookie,
          token: item.token,
          session_token: item.session_token,
          machine_id: item.machine_id,
          coins: item.custom_metadata?.coins,
          custom_metadata: item.custom_metadata,
          email: item.email,
          recovery_email: item.recovery_email,
          email_password: item.email_password
        };

        if (existing.status === 'AVAILABLE') {
          updateAvailable.push(detail);
        } else if (existing.status === 'SOLD') {
          alertSold.push(detail);
        } else if (existing.status === 'USED') {
          alertUsed.push(detail);
        } else if (existing.status === 'BLACKLISTED') {
          alertBlacklisted.push(detail);
        } else {
          updateAvailable.push(detail);
        }
      }
    });

    const summary = {
      total_parsed: parsedLines.length,
      new_count: newAccounts.length,
      update_available_count: updateAvailable.length,
      alert_sold_count: alertSold.length,
      alert_used_count: alertUsed.length,
      alert_blacklisted_count: alertBlacklisted.length,
      invalid_count: invalidAccounts.length
    };

    const maskPreviewItem = (a: any) => ({
      ...a,
      password: a.password ? '******' : '',
      cookie: a.cookie ? a.cookie.substring(0, 25) + '...' : '',
      token: a.token ? '******' : '',
      session_token: a.session_token ? '******' : '',
      email_password: a.email_password ? '******' : '',
      raw: a.raw ? String(a.raw).substring(0, 60) + '...' : ''
    });

    // If PREVIEW MODE -> cleanup temp uploaded file & return without database writes
    if (mode === 'preview') {
      this.safeCleanupUploadedTempFile(filePath);
      return {
        mode: 'preview',
        file_name: originalName,
        total_parsed: summary.total_parsed,
        summary,
        preview: {
          new_accounts: newAccounts.slice(0, 30).map(maskPreviewItem),
          update_available: updateAvailable.slice(0, 30).map(maskPreviewItem),
          alert_sold: alertSold.slice(0, 30).map(maskPreviewItem),
          alert_used: alertUsed.slice(0, 30).map(maskPreviewItem),
          alert_blacklisted: alertBlacklisted.slice(0, 30).map(maskPreviewItem),
          invalid: invalidAccounts.slice(0, 30)
        }
      };
    }

    // COMMIT MODE -> Execute atomic bulkWrite to MongoDB
    const batch = await this.batchModel.create({
      status: 'RUNNING',
      platform: requestedPlatform,
      file_name: `[OFFLINE] ${originalName}`,
      file_size: fs.statSync(filePath).size,
      total_rows: parsedLines.length,
      valid_rows: newAccounts.length + updateAvailable.length + alertSold.length + alertUsed.length + alertBlacklisted.length,
      new_accounts: newAccounts.length,
      duplicate_accounts: updateAvailable.length + alertSold.length + alertUsed.length + alertBlacklisted.length,
      error_rows: invalidAccounts.length,
      managed_by: managedBy,
      started_at: new Date()
    });

    const bulkOps: any[] = [];
    const rawBulkOps: any[] = [];
    const timestamp = new Date();

    // 1. Insert NEW accounts
    for (const item of newAccounts) {
      const itemPlat = item.platform || PLATFORM_FALLBACK_DEFAULT;
      const rawText = item.raw || '';
      const setFields: any = {
        platform: itemPlat,
        data_layer: itemPlat === 'SHOPEE' ? 'RAW' : 'CORE',
        legacy_unverified: itemPlat === 'SHOPEE',
        origin_batch_id: batch._id,
        'metadata.source_file': originalName,
        'metadata.source_sheet': item.source_sheet || 'Offline Import',
        'metadata.managed_by': managedBy,
        'metadata.batch_id': batch._id,
        'metadata.last_scan_at': timestamp,
        'metadata.first_scan_at': timestamp,
        raw: {
          row_number: item.line_number,
          values: item.row_values,
          raw_text: rawText
        },
        raw_enc: rawText ? this.cryptoService.encrypt(rawText) : undefined,
        quality: {
          has_cookie: !!item.cookie,
          has_token: !!(item.token || item.session_token),
          has_email: !!item.email,
          parse_errors: []
        }
      };

      if (item.phone) setFields.phone = item.phone;
      if (item.password) setFields.password_enc = this.cryptoService.encrypt(item.password);
      if (item.cookie) setFields.cookie_enc = this.cryptoService.encrypt(item.cookie);
      if (item.token) setFields.token_enc = this.cryptoService.encrypt(item.token);
      if (item.session_token) setFields.session_token = this.cryptoService.encrypt(item.session_token);
      if (item.machine_id) setFields.machine_id = item.machine_id;
      if (item.coins !== undefined) setFields.coins = item.coins;
      if (item.recovery_email) setFields.recovery_email = item.recovery_email;
      if (item.custom_metadata && typeof item.custom_metadata === 'object') {
        for (const [k, v] of Object.entries(item.custom_metadata)) {
          if (v !== undefined && v !== null && k !== 'mail_oauth2' && k !== 'check_response') {
            setFields[`custom_metadata.${k}`] = v;
          }
        }
      }
      if (item.email) setFields.email = item.email;
      if (item.email_password) setFields.email_password_enc = this.cryptoService.encrypt(item.email_password);

      // Không đặt 'platform' trong cả $set và $setOnInsert để tránh MongoDB Code 40; khóa SOLD/USED
      bulkOps.push({
        updateOne: {
          filter: { platform: itemPlat, username_normalized: item.username_normalized, status: { $nin: ['SOLD', 'USED'] } },
          update: {
            $setOnInsert: {
              username: item.username,
              username_normalized: item.username_normalized,
              status: 'AVAILABLE'
            },
            $set: setFields,
            $addToSet: {
              tags: { $each: item.phone ? [itemPlat.toLowerCase(), 'offline_import', `phone:${item.phone}`] : [itemPlat.toLowerCase(), 'offline_import'] }
            },
            $push: {
              history: {
                action: 'CREATED_FROM_OFFLINE_FILE',
                actor_id: managedBy,
                timestamp: timestamp,
                note: `Nhập mới từ file: ${originalName} (${item.source_sheet || 'Offline Import'})`
              }
            }
          },
          upsert: true
        }
      });

      if (this.rawAccountModel) {
        const lineHash = this.computeRawLineHash(itemPlat, item.username_normalized, rawText);
        rawBulkOps.push({
          updateOne: {
            filter: { row_hash: lineHash },
            update: {
              $setOnInsert: {
                row_hash: lineHash,
                pipeline_status: itemPlat === 'SHOPEE' ? 'PENDING_CHECK' : 'PROMOTED',
                retry_count: 0
              },
              $set: {
                batch_id: batch._id,
                platform: itemPlat,
                username: item.username,
                username_normalized: item.username_normalized,
                password_enc: setFields.password_enc,
                cookie_enc: setFields.cookie_enc,
                token_enc: setFields.token_enc,
                session_token_enc: setFields.session_token,
                email: item.email,
                email_password_enc: setFields.email_password_enc,
                phone: item.phone,
                coins: item.coins || 0,
                machine_id: item.machine_id,
                raw_enc: setFields.raw_enc,
                source: {
                  channel: 'UPLOAD',
                  file_name: originalName,
                  sheet_name: item.source_sheet || 'Offline Import',
                  row_number: item.line_number,
                  team: 'ALL'
                }
              }
            },
            upsert: true
          }
        });
      }
    }

    // 2. Update AVAILABLE accounts (Consensus Merge: preserve existing rich fields, protect SOLD/USED)
    for (const item of updateAvailable) {
      const itemPlat = item.platform || PLATFORM_FALLBACK_DEFAULT;
      const setFields: any = {
        'metadata.last_scan_at': timestamp,
        'metadata.batch_id': batch._id,
        'raw.row_number': item.line_number,
        'raw.raw_text': item.raw || ''
      };
      if (item.row_values) setFields['raw.values'] = item.row_values;
      if (item.phone) setFields.phone = item.phone;
      if (item.password) setFields.password_enc = this.cryptoService.encrypt(item.password);
      if (item.cookie) {
        setFields.cookie_enc = this.cryptoService.encrypt(item.cookie);
        setFields['quality.has_cookie'] = true;
      }
      if (item.token) {
        setFields.token_enc = this.cryptoService.encrypt(item.token);
        setFields['quality.has_token'] = true;
      }
      if (item.session_token) {
        setFields.session_token = this.cryptoService.encrypt(item.session_token);
        setFields['quality.has_token'] = true;
      }
      if (item.machine_id) setFields.machine_id = item.machine_id;
      if (item.coins !== undefined) setFields.coins = item.coins;
      if (item.email) {
        setFields.email = item.email;
        setFields['quality.has_email'] = true;
      }
      if (item.recovery_email) setFields.recovery_email = item.recovery_email;
      if (item.email_password) setFields.email_password_enc = this.cryptoService.encrypt(item.email_password);
      if (item.custom_metadata && typeof item.custom_metadata === 'object') {
        for (const [k, v] of Object.entries(item.custom_metadata)) {
          if (v !== undefined && v !== null && k !== 'mail_oauth2' && k !== 'check_response') {
            setFields[`custom_metadata.${k}`] = v;
          }
        }
      }

      bulkOps.push({
        updateOne: {
          filter: {
            platform: itemPlat,
            username_normalized: item.username_normalized,
            status: { $nin: ['SOLD', 'USED'] }
          },
          update: {
            $set: setFields,
            $push: {
              history: {
                action: 'UPDATED_FROM_OFFLINE_FILE',
                actor_id: managedBy,
                timestamp: timestamp,
                note: `Cập nhật đồng thuận từ file: ${originalName}`
              }
            }
          }
        }
      });
    }

    // 3. Protect SOLD / USED / BLACKLISTED accounts (record history only)
    const protectedAccounts = [...alertSold, ...alertUsed, ...alertBlacklisted];
    for (const item of protectedAccounts) {
      const itemPlat = item.platform || PLATFORM_FALLBACK_DEFAULT;
      bulkOps.push({
        updateOne: {
          filter: { platform: itemPlat, username_normalized: item.username_normalized },
          update: {
            $set: { 'metadata.last_scan_at': timestamp },
            $push: {
              history: {
                action: 'DUPLICATE_OFFLINE_PROTECTED',
                actor_id: managedBy,
                timestamp: timestamp,
                note: `Tài khoản xuất hiện trong file offline ${originalName}. Bảo vệ giữ nguyên trạng thái ${item.current_status}.`
              }
            }
          }
        }
      });
    }

    // Execute bulk write
    if (bulkOps.length > 0) {
      await this.accountModel.bulkWrite(bulkOps, { ordered: false });
    }
    if (this.rawAccountModel && rawBulkOps.length > 0) {
      try {
        await this.rawAccountModel.bulkWrite(rawBulkOps, { ordered: false });
      } catch { }
    }

    // Update batch to COMPLETED
    batch.status = 'COMPLETED';
    batch.completed_at = new Date();
    await batch.save();

    await this.auditService.record({
      action: 'IMPORT_FILE_COMMIT',
      actor_id: managedBy || 'ADMIN',
      actor_username: managedBy || 'ADMIN',
      platform: platform || 'SHOPEE',
      target_type: 'OFFLINE_FILE',
      details: {
        file_name: originalName,
        platform: platform || 'SHOPEE',
        batch_id: batch._id.toString(),
        total_parsed: summary.total_parsed,
        inserted: newAccounts.length,
        updated: updateAvailable.length,
        protected: protectedAccounts.length,
        invalid: invalidAccounts.length
      }
    });

    // Clean up temporary uploaded file
    this.safeCleanupUploadedTempFile(filePath);

    return {
      mode: 'commit',
      file_name: originalName,
      batch_id: batch._id.toString(),
      total_parsed: summary.total_parsed,
      inserted: newAccounts.length,
      updated: updateAvailable.length,
      summary,
      details: {
        inserted: newAccounts.length,
        updated: updateAvailable.length,
        protected: protectedAccounts.length,
        errors: invalidAccounts.length
      }
    };
  }

  // ----------------------------------------------------------------
  // LOCAL COLLECTED .TXT IMPORTER (136 files in data/collected_accounts_txt)
  // ----------------------------------------------------------------
  private getCollectedTxtRootDir(): string {
    const rootDir = path.resolve(process.cwd(), process.cwd().endsWith('api') ? '../..' : '.');
    return path.join(rootDir, 'data', 'collected_accounts_txt');
  }

  async listCollectedLocalTxt() {
    const baseDir = this.getCollectedTxtRootDir();
    const folders: Array<{ key: 'shopee' | 'tiktok' | 'chua_gan_nhan'; defaultPlatform: string }> = [
      { key: 'shopee', defaultPlatform: 'SHOPEE' },
      { key: 'tiktok', defaultPlatform: 'TIKTOK' },
      { key: 'chua_gan_nhan', defaultPlatform: 'SHOPEE' }
    ];

    const files: Array<{
      folder: string;
      platform: string;
      file_name: string;
      relative_path: string;
      size_bytes: number;
      line_count: number;
    }> = [];

    const by_folder: Record<string, { files: number; lines: number }> = {
      shopee: { files: 0, lines: 0 },
      tiktok: { files: 0, lines: 0 },
      chua_gan_nhan: { files: 0, lines: 0 }
    };

    if (!fs.existsSync(baseDir)) {
      return { exists: false, base_dir: baseDir, total_files: 0, total_lines: 0, by_folder, files: [] };
    }

    for (const f of folders) {
      const dirPath = path.join(baseDir, f.key);
      if (!fs.existsSync(dirPath)) continue;

      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.txt')) continue;
        const fullPath = path.join(dirPath, entry.name);
        const stat = fs.statSync(fullPath);
        let lineCount = 0;
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          lineCount = content.split(/\r?\n/).filter(l => l.trim().length > 0).length;
        } catch { }

        files.push({
          folder: f.key,
          platform: f.defaultPlatform,
          file_name: entry.name,
          relative_path: `${f.key}/${entry.name}`,
          size_bytes: stat.size,
          line_count: lineCount
        });
        by_folder[f.key].files++;
        by_folder[f.key].lines += lineCount;
      }
    }

    const total_files = files.length;
    const total_lines = files.reduce((acc, x) => acc + x.line_count, 0);

    return {
      exists: true,
      base_dir: baseDir,
      total_files,
      total_lines,
      by_folder,
      files
    };
  }

  async ingestCollectedLocalTxt(
    params: {
      folder?: 'ALL' | 'shopee' | 'tiktok' | 'chua_gan_nhan';
      mode?: 'preview' | 'commit';
      target_layer?: 'RAW_ONLY' | 'RAW_AND_CORE';
    },
    actor: { username: string; role: string; team?: string } = { username: 'ADMIN', role: 'OWNER', team: 'ALL' }
  ) {
    const listing = await this.listCollectedLocalTxt();
    if (!listing.exists || listing.files.length === 0) {
      throw new BadRequestException('Không tìm thấy kho file .txt tại data/collected_accounts_txt');
    }

    const selectedFolder = params.folder && params.folder !== 'ALL' ? params.folder : 'ALL';
    const mode = params.mode === 'commit' ? 'commit' : 'preview';
    const targetLayer = params.target_layer || 'RAW_AND_CORE';

    const targetFiles = listing.files.filter(f => selectedFolder === 'ALL' || f.folder === selectedFolder);
    const parsedItems: Array<{
      file_name: string;
      folder: string;
      platform: string;
      line_number: number;
      raw: string;
      username: string;
      username_normalized: string;
      password?: string;
      cookie?: string;
      token?: string;
      session_token?: string;
      email?: string;
      email_password?: string;
      phone?: string;
      machine_id?: string;
      coins?: number;
      custom_metadata?: any;
      is_valid: boolean;
      error_reason?: string;
    }> = [];

    for (const fileInfo of targetFiles) {
      const fullPath = path.join(listing.base_dir, fileInfo.folder, fileInfo.file_name);
      if (!fs.existsSync(fullPath)) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      const context: any = {
        source_file: fileInfo.file_name,
        source_tab: `LocalTxt/${fileInfo.folder}`
      };
      // Cookie độc quyền trong nội dung file LUÔN thắng tên file/thư mục bị đặt nhầm (VD: shopee/12acctiktokkimoanh19t7.txt chứa .shopee.vn=SPC_F=)
      const exclusiveCookiePlat = AccountParser.detectExclusiveCookiePlatform(content);
      if (exclusiveCookiePlat) {
        context.default_platform = exclusiveCookiePlat;
      } else if (fileInfo.folder === 'tiktok') {
        context.default_platform = 'TIKTOK';
      } else if (fileInfo.folder === 'shopee') {
        context.default_platform = 'SHOPEE';
      } else {
        context.default_platform = 'AUTO';
      }

      const parsedLines = AccountParser.parseText(content, context);
      for (const p of parsedLines) {
        parsedItems.push({
          file_name: fileInfo.file_name,
          folder: fileInfo.folder,
          platform: (p.platform || fileInfo.platform || 'SHOPEE').toUpperCase(),
          line_number: p.line_number,
          raw: p.raw || '',
          username: p.username || '',
          username_normalized: p.username_normalized || '',
          password: p.password,
          cookie: p.cookie,
          token: p.token,
          session_token: p.session_token,
          email: p.email,
          email_password: p.email_password,
          phone: p.phone,
          machine_id: p.machine_id,
          coins: p.custom_metadata?.coins,
          custom_metadata: p.custom_metadata,
          is_valid: p.is_valid,
          error_reason: p.error_reason
        });
      }
    }

    const validMap = new Map<string, typeof parsedItems[0]>();
    const invalidList: Array<{ file_name: string; line_number: number; reason: string; raw: string }> = [];

    for (const item of parsedItems) {
      if (!item.is_valid || !item.username_normalized) {
        invalidList.push({
          file_name: item.file_name,
          line_number: item.line_number,
          reason: item.error_reason || 'INVALID',
          raw: (item.raw || '').substring(0, 80)
        });
        continue;
      }

      const key = `${item.platform}:${item.username_normalized}`;
      const prev = validMap.get(key);
      if (!prev) {
        validMap.set(key, item);
      } else {
        // Consensus merge across multiple .txt files
        validMap.set(key, {
          ...prev,
          password: prev.password || item.password,
          cookie: prev.cookie || item.cookie,
          token: prev.token || item.token,
          session_token: prev.session_token || item.session_token,
          email: prev.email || item.email,
          email_password: prev.email_password || item.email_password,
          phone: prev.phone || item.phone,
          machine_id: prev.machine_id || item.machine_id,
          coins: prev.coins ?? item.coins
        });
      }
    }

    const uniqueValid = Array.from(validMap.values());
    const byPlatformCount: Record<string, number> = {};
    for (const u of uniqueValid) {
      byPlatformCount[u.platform] = (byPlatformCount[u.platform] || 0) + 1;
    }

    if (mode === 'preview') {
      return {
        mode: 'preview',
        folder: selectedFolder,
        files_scanned: targetFiles.length,
        total_lines_read: parsedItems.length,
        unique_valid_accounts: uniqueValid.length,
        invalid_lines: invalidList.length,
        by_platform: byPlatformCount,
        sample_valid: uniqueValid.slice(0, 25).map(x => ({
          file_name: x.file_name,
          folder: x.folder,
          platform: x.platform,
          username: x.username,
          has_password: !!x.password,
          has_cookie: !!x.cookie,
          has_email: !!x.email,
          phone: x.phone || ''
        })),
        sample_invalid: invalidList.slice(0, 20)
      };
    }

    // COMMIT MODE
    const timestamp = new Date();
    const batch = await this.batchModel.create({
      status: 'RUNNING',
      platform: selectedFolder === 'tiktok' ? 'TIKTOK' : 'SHOPEE',
      file_name: `[LOCAL_TXT_COLLECTION] ${selectedFolder} (${targetFiles.length} files)`,
      file_size: targetFiles.reduce((acc, f) => acc + f.size_bytes, 0),
      total_rows: parsedItems.length,
      valid_rows: uniqueValid.length,
      new_accounts: 0,
      duplicate_accounts: 0,
      error_rows: invalidList.length,
      managed_by: actor.username,
      started_at: timestamp
    });

    let rawInserted = 0;
    let rawUpdated = 0;
    let coreInserted = 0;
    let coreUpdated = 0;

    // 1. Upsert into raw_accounts in chunks of 1000
    if (this.rawAccountModel) {
      const rawOps: any[] = [];
      for (const item of uniqueValid) {
        const lineHash = this.computeRawLineHash(item.platform, item.username_normalized, item.raw);
        const password_enc = item.password ? this.cryptoService.encrypt(item.password) : undefined;
        const cookie_enc = item.cookie ? this.cryptoService.encrypt(item.cookie) : undefined;
        const token_enc = item.token ? this.cryptoService.encrypt(item.token) : undefined;
        const session_token = item.session_token ? this.cryptoService.encrypt(item.session_token) : undefined;
        const email_password_enc = item.email_password ? this.cryptoService.encrypt(item.email_password) : undefined;
        const raw_text_enc = item.raw ? this.cryptoService.encrypt(item.raw) : undefined;

        rawOps.push({
          updateOne: {
            filter: { row_hash: lineHash },
            update: {
              $setOnInsert: {
                row_hash: lineHash,
                pipeline_status: item.platform === 'SHOPEE' ? 'PENDING_CHECK' : 'PROMOTED',
                retry_count: 0
              },
              $set: {
                batch_id: batch._id,
                platform: item.platform,
                username: item.username,
                username_normalized: item.username_normalized,
                password_enc,
                cookie_enc,
                token_enc,
                session_token_enc: session_token,
                email: item.email,
                email_password_enc,
                phone: item.phone,
                coins: item.coins || 0,
                machine_id: item.machine_id,
                raw_enc: raw_text_enc,
                source: {
                  channel: 'LOCAL_TXT',
                  file_name: item.file_name,
                  sheet_name: `LocalTxt/${item.folder}`,
                  row_number: item.line_number,
                  team: actor.team || 'ALL'
                }
              }
            },
            upsert: true
          }
        });

        if (rawOps.length >= 1000) {
          const r = await this.rawAccountModel.bulkWrite(rawOps, { ordered: false });
          rawInserted += r.upsertedCount || 0;
          rawUpdated += r.modifiedCount || 0;
          rawOps.length = 0;
        }
      }
      if (rawOps.length > 0) {
        const r = await this.rawAccountModel.bulkWrite(rawOps, { ordered: false });
        rawInserted += r.upsertedCount || 0;
        rawUpdated += r.modifiedCount || 0;
      }
    }

    // 2. Upsert into accounts (with SOLD/USED protection and no Code 40 conflict)
    if (targetLayer === 'RAW_AND_CORE') {
      const coreOps: any[] = [];
      for (const item of uniqueValid) {
        const setFields: any = {
          platform: item.platform,
          origin_batch_id: batch._id,
          'metadata.source_file': item.file_name,
          'metadata.source_sheet': `LocalTxt/${item.folder}`,
          'metadata.managed_by': actor.username,
          'metadata.team': actor.team || 'ALL',
          'metadata.batch_id': batch._id,
          'metadata.last_scan_at': timestamp,
          'raw.row_number': item.line_number,
          'raw.raw_text': item.raw,
          raw_enc: item.raw ? this.cryptoService.encrypt(item.raw) : undefined
        };

        if (item.password) setFields.password_enc = this.cryptoService.encrypt(item.password);
        if (item.cookie) {
          setFields.cookie_enc = this.cryptoService.encrypt(item.cookie);
          setFields['quality.has_cookie'] = true;
        }
        if (item.token) {
          setFields.token_enc = this.cryptoService.encrypt(item.token);
          setFields['quality.has_token'] = true;
        }
        if (item.session_token) {
          setFields.session_token = this.cryptoService.encrypt(item.session_token);
          setFields['quality.has_token'] = true;
        }
        if (item.email) {
          setFields.email = item.email;
          setFields['quality.has_email'] = true;
        }
        if (item.email_password) setFields.email_password_enc = this.cryptoService.encrypt(item.email_password);
        if (item.phone) setFields.phone = item.phone;
        if (item.machine_id) setFields.machine_id = item.machine_id;
        if (item.coins !== undefined) setFields.coins = item.coins;
        if (item.custom_metadata && typeof item.custom_metadata === 'object') {
          for (const [k, v] of Object.entries(item.custom_metadata)) {
            if (v !== undefined && v !== null && k !== 'mail_oauth2' && k !== 'check_response') {
              setFields[`custom_metadata.${k}`] = v;
            }
          }
        }

        coreOps.push({
          updateOne: {
            filter: {
              platform: item.platform,
              username_normalized: item.username_normalized,
              status: { $nin: ['SOLD', 'USED'] }
            },
            update: {
              $setOnInsert: {
                username: item.username,
                username_normalized: item.username_normalized,
                status: 'AVAILABLE',
                data_layer: item.platform === 'SHOPEE' ? 'RAW' : 'CORE',
                legacy_unverified: item.platform === 'SHOPEE',
                'metadata.first_scan_at': timestamp
              },
              $set: setFields,
              $addToSet: {
                tags: { $each: [item.platform.toLowerCase(), 'local_txt_collection', `folder:${item.folder}`] }
              },
              $push: {
                history: {
                  action: 'LOCAL_TXT_INGEST',
                  actor_id: actor.username,
                  timestamp,
                  note: `Nạp từ kho Local TXT (${item.folder}/${item.file_name})`
                }
              }
            },
            upsert: true
          }
        });

        if (coreOps.length >= 1000) {
          try {
            const r = await this.accountModel.bulkWrite(coreOps, { ordered: false });
            coreInserted += r.upsertedCount || 0;
            coreUpdated += r.modifiedCount || 0;
          } catch (err: any) {
            coreInserted += err.result?.nUpserted || err.result?.upsertedCount || 0;
            coreUpdated += err.result?.nModified || err.result?.modifiedCount || 0;
          }
          coreOps.length = 0;
        }
      }

      if (coreOps.length > 0) {
        try {
          const r = await this.accountModel.bulkWrite(coreOps, { ordered: false });
          coreInserted += r.upsertedCount || 0;
          coreUpdated += r.modifiedCount || 0;
        } catch (err: any) {
          coreInserted += err.result?.nUpserted || err.result?.upsertedCount || 0;
          coreUpdated += err.result?.nModified || err.result?.modifiedCount || 0;
        }
      }
    }

    batch.status = 'COMPLETED';
    batch.new_accounts = coreInserted || rawInserted;
    batch.duplicate_accounts = coreUpdated || rawUpdated;
    batch.completed_at = new Date();
    await batch.save();

    await this.auditService.record({
      action: 'LOCAL_TXT_COLLECTION_INGEST',
      actor_id: actor.username,
      actor_username: actor.username,
      details: {
        folder: selectedFolder,
        files_scanned: targetFiles.length,
        unique_valid: uniqueValid.length,
        raw_inserted: rawInserted,
        raw_updated: rawUpdated,
        core_inserted: coreInserted,
        core_updated: coreUpdated
      }
    });

    return {
      mode: 'commit',
      folder: selectedFolder,
      batch_id: batch._id.toString(),
      files_scanned: targetFiles.length,
      total_lines_read: parsedItems.length,
      unique_valid_accounts: uniqueValid.length,
      invalid_lines: invalidList.length,
      by_platform: byPlatformCount,
      raw_layer: { inserted: rawInserted, updated: rawUpdated },
      core_layer: { inserted: coreInserted, updated: coreUpdated }
    };
  }

  async listRawAccounts(query: {
    platform?: string;
    pipeline_status?: string;
    search?: string;
    limit?: number;
    skip?: number;
  }) {
    if (!this.rawAccountModel) {
      return { accounts: [], total: 0, limit: 20, skip: 0 };
    }
    const filter: any = {};
    if (query.platform && query.platform !== 'ALL') filter.platform = query.platform.toUpperCase();
    if (query.pipeline_status && query.pipeline_status !== 'ALL') filter.pipeline_status = query.pipeline_status;
    if (query.search) {
      const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { username: { $regex: escaped, $options: 'i' } },
        { 'source.file_name': { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } }
      ];
    }
    const limit = Math.min(Math.max(1, Number(query.limit) || 20), 200);
    const skip = Math.max(0, Number(query.skip) || 0);
    const [total, docs] = await Promise.all([
      this.rawAccountModel.countDocuments(filter),
      this.rawAccountModel.find(filter).sort({ createdAt: -1 }).limit(limit).skip(skip).lean()
    ]);
    return {
      accounts: docs,
      total,
      limit,
      skip
    };
  }
}

