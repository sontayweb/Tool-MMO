const BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('arms_token');
}

export function setToken(token: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('arms_token', token);
  }
}

export function removeToken() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('arms_token');
  }
}

export function getRole(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('arms_role');
}

export function setRole(role: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('arms_role', role);
  }
}

export function removeRole() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('arms_role');
  }
}

export function getTeam(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('arms_team');
}

export function setTeam(team: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('arms_team', team);
  }
}

export function removeTeam() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('arms_team');
  }
}

export function getDisplayName(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('arms_display_name');
}

export function setDisplayName(name: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('arms_display_name', name);
  }
}

export function removeDisplayName() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('arms_display_name');
  }
}

async function request(path: string, options: RequestInit = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/login')) {
      removeToken();
      removeRole();
      removeTeam();
      removeDisplayName();
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    }

    let errorMsg = 'Đã xảy ra lỗi hệ thống';
    try {
      const data = await response.json();
      errorMsg = data.message || errorMsg;
    } catch {}
    throw new Error(errorMsg);
  }

  return response.json();
}

async function downloadBlob(path: string, fallbackFilename: string, options: RequestInit = {}) {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> || {}),
  };

  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    let errorMsg = 'Không thể tải tệp tin';
    try {
      const data = await response.json();
      errorMsg = data.message || errorMsg;
    } catch {}
    throw new Error(errorMsg);
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

export const api = {
  baseUrl: BASE_URL,

  // Generic HTTP helpers
  async get(path: string, params?: Record<string, any>) {
    let url = path;
    if (params) {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          q.append(k, String(v));
        }
      });
      const qs = q.toString();
      if (qs) url += (url.includes('?') ? '&' : '?') + qs;
    }
    return request(url);
  },

  async post(path: string, body?: any) {
    return request(path, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  async patch(path: string, body?: any) {
    return request(path, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  async delete(path: string) {
    return request(path, {
      method: 'DELETE',
    });
  },

  // Auth
  async login(username: string, password: string) {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (res.access_token) {
      setToken(res.access_token);
      setRole(res.user?.role || res.role);
      setTeam(res.user?.team || 'ALL');
      setDisplayName(res.user?.display_name || username);
    }
    return res;
  },

  async me() {
    return request('/auth/me');
  },

  // Users & Teams Management
  async getUsers() {
    return request('/users');
  },

  async createUser(payload: {
    username: string;
    password: string;
    role: string;
    team: string;
    display_name?: string;
  }) {
    return request('/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateUser(id: string, payload: {
    password?: string;
    role?: string;
    team?: string;
    display_name?: string;
    status?: string;
  }) {
    return request(`/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteUser(id: string) {
    return request(`/users/${id}`, {
      method: 'DELETE',
    });
  },

  async getTeams() {
    return request('/users/teams/list');
  },

  // Accounts
  async getSanitationStats() {
    return request('/accounts/sanitation/stats');
  },

  async cleanSanitationAccounts(category: string, action: 'DELETE' | 'BLACKLIST' | 'AUTO_FIX' | 'HARD_DELETE' | 'RESTORE') {
    return request('/accounts/sanitation/clean', {
      method: 'POST',
      body: JSON.stringify({ category, action }),
    });
  },

  async getAccounts(params: {
    page?: number;
    limit?: number;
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
    has_cookie?: string;
    has_email?: string;
    has_password?: string;
    has_token?: string;
    data_quality?: string;
    tags?: string;
  }) {
    const query = new URLSearchParams();
    if (params.page && params.limit) {
      const skip = (params.page - 1) * params.limit;
      query.append('skip', skip.toString());
      query.append('limit', params.limit.toString());
    }
    Object.entries(params).forEach(([key, val]) => {
      if (key !== 'page' && key !== 'limit' && val !== undefined && val !== '' && val !== 'ALL') {
        query.append(key, val.toString());
      }
    });
    return request(`/accounts?${query.toString()}`);
  },

  async exportAccountsExcel(params: {
    platform?: string;
    status?: string;
    health_status?: string;
    only_live?: string;
    limit?: number;
    machine_id?: string;
    source_file?: string;
    managed_by?: string;
    team?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    has_cookie?: string;
    has_email?: string;
    has_password?: string;
    has_token?: string;
    data_quality?: string;
    tags?: string;
  }) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== '' && val !== 'ALL') {
        query.append(key, val.toString());
      }
    });

    const filename = `Kho_Tai_Khoan_${params.platform || 'ALL'}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    await downloadBlob(`/accounts/export/excel?${query.toString()}`, filename);
  },

  async markSold(usernames: string[], soldTo: string, note?: string, unitPrice?: number, orderId?: string, platform?: string) {
    return request('/accounts/bulk-sold', {
      method: 'POST',
      body: JSON.stringify({ usernames, sold_to: soldTo, note, unit_price: unitPrice, order_id: orderId, platform }),
    });
  },

  async markUsed(usernames: string[], note?: string, platform?: string) {
    return request('/accounts/bulk-used', {
      method: 'POST',
      body: JSON.stringify({ usernames, used_for: note, platform }),
    });
  },

  async blacklist(usernames: string[], reason: string, platform?: string) {
    return request('/accounts/bulk-blacklist', {
      method: 'POST',
      body: JSON.stringify({ usernames, note: reason, platform }),
    });
  },

  async deleteAccounts(usernames: string[], platform?: string) {
    return request('/accounts/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ usernames, platform }),
    });
  },

  async restoreAccountsFromTrash(usernames: string[], platform?: string) {
    return request('/accounts/trash/restore', {
      method: 'POST',
      body: JSON.stringify({ usernames, platform }),
    });
  },

  async emptyTrash() {
    return request('/accounts/trash/empty', {
      method: 'POST',
    });
  },

  async scanDuplicates() {
    return request('/accounts/duplicates/scan');
  },

  async cleanDuplicates() {
    return request('/accounts/duplicates/clean', {
      method: 'POST',
    });
  },

  async getAnalytics() {
    return request('/accounts/analytics');
  },

  // DWH Backup & Disaster Recovery
  async createBackup(note?: string) {
    return request('/backup/create', {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  async getBackups() {
    return request('/backup/list');
  },

  async restoreBackup(fileName: string) {
    return request(`/backup/restore/${fileName}`, {
      method: 'POST',
    });
  },

  async deleteBackup(fileName: string) {
    return request(`/backup/${fileName}`, {
      method: 'DELETE',
    });
  },

  getBackupDownloadUrl(fileName: string) {
    const token = getToken();
    return `${BASE_URL}/backup/download/${fileName}${token ? `?token=${token}` : ''}`;
  },

  async downloadBackup(fileName: string) {
    return downloadBlob(`/backup/download/${fileName}`, fileName);
  },

  async downloadExport(jobId: string, format = 'txt') {
    const ext = String(format).toLowerCase().startsWith('txt') ? 'txt' : 'xlsx';
    return downloadBlob(`/exports/${jobId}/download`, `ARMS_Export_${jobId}.${ext}`);
  },

  async exportClaimReport(params: { session_id?: string; usernames?: string[]; format?: 'EXCEL' | 'TXT' }) {
    const format = params.format || 'EXCEL';
    const ext = format === 'TXT' ? 'txt' : 'xlsx';
    const filename = `khieu_nai_shopee_${params.session_id || Date.now()}.${ext}`;
    return downloadBlob('/accounts/checker/export-claim', filename, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  // Local Collected .TXT Importer (136 files)
  async getLocalTxtFiles() {
    return request('/scan/local-txt');
  },

  async ingestLocalTxt(params: {
    folder?: 'ALL' | 'shopee' | 'tiktok' | 'chua_gan_nhan';
    mode?: 'preview' | 'commit';
    target_layer?: 'RAW_ONLY' | 'RAW_AND_CORE';
  }) {
    return request('/scan/local-txt/ingest', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async getRawAccounts(params?: { platform?: string; pipeline_status?: string; search?: string; limit?: number; skip?: number }) {
    const q = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') q.set(k, String(v));
      });
    }
    const qs = q.toString();
    return request(`/scan/raw-accounts${qs ? `?${qs}` : ''}`);
  },

  // DWH External Tool API Keys
  async getApiKeys() {
    return request('/api-keys');
  },

  async createApiKey(name: string, scopes?: string[], expiresInDays?: number) {
    return request('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes, expires_in_days: expiresInDays }),
    });
  },

  async revokeApiKey(id: string) {
    return request(`/api-keys/${id}`, {
      method: 'DELETE',
    });
  },

  // Scan Engine
  async getBatches() {
    return request('/scan/batches');
  },

  async getBatch(id: string) {
    return request(`/scan/batches/${id}`);
  },

  async uploadScan(file: File) {
    const formData = new FormData();
    formData.append('file', file);

    const token = getToken();
    const headers: Record<string, string> = {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    const response = await fetch(`${BASE_URL}/scan/upload`, {
      method: 'POST',
      headers,
      body: formData,
    });

    if (!response.ok) {
      let errorMsg = 'Lỗi upload tệp tin';
      try {
        const data = await response.json();
        errorMsg = data.message || errorMsg;
      } catch {}
      throw new Error(errorMsg);
    }

    return response.json();
  },

  // Stats & Dashboard
  async getStats() {
    return request('/accounts/stats');
  },

  async getEcosystemOverview() {
    return request('/accounts/ecosystem/overview');
  },

  async getVendorPnL(platform?: string, limit = 15) {
    const q = new URLSearchParams();
    if (platform && platform !== 'ALL') q.set('platform', platform);
    q.set('limit', String(limit));
    return request(`/accounts/pnl/vendors?${q.toString()}`);
  },

  async assignVendorCost(payload: {
    source_file?: string;
    batch_id?: string;
    vendor_name: string;
    unit_cost_price: number;
    warranty_hours?: number;
    platform?: string;
  }) {
    return request('/accounts/pnl/assign-cost', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async provisionFarmMachine(payload: {
    machine_id: string;
    quantity: number;
    platform?: string;
    only_live?: boolean;
    has_cookie?: boolean;
  }) {
    return request('/accounts/farm/provision', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getBackupSecurityStatus() {
    return request('/backup/security-status');
  },

  async getMailVaultPending(target: 'ivs_pending' | 'ivs_with_token' | 'all_hotmails' = 'ivs_pending', limit = 20) {
    return request(`/accounts/mail-vault/pending?target=${encodeURIComponent(target)}&limit=${limit}`);
  },

  async fulfillExchangeOrder(payload: {
    platform?: string;
    quantity: number;
    sold_to: string;
    order_id?: string;
    unit_price?: number;
    only_live?: boolean;
    has_cookie?: boolean;
    min_coins?: number;
  }) {
    return request('/accounts/exchange/fulfill-order', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getFarmMachines(platform?: string) {
    const qs = platform && platform !== 'ALL' ? `?platform=${encodeURIComponent(platform)}` : '';
    return request(`/accounts/farm/machines${qs}`);
  },

  // Lookup Bulk (Paste list)
  async lookupBulk(usernames: string[], platform?: string) {
    return request('/accounts/lookup-bulk', {
      method: 'POST',
      body: JSON.stringify({ usernames, platform }),
    });
  },

  async getAccount(username: string, platform?: string) {
    const qs = platform && platform !== 'ALL' ? `?platform=${encodeURIComponent(platform)}` : '';
    return request(`/accounts/${encodeURIComponent(username)}${qs}`);
  },

  async bulkTag(usernames: string[], tags: string[], operation: 'ADD' | 'REMOVE' | 'SET' = 'ADD', platform?: string) {
    return request('/accounts/bulk-tag', {
      method: 'POST',
      body: JSON.stringify({ usernames, tags, operation, platform }),
    });
  },

  async autoFixAccounts(usernames: string[], platform?: string) {
    return request('/accounts/auto-fix', {
      method: 'POST',
      body: JSON.stringify({ usernames, platform }),
    });
  },

  // Upload Offline File (Preview / Commit)
  async uploadOffline(file: File, mode: 'preview' | 'commit' = 'preview', platform = 'SHOPEE') {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mode', mode);
    formData.append('platform', platform);

    const token = getToken();
    const headers: Record<string, string> = {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    const response = await fetch(`${BASE_URL}/scan/upload-offline`, {
      method: 'POST',
      headers,
      body: formData,
    });

    if (!response.ok) {
      let errorMsg = 'Lỗi upload tệp tin offline';
      try {
        const data = await response.json();
        errorMsg = data.message || errorMsg;
      } catch {}
      throw new Error(errorMsg);
    }

    return response.json();
  },

  // Exports
  async getExports() {
    return request('/exports');
  },

  async getExport(id: string) {
    return request(`/exports/${id}`);
  },

  async createExport(filter: any, format: string, columns?: string[], markAsUsed?: boolean) {
    return request('/exports', {
      method: 'POST',
      body: JSON.stringify({ filter, format, columns, mark_as_used_after_export: markAsUsed }),
    });
  },

  getDownloadUrl(jobId: string) {
    return `${BASE_URL}/exports/${jobId}/download`;
  },

  // Centralized System Logs
  async getSystemLogs(params?: number | { limit?: number; action?: string; actor?: string; platform?: string; date_from?: string; date_to?: string; search?: string; category?: string; level?: string }) {
    if (typeof params === 'number') {
      return request(`/audit-logs/system-logs?limit=${params}`);
    }
    const q = new URLSearchParams();
    const p = params || {};
    if (p.limit) q.set('limit', String(p.limit));
    if (p.action && p.action !== 'ALL') q.set('action', p.action);
    if (p.actor) q.set('actor', p.actor);
    if (p.platform && p.platform !== 'ALL') q.set('platform', p.platform);
    if (p.date_from) q.set('date_from', p.date_from);
    if (p.date_to) q.set('date_to', p.date_to);
    if (p.search) q.set('search', p.search);
    if (p.category && p.category !== 'ALL') q.set('category', p.category);
    if (p.level && p.level !== 'ALL') q.set('level', p.level);
    const qs = q.toString();
    return request(`/audit-logs/system-logs${qs ? `?${qs}` : ''}`);
  },

  // Shopee Drive Automated Ingress
  async getShopeeDriveStatus() {
    return request('/integrations/shopee-drive/status');
  },

  async startShopeeDriveSync(options?: { create_snapshot?: boolean }) {
    return request('/integrations/shopee-drive/sync-now', {
      method: 'POST',
      body: options ? JSON.stringify(options) : undefined,
    });
  },

  async getShopeeDriveAuthUrl() {
    return request('/integrations/shopee-drive/auth-url');
  },

  async saveShopeeDriveSettings(settings: { auto_sync_enabled?: boolean; sync_interval_minutes?: number }) {
    return request('/integrations/shopee-drive/settings', {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  },

  // Backward compatibility alias
  async getGoogleDriveStatus() {
    return this.getShopeeDriveStatus();
  },

  async startGoogleDriveSync(options?: { create_snapshot?: boolean }) {
    return this.startShopeeDriveSync(options);
  },

  async getGoogleDriveAuthUrl() {
    return this.getShopeeDriveAuthUrl();
  },

  async saveGoogleDriveSettings(settings: { auto_sync_enabled?: boolean; sync_interval_minutes?: number }) {
    return this.saveShopeeDriveSettings(settings);
  },

  // Dedicated TikTok Drive Ingress
  async getTikTokDriveStatus() {
    return request('/integrations/tiktok-drive/status');
  },

  async startTikTokDriveSync() {
    return request('/integrations/tiktok-drive/sync-now', {
      method: 'POST',
    });
  }
};
