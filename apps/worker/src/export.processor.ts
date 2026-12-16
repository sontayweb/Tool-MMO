import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Job } from 'bullmq';
import { IAccount, IExportJob, CryptoService, PlatformRules } from '@arms/shared';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';

@Processor('export-queue')
export class ExportProcessor extends WorkerHost {
  constructor(
    @InjectModel('Account') private readonly accountModel: Model<IAccount>,
    @InjectModel('ExportJob') private readonly exportJobModel: Model<any>,
    private readonly cryptoService: CryptoService
  ) {
    super();
  }

  async process(job: Job<any, any, string>): Promise<any> {
    const { jobId, filter, format, columns, managedBy } = job.data;
    console.log(`Processing export job ${jobId}. Format: ${format}, Creator: ${managedBy}`);

    const exportJob = await this.exportJobModel.findById(jobId);
    if (!exportJob) {
      throw new Error(`ExportJob ${jobId} not found`);
    }

    exportJob.status = 'RUNNING';
    await exportJob.save();

    // Create exports directory (cho phép override bằng EXPORT_DIR trong môi trường test cô lập)
    const exportDir = process.env.EXPORT_DIR || path.join(process.cwd(), 'exports');
    if (!fs.existsSync(exportDir)) {
      fs.mkdirSync(exportDir, { recursive: true });
    }

    try {
      // Build mongo filter (đồng bộ đầy đủ với AccountsService & AccountsExportService)
      const mongoFilter: any = {};
      if (filter.platform && filter.platform !== 'ALL') mongoFilter.platform = filter.platform;
      if (filter.machine_id) mongoFilter.machine_id = filter.machine_id;
      if (filter.team && filter.team !== 'ALL') mongoFilter['metadata.team'] = filter.team;
      if (filter.status && filter.status !== 'ALL') {
        mongoFilter.status = filter.status;
      } else {
        mongoFilter.status = { $ne: 'TRASH' };
      }
      if (filter.health_status && filter.health_status !== 'ALL') {
        mongoFilter.health_status = filter.health_status;
      } else if (filter.only_live === true || filter.only_live === 'true') {
        mongoFilter.health_status = 'LIVE';
      }
      if (filter.data_layer && filter.data_layer !== 'ALL') {
        mongoFilter.data_layer = filter.data_layer;
      }
      if (filter.source_file) mongoFilter['metadata.source_file'] = filter.source_file;
      if (filter.source_sheet) mongoFilter['metadata.source_sheet'] = filter.source_sheet;
      if (filter.managed_by) mongoFilter['metadata.managed_by'] = filter.managed_by;
      if (filter.batch_id) mongoFilter['metadata.batch_id'] = filter.batch_id;
      if (filter.search) {
        const escaped = String(filter.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        mongoFilter.username = { $regex: escaped, $options: 'i' };
      }
      if (filter.tags) {
        const tagList = Array.isArray(filter.tags)
          ? filter.tags
          : String(filter.tags).split(',').map((t: string) => t.trim()).filter(Boolean);
        if (tagList.length > 0) mongoFilter.tags = { $all: tagList };
      }
      if (filter.data_quality === 'full_info') {
        mongoFilter.$and = [...(mongoFilter.$and || []), PlatformRules.getFullInfoMongoFilter(filter.platform)];
      } else if (filter.data_quality === 'has_cookie') {
        mongoFilter.$and = [...(mongoFilter.$and || []), { $or: [{ 'quality.has_cookie': true }, { cookie_enc: { $nin: [null, ''] } }] }];
      } else if (filter.data_quality === 'has_token') {
        mongoFilter.$and = [...(mongoFilter.$and || []), { $or: [{ 'quality.has_token': true }, { token_enc: { $nin: [null, ''] } }, { session_token: { $nin: [null, ''] } }] }];
      } else if (filter.data_quality === 'has_email') {
        mongoFilter.email = { $nin: [null, ''] };
      }

      // Fetch accounts matching filter
      const accounts = await this.accountModel.find(mongoFilter).exec();
      const totalRows = accounts.length;

      if (totalRows === 0) {
        exportJob.status = 'COMPLETED';
        exportJob.total_rows = 0;
        exportJob.completed_at = new Date();
        await exportJob.save();
        return { totalRows: 0 };
      }

      const safeDecrypt = (enc?: string) => {
        if (!enc) return '';
        try {
          return this.cryptoService.decrypt(enc);
        } catch {
          return '';
        }
      };

      const normalizedFormat = String(format || 'txt_all').toLowerCase();
      let filePath = '';
      let fileExt = '';

      if (normalizedFormat.startsWith('txt')) {
        fileExt = '.txt';
        filePath = path.join(exportDir, `export-${jobId}${fileExt}`);
        const writeStream = fs.createWriteStream(filePath);

        for (const acc of accounts) {
          const u = acc.username;
          const p = safeDecrypt(acc.password_enc);
          const c = safeDecrypt(acc.cookie_enc);
          const t = safeDecrypt(acc.token_enc);
          const e = acc.email || '';
          const ep = safeDecrypt(acc.email_password_enc);

          let line = '';
          if (normalizedFormat === 'txt_user_pass') {
            line = `${u}|${p}`;
          } else {
            // txt_all
            line = `${u}|${p}|${c}|${t}|${e}|${ep}`;
          }
          writeStream.write(line + '\r\n');
        }

        await new Promise((resolve, reject) => {
          writeStream.end();
          writeStream.on('finish', () => resolve(true));
          writeStream.on('error', reject);
        });
      } else {
        // excel
        fileExt = '.xlsx';
        filePath = path.join(exportDir, `export-${jobId}${fileExt}`);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Exported Accounts');

        // Setup headers
        const headerRow = columns && columns.length > 0
          ? columns
          : ['Username', 'Password', 'Cookie', 'Token', 'Email', 'Email Password', 'Status', 'Source File', 'Source Sheet'];

        worksheet.addRow(headerRow);

        for (const acc of accounts) {
          const rowData: any[] = [];
          
          headerRow.forEach((colName: string) => {
            const normalizedCol = colName.toLowerCase().replace(/\s/g, '');
            if (normalizedCol.includes('username') || normalizedCol === 'user') {
              rowData.push(acc.username);
            } else if (normalizedCol.includes('emailpassword') || normalizedCol === 'passmail') {
              rowData.push(safeDecrypt(acc.email_password_enc));
            } else if (normalizedCol.includes('password') || normalizedCol === 'pass') {
              rowData.push(safeDecrypt(acc.password_enc));
            } else if (normalizedCol.includes('cookie')) {
              rowData.push(safeDecrypt(acc.cookie_enc));
            } else if (normalizedCol.includes('token')) {
              rowData.push(safeDecrypt(acc.token_enc));
            } else if (normalizedCol.includes('email') || normalizedCol === 'mail') {
              rowData.push(acc.email || '');
            } else if (normalizedCol === 'status') {
              rowData.push(acc.status);
            } else if (normalizedCol.includes('sourcefile')) {
              rowData.push(acc.metadata?.source_file || '');
            } else if (normalizedCol.includes('sourcesheet')) {
              rowData.push(acc.metadata?.source_sheet || '');
            } else {
              rowData.push('');
            }
          });

          worksheet.addRow(rowData);
        }

        await workbook.xlsx.writeFile(filePath);
      }

      // Update ExportJob
      exportJob.status = 'COMPLETED';
      exportJob.total_rows = totalRows;
      exportJob.file_path = filePath;
      exportJob.download_url = `/api/exports/${jobId}/download`;
      exportJob.completed_at = new Date();
      await exportJob.save();

      // Mark matched accounts' consumption
      const accountIds = accounts.map(a => a._id);
      const shouldMarkUsed = !!exportJob.mark_as_used_after_export || !!job.data.markAsUsed;
      
      const updateDoc: any = {
        $set: {
          'consumption.exported_at': new Date(),
          'consumption.exported_by': managedBy
        },
        $push: {
          history: {
            action: 'EXPORTED',
            actor_id: managedBy,
            timestamp: new Date(),
            note: `Export Job ${jobId}`
          }
        }
      };

      if (shouldMarkUsed) {
        updateDoc.$set.status = 'USED';
        updateDoc.$push.history = {
          action: 'MARKED_USED_AFTER_EXPORT',
          actor_id: managedBy,
          timestamp: new Date(),
          note: `Tự động chuyển trạng thái USED sau khi xuất kho Job ${jobId}`
        };
      }

      // Bảo vệ tuyệt đối tài khoản SOLD không bao giờ bị hạ trạng thái ngược về USED
      const consumptionFilter: any = shouldMarkUsed
        ? { _id: { $in: accountIds }, status: { $nin: ['SOLD', 'TRASH'] } }
        : { _id: { $in: accountIds } };

      await this.accountModel.updateMany(
        consumptionFilter,
        updateDoc
      );

      console.log(`Export job ${jobId} finished. Written ${totalRows} rows to ${filePath}`);

      return {
        totalRows,
        filePath
      };
    } catch (err: any) {
      console.error(`Error processing export job ${jobId}:`, err);
      exportJob.status = 'FAILED';
      exportJob.error_message = err?.message || 'Unknown processing error';
      exportJob.completed_at = new Date();
      await exportJob.save();
      throw err;
    }
  }
}
