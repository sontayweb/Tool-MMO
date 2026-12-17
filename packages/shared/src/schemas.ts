import { Schema, Document, Types } from 'mongoose';

// Account Types & Schema
export type AccountStatus = "AVAILABLE" | "SOLD" | "USED" | "ERROR" | "BLACKLISTED" | "TRASH";

export interface IAccountHistory {
  action: string;
  actor_id: string;
  timestamp: Date;
  note?: string;
  batch_id?: Types.ObjectId;
  diff?: any;
}

export interface IAccount extends Document {
  platform?: "SHOPEE" | "TIKTOK" | "FACEBOOK" | "MAIL" | "OTHER";
  username: string;
  username_normalized: string;
  password_enc?: string;
  cookie_enc?: string;
  token_enc?: string;
  session_token?: string;
  machine_id?: string;
  phone?: string;
  coins?: string | number;
  email?: string;
  email_password_enc?: string;
  recovery_email?: string;
  mail_health_status?: string;
  custom_metadata?: Record<string, any>;
  raw?: {
    values?: any;
    row_number?: number;
    row_hash?: string;
    raw_text?: string;
  };
  metadata: {
    source_file?: string;
    source_url?: string;
    source_sheet?: string;
    source_tab_label?: string;
    managed_by?: string;
    team?: string;
    vendor_name?: string;
    cost_price?: number;
    warranty_hours?: number;
    notes?: string;
    batch_id?: Types.ObjectId;
    first_scan_at: Date;
    last_scan_at: Date;
  };
  data_layer?: "RAW" | "CORE";
  legacy_unverified?: boolean;
  origin_batch_id?: Types.ObjectId;
  raw_source_ids?: Types.ObjectId[];
  promoted_at?: Date;
  raw_enc?: string;
  shopee_cookies_enc?: string;
  status: AccountStatus;
  deleted_at?: Date;
  deleted_by?: string;
  health_status?: "UNKNOWN" | "LIVE" | "SOFT_DEAD" | "DEAD" | "IVS_PENDING";
  health_checked_at?: Date;
  source_system?: string;
  source_job_id?: string;
  shopee_cookies?: {
    SPC_ST?: string;
    SPC_EC?: string;
    SPC_F?: string;
    SPC_U?: string;
  };
  consumption?: {
    sold_to?: string;
    sold_at?: Date;
    order_id?: string;
    unit_price?: number;
    exported_at?: Date;
    exported_by?: string;
    note?: string;
  };
  quality?: {
    has_cookie: boolean;
    has_token: boolean;
    has_email: boolean;
    parse_errors: string[];
    last_check_at?: Date;
    last_check_result?: string;
  };
  tags: string[];
  history: IAccountHistory[];
  createdAt: Date;
  updatedAt: Date;
}

export const AccountHistorySchema = new Schema<IAccountHistory>({
  action: { type: String, required: true },
  actor_id: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
  note: { type: String },
  batch_id: { type: Schema.Types.ObjectId, ref: 'ScanBatch' },
  diff: { type: Schema.Types.Mixed }
}, { _id: false });

export const AccountSchema = new Schema<IAccount>(
  {
    platform: {
      type: String,
      enum: ["SHOPEE", "TIKTOK", "FACEBOOK", "MAIL", "OTHER"],
      default: "SHOPEE",
      index: true
    },
    username: { type: String, required: true },
    username_normalized: { type: String, required: true },
    password_enc: { type: String },
    cookie_enc: { type: String },
    token_enc: { type: String },
    session_token: { type: String },
    machine_id: { type: String, index: true },
    phone: { type: String, index: true },
    coins: { type: Schema.Types.Mixed },
    email: { type: String },
    email_password_enc: { type: String },
    recovery_email: { type: String },
    mail_health_status: { type: String, index: true },
    custom_metadata: { type: Schema.Types.Mixed },
    raw: {
      values: { type: Schema.Types.Mixed },
      row_number: Number,
      row_hash: String,
      raw_text: String
    },
    metadata: {
      source_file: String,
      source_url: String,
      source_sheet: String,
      source_tab_label: String,
      managed_by: String,
      team: { type: String, default: "ALL", index: true },
      vendor_name: { type: String, index: true },
      cost_price: { type: Number, default: 0 },
      warranty_hours: { type: Number, default: 24 },
      notes: String,
      batch_id: { type: Schema.Types.ObjectId, ref: 'ScanBatch' },
      first_scan_at: { type: Date, default: Date.now },
      last_scan_at: { type: Date, default: Date.now, index: true }
    },
    data_layer: { type: String, enum: ["RAW", "CORE"], default: "CORE", index: true },
    legacy_unverified: { type: Boolean, default: false, index: true },
    origin_batch_id: { type: Schema.Types.ObjectId, ref: 'ScanBatch' },
    raw_source_ids: [{ type: Schema.Types.ObjectId, ref: 'RawAccount' }],
    promoted_at: Date,
    raw_enc: String,
    shopee_cookies_enc: String,
    status: {
      type: String,
      enum: ["AVAILABLE", "SOLD", "USED", "ERROR", "BLACKLISTED", "TRASH"],
      default: "AVAILABLE",
      index: true
    },
    deleted_at: { type: Date, index: true },
    deleted_by: { type: String },
    health_status: {
      type: String,
      enum: ["UNKNOWN", "LIVE", "SOFT_DEAD", "DEAD", "IVS_PENDING"],
      default: "UNKNOWN",
      index: true
    },
    health_checked_at: Date,
    source_system: { type: String, index: true },
    source_job_id: String,
    shopee_cookies: {
      SPC_ST: String,
      SPC_EC: String,
      SPC_F: String,
      SPC_U: String
    },
    consumption: {
      sold_to: String,
      sold_at: Date,
      order_id: String,
      unit_price: Number,
      exported_at: Date,
      exported_by: String,
      note: String
    },
    quality: {
      has_cookie: { type: Boolean, default: false },
      has_token: { type: Boolean, default: false },
      has_email: { type: Boolean, default: false },
      parse_errors: [String],
      last_check_at: Date,
      last_check_result: String
    },
    tags: [String],
    history: [AccountHistorySchema]
  },
  { timestamps: true }
);


AccountSchema.index({ platform: 1, username_normalized: 1 }, { unique: true });
AccountSchema.index({ platform: 1, status: 1, "metadata.team": 1, createdAt: -1 });
AccountSchema.index({ platform: 1, status: 1, health_status: 1 });
AccountSchema.index({ status: 1, "consumption.sold_at": -1 });
AccountSchema.index({ createdAt: -1 });
AccountSchema.index({ status: 1, "metadata.last_scan_at": -1 });
AccountSchema.index({ "metadata.source_sheet": 1, status: 1 });
AccountSchema.index({ "metadata.source_file": 1, status: 1 });
AccountSchema.index({ "metadata.batch_id": 1 });
AccountSchema.index({ email: 1 }, { sparse: true });
AccountSchema.index({ username: 1 });
AccountSchema.index(
  {
    username: "text",
    email: "text",
    "metadata.source_file": "text",
    "metadata.source_sheet": "text"
  },
  {
    name: "account_text_search_idx",
    weights: { username: 10, email: 5, "metadata.source_file": 3, "metadata.source_sheet": 1 }
  }
);


// ScanBatch Types & Schema
export type ScanBatchStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";

export interface IScanBatchSheet {
  name: string;
  total: number;
  valid: number;
  new: number;
  duplicate: number;
  error: number;
}

export interface IScanBatchRowError {
  sheet: string;
  row_number: number;
  raw_line: string;
  reason: string;
}

export interface IScanBatch extends Document {
  status: ScanBatchStatus;
  platform?: string;
  file_name: string;
  file_size?: number;
  sheets: IScanBatchSheet[];
  total_rows: number;
  valid_rows: number;
  new_accounts: number;
  duplicate_accounts: number;
  error_rows: number;
  row_errors: IScanBatchRowError[];
  managed_by?: string;
  vendor_name?: string;
  unit_cost_price?: number;
  warranty_hours?: number;
  total_cost?: number;
  callback_url?: string;
  spreadsheet_id?: string;
  started_at: Date;
  completed_at?: Date;
  error_message?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const ScanBatchSheetSchema = new Schema<IScanBatchSheet>({
  name: { type: String, required: true },
  total: { type: Number, default: 0 },
  valid: { type: Number, default: 0 },
  new: { type: Number, default: 0 },
  duplicate: { type: Number, default: 0 },
  error: { type: Number, default: 0 }
}, { _id: false });

export const ScanBatchRowErrorSchema = new Schema<IScanBatchRowError>({
  sheet: { type: String, required: true },
  row_number: { type: Number, required: true },
  raw_line: { type: String },
  reason: { type: String, required: true }
}, { _id: false });

export const ScanBatchSchema = new Schema<IScanBatch>(
  {
    status: {
      type: String,
      enum: ["PENDING", "RUNNING", "COMPLETED", "FAILED"],
      default: "PENDING",
      index: true
    },
    platform: { type: String, default: "SHOPEE", index: true },
    file_name: { type: String, required: true },
    file_size: Number,
    sheets: [ScanBatchSheetSchema],
    total_rows: { type: Number, default: 0 },
    valid_rows: { type: Number, default: 0 },
    new_accounts: { type: Number, default: 0 },
    duplicate_accounts: { type: Number, default: 0 },
    error_rows: { type: Number, default: 0 },
    row_errors: [ScanBatchRowErrorSchema],
    managed_by: String,
    vendor_name: { type: String, index: true },
    unit_cost_price: { type: Number, default: 0 },
    warranty_hours: { type: Number, default: 24 },
    total_cost: { type: Number, default: 0 },
    callback_url: String,
    spreadsheet_id: String,
    started_at: { type: Date, default: Date.now },
    completed_at: Date,
    error_message: String
  },
  { timestamps: true }
);
ScanBatchSchema.index({ createdAt: -1 });


// ExportJob Types & Schema
export type ExportJobStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";

export interface IExportJob extends Document {
  status: ExportJobStatus;
  template_name?: string;
  template_format?: string;
  file_format: "TXT" | "CSV" | "XLSX";
  filters: any;
  mark_as_used_after_export: boolean;
  total_rows: number;
  file_path?: string;
  download_url?: string;
  expires_at?: Date;
  managed_by?: string;
  error_message?: string;
  started_at: Date;
  completed_at?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const ExportJobSchema = new Schema<IExportJob>(
  {
    status: {
      type: String,
      enum: ["PENDING", "RUNNING", "COMPLETED", "FAILED"],
      default: "PENDING",
      index: true
    },
    template_name: String,
    template_format: String,
    file_format: { type: String, enum: ["TXT", "CSV", "XLSX"], required: true },
    filters: { type: Schema.Types.Mixed },
    mark_as_used_after_export: { type: Boolean, default: false },
    total_rows: { type: Number, default: 0 },
    file_path: String,
    download_url: String,
    expires_at: Date,
    managed_by: String,
    error_message: String,
    started_at: { type: Date, default: Date.now },
    completed_at: Date
  },
  { timestamps: true }
);
ExportJobSchema.index({ createdAt: -1 });


// AuditLog Types & Schema
export interface IAuditLog extends Document {
  action: string;
  actor_id: string;
  actor_username?: string;
  platform?: string;
  ip_address?: string;
  timestamp: Date;
  target_type?: string;
  target_id?: string;
  details?: any;
  createdAt: Date;
  updatedAt: Date;
}

export const AuditLogSchema = new Schema<IAuditLog>(
  {
    action: { type: String, required: true, index: true },
    actor_id: { type: String, required: true, index: true },
    actor_username: String,
    platform: { type: String, index: true },
    ip_address: String,
    timestamp: { type: Date, default: Date.now, index: true },
    target_type: String,
    target_id: String,
    details: Schema.Types.Mixed
  },
  { timestamps: true }
);

// User Types & Schema (Multi-Team & RBAC)
export interface IUser extends Document {
  username: string;
  password_hash: string;
  role: 'OWNER' | 'MANAGER' | 'MEMBER' | 'VIEWER' | 'AUDITOR';
  team: string; // 'ALL' or specific team like 'TEAM_HA_NOI'
  display_name?: string;
  status: 'ACTIVE' | 'DISABLED';
  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = new Schema<IUser>(
  {
    username: { type: String, required: true, unique: true },
    password_hash: { type: String, required: true },
    role: { 
      type: String, 
      enum: ['OWNER', 'MANAGER', 'MEMBER', 'VIEWER', 'AUDITOR'], 
      default: 'MEMBER',
      index: true
    },
    team: { type: String, default: 'ALL', index: true },
    display_name: { type: String },
    status: { type: String, enum: ['ACTIVE', 'DISABLED'], default: 'ACTIVE', index: true }
  },
  { timestamps: true }
);

// ═══════════════════════════════════════════════════════════════════════════
// ARMS V2 ENTERPRISE MEDALLION SCHEMAS (raw_accounts, checker_sessions, worker_heartbeats)
// ═══════════════════════════════════════════════════════════════════════════

export type RawAccountPipelineStatus =
  | "PENDING_CHECK"
  | "CHECKING"
  | "LIVE_READY"
  | "PROMOTED"
  | "ERROR_CLAIM"
  | "DUPLICATE_IN_CORE"
  | "DUPLICATE_SOLD_IN_CORE"
  | "INVALID_TRASH";

export interface IRawAccount extends Document {
  batch_id?: Types.ObjectId;
  platform: "SHOPEE" | "TIKTOK" | "FACEBOOK" | "MAIL" | "OTHER";
  username: string;
  username_normalized: string;
  password_enc?: string;
  cookie_enc?: string;
  token_enc?: string;
  session_token_enc?: string;
  email?: string;
  email_password_enc?: string;
  phone?: string;
  machine_id?: string;
  coins?: number;
  raw_enc?: string;
  row_hash: string;
  source: {
    channel?: "LOCAL_TXT" | "UPLOAD" | "GDRIVE" | "API";
    file_name?: string;
    sheet_name?: string;
    row_number?: number;
    vendor_name?: string;
    team?: string;
  };
  pipeline_status: RawAccountPipelineStatus;
  lease?: {
    session_id?: string;
    worker_id?: string;
    leased_at?: Date;
    expires_at?: Date;
  };
  retry_count: number;
  check_result?: {
    status?: string;
    error_code?: number;
    error_msg?: string;
    checked_at?: Date;
    latency_ms?: number;
    raw_response?: any;
  };
  core_account_id?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const RawAccountSchema = new Schema<IRawAccount>(
  {
    batch_id: { type: Schema.Types.ObjectId, ref: "ScanBatch", index: true },
    platform: {
      type: String,
      enum: ["SHOPEE", "TIKTOK", "FACEBOOK", "MAIL", "OTHER"],
      default: "SHOPEE",
      index: true
    },
    username: { type: String, required: true },
    username_normalized: { type: String, required: true, index: true },
    password_enc: String,
    cookie_enc: String,
    token_enc: String,
    session_token_enc: String,
    email: String,
    email_password_enc: String,
    phone: String,
    machine_id: String,
    coins: { type: Number, default: 0 },
    raw_enc: String,
    row_hash: { type: String, required: true },
    source: {
      channel: { type: String, enum: ["LOCAL_TXT", "UPLOAD", "GDRIVE", "API"], default: "LOCAL_TXT" },
      file_name: String,
      sheet_name: String,
      row_number: Number,
      vendor_name: String,
      team: { type: String, default: "ALL" }
    },
    pipeline_status: {
      type: String,
      enum: [
        "PENDING_CHECK",
        "CHECKING",
        "LIVE_READY",
        "PROMOTED",
        "ERROR_CLAIM",
        "DUPLICATE_IN_CORE",
        "DUPLICATE_SOLD_IN_CORE",
        "INVALID_TRASH"
      ],
      default: "PENDING_CHECK",
      index: true
    },
    lease: {
      session_id: String,
      worker_id: String,
      leased_at: Date,
      expires_at: Date
    },
    retry_count: { type: Number, default: 0 },
    check_result: {
      status: String,
      error_code: Number,
      error_msg: String,
      checked_at: Date,
      latency_ms: Number,
      raw_response: Schema.Types.Mixed
    },
    core_account_id: { type: Schema.Types.ObjectId, ref: "Account" }
  },
  { timestamps: true, collection: "raw_accounts" }
);

RawAccountSchema.index({ batch_id: 1, row_hash: 1 });
RawAccountSchema.index({ pipeline_status: 1, platform: 1, "lease.expires_at": 1, createdAt: 1 });
RawAccountSchema.index({ platform: 1, username_normalized: 1 });
RawAccountSchema.index({ "source.team": 1, pipeline_status: 1, createdAt: -1 });

export interface ICheckerSession extends Document {
  session_code: string;
  target_layer: "RAW" | "CORE";
  mode: string;
  filter: any;
  target_usernames?: string[];
  status: "IDLE" | "RUNNING" | "PAUSED" | "STOPPED" | "COMPLETED";
  total: number;
  checked: number;
  live_count: number;
  error_count: number;
  banned_count: number;
  wrong_pass_count: number;
  ivs_count: number;
  retry_count: number;
  promoted_count: number;
  duplicate_core_count: number;
  total_coins: number;
  started_at: Date;
  completed_at?: Date;
  owner_username?: string;
  recent_results: any[];
  createdAt: Date;
  updatedAt: Date;
}

export const CheckerSessionSchema = new Schema<ICheckerSession>(
  {
    session_code: { type: String, required: true, unique: true },
    target_layer: { type: String, enum: ["RAW", "CORE"], default: "CORE" },
    mode: { type: String, default: "UNVERIFIED" },
    filter: { type: Schema.Types.Mixed, default: {} },
    target_usernames: [String],
    status: {
      type: String,
      enum: ["IDLE", "RUNNING", "PAUSED", "STOPPED", "COMPLETED"],
      default: "IDLE",
      index: true
    },
    total: { type: Number, default: 0 },
    checked: { type: Number, default: 0 },
    live_count: { type: Number, default: 0 },
    error_count: { type: Number, default: 0 },
    banned_count: { type: Number, default: 0 },
    wrong_pass_count: { type: Number, default: 0 },
    ivs_count: { type: Number, default: 0 },
    retry_count: { type: Number, default: 0 },
    promoted_count: { type: Number, default: 0 },
    duplicate_core_count: { type: Number, default: 0 },
    total_coins: { type: Number, default: 0 },
    started_at: { type: Date, default: Date.now },
    completed_at: Date,
    owner_username: String,
    recent_results: { type: Schema.Types.Mixed, default: [] }
  },
  { timestamps: true, collection: "checker_sessions" }
);

export interface IWorkerHeartbeat extends Document {
  worker_id: string;
  worker_name: string;
  active_threads: number;
  delay?: number;
  last_seen_at: Date;
}

export const WorkerHeartbeatSchema = new Schema<IWorkerHeartbeat>(
  {
    worker_id: { type: String, required: true, unique: true },
    worker_name: { type: String, required: true },
    active_threads: { type: Number, default: 1 },
    delay: { type: Number, default: 0.5 },
    last_seen_at: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true, collection: "worker_heartbeats" }
);


