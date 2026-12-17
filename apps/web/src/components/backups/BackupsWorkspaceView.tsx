'use client';

import React, { useState, useEffect } from 'react';
import { Archive, RefreshCw, Download, Trash2, ShieldCheck } from 'lucide-react';
import { api } from '../../lib/api';

interface BackupsWorkspaceViewProps {
  onRefreshDashboard: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  openConfirm: (cfg: any) => void;
  openInput: (cfg: any) => void;
}

export const BackupsWorkspaceView: React.FC<BackupsWorkspaceViewProps> = ({
  onRefreshDashboard,
  showToast,
  openConfirm,
  openInput,
}) => {
  const [backupsList, setBackupsList] = useState<any[]>([]);
  const [securityStatus, setSecurityStatus] = useState<any>(null);
  const [backupLoading, setBackupLoading] = useState(false);

  const fetchBackups = async () => {
    try {
      const [res, sec] = await Promise.all([
        api.getBackups(),
        api.getBackupSecurityStatus().catch(() => null),
      ]);
      setBackupsList(Array.isArray(res) ? res : (res?.backups || []));
      setSecurityStatus(sec);
    } catch {
      setBackupsList([]);
    }
  };

  useEffect(() => {
    fetchBackups();
  }, []);

  const handleCreateBackup = () => {
    openInput({
      isOpen: true,
      title: 'Tạo Bản Sao Lưu Snapshot Mới',
      label: 'Ghi chú sao lưu (tùy chọn)',
      placeholder: 'VD: Snapshot trước khi nhập đợt 50k nick...',
      description: 'Hệ thống sẽ nén toàn bộ tài khoản, đợt quét và nhật ký vào tệp .json.gz an toàn.',
      confirmText: 'Bắt Đầu Tạo Snapshot',
      variant: 'purple',
      onSubmit: async (note: string) => {
        setBackupLoading(true);
        openInput({ loading: true });
        showToast('Đang nén dữ liệu và tạo Snapshot MongoDB...', 'info');
        try {
          await api.createBackup(note);
          showToast('Đã tạo bản sao lưu snapshot thành công!', 'success');
          openInput({ isOpen: false, loading: false });
          fetchBackups();
        } catch (err: any) {
          showToast(err.message || 'Lỗi tạo sao lưu', 'error');
          openInput({ loading: false });
        } finally {
          setBackupLoading(false);
        }
      },
    });
  };

  const handleRestoreBackup = (fileName: string) => {
    openConfirm({
      isOpen: true,
      title: `Khôi phục dữ liệu từ bản ${fileName}?`,
      message: 'CẢNH BÁO: Quá trình khôi phục sẽ ghi đè dữ liệu hiện tại bằng dữ liệu của bản Snapshot này.',
      confirmText: 'Phục hồi dữ liệu',
      variant: 'danger',
      onConfirm: async () => {
        setBackupLoading(true);
        try {
          await api.restoreBackup(fileName);
          showToast(`Đã phục hồi thành công từ bản ${fileName}!`, 'success');
          openConfirm({ isOpen: false });
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi phục hồi', 'error');
        } finally {
          setBackupLoading(false);
        }
      },
    });
  };

  const handleDeleteBackup = (fileName: string) => {
    openConfirm({
      isOpen: true,
      title: `Xóa bản sao lưu ${fileName}?`,
      message: 'Bản sao lưu này sẽ bị xóa vĩnh viễn khỏi máy chủ lưu trữ.',
      confirmText: 'Xóa vĩnh viễn',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await api.deleteBackup(fileName);
          showToast('Đã xóa bản sao lưu.', 'info');
          openConfirm({ isOpen: false });
          fetchBackups();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi xóa', 'error');
        }
      },
    });
  };

  return (
    <div className="space-y-4 animate-fadeIn pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-teal-500 animate-pulse" />
          <span className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
            Bảo Vệ Dữ Liệu, KMS Envelope &amp; Snapshot Tự Động
          </span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            ({backupsList.length} bản lưu)
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={fetchBackups}
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 transition-all text-xs"
            title="Làm mới danh sách"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleCreateBackup}
            disabled={backupLoading}
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-50"
          >
            <Archive className={`w-3.5 h-3.5 ${backupLoading ? 'animate-spin' : ''}`} />
            <span>{backupLoading ? 'Đang Tạo Snapshot...' : 'Tạo Bản Snapshot Mới'}</span>
          </button>
        </div>
      </div>

      {/* KMS Envelope Encryption & Automated Daily Schedule Strip (ARMS-E20) */}
      {securityStatus && (
        <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <span className="font-bold text-title">KMS AES-256-GCM Key Ring: </span>
              <span className="font-mono text-emerald-400">
                active={securityStatus.kms?.active_key_id || 'k1'} ({securityStatus.kms?.key_count || 1} key ·{' '}
                {securityStatus.kms?.envelope_mode ? 'Envelope V2' : 'Direct V1 + V2 Ready'})
              </span>
            </div>
          </div>
          <div className="font-mono text-[11px] text-desc">
            Auto-Backup Cron: <strong className="text-title">03:30 hàng ngày</strong> · Lưu giữ {securityStatus.backup?.retention_days || 14} ngày
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden shadow-sm">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">Kho Lưu Trữ Snapshot Gzip (.json.gz)</span>
          <span className="text-[11px] text-slate-500 font-mono">Nén toàn bộ Accounts, Batches, Audit Logs</span>
        </div>

        {backupsList.length === 0 ? (
          <div className="p-12 text-center text-slate-400 text-xs">
            Chưa có bản sao lưu nào. Bấm nút phía trên để tạo bản Snapshot an toàn đầu tiên!
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {backupsList.map((b: any, idx: number) => (
              <div key={idx} className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                    <Archive className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 text-xs font-mono truncate">{b.fileName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                      Dung lượng: <strong className="text-teal-600 dark:text-teal-400">{b.size_mb} MB</strong> · Thời gian:{' '}
                      {new Date(b.createdAt).toLocaleString('vi-VN')}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => api.downloadBackup(b.fileName).catch((e: any) => showToast(e.message, 'error'))}
                    className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-300 dark:border-slate-700 flex items-center gap-1 transition-all cursor-pointer"
                  >
                    <Download className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                    <span>Tải về</span>
                  </button>
                  <button
                    onClick={() => handleRestoreBackup(b.fileName)}
                    disabled={backupLoading}
                    className="px-2.5 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 dark:text-amber-300 text-xs font-semibold border border-amber-200 dark:border-amber-800 flex items-center gap-1 transition-all disabled:opacity-40"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Phục hồi</span>
                  </button>
                  <button
                    onClick={() => handleDeleteBackup(b.fileName)}
                    className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-all"
                    title="Xóa bản sao lưu"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
