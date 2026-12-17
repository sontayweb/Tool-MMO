'use client';

import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api';
import { AccountFilters, AccountFiltersState } from './AccountFilters';
import { AccountsTable } from './AccountsTable';
import { BulkActionBar } from './BulkActionBar';

export const DEFAULT_ACCOUNT_FILTERS: AccountFiltersState = {
  search: '',
  platform: 'ALL',
  status: 'ALL',
  health_status: '',
  data_quality: '',
  machine_id: '',
  source_file: '',
  managed_by: '',
  team: 'ALL',
  limit: 50,
};

interface AccountsWorkspaceViewProps {
  filters: AccountFiltersState;
  setFilters: React.Dispatch<React.SetStateAction<AccountFiltersState>>;
  refreshKey: number;
  selectedUsernames: string[];
  setSelectedUsernames: React.Dispatch<React.SetStateAction<string[]>>;
  onViewDetail: (acc: any) => void;
  onOpenAddAccount: () => void;
  onOpenChecker: () => void;
  onRefreshDashboard: () => void;
  onCopyText: (text: string, label: string) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  openConfirm: (cfg: any) => void;
  openInput: (cfg: any) => void;
}

export const AccountsWorkspaceView: React.FC<AccountsWorkspaceViewProps> = ({
  filters,
  setFilters,
  refreshKey,
  selectedUsernames,
  setSelectedUsernames,
  onViewDetail,
  onOpenAddAccount,
  onOpenChecker,
  onRefreshDashboard,
  onCopyText,
  showToast,
  openConfirm,
  openInput,
}) => {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const fetchAccounts = async (pageToFetch = page, currentFilters = filters) => {
    setLoading(true);
    try {
      const res = await api.getAccounts({
        page: pageToFetch,
        limit: currentFilters.limit,
        platform: currentFilters.platform === 'ALL' ? undefined : currentFilters.platform,
        status: currentFilters.status === 'ALL' ? undefined : currentFilters.status,
        health_status: currentFilters.health_status || undefined,
        machine_id: currentFilters.machine_id ? currentFilters.machine_id.trim() : undefined,
        source_file: currentFilters.source_file ? currentFilters.source_file.trim() : undefined,
        managed_by: currentFilters.managed_by ? currentFilters.managed_by.trim() : undefined,
        team: currentFilters.team && currentFilters.team !== 'ALL' ? currentFilters.team : undefined,
        date_from: currentFilters.date_from || undefined,
        date_to: currentFilters.date_to || undefined,
        search: currentFilters.search ? currentFilters.search.trim() : undefined,
        data_quality: currentFilters.data_quality || undefined,
      });
      setAccounts(res.accounts || []);
      setTotal(res.total || 0);
      setPage(res.page || pageToFetch);
      setTotalPages(res.total_pages || Math.ceil((res.total || 0) / currentFilters.limit) || 1);
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi nạp danh sách tài khoản', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccounts(1, filters);
  }, [refreshKey]);

  const activePlatform = filters.platform !== 'ALL' ? filters.platform : undefined;

  const handleToggleSelectAll = () => {
    const currentAll = accounts.length > 0 && accounts.every((acc) => selectedUsernames.includes(acc.username));
    setSelectedUsernames(currentAll ? [] : accounts.map((acc) => acc.username));
  };

  const handleToggleSelectOne = (u: string) => {
    setSelectedUsernames((prev) => (prev.includes(u) ? prev.filter((item) => item !== u) : [...prev, u]));
  };

  const handleQuickCopy = (mode: 'basic' | 'full' = 'basic') => {
    if (selectedUsernames.length === 0) return;
    const selectedAccs = accounts.filter((a) => selectedUsernames.includes(a.username));
    const text =
      mode === 'basic'
        ? selectedAccs.map((a) => `${a.username}|${a.password || ''}`).join('\n')
        : selectedAccs
            .map(
              (a) =>
                `${a.username}|${a.password || ''}|${a.email || ''}|${a.email_password || a.pass_email || ''}|${
                  a.session_token || a.cookie || ''
                }`
            )
            .join('\n');
    onCopyText(text, `${selectedAccs.length} tài khoản`);
  };

  const handleBulkMarkSold = () => {
    if (selectedUsernames.length === 0) return;
    openInput({
      isOpen: true,
      title: `Bán Nhanh & Sao Chép (${selectedUsernames.length} tài khoản)`,
      label: 'Tên Khách Hàng Mua / Kênh Thu Mua',
      placeholder: 'VD: Anh Tuấn, Shop ABC, Zalo @mmo...',
      required: true,
      variant: 'emerald',
      description: 'Hệ thống sẽ chuyển trạng thái thành SOLD và sao chép toàn bộ định dạng gửi khách.',
      onSubmit: async (soldTo: string) => {
        try {
          await api.markSold(selectedUsernames, soldTo, undefined, undefined, undefined, activePlatform);
          handleQuickCopy('full');
          showToast(`Đã bán thành công cho ${soldTo}!`, 'success');
          setSelectedUsernames([]);
          openInput({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi cập nhật trạng thái', 'error');
        }
      },
    });
  };

  const handleBulkMarkUsed = () => {
    if (selectedUsernames.length === 0) return;
    openConfirm({
      isOpen: true,
      title: `Xác nhận đánh dấu ĐÃ DÙNG (${selectedUsernames.length} tài khoản)`,
      message: 'Chuyển trạng thái các tài khoản này sang USED để phân loại cho tool nuôi / seeding?',
      confirmText: 'Đánh dấu Đã Dùng',
      variant: 'warning',
      onConfirm: async () => {
        try {
          await api.markUsed(selectedUsernames, undefined, activePlatform);
          showToast(`Đã chuyển ${selectedUsernames.length} tài khoản sang USED`, 'success');
          setSelectedUsernames([]);
          openConfirm({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi cập nhật', 'error');
        }
      },
    });
  };

  const handleBulkBlacklist = () => {
    if (selectedUsernames.length === 0) return;
    openInput({
      isOpen: true,
      title: `Khóa ${selectedUsernames.length} tài khoản (Blacklist)`,
      label: 'Lý do khóa / lỗi',
      placeholder: 'VD: Nick die checkpoint, sai pass...',
      required: true,
      variant: 'amber',
      onSubmit: async (reason: string) => {
        try {
          await api.blacklist(selectedUsernames, reason, activePlatform);
          showToast(`Đã đưa ${selectedUsernames.length} tài khoản vào Blacklist!`, 'info');
          setSelectedUsernames([]);
          openInput({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi blacklist', 'error');
        }
      },
    });
  };

  const handleBulkMoveToTrash = () => {
    if (selectedUsernames.length === 0) return;
    openConfirm({
      isOpen: true,
      title: `Chuyển ${selectedUsernames.length} tài khoản vào Thùng Rác?`,
      message: 'Các tài khoản sẽ được ẩn khỏi kho chính và có thể khôi phục bất cứ lúc nào.',
      confirmText: 'Chuyển Vào Thùng Rác',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await api.deleteAccounts(selectedUsernames, activePlatform);
          showToast(`Đã chuyển ${selectedUsernames.length} tài khoản vào Thùng Rác!`, 'info');
          setSelectedUsernames([]);
          openConfirm({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi chuyển vào thùng rác', 'error');
        }
      },
    });
  };

  const handleBulkRestore = () => {
    if (selectedUsernames.length === 0) return;
    openConfirm({
      isOpen: true,
      title: `Khôi phục ${selectedUsernames.length} tài khoản về kho khả dụng?`,
      message: 'Các tài khoản được chọn sẽ được khôi phục trạng thái AVAILABLE.',
      confirmText: 'Khôi Phục Ngay',
      variant: 'success',
      onConfirm: async () => {
        try {
          const res = await api.restoreAccountsFromTrash(selectedUsernames, activePlatform);
          showToast(`Khôi phục thành công ${res.restored_count} tài khoản về kho!`, 'success');
          setSelectedUsernames([]);
          openConfirm({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi khôi phục tài khoản', 'error');
        }
      },
    });
  };

  const handleBulkAutoFix = () => {
    if (selectedUsernames.length === 0) return;
    openConfirm({
      isOpen: true,
      title: `Khôi phục dữ liệu lỗi (${selectedUsernames.length} tài khoản)`,
      message: 'Hệ thống sẽ tái bóc tách dữ liệu gốc và chuẩn hóa/cô lập các bản ghi trùng lặp.',
      confirmText: 'Bắt Đầu Khôi Phục',
      variant: 'warning',
      onConfirm: async () => {
        try {
          const res = await api.autoFixAccounts(selectedUsernames, activePlatform);
          showToast(`Khôi phục xong: ${res.fixed} thành công, ${res.failed_duplicate} trùng lặp!`, 'info');
          setSelectedUsernames([]);
          openConfirm({ isOpen: false });
          fetchAccounts(page);
          onRefreshDashboard();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khôi phục dữ liệu', 'error');
        }
      },
    });
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      showToast('Đang tạo tệp Excel theo bộ lọc...', 'info');
      await api.exportAccountsExcel({
        platform: filters.platform === 'ALL' ? undefined : filters.platform,
        status: filters.status === 'ALL' ? undefined : filters.status,
        health_status: filters.health_status || undefined,
        machine_id: filters.machine_id ? filters.machine_id.trim() : undefined,
        source_file: filters.source_file ? filters.source_file.trim() : undefined,
        managed_by: filters.managed_by ? filters.managed_by.trim() : undefined,
        team: filters.team && filters.team !== 'ALL' ? filters.team : undefined,
        date_from: filters.date_from || undefined,
        date_to: filters.date_to || undefined,
        search: filters.search ? filters.search.trim() : undefined,
        data_quality: filters.data_quality || undefined,
      });
      showToast('Xuất tệp Excel thành công!', 'success');
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi xuất tệp Excel', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <AccountFilters
        filters={filters}
        setFilters={setFilters}
        onApplyFilters={(customFilters) => fetchAccounts(1, customFilters || filters)}
        onResetFilters={() => {
          setFilters(DEFAULT_ACCOUNT_FILTERS);
          fetchAccounts(1, DEFAULT_ACCOUNT_FILTERS);
        }}
        onExportExcel={handleExportExcel}
        onOpenAddAccount={onOpenAddAccount}
        onOpenChecker={onOpenChecker}
        isExporting={exporting}
        isLoading={loading}
      />

      <AccountsTable
        accounts={accounts}
        total={total}
        page={page}
        limit={filters.limit}
        totalPages={totalPages}
        onPageChange={(p) => fetchAccounts(p)}
        selectedUsernames={selectedUsernames}
        onToggleSelectAll={handleToggleSelectAll}
        onToggleSelectOne={handleToggleSelectOne}
        onViewDetail={onViewDetail}
        onCopyText={onCopyText}
        isLoading={loading}
      />

      <BulkActionBar
        selectedCount={selectedUsernames.length}
        onClearSelection={() => setSelectedUsernames([])}
        onQuickCopy={() => handleQuickCopy('basic')}
        onCopyFull={() => handleQuickCopy('full')}
        onMarkSold={handleBulkMarkSold}
        onMarkUsed={handleBulkMarkUsed}
        onBlacklist={handleBulkBlacklist}
        onAutoFix={handleBulkAutoFix}
        onDeleteToTrash={handleBulkMoveToTrash}
        onRestore={handleBulkRestore}
        onCheckShopee={onOpenChecker}
        isTrashMode={filters.status === 'TRASH'}
      />
    </div>
  );
};
