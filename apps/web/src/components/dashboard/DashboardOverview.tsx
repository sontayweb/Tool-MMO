'use client';

import React from 'react';
import {
  Database,
  CheckCircle2,
  ShoppingCart,
  Check,
  Ban,
  Upload,
  Download,
  Archive,
  Trophy,
  Activity,
  Layers,
  Sparkles,
  TrendingUp,
  ShieldCheck,
  Zap,
  ShoppingBag,
  Music2,
  Mail,
  Globe,
} from 'lucide-react';
import { TabType } from '../layout/Sidebar';
import { PlatformDonut } from './PlatformDonut';

interface DashboardOverviewProps {
  stats: any;
  analytics: any;
  ecosystem?: any;
  vendorPnL?: any;
  onNavigateTab: (tab: TabType) => void;
  timeSeriesData?: any[];
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  stats,
  analytics,
  ecosystem,
  vendorPnL,
  onNavigateTab,
  timeSeriesData,
}) => {
  const total = stats?.total || 0;
  const available = stats?.available ?? stats?.by_status?.AVAILABLE ?? 0;
  const sold = stats?.sold ?? stats?.by_status?.SOLD ?? 0;
  const used = stats?.used ?? stats?.by_status?.USED ?? 0;
  const blacklist = stats?.blacklisted ?? stats?.by_status?.BLACKLISTED ?? 0;
  const errorCount = stats?.error ?? stats?.by_status?.ERROR ?? 0;

  const availableRate = total > 0 ? ((available / total) * 100).toFixed(1) : '0';
  const soldRate = total > 0 ? ((sold / total) * 100).toFixed(1) : '0';

  // Platforms (support both by_platform record and array formats)
  const byPlatform = stats?.by_platform || analytics?.by_platform || {};
  const shopeeCount =
    byPlatform.SHOPEE ??
    (Array.isArray(analytics?.platforms)
      ? analytics.platforms.find((p: any) => p._id === 'SHOPEE')?.count
      : analytics?.platforms?.SHOPEE) ??
    0;
  const tiktokCount =
    byPlatform.TIKTOK ??
    (Array.isArray(analytics?.platforms)
      ? analytics.platforms.find((p: any) => p._id === 'TIKTOK')?.count
      : analytics?.platforms?.TIKTOK) ??
    0;
  const mailCount = byPlatform.MAIL ?? 0;
  const facebookCount = byPlatform.FACEBOOK ?? 0;
  const otherCount = byPlatform.OTHER ?? 0;

  const shopeeRate = total > 0 ? ((shopeeCount / total) * 100).toFixed(1) : '0';
  const tiktokRate = total > 0 ? ((tiktokCount / total) * 100).toFixed(1) : '0';
  const mailRate = total > 0 ? ((mailCount / total) * 100).toFixed(1) : '0';
  const facebookRate = total > 0 ? ((facebookCount / total) * 100).toFixed(1) : '0';

  // Real Health stats from MongoDB (không cộng dồn errorCount vào DEAD để tránh đếm trùng!)
  const byHealth = stats?.by_health || analytics?.by_health || {};
  const realLiveCount = byHealth.LIVE || 0;
  const realSoftDeadCount = (byHealth.SOFT_DEAD || 0) + (byHealth.IVS_PENDING || 0);
  const realDeadCount = byHealth.DEAD || 0;
  const realUnknownCount = byHealth.UNKNOWN ?? Math.max(0, total - realLiveCount - realSoftDeadCount - realDeadCount);

  // Quality metrics
  const quality = stats?.quality || analytics?.quality || {};
  const hasCookieRate = total > 0 ? (((quality.has_cookie || 0) / total) * 100).toFixed(1) : '0';
  const hasEmailRate = total > 0 ? (((quality.has_email || 0) / total) * 100).toFixed(1) : '0';
  const hasTokenRate = total > 0 ? (((quality.has_token || 0) / total) * 100).toFixed(1) : '0';

  // Top buyers
  const topBuyers = stats?.top_buyers || analytics?.top_buyers || [];

  const corruptedCount = ecosystem?.integrity?.corrupted_active ?? 0;
  const mailVault = ecosystem?.mail_vault || null;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Real Data Integrity Alert Banner (chỉ cảnh báo đỏ khi thực sự có bản ghi lỗi cấu trúc!) */}
      {corruptedCount > 0 && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-rose-500/20 flex items-center justify-center">
              <Ban className="w-5 h-5 text-rose-500" />
            </div>
            <div>
              <div className="text-sm font-bold">Phát hiện {corruptedCount.toLocaleString('vi-VN')} tài khoản lỗi cấu trúc cần làm sạch!</div>
              <div className="text-xs mt-0.5">Mở tab "Làm Sạch & Giải Cứu" để tự động khôi phục hoặc cô lập.</div>
            </div>
          </div>
          <button
            onClick={() => onNavigateTab('sanitation')}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl transition-colors"
          >
            Giải Cứu Ngay
          </button>
        </div>
      )}

      {/* ARMS V2.5 Unified Ecosystem Telemetry Strip */}
      {ecosystem && (
        <div className="app-card rounded-2xl p-4 border border-[var(--border-subtle)] bg-gradient-to-r from-indigo-500/5 via-purple-500/5 to-emerald-500/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-title flex items-center gap-2">
                  <span>Hệ Sinh Thái ARMS V{ecosystem.ecosystem_version || '4.0.0'}</span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-mono text-[10px] border border-emerald-500/25">
                    DB: {ecosystem.database || 'arms_v2'} · {corruptedCount === 0 ? '0 lỗi toàn vẹn' : `${corruptedCount} lỗi`}
                  </span>
                </div>
                <div className="text-[11px] text-desc mt-0.5">
                  Đồng bộ thời gian thực giữa DWH · Shopee Live-Checker · Outlook OAuth2 Vault · TikTok &amp; Exchange API
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                <span className="text-desc">OAuth2 Token: </span>
                <span className="font-bold text-cyan-400">{(mailVault?.oauth2_tokens_total || 0).toLocaleString('vi-VN')}</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                <span className="text-desc">IVS Sẵn Token Mở Khóa: </span>
                <span className="font-bold text-amber-400">{(mailVault?.ivs_ready_to_unlock_with_token || 0).toLocaleString('vi-VN')}</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                <span className="text-desc">Shopee Cookie: </span>
                <span className="font-bold text-orange-400">{(ecosystem?.shopee?.with_cookie || 0).toLocaleString('vi-VN')}</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                <span className="text-desc">Rác Đã Cách Ly: </span>
                <span className="font-bold text-slate-400">{(ecosystem?.integrity?.quarantined_junk || 0).toLocaleString('vi-VN')}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Total Accounts */}
        <div className="app-card rounded-2xl p-5 border border-[var(--border-subtle)] relative overflow-hidden group hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-desc">Tổng Kho Dữ Liệu</span>
            <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <Database className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-extrabold text-title font-mono tracking-tight">
              {total.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-purple-400 mt-1 flex items-center gap-1 font-medium">
              <TrendingUp className="w-3 h-3" />
              <span>100% tài nguyên</span>
            </div>
          </div>
        </div>

        {/* Available Accounts */}
        <div className="app-card rounded-2xl p-5 border border-[var(--border-subtle)] relative overflow-hidden group hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-desc">Sẵn Sàng Bán (Available)</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-extrabold text-emerald-400 font-mono tracking-tight">
              {available.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1 font-medium">
              <span>{availableRate}% tồn kho</span>
            </div>
          </div>
        </div>

        {/* Sold Accounts */}
        <div className="app-card rounded-2xl p-5 border border-[var(--border-subtle)] relative overflow-hidden group hover:border-cyan-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-desc">Đã Xuất Bán (Sold)</span>
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <ShoppingCart className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-extrabold text-cyan-400 font-mono tracking-tight">
              {sold.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-cyan-400 mt-1 flex items-center gap-1 font-medium">
              <span>{soldRate}% đã bán</span>
            </div>
          </div>
        </div>

        {/* Used Accounts */}
        <div className="app-card rounded-2xl p-5 border border-[var(--border-subtle)] relative overflow-hidden group hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-desc">Đã Dùng Nuôi (Used)</span>
            <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <Check className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-extrabold text-purple-400 font-mono tracking-tight">
              {used.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-desc mt-1 font-medium">Đang chạy tool</div>
          </div>
        </div>

        {/* Blacklisted Accounts */}
        <div className="app-card rounded-2xl p-5 border border-[var(--border-subtle)] relative overflow-hidden group hover:border-rose-500/40 transition-all col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-desc">Khóa / Hỏng (Blacklist)</span>
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <Ban className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-extrabold text-rose-400 font-mono tracking-tight">
              {blacklist.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-rose-400 mt-1 font-medium">Đã loại trừ an toàn</div>
          </div>
        </div>
      </div>

      {/* VISUAL CHARTS SECTION (Clean Real-Time Multi-Platform & Live Health Donuts) */}
      <div>
        <PlatformDonut
          shopeeCount={shopeeCount}
          tiktokCount={tiktokCount}
          mailCount={mailCount}
          facebookCount={facebookCount}
          otherCount={otherCount}
          stats={{ total }}
          healthStats={{
            live: realLiveCount,
            soft_dead: realSoftDeadCount,
            dead: realDeadCount,
            unknown: realUnknownCount
          }}
        />
      </div>

      {/* Main Grid: Platform breakdown, Quality index & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Platforms breakdown */}
        <div className="app-card rounded-2xl p-5 space-y-4 border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-title flex items-center gap-2">
              <Layers className="w-4 h-4 text-purple-400" />
              <span>Phân Loại Nền Tảng</span>
            </h3>
            <span className="text-[10px] text-desc font-mono">DWH Live</span>
          </div>

          <div className="space-y-3">
            {/* Shopee */}
            <div className="app-card-inner p-4 rounded-xl space-y-2 border border-[var(--border-subtle)]">
              <div className="flex justify-between items-center text-xs">
                <div className="flex items-center gap-1.5 font-bold text-orange-500 dark:text-orange-400">
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>SHOPEE</span>
                </div>
                <span className="font-mono font-bold text-title">{shopeeCount.toLocaleString('vi-VN')} TK ({shopeeRate}%)</span>
              </div>
              <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-amber-500 rounded-full transition-all duration-500"
                  style={{ width: `${shopeeRate}%` }}
                />
              </div>
            </div>

            {/* TikTok */}
            <div className="app-card-inner p-4 rounded-xl space-y-2 border border-[var(--border-subtle)]">
              <div className="flex justify-between items-center text-xs">
                <div className="flex items-center gap-1.5 font-bold text-cyan-500 dark:text-cyan-400">
                  <Music2 className="w-3.5 h-3.5" />
                  <span>TIKTOK</span>
                </div>
                <span className="font-mono font-bold text-title">{tiktokCount.toLocaleString('vi-VN')} TK ({tiktokRate}%)</span>
              </div>
              <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 rounded-full transition-all duration-500"
                  style={{ width: `${tiktokRate}%` }}
                />
              </div>
            </div>

            {/* Mail */}
            <div className="app-card-inner p-3.5 rounded-xl space-y-2 border border-[var(--border-subtle)]">
              <div className="flex justify-between items-center text-xs">
                <div className="flex items-center gap-1.5 font-bold text-emerald-500 dark:text-emerald-400">
                  <Mail className="w-3.5 h-3.5" />
                  <span>MAIL (Hotmail/Outlook)</span>
                </div>
                <span className="font-mono font-bold text-title">{mailCount.toLocaleString('vi-VN')} TK ({mailRate}%)</span>
              </div>
              <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                  style={{ width: `${mailRate}%` }}
                />
              </div>
            </div>

            {/* Facebook / Other */}
            {(facebookCount > 0 || otherCount > 0) && (
              <div className="app-card-inner p-3.5 rounded-xl space-y-2 border border-[var(--border-subtle)]">
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-blue-500 dark:text-blue-400">
                    <Globe className="w-3.5 h-3.5" />
                    <span>FACEBOOK / KHÁC</span>
                  </div>
                  <span className="font-mono font-bold text-title">
                    {(facebookCount + otherCount).toLocaleString('vi-VN')} TK ({facebookRate}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full transition-all duration-500"
                    style={{ width: `${total > 0 ? (((facebookCount + otherCount) / total) * 100).toFixed(1) : '0'}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Quality index */}
        <div className="app-card rounded-2xl p-5 space-y-4 border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-title flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Chất Lượng Dữ Liệu</span>
            </h3>
            <span className="text-[10px] text-emerald-400 font-bold">Chuẩn hóa 100%</span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="app-card-inner p-3 rounded-xl flex items-center justify-between border border-[var(--border-subtle)]">
              <span className="text-desc">Có Cookie Đầy Đủ</span>
              <span className="font-mono font-bold text-title">{quality.has_cookie?.toLocaleString('vi-VN') || 0} ({hasCookieRate}%)</span>
            </div>

            <div className="app-card-inner p-3 rounded-xl flex items-center justify-between border border-[var(--border-subtle)]">
              <span className="text-desc">Có Email Đầy Đủ</span>
              <span className="font-mono font-bold text-title">{quality.has_email?.toLocaleString('vi-VN') || 0} ({hasEmailRate}%)</span>
            </div>

            <div className="app-card-inner p-3 rounded-xl flex items-center justify-between border border-[var(--border-subtle)]">
              <span className="text-desc">Có Token Phiên (No-OTP)</span>
              <span className="font-mono font-bold text-title">{quality.has_token?.toLocaleString('vi-VN') || 0} ({hasTokenRate}%)</span>
            </div>
          </div>
        </div>

        {/* Quick Actions Panel */}
        <div className="app-card rounded-2xl p-5 space-y-4 border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-title flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              <span>Thao Tác Nhanh</span>
            </h3>
            <span className="text-[10px] text-desc font-mono">1-Click</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={() => onNavigateTab('accounts')}
              className="p-3 rounded-xl bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/25 text-purple-600 dark:text-purple-300 text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5"
            >
              <Database className="w-5 h-5" />
              <span>Kho Tài Khoản</span>
            </button>

            <button
              onClick={() => onNavigateTab('import')}
              className="p-3 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5"
            >
              <Upload className="w-5 h-5" />
              <span>Nhập File Offline</span>
            </button>

            <button
              onClick={() => onNavigateTab('ingress')}
              className="p-3 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/25 text-blue-600 dark:text-blue-300 text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5"
            >
              <Download className="w-5 h-5" />
              <span>Kéo Google Drive</span>
            </button>

            <button
              onClick={() => onNavigateTab('backups')}
              className="p-3 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 border border-teal-500/25 text-teal-600 dark:text-teal-300 text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5"
            >
              <Archive className="w-5 h-5" />
              <span>Sao Lưu DB</span>
            </button>
          </div>
        </div>
      </div>

      {/* Vendor / Source Settlement & Real-Time Net Margin PnL (ARMS-E16) */}
      {vendorPnL?.vendors?.length > 0 && (
        <div className="app-card rounded-2xl p-5 space-y-4 border border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-title flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span>Đối Soát Nguồn Cung &amp; Sổ Cái PnL (Top 6 Nguồn Lớn Nhất)</span>
            </h3>
            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-desc">
                Tổng vốn: <strong className="text-title">{(vendorPnL.totals?.total_cost || 0).toLocaleString('vi-VN')}đ</strong>
              </span>
              <span className="text-desc">
                Doanh thu: <strong className="text-emerald-400">{(vendorPnL.totals?.total_revenue || 0).toLocaleString('vi-VN')}đ</strong>
              </span>
              <span className="text-desc">
                Biên ròng: <strong className="text-cyan-400">{(vendorPnL.totals?.total_net_margin || 0).toLocaleString('vi-VN')}đ</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-desc uppercase">
                  <th className="py-2 pr-3">Nguồn / Nhà Cung Cấp</th>
                  <th className="py-2 px-2 text-right">Tổng TK</th>
                  <th className="py-2 px-2 text-right">LIVE</th>
                  <th className="py-2 px-2 text-right">IVS</th>
                  <th className="py-2 px-2 text-right">Lỗi / Claim</th>
                  <th className="py-2 pl-2 text-right">Biên Ròng (PnL)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] font-mono">
                {vendorPnL.vendors.slice(0, 6).map((v: any, idx: number) => (
                  <tr key={idx} className="hover:bg-white/[0.02]">
                    <td className="py-2 pr-3 font-sans font-semibold text-title max-w-[240px] truncate" title={v.vendor_name}>
                      {v.vendor_name}
                    </td>
                    <td className="py-2 px-2 text-right text-title">{v.total_accounts.toLocaleString('vi-VN')}</td>
                    <td className="py-2 px-2 text-right text-emerald-400">
                      {v.live_count.toLocaleString('vi-VN')} ({v.live_rate}%)
                    </td>
                    <td className="py-2 px-2 text-right text-amber-400">{v.ivs_count.toLocaleString('vi-VN')}</td>
                    <td className="py-2 px-2 text-right text-rose-400">{v.error_claimable_count.toLocaleString('vi-VN')}</td>
                    <td className={`py-2 pl-2 text-right font-bold ${v.net_margin >= 0 ? 'text-cyan-400' : 'text-rose-400'}`}>
                      {v.net_margin.toLocaleString('vi-VN')}đ
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Top Buyers Leaderboard */}
      {topBuyers.length > 0 && (
        <div className="app-card rounded-2xl p-5 space-y-4 border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-title flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              <span>Bảng Xếp Hạng Khách Mua Hàng Đầu (Top Buyers)</span>
            </h3>
            <span className="text-[10px] text-desc">Lũy kế bán hàng</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            {topBuyers.slice(0, 4).map((buyer: any, idx: number) => (
              <div
                key={idx}
                className="app-card-inner p-3.5 rounded-xl border border-[var(--border-subtle)] flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center font-bold text-amber-400 text-xs">
                    #{idx + 1}
                  </div>
                  <div>
                    <div className="font-bold text-title text-xs truncate">{buyer.name || buyer.buyer_name || buyer._id || 'Khách Mua Nhanh'}</div>
                    <div className="text-[10px] text-desc mt-0.5">Lượng mua</div>
                  </div>
                </div>
                <div className="font-mono font-bold text-cyan-400 text-sm">
                  {(buyer.total_purchased || buyer.count || 0).toLocaleString('vi-VN')} TK
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
