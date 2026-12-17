import { Injectable, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IAccount, UsernameNormalizer, CryptoService, PlatformRules } from '@arms/shared';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class AccountsService {
  constructor(
    @InjectModel('Account') private readonly accountModel: Model<IAccount>,
    private readonly cryptoService: CryptoService,
    private readonly auditService: AuditService,
    @Optional() @InjectModel('RawAccount') private readonly rawAccountModel?: Model<any>,
  ) {}

  private escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private safeDecrypt(encrypted?: string): string {
    if (!encrypted) return '';
    try {
      return this.cryptoService.decrypt(encrypted);
    } catch {
      return '';
    }
  }

  // ----------------------------------------------------------------
  // FIND ALL: Lấy danh sách tài khoản theo bộ lọc chuyên sâu
  // ----------------------------------------------------------------
  async findAll(query: {
    platform?: string;
    machine_id?: string;
    status?: string;
    health_status?: string;
    data_layer?: string;
    only_live?: string;
    source_file?: string;
    source_sheet?: string;
    managed_by?: string;
    team?: string;
    date_from?: string;
    date_to?: string;
    batch_id?: string;
    search?: string;
    data_quality?: string;
    has_cookie?: string;
    has_email?: string;
    has_password?: string;
    has_token?: string;
    tags?: string;
    limit?: number;
    skip?: number;
  }, user: { username: string; role: string; team?: string }) {
    const filter: any = {};

    // Team Data Isolation Enforcement
    if (user.role !== 'OWNER' && user.role !== 'MANAGER' && user.team && user.team !== 'ALL') {
      filter['metadata.team'] = user.team;
    } else if (query.team && query.team !== 'ALL') {
      filter['metadata.team'] = query.team;
    }

    if (query.platform && query.platform !== 'ALL') filter.platform = query.platform;
    if (query.machine_id) filter.machine_id = query.machine_id;
    if (query.status && query.status !== 'ALL') {
      filter.status = query.status;
    } else {
      filter.status = { $ne: 'TRASH' };
    }
    if (query.health_status && query.health_status !== 'ALL') {
      filter.health_status = query.health_status;
    } else if (query.only_live === 'true') {
      filter.health_status = 'LIVE';
    }
    if (query.data_layer && query.data_layer !== 'ALL') {
      filter.data_layer = query.data_layer;
    }
    if (query.source_file) filter['metadata.source_file'] = query.source_file;
    if (query.source_sheet) filter['metadata.source_sheet'] = query.source_sheet;
    if (query.managed_by) filter['metadata.managed_by'] = query.managed_by;
    if (query.batch_id) filter['metadata.batch_id'] = query.batch_id;

    if (query.date_from || query.date_to) {
      filter['metadata.last_scan_at'] = {};
      if (query.date_from) filter['metadata.last_scan_at'].$gte = new Date(query.date_from);
      if (query.date_to) {
        const endDate = new Date(query.date_to);
        if (query.date_to.length <= 10) endDate.setHours(23, 59, 59, 999);
        filter['metadata.last_scan_at'].$lte = endDate;
      }
    }

    if (query.search) {
      const escapedSearch = this.escapeRegExp(query.search.trim());
      filter.$or = [
        { username: { $regex: escapedSearch, $options: 'i' } },
        { email: { $regex: escapedSearch, $options: 'i' } },
        { phone: { $regex: escapedSearch, $options: 'i' } },
        { 'consumption.sold_to': { $regex: escapedSearch, $options: 'i' } },
        { 'consumption.order_id': { $regex: escapedSearch, $options: 'i' } },
        { 'metadata.notes': { $regex: escapedSearch, $options: 'i' } },
        { 'metadata.source_file': { $regex: escapedSearch, $options: 'i' } },
        { 'metadata.source_sheet': { $regex: escapedSearch, $options: 'i' } }
      ];
    }

    // Domain Rule Engine - Data Quality Filtering
    if (query.data_quality === 'corrupted' || query.data_quality === 'corrupted_username') {
      const corruptedFilter = PlatformRules.getCorruptedMongoFilter(query.platform);
      if (!filter.$and) {
        filter.$and = [];
      }
      if (filter.$or) {
        filter.$and.push({ $or: filter.$or });
        delete filter.$or;
      }
      if (corruptedFilter.$and) {
        filter.$and.push(...corruptedFilter.$and);
      } else if (corruptedFilter.$or) {
        filter.$and.push({ $or: corruptedFilter.$or });
      }
      if (!query.status || query.status === 'ALL') {
        filter.status = { $ne: 'TRASH' };
      }
    } else if (query.data_quality === 'missing_core') {
      const missingFilter = PlatformRules.getMissingCoreMongoFilter(query.platform);
      if (!filter.$and) filter.$and = [];
      filter.$and.push(...missingFilter.$and);
    } else if (query.data_quality === 'full_info') {
      const fullInfoFilter = PlatformRules.getFullInfoMongoFilter(query.platform);
      if (!filter.$and) filter.$and = [];
      filter.$and.push(fullInfoFilter);
    } else if (query.data_quality === 'has_cookie') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ $or: [{ 'quality.has_cookie': true }, { cookie_enc: { $nin: [null, ''] } }] });
    } else if (query.data_quality === 'has_token') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ $or: [{ 'quality.has_token': true }, { token_enc: { $nin: [null, ''] } }, { session_token: { $nin: [null, ''] } }] });
    } else if (query.data_quality === 'has_email') {
      filter.email = { $nin: [null, ''] };
    }

    // Boolean field quick-filters (tương thích tham số từ Frontend api.ts)
    if (query.has_cookie === 'true') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ $or: [{ 'quality.has_cookie': true }, { cookie_enc: { $nin: [null, ''] } }] });
    }
    if (query.has_token === 'true') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ $or: [{ 'quality.has_token': true }, { token_enc: { $nin: [null, ''] } }, { session_token: { $nin: [null, ''] } }] });
    }
    if (query.has_email === 'true') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ email: { $nin: [null, ''] } });
    }
    if (query.has_password === 'true') {
      if (!filter.$and) filter.$and = [];
      filter.$and.push({ password_enc: { $nin: [null, ''] } });
    }

    if (query.tags) {
      const tagList = query.tags.split(',').map((t: string) => t.trim()).filter(Boolean);
      if (tagList.length > 0) filter.tags = { $all: tagList };
    }

    const limit = Math.min(Math.max(1, Number(query.limit) || 20), 500);
    const skip = Math.max(0, Number(query.skip) || 0);

    const total = await this.accountModel.countDocuments(filter);
    const accounts = await this.accountModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .lean();

    const formatted = accounts.map((acc: any) => this.formatAccount(acc, user.role));

    return {
      accounts: formatted,
      total,
      limit,
      skip,
      page: Math.floor(skip / limit) + 1,
      total_pages: Math.ceil(total / limit) || 1
    };
  }

  // ----------------------------------------------------------------
  // FIND ONE: Xem chi tiết 1 tài khoản
  // ----------------------------------------------------------------
  async findOne(username: string, user: { username: string; role: string; team?: string }, platform?: string) {
    const normalized = UsernameNormalizer.normalize(username);
    const filter: any = { username_normalized: normalized };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const account = await this.accountModel.findOne(filter).lean();
    if (!account) {
      throw new NotFoundException(`Không tìm thấy tài khoản: ${username}`);
    }

    if (user.role !== 'OWNER' && user.role !== 'MANAGER' && user.team && user.team !== 'ALL') {
      if (account.metadata?.team && account.metadata.team !== user.team) {
        throw new NotFoundException(`Bạn không có quyền truy cập tài khoản thuộc đội nhóm khác`);
      }
    }

    return this.formatAccount(account, user.role);
  }

  // ----------------------------------------------------------------
  // UPDATE ACCOUNT
  // ----------------------------------------------------------------
  async updateAccount(
    username: string,
    payload: {
      platform?: string;
      password?: string;
      email?: string;
      email_password?: string;
      cookie?: string;
      session_token?: string;
      machine_id?: string;
      phone?: string;
      coins?: number;
      status?: any;
      health_status?: any;
      custom_metadata?: any;
      tags?: string[];
    },
    actor: { username: string; role: string },
    platform?: string
  ) {
    const normalized = UsernameNormalizer.normalize(username);
    const filter: any = { username_normalized: normalized };
    const targetPlatform = platform || payload.platform;
    if (targetPlatform && targetPlatform !== 'ALL') filter.platform = targetPlatform.toUpperCase();

    const account = await this.accountModel.findOne(filter);
    if (!account) {
      throw new NotFoundException(`Không tìm thấy tài khoản: ${username}`);
    }

    if (payload.password) account.password_enc = this.cryptoService.encrypt(payload.password);
    if (payload.cookie) {
      account.cookie_enc = this.cryptoService.encrypt(payload.cookie);
      if (account.quality) account.quality.has_cookie = true;
    }
    if (payload.session_token) {
      account.session_token = this.cryptoService.encrypt(payload.session_token);
      if (account.quality) account.quality.has_token = true;
    }
    if (payload.email !== undefined) {
      account.email = payload.email;
      if (account.quality) account.quality.has_email = !!payload.email;
    }
    if (payload.email_password) account.email_password_enc = this.cryptoService.encrypt(payload.email_password);
    if (payload.machine_id !== undefined) account.machine_id = payload.machine_id;
    if (payload.phone !== undefined) account.phone = payload.phone;
    if (payload.coins !== undefined) account.coins = Number(payload.coins) || 0;
    if (payload.status) account.status = payload.status;
    if (payload.health_status) account.health_status = payload.health_status;
    if (payload.custom_metadata) account.custom_metadata = { ...account.custom_metadata, ...payload.custom_metadata };
    if (payload.tags) account.tags = payload.tags;

    await account.save();

    await this.auditService.record({
      action: 'UPDATE_ACCOUNT',
      actor_id: actor.username,
      actor_username: actor.username,
      platform: account.platform,
      details: { username: account.username, platform: account.platform }
    });

    return this.formatAccount(account, actor.role);
  }

  // ----------------------------------------------------------------
  // BULK ACTIONS
  // ----------------------------------------------------------------
  async bulkMarkSold(
    usernames: string[],
    actor: { username: string; role: string },
    sold_to?: string,
    order_id?: string,
    unit_price?: number,
    platform?: string
  ) {
    const normalized = usernames.map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    if (normalized.length === 0) return { modified_count: 0 };

    const actualSoldTo = sold_to || 'Khách Mua Nhanh';
    const actualOrderId = order_id || `ORD-${Date.now().toString().slice(-6)}`;
    const numericPrice = Number(unit_price) > 0 ? Number(unit_price) : 5000;
    const timestamp = new Date();

    const filter: any = {
      username_normalized: { $in: normalized },
      status: { $nin: ['SOLD', 'TRASH'] }
    };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const result = await this.accountModel.updateMany(
      filter,
      {
        $set: {
          status: 'SOLD',
          'consumption.sold_to': actualSoldTo,
          'consumption.sold_at': timestamp,
          'consumption.order_id': actualOrderId,
          'consumption.unit_price': numericPrice,
          'consumption.note': `Đơn giá: ${numericPrice.toLocaleString('vi-VN')} đ`
        },
        $push: {
          history: {
            action: 'SOLD',
            actor_id: actor.username,
            timestamp: timestamp,
            note: `Bán cho: ${actualSoldTo}, Đơn: ${actualOrderId}, Giá: ${numericPrice.toLocaleString('vi-VN')} đ`
          }
        }
      }
    );

    await this.auditService.record({
      action: 'MARK_SOLD',
      actor_id: actor.username,
      actor_username: actor.username,
      platform: platform || 'ALL',
      details: {
        count: usernames.length,
        modified_count: result.modifiedCount,
        sold_to: actualSoldTo,
        order_id: actualOrderId,
        unit_price: numericPrice
      }
    });

    return {
      modified_count: result.modifiedCount,
      order_id: actualOrderId,
      sold_to: actualSoldTo,
      unit_price: numericPrice
    };
  }

  // ----------------------------------------------------------------
  // LOOKUP BULK & DUPLICATE MANAGEMENT & BULK TAG
  // ----------------------------------------------------------------
  async lookupBulk(
    identifiers: string[],
    platform?: string,
    user: { username: string; role: string; team?: string } = { username: 'SYSTEM', role: 'VIEWER', team: 'ALL' }
  ) {
    const cleanInput = Array.from(
      new Set((identifiers || []).map(x => String(x || '').trim()).filter(Boolean))
    );
    if (cleanInput.length === 0) {
      return { found: [], not_found: [], total_requested: 0, found_count: 0, not_found_count: 0 };
    }

    const normalizedList = cleanInput.map(x => UsernameNormalizer.normalize(x)).filter(Boolean);
    const filter: any = {
      status: { $ne: 'TRASH' },
      $or: [
        { username_normalized: { $in: normalizedList } },
        { email: { $in: cleanInput } },
        { phone: { $in: cleanInput } }
      ]
    };

    if (platform && platform !== 'ALL') {
      filter.platform = platform.toUpperCase();
    }
    if (user.role !== 'OWNER' && user.role !== 'MANAGER' && user.team && user.team !== 'ALL') {
      filter['metadata.team'] = user.team;
    }

    const docs = await this.accountModel.find(filter).limit(2000).lean();
    const formatted = docs.map((acc: any) => this.formatAccount(acc, user.role));

    const matchedKeys = new Set<string>();
    for (const acc of docs as any[]) {
      if (acc.username_normalized) matchedKeys.add(acc.username_normalized);
      if (acc.username) matchedKeys.add(acc.username.toLowerCase());
      if (acc.email) matchedKeys.add(String(acc.email).toLowerCase());
      if (acc.phone) matchedKeys.add(String(acc.phone).toLowerCase());
    }

    const not_found = cleanInput.filter(item => {
      const norm = UsernameNormalizer.normalize(item);
      const lower = item.toLowerCase();
      return !matchedKeys.has(norm) && !matchedKeys.has(lower);
    });

    return {
      found: formatted,
      not_found,
      total_requested: cleanInput.length,
      found_count: formatted.length,
      not_found_count: not_found.length
    };
  }

  async bulkTag(
    usernames: string[],
    tags: string[],
    operation: 'ADD' | 'REMOVE' | 'SET' = 'ADD',
    platform?: string,
    actor: { username: string; role: string } = { username: 'SYSTEM', role: 'MANAGER' }
  ) {
    const normalized = (usernames || []).map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    const cleanTags = (tags || []).map(t => String(t || '').trim()).filter(Boolean);
    if (normalized.length === 0) return { modified_count: 0 };

    const filter: any = { username_normalized: { $in: normalized } };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    let updateDoc: any;
    if (operation === 'REMOVE') {
      updateDoc = { $pull: { tags: { $in: cleanTags } } };
    } else if (operation === 'SET') {
      updateDoc = { $set: { tags: cleanTags } };
    } else {
      updateDoc = { $addToSet: { tags: { $each: cleanTags } } };
    }

    const res = await this.accountModel.updateMany(filter, updateDoc);

    await this.auditService.record({
      action: 'BULK_TAG_ACCOUNTS',
      actor_id: actor.username,
      actor_username: actor.username,
      platform: platform || 'ALL',
      details: { count: normalized.length, modified_count: res.modifiedCount, operation, tags: cleanTags }
    });

    return { modified_count: res.modifiedCount, operation, tags: cleanTags };
  }

  async scanDuplicates(platform?: string) {
    const matchFilter: any = { status: { $ne: 'TRASH' } };
    if (platform && platform !== 'ALL') matchFilter.platform = platform.toUpperCase();

    const [exactDups, crossPlatformOverlaps, taggedDupDocs] = await Promise.all([
      // Trùng thực sự TRONG CÙNG NỀN TẢNG (platform + username_normalized)
      this.accountModel.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: { platform: '$platform', username_normalized: '$username_normalized' },
            count: { $sum: 1 },
            platforms: { $addToSet: '$platform' },
            ids: { $push: '$_id' },
            statuses: { $push: '$status' },
            username: { $first: '$username' }
          }
        },
        { $match: { count: { $gt: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 200 }
      ]),
      // Thống kê riêng tài khoản trùng tên giữa các nền tảng khác nhau (KHÔNG phải lỗi duplicate)
      this.accountModel.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: '$username_normalized',
            platforms: { $addToSet: '$platform' }
          }
        },
        { $match: { 'platforms.1': { $exists: true } } },
        { $count: 'total' }
      ]),
      this.accountModel.find({
        ...matchFilter,
        $or: [
          { username_normalized: /^dup_/i },
          { tags: 'fix_failed_duplicate' }
        ]
      })
        .select('username username_normalized platform status tags metadata createdAt')
        .limit(500)
        .lean()
    ]);

    return {
      duplicate_groups: exactDups.map(g => ({
        platform: g._id.platform,
        username: g.username,
        username_normalized: g._id.username_normalized,
        count: g.count,
        platforms: g.platforms,
        statuses: g.statuses
      })),
      isolated_duplicates: taggedDupDocs,
      total_duplicate_groups: exactDups.length,
      total_isolated_duplicates: taggedDupDocs.length,
      cross_platform_shared_usernames: crossPlatformOverlaps[0]?.total || 0
    };
  }

  async cleanDuplicates(platform?: string, actor: { username: string; role: string } = { username: 'ADMIN', role: 'OWNER' }) {
    const matchFilter: any = {
      status: { $nin: ['TRASH', 'SOLD', 'USED', 'BLACKLISTED'] },
      $or: [
        { username_normalized: /^dup_/i },
        { tags: 'fix_failed_duplicate' }
      ]
    };
    if (platform && platform !== 'ALL') matchFilter.platform = platform.toUpperCase();

    const res = await this.accountModel.updateMany(matchFilter, {
      $set: { status: 'BLACKLISTED' },
      $addToSet: { tags: 'duplicate_cleaned' },
      $push: {
        history: {
          action: 'CLEAN_DUPLICATE',
          actor_id: actor.username,
          timestamp: new Date(),
          note: 'Cô lập bản ghi trùng lặp sang BLACKLISTED'
        }
      }
    });

    await this.auditService.record({
      action: 'CLEAN_DUPLICATES',
      actor_id: actor.username,
      actor_username: actor.username,
      platform: platform || 'ALL',
      details: { cleaned_count: res.modifiedCount }
    });

    return { success: true, cleaned_count: res.modifiedCount };
  }

  // ----------------------------------------------------------------
  // CREATE SINGLE ACCOUNT (Thêm 1 tài khoản lẻ thủ công)
  // ----------------------------------------------------------------
  async createSingleAccount(payload: {
    username: string;
    platform?: string;
    password?: string;
    email?: string;
    email_password?: string;
    cookie?: string;
    token?: string;
    session_token?: string;
    machine_id?: string;
    phone?: string;
    coins?: any;
    custom_metadata?: any;
    tags?: string[];
  }, actor: { username: string; role: string; team?: string }) {
    if (!payload.username) {
      throw new BadRequestException('Tên đăng nhập không được để trống.');
    }

    const platform = payload.platform || 'SHOPEE';
    if (!PlatformRules.isValidUsername(platform, payload.username)) {
      throw new BadRequestException(`Tên đăng nhập "${payload.username}" không hợp lệ cho nền tảng ${platform}.`);
    }

    const normalized = UsernameNormalizer.normalize(payload.username);

    // Kiểm tra trùng
    const existing = await this.accountModel.findOne({ platform, username_normalized: normalized });
    if (existing) {
      throw new BadRequestException(`Tài khoản "${payload.username}" (${platform}) đã tồn tại trong kho.`);
    }

    const timestamp = new Date();
    const setFields: any = {
      username: payload.username.trim(),
      username_normalized: normalized,
      platform: platform,
      status: 'AVAILABLE',
      phone: payload.phone ? payload.phone.trim() : undefined,
      coins: payload.coins,
      email: payload.email ? payload.email.trim() : undefined,
      machine_id: payload.machine_id ? payload.machine_id.trim() : undefined,
      custom_metadata: payload.custom_metadata || {},
      tags: payload.tags || [],
      metadata: {
        source_file: 'Thủ công (Web UI)',
        source_sheet: 'Nhập lẻ',
        managed_by: actor.username,
        team: actor.team || 'ALL',
        first_scan_at: timestamp,
        last_scan_at: timestamp
      },
      raw: {
        row_number: 1,
        raw_text: `${payload.username}|${payload.password || ''}|${payload.cookie || ''}|${payload.email || ''}`
      },
      quality: {
        has_cookie: !!payload.cookie,
        has_token: !!(payload.token || payload.session_token),
        has_email: !!payload.email,
        parse_errors: []
      },
      history: [{
        action: 'CREATED_MANUALLY',
        actor_id: actor.username,
        timestamp: timestamp,
        note: `Tạo thủ công bởi ${actor.username}`
      }]
    };

    if (payload.password) setFields.password_enc = this.cryptoService.encrypt(payload.password);
    if (payload.cookie) setFields.cookie_enc = this.cryptoService.encrypt(payload.cookie);
    if (payload.token) setFields.token_enc = this.cryptoService.encrypt(payload.token);
    if (payload.session_token) setFields.session_token = this.cryptoService.encrypt(payload.session_token);
    if (payload.email_password) setFields.email_password_enc = this.cryptoService.encrypt(payload.email_password);

    const newAcc = await this.accountModel.create(setFields);

    await this.auditService.record({
      action: 'CREATE_MANUAL_ACCOUNT',
      actor_id: actor.username,
      actor_username: actor.username,
      details: { username: newAcc.username, platform: newAcc.platform }
    });

    return this.formatAccount(newAcc, actor.role);
  }

  // ----------------------------------------------------------------
  // CRM & SALES ANALYTICS
  // ----------------------------------------------------------------
  async getCrmStats() {
    const [totalSold, totalAvailable, revenueAgg, customerAgg, recentSold] = await Promise.all([
      this.accountModel.countDocuments({ status: 'SOLD' }),
      this.accountModel.countDocuments({ status: 'AVAILABLE' }),
      this.accountModel.aggregate([
        { $match: { status: 'SOLD' } },
        {
          $group: {
            _id: null,
            total_revenue: { $sum: { $ifNull: ['$consumption.unit_price', 5000] } }
          }
        }
      ]),
      this.accountModel.aggregate([
        { $match: { status: 'SOLD' } },
        {
          $group: {
            _id: { $ifNull: ['$consumption.sold_to', 'Khách Vãng Lai'] },
            total_purchased: { $sum: 1 },
            total_spend: { $sum: { $ifNull: ['$consumption.unit_price', 5000] } },
            last_purchased_at: { $max: { $ifNull: ['$consumption.sold_at', '$updatedAt'] } },
            shopee_count: { $sum: { $cond: [{ $eq: ['$platform', 'SHOPEE'] }, 1, 0] } },
            tiktok_count: { $sum: { $cond: [{ $eq: ['$platform', 'TIKTOK'] }, 1, 0] } }
          }
        },
        { $sort: { total_purchased: -1 } },
        { $limit: 20 }
      ]),
      this.accountModel.find({ status: 'SOLD' })
        .sort({ 'consumption.sold_at': -1, updatedAt: -1 })
        .limit(100)
        .select('username platform consumption createdAt updatedAt')
        .lean()
    ]);

    // Nhóm recentSold theo order_id
    const ordersMap = new Map<string, any>();
    recentSold.forEach((acc: any) => {
      const orderId = acc.consumption?.order_id || 'ORD-BAN-LE';
      const unitPrice = Number(acc.consumption?.unit_price) > 0 ? Number(acc.consumption.unit_price) : 5000;
      if (!ordersMap.has(orderId)) {
        ordersMap.set(orderId, {
          order_id: orderId,
          sold_to: acc.consumption?.sold_to || 'Khách Vãng Lai',
          sold_at: acc.consumption?.sold_at || acc.updatedAt,
          count: 0,
          unit_price: unitPrice,
          total_amount: 0,
          platform: acc.platform,
          usernames: []
        });
      }
      const order = ordersMap.get(orderId);
      order.count++;
      order.total_amount += unitPrice;
      if (order.usernames.length < 5) order.usernames.push(acc.username);
    });

    const recentOrders = Array.from(ordersMap.values()).slice(0, 20);
    const estimatedRevenue = revenueAgg[0]?.total_revenue ?? (totalSold * 5000);

    return {
      total_sold: totalSold,
      total_available: totalAvailable,
      total_customers: customerAgg.length,
      estimated_revenue: estimatedRevenue,
      top_customers: customerAgg.map(c => ({
        customer_name: c._id,
        total_accounts: c.total_purchased,
        last_purchased_at: c.last_purchased_at,
        shopee_count: c.shopee_count,
        tiktok_count: c.tiktok_count,
        estimated_spend: c.total_spend || (c.total_purchased * 5000)
      })),
      recent_orders: recentOrders
    };
  }

  async bulkMarkUsed(usernames: string[], actor: { username: string; role: string }, used_for?: string, platform?: string) {
    const normalized = usernames.map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    if (normalized.length === 0) return { modified_count: 0 };

    const filter: any = {
      username_normalized: { $in: normalized },
      status: { $nin: ['SOLD', 'TRASH'] }
    };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const result = await this.accountModel.updateMany(
      filter,
      {
        $set: { status: 'USED' },
        $push: { history: { action: 'USED', actor_id: actor.username, timestamp: new Date(), note: used_for || 'Used for workflow' } }
      }
    );

    await this.auditService.record({
      action: 'MARK_USED', actor_id: actor.username, actor_username: actor.username,
      platform: platform || 'ALL',
      details: { count: usernames.length, modified_count: result.modifiedCount, used_for }
    });

    return { modified_count: result.modifiedCount };
  }

  async bulkBlacklist(usernames: string[], actor: { username: string; role: string }, note?: string, platform?: string) {
    const normalized = usernames.map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    if (normalized.length === 0) return { modified_count: 0 };

    const filter: any = {
      username_normalized: { $in: normalized },
      status: { $nin: ['SOLD', 'TRASH'] }
    };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const result = await this.accountModel.updateMany(
      filter,
      {
        $set: { status: 'BLACKLISTED' },
        $push: { history: { action: 'BLACKLISTED', actor_id: actor.username, timestamp: new Date(), note: note || 'Bulk blacklist' } }
      }
    );

    await this.auditService.record({
      action: 'BLACKLIST', actor_id: actor.username, actor_username: actor.username,
      platform: platform || 'ALL',
      details: { count: usernames.length, modified_count: result.modifiedCount, note }
    });

    return { modified_count: result.modifiedCount };
  }

  // ----------------------------------------------------------------
  // RECYCLE BIN & SOFT DELETE
  // ----------------------------------------------------------------
  async deleteAccount(username: string, actor: { username: string; role: string }, platform?: string) {
    const normalized = UsernameNormalizer.normalize(username);
    const filter: any = { username_normalized: normalized };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const account = await this.accountModel.findOneAndUpdate(
      filter,
      {
        $set: { status: 'TRASH', deleted_at: new Date(), deleted_by: actor.username },
        $push: { history: { action: 'MOVE_TO_TRASH', actor_id: actor.username, timestamp: new Date(), note: 'Đã chuyển vào Thùng Rác' } }
      },
      { new: true }
    );
    if (!account) throw new NotFoundException(`Không tìm thấy tài khoản: ${username}`);

    await this.auditService.record({
      action: 'MOVE_TO_TRASH', actor_id: actor.username, actor_username: actor.username,
      platform: account.platform,
      details: { username: account.username, platform: account.platform }
    });

    return { success: true, message: `Đã chuyển tài khoản ${username} vào Thùng Rác` };
  }

  async bulkDelete(usernames: string[], actor: { username: string; role: string }, platform?: string) {
    const normalized = usernames.map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    if (normalized.length === 0) return { deleted_count: 0 };

    const filter: any = {
      username_normalized: { $in: normalized },
      status: { $nin: ['SOLD', 'TRASH'] }
    };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const result = await this.accountModel.updateMany(
      filter,
      {
        $set: { status: 'TRASH', deleted_at: new Date(), deleted_by: actor.username },
        $push: { history: { action: 'BULK_MOVE_TO_TRASH', actor_id: actor.username, timestamp: new Date(), note: 'Chuyển hàng loạt vào Thùng Rác' } }
      }
    );

    await this.auditService.record({
      action: 'BULK_MOVE_TO_TRASH', actor_id: actor.username, actor_username: actor.username,
      platform: platform || 'ALL',
      details: { count: usernames.length, deleted_count: result.modifiedCount }
    });

    return { deleted_count: result.modifiedCount };
  }

  async restoreFromTrash(usernames: string[], actor: { username: string; role: string }, platform?: string) {
    const normalized = usernames.map(u => UsernameNormalizer.normalize(u)).filter(Boolean);
    if (normalized.length === 0) return { restored_count: 0 };

    const filter: any = { username_normalized: { $in: normalized }, status: 'TRASH' };
    if (platform && platform !== 'ALL') filter.platform = platform.toUpperCase();

    const result = await this.accountModel.updateMany(
      filter,
      {
        $set: { status: 'AVAILABLE' },
        $unset: { deleted_at: 1, deleted_by: 1 },
        $push: { history: { action: 'RESTORE_FROM_TRASH', actor_id: actor.username, timestamp: new Date(), note: 'Khôi phục từ Thùng Rác về kho AVAILABLE' } }
      }
    );

    await this.auditService.record({
      action: 'RESTORE_FROM_TRASH', actor_id: actor.username, actor_username: actor.username,
      platform: platform || 'ALL',
      details: { count: usernames.length, restored_count: result.modifiedCount }
    });

    return { restored_count: result.modifiedCount };
  }

  async emptyTrash(actor: { username: string; role: string }) {
    const result = await this.accountModel.deleteMany({ status: 'TRASH' });

    await this.auditService.record({
      action: 'EMPTY_TRASH', actor_id: actor.username, actor_username: actor.username,
      details: { permanently_deleted_count: result.deletedCount }
    });

    return { success: true, permanently_deleted_count: result.deletedCount };
  }

  // ----------------------------------------------------------------
  // ANALYTICS SUMMARY (Zero-Discrepancy: Exclude TRASH from active inventory totals)
  // ----------------------------------------------------------------
  async getAnalyticsSummary() {
    const activeMatch = { status: { $ne: 'TRASH' } };
    const [statusStats, platformStats, healthStats, qualityStats, total, rawTotal, topBuyers] = await Promise.all([
      this.accountModel.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.accountModel.aggregate([{ $match: activeMatch }, { $group: { _id: '$platform', count: { $sum: 1 } } }]),
      this.accountModel.aggregate([{ $match: activeMatch }, { $group: { _id: '$health_status', count: { $sum: 1 } } }]),
      this.accountModel.aggregate([
        { $match: activeMatch },
        {
          $group: {
            _id: null,
            has_cookie: { $sum: { $cond: ['$quality.has_cookie', 1, 0] } },
            has_email: { $sum: { $cond: ['$quality.has_email', 1, 0] } },
            has_token: { $sum: { $cond: ['$quality.has_token', 1, 0] } },
            has_password: { $sum: { $cond: [{ $ifNull: ['$password_enc', false] }, 1, 0] } }
          }
        }
      ]),
      this.accountModel.countDocuments(activeMatch),
      this.rawAccountModel ? this.rawAccountModel.countDocuments() : Promise.resolve(0),
      this.accountModel.aggregate([
        { $match: { status: 'SOLD' } },
        {
          $group: {
            _id: { $ifNull: ['$consumption.sold_to', 'Khách Vãng Lai'] },
            count: { $sum: 1 },
            revenue: { $sum: { $ifNull: ['$consumption.unit_price', 5000] } },
            last_sold_at: { $max: { $ifNull: ['$consumption.sold_at', '$updatedAt'] } }
          }
        },
        { $sort: { count: -1 } },
        { $limit: 5 }
      ])
    ]);

    const by_status: Record<string, number> = {};
    statusStats.forEach(s => { by_status[s._id || 'UNKNOWN'] = s.count; });

    const by_platform: Record<string, number> = {};
    platformStats.forEach(p => { by_platform[p._id || 'OTHER'] = p.count; });

    const by_health: Record<string, number> = {};
    healthStats.forEach(h => { by_health[h._id || 'UNKNOWN'] = h.count; });

    const quality = qualityStats[0] || { has_cookie: 0, has_email: 0, has_token: 0, has_password: 0 };

    return {
      total,
      raw_total: rawTotal,
      available: by_status['AVAILABLE'] || 0,
      sold: by_status['SOLD'] || 0,
      used: by_status['USED'] || 0,
      blacklisted: by_status['BLACKLISTED'] || 0,
      error: by_status['ERROR'] || 0,
      trash: by_status['TRASH'] || 0,
      by_status,
      by_platform,
      platforms: by_platform,
      by_health,
      quality: {
        has_cookie: quality.has_cookie,
        has_email: quality.has_email,
        has_token: quality.has_token,
        has_password: quality.has_password
      },
      top_buyers: topBuyers.map(b => ({
        name: b._id,
        count: b.count,
        revenue: b.revenue,
        last_sold_at: b.last_sold_at
      }))
    };
  }

  // ----------------------------------------------------------------
  // INGEST RAW / API BATCH (BulkWrite + Platform Isolation + Status Protection)
  // ----------------------------------------------------------------
  async ingestAccounts(rawList: any[], actor: { username: string; role: string; team?: string }) {
    const bulkOps: any[] = [];
    const now = new Date();

    for (const item of rawList) {
      const targetPlatform = (item.platform || 'SHOPEE').toUpperCase();
      if (!item.username || !PlatformRules.isValidUsername(targetPlatform, item.username)) {
        continue;
      }

      const normalized = UsernameNormalizer.normalize(item.username);
      const password_enc = item.password ? this.cryptoService.encrypt(item.password) : undefined;
      const cookie_enc = item.cookie ? this.cryptoService.encrypt(item.cookie) : undefined;
      const token_enc = item.token ? this.cryptoService.encrypt(item.token) : undefined;
      const session_token = item.session_token ? this.cryptoService.encrypt(item.session_token) : undefined;
      const email_password_enc = item.email_password ? this.cryptoService.encrypt(item.email_password) : undefined;

      const setFields: any = {
        username: item.username,
        username_normalized: normalized,
        platform: targetPlatform,
        'metadata.team': actor.team || 'ALL',
        'metadata.managed_by': actor.username,
        'metadata.last_scan_at': now
      };

      // Chỉ set status trong $set nếu payload chỉ định hợp lệ, ngược lại để trong $setOnInsert (tránh MongoDB Code 40)
      const ALLOWED_STATUSES = ['AVAILABLE', 'SOLD', 'USED', 'ERROR', 'BLACKLISTED', 'TRASH'];
      if (item.status && ALLOWED_STATUSES.includes(String(item.status).toUpperCase())) {
        setFields.status = String(item.status).toUpperCase();
      }
      if (password_enc) setFields.password_enc = password_enc;
      if (cookie_enc) {
        setFields.cookie_enc = cookie_enc;
        setFields['quality.has_cookie'] = true;
      }
      if (token_enc) {
        setFields.token_enc = token_enc;
        setFields['quality.has_token'] = true;
      }
      if (session_token) {
        setFields.session_token = session_token;
        setFields['quality.has_token'] = true;
      }
      if (item.email) {
        setFields.email = item.email;
        setFields['quality.has_email'] = true;
      }
      if (item.recovery_email) setFields.recovery_email = item.recovery_email;
      if (email_password_enc) setFields.email_password_enc = email_password_enc;
      if (item.phone) setFields.phone = item.phone;
      if (item.coins !== undefined) setFields.coins = item.coins;
      if (item.machine_id) setFields.machine_id = item.machine_id;
      if (item.custom_metadata && typeof item.custom_metadata === 'object') {
        for (const [k, v] of Object.entries(item.custom_metadata)) {
          if (v !== undefined && v !== null && k !== 'mail_oauth2' && k !== 'check_response') {
            setFields[`custom_metadata.${k}`] = v;
          }
        }
      }
      if (item.raw) {
        setFields.raw = item.raw;
        const rawText = typeof item.raw === 'string' ? item.raw : (item.raw.raw_text || JSON.stringify(item.raw));
        if (rawText) setFields.raw_enc = this.cryptoService.encrypt(rawText);
      }

      const setOnInsertFields: any = {
        'metadata.first_scan_at': now
      };
      if (!item.status) {
        setOnInsertFields.status = 'AVAILABLE';
      }

      const updateDoc: any = {
        $set: setFields,
        $setOnInsert: setOnInsertFields
      };

      if (item.tags && item.tags.length > 0) {
        updateDoc.$addToSet = { tags: { $each: item.tags } };
      }

      bulkOps.push({
        updateOne: {
          // Bảo vệ tài khoản SOLD / USED không bị ghi đè khi nạp lại
          filter: {
            platform: targetPlatform,
            username_normalized: normalized,
            status: { $nin: ['SOLD', 'USED'] }
          },
          update: updateDoc,
          upsert: true
        }
      });
    }

    let inserted = 0;
    let updated = 0;
    if (bulkOps.length > 0) {
      try {
        const res = await this.accountModel.bulkWrite(bulkOps, { ordered: false });
        inserted = res.upsertedCount || 0;
        updated = res.modifiedCount || 0;
      } catch (bulkErr: any) {
        inserted = bulkErr.result?.nUpserted || bulkErr.result?.upsertedCount || 0;
        updated = bulkErr.result?.nModified || bulkErr.result?.modifiedCount || 0;
      }
    }

    await this.auditService.record({
      action: 'API_INGEST_ACCOUNTS',
      actor_id: actor.username,
      actor_username: actor.username,
      details: { total_requested: rawList.length, inserted, updated }
    });

    return { success: true, total_ingested: inserted + updated, inserted, updated };
  }

  // ----------------------------------------------------------------
  // FARM MATRIX: Real MongoDB aggregation by machine_id
  // ----------------------------------------------------------------
  async getFarmMachines(platform?: string) {
    const matchFilter: any = {
      status: { $ne: 'TRASH' },
      machine_id: { $nin: [null, ''] }
    };
    if (platform && platform !== 'ALL') matchFilter.platform = platform.toUpperCase();

    const groups = await this.accountModel.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: { $toUpper: { $trim: { input: '$machine_id' } } },
          total_accounts: { $sum: 1 },
          available: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
          live: { $sum: { $cond: [{ $eq: ['$health_status', 'LIVE'] }, 1, 0] } },
          sold: { $sum: { $cond: [{ $eq: ['$status', 'SOLD'] }, 1, 0] } },
          error: { $sum: { $cond: [{ $eq: ['$status', 'ERROR'] }, 1, 0] } },
          with_cookie: { $sum: { $cond: [{ $or: ['$quality.has_cookie', { $ne: [{ $ifNull: ['$cookie_enc', ''] }, ''] }] }, 1, 0] } },
          platforms: { $addToSet: '$platform' },
          last_scan_at: { $max: '$metadata.last_scan_at' }
        }
      },
      { $sort: { total_accounts: -1 } },
      { $limit: 200 }
    ]);

    return {
      total_machines: groups.length,
      total_assigned_accounts: groups.reduce((acc, g) => acc + g.total_accounts, 0),
      critical_machines: groups.filter(g => g.total_accounts > 0 && (g.error / g.total_accounts) >= 0.3).length,
      machines: groups.map(g => {
        const bannedRate = g.total_accounts > 0 ? Number(((g.error / g.total_accounts) * 100).toFixed(1)) : 0;
        const healthAlert = bannedRate >= 30 ? 'CRITICAL' : (bannedRate >= 15 ? 'WARNING' : 'HEALTHY');
        return {
          machine_id: g._id,
          total_accounts: g.total_accounts,
          available: g.available,
          live: g.live,
          sold: g.sold,
          error: g.error,
          banned_rate: bannedRate,
          health_alert: healthAlert,
          with_cookie: g.with_cookie,
          platforms: g.platforms || [],
          last_scan_at: g.last_scan_at
        };
      })
    };
  }

  // ----------------------------------------------------------------
  // BOXPHONE FARM AUTO-PROVISIONING API (ARMS-E15)
  // ----------------------------------------------------------------
  async provisionFarmMachine(
    body: {
      machine_id: string;
      quantity: number;
      platform?: string;
      only_live?: boolean;
      has_cookie?: boolean;
    },
    actor: { username: string; role: string }
  ) {
    const machineId = (body.machine_id || '').trim().toUpperCase();
    if (!machineId) throw new BadRequestException('machine_id là bắt buộc (VD: P2K1)');
    const qty = Math.floor(Number(body.quantity) || 0);
    if (qty < 1 || qty > 100) throw new BadRequestException('quantity phải từ 1 đến 100 tài khoản mỗi lần cấp phát');

    const platform = (body.platform || 'SHOPEE').toUpperCase();
    const filter: any = {
      platform,
      status: 'AVAILABLE',
      machine_id: { $in: [null, ''] }
    };
    if (body.only_live) filter.health_status = 'LIVE';
    if (body.has_cookie) {
      filter.$or = [
        { 'quality.has_cookie': true },
        { cookie_enc: { $nin: [null, ''] } },
        { shopee_cookies_enc: { $nin: [null, ''] } }
      ];
    }

    const now = new Date();
    const provisioned: any[] = [];
    for (let i = 0; i < qty; i++) {
      const assigned = await this.accountModel.findOneAndUpdate(
        filter,
        {
          $set: { machine_id: machineId },
          $push: {
            history: {
              action: 'FARM_PROVISIONED',
              actor_id: actor.username,
              timestamp: now,
              note: `Cấp phát tự động vào máy Boxphone ${machineId}`
            }
          }
        },
        { new: true, sort: { health_status: 1, updatedAt: -1 } }
      ).lean();
      if (!assigned) break;
      provisioned.push(assigned);
    }

    await this.auditService.record({
      action: 'FARM_PROVISION_MACHINE',
      actor_id: actor.username,
      actor_username: actor.username,
      platform,
      details: { machine_id: machineId, requested: qty, provisioned: provisioned.length }
    });

    return {
      machine_id: machineId,
      platform,
      requested: qty,
      provisioned: provisioned.length,
      accounts: provisioned.map(a => this.formatAccount(a, actor.role))
    };
  }

  // ----------------------------------------------------------------
  // VENDOR SETTLEMENT & REAL-TIME NET MARGIN PnL LEDGER (ARMS-E16)
  // ----------------------------------------------------------------
  async assignVendorCost(
    body: {
      source_file?: string;
      batch_id?: string;
      vendor_name: string;
      unit_cost_price: number;
      warranty_hours?: number;
      platform?: string;
    },
    actor: { username: string; role: string }
  ) {
    const vendorName = (body.vendor_name || '').trim();
    if (!vendorName) throw new BadRequestException('vendor_name là bắt buộc');
    if (!body.source_file && !body.batch_id) {
      throw new BadRequestException('Cần truyền source_file hoặc batch_id để gán giá vốn lô hàng');
    }
    const unitCost = Math.max(0, Number(body.unit_cost_price) || 0);
    const warrantyHours = Math.max(0, Number(body.warranty_hours) || 24);

    const filter: any = { status: { $ne: 'TRASH' } };
    if (body.source_file) filter['metadata.source_file'] = body.source_file.trim();
    if (body.batch_id) filter['metadata.batch_id'] = body.batch_id;
    if (body.platform && body.platform !== 'ALL') filter.platform = body.platform.toUpperCase();

    const res = await this.accountModel.updateMany(filter, {
      $set: {
        'metadata.vendor_name': vendorName,
        'metadata.cost_price': unitCost,
        'metadata.warranty_hours': warrantyHours
      }
    });

    await this.auditService.record({
      action: 'VENDOR_COST_ASSIGNED',
      actor_id: actor.username,
      actor_username: actor.username,
      platform: body.platform || 'ALL',
      details: {
        vendor_name: vendorName,
        source_file: body.source_file,
        unit_cost_price: unitCost,
        warranty_hours: warrantyHours,
        matched: res.matchedCount,
        modified: res.modifiedCount
      }
    });

    return {
      vendor_name: vendorName,
      unit_cost_price: unitCost,
      warranty_hours: warrantyHours,
      matched_accounts: res.matchedCount,
      updated_accounts: res.modifiedCount,
      total_cost_assigned: unitCost * res.matchedCount
    };
  }

  async getVendorPnLSummary(params?: { platform?: string; limit?: number }) {
    const matchFilter: any = { status: { $ne: 'TRASH' } };
    if (params?.platform && params.platform !== 'ALL') {
      matchFilter.platform = params.platform.toUpperCase();
    }
    const limit = Math.min(Math.max(Number(params?.limit) || 25, 1), 100);

    const rows = await this.accountModel.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: {
            $ifNull: [
              '$metadata.vendor_name',
              { $ifNull: ['$metadata.source_file', 'Nguồn Không Xác Định'] }
            ]
          },
          is_tagged_vendor: { $max: { $cond: [{ $ne: [{ $ifNull: ['$metadata.vendor_name', ''] }, ''] }, 1, 0] } },
          total_accounts: { $sum: 1 },
          live_count: { $sum: { $cond: [{ $eq: ['$health_status', 'LIVE'] }, 1, 0] } },
          ivs_count: { $sum: { $cond: [{ $eq: ['$health_status', 'IVS_PENDING'] }, 1, 0] } },
          available_count: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
          sold_count: { $sum: { $cond: [{ $eq: ['$status', 'SOLD'] }, 1, 0] } },
          error_claimable_count: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$health_status', 'DEAD'] }, { $eq: ['$status', 'ERROR'] }] },
                1,
                0
              ]
            }
          },
          total_cost: { $sum: { $ifNull: ['$metadata.cost_price', 0] } },
          total_revenue: {
            $sum: {
              $cond: [
                { $eq: ['$status', 'SOLD'] },
                { $ifNull: ['$consumption.unit_price', 0] },
                0
              ]
            }
          },
          estimated_claim_value: {
            $sum: {
              $cond: [
                { $eq: ['$health_status', 'DEAD'] },
                { $ifNull: ['$metadata.cost_price', 0] },
                0
              ]
            }
          },
          platforms: { $addToSet: '$platform' }
        }
      },
      { $sort: { is_tagged_vendor: -1, total_revenue: -1, total_cost: -1, total_accounts: -1 } },
      { $limit: limit }
    ]);

    const vendors = rows.map(r => {
      const netMargin = r.total_revenue - r.total_cost + r.estimated_claim_value;
      const liveRate = r.total_accounts > 0 ? Number(((r.live_count / r.total_accounts) * 100).toFixed(1)) : 0;
      const deadRate = r.total_accounts > 0 ? Number(((r.error_claimable_count / r.total_accounts) * 100).toFixed(1)) : 0;
      return {
        vendor_name: r._id,
        is_tagged_vendor: Boolean(r.is_tagged_vendor),
        platforms: r.platforms || [],
        total_accounts: r.total_accounts,
        live_count: r.live_count,
        ivs_count: r.ivs_count,
        available_count: r.available_count,
        sold_count: r.sold_count,
        error_claimable_count: r.error_claimable_count,
        live_rate: liveRate,
        dead_rate: deadRate,
        total_cost: r.total_cost,
        total_revenue: r.total_revenue,
        estimated_claim_value: r.estimated_claim_value,
        net_margin: netMargin
      };
    });

    const totals = vendors.reduce(
      (acc, v) => {
        acc.total_accounts += v.total_accounts;
        acc.total_sold += v.sold_count;
        acc.total_cost += v.total_cost;
        acc.total_revenue += v.total_revenue;
        acc.total_claim_value += v.estimated_claim_value;
        acc.total_net_margin += v.net_margin;
        return acc;
      },
      { total_accounts: 0, total_sold: 0, total_cost: 0, total_revenue: 0, total_claim_value: 0, total_net_margin: 0 }
    );

    return {
      vendor_count: vendors.length,
      totals,
      vendors
    };
  }

  // ----------------------------------------------------------------
  // ECOSYSTEM V2.5 OVERVIEW TELEMETRY (Shopee, Outlook Vault, TikTok, FB, Mail, Integrity)
  // ----------------------------------------------------------------
  async getEcosystemOverview() {
    const activeMatch = { status: { $ne: 'TRASH' } };
    const db = this.accountModel.db;

    const [
      shopeeAgg,
      tiktokAgg,
      facebookAgg,
      mailAgg,
      totalHotmails,
      oauthTokensTotal,
      tokensActive,
      tokensExpired,
      ivsReadyWithToken,
      shopeeWithCookie,
      tiktokWithCookie,
      corruptedActive,
      quarantinedJunk,
      mergedDuplicates
    ] = await Promise.all([
      this.accountModel.aggregate([
        { $match: { ...activeMatch, platform: 'SHOPEE' } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            available: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
            live: { $sum: { $cond: [{ $eq: ['$health_status', 'LIVE'] }, 1, 0] } },
            ivs_pending: { $sum: { $cond: [{ $eq: ['$health_status', 'IVS_PENDING'] }, 1, 0] } },
            soft_dead: { $sum: { $cond: [{ $eq: ['$health_status', 'SOFT_DEAD'] }, 1, 0] } },
            dead: { $sum: { $cond: [{ $eq: ['$health_status', 'DEAD'] }, 1, 0] } },
            unknown: { $sum: { $cond: [{ $in: ['$health_status', ['UNKNOWN', null]] }, 1, 0] } }
          }
        }
      ]),
      this.accountModel.aggregate([
        { $match: { ...activeMatch, platform: 'TIKTOK' } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            available: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
            live: { $sum: { $cond: [{ $eq: ['$health_status', 'LIVE'] }, 1, 0] } },
            dead: { $sum: { $cond: [{ $eq: ['$health_status', 'DEAD'] }, 1, 0] } }
          }
        }
      ]),
      this.accountModel.aggregate([
        { $match: { ...activeMatch, platform: 'FACEBOOK' } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            available: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } }
          }
        }
      ]),
      this.accountModel.aggregate([
        { $match: { ...activeMatch, platform: 'MAIL' } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            available: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
            dead: { $sum: { $cond: [{ $eq: ['$health_status', 'DEAD'] }, 1, 0] } }
          }
        }
      ]),
      this.accountModel.countDocuments({
        ...activeMatch,
        email: { $regex: /@(hotmail|outlook|live)\./i }
      }),
      this.accountModel.countDocuments({
        ...activeMatch,
        'custom_metadata.mail_oauth2.refresh_token': { $exists: true, $nin: [null, ''] }
      }),
      this.accountModel.countDocuments({
        ...activeMatch,
        mail_health_status: 'TOKEN_ACTIVE'
      }),
      this.accountModel.countDocuments({
        ...activeMatch,
        mail_health_status: 'TOKEN_EXPIRED'
      }),
      this.accountModel.countDocuments({
        platform: 'SHOPEE',
        health_status: 'IVS_PENDING',
        status: { $nin: ['SOLD', 'USED', 'TRASH'] },
        'custom_metadata.mail_oauth2.refresh_token': { $exists: true, $nin: [null, ''] }
      }),
      this.accountModel.countDocuments({
        ...activeMatch,
        platform: 'SHOPEE',
        $or: [{ 'quality.has_cookie': true }, { cookie_enc: { $nin: [null, ''] } }, { shopee_cookies_enc: { $nin: [null, ''] } }]
      }),
      this.accountModel.countDocuments({
        ...activeMatch,
        platform: 'TIKTOK',
        $or: [{ 'quality.has_cookie': true }, { cookie_enc: { $nin: [null, ''] } }]
      }),
      this.accountModel.countDocuments(PlatformRules.getCorruptedMongoFilter('ALL', false)),
      db.collection('quarantine_junk_accounts').countDocuments({}).catch(() => 0),
      db.collection('quarantine_merged_duplicates').countDocuments({}).catch(() => 0)
    ]);

    const sp = shopeeAgg[0] || { total: 0, available: 0, live: 0, ivs_pending: 0, soft_dead: 0, dead: 0, unknown: 0 };
    const tt = tiktokAgg[0] || { total: 0, available: 0, live: 0, dead: 0 };
    const fb = facebookAgg[0] || { total: 0, available: 0 };
    const ml = mailAgg[0] || { total: 0, available: 0, dead: 0 };

    return {
      ecosystem_version: '4.0.0',
      database: db.name,
      shopee: {
        total: sp.total,
        available: sp.available,
        live: sp.live,
        ivs_pending: sp.ivs_pending,
        soft_dead: sp.soft_dead,
        dead: sp.dead,
        unknown: sp.unknown,
        with_cookie: shopeeWithCookie
      },
      mail_vault: {
        total_hotmails: totalHotmails,
        oauth2_tokens_total: oauthTokensTotal,
        tokens_active: tokensActive,
        tokens_expired: tokensExpired,
        ivs_ready_to_unlock_with_token: ivsReadyWithToken,
        pending_harvest: Math.max(0, totalHotmails - oauthTokensTotal)
      },
      tiktok: {
        total: tt.total,
        available: tt.available,
        live: tt.live,
        dead: tt.dead,
        unknown: Math.max(0, tt.total - tt.live - tt.dead),
        with_cookie: tiktokWithCookie
      },
      facebook: {
        total: fb.total,
        available: fb.available
      },
      mail: {
        total: ml.total,
        available: ml.available,
        dead: ml.dead
      },
      integrity: {
        corrupted_active: corruptedActive,
        quarantined_junk: quarantinedJunk,
        merged_duplicates: mergedDuplicates
      }
    };
  }

  // ----------------------------------------------------------------
  // MAIL VAULT API (ARMS-E11/E14: For batch_mail_harvest & mmo-automation-suite)
  // ----------------------------------------------------------------
  async getMailVaultPending(params: { target?: string; limit?: number }, user: { role: string }) {
    const target = (params.target || 'ivs_pending').toLowerCase();
    const limit = Math.min(Math.max(Number(params.limit) || 20, 1), 200);

    const query: any = {
      status: { $nin: ['SOLD', 'USED', 'TRASH'] },
      email: { $regex: /@(hotmail|outlook|live)\./i }
    };

    if (target === 'ivs_with_token') {
      query.platform = 'SHOPEE';
      query.health_status = 'IVS_PENDING';
      query['custom_metadata.mail_oauth2.refresh_token'] = { $exists: true, $nin: [null, ''] };
    } else if (target === 'all_hotmails') {
      query['custom_metadata.mail_oauth2.refresh_token'] = { $exists: false };
    } else {
      query.platform = 'SHOPEE';
      query.health_status = 'IVS_PENDING';
      query['custom_metadata.mail_oauth2.refresh_token'] = { $exists: false };
    }

    const [total_pending, docs] = await Promise.all([
      this.accountModel.countDocuments(query),
      this.accountModel.find(query).limit(limit).lean()
    ]);

    return {
      target,
      total_pending,
      returned: docs.length,
      accounts: docs.map(d => this.formatAccount(d, user.role))
    };
  }

  async reportMailVaultToken(
    body: {
      username: string;
      platform?: string;
      refresh_token?: string;
      scope?: string;
      recovery_email?: string;
      mail_health_status?: string;
      unlocked_live?: boolean;
      fresh_cookies?: string;
    },
    actor: { username: string; role: string }
  ) {
    if (!body.username) {
      throw new BadRequestException('username là bắt buộc');
    }
    const normalized = UsernameNormalizer.normalize(body.username);
    const filter: any = {
      username_normalized: normalized,
      status: { $nin: ['SOLD', 'USED'] }
    };
    if (body.platform) {
      filter.platform = body.platform.toUpperCase();
    }

    const now = new Date();
    const setFields: any = {};

    if (body.refresh_token) {
      setFields['custom_metadata.mail_oauth2'] = {
        refresh_token: body.refresh_token,
        scope: body.scope || 'offline_access https://graph.microsoft.com/Mail.Read',
        harvested_at: now.toISOString(),
        reported_by: actor.username
      };
      setFields.mail_health_status = body.mail_health_status || 'TOKEN_ACTIVE';
    } else if (body.mail_health_status) {
      setFields.mail_health_status = body.mail_health_status;
    }

    if (body.recovery_email) {
      setFields.recovery_email = body.recovery_email.trim();
    }

    if (body.unlocked_live) {
      setFields.health_status = 'LIVE';
      setFields.status = 'AVAILABLE';
      setFields.data_layer = 'CORE';
      setFields.legacy_unverified = false;
      setFields.health_checked_at = now;
      if (body.fresh_cookies) {
        const encCk = this.cryptoService.encrypt(body.fresh_cookies);
        setFields.cookie_enc = encCk;
        setFields.shopee_cookies_enc = encCk;
        setFields['quality.has_cookie'] = true;
      }
    }

    const res = await this.accountModel.updateOne(filter, {
      $set: setFields,
      $push: {
        history: {
          action: body.unlocked_live ? 'MAIL_VAULT_IVS_UNLOCKED' : 'MAIL_VAULT_TOKEN_UPDATE',
          actor_id: actor.username,
          timestamp: now,
          note: `mail_health=${setFields.mail_health_status || 'N/A'}`
        }
      }
    });

    return {
      updated: res.modifiedCount > 0,
      matched: res.matchedCount,
      protected_skip: res.matchedCount === 0
    };
  }

  // ----------------------------------------------------------------
  // ATOMIC EXCHANGE AUTO-FULFILLMENT API (ARMS-E19 — Zero Double-Spend)
  // ----------------------------------------------------------------
  async fulfillExchangeOrder(
    body: {
      platform?: string;
      quantity: number;
      sold_to: string;
      order_id?: string;
      unit_price?: number;
      only_live?: boolean;
      has_cookie?: boolean;
      min_coins?: number;
      tags?: string[];
    },
    actor: { username: string; role: string }
  ) {
    const qty = Math.floor(Number(body.quantity) || 0);
    if (qty < 1 || qty > 500) {
      throw new BadRequestException('quantity phải từ 1 đến 500 tài khoản mỗi lệnh khớp');
    }
    const soldTo = (body.sold_to || '').trim();
    if (!soldTo) {
      throw new BadRequestException('sold_to (khách hàng / kênh bán) là bắt buộc');
    }

    const platform = (body.platform || 'SHOPEE').toUpperCase();
    const orderId = (body.order_id || `ORD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`).trim();
    const unitPrice = Math.max(0, Number(body.unit_price) || 0);

    const baseFilter: any = {
      platform,
      status: 'AVAILABLE'
    };
    if (body.only_live) baseFilter.health_status = 'LIVE';
    if (body.has_cookie) {
      baseFilter.$or = [
        { 'quality.has_cookie': true },
        { cookie_enc: { $nin: [null, ''] } },
        { shopee_cookies_enc: { $nin: [null, ''] } }
      ];
    }
    if (typeof body.min_coins === 'number' && body.min_coins > 0) {
      baseFilter.coins = { $gte: body.min_coins };
    }
    if (Array.isArray(body.tags) && body.tags.length > 0) {
      baseFilter.tags = { $all: body.tags };
    }

    const now = new Date();
    const fulfilledDocs: any[] = [];

    // Atomic per-document claim via findOneAndUpdate guarantees ZERO double-spend under concurrent orders
    for (let i = 0; i < qty; i++) {
      const claimed = await this.accountModel.findOneAndUpdate(
        baseFilter,
        {
          $set: {
            status: 'SOLD',
            consumption: {
              sold_to: soldTo,
              order_id: orderId,
              unit_price: unitPrice,
              sold_at: now,
              sold_by: actor.username
            }
          },
          $push: {
            history: {
              action: 'EXCHANGE_AUTO_FULFILL',
              actor_id: actor.username,
              timestamp: now,
              note: `Khớp lệnh ${orderId} cho ${soldTo} (giá ${unitPrice})`
            }
          }
        },
        {
          new: true,
          sort: { coins: -1, updatedAt: -1 }
        }
      ).lean();

      if (!claimed) break;
      fulfilledDocs.push(claimed);
    }

    await this.auditService.record({
      action: 'EXCHANGE_FULFILL_ORDER',
      actor_id: actor.username,
      actor_username: actor.username,
      platform,
      details: {
        order_id: orderId,
        sold_to: soldTo,
        requested: qty,
        fulfilled: fulfilledDocs.length,
        unit_price: unitPrice,
        total_amount: unitPrice * fulfilledDocs.length
      }
    });

    return {
      order_id: orderId,
      platform,
      sold_to: soldTo,
      requested: qty,
      fulfilled: fulfilledDocs.length,
      unit_price: unitPrice,
      total_amount: unitPrice * fulfilledDocs.length,
      fulfilled_at: now.toISOString(),
      accounts: fulfilledDocs.map(d => this.formatAccount(d, actor.role))
    };
  }

  // ----------------------------------------------------------------
  // FORMAT ACCOUNT DTO FOR CLIENT
  // ----------------------------------------------------------------
  private formatAccount(account: any, role: string) {
    const canViewSecrets = role === 'OWNER' || role === 'MANAGER' || role === 'MEMBER';

    const password = canViewSecrets ? this.safeDecrypt(account.password_enc) : '';
    const cookie = canViewSecrets ? this.safeDecrypt(account.cookie_enc) : '';
    const token = canViewSecrets ? this.safeDecrypt(account.token_enc) : '';
    const email_password = canViewSecrets ? this.safeDecrypt(account.email_password_enc) : '';
    const session_token = canViewSecrets
      ? (this.safeDecrypt(account.session_token) || account.session_token || '')
      : '';

    return {
      _id: account._id,
      username: account.username,
      platform: account.platform,
      data_layer: account.data_layer || 'CORE',
      legacy_unverified: !!account.legacy_unverified,
      machine_id: account.machine_id,
      phone: account.phone || '',
      coins: account.coins,
      email: account.email,
      recovery_email: account.recovery_email || account.custom_metadata?.recovery_email || '',
      mail_health_status: account.mail_health_status || '',
      status: account.status,
      health_status: account.health_status,
      health_checked_at: account.health_checked_at || null,
      quality: account.quality || {},
      metadata: account.metadata || {},
      custom_metadata: account.custom_metadata || {},
      consumption: account.consumption || null,
      sales_metadata: account.consumption || null,
      raw: canViewSecrets ? (account.raw || null) : null,
      tags: account.tags || [],
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      password,
      cookie,
      token,
      session_token,
      email_password
    };
  }
}
