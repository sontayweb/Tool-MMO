import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { IAccount, PlatformRules } from '@arms/shared';

@Injectable()
export class SanitizationProcessor {
  private readonly logger = new Logger(SanitizationProcessor.name);

  constructor(
    @InjectModel('Account') private readonly accountModel: Model<IAccount>
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async sanitizeDatabase() {
    this.logger.log('Bắt đầu tiến trình dọn dẹp Database định kỳ (Sanitization Cronjob V3.0)...');

    try {
      const corruptedQuery = {
        ...PlatformRules.getCorruptedMongoFilter('ALL', false),
        status: { $nin: ['SOLD', 'USED', 'TRASH', 'BLACKLISTED'] }
      };

      const result = await this.accountModel.updateMany(corruptedQuery, {
        $set: {
          status: 'BLACKLISTED',
          'quality.last_check_at': new Date(),
          'quality.last_check_result': 'Auto-quarantined during nightly domain-rules sanitization'
        },
        $addToSet: {
          'quality.parse_errors': 'Corrupted username format detected',
          tags: 'auto_corrupted'
        }
      });

      this.logger.log(`Hoàn tất dọn dẹp! Đã cô lập ${result.modifiedCount} tài khoản lỗi.`);
    } catch (error: any) {
      this.logger.error(`Lỗi trong tiến trình dọn dẹp: ${error.message}`, error.stack);
    }
  }

  /**
   * ARMS-E20: Automated Daily Gzipped DWH Snapshot (03:30 AM daily, strictly additive — never deletes existing backups).
   */
  @Cron('30 3 * * *')
  async runAutomatedDailyBackup() {
    if (process.env.DISABLE_AUTO_BACKUP === 'true') return;
    this.logger.log('Bắt đầu sao lưu tự động hàng ngày (ARMS-E20 Automated Daily Snapshot)...');
    try {
      const cwd = process.cwd();
      const projectRoot = cwd.includes('apps') ? path.resolve(cwd, '../..') : cwd;
      const backupDir = process.env.BACKUP_DIR
        ? path.resolve(process.env.BACKUP_DIR)
        : path.resolve(projectRoot, 'data/backups');
      if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
      }

      const accounts = await this.accountModel.find().lean().exec();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const fileName = `arms_auto_daily_${timestamp}.json.gz`;
      const filePath = path.join(backupDir, fileName);

      const snapshot = {
        version: '3.0.0',
        type: 'ARMS_AUTOMATED_DAILY_SNAPSHOT',
        database: this.accountModel.db.name,
        createdAt: new Date().toISOString(),
        stats: { total_accounts: accounts.length },
        data: { accounts }
      };

      const compressed = zlib.gzipSync(JSON.stringify(snapshot));
      fs.writeFileSync(filePath, compressed);
      this.logger.log(
        `✅ Hoàn tất sao lưu tự động: ${fileName} (${(compressed.length / (1024 * 1024)).toFixed(2)} MB, ${accounts.length} accounts)`
      );
    } catch (error: any) {
      this.logger.error(`Lỗi sao lưu tự động hàng ngày: ${error.message}`, error.stack);
    }
  }
}
