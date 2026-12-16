import { Controller, Post, Get, Param, Query, Body, UseGuards, UseInterceptors, UploadedFile, Request } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import * as path from 'path';
import * as fs from 'fs';
import { ScanService } from './scan.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';

// Setup uploads folder
const uploadDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('scan')
export class ScanController {
  constructor(private readonly scanService: ScanService) {}

  @Get('local-txt')
  @Roles('OWNER', 'MANAGER')
  async listCollectedLocalTxt() {
    return this.scanService.listCollectedLocalTxt();
  }

  @Post('local-txt/ingest')
  @Roles('OWNER', 'MANAGER')
  async ingestCollectedLocalTxt(
    @Body() body: {
      folder?: 'ALL' | 'shopee' | 'tiktok' | 'chua_gan_nhan';
      mode?: 'preview' | 'commit';
      target_layer?: 'RAW_ONLY' | 'RAW_AND_CORE';
    },
    @Request() req: any
  ) {
    return this.scanService.ingestCollectedLocalTxt(body || {}, req.user);
  }

  @Get('raw-accounts')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async listRawAccounts(
    @Query('platform') platform?: string,
    @Query('pipeline_status') pipeline_status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('skip') skip?: string
  ) {
    return this.scanService.listRawAccounts({
      platform,
      pipeline_status,
      search,
      limit: limit ? parseInt(limit, 10) : 20,
      skip: skip ? parseInt(skip, 10) : 0
    });
  }

  @Post('upload')
  @Roles('OWNER', 'MANAGER')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: uploadDir,
        filename: (req: any, file: any, cb: any) => {
          const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
          cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
        }
      })
    })
  )
  async uploadFile(@UploadedFile() file: any, @Request() req: any) {
    const actor = req.user;
    const rawPlat = (req.body?.platform || 'AUTO').toUpperCase();
    const platform = ['AUTO', 'SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL'].includes(rawPlat) ? rawPlat : 'AUTO';
    return this.scanService.createBatch(
      file.originalname,
      file.size,
      actor.username,
      file.path,
      { platform }
    );
  }

  @Post('upload-offline')
  @Roles('OWNER', 'MANAGER')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: uploadDir,
        filename: (req: any, file: any, cb: any) => {
          const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
          cb(null, 'offline-' + uniqueSuffix + path.extname(file.originalname));
        }
      })
    })
  )
  async uploadOffline(
    @UploadedFile() file: any,
    @Request() req: any
  ) {
    const actor = req.user;
    const mode = (req.body?.mode === 'commit') ? 'commit' : 'preview';
    // Nhận platform từ FE (form body). Hỗ trợ AUTO để tự nhận diện đa nền tảng theo Cookie/Tab/File.
    const rawPlat = (req.body?.platform || 'AUTO').toUpperCase();
    const platform = ['AUTO', 'SHOPEE', 'TIKTOK', 'FACEBOOK', 'MAIL'].includes(rawPlat)
      ? rawPlat
      : 'SHOPEE';
    return this.scanService.processOfflineFile(
      file.path,
      file.originalname,
      actor.username,
      mode,
      platform
    );
  }

  @Get('batches')
  async getBatches(
    @Query('limit') limit?: string,
    @Query('skip') skip?: string
  ) {
    const parsedLimit = limit ? parseInt(limit, 10) : 20;
    const parsedSkip = skip ? parseInt(skip, 10) : 0;
    return this.scanService.getBatches(parsedLimit, parsedSkip);
  }

  @Get('batches/:id')
  async getBatch(@Param('id') id: string) {
    return this.scanService.getBatch(id);
  }

  @Get('batches/:id/errors')
  async getBatchErrors(@Param('id') id: string) {
    return this.scanService.getBatchErrors(id);
  }
}
