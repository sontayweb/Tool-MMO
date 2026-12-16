'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Shield,
  Layers,
  Database,
  Upload,
  Search,
  Download,
  Archive,
  Key,
  Users,
  Terminal,
  Activity,
  UserPlus,
  RefreshCw,
  Clock,
  UserCheck,
  FileSpreadsheet,
  UploadCloud,
  CheckCircle,
  Copy,
  Trash2,
  Lock,
  Code2,
  X,
  AlertTriangle,
} from 'lucide-react';
import { api, getToken, removeToken, getRole, getTeam, getDisplayName } from '../lib/api';

// Modular UI Components
import { Sidebar, TabType } from '../components/layout/Sidebar';
import { TopBar } from '../components/layout/TopBar';
import { ConfirmDialog, ConfirmDialogProps } from '../components/ui/ConfirmDialog';
import { InputDialog, InputDialogProps } from '../components/ui/InputDialog';
import { DashboardOverview } from '../components/dashboard/DashboardOverview';
import { AccountFilters, AccountFiltersState } from '../components/accounts/AccountFilters';
import { AccountsTable } from '../components/accounts/AccountsTable';
import { BulkActionBar } from '../components/accounts/BulkActionBar';
import { AccountDetailModal } from '../components/accounts/AccountDetailModal';
import { SmartExportDialog } from '../components/accounts/SmartExportDialog';
import { LiveCheckerModal } from '../components/accounts/LiveCheckerModal';
import { DriveIngressHub } from '../components/ingress/DriveIngressHub';
import { AccountSanitationView } from '../components/accounts/AccountSanitationView';
import { AddAccountModal } from '../components/accounts/AddAccountModal';

export default function App() {
  // Theme State
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // Auth State
  const [authChecking, setAuthChecking] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [userRole, setUserRole] = useState('');
  const [userTeam, setUserTeam] = useState('');
  const [userDisplayName, setUserDisplayName] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Navigation & Layout State
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isSmartExportOpen, setIsSmartExportOpen] = useState(false);
  const [isAddAccountOpen, setIsAddAccountOpen] = useState(false);
  const [isLiveCheckerOpen, setIsLiveCheckerOpen] = useState(false);

  // Global Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error' | 'info'>('success');

  // Custom Modal Dialog States (replacing confirm / prompt)
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    variant?: 'danger' | 'warning' | 'success' | 'info';
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const [inputDialog, setInputDialog] = useState<{
    isOpen: boolean;
    title: string;
    label?: string;
    placeholder?: string;
    defaultValue?: string;
    description?: string;
    required?: boolean;
    variant?: 'purple' | 'emerald' | 'amber' | 'blue';
    confirmText?: string;
    cancelText?: string;
    loading?: boolean;
    onSubmit: (val: string) => void;
  }>({
    isOpen: false,
    title: '',
    onSubmit: () => {},
  });

  // Tab 1: Overview & Stats State
  const [stats, setStats] = useState<any>(null);
  const [analytics, setAnalytics] = useState<any>(null);
  const [ecosystem, setEcosystem] = useState<any>(null);
  const [isRefreshingGlobal, setIsRefreshingGlobal] = useState(false);

  // Tab 2: Accounts State
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountsTotal, setAccountsTotal] = useState(0);
  const [accountsPage, setAccountsPage] = useState(1);
  const [accountsTotalPages, setAccountsTotalPages] = useState(1);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
  const [selectedAccountDetail, setSelectedAccountDetail] = useState<any | null>(null);

  const [accountFilters, setAccountFilters] = useState<AccountFiltersState>({
    search: '',
    platform: 'ALL',
    status: 'ALL',
    data_quality: '',
    machine_id: '',
    source_file: '',
    managed_by: '',
    team: 'ALL',
    limit: 50,
  });
  const [exportAccountsLoading, setExportAccountsLoading] = useState(false);

  // Tab 3: Offline Import & Local .TXT Collection State
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreviewData, setImportPreviewData] = useState<any>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importPlatform, setImportPlatform] = useState<'AUTO' | 'SHOPEE' | 'TIKTOK' | 'FACEBOOK' | 'MAIL'>('AUTO');
  const [dupScanLoading, setDupScanLoading] = useState(false);
  const [dupScanResult, setDupScanResult] = useState<any>(null);
  const [localTxtInfo, setLocalTxtInfo] = useState<any>(null);
  const [localTxtFolder, setLocalTxtFolder] = useState<'ALL' | 'shopee' | 'tiktok' | 'chua_gan_nhan'>('ALL');
  const [localTxtLoading, setLocalTxtLoading] = useState(false);
  const [localTxtPreview, setLocalTxtPreview] = useState<any>(null);

  // Tab 4: Quick Lookup State
  const [lookupText, setLookupText] = useState('');
  const [lookupResults, setLookupResults] = useState<any[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);

  // Tab 6: Backups State
  const [backupsList, setBackupsList] = useState<any[]>([]);
  const [backupLoading, setBackupLoading] = useState(false);

  // Show Toast helper
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage(message);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Copy to clipboard helper
  const copyToClipboard = (text: string, label = 'Dữ liệu') => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    showToast(`Đã sao chép ${label} vào bộ nhớ tạm!`, 'success');
  };

  // Toggle Theme helper
  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('arms_theme', nextTheme);
  };

  // Valid tab types list (7 lean core modules)
  const validTabs: TabType[] = [
    'overview',
    'accounts',
    'ingress',
    'import',
    'lookup',
    'sanitation',
    'backups',
  ];

  // Helper to switch tab and sync URL hash + localStorage
  const handleTabChange = (newTab: TabType) => {
    setActiveTab(newTab);
    try {
      localStorage.setItem('arms_active_tab', newTab);
      window.history.replaceState(null, '', '#' + newTab);
    } catch {}
  };

  // Check login & tab on mount
  useEffect(() => {
    const savedTheme = localStorage.getItem('arms_theme') as 'dark' | 'light';
    if (savedTheme) {
      setTheme(savedTheme);
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    const token = getToken();
    if (token) {
      setIsLoggedIn(true);
      setUserRole(getRole() || 'MEMBER');
      setUserTeam(getTeam() || 'ALL');
      setUserDisplayName(getDisplayName() || 'Thành Viên');

      // Restore active tab from URL hash or localStorage
      const hashTab = window.location.hash.replace('#', '') as TabType;
      const savedTab = (localStorage.getItem('arms_active_tab') || 'overview') as TabType;
      const targetTab = validTabs.includes(hashTab)
        ? hashTab
        : validTabs.includes(savedTab)
        ? savedTab
        : 'overview';
      setActiveTab(targetTab);
    }
    setAuthChecking(false);

    // Sync tab when user uses Browser Back/Forward buttons
    const onHashChange = () => {
      const hashTab = window.location.hash.replace('#', '') as TabType;
      if (validTabs.includes(hashTab)) {
        setActiveTab(hashTab);
        try {
          localStorage.setItem('arms_active_tab', hashTab);
        } catch {}
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Fetch data when tab changes or user logs in
  useEffect(() => {
    if (isLoggedIn) {
      fetchDashboardStats();
      if (activeTab === 'accounts') fetchAccounts(1);
      if (activeTab === 'import') fetchLocalTxtSummary();
      if (activeTab === 'backups') fetchBackups();
    }
  }, [isLoggedIn, activeTab]);

  // Handle Login
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await api.login(username, password);
      setIsLoggedIn(true);
      setUserRole(res.user?.role || res.role);
      setUserTeam(res.user?.team || 'ALL');
      setUserDisplayName(res.user?.display_name || username);
      showToast(`Chào mừng ${res.user?.display_name || username} đăng nhập thành công!`, 'success');
    } catch (err: any) {
      setLoginError(err.message || 'Đăng nhập thất bại. Kiểm tra tài khoản/mật khẩu.');
    } finally {
      setLoginLoading(false);
    }
  };

  // Handle Logout
  const handleLogout = () => {
    setConfirmDialog({
      isOpen: true,
      title: 'Đăng xuất khỏi hệ thống',
      message: 'Bạn có chắc chắn muốn đăng xuất phiên làm việc hiện tại?',
      confirmText: 'Đăng xuất ngay',
      variant: 'danger',
      onConfirm: () => {
        removeToken();
        setIsLoggedIn(false);
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        showToast('Đã đăng xuất an toàn.', 'info');
      },
    });
  };

  // Fetch Dashboard Stats, Analytics & V2.5 Ecosystem Telemetry
  const fetchDashboardStats = async () => {
    try {
      setIsRefreshingGlobal(true);
      const [statsData, analyticsData, ecosystemData] = await Promise.all([
        api.getStats(),
        api.getAnalytics().catch(() => null),
        api.getEcosystemOverview().catch(() => null),
      ]);
      setStats(statsData);
      setAnalytics(analyticsData);
      setEcosystem(ecosystemData);
    } catch (err: any) {
      console.error('Failed to fetch dashboard stats', err);
    } finally {
      setIsRefreshingGlobal(false);
    }
  };

  // Fetch Accounts
  const fetchAccounts = async (pageToFetch = accountsPage, currentFilters = accountFilters) => {
    setAccountsLoading(true);
    try {
      const res = await api.getAccounts({
        page: pageToFetch,
        limit: currentFilters.limit,
        platform: currentFilters.platform === 'ALL' ? undefined : currentFilters.platform,
        status: currentFilters.status === 'ALL' ? undefined : currentFilters.status,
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
      setAccountsTotal(res.total || 0);
      setAccountsPage(res.page || pageToFetch);
      setAccountsTotalPages(res.total_pages || Math.ceil((res.total || 0) / currentFilters.limit) || 1);
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi nạp danh sách tài khoản', 'error');
    } finally {
      setAccountsLoading(false);
    }
  };

  // Accounts Selection handlers
  const handleToggleSelectAll = () => {
    const currentAll = accounts.every((acc) => selectedUsernames.includes(acc.username));
    if (currentAll) {
      setSelectedUsernames([]);
    } else {
      setSelectedUsernames(accounts.map((acc) => acc.username));
    }
  };

  const handleToggleSelectOne = (u: string) => {
    if (selectedUsernames.includes(u)) {
      setSelectedUsernames((prev) => prev.filter((item) => item !== u));
    } else {
      setSelectedUsernames((prev) => [...prev, u]);
    }
  };

  // Bulk Actions
  const handleQuickCopy = (mode: 'basic' | 'full' = 'basic') => {
    if (selectedUsernames.length === 0) return;
    const selectedAccs = accounts.filter((a) => selectedUsernames.includes(a.username));
    let text = '';
    if (mode === 'basic') {
      text = selectedAccs.map((a) => `${a.username}|${a.password || ''}`).join('\n');
    } else {
      text = selectedAccs
        .map(
          (a) =>
            `${a.username}|${a.password || ''}|${a.email || ''}|${a.email_password || a.pass_email || ''}|${
              a.session_token || a.cookie || ''
            }`
        )
        .join('\n');
    }
    copyToClipboard(text, `${selectedAccs.length} tài khoản`);
  };

  const handleBulkMarkSold = () => {
    if (selectedUsernames.length === 0) return;

    setInputDialog({
      isOpen: true,
      title: `Bán Nhanh & Sao Chép (${selectedUsernames.length} tài khoản)`,
      label: 'Tên Khách Hàng Mua / Kênh Thu Mua',
      placeholder: 'VD: Anh Tuấn, Shop ABC, Zalo @mmo...',
      required: true,
      variant: 'emerald',
      description: 'Hệ thống sẽ tự động chuyển trạng thái thành SOLD và sao chép toàn bộ định dạng gửi khách.',
      onSubmit: async (soldTo) => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          await api.markSold(selectedUsernames, soldTo, undefined, undefined, undefined, activePlatform);
          handleQuickCopy('full');
          showToast(`Đã bán thành công cho ${soldTo}!`, 'success');
          setSelectedUsernames([]);
          setInputDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi cập nhật trạng thái', 'error');
        }
      },
    });
  };

  const handleBulkMarkUsed = () => {
    if (selectedUsernames.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Xác nhận đánh dấu ĐÃ DÙNG (${selectedUsernames.length} tài khoản)`,
      message: 'Chuyển trạng thái các tài khoản này sang USED để phân loại cho tool nuôi / seeding?',
      confirmText: 'Đánh dấu Đã Dùng',
      variant: 'warning',
      onConfirm: async () => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          await api.markUsed(selectedUsernames, undefined, activePlatform);
          showToast(`Đã chuyển ${selectedUsernames.length} tài khoản sang USED`, 'success');
          setSelectedUsernames([]);
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi cập nhật', 'error');
        }
      },
    });
  };

  const handleBulkBlacklist = () => {
    if (selectedUsernames.length === 0) return;

    setInputDialog({
      isOpen: true,
      title: `Khóa ${selectedUsernames.length} tài khoản (Blacklist)`,
      label: 'Lý do khóa / lỗi',
      placeholder: 'VD: Nick die checkpoint, sai pass...',
      required: true,
      variant: 'amber',
      onSubmit: async (reason) => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          await api.blacklist(selectedUsernames, reason, activePlatform);
          showToast(`Đã đưa ${selectedUsernames.length} tài khoản vào Blacklist!`, 'info');
          setSelectedUsernames([]);
          setInputDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi blacklist', 'error');
        }
      },
    });
  };

  const handleBulkMoveToTrash = () => {
    if (selectedUsernames.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Chuyển ${selectedUsernames.length} tài khoản vào Thùng Rác?`,
      message: 'Các tài khoản sẽ được ẩn khỏi kho chính và chuyển vào Thùng Rác. Bạn có thể khôi phục lại bất cứ lúc nào.',
      confirmText: 'Chuyển Vào Thùng Rác',
      variant: 'danger',
      onConfirm: async () => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          await api.deleteAccounts(selectedUsernames, activePlatform);
          showToast(`Đã chuyển ${selectedUsernames.length} tài khoản vào Thùng Rác!`, 'info');
          setSelectedUsernames([]);
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi chuyển vào thùng rác', 'error');
        }
      },
    });
  };

  const handleBulkRestore = () => {
    if (selectedUsernames.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Khôi phục ${selectedUsernames.length} tài khoản về kho khả dụng?`,
      message: 'Các tài khoản được chọn sẽ được khôi phục trạng thái AVAILABLE và hiển thị lại trên kho hàng chính.',
      confirmText: 'Khôi Phục Ngay',
      variant: 'success',
      onConfirm: async () => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          const res = await api.restoreAccountsFromTrash(selectedUsernames, activePlatform);
          showToast(`Khôi phục thành công ${res.restored_count} tài khoản về kho!`, 'success');
          setSelectedUsernames([]);
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi khôi phục tài khoản', 'error');
        }
      },
    });
  };

  const handleBulkAutoFix = () => {
    if (selectedUsernames.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Khôi phục dữ liệu lỗi (${selectedUsernames.length} tài khoản)`,
      message: 'Hệ thống sẽ thử chạy lại thuật toán bóc tách dữ liệu gốc. Nếu khôi phục thành công, tài khoản sẽ được mở khóa (AVAILABLE). Những tài khoản là bản ghi trùng lặp sẽ bị gắn nhãn và chuyển vào BLACKLISTED. Bạn có chắc chắn muốn tiến hành?',
      confirmText: 'Bắt Đầu Khôi Phục',
      variant: 'warning',
      onConfirm: async () => {
        try {
          const activePlatform = accountFilters.platform !== 'ALL' ? accountFilters.platform : undefined;
          const res = await api.autoFixAccounts(selectedUsernames, activePlatform);
          showToast(`Khôi phục hoàn tất: Đã xử lý thành công ${res.fixed} tài khoản, phát hiện ${res.failed_duplicate} bản ghi trùng lặp!`, 'info');
          setSelectedUsernames([]);
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi trong quá trình khôi phục dữ liệu', 'error');
        }
      },
    });
  };

  // Instant Excel Export (theo Filter hiện tại)
  const handleExportAccountsExcel = async () => {
    setExportAccountsLoading(true);
    try {
      showToast('Đang tạo tệp Excel theo bộ lọc...', 'info');
      await api.exportAccountsExcel({
        platform: accountFilters.platform === 'ALL' ? undefined : accountFilters.platform,
        status: accountFilters.status === 'ALL' ? undefined : accountFilters.status,
        machine_id: accountFilters.machine_id ? accountFilters.machine_id.trim() : undefined,
        source_file: accountFilters.source_file ? accountFilters.source_file.trim() : undefined,
        managed_by: accountFilters.managed_by ? accountFilters.managed_by.trim() : undefined,
        team: accountFilters.team && accountFilters.team !== 'ALL' ? accountFilters.team : undefined,
        date_from: accountFilters.date_from || undefined,
        date_to: accountFilters.date_to || undefined,
        search: accountFilters.search ? accountFilters.search.trim() : undefined,
        data_quality: accountFilters.data_quality || undefined,
      });
      showToast('Xuất tệp Excel thành công!', 'success');
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi xuất tệp Excel', 'error');
    } finally {
      setExportAccountsLoading(false);
    }
  };

  // Local Collected .TXT (136 files) Handlers
  const fetchLocalTxtSummary = async () => {
    try {
      const res = await api.getLocalTxtFiles();
      setLocalTxtInfo(res);
    } catch {}
  };

  const handlePreviewLocalTxt = async () => {
    setLocalTxtLoading(true);
    try {
      const res = await api.ingestLocalTxt({
        folder: localTxtFolder,
        mode: 'preview',
        target_layer: 'RAW_AND_CORE'
      });
      setLocalTxtPreview(res);
      showToast(`Đã phân tích ${res.files_scanned} file .txt: ${res.unique_valid_accounts} tài khoản hợp lệ!`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi phân tích kho file .txt', 'error');
    } finally {
      setLocalTxtLoading(false);
    }
  };

  const handleCommitLocalTxt = async () => {
    setConfirmDialog({
      isOpen: true,
      title: 'Nạp Kho 136 File .TXT Vào Hệ Thống (RAW & CORE)',
      message: 'Hệ thống sẽ nạp toàn bộ các tài khoản hợp lệ từ data/collected_accounts_txt vào tầng RAW (raw_accounts) và tầng Kho (accounts), mã hóa AES-256 và bảo vệ tuyệt đối các tài khoản SOLD/USED.',
      confirmText: 'Nạp Toàn Bộ Ngay',
      variant: 'success',
      onConfirm: async () => {
        setLocalTxtLoading(true);
        try {
          const res = await api.ingestLocalTxt({
            folder: localTxtFolder,
            mode: 'commit',
            target_layer: 'RAW_AND_CORE'
          });
          showToast(
            `Hoàn tất nạp ${res.files_scanned} file .txt! Tầng RAW: +${res.raw_layer?.inserted || 0} mới; Kho Chính: +${res.core_layer?.inserted || 0} mới, ${res.core_layer?.updated || 0} cập nhật.`,
            'success'
          );
          setLocalTxtPreview(null);
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi nạp kho file .txt', 'error');
        } finally {
          setLocalTxtLoading(false);
        }
      }
    });
  };

  // Tab 3: Offline Import Handlers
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

  const handleCommitImport = async () => {
    if (!importFile) return;

    const totalParsed = importPreviewData?.summary?.total_parsed ?? importPreviewData?.total_parsed ?? 0;
    setConfirmDialog({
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
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi nhập kho', 'error');
        } finally {
          setImportLoading(false);
        }
      },
    });
  };

  // Duplicate scan handlers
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

  const handleCleanDuplicates = async () => {
    setConfirmDialog({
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
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi làm sạch trùng', 'error');
        }
      },
    });
  };

  // Tab 4: Quick Lookup Handler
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
      const combined = [...foundItems, ...notFoundItems];
      setLookupResults(combined);
      showToast(`Đã tra cứu xong: tìm thấy ${foundItems.length}/${usernames.length} tài khoản`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Lỗi tra cứu', 'error');
    } finally {
      setLookupLoading(false);
    }
  };

  // Tab 6: Backups Handlers
  const fetchBackups = async () => {
    try {
      const res = await api.getBackups();
      setBackupsList(Array.isArray(res) ? res : (res?.backups || []));
    } catch (err) {
      console.error(err);
      setBackupsList([]);
    }
  };

  const handleCreateBackup = async () => {
    setInputDialog({
      isOpen: true,
      title: 'Tạo Bản Sao Lưu Snapshot Mới',
      label: 'Ghi chú sao lưu (tùy chọn)',
      placeholder: 'VD: Snapshot trước khi nhập đợt 50k nick...',
      description: 'Hệ thống sẽ nén toàn bộ tài khoản, đợt quét và nhật ký vào tệp .json.gz an toàn.',
      confirmText: 'Bắt Đầu Tạo Snapshot',
      variant: 'purple',
      onSubmit: async (note) => {
        setBackupLoading(true);
        setInputDialog((prev) => ({ ...prev, loading: true }));
        showToast('Đang nén dữ liệu và tạo Snapshot MongoDB...', 'info');
        try {
          await api.createBackup(note);
          showToast('Đã tạo bản sao lưu snapshot thành công!', 'success');
          setInputDialog((prev) => ({ ...prev, isOpen: false, loading: false }));
          fetchBackups();
        } catch (err: any) {
          showToast(err.message || 'Lỗi tạo sao lưu', 'error');
          setInputDialog((prev) => ({ ...prev, loading: false }));
        } finally {
          setBackupLoading(false);
        }
      },
    });
  };

  const handleRestoreBackup = (fileName: string) => {
    setConfirmDialog({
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
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchDashboardStats();
        } catch (err: any) {
          showToast(err.message || 'Lỗi phục hồi', 'error');
        } finally {
          setBackupLoading(false);
        }
      },
    });
  };

  const handleDeleteBackup = (fileName: string) => {
    setConfirmDialog({
      isOpen: true,
      title: `Xóa bản sao lưu ${fileName}?`,
      message: 'Bản sao lưu này sẽ bị xóa vĩnh viễn khỏi máy chủ lưu trữ.',
      confirmText: 'Xóa vĩnh viễn',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await api.deleteBackup(fileName);
          showToast('Đã xóa bản sao lưu.', 'info');
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          fetchBackups();
        } catch (err: any) {
          showToast(err.message || 'Lỗi khi xóa', 'error');
        }
      },
    });
  };

  // ----------------------------------------------------
  // RENDER: AUTH VERIFICATION STATE (Prevents Login Flash)
  // ----------------------------------------------------
  if (authChecking) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg-main)] text-[var(--text-primary)]">
        <div className="flex flex-col items-center gap-3 animate-pulse">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-cyan-500 p-0.5 shadow-xl shadow-purple-950/20">
            <div className="w-full h-full bg-[var(--bg-surface)] rounded-[14px] flex items-center justify-center border border-[var(--border-subtle)]">
              <Sparkles className="w-6 h-6 text-purple-500 dark:text-purple-400 animate-spin" style={{ animationDuration: '3s' }} />
            </div>
          </div>
          <div className="text-xs text-[var(--text-secondary)] font-semibold tracking-wide">
            Đang đồng bộ phiên làm việc...
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // RENDER: LOGIN SCREEN (When not logged in)
  // ----------------------------------------------------
  if (!isLoggedIn) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden bg-[var(--bg-main)]">
        {/* Background glow decorations */}
        <div className="absolute -top-40 -left-40 w-96 h-96 bg-purple-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none" />

        <div className="relative w-full max-w-md app-card rounded-3xl p-8 border border-[var(--border-subtle)] shadow-2xl space-y-6">
          {/* Logo & Header */}
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-3xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-cyan-500 p-0.5 shadow-xl shadow-purple-950/50 flex items-center justify-center">
              <div className="w-full h-full bg-slate-950 rounded-[22px] flex items-center justify-center">
                <Sparkles className="w-7 h-7 text-purple-400" />
              </div>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-title">ARMS Enterprise</h1>
            <p className="text-xs text-desc">Account Resource & Live-Check Data Warehouse</p>
          </div>

          {/* Error Banner */}
          {loginError && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{loginError}</span>
            </div>
          )}

          {/* Login Form */}
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-desc">Tên Đăng Nhập</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="VD: admin_sontay"
                required
                className="w-full bg-[var(--bg-input)] text-title text-xs rounded-xl p-3.5 border border-[var(--border-subtle)] focus:outline-none focus:border-purple-500 transition-all font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-desc">Mật Khẩu</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                required
                className="w-full bg-[var(--bg-input)] text-title text-xs rounded-xl p-3.5 border border-[var(--border-subtle)] focus:outline-none focus:border-purple-500 transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs shadow-lg shadow-purple-950/40 transition-all flex items-center justify-center gap-2"
            >
              {loginLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              <span>Đăng Nhập Vào Kho Dữ Liệu</span>
            </button>
          </form>

          <div className="text-center text-[11px] text-desc">
            Bảo mật AES-256 · Phân quyền đa cấp · RBAC Team Isolation
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // RENDER: AUTHENTICATED DASHBOARD
  // ----------------------------------------------------
  return (
    <div className="h-screen flex overflow-hidden bg-[var(--bg-main)] text-title">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl shadow-2xl text-xs font-bold flex items-center gap-2 animate-slideUp border ${
            toastType === 'success'
              ? 'bg-emerald-950/95 text-emerald-300 border-emerald-500/40 shadow-emerald-950/40'
              : toastType === 'error'
              ? 'bg-rose-950/95 text-rose-300 border-rose-500/40 shadow-rose-950/40'
              : 'bg-purple-950/95 text-purple-300 border-purple-500/40 shadow-purple-950/40'
          }`}
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Custom Confirm Dialog (Replaces window.confirm) */}
      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmDialog.onConfirm}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText={confirmDialog.cancelText}
        variant={confirmDialog.variant}
      />

      {/* Custom Input Dialog (Replaces window.prompt) */}
      <InputDialog
        isOpen={inputDialog.isOpen}
        onClose={() => setInputDialog((prev) => ({ ...prev, isOpen: false }))}
        onSubmit={inputDialog.onSubmit}
        title={inputDialog.title}
        label={inputDialog.label}
        placeholder={inputDialog.placeholder}
        defaultValue={inputDialog.defaultValue}
        description={inputDialog.description}
        required={inputDialog.required}
        variant={inputDialog.variant}
        confirmText={inputDialog.confirmText}
        cancelText={inputDialog.cancelText}
        loading={inputDialog.loading || backupLoading}
      />

      {/* Account Detail Modal */}
      <AccountDetailModal
        account={selectedAccountDetail}
        isOpen={!!selectedAccountDetail}
        onClose={() => setSelectedAccountDetail(null)}
        onCopyText={copyToClipboard}
      />

      {/* Smart 1-Click Export Dialog */}
      <SmartExportDialog
        isOpen={isSmartExportOpen}
        onClose={() => setIsSmartExportOpen(false)}
        onExportSuccess={(count, soldTo) => {
          showToast(`Đã xuất thành công ${count} tài khoản cho ${soldTo}!`, 'success');
          fetchAccounts(1);
          fetchDashboardStats();
        }}
        showToast={showToast}
      />

      {/* Add Single Account Modal */}
      <AddAccountModal
        isOpen={isAddAccountOpen}
        onClose={() => setIsAddAccountOpen(false)}
        onSuccess={(newUsername) => {
          fetchAccounts(1);
          fetchDashboardStats();
        }}
        showToast={showToast}
      />

      {/* Shopee Live Streaming Checker Modal */}
      <LiveCheckerModal
        isOpen={isLiveCheckerOpen}
        onClose={() => setIsLiveCheckerOpen(false)}
        selectedUsernames={selectedUsernames}
        onFinished={() => {
          fetchAccounts(accountsPage);
          fetchDashboardStats();
        }}
        showToast={showToast}
      />

      {/* Collapsible Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        userRole={userRole}
        userTeam={userTeam}
        userDisplayName={userDisplayName}
        onLogout={handleLogout}
        theme={theme}
        toggleTheme={toggleTheme}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileDrawerOpen}
        setIsMobileOpen={setIsMobileDrawerOpen}
        stats={stats}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen min-w-0 overflow-hidden">
        {/* TopBar Header */}
        <TopBar
          activeTab={activeTab}
          onOpenMobileMenu={() => setIsMobileDrawerOpen(true)}
          onRefresh={fetchDashboardStats}
          onOpenSmartExport={() => setIsSmartExportOpen(true)}
          isRefreshing={isRefreshingGlobal}
          theme={theme}
          toggleTheme={toggleTheme}
          userDisplayName={userDisplayName}
          userRole={userRole}
          totalAccounts={stats?.total}
        />

        {/* Content Container (Independent Smooth Scroll) */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6 min-w-0">
          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <DashboardOverview
              stats={stats}
              analytics={analytics}
              ecosystem={ecosystem}
              onNavigateTab={(t) => handleTabChange(t)}
            />
          )}

          {/* TAB 2: ACCOUNTS DATA */}
          {activeTab === 'accounts' && (
            <div className="space-y-4">
              <AccountFilters
                filters={accountFilters}
                setFilters={setAccountFilters}
                onApplyFilters={(customFilters) => fetchAccounts(1, customFilters || accountFilters)}
                onResetFilters={() => {
                  const defaultFilters: AccountFiltersState = {
                    search: '',
                    platform: 'ALL',
                    status: 'ALL',
                    data_quality: '',
                    machine_id: '',
                    source_file: '',
                    managed_by: '',
                    team: 'ALL',
                    limit: 50,
                  };
                  setAccountFilters(defaultFilters);
                  fetchAccounts(1, defaultFilters);
                }}
                onExportExcel={handleExportAccountsExcel}
                onOpenAddAccount={() => setIsAddAccountOpen(true)}
                onOpenChecker={() => setIsLiveCheckerOpen(true)}
                isExporting={exportAccountsLoading}
                isLoading={accountsLoading}
              />

              <AccountsTable
                accounts={accounts}
                total={accountsTotal}
                page={accountsPage}
                limit={accountFilters.limit}
                totalPages={accountsTotalPages}
                onPageChange={(p) => fetchAccounts(p)}
                selectedUsernames={selectedUsernames}
                onToggleSelectAll={handleToggleSelectAll}
                onToggleSelectOne={handleToggleSelectOne}
                onViewDetail={(acc) => setSelectedAccountDetail(acc)}
                onCopyText={copyToClipboard}
                isLoading={accountsLoading}
              />

              {/* Floating Bulk Action Bar */}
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
                onCheckShopee={() => setIsLiveCheckerOpen(true)}
                isTrashMode={accountFilters.status === 'TRASH'}
              />
            </div>
          )}

          {/* TAB 2.5: CENTRALIZED GOOGLE DRIVE INGRESS HUB */}
          {activeTab === 'ingress' && (
            <DriveIngressHub
              onSyncComplete={() => {
                fetchAccounts(1);
                fetchDashboardStats();
              }}
              showToast={showToast}
            />
          )}

          {/* TAB 3: OFFLINE IMPORT & DUPLICATE CLEANER */}
          {activeTab === 'import' && (
            <div className="space-y-4 animate-fadeIn pb-10">
              {/* 🧭 Top Action Bar: Platform Selector & Duplicate Clean Actions */}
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
                        onClick={() => { setImportPlatform(value); setImportPreviewData(null); }}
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

              {/* 1-Click Local Collected .TXT Importer Card (136 Files) */}
              {localTxtInfo?.exists && (
                <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20 shadow-sm space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-2">
                        <Database className="w-4 h-4" />
                        <span>Kho File .TXT Đã Gom Trên Máy Tính ({localTxtInfo.total_files} files · {localTxtInfo.total_lines?.toLocaleString()} dòng)</span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Thư mục: <code className="font-mono text-amber-600 dark:text-amber-300">data/collected_accounts_txt</code> (Shopee: {localTxtInfo.by_folder?.shopee?.files || 0} file · TikTok: {localTxtInfo.by_folder?.tiktok?.files || 0} file · Chưa gắn nhãn: {localTxtInfo.by_folder?.chua_gan_nhan?.files || 0} file)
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
                        <span>Nạp Vào Kho (RAW & CORE)</span>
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

              {/* Upload Card */}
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
                        Định dạng hỗ trợ: TXT (User|Pass|Mail|Cookie...), Excel .xlsx (Shopee, TikTok, Boxphone)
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

              {/* Preview Table & Commit */}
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
          )}

          {/* TAB 4: QUICK LOOKUP */}
          {activeTab === 'lookup' && (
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

              {/* Lookup Results */}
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
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] px-2 py-0.5 rounded font-bold bg-purple-500/20 text-purple-300">
                              {r.status}
                            </span>
                            <button
                              onClick={() => setSelectedAccountDetail(r)}
                              className="text-xs text-purple-400 hover:underline"
                            >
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
          )}

          {/* TAB: SANITATION HUB */}
          {activeTab === 'sanitation' && (
            <AccountSanitationView 
              userRole={userRole} 
              onRefreshGlobalStats={fetchDashboardStats} 
              onNavigateToAccounts={(category) => {
                if (category === 'corrupted') {
                  const updatedFilters = { ...accountFilters, data_quality: 'corrupted', status: 'ALL' };
                  setAccountFilters(updatedFilters);
                  fetchAccounts(1, updatedFilters);
                } else if (category === 'missing_core') {
                  const updatedFilters = { ...accountFilters, data_quality: 'missing_core', status: 'ALL' };
                  setAccountFilters(updatedFilters);
                  fetchAccounts(1, updatedFilters);
                } else if (category === 'trash') {
                  const updatedFilters = { ...accountFilters, status: 'TRASH', data_quality: '' };
                  setAccountFilters(updatedFilters);
                  fetchAccounts(1, updatedFilters);
                } else if (category === 'blacklisted') {
                  const updatedFilters = { ...accountFilters, status: 'BLACKLISTED', data_quality: '' };
                  setAccountFilters(updatedFilters);
                  fetchAccounts(1, updatedFilters);
                }
                handleTabChange('accounts');
              }}
              showToast={showToast}
            />
          )}

          {/* TAB 6: BACKUPS & DISASTER RECOVERY */}
          {activeTab === 'backups' && (
            <div className="space-y-4 animate-fadeIn pb-10">
              {/* 🧭 Top Action Bar: Clean, sleek, no duplicate header */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-teal-500 animate-pulse" />
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
                    Bảo Vệ Dữ Liệu & Snapshot Tự Động (Disaster Recovery)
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

              {/* Backups List */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden shadow-sm">
                <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Kho Lưu Trữ Snapshot Gzip (.json.gz)
                  </span>
                  <span className="text-[11px] text-slate-500 font-mono">
                    Nén toàn bộ Accounts, Batches, Audit Logs
                  </span>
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
                            <div className="font-bold text-slate-900 dark:text-slate-100 text-xs font-mono truncate">
                              {b.fileName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                              Dung lượng: <strong className="text-teal-600 dark:text-teal-400">{b.size_mb} MB</strong> · Thời gian: {new Date(b.createdAt).toLocaleString('vi-VN')}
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
          )}

          {/* End of 7 Core Modules */}
        </main>
      </div>
    </div>
  );
}
