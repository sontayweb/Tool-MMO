'use client';

import React, { useState, useEffect } from 'react';
import { Database, Search, RefreshCw, Trash2, CheckCircle, UploadCloud } from 'lucide-react';
import { api } from '../../lib/api';

interface ImportWorkspaceViewProps {
  onRefreshDashboard: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  openConfirm: (cfg: any) => void;
}

export const ImportWorkspaceView: React.FC<ImportWorkspaceViewProps> = ({
  onRefreshDashboard,
  showToast,
  openConfirm,
}) => {
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPlatform, setImportPlatform] = useState<'AUTO' | 'SHOPEE' | 'TIKTOK' | 'FACEBOOK' | 'MAIL'>('AUTO');
  const [importLoading, setImportLoading] = useState(false);
  const [importPreviewData, setImportPreviewData] = useState<any>(null);
  const [dupScanLoading, setDupScanLoading] = useState(false);
  const [dupScanResult, setDupScanResult] = useState<any>(null);

  const [localTxtInfo, setLocalTxtInfo] = useState<any>(null);
  const [localTxtFolder, setLocalTxtFolder] = useState<'ALL' | 'shopee' | 'tiktok' | 'chua_gan_nhan'>('ALL');
  const [localTxtLoading, setLocalTxtLoading] = useState(false);
  const [localTxtPreview, setLocalTxtPreview] = useState<any>(null);

  useEffect(() => {
    api.getLocalTxtFiles().then(setLocalTxtInfo).catch(() => {});
  }, []);

  const handlePreviewLocalTxt = async () => {
    setLocalTxtLoading(true);
    try {
      const res = await api.ingestLocalTxt({
        folder: localTxtFolder,
        mode: 'preview',
        target_layer: 'RAW_AND_CORE',
      });
      setLocalTxtPreview(res);
      showToast(`Đã phân tích ${res.files_scanned} file .txt: ${res.unique_valid_accounts} tài khoản hợp lệ!`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi phân tích kho file .txt', 'error');
    } finally {
      setLocalTxtLoading(false);
    }
  };

  const handleCommitLocalTxt = () => {
    openConfirm({
      isOpen: true,
      title: 'Nạp Kho 136 File .TXT Vào Hệ Thống (RAW & CORE)',
      message:
        'Hệ thống sẽ nạp toàn bộ tài khoản hợp lệ từ data/collected_accounts_txt vào tầng RAW và CORE, mã hóa AES-256 và bảo vệ tuyệt đối tài khoản SOLD/USED.',
      confirmText: 'Nạp Toàn Bộ Ngay',
      variant: 'success',
      onConfirm: async () => {
        setLocalTxtLoading(true);
        try {
          const res = await api.ingestLocalTxt({
            folder: localTxtFolder,
            mode: 'commit',
            target_layer: 'RAW_AND_CORE',
          });
          showToast(
            `Hoàn tất nạp ${res.files_scanned} file .txt! Tầng RAW: +${res.raw_layer?.inserted || 0}; Kho Chính: +${res.core_layer?.inserted || 0} mới, ${res.core_layer?.updated || 0} cập nhật.`,
            'success'
          );
          setLocalTxtPreview(null);
          openConfirm({ isOpen: false });
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi nạp kho file .txt', 'error');
        } finally {
          setLocalTxtLoading(false);
        }
      },
    });
  };

  const handleUploadPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    setImportLoading(true);
    try {
      const res = await api.uploadOffline(importFile, 'preview', importPlatform);
      setImportPreviewData(res);
      const totalParsed = res.summary?.total_parsed ?? res.total_parsed ?? 0;
      showToast(`Đã phân tích xong tệp tin: tìm thấy ${totalParsed} dòng dữ liệu`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi phân tích tệp tin', 'error');
    } finally {
      setImportLoading(false);
    }
  };

  const handleCommitImport = () => {
    if (!importFile) return;
    const totalParsed = importPreviewData?.summary?.total_parsed ?? importPreviewData?.total_parsed ?? 0;
    openConfirm({
      isOpen: true,
      title: 'Xác nhận Nhập Kho Chính Thức',
      message: `Hệ thống sẽ nạp toàn bộ ${totalParsed} tài khoản vào kho tổng MongoDB (${importPlatform}), tự động chuẩn hóa và mã hóa AES-256.`,
      confirmText: 'Nhập Kho Ngay',
      variant: 'success',
      onConfirm: async () => {
        setImportLoading(true);
        try {
          const res = await api.uploadOffline(importFile, 'commit', importPlatform);
          const inserted = res.details?.inserted ?? res.inserted ?? 0;
          const updated = res.details?.updated ?? res.updated ?? 0;
          showToast(`Nhập kho thành công! Thêm mới: ${inserted}, Cập nhật: ${updated}`, 'success');
          setImportPreviewData(null);
          setImportFile(null);
          openConfirm({ isOpen: false });
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi nhập kho', 'error');
        } finally {
          setImportLoading(false);
        }
      },
    });
  };

  const handleScanDuplicates = async () => {
    setDupScanLoading(true);
    try {
      const res = await api.scanDuplicates();
      const dupCount = (res.total_duplicate_groups || 0) + (res.total_isolated_duplicates || 0);
      setDupScanResult({ ...res, duplicate_groups_count: dupCount });
      showToast(`Quét xong! Tìm thấy ${dupCount} bản ghi/nhóm trùng lặp`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi quét trùng', 'error');
    } finally {
      setDupScanLoading(false);
    }
  };

  const handleCleanDuplicates = () => {
    openConfirm({
      isOpen: true,
      title: 'Tự động gộp & Làm sạch nick trùng lặp',
      message: 'Hệ thống sẽ giữ lại bản ghi có đầy đủ Cookie/Token mới nhất và dọn dẹp các bản ghi rác thừa.',
      confirmText: 'Làm sạch ngay',
      variant: 'warning',
      onConfirm: async () => {
        try {
          const res = await api.cleanDuplicates();
          showToast(`Đã làm sạch thành công: cô lập ${res.cleaned_count || 0} bản ghi trùng`, 'success');
          setDupScanResult(null);
          openConfirm({ isOpen: false });
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi làm sạch trùng', 'error');
        }
      },
    });
  };

  return (
    <div className="space-y-4 animate-fadeIn pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
            Nền Tảng Đích:
          </span>
          <div className="flex flex-wrap gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
            {([
              { value: 'AUTO', label: '✨ Tự Nhận Diện' },
              { value: 'SHOPEE', label: '🟠 Shopee' },
              { value: 'TIKTOK', label: '🎵 TikTok' },
              { value: 'FACEBOOK', label: '🔵 Facebook' },
              { value: 'MAIL', label: '✉️ Mail' },
            ] as const).map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setImportPlatform(value);
                  setImportPreviewData(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  importPlatform === value
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleScanDuplicates}
            disabled={dupScanLoading}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all flex items-center gap-1.5 shadow-sm"
          >
            {dupScanLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-500" /> : <Search className="w-3.5 h-3.5" />}
            <span>Quét Trùng Lặp Kho</span>
          </button>
          {dupScanResult?.duplicate_groups_count > 0 && (
            <button
              onClick={handleCleanDuplicates}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white shadow-sm transition-all flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Làm Sạch {dupScanResult.duplicate_groups_count} Nhóm Trùng</span>
            </button>
          )}
        </div>
      </div>

      {localTxtInfo?.exists && (
        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-2">
                <Database className="w-4 h-4" />
                <span>
                  Kho File .TXT Đã Gom Trên Máy Tính ({localTxtInfo.total_files} files · {localTxtInfo.total_lines?.toLocaleString()} dòng)
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                Thư mục: <code className="font-mono text-amber-600 dark:text-amber-300">data/collected_accounts_txt</code> (Shopee:{' '}
                {localTxtInfo.by_folder?.shopee?.files || 0} · TikTok: {localTxtInfo.by_folder?.tiktok?.files || 0} · Chưa gắn nhãn:{' '}
                {localTxtInfo.by_folder?.chua_gan_nhan?.files || 0})
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={localTxtFolder}
                onChange={(e) => setLocalTxtFolder(e.target.value as any)}
                className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                <option value="ALL">Tất cả ({localTxtInfo.total_files} file)</option>
                <option value="shopee">Thư mục Shopee ({localTxtInfo.by_folder?.shopee?.files || 0} file)</option>
                <option value="tiktok">Thư mục TikTok ({localTxtInfo.by_folder?.tiktok?.files || 0} file)</option>
                <option value="chua_gan_nhan">Chưa gắn nhãn ({localTxtInfo.by_folder?.chua_gan_nhan?.files || 0} file)</option>
              </select>
              <button
                type="button"
                onClick={handlePreviewLocalTxt}
                disabled={localTxtLoading}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-white flex items-center gap-1.5"
              >
                {localTxtLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Phân Tích Kho .TXT</span>
              </button>
              <button
                type="button"
                onClick={handleCommitLocalTxt}
                disabled={localTxtLoading}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1.5 shadow-sm"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>Nạp Vào Kho (RAW &amp; CORE)</span>
              </button>
            </div>
          </div>

          {localTxtPreview && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-amber-500/20 text-xs">
              <div className="p-2.5 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">Số File Quét</div>
                <div className="text-sm font-bold font-mono text-title">{localTxtPreview.files_scanned} files</div>
              </div>
              <div className="p-2.5 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">Tổng Dòng Đọc</div>
                <div className="text-sm font-bold font-mono text-title">{localTxtPreview.total_lines_read?.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                <div className="text-[10px] text-emerald-400">Nick Hợp Lệ (Đã Khử Trùng)</div>
                <div className="text-sm font-bold font-mono text-emerald-400">{localTxtPreview.unique_valid_accounts?.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30">
                <div className="text-[10px] text-rose-400">Dòng Rác / Tiêu Đề Bỏ Qua</div>
                <div className="text-sm font-bold font-mono text-rose-400">{localTxtPreview.invalid_lines?.toLocaleString()}</div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm space-y-4">
        <form onSubmit={handleUploadPreview} className="space-y-4">
          <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500 rounded-xl p-6 text-center transition-all bg-slate-50/50 dark:bg-slate-950/40">
            <input
              type="file"
              accept=".txt,.xlsx,.xls,.csv"
              onChange={(e) => setImportFile(e.target.files?.[0] || null)}
              className="hidden"
              id="offline-file-input"
            />
            <label htmlFor="offline-file-input" className="cursor-pointer space-y-2 block">
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 mx-auto">
                <UploadCloud className="w-5 h-5" />
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                {importFile ? (
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                    ✓ {importFile.name} ({(importFile.size / 1024).toFixed(1)} KB)
                  </span>
                ) : (
                  'Bấm để chọn tệp tin hoặc kéo thả tệp vào đây'
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                Định dạng hỗ trợ: TXT (User|Pass|Mail|Cookie...), Excel .xlsx (Shopee, TikTok, Facebook, Mail)
              </div>
            </label>
          </div>

          <div className="flex justify-between items-center pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Mục tiêu nạp: <strong className="text-slate-800 dark:text-slate-200">{importPlatform}</strong> · Chuẩn hóa tự động và mã hóa AES-256
            </span>
            <button
              type="submit"
              disabled={!importFile || importLoading}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:hover:bg-slate-100 dark:text-slate-900 shadow-sm transition-all flex items-center gap-2 disabled:opacity-40"
            >
              {importLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>Xem Trước Dữ Liệu (Preview)</span>
            </button>
          </div>
        </form>
      </div>

      {importPreviewData && (() => {
        const s = importPreviewData.summary || {};
        const totalParsed = s.total_parsed ?? importPreviewData.total_parsed ?? 0;
        const newCount = s.new_count ?? 0;
        const updateCount = s.update_available_count ?? 0;
        const protectedCount = (s.alert_sold_count ?? 0) + (s.alert_used_count ?? 0) + (s.alert_blacklisted_count ?? 0);
        const invalidCount = s.invalid_count ?? 0;
        return (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm space-y-4 animate-fadeIn">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h4 className="font-bold text-xs text-slate-900 dark:text-slate-100">
                  Kết Quả Phân Tích: {totalParsed.toLocaleString()} Dòng Dữ Liệu
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Kiểm tra phân loại và bảo vệ kho trước khi nạp chính thức vào MongoDB.
                </p>
              </div>
              <button
                onClick={handleCommitImport}
                disabled={importLoading}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-all flex items-center gap-1.5"
              >
                {importLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                <span>Xác Nhận Nạp Kho Ngay</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Tổng Phân Tích</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">{totalParsed.toLocaleString()}</div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">Thêm Mới (AVAILABLE)</div>
                <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">+{newCount.toLocaleString()}</div>
              </div>
              <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800">
                <div className="text-[11px] text-blue-700 dark:text-blue-400 font-semibold">Cập Nhật Đồng Thuận</div>
                <div className="text-base font-bold font-mono text-blue-600 dark:text-blue-400 mt-0.5">{updateCount.toLocaleString()}</div>
              </div>
              <div className="p-3 rounded-lg bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800">
                <div className="text-[11px] text-purple-700 dark:text-purple-400 font-semibold">Bảo Vệ (Đã Bán/Dùng)</div>
                <div className="text-base font-bold font-mono text-purple-600 dark:text-purple-400 mt-0.5">{protectedCount.toLocaleString()}</div>
              </div>
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">Dòng Lỗi / Rác</div>
                <div className="text-base font-bold font-mono text-rose-600 dark:text-rose-400 mt-0.5">{invalidCount.toLocaleString()}</div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
