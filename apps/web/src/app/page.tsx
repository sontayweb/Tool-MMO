'use client';

import React, { useState, useEffect } from 'react';
import { Sparkles, CheckCircle, AlertTriangle, Activity } from 'lucide-react';
import { api, getToken, removeToken, getRole, getTeam, getDisplayName } from '../lib/api';

import { Sidebar, TabType } from '../components/layout/Sidebar';
import { TopBar } from '../components/layout/TopBar';
import { AppModals } from '../components/layout/AppModals';
import { LoginView } from '../components/auth/LoginView';
import { DashboardOverview } from '../components/dashboard/DashboardOverview';
import { AccountsWorkspaceView, DEFAULT_ACCOUNT_FILTERS } from '../components/accounts/AccountsWorkspaceView';
import { AccountFiltersState } from '../components/accounts/AccountFilters';
import { AccountSanitationView } from '../components/accounts/AccountSanitationView';
import { DriveIngressHub } from '../components/ingress/DriveIngressHub';
import { ImportWorkspaceView } from '../components/import/ImportWorkspaceView';
import { LookupWorkspaceView } from '../components/lookup/LookupWorkspaceView';
import { BackupsWorkspaceView } from '../components/backups/BackupsWorkspaceView';

const VALID_TABS: TabType[] = ['overview', 'accounts', 'ingress', 'import', 'lookup', 'sanitation', 'backups'];

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [authChecking, setAuthChecking] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userRole, setUserRole] = useState('');
  const [userTeam, setUserTeam] = useState('');
  const [userDisplayName, setUserDisplayName] = useState('');

  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isSmartExportOpen, setIsSmartExportOpen] = useState(false);
  const [isAddAccountOpen, setIsAddAccountOpen] = useState(false);
  const [isLiveCheckerOpen, setIsLiveCheckerOpen] = useState(false);

  const [stats, setStats] = useState<any>(null);
  const [analytics, setAnalytics] = useState<any>(null);
  const [ecosystem, setEcosystem] = useState<any>(null);
  const [vendorPnL, setVendorPnL] = useState<any>(null);
  const [isRefreshingGlobal, setIsRefreshingGlobal] = useState(false);

  const [accountFilters, setAccountFilters] = useState<AccountFiltersState>(DEFAULT_ACCOUNT_FILTERS);
  const [accountsRefreshKey, setAccountsRefreshKey] = useState(0);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
  const [selectedAccountDetail, setSelectedAccountDetail] = useState<any | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error' | 'info'>('success');

  const [confirmDialog, setConfirmDialog] = useState<any>({ isOpen: false, title: '', message: '', onConfirm: () => {} });
  const [inputDialog, setInputDialog] = useState<any>({ isOpen: false, title: '', onSubmit: () => {} });

  const showToast = (msg: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    showToast(`Đã sao chép ${label} vào bộ nhớ tạm!`, 'success');
  };

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('arms_theme', nextTheme);
  };

  const handleTabChange = (newTab: TabType) => {
    setActiveTab(newTab);
    try {
      localStorage.setItem('arms_active_tab', newTab);
      window.history.replaceState(null, '', '#' + newTab);
    } catch {}
  };

  const fetchDashboardStats = async () => {
    try {
      setIsRefreshingGlobal(true);
      const [statsData, analyticsData, ecosystemData, pnlData] = await Promise.all([
        api.getStats(),
        api.getAnalytics().catch(() => null),
        api.getEcosystemOverview().catch(() => null),
        api.getVendorPnL(undefined, 10).catch(() => null),
      ]);
      setStats(statsData);
      setAnalytics(analyticsData);
      setEcosystem(ecosystemData);
      setVendorPnL(pnlData);
    } catch (err) {
      console.error('Failed to fetch dashboard stats', err);
    } finally {
      setIsRefreshingGlobal(false);
    }
  };

  useEffect(() => {
    const savedTheme = localStorage.getItem('arms_theme') as 'dark' | 'light';
    if (savedTheme) {
      setTheme(savedTheme);
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    if (getToken()) {
      setIsLoggedIn(true);
      setUserRole(getRole() || 'MEMBER');
      setUserTeam(getTeam() || 'ALL');
      setUserDisplayName(getDisplayName() || 'Thành Viên');

      const hashTab = window.location.hash.replace('#', '') as TabType;
      const savedTab = (localStorage.getItem('arms_active_tab') || 'overview') as TabType;
      setActiveTab(VALID_TABS.includes(hashTab) ? hashTab : VALID_TABS.includes(savedTab) ? savedTab : 'overview');
    }
    setAuthChecking(false);

    const onHashChange = () => {
      const hashTab = window.location.hash.replace('#', '') as TabType;
      if (VALID_TABS.includes(hashTab)) {
        setActiveTab(hashTab);
        try { localStorage.setItem('arms_active_tab', hashTab); } catch {}
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (isLoggedIn) {
      fetchDashboardStats();
      if (activeTab === 'accounts') setAccountsRefreshKey((k) => k + 1);
    }
  }, [isLoggedIn, activeTab]);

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
        setConfirmDialog((prev: any) => ({ ...prev, isOpen: false }));
        showToast('Đã đăng xuất an toàn.', 'info');
      },
    });
  };

  if (authChecking) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg-main)] text-[var(--text-primary)]">
        <div className="flex flex-col items-center gap-3 animate-pulse">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-cyan-500 p-0.5 shadow-xl">
            <div className="w-full h-full bg-[var(--bg-surface)] rounded-[14px] flex items-center justify-center border border-[var(--border-subtle)]">
              <Sparkles className="w-6 h-6 text-purple-400 animate-spin" style={{ animationDuration: '3s' }} />
            </div>
          </div>
          <div className="text-xs text-[var(--text-secondary)] font-semibold">Đang đồng bộ phiên làm việc...</div>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <LoginView
        onLoginSuccess={(res, uname) => {
          setIsLoggedIn(true);
          setUserRole(res.user?.role || res.role || 'OWNER');
          setUserTeam(res.user?.team || 'ALL');
          setUserDisplayName(res.user?.display_name || uname);
          showToast(`Chào mừng trở lại, ${res.user?.display_name || uname}!`, 'success');
        }}
      />
    );
  }

  const toastStyles =
    toastType === 'success'
      ? 'bg-emerald-950/95 text-emerald-300 border-emerald-500/40'
      : toastType === 'error'
      ? 'bg-rose-950/95 text-rose-300 border-rose-500/40'
      : 'bg-purple-950/95 text-purple-300 border-purple-500/40';

  return (
    <div className="h-screen flex overflow-hidden bg-[var(--bg-main)] text-title">
      {toastMessage && (
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl shadow-2xl text-xs font-bold flex items-center gap-2 animate-slideUp border ${toastStyles}`}>
          {toastType === 'success' && <CheckCircle className="w-4 h-4 text-emerald-400" />}
          {toastType === 'error' && <AlertTriangle className="w-4 h-4 text-rose-400" />}
          {toastType === 'info' && <Activity className="w-4 h-4 text-purple-400" />}
          <span>{toastMessage}</span>
        </div>
      )}

      <AppModals
        confirmDialog={confirmDialog}
        onCloseConfirm={() => setConfirmDialog((prev: any) => ({ ...prev, isOpen: false }))}
        inputDialog={inputDialog}
        onCloseInput={() => setInputDialog((prev: any) => ({ ...prev, isOpen: false }))}
        selectedAccountDetail={selectedAccountDetail}
        onCloseAccountDetail={() => setSelectedAccountDetail(null)}
        onCopyText={copyToClipboard}
        isSmartExportOpen={isSmartExportOpen}
        onCloseSmartExport={() => setIsSmartExportOpen(false)}
        isAddAccountOpen={isAddAccountOpen}
        onCloseAddAccount={() => setIsAddAccountOpen(false)}
        isLiveCheckerOpen={isLiveCheckerOpen}
        onCloseLiveChecker={() => setIsLiveCheckerOpen(false)}
        selectedUsernames={selectedUsernames}
        onDataChanged={() => {
          setAccountsRefreshKey((k) => k + 1);
          fetchDashboardStats();
        }}
        showToast={showToast}
      />

      <Sidebar
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        userRole={userRole}
        userDisplayName={userDisplayName}
        userTeam={userTeam}
        onLogout={handleLogout}
        theme={theme}
        toggleTheme={toggleTheme}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileDrawerOpen}
        setIsMobileOpen={setIsMobileDrawerOpen}
      />

      <div className="flex-1 flex flex-col h-screen min-w-0 overflow-hidden">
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

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6 min-w-0">
          {activeTab === 'overview' && (
            <DashboardOverview
              stats={stats}
              analytics={analytics}
              ecosystem={ecosystem}
              vendorPnL={vendorPnL}
              onNavigateTab={handleTabChange}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsWorkspaceView
              filters={accountFilters}
              setFilters={setAccountFilters}
              refreshKey={accountsRefreshKey}
              selectedUsernames={selectedUsernames}
              setSelectedUsernames={setSelectedUsernames}
              onViewDetail={setSelectedAccountDetail}
              onOpenAddAccount={() => setIsAddAccountOpen(true)}
              onOpenChecker={() => setIsLiveCheckerOpen(true)}
              onRefreshDashboard={fetchDashboardStats}
              onCopyText={copyToClipboard}
              showToast={showToast}
              openConfirm={(cfg) => setConfirmDialog((prev: any) => ({ ...prev, ...cfg }))}
              openInput={(cfg) => setInputDialog((prev: any) => ({ ...prev, ...cfg }))}
            />
          )}

          {activeTab === 'ingress' && (
            <DriveIngressHub
              onSyncComplete={() => {
                setAccountsRefreshKey((k) => k + 1);
                fetchDashboardStats();
              }}
              showToast={showToast}
            />
          )}

          {activeTab === 'import' && (
            <ImportWorkspaceView
              onRefreshDashboard={fetchDashboardStats}
              showToast={showToast}
              openConfirm={(cfg) => setConfirmDialog((prev: any) => ({ ...prev, ...cfg }))}
            />
          )}

          {activeTab === 'lookup' && (
            <LookupWorkspaceView onViewDetail={setSelectedAccountDetail} showToast={showToast} />
          )}

          {activeTab === 'sanitation' && (
            <AccountSanitationView
              userRole={userRole}
              onRefreshGlobalStats={fetchDashboardStats}
              onNavigateToAccounts={(category) => {
                if (category === 'corrupted' || category === 'missing_core') {
                  setAccountFilters((f) => ({ ...f, data_quality: category, status: 'ALL' }));
                } else if (category === 'trash') {
                  setAccountFilters((f) => ({ ...f, status: 'TRASH', data_quality: '' }));
                } else if (category === 'blacklisted') {
                  setAccountFilters((f) => ({ ...f, status: 'BLACKLISTED', data_quality: '' }));
                }
                setAccountsRefreshKey((k) => k + 1);
                handleTabChange('accounts');
              }}
              showToast={showToast}
            />
          )}

          {activeTab === 'backups' && (
            <BackupsWorkspaceView
              onRefreshDashboard={fetchDashboardStats}
              showToast={showToast}
              openConfirm={(cfg) => setConfirmDialog((prev: any) => ({ ...prev, ...cfg }))}
              openInput={(cfg) => setInputDialog((prev: any) => ({ ...prev, ...cfg }))}
            />
          )}
        </main>
      </div>
    </div>
  );
}
