import { Injectable, Logger, BadRequestException, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as fs from 'fs';
import * as path from 'path';
import { google } from 'googleapis';
import * as ExcelJS from 'exceljs';
import { IAccount, AccountParser, CryptoService, UsernameNormalizer, extractCellText } from '@arms/shared';
import { AuditService } from '../audit/audit.service.js';

export interface SyncProgress {
  is_running: boolean;
  stage: 'IDLE' | 'SCANNING_DRIVE' | 'PROCESSING_FILES' | 'COMPLETED' | 'ERROR';
  current_file?: string;
  files_total: number;
  files_processed: number;
  accounts_total_found: number;
  accounts_inserted: number;
  accounts_updated: number;
  accounts_errors: number;
  started_at?: Date;
  completed_at?: Date;
  error_message?: string;
  logs: string[];
}

@Injectable()
export class ShopeeDriveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ShopeeDriveService.name);
  private oauth2Client: any = null;
  private autoSyncInterval: NodeJS.Timeout | null = null;
  private autoSyncEnabled = false;
  private syncIntervalMinutes = 60;

  private pushLog(msg: string) {
    if (this.progress.logs.length >= 300) {
      this.progress.logs.splice(0, this.progress.logs.length - 299);
    }
    this.progress.logs.push(msg);
  }

  onModuleDestroy() {
    if (this.autoSyncInterval) {
      clearInterval(this.autoSyncInterval);
      this.autoSyncInterval = null;
      this.logger.log('Shopee Drive Auto-Sync Cron timer cleared on module destroy.');
    }
  }

  private progress: SyncProgress = {
    is_running: false,
    stage: 'IDLE',
    files_total: 0,
    files_processed: 0,
    accounts_total_found: 0,
    accounts_inserted: 0,
    accounts_updated: 0,
    accounts_errors: 0,
    logs: []
  };

  constructor(
    @InjectModel('Account') private readonly accountModel: Model<IAccount>,
    private readonly cryptoService: CryptoService,
    private readonly auditService: AuditService
  ) {
    this.initOAuthClient();
  }

  async onModuleInit() {
    try {
      const settingsCol = this.accountModel.db.collection('system_settings');
      const saved = await settingsCol.findOne({ key: 'drive_auto_sync' });
      if (saved) {
        this.syncIntervalMinutes = saved.sync_interval_minutes || 60;
        this.autoSyncEnabled = !!saved.auto_sync_enabled;
        if (this.autoSyncEnabled) {
          this.startAutoSyncTimer(this.syncIntervalMinutes);
          this.logger.log(`Khôi phục Auto Sync Cron từ MongoDB: mỗi ${this.syncIntervalMinutes} phút.`);
        }
      }
    } catch (err: any) {
      this.logger.warn(`Không thể đọc cấu hình drive_auto_sync từ MongoDB: ${err.message}`);
    }
  }

  private startAutoSyncTimer(minutes: number) {
    if (this.autoSyncInterval) {
      clearInterval(this.autoSyncInterval);
      this.autoSyncInterval = null;
    }
    const intervalMs = Math.max(1, minutes) * 60 * 1000;
    this.autoSyncInterval = setInterval(() => {
      this.triggerSync({ actor: 'SYSTEM_CRON' }).catch(e => this.logger.error(e));
    }, intervalMs);
  }

  private resolveOAuthPaths() {
    const rootDir = path.resolve(process.cwd(), process.cwd().endsWith('api') ? '../..' : '.');
    const credDir = fs.existsSync(path.join(rootDir, 'config', 'credentials'))
      ? path.join(rootDir, 'config', 'credentials')
      : rootDir;
    const searchDirs = credDir !== rootDir ? [credDir, rootDir] : [rootDir];
    let credPath = path.join(credDir, 'google_credentials.json');
    for (const dir of searchDirs) {
      if (!fs.existsSync(dir)) continue;
      const found = fs.readdirSync(dir).find(f => f.startsWith('client_secret_') && f.endsWith('.json'));
      if (found) {
        credPath = path.join(dir, found);
        break;
      }
    }
    const tokenPath = fs.existsSync(path.join(credDir, 'google_token.json'))
      ? path.join(credDir, 'google_token.json')
      : fs.existsSync(path.join(rootDir, 'google_token.json'))
        ? path.join(rootDir, 'google_token.json')
        : path.join(credDir, 'google_token.json');
    return { credPath, tokenPath };
  }

  private initOAuthClient() {
    try {
      const { credPath, tokenPath } = this.resolveOAuthPaths();

      if (fs.existsSync(credPath)) {
        const creds = JSON.parse(fs.readFileSync(credPath, 'utf8'));
        const clientInfo = creds.installed || creds.web;
        if (clientInfo) {
          this.oauth2Client = new google.auth.OAuth2(
            clientInfo.client_id,
            clientInfo.client_secret,
            'http://localhost:3005'
          );

          if (fs.existsSync(tokenPath)) {
            let currentTokens = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
            this.oauth2Client.setCredentials(currentTokens);

            this.oauth2Client.on('tokens', (newTokens: any) => {
              currentTokens = { ...currentTokens, ...newTokens };
              fs.writeFileSync(tokenPath, JSON.stringify(currentTokens, null, 2), 'utf8');
              this.logger.log('Google OAuth tokens refreshed & persisted automatically.');
            });
            this.logger.log('Shopee Drive OAuth2 Client initialized successfully.');
          }
        }
      }
    } catch (err: any) {
      this.logger.warn(`Could not initialize Shopee Drive OAuth: ${err.message}`);
    }
  }

  async getStatus() {
    const { tokenPath } = this.resolveOAuthPaths();
    const hasToken = fs.existsSync(tokenPath);

    return {
      connected: hasToken && !!this.oauth2Client,
      auto_sync_enabled: this.autoSyncEnabled,
      sync_interval_minutes: this.syncIntervalMinutes,
      progress: this.progress
    };
  }

  getAuthUrl(): string {
    if (!this.oauth2Client) {
      throw new BadRequestException('Chưa cấu hình file client_secret JSON trong thư mục dự án.');
    }
    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/drive.readonly',
        'https://www.googleapis.com/auth/spreadsheets.readonly'
      ],
      prompt: 'consent'
    });
  }

  async updateSettings(settings: { auto_sync_enabled?: boolean; sync_interval_minutes?: number }) {
    if (settings.sync_interval_minutes) {
      this.syncIntervalMinutes = settings.sync_interval_minutes;
    }
    if (settings.auto_sync_enabled !== undefined) {
      this.autoSyncEnabled = settings.auto_sync_enabled;
      if (this.autoSyncInterval) {
        clearInterval(this.autoSyncInterval);
        this.autoSyncInterval = null;
      }
      if (this.autoSyncEnabled) {
        this.startAutoSyncTimer(this.syncIntervalMinutes);
        this.logger.log(`Auto Sync Cron activated: every ${this.syncIntervalMinutes} minutes.`);
      }
    } else if (this.autoSyncEnabled && settings.sync_interval_minutes) {
      this.startAutoSyncTimer(this.syncIntervalMinutes);
    }

    try {
      const settingsCol = this.accountModel.db.collection('system_settings');
      await settingsCol.updateOne(
        { key: 'drive_auto_sync' },
        {
          $set: {
            key: 'drive_auto_sync',
            auto_sync_enabled: this.autoSyncEnabled,
            sync_interval_minutes: this.syncIntervalMinutes,
            updated_at: new Date()
          }
        },
        { upsert: true }
      );
    } catch (err: any) {
      this.logger.warn(`Không thể lưu cấu hình drive_auto_sync vào MongoDB: ${err.message}`);
    }

    return { success: true, auto_sync_enabled: this.autoSyncEnabled, sync_interval_minutes: this.syncIntervalMinutes };
  }

  async triggerSync(options: { actor?: string }) {
    if (this.progress.is_running) {
      throw new BadRequestException('Tiến trình đồng bộ Shopee Drive đang chạy. Vui lòng chờ hoàn tất.');
    }

    // Reset progress state
    this.progress = {
      is_running: true,
      stage: 'SCANNING_DRIVE',
      files_total: 0,
      files_processed: 0,
      accounts_total_found: 0,
      accounts_inserted: 0,
      accounts_updated: 0,
      accounts_errors: 0,
      started_at: new Date(),
      logs: [`[${new Date().toLocaleTimeString()}] Bắt đầu khởi động tiến trình quét Shopee Drive...`]
    };

    // Run in background without blocking response
    this.executeDriveIngress(options.actor || 'ADMIN').catch(err => {
      this.logger.error('Shopee Drive Ingress Failed:', err);
      this.progress.is_running = false;
      this.progress.stage = 'ERROR';
      this.progress.error_message = err.message;
      this.pushLog(`[${new Date().toLocaleTimeString()}] ❌ LỖI: ${err.message}`);
    });

    return { message: 'Đã kích hoạt tiến trình đồng bộ Shopee Drive thành công!', started_at: this.progress.started_at };
  }

  private async executeDriveIngress(actor: string) {
    if (!this.oauth2Client) {
      throw new Error('Google OAuth2 chưa được cấu hình. Vui lòng kiểm tra file client_secret và token.');
    }

    const drive = google.drive({ version: 'v3', auth: this.oauth2Client });

    // Step 1: Scan all Google Drive & Shared Drives with full pagination
    this.pushLog(`[${new Date().toLocaleTimeString()}] 🔍 Đang quét toàn bộ Google Drive & Shared Drives...`);
    let allFiles: any[] = [];
    let pageToken: string | undefined = undefined;

    do {
      const res: any = await drive.files.list({
        q: "(mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or name contains '.xlsx') and trashed = false",
        fields: 'nextPageToken, files(id, name, modifiedTime, owners, webViewLink, mimeType)',
        pageSize: 100,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        pageToken: pageToken
      });

      const filesBatch = res.data.files || [];
      allFiles = allFiles.concat(filesBatch);
      pageToken = res.data.nextPageToken;
    } while (pageToken);

    const isDedicatedOtherPlatformFile = (name: string) => {
      const detected = AccountParser.matchKeywordPlatform(name);
      if (detected && detected !== 'SHOPEE') return true;
      const n = (name || '').toLowerCase();
      return n.includes('700 acc') || n.startsWith('tt_');
    };

    // Lọc danh sách file ứng viên cho phân hệ Shopee (bỏ qua file chuyên biệt của TikTok/FB/Mail)
    const validFiles = allFiles
      .filter(f => !f.name?.startsWith('~') && !f.name?.startsWith('.'))
      .filter(f => !isDedicatedOtherPlatformFile(f.name));

    this.progress.files_total = validFiles.length;
    this.progress.stage = 'PROCESSING_FILES';
    this.pushLog(`[${new Date().toLocaleTimeString()}] 📂 Tìm thấy ${validFiles.length} file tài nguyên Shopee hợp lệ trên Google Drive.`);

    // Ghi nhận Audit Log bắt đầu
    await this.auditService.record({
      action: 'DRIVE_SYNC_STARTED',
      actor_id: actor,
      actor_username: actor,
      target_type: 'SHOPEE_DRIVE',
      details: {
        total_files_to_scan: validFiles.length,
        started_at: new Date()
      }
    });

    const logDir = path.join(process.cwd(), 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    const logFilePath = path.join(logDir, 'shopee_drive_sync.log');

    const appendDiskLog = (msg: string) => {
      try {
        fs.appendFileSync(logFilePath, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
      } catch {}
    };

    appendDiskLog(`=== BẮT ĐẦU ĐỒNG BỘ SHOPEE DRIVE (${validFiles.length} files) ===`);

    for (let fIdx = 0; fIdx < validFiles.length; fIdx++) {
      const file = validFiles[fIdx];
      this.progress.current_file = file.name || 'Untitled';
      const logLine = `[${new Date().toLocaleTimeString()}] [${fIdx + 1}/${validFiles.length}] Đang xử lý file Shopee: "${file.name}"...`;
      this.pushLog(logLine);
      appendDiskLog(logLine);

      const beforeInserted = this.progress.accounts_inserted;
      const beforeUpdated = this.progress.accounts_updated;

      try {
        await this.processDriveFile(drive, file);
        const added = this.progress.accounts_inserted - beforeInserted;
        const updated = this.progress.accounts_updated - beforeUpdated;
        
        appendDiskLog(`  ↳ File "${file.name}": +${added} mới, +${updated} cập nhật`);

        // Ghi AuditLog bền vững cho từng file
        await this.auditService.record({
          action: 'DRIVE_FILE_PROCESSED',
          actor_id: actor,
          actor_username: actor,
          target_type: 'SHOPEE_FILE',
          target_id: file.id,
          details: {
            file_index: fIdx + 1,
            total_files: validFiles.length,
            file_name: file.name,
            new_inserted: added,
            updated: updated,
            status: 'SUCCESS'
          }
        });
      } catch (fileErr: any) {
        const errLine = `[${new Date().toLocaleTimeString()}] ⚠️ Bỏ qua file "${file.name}" do lỗi: ${fileErr.message}`;
        this.pushLog(errLine);
        appendDiskLog(`❌ ${errLine}`);

        // Ghi AuditLog lỗi cho file
        await this.auditService.record({
          action: 'DRIVE_FILE_FAILED',
          actor_id: actor,
          actor_username: actor,
          target_type: 'SHOPEE_FILE',
          target_id: file.id,
          details: {
            file_index: fIdx + 1,
            total_files: validFiles.length,
            file_name: file.name,
            status: 'ERROR',
            error: fileErr.message
          }
        });
      }

      this.progress.files_processed++;
      // Nghỉ ngắn giữa các file để giữ nhịp Quota luôn an toàn
      await new Promise(r => setTimeout(r, 800));
    }

    // Step 3: Complete
    this.progress.is_running = false;
    this.progress.stage = 'COMPLETED';
    this.progress.completed_at = new Date();
    this.pushLog(
      `[${new Date().toLocaleTimeString()}] 🎉 HOÀN THÀNH ĐỒNG BỘ SHOPEE! Tổng cộng: ${this.progress.accounts_total_found} phát hiện (+${this.progress.accounts_inserted} mới, +${this.progress.accounts_updated} cập nhật).`
    );

    // Audit Log
    await this.auditService.record({
      action: 'DRIVE_AUTO_SYNC_COMPLETED',
      actor_id: actor,
      actor_username: actor,
      target_type: 'SHOPEE_DRIVE',
      details: {
        files_scanned: this.progress.files_processed,
        total_accounts: this.progress.accounts_total_found,
        inserted: this.progress.accounts_inserted,
        updated: this.progress.accounts_updated,
        errors: this.progress.accounts_errors
      }
    });
  }

  private async getFileTabsHybrid(drive: any, file: any): Promise<Array<{ sheetName: string; rows: any[][] }>> {
    const sheetsApi = google.sheets({ version: 'v4', auth: this.oauth2Client });

    if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
      try {
        const ssMeta = await sheetsApi.spreadsheets.get({
          spreadsheetId: file.id,
          fields: 'sheets(properties(title))'
        });
        const sheetTitles = (ssMeta.data.sheets || []).map((s: any) => s.properties.title);
        if (sheetTitles.length === 0) return [];

        const safeRanges = sheetTitles.map((t: string) => `'${t.replace(/'/g, "''")}'!A1:Z50000`);
        const batchData = await sheetsApi.spreadsheets.values.batchGet({
          spreadsheetId: file.id,
          ranges: safeRanges
        });

        const valueRanges = batchData.data.valueRanges || [];
        const tabs: Array<{ sheetName: string; rows: any[][] }> = [];
        valueRanges.forEach((vr: any, idx: number) => {
          const tabTitle = sheetTitles[idx] || `Sheet${idx + 1}`;
          const rows = vr.values || [];
          if (rows.length > 0) {
            tabs.push({ sheetName: tabTitle, rows });
          }
        });
        return tabs;
      } catch (apiErr: any) {
        this.logger.warn(`Sheets API failed for ${file.name}, trying Drive export stream...`);
      }
    }

    // Fallback Drive Export XLSX stream
    try {
      let stream: any;
      if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
        const res = await drive.files.export(
          {
            fileId: file.id,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          },
          { responseType: 'stream' }
        );
        stream = res.data;
      } else {
        const res = await drive.files.get(
          { fileId: file.id, alt: 'media' },
          { responseType: 'stream' }
        );
        stream = res.data;
      }

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.read(stream);

      const tabs: Array<{ sheetName: string; rows: any[][] }> = [];
      for (const worksheet of workbook.worksheets) {
        const rows: any[][] = [];
        worksheet.eachRow({ includeEmpty: false }, (row) => {
          const rowArray: string[] = [];
          row.eachCell({ includeEmpty: true }, (c) => {
            rowArray.push(extractCellText(c.value));
          });
          if (rowArray.some(v => v.length > 0)) {
            rows.push(rowArray);
          }
        });
        if (rows.length > 0) {
          tabs.push({ sheetName: worksheet.name, rows });
        }
      }
      return tabs;
    } catch (err: any) {
      throw err;
    }
  }

  private async processDriveFile(drive: any, file: any) {
    const tabsPayload = await this.getFileTabsHybrid(drive, file);

    for (const tab of tabsPayload) {
      const tabName = tab.sheetName;
      const sheetClass = AccountParser.classifySheet(file.name || '', tabName, tab.rows);

      // Chặn triệt để sheet Proxy / Order-ID và sheet chuyên biệt thuộc TikTok / Facebook / Mail (chống nhiễm chéo!)
      if (sheetClass.is_non_account_sheet) {
        this.pushLog(
          `[${new Date().toLocaleTimeString()}]   ⏭️ Bỏ qua Tab "${tabName}" (${sheetClass.reason}).`
        );
        continue;
      }
      if (sheetClass.platform !== 'SHOPEE') {
        this.pushLog(
          `[${new Date().toLocaleTimeString()}]   ⏭️ Bỏ qua Tab "${tabName}" — phát hiện thuộc phân hệ ${sheetClass.platform} (${sheetClass.confidence}), không nạp vào kho SHOPEE.`
        );
        continue;
      }

      const bulkOps: any[] = [];
      let skippedOtherPlatformRows = 0;

      tab.rows.forEach((rowArray, rIdx) => {
        if (
          rIdx === 0 &&
          rowArray.some((c: string) =>
            /username|tài khoản|tai khoan|thông tin acc|thong tin acc|password|mật khẩu|\bstt\b/i.test(String(c || ''))
          )
        ) {
          return;
        }

        // Để parser nhận diện từng dòng theo Cookie độc quyền -> Tên Tab -> Tên File -> Fallback SHOPEE
        // KHÔNG ép default_platform='SHOPEE' khi dòng chứa cookie TikTok/Facebook hoặc là Mail thuần
        const parsed = AccountParser.parseRow(rowArray, rIdx + 1, {
          source_file: file.name,
          source_tab: tabName,
          default_platform: 'AUTO'
        });

        if (!parsed.is_valid || !parsed.username) {
          this.progress.accounts_errors++;
          return;
        }

        // Cô lập nghiêm ngặt: ShopeeDriveService chỉ nạp tài khoản thực sự thuộc SHOPEE
        if (parsed.platform !== 'SHOPEE') {
          skippedOtherPlatformRows++;
          return;
        }

        this.progress.accounts_total_found++;

        const password_enc = parsed.password ? this.cryptoService.encrypt(parsed.password) : undefined;
        const cookie_enc = parsed.cookie ? this.cryptoService.encrypt(parsed.cookie) : undefined;
        const token_enc = parsed.token ? this.cryptoService.encrypt(parsed.token) : undefined;
        const session_token_enc = parsed.session_token ? this.cryptoService.encrypt(parsed.session_token) : undefined;
        const email_password_enc = parsed.email_password ? this.cryptoService.encrypt(parsed.email_password) : undefined;

        const targetPlatform = 'SHOPEE';

        const setFields: any = {
          username: parsed.username,
          username_normalized: parsed.username_normalized,
          platform: targetPlatform,
          'metadata.source_file': file.name,
          'metadata.source_sheet': tabName,
          'metadata.source_url': file.webViewLink || (file.id ? `https://docs.google.com/spreadsheets/d/${file.id}/edit` : undefined),
          'metadata.last_scan_at': new Date(),
          'quality.parse_errors': [],
          updatedAt: new Date()
        };

        // Consensus Merge: chỉ bật true khi dòng mới có dữ liệu
        if (parsed.cookie) setFields['quality.has_cookie'] = true;
        if (parsed.token || parsed.session_token) setFields['quality.has_token'] = true;
        if (parsed.email) setFields['quality.has_email'] = true;

        if (password_enc) setFields.password_enc = password_enc;
        if (cookie_enc) setFields.cookie_enc = cookie_enc;
        if (token_enc) setFields.token_enc = token_enc;
        if (session_token_enc) setFields.session_token = session_token_enc;
        if (parsed.machine_id) setFields.machine_id = parsed.machine_id;
        if (parsed.phone) setFields.phone = parsed.phone;
        if (parsed.custom_metadata?.coins) setFields.coins = parsed.custom_metadata.coins;
        if (parsed.email) setFields.email = parsed.email;
        if (email_password_enc) setFields.email_password_enc = email_password_enc;
        if (parsed.recovery_email) setFields.recovery_email = parsed.recovery_email;

        // Merge từng key trong custom_metadata bằng dot-notation để KHÔNG BAO GIỜ xóa mất mail_oauth2 / check_response!
        if (parsed.custom_metadata && typeof parsed.custom_metadata === 'object') {
          for (const [k, v] of Object.entries(parsed.custom_metadata)) {
            if (v !== undefined && v !== null && k !== 'mail_oauth2' && k !== 'check_response') {
              setFields[`custom_metadata.${k}`] = v;
            }
          }
        }

        setFields.raw = {
          row_number: rIdx + 1,
          values: rowArray,
          raw_text: rowArray.filter((c: any) => c !== undefined && c !== null && String(c).trim() !== '').join(' | ')
        };

        bulkOps.push({
          updateOne: {
            // CHỐNG BÁN TRÙNG TUYỆT ĐỐI (Rule 14): KHÔNG ghi đè tài khoản SOLD / USED
            filter: {
              platform: targetPlatform,
              username_normalized: parsed.username_normalized,
              status: { $nin: ['SOLD', 'USED'] }
            },
            update: {
              $set: setFields,
              $addToSet: {
                tags: { $each: [targetPlatform.toLowerCase(), 'drive_ingress', tabName.toLowerCase()] }
              },
              $setOnInsert: {
                status: 'AVAILABLE',
                data_layer: 'RAW',
                legacy_unverified: true,
                'metadata.first_scan_at': new Date(),
                createdAt: new Date(),
                history: [{
                  action: 'SHOPEE_DRIVE_INGRESS',
                  actor_id: 'SHOPEE_DRIVE_SERVICE',
                  timestamp: new Date()
                }]
              }
            },
            upsert: true
          }
        });
      });

      if (skippedOtherPlatformRows > 0) {
        this.pushLog(
          `[${new Date().toLocaleTimeString()}]   🛡️ Tab "${tabName}": đã cô lập bỏ qua ${skippedOtherPlatformRows} dòng không thuộc SHOPEE.`
        );
      }

      if (bulkOps.length > 0) {
        try {
          const res = await this.accountModel.bulkWrite(bulkOps, { ordered: false });
          this.progress.accounts_inserted += res.upsertedCount || 0;
          this.progress.accounts_updated += res.modifiedCount || 0;
          this.pushLog(
            `[${new Date().toLocaleTimeString()}]   ↳ Tab "${tabName}": +${res.upsertedCount || 0} mới, +${res.modifiedCount || 0} cập nhật cookie/data.`
          );
        } catch (bulkErr: any) {
          // Khi dùng ordered: false, MongoDB vẫn nạp thành công các item không lỗi
          // Lỗi E11000 phát sinh khi bỏ qua tài khoản SOLD/USED được bảo vệ (Anti-Double-Spend)
          const inserted = bulkErr.result?.nUpserted || bulkErr.result?.upsertedCount || 0;
          const modified = bulkErr.result?.nModified || bulkErr.result?.modifiedCount || 0;
          const writeErrors = bulkErr.writeErrors || [];
          const protectedSkipped = writeErrors.filter((e: any) => e.code === 11000).length;
          const realErrors = Math.max(0, writeErrors.length - protectedSkipped);
          this.progress.accounts_inserted += inserted;
          this.progress.accounts_updated += modified;
          this.progress.accounts_errors += realErrors;
          this.pushLog(
            `[${new Date().toLocaleTimeString()}]   ↳ Tab "${tabName}": +${inserted} mới, +${modified} cập nhật, 🛡️ bảo vệ ${protectedSkipped} SOLD/USED${realErrors > 0 ? `, ⚠️ ${realErrors} lỗi` : ''}.`
          );
        }
      }
    }
  }
}
