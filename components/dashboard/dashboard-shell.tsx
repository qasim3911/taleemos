'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { SIDEBAR_NAV_ITEMS, type SidebarNavItem } from '@/lib/navigation/sidebar-items';
import { isFeatureEntitled } from '@/lib/subscription/entitlements';
import { useSchool } from './school-context-provider';
import { useTheme } from '@/components/providers/theme-provider';
import { useToast } from '@/components/providers/toast-provider';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Bus,
  Calendar,
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  CreditCard,
  FileText,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  Shield,
  Smartphone,
  Sun,
  User,
  UserCog,
  UserPlus,
  Video,
  Wallet,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

/* Extended type — optional fields add kiye bina original type ko touch kiye */
type ExtendedNavItem = SidebarNavItem & {
  icon?: React.ComponentType<{ className?: string }>;
  description?: string;
  keywords?: string[];
};

interface NotificationPreview {
  id: string;
  title: string;
  body: string;
  category: string;
  created_at: string;
  is_read: boolean;
}

interface RecentPage {
  label: string;
  href: string;
  visitedAt: number;
}

const RECENT_PAGES_KEY = 'dashboard_recent_pages';
const MAX_RECENT_PAGES = 5;
const COUNTER_CACHE_TTL_MS = 30 * 1000; // 30 seconds
const REALTIME_DEBOUNCE_MS = 800;

/* Icon map — permissionKey se match karta hai */
const NAV_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  admissions: UserPlus,
  students: GraduationCap,
  parents: User,
  staff: UserCog,
  app_access: Smartphone,
  academics: BookOpen,
  attendance: CalendarCheck,
  fees: Wallet,
  payroll: CreditCard,
  exams: Award,
  homework: FileText,
  timetable: Calendar,
  online_classes: Video,
  library: BookOpen,
  transport: Bus,
  inventory: Package,
  certificates: Award,
  communication: Bell,
  reports: BarChart3,
  roles: Shield,
  audit_logs: ScrollText,
  subscription: CreditCard,
  support: HelpCircle,
  settings: Settings,
};

const getIcon = (item: ExtendedNavItem): React.ComponentType<{ className?: string }> =>
  item.icon ?? NAV_ICON_MAP[item.permissionKey] ?? LayoutDashboard;

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { school, member, entitlements } = useSchool();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();

  /* ── Sidebar State ── */
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [navQuery, setNavQuery] = useState('');

  /* ── Counters State ── */
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingLeavesCount, setPendingLeavesCount] = useState(0);
  const [openComplaintsCount, setOpenComplaintsCount] = useState(0);
  const [countersLoading, setCountersLoading] = useState(false);
  const [countersError, setCountersError] = useState<string | null>(null);
  const lastCounterFetchRef = useRef(0);

  /* ── UI State ── */
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const [showNotifPreview, setShowNotifPreview] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [networkOnline, setNetworkOnline] = useState(true);
  const [recentPages, setRecentPages] = useState<RecentPage[]>([]);
  const [notifPreviews, setNotifPreviews] = useState<NotificationPreview[]>([]);

  /* ── Refs ── */
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isFetchingCountersRef = useRef(false);
  const activeRef = useRef(true);

  /* ══════════════════════════════════════════════════════════════════
     NETWORK STATUS
     ══════════════════════════════════════════════════════════════════ */
  useEffect(() => {
    setNetworkOnline(navigator.onLine);
    const handleOnline = () => setNetworkOnline(true);
    const handleOffline = () => setNetworkOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  /* ══════════════════════════════════════════════════════════════════
     RECENT PAGES TRACKING
     ══════════════════════════════════════════════════════════════════ */
  useEffect(() => {
    try {
      const stored = localStorage.getItem(RECENT_PAGES_KEY);
      if (stored) setRecentPages(JSON.parse(stored));
    } catch {}
  }, []);

  useEffect(() => {
    const currentNav = SIDEBAR_NAV_ITEMS.find((item) => item.href === pathname);
    if (!currentNav) return;

    setRecentPages((prev) => {
      const filtered = prev.filter((p) => p.href !== pathname);
      const updated = [
        { label: currentNav.label, href: pathname, visitedAt: Date.now() },
        ...filtered,
      ].slice(0, MAX_RECENT_PAGES);
      try {
        localStorage.setItem(RECENT_PAGES_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, [pathname]);

  /* ══════════════════════════════════════════════════════════════════
     COUNTER LOADING
     ══════════════════════════════════════════════════════════════════ */
  const loadCounters = useCallback(async () => {
    const now = Date.now();
    if (now - lastCounterFetchRef.current < COUNTER_CACHE_TTL_MS) return;
    if (isFetchingCountersRef.current || !activeRef.current) return;
    isFetchingCountersRef.current = true;
    lastCounterFetchRef.current = now;
    setCountersLoading(true);

    try {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;

      const {
        data: { user },
      } = await supabase.auth.getUser();
      const myId = user?.id;

      const [ownRes, broadcastRes, receiptsRes, leavesRes, complaintsRes, notifPreviewRes] =
        await Promise.all([
          myId
            ? supabase
                .from('notifications')
                .select('id', { count: 'exact', head: true })
                .eq('school_id', school.id)
                .eq('recipient_user_id', myId)
                .eq('is_read', false)
            : Promise.resolve({ count: 0 }),
          supabase
            .from('notifications')
            .select('id, title, body, category, created_at, is_read')
            .eq('school_id', school.id)
            .is('recipient_user_id', null)
            .eq('is_read', false)
            .order('created_at', { ascending: false })
            .limit(5),
          myId
            ? supabase
                .from('notification_reads')
                .select('notification_id')
                .eq('user_id', myId)
                .eq('is_read', true)
            : Promise.resolve({ data: [] }),
          fetch('/api/leaves', { cache: 'no-store' }).catch(() => null),
          fetch('/api/complaints', { cache: 'no-store' }).catch(() => null),
          myId
            ? supabase
                .from('notifications')
                .select('id, title, body, category, created_at, is_read')
                .eq('school_id', school.id)
                .eq('recipient_user_id', myId)
                .order('created_at', { ascending: false })
                .limit(5)
            : Promise.resolve({ data: [] }),
        ]);

      if (!activeRef.current) return;

      const readIds = new Set((receiptsRes?.data ?? []).map((r: any) => r.notification_id));
      const broadcastUnread = ((broadcastRes as any)?.data ?? []).filter(
        (r: any) => !readIds.has(r.id)
      ).length;
      const totalUnread = (ownRes?.count ?? 0) + broadcastUnread;

      setUnreadCount(totalUnread);
      setNotifPreviews(
        [
          ...(notifPreviewRes?.data ?? []).slice(0, 3),
          ...((broadcastRes as any)?.data ?? [])
            .filter((r: any) => !readIds.has(r.id))
            .slice(0, 2),
        ].slice(0, 5)
      );

      if (leavesRes && leavesRes.ok) {
        const leaveData = await leavesRes.json().catch(() => null);
        if (leaveData?.summary && typeof leaveData.summary.pending === 'number') {
          setPendingLeavesCount(leaveData.summary.pending);
        }
      } else if (leavesRes) {
        setCountersError('Leaves API unavailable');
      }

      if (complaintsRes && complaintsRes.ok) {
        const compData = await complaintsRes.json().catch(() => null);
        if (compData?.summary && typeof compData.summary.open === 'number') {
          setOpenComplaintsCount(compData.summary.open);
        }
      } else if (complaintsRes) {
        setCountersError('Complaints API unavailable');
      }

      setCountersError(null);
    } catch (err) {
      if (activeRef.current) {
        setCountersError('Failed to load counters');
        console.error('[DashboardShell] Counter load error:', err);
      }
    } finally {
      isFetchingCountersRef.current = false;
      setCountersLoading(false);
    }
  }, [school.id]);

  const debouncedLoadCounters = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      void loadCounters();
    }, REALTIME_DEBOUNCE_MS);
  }, [loadCounters]);

  useEffect(() => {
    if (!school?.id) return;
    void loadCounters();

    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    const notifChannel = supabase
      .channel(`school-notif-${school.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `school_id=eq.${school.id}`,
        },
        debouncedLoadCounters
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notification_reads',
        },
        debouncedLoadCounters
      )
      .subscribe();

    const opsChannel = supabase
      .channel(`school-ops-${school.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'leave_requests',
          filter: `school_id=eq.${school.id}`,
        },
        debouncedLoadCounters
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'complaints',
          filter: `school_id=eq.${school.id}`,
        },
        debouncedLoadCounters
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'support_tickets',
          filter: `school_id=eq.${school.id}`,
        },
        debouncedLoadCounters
      )
      .subscribe();

    return () => {
      activeRef.current = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      supabase.removeChannel(notifChannel);
      supabase.removeChannel(opsChannel);
    };
  }, [loadCounters, debouncedLoadCounters, school.id]);

  /* ══════════════════════════════════════════════════════════════════
     KEYBOARD SHORTCUTS
     ══════════════════════════════════════════════════════════════════ */
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setShowGlobalSearch(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') {
        e.preventDefault();
        setShowQuickActions(true);
      }
      if (e.key === 'Escape') {
        setShowGlobalSearch(false);
        setShowQuickActions(false);
        setShowProfileDropdown(false);
        setShowNotifPreview(false);
        setShowLogoutConfirm(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  /* ══════════════════════════════════════════════════════════════════
     ACTIONS
     ══════════════════════════════════════════════════════════════════ */
  const handleLogout = async () => {
    const supabase = createSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    await fetch('/api/auth/session', { method: 'DELETE' }).catch(() => null);
    window.location.assign('/login');
  };

  const handleRefresh = () => {
    setIsRefreshing(true);
    router.refresh();
    void loadCounters();
    setTimeout(() => setIsRefreshing(false), 1000);
  };

  const handleThemeToggle = () => {
    toggleTheme();
    toast({
      title: `Theme changed to ${theme === 'dark' ? 'light' : 'dark'} mode`,
      variant: 'success',
    });
  };

  /* ══════════════════════════════════════════════════════════════════
     NAVIGATION FILTERING
     ══════════════════════════════════════════════════════════════════ */
  const visibleItems = useMemo(() => {
    return (SIDEBAR_NAV_ITEMS as ExtendedNavItem[]).filter((item) => {
      const hasPerm =
        member.role_name === 'School Owner' ||
        member.role_name === 'Owner' ||
        Boolean(member.permissions?.['*']) ||
        Boolean(member.permissions?.[item.permissionKey]);
      if (!hasPerm) return false;
      if (item.featureKey && !isFeatureEntitled(entitlements, item.featureKey)) return false;

      if (navQuery.trim()) {
        const q = navQuery.toLowerCase();
        const searchable = [
          item.label,
          item.description ?? '',
          ...(item.keywords ?? []),
          item.group,
        ]
          .join(' ')
          .toLowerCase();
        return searchable.includes(q);
      }
      return true;
    });
  }, [member, entitlements, navQuery]);

  const groupedItems = useMemo(() => {
    const groups = new Map<string, ExtendedNavItem[]>();
    for (const item of visibleItems) {
      const list = groups.get(item.group) ?? [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, [visibleItems]);

  const currentNav = SIDEBAR_NAV_ITEMS.find((item) => item.href === pathname);

  /* ══════════════════════════════════════════════════════════════════
     RENDER
     ══════════════════════════════════════════════════════════════════ */
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════
          SIDEBAR
          ═══════════════════════════════════════════════════════════════ */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 lg:static ${
          sidebarCollapsed ? 'w-16' : 'w-68'
        } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* School Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {school.logo_url ? (
              <img
                src={school.logo_url}
                alt={school.name_en}
                referrerPolicy="no-referrer"
                className="h-9 w-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-xs font-bold text-white">
                {school.name_en.slice(0, 2).toUpperCase()}
              </div>
            )}
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                  {school.name_en}
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {school.city} · {entitlements.planName}
                </p>
              </div>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="hidden lg:flex rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search */}
        {!sidebarCollapsed && (
          <div className="px-3 pt-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="Filter modules..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-800 dark:text-slate-200 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
          {groupedItems.map(([groupName, items]) => (
            <div key={groupName}>
              {!sidebarCollapsed && (
                <p className="px-2.5 pb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                  {groupName}
                </p>
              )}
              <div className="space-y-0.5">
                {items.map((item) => {
                  const active = pathname === item.href;
                  const Icon = getIcon(item);
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={() => setSidebarOpen(false)}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-teal-700 text-white dark:bg-teal-600'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      } ${sidebarCollapsed ? 'justify-center' : ''}`}
                      title={sidebarCollapsed ? item.label : undefined}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className="h-4 w-4 shrink-0" />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </div>
                      {!sidebarCollapsed &&
                        item.href === '/dashboard/leave-requests' &&
                        pendingLeavesCount > 0 && (
                          <span
                            className={`ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono-tabular text-[10px] font-bold ${
                              active ? 'bg-white text-teal-800' : 'bg-amber-500 text-white'
                            }`}
                          >
                            {pendingLeavesCount}
                          </span>
                        )}
                      {!sidebarCollapsed &&
                        item.href === '/dashboard/complaints' &&
                        openComplaintsCount > 0 && (
                          <span
                            className={`ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono-tabular text-[10px] font-bold ${
                              active ? 'bg-white text-teal-800' : 'bg-red-600 text-white'
                            }`}
                          >
                            {openComplaintsCount}
                          </span>
                        )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Recent Pages */}
          {!sidebarCollapsed && recentPages.length > 0 && (
            <div>
              <p className="px-2.5 pb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                Recently Visited
              </p>
              <div className="space-y-0.5">
                {recentPages.map((page) => (
                  <Link
                    key={page.href}
                    href={page.href}
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span className="truncate">{page.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </nav>

        {/* Logout */}
        <div className="border-t border-slate-200 dark:border-slate-800 p-3">
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className={`flex w-full items-center ${
              sidebarCollapsed ? 'justify-center' : 'justify-center gap-2'
            } rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
          >
            <LogOut className="h-3.5 w-3.5" />
            {!sidebarCollapsed && 'Logout'}
          </button>
        </div>
      </aside>

      {/* ═══════════════════════════════════════════════════════════════
          MAIN CONTENT
          ═══════════════════════════════════════════════════════════════ */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0 text-sm">
              <span className="text-slate-400 dark:text-slate-500">Portal</span>
              <span className="mx-2 text-slate-300 dark:text-slate-700">/</span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {currentNav?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Network Status */}
            <div
              className={`hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold ${
                networkOnline
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
              }`}
            >
              {networkOnline ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {networkOnline ? 'Online' : 'Offline'}
            </div>

            {/* Notifications Bell with Preview */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNotifPreview(!showNotifPreview);
                  setShowProfileDropdown(false);
                  setShowQuickActions(false);
                }}
                className="relative rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 font-mono-tabular text-[10px] font-bold text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifPreview && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-50">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <p className="font-semibold text-sm">Notifications</p>
                    <Link
                      href="/dashboard/notifications"
                      onClick={() => setShowNotifPreview(false)}
                      className="text-xs text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      View All
                    </Link>
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    {notifPreviews.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-slate-500">
                        No new notifications
                      </p>
                    ) : (
                      notifPreviews.map((n) => (
                        <Link
                          key={n.id}
                          href="/dashboard/notifications"
                          onClick={() => setShowNotifPreview(false)}
                          className={`block px-4 py-3 border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 ${
                            !n.is_read ? 'bg-teal-50/30 dark:bg-teal-950/20' : ''
                          }`}
                        >
                          <p className="font-semibold text-xs truncate">{n.title}</p>
                          <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{n.body}</p>
                          <p className="text-[10px] text-slate-400 mt-1">
                            {new Date(n.created_at).toLocaleString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={handleRefresh}
              title="Refresh"
              aria-label="Refresh page"
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>

            {/* Quick Actions */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowQuickActions(!showQuickActions);
                  setShowProfileDropdown(false);
                  setShowNotifPreview(false);
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Quick Actions"
              >
                <Plus className="h-4 w-4" />
              </button>
              {showQuickActions && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-50">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <p className="font-semibold text-sm">Quick Actions</p>
                    <p className="text-[10px] text-slate-500">Press Ctrl+N</p>
                  </div>
                  <div className="py-2">
                    {[
                      { label: 'New Student', href: '/dashboard/admissions', icon: GraduationCap },
                      { label: 'New Fee Voucher', href: '/dashboard/fees', icon: FileText },
                      { label: 'New Exam', href: '/dashboard/exams', icon: Zap },
                      { label: 'Send Notification', href: '/dashboard/notifications', icon: Bell },
                    ].map((action) => {
                      const Icon = action.icon;
                      return (
                        <Link
                          key={action.href}
                          href={action.href}
                          onClick={() => setShowQuickActions(false)}
                          className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Icon className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                          <span className="text-xs font-medium">{action.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={handleThemeToggle}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {/* User Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowProfileDropdown(!showProfileDropdown);
                  setShowNotifPreview(false);
                  setShowQuickActions(false);
                }}
                className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">
                  {member.full_name?.slice(0, 2).toUpperCase() || 'U'}
                </div>
                <div className="hidden sm:block text-left">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">
                    {member.full_name}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">{member.role_name}</p>
                </div>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {showProfileDropdown && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-50">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <p className="font-semibold text-sm truncate">{member.full_name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{member.email}</p>
                    <p className="text-[10px] text-slate-400 mt-1">{member.role_name}</p>
                  </div>
                  <div className="py-2">
                    <Link
                      href="/dashboard/settings"
                      onClick={() => setShowProfileDropdown(false)}
                      className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <User className="h-4 w-4" />
                      <span className="text-xs">My Profile</span>
                    </Link>
                    <Link
                      href="/dashboard/settings"
                      onClick={() => setShowProfileDropdown(false)}
                      className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Settings className="h-4 w-4" />
                      <span className="text-xs">Settings</span>
                    </Link>
                    <Link
                      href="/dashboard/roles"
                      onClick={() => setShowProfileDropdown(false)}
                      className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Shield className="h-4 w-4" />
                      <span className="text-xs">Permissions</span>
                    </Link>
                    <Link
                      href="/dashboard/support"
                      onClick={() => setShowProfileDropdown(false)}
                      className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <HelpCircle className="h-4 w-4" />
                      <span className="text-xs">Help & Support</span>
                    </Link>
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-800 py-2">
                    <button
                      onClick={() => {
                        setShowProfileDropdown(false);
                        setShowLogoutConfirm(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <LogOut className="h-4 w-4" />
                      <span className="text-xs font-semibold">Logout</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Restricted Entitlement Banner */}
        {entitlements.isRestricted && (
          <div className="border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 sm:px-6 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{entitlements.restrictionReason}</span>
            </div>
            <Link
              href="/dashboard/subscription"
              className="font-semibold underline whitespace-nowrap"
            >
              Manage Subscription
            </Link>
          </div>
        )}

        {/* Counters Error Banner */}
        {countersError && (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-4 sm:px-6 py-2 text-xs text-slate-600 dark:text-slate-400 flex items-center justify-between gap-2">
            <span>⚠ {countersError} — counters may be stale</span>
            <button
              onClick={() => void loadCounters()}
              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 print:p-0 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: LOGOUT CONFIRMATION
          ═══════════════════════════════════════════════════════════════ */}
      {showLogoutConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setShowLogoutConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
                <LogOut className="h-5 w-5 text-red-600" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold">Confirm Logout</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Are you sure you want to logout? Any unsaved changes will be lost.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleLogout}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Yes, Logout
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: GLOBAL SEARCH
          ═══════════════════════════════════════════════════════════════ */}
      {showGlobalSearch && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-20"
          onClick={() => setShowGlobalSearch(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
              <Search className="h-5 w-5 text-slate-400" />
              <input
                autoFocus
                placeholder="Search students, teachers, fees, modules..."
                className="flex-1 bg-transparent text-sm focus:outline-none"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowGlobalSearch(false);
                }}
              />
              <kbd className="hidden sm:inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[10px] text-slate-500">
                <Command className="h-3 w-3" />K
              </kbd>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500 mb-2">Quick Navigation</p>
              <div className="space-y-1">
                {SIDEBAR_NAV_ITEMS.slice(0, 8).map((item) => {
                  const Icon = getIcon(item as ExtendedNavItem);
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={() => setShowGlobalSearch(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Icon className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                      <span className="text-sm">{item.label}</span>
                      <span className="ml-auto text-[10px] text-slate-400">{item.group}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}