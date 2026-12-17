'use client';

import React, { useState } from 'react';
import { Search, RefreshCw, Copy } from 'lucide-react';
import { api } from '../../lib/api';

interface LookupWorkspaceViewProps {
  onViewDetail: (acc: any) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const LookupWorkspaceView: React.FC<LookupWorkspaceViewProps> = ({
  onViewDetail,
  showToast,
}) => {
  const [lookupText, setLookupText] = useState('');
  const [lookupResults, setLookupResults] = useState<any[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const usernames = lookupText
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean);

    if (usernames.length === 0) return;
    setLookupLoading(true);
    try {
      const res = await api.lookupBulk(usernames);
      const foundItems = (res.found || res.results || []).map((item: any) => ({ ...item, found: true }));
      const notFoundItems = (res.not_found || []).map((u: string) => ({ username: u, found: false }));
      setLookupResults([...foundItems, ...notFoundItems]);
      showToast(`Đã tra cứu xong: tìm thấy ${foundItems.length}/${usernames.length} tài khoản`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi tra cứu', 'error');
    } finally {
      setLookupLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="app-card rounded-2xl p-6 space-y-4 border border-[var(--border-subtle)]">
        <h3 className="font-bold text-sm text-title flex items-center gap-2">
          <Search className="w-4 h-4 text-emerald-400" />
          <span>Tra Cứu Nhanh Danh Sách Tài Khoản</span>
        </h3>
        <p className="text-xs text-desc">
          Dán danh sách username (mỗi dòng một tài khoản) để kiểm tra tồn kho, trạng thái bán và mật khẩu.
        </p>

        <form onSubmit={handleLookup} className="space-y-4">
          <textarea
            rows={6}
            value={lookupText}
            onChange={(e) => setLookupText(e.target.value)}
            placeholder={`shopee_acc_01\nshopee_acc_02\ntiktok_acc_03`}
            className="w-full bg-[var(--bg-input)] text-title text-xs rounded-xl p-4 border border-[var(--border-subtle)] focus:outline-none focus:border-purple-500 font-mono"
          />

          <div className="flex justify-between items-center">
            <span className="text-xs text-desc">
              Đã nhập: {lookupText.split('\n').filter((u) => u.trim()).length} dòng
            </span>
            <button
              type="submit"
              disabled={lookupLoading || !lookupText.trim()}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg transition-all flex items-center gap-2"
            >
              {lookupLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>Tra Cứu Ngay</span>
            </button>
          </div>
        </form>
      </div>

      {lookupResults.length > 0 && (
        <div className="app-card rounded-2xl p-6 space-y-4 border border-[var(--border-subtle)]">
          <h3 className="font-bold text-sm text-title">Kết Quả Tra Cứu ({lookupResults.length})</h3>
          <div className="divide-y divide-[var(--border-subtle)] max-h-96 overflow-y-auto">
            {lookupResults.map((r, idx) => (
              <div key={idx} className="py-3 flex items-center justify-between gap-4">
                <div className="font-mono text-xs">
                  <span className="font-bold text-title">{r.username}</span>
                  {r.found ? (
                    <span className="ml-2 text-desc">({r.platform || 'UNKNOWN'})</span>
                  ) : (
                    <span className="ml-2 text-rose-400 font-bold">Chưa có trong kho</span>
                  )}
                </div>
                {r.found && (
                  <div className="flex items-center gap-2 shrink-0">
                    {r.health_status && r.health_status !== 'UNKNOWN' && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                          r.health_status === 'LIVE'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : r.health_status === 'IVS_PENDING'
                            ? 'bg-orange-500/20 text-orange-400'
                            : 'bg-rose-500/20 text-rose-400'
                        }`}
                      >
                        {r.health_status}
                      </span>
                    )}
                    <span className="text-[10px] px-2 py-0.5 rounded font-bold bg-purple-500/20 text-purple-300">
                      {r.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(`${r.username}|${r.password || ''}`);
                        showToast(`Đã sao chép ${r.username}|*** vào bộ nhớ tạm!`, 'success');
                      }}
                      className="px-2 py-1 rounded-lg bg-[var(--bg-input)] hover:bg-emerald-500/15 text-[11px] font-semibold text-emerald-400 border border-[var(--border-subtle)] flex items-center gap-1 transition-colors"
                      title="Sao chép nhanh định dạng user|pass"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                    <button onClick={() => onViewDetail(r)} className="text-xs font-semibold text-purple-400 hover:underline">
                      Chi tiết
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
