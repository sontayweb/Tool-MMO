'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Server,
  Smartphone,
  RefreshCw,
  Usb,
  CheckCircle2,
  Info,
  Database,
  Cookie,
} from 'lucide-react';
import { api } from '../../lib/api';

interface FarmMachineStat {
  machine_id: string;
  total_accounts: number;
  available: number;
  live: number;
  sold: number;
  error: number;
  with_cookie: number;
  platforms: string[];
  last_scan_at?: string;
}

interface FarmMatrixViewProps {
  onPushToBrowser?: (machineCode: string) => void;
}

export const FarmMatrixView: React.FC<FarmMatrixViewProps> = ({ onPushToBrowser }) => {
  const [loading, setLoading] = useState(true);
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [machines, setMachines] = useState<FarmMachineStat[]>([]);
  const [totalAssigned, setTotalAssigned] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadMachines = useCallback(async (platform = platformFilter) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getFarmMachines(platform);
      setMachines(res?.machines || []);
      setTotalAssigned(res?.total_assigned_accounts || 0);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải thống kê dàn máy từ MongoDB');
    } finally {
      setLoading(false);
    }
  }, [platformFilter]);

  useEffect(() => {
    loadMachines(platformFilter);
  }, [platformFilter, loadMachines]);

  return (
    <div className="space-y-5 animate-fadeIn pb-12">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 flex-wrap">
          <Server className="w-4 h-4 text-purple-500" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
            Ma Trận Dàn Máy Boxphone & Machine ID (Dữ Liệu Thực MongoDB)
          </span>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-mono">
            {machines.length} máy · {totalAssigned.toLocaleString('vi-VN')} tài khoản
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px]">
            {['ALL', 'SHOPEE', 'TIKTOK', 'FACEBOOK'].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPlatformFilter(p)}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  platformFilter === p
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {p === 'ALL' ? 'Tất cả' : p}
              </button>
            ))}
          </div>

          <button
            onClick={() => loadMachines(platformFilter)}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-500 text-white shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm Mới</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Real Machine Matrix Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="app-card rounded-2xl p-4 border border-[var(--border-subtle)] animate-pulse h-36" />
          ))}
        </div>
      ) : machines.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {machines.map((m) => (
            <div
              key={m.machine_id}
              className="app-card rounded-2xl p-4 border border-[var(--border-subtle)] hover:border-purple-500/40 transition-all space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold font-mono text-title truncate">{m.machine_id}</div>
                    <div className="text-[10px] text-desc">{(m.platforms || []).join(' · ')}</div>
                  </div>
                </div>
                <span className="text-xs font-mono font-black text-purple-400">
                  {m.total_accounts.toLocaleString('vi-VN')}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex justify-between">
                  <span className="text-emerald-400">Avail</span>
                  <span className="font-bold text-title">{m.available}</span>
                </div>
                <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex justify-between">
                  <span className="text-cyan-400">Sold</span>
                  <span className="font-bold text-title">{m.sold}</span>
                </div>
                <div className="p-2 rounded-lg bg-teal-500/10 border border-teal-500/20 flex justify-between items-center">
                  <span className="text-teal-400 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />Live</span>
                  <span className="font-bold text-title">{m.live}</span>
                </div>
                <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 flex justify-between items-center">
                  <span className="text-amber-400 flex items-center gap-1"><Cookie className="w-3 h-3" />CK</span>
                  <span className="font-bold text-title">{m.with_cookie}</span>
                </div>
              </div>

              {onPushToBrowser && (
                <button
                  type="button"
                  onClick={() => onPushToBrowser(m.machine_id)}
                  className="w-full py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-title transition-colors"
                >
                  Lọc Tài Khoản Máy Này
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="app-card rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-8 text-center space-y-4">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-500">
            <Database className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Chưa có tài khoản nào được gán Mã Máy (machine_id)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Khi nạp file Boxphone / Google Drive có cột mã máy (VD: <code className="font-mono">F02</code>, <code className="font-mono">P2K1</code>, <code className="font-mono">BOX 1</code>), ma trận dàn máy sẽ tự động tổng hợp trực tiếp từ MongoDB.
            </p>
          </div>
        </div>
      )}

      {/* Honest ADB Notice */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 flex items-start gap-3 text-xs">
        <Usb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
        <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
          <strong className="text-slate-800 dark:text-slate-200">Lưu ý kết nối USB/ADB phần cứng:</strong> Giao diện web hiển thị ma trận dàn máy thật từ MongoDB (<code className="font-mono">machine_id</code>). Việc điều khiển ADB trực tiếp qua cổng <code className="font-mono">127.0.0.1:5037</code> yêu cầu ADB Bridge Agent cài đặt trên máy chủ cắm cáp USB.
        </div>
      </div>
    </div>
  );
};
