import { Controller, Get, Post, Patch, Delete, Body, Query, Param, UseGuards, Request, Res } from '@nestjs/common';
import { AccountsService } from './accounts.service.js';
import { AccountsSanitationService } from './accounts-sanitation.service.js';
import { AccountsExportService } from './accounts-export.service.js';
import { AccountsCheckerService } from './accounts-checker.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly accountsService: AccountsService,
    private readonly sanitationService: AccountsSanitationService,
    private readonly exportService: AccountsExportService,
    private readonly checkerService: AccountsCheckerService
  ) {}

  @Get('stats')
  async getStats() {
    return this.accountsService.getAnalyticsSummary();
  }

  @Get('analytics')
  @Roles('OWNER', 'MANAGER')
  async getAnalytics() {
    return this.accountsService.getAnalyticsSummary();
  }

  @Get('crm/stats')
  @Roles('OWNER', 'MANAGER')
  async getCrmStats() {
    return this.accountsService.getCrmStats();
  }

  @Get('farm/machines')
  async getFarmMachines(@Query('platform') platform?: string) {
    return this.accountsService.getFarmMachines(platform);
  }

  @Post('farm/provision')
  @Roles('OWNER', 'MANAGER')
  async provisionFarmMachine(@Body() body: any, @Request() req: any) {
    return this.accountsService.provisionFarmMachine(body, req.user);
  }

  // ----------------------------------------------------------------
  // VENDOR SETTLEMENT & REAL-TIME PnL LEDGER (ARMS-E16)
  // ----------------------------------------------------------------
  @Get('pnl/vendors')
  @Roles('OWNER', 'MANAGER')
  async getVendorPnLSummary(
    @Query('platform') platform?: string,
    @Query('limit') limit?: string
  ) {
    return this.accountsService.getVendorPnLSummary({
      platform,
      limit: limit ? parseInt(limit, 10) : 25
    });
  }

  @Post('pnl/assign-cost')
  @Roles('OWNER', 'MANAGER')
  async assignVendorCost(@Body() body: any, @Request() req: any) {
    return this.accountsService.assignVendorCost(body, req.user);
  }

  // ----------------------------------------------------------------
  // ECOSYSTEM V2.5 OVERVIEW, MAIL VAULT & ATOMIC EXCHANGE FULFILLMENT
  // ----------------------------------------------------------------
  @Get('ecosystem/overview')
  async getEcosystemOverview() {
    return this.accountsService.getEcosystemOverview();
  }

  @Get('mail-vault/pending')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async getMailVaultPending(
    @Query('target') target?: string,
    @Query('limit') limit?: string,
    @Request() req?: any
  ) {
    return this.accountsService.getMailVaultPending(
      { target, limit: limit ? parseInt(limit, 10) : 20 },
      req?.user || { role: 'MEMBER' }
    );
  }

  @Post('mail-vault/report-token')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async reportMailVaultToken(@Body() body: any, @Request() req: any) {
    return this.accountsService.reportMailVaultToken(body, req.user);
  }

  @Post('exchange/fulfill-order')
  @Roles('OWNER', 'MANAGER')
  async fulfillExchangeOrder(@Body() body: any, @Request() req: any) {
    return this.accountsService.fulfillExchangeOrder(body, req.user);
  }

  @Post()
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async createSingleAccount(@Body() body: any, @Request() req: any) {
    return this.accountsService.createSingleAccount(body, req.user);
  }

  // ----------------------------------------------------------------
  // SANITATION HUB: Dọn dẹp & Cứu hộ
  // ----------------------------------------------------------------
  @Get('sanitation/stats')
  @Roles('OWNER', 'MANAGER')
  async getSanitationStats() {
    return this.sanitationService.getSanitationStats();
  }

  @Post('sanitation/clean')
  @Roles('OWNER', 'MANAGER')
  async cleanSanitation(
    @Body() body: { category: string; action: 'DELETE' | 'BLACKLIST' | 'AUTO_FIX' | 'HARD_DELETE' | 'RESTORE' },
    @Request() req: any
  ) {
    return this.sanitationService.cleanSanitation(body.category, body.action, req.user);
  }

  @Post('auto-fix')
  @Roles('OWNER', 'MANAGER')
  async autoFixCorrupted(
    @Body() body: { usernames: string[]; platform?: string },
    @Request() req: any
  ) {
    return this.sanitationService.autoFixCorrupted(body.usernames || [], req.user, body.platform);
  }

  // ----------------------------------------------------------------
  // EXPORT EXCEL STREAMING
  // ----------------------------------------------------------------
  @Get('export/excel')
  async exportExcel(
    @Query('platform') platform?: string,
    @Query('machine_id') machine_id?: string,
    @Query('status') status?: string,
    @Query('health_status') health_status?: string,
    @Query('data_layer') data_layer?: string,
    @Query('only_live') only_live?: string,
    @Query('limit') limit?: string,
    @Query('source_file') source_file?: string,
    @Query('source_sheet') source_sheet?: string,
    @Query('managed_by') managed_by?: string,
    @Query('team') team?: string,
    @Query('date_from') date_from?: string,
    @Query('date_to') date_to?: string,
    @Query('batch_id') batch_id?: string,
    @Query('search') search?: string,
    @Query('data_quality') data_quality?: string,
    @Query('tags') tags?: string,
    @Request() req?: any,
    @Res() res?: any
  ) {
    const user = req?.user || { username: 'GUEST', role: 'VIEWER', team: 'ALL' };
    return this.exportService.exportExcelStream({
      platform,
      machine_id,
      status,
      health_status,
      data_layer,
      only_live,
      limit: limit ? parseInt(limit, 10) : undefined,
      source_file,
      source_sheet,
      managed_by,
      team,
      date_from,
      date_to,
      batch_id,
      search,
      data_quality,
      tags
    }, user, res);
  }

  // ----------------------------------------------------------------
  // DUPLICATE SCAN & CLEAN + BULK LOOKUP
  // ----------------------------------------------------------------
  @Get('duplicates/scan')
  @Roles('OWNER', 'MANAGER')
  async scanDuplicates(@Query('platform') platform?: string) {
    return this.accountsService.scanDuplicates(platform);
  }

  @Post('duplicates/clean')
  @Roles('OWNER', 'MANAGER')
  async cleanDuplicates(@Body() body: { platform?: string }, @Request() req: any) {
    return this.accountsService.cleanDuplicates(body?.platform, req.user);
  }

  @Post('lookup-bulk')
  async lookupBulk(
    @Body() body: { identifiers?: string[]; usernames?: string[]; raw_text?: string; platform?: string },
    @Request() req: any
  ) {
    let list: string[] = body.identifiers || body.usernames || [];
    if (body.raw_text && typeof body.raw_text === 'string') {
      const fromText = body.raw_text
        .split(/[\r\n,;|\t]+/)
        .map(s => s.trim())
        .filter(Boolean);
      list = list.concat(fromText);
    }
    return this.accountsService.lookupBulk(list, body.platform, req.user);
  }

  // ----------------------------------------------------------------
  // ACCOUNTS QUERY & CRUD
  // ----------------------------------------------------------------
  @Get()
  async getAccounts(
    @Query('platform') platform?: string,
    @Query('machine_id') machine_id?: string,
    @Query('status') status?: string,
    @Query('health_status') health_status?: string,
    @Query('data_layer') data_layer?: string,
    @Query('only_live') only_live?: string,
    @Query('source_file') source_file?: string,
    @Query('source_sheet') source_sheet?: string,
    @Query('managed_by') managed_by?: string,
    @Query('team') team?: string,
    @Query('date_from') date_from?: string,
    @Query('date_to') date_to?: string,
    @Query('batch_id') batch_id?: string,
    @Query('search') search?: string,
    @Query('data_quality') data_quality?: string,
    @Query('has_cookie') has_cookie?: string,
    @Query('has_email') has_email?: string,
    @Query('has_password') has_password?: string,
    @Query('has_token') has_token?: string,
    @Query('tags') tags?: string,
    @Query('limit') limit?: string,
    @Query('skip') skip?: string,
    @Request() req?: any
  ) {
    const user = req.user || { role: 'VIEWER', team: 'ALL' };
    const parsedLimit = limit ? parseInt(limit, 10) : 20;
    const parsedSkip = skip ? parseInt(skip, 10) : 0;

    return this.accountsService.findAll({
      platform,
      machine_id,
      status,
      health_status,
      data_layer,
      only_live,
      source_file,
      source_sheet,
      managed_by,
      team,
      date_from,
      date_to,
      batch_id,
      search,
      data_quality,
      has_cookie,
      has_email,
      has_password,
      has_token,
      tags,
      limit: parsedLimit,
      skip: parsedSkip
    }, user);
  }

  @Get(':username')
  async getAccount(
    @Param('username') username: string,
    @Query('platform') platform?: string,
    @Request() req?: any
  ) {
    return this.accountsService.findOne(username, req.user, platform);
  }

  @Patch(':username')
  @Roles('OWNER', 'MANAGER')
  async updateAccount(
    @Param('username') username: string,
    @Body() body: any,
    @Query('platform') platform?: string,
    @Request() req?: any
  ) {
    return this.accountsService.updateAccount(username, body, req.user, platform);
  }

  @Delete(':username')
  @Roles('OWNER', 'MANAGER')
  async deleteAccount(
    @Param('username') username: string,
    @Query('platform') platform?: string,
    @Request() req?: any
  ) {
    return this.accountsService.deleteAccount(username, req.user, platform);
  }

  // ----------------------------------------------------------------
  // BULK OPERATIONS (Supports both /bulk-sold and /mark-sold aliases)
  // ----------------------------------------------------------------
  @Post('bulk-sold')
  @Roles('OWNER', 'MANAGER')
  async bulkMarkSold(
    @Body() body: { usernames: string[]; sold_to?: string; order_id?: string; unit_price?: number; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkMarkSold(body.usernames || [], req.user, body.sold_to, body.order_id, body.unit_price, body.platform);
  }

  @Post('mark-sold')
  @Roles('OWNER', 'MANAGER')
  async markSoldAlias(
    @Body() body: { usernames: string[]; sold_to?: string; order_id?: string; unit_price?: number; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkMarkSold(body.usernames || [], req.user, body.sold_to, body.order_id, body.unit_price, body.platform);
  }

  @Post('bulk-used')
  @Roles('OWNER', 'MANAGER')
  async bulkMarkUsed(
    @Body() body: { usernames: string[]; used_for?: string; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkMarkUsed(body.usernames || [], req.user, body.used_for, body.platform);
  }

  @Post('mark-used')
  @Roles('OWNER', 'MANAGER')
  async markUsedAlias(
    @Body() body: { usernames: string[]; used_for?: string; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkMarkUsed(body.usernames || [], req.user, body.used_for, body.platform);
  }

  @Post('bulk-tag')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async bulkTag(
    @Body() body: { usernames: string[]; tags: string[]; operation?: 'ADD' | 'REMOVE' | 'SET'; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkTag(body.usernames || [], body.tags || [], body.operation || 'ADD', body.platform, req.user);
  }

  @Post('bulk-blacklist')
  @Roles('OWNER', 'MANAGER')
  async bulkBlacklist(
    @Body() body: { usernames: string[]; note?: string; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkBlacklist(body.usernames || [], req.user, body.note, body.platform);
  }

  @Post('bulk-delete')
  @Roles('OWNER', 'MANAGER')
  async bulkDelete(
    @Body() body: { usernames: string[]; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.bulkDelete(body.usernames || [], req.user, body.platform);
  }

  // ----------------------------------------------------------------
  // RECYCLE BIN ENDPOINTS
  // ----------------------------------------------------------------
  @Post('trash/restore')
  @Roles('OWNER', 'MANAGER')
  async restoreFromTrash(
    @Body() body: { usernames: string[]; platform?: string },
    @Request() req: any
  ) {
    return this.accountsService.restoreFromTrash(body.usernames || [], req.user, body.platform);
  }

  @Post('trash/empty')
  @Roles('OWNER')
  async emptyTrash(@Request() req: any) {
    return this.accountsService.emptyTrash(req.user);
  }

  // ----------------------------------------------------------------
  // INGEST API
  // ----------------------------------------------------------------
  @Post('ingest')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async ingestAccounts(
    @Body() body: any,
    @Request() req: any
  ) {
    const actor = req.user || { username: 'API_INGEST', role: 'MANAGER' };
    const accounts = Array.isArray(body) ? body : (body.accounts || [body]);
    return this.accountsService.ingestAccounts(accounts, actor);
  }

  // ----------------------------------------------------------------
  // SHOPEE HEALTH CHECKER INTEGRATION
  // ----------------------------------------------------------------
  @Post('checker/start')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async startCheckerSession(
    @Body() body: { usernames?: string[]; mode?: 'SELECTED' | 'ALL_SHOPEE' | 'UNVERIFIED' | 'ERRORS_ONLY'; team?: string },
    @Request() req: any
  ) {
    return this.checkerService.startSession(body, req.user);
  }

  @Post('checker/lease')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async leaseAccountsForChecker(
    @Body() body: { batch_size?: number }
  ) {
    return this.checkerService.leaseAccounts(body.batch_size || 10);
  }

  @Post('checker/report-single')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async reportSingleResult(
    @Body() body: any,
    @Request() req: any
  ) {
    const actor = req.user || { username: 'SHOPEE_WORKER' };
    return this.checkerService.reportSingleResult(body, actor);
  }

  @Get('checker/session')
  async getCheckerSessionStatus() {
    return this.checkerService.getSessionStatus();
  }

  @Post('checker/heartbeat')
  async recordCheckerHeartbeat(
    @Body() body: { worker_name?: string; active_threads?: number; delay?: number }
  ) {
    return this.checkerService.recordHeartbeat(body);
  }

  @Post('checker/config')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async updateCheckerConfig(
    @Body() body: { profile?: 'SAFE' | 'BALANCED' | 'TURBO' | 'CUSTOM'; concurrency?: number; delay?: number; keep_awake?: boolean },
    @Request() req: any
  ) {
    return this.checkerService.updateRuntimeConfig(body, req.user);
  }

  @Post('checker/export-claim')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async exportClaimReport(
    @Body() body: { session_id?: string; usernames?: string[]; format?: 'EXCEL' | 'TXT' },
    @Request() req: any,
    @Res() res: any
  ) {
    const actor = req.user || { username: 'API_USER', role: 'MANAGER' };
    return this.checkerService.exportClaimReport(body, actor, res);
  }

  @Post('checker/stop')
  @Roles('OWNER', 'MANAGER', 'MEMBER')
  async stopCheckerSession(@Request() req: any) {
    return this.checkerService.stopSession(req.user);
  }
}
