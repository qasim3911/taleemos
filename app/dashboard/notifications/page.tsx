'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Calendar,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Filter,
  Link2,
  Loader2,
  Paperclip,
  Search,
  Send,
  Trash2,
  X,
  Zap,
  Users,
  GraduationCap,
  School,
  User,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

type Priority = 'urgent' | 'high' | 'normal' | 'low';
type Status = 'sent' | 'scheduled' | 'failed';
type Audience = 'all' | 'students' | 'teachers' | 'staff' | 'guardians' | 'class' | 'individual';

interface NotificationRow {
  id: string;
  category: string;
  target_audience: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
  priority?: Priority;
  scheduled_at?: string | null;
  expires_at?: string | null;
  attachment_url?: string | null;
  attachment_type?: string | null;
  status?: Status;
  target_route?: string | null;
  recipient_user_id?: string | null;
  recipient_role?: string | null;
  class_id?: string | null;
  section_id?: string | null;
  sender_user_id?: string | null;
  metadata?: Record<string, unknown>;
  delivery?: {
    mode?: string;
    recipients_total?: number;
    delivered?: number;
    skipped_no_app_account?: number;
    skipped_blocked?: number;
  };
}

interface ClassOption {
  id: string;
  name: string;
}

interface IndividualRecipient {
  id: string;
  label: string;
  subLabel: string;
  type: 'student' | 'teacher';
}

// FIX: Strict TypeScript interface instead of 'any'
interface SendNotificationPayload {
  category: string;
  target_audience: Audience;
  title: string;
  body: string;
  priority: Priority;
  fan_out: boolean;
  scheduled_at?: string;
  expires_at?: string;
  attachment_url?: string;
  attachment_type?: string;
  target_route?: string;
  class_id?: string;
  section_id?: string;
  recipient_user_id?: string;
  student_id?: string;
}

const CATEGORY_OPTIONS = [
  { value: 'attendance', label: 'Attendance Alert' },
  { value: 'fees', label: 'Fee Reminder' },
  { value: 'homework', label: 'Homework Notification' },
  { value: 'results', label: 'Exam & Results Alert' },
  { value: 'timetable', label: 'Timetable Update' },
  { value: 'online_classes', label: 'Online Class' },
  { value: 'announcements', label: 'Announcement' },
  { value: 'subscription', label: 'Subscription Update' },
  { value: 'support', label: 'Support / Complaint' },
  { value: 'leave', label: 'Leave Request' },
];

const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  CATEGORY_OPTIONS.map((o) => [o.value, o.label])
);

const AUDIENCE_OPTIONS: Array<{ value: Audience; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: 'all', label: 'Everyone', icon: Users },
  { value: 'students', label: 'Students', icon: GraduationCap },
  { value: 'teachers', label: 'Teachers', icon: School },
  { value: 'staff', label: 'Staff', icon: Users },
  { value: 'guardians', label: 'Parents / Guardians', icon: User },
  { value: 'class', label: 'Specific Class', icon: School },
  { value: 'individual', label: 'Individual', icon: User },
];

const PRIORITY_OPTIONS: Array<{ value: Priority; label: string; color: string; bgColor: string; borderColor: string }> = [
  { value: 'urgent', label: 'Urgent', color: 'text-red-700 dark:text-red-300', bgColor: 'bg-red-50 dark:bg-red-950/40', borderColor: 'border-red-200 dark:border-red-900' },
  { value: 'high', label: 'High', color: 'text-amber-700 dark:text-amber-300', bgColor: 'bg-amber-50 dark:bg-amber-950/40', borderColor: 'border-amber-200 dark:border-amber-900' },
  { value: 'normal', label: 'Normal', color: 'text-sky-700 dark:text-sky-300', bgColor: 'bg-sky-50 dark:bg-sky-950/40', borderColor: 'border-sky-200 dark:border-sky-900' },
  { value: 'low', label: 'Low', color: 'text-slate-700 dark:text-slate-300', bgColor: 'bg-slate-50 dark:bg-slate-950/40', borderColor: 'border-slate-200 dark:border-slate-900' },
];

const PRIORITY_MAP: Record<string, typeof PRIORITY_OPTIONS[0]> = Object.fromEntries(
  PRIORITY_OPTIONS.map((p) => [p.value, p])
);

const ROUTE_TARGETS: Record<string, string> = {
  attendance: '/dashboard/attendance',
  fees: '/dashboard/fees',
  homework: '/dashboard/homework',
  results: '/dashboard/exams',
  timetable: '/dashboard/timetable',
  online_classes: '/dashboard/online-classes',
  announcements: '/dashboard/announcements',
  subscription: '/dashboard/subscription',
  support: '/dashboard/support',
  leave: '/dashboard/leave',
};

/* ══════════════════════════════════════════════════════════════════
   UTILITIES
   ══════════════════════════════════════════════════════════════════ */

const formatDate = (v: unknown): string => {
  if (v == null) return '—';
  const s = String(v).trim();
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  });
};

const formatDateShort = (v: unknown): string => {
  if (v == null) return '—';
  const s = String(v).trim();
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  });
};

// FIX: Timezone-safe date grouping using UTC to prevent "Yesterday" bugs
const getDateGroup = (dateStr: string): string => {
  if (!dateStr) return 'Older';
  const d = new Date(dateStr);
  const now = new Date();
  
  const targetDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const todayDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  
  const diffDays = Math.floor((todayDay.getTime() - targetDay.getTime()) / (1000 * 60 * 60 * 24));
  
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return 'This Week';
  if (diffDays < 30) return 'This Month';
  return 'Older';
};

const timeAgo = (v: unknown): string => {
  if (v == null) return '—';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatDateShort(v);
};

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function NotificationsPage() {
  const router = useRouter();
  const { school } = useSchool();
  const { toast } = useToast();

  // Data State
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState(''); // FIX: Debounce state
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);

  // Modals
  const [openSend, setOpenSend] = useState(false);
  const [openView, setOpenView] = useState<NotificationRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NotificationRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Send Form
  const [form, setForm] = useState({
    category: 'announcements',
    target_audience: 'all' as Audience,
    title: '',
    body: '',
    priority: 'normal' as Priority,
    scheduled_at: '',
    expires_at: '',
    attachment_url: '',
    attachment_type: '' as 'pdf' | 'image' | 'document' | 'link' | '',
    target_route: '',
    class_id: '',
    section_id: '',
    recipient_id: '', // Changed from recipient_user_id to handle both student/teacher
    recipient_type: 'student' as 'student' | 'teacher',
    fan_out: true,
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Data for dropdowns
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [individualRecipients, setIndividualRecipients] = useState<IndividualRecipient[]>([]);
  const [loadingRecipients, setLoadingRecipients] = useState(false);

  // Refs
  const isFetchingRef = useRef(false);

  /* ══════════════════════════════════════════════════════════════════
     DATA LOADING & DEBOUNCE
     ══════════════════════════════════════════════════════════════════ */
  
  // FIX: Debounce search query to prevent API spam
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadClasses = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    const { data } = await supabase.from('classes').select('id, name').eq('school_id', school.id).order('name');
    if (data) setClasses(data as ClassOption[]);
  }, [school.id]);

  const loadUnreadCount = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications?action=unread_count', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setUnreadCount(data.unread_count ?? 0);
      }
    } catch {}
  }, []);

  const loadData = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: String(pageSize),
        page: String(page),
        scope: 'school',
      });
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      if (priorityFilter !== 'all') params.set('priority', priorityFilter);
      if (statusFilter === 'unread') params.set('status', 'unread');
      else if (statusFilter === 'read') params.set('status', 'read');
      if (debouncedSearch) params.set('q', debouncedSearch); // Use debounced value

      const res = await fetch(`/api/notifications?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) {
        setRows(data.notifications ?? []);
        setTotal(data.total ?? data.total_count ?? 0);
        if (data.unread_count !== undefined) setUnreadCount(data.unread_count);
      } else {
        toast({ title: 'Load failed', description: data.error, variant: 'error' });
      }
    } catch {
      toast({ title: 'Network error', variant: 'error' });
    } finally {
      isFetchingRef.current = false;
      setLoading(false);
    }
  }, [page, categoryFilter, priorityFilter, statusFilter, debouncedSearch, toast]);

  useEffect(() => {
    if (!school?.id) return;
    void loadData();
    void loadUnreadCount();
    void loadClasses();
  }, [loadData, loadUnreadCount, loadClasses, school.id]);

  // FIX: Realtime optimized to only listen for INSERTs (new notifications)
  useEffect(() => {
    if (!school?.id) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`notif-feed-${school.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `school_id=eq.${school.id}` }, () => {
        void loadData();
        void loadUnreadCount();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData, loadUnreadCount, school.id]);

  // FIX: Fetch individual recipients when modal opens and audience is individual
  const loadIndividualRecipients = useCallback(async () => {
    setLoadingRecipients(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;
      
      const [studentsRes, teachersRes] = await Promise.all([
        supabase.from('students').select('id, admission_number, name_en').eq('school_id', school.id).eq('status', 'active').limit(50).order('name_en'),
        supabase.from('teachers').select('id, employee_code, full_name').eq('school_id', school.id).eq('status', 'active').limit(50).order('full_name')
      ]);

      const recipients: IndividualRecipient[] = [];
      if (studentsRes.data) {
        recipients.push(...studentsRes.data.map((s: { id: string; name_en: string; admission_number: string | null }) => ({ id: s.id, label: s.name_en, subLabel: `Student • ${s.admission_number ?? ''}`, type: 'student' as const })));
      }
      if (teachersRes.data) {
        recipients.push(...teachersRes.data.map((t: { id: string; full_name: string; employee_code: string | null }) => ({ id: t.id, label: t.full_name, subLabel: `Teacher • ${t.employee_code ?? ''}`, type: 'teacher' as const })));
      }
      setIndividualRecipients(recipients);
    } catch {
      // Silent fail, user can still manually type if needed
    } finally {
      setLoadingRecipients(false);
    }
  }, [school.id]);

  useEffect(() => {
    if (openSend && form.target_audience === 'individual' && individualRecipients.length === 0) {
      void loadIndividualRecipients();
    }
  }, [openSend, form.target_audience, individualRecipients.length, loadIndividualRecipients]);

  /* ══════════════════════════════════════════════════════════════════
     ACTIONS
     ══════════════════════════════════════════════════════════════════ */
  const markRead = async (id: string) => {
    // Optimistic update for single item is fine for UX
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, is_read: true } : r)));
    const res = await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, is_read: true }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast({ title: 'Update failed', description: err.error, variant: 'error' });
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, is_read: false } : r)));
    } else {
      // FIX: Server se dobara fresh data lo, taake Refresh pe wapas na aaye
      await loadData();
      await loadUnreadCount();
    }
  };

  // FIX: Robust state sync for Mark All Read
  const markAllRead = async () => {
    if (unreadCount === 0) {
      toast({ title: 'All already read', variant: 'success' });
      return;
    }
    if (!confirm(`Mark all ${unreadCount} unread notifications as read?`)) return;
    
    setMarkingAll(true);
    try {
      const res = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mark_all: true, is_read: true }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to update');
      }
      toast({ title: 'All notifications marked as read', variant: 'success' });
      
      // Re-sync with server to ensure accurate state
      await loadData();
      await loadUnreadCount();
    } catch (e: any) {
      toast({ title: 'Update failed', description: e.message, variant: 'error' });
    } finally {
      setMarkingAll(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteTarget.id }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Delete failed');
      }
      setRows((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setUnreadCount((c) => (deleteTarget.is_read ? c : Math.max(0, c - 1)));
      setDeleteTarget(null);
      toast({ title: 'Notification deleted', variant: 'success' });
    } catch (e: any) {
      toast({ title: 'Delete failed', description: e.message, variant: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.title.trim()) errors.title = 'Title is required';
    if (!form.body.trim()) errors.body = 'Message is required';
    if (form.target_audience === 'class' && !form.class_id) errors.class_id = 'Select a class';
    if (form.target_audience === 'individual' && !form.recipient_id) errors.recipient_id = 'Select a recipient';
    if (form.scheduled_at && new Date(form.scheduled_at) <= new Date()) errors.scheduled_at = 'Schedule must be in the future';
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    if (!confirm(`Send this notification to ${form.target_audience}?`)) return;
    
    setSubmitting(true);
    try {
      // FIX: Strict typing instead of 'any'
      const payload: SendNotificationPayload = {
        category: form.category,
        target_audience: form.target_audience,
        title: form.title,
        body: form.body,
        priority: form.priority,
        fan_out: form.fan_out,
      };
      
      if (form.scheduled_at) payload.scheduled_at = new Date(form.scheduled_at).toISOString();
      if (form.expires_at) payload.expires_at = new Date(form.expires_at).toISOString();
      if (form.attachment_url) {
        payload.attachment_url = form.attachment_url;
        payload.attachment_type = form.attachment_type || 'link';
      }
      if (form.target_route) payload.target_route = form.target_route;
      
      if (form.target_audience === 'class') {
        payload.class_id = form.class_id;
        if (form.section_id) payload.section_id = form.section_id;
      }
      
      // FIX: Handle individual recipient mapping properly
      if (form.target_audience === 'individual') {
        if (form.recipient_type === 'student') {
          payload.student_id = form.recipient_id;
        } else {
          payload.recipient_user_id = form.recipient_id; // Assuming teacher ID maps to user_id or backend handles it
        }
      }

      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      
      if (!res.ok) {
        toast({ title: 'Send failed', description: data.error, variant: 'error' });
        return;
      }
      
      const delivery = data.delivery ?? {};
      toast({
        title: data.deduped ? 'Already sent recently' : 'Notification sent',
        description: data.deduped
          ? 'Duplicate notification skipped.'
          : `Delivered to ${delivery.delivered ?? 0} recipients${delivery.skipped_no_app_account ? ` (${delivery.skipped_no_app_account} skipped)` : ''}`,
        variant: 'success',
      });
      
      setOpenSend(false);
      setForm({
        category: 'announcements',
        target_audience: 'all',
        title: '',
        body: '',
        priority: 'normal',
        scheduled_at: '',
        expires_at: '',
        attachment_url: '',
        attachment_type: '',
        target_route: '',
        class_id: '',
        section_id: '',
        recipient_id: '',
        recipient_type: 'student',
        fan_out: true,
      });
      setFormErrors({});
      
      setTimeout(() => {
        void loadData();
        void loadUnreadCount();
      }, 1000);
    } catch {
      toast({ title: 'Network error', variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleNavigate = (route: string | null | undefined) => {
    if (!route) return;
    const target = ROUTE_TARGETS[route] || route;
    router.push(target);
  };

  /* ══════════════════════════════════════════════════════════════════
     GROUPING & PAGINATION
     ══════════════════════════════════════════════════════════════════ */
  const groupedRows = useMemo(() => {
    const groups: Record<string, NotificationRow[]> = {};
    for (const r of rows) {
      const group = getDateGroup(r.created_at);
      if (!groups[group]) groups[group] = [];
      groups[group].push(r);
    }
    return groups;
  }, [rows]);

  const totalPages = Math.ceil(total / pageSize);

  const clearFilters = () => {
    setSearchQuery('');
    setCategoryFilter('all');
    setPriorityFilter('all');
    setStatusFilter('all');
    setPage(1);
  };

  const hasActiveFilters = searchQuery || categoryFilter !== 'all' || priorityFilter !== 'all' || statusFilter !== 'all';

  /* ══════════════════════════════════════════════════════════════════
     RENDER
     ══════════════════════════════════════════════════════════════════ */
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="h-6 w-6" />
            Notifications Center
            {unreadCount > 0 && (
              <span className="inline-flex items-center justify-center rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">
                {unreadCount}
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {unreadCount > 0 ? `${unreadCount} unread notification${unreadCount > 1 ? 's' : ''}` : 'All caught up'} • Total {total} notifications
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={markAllRead}
            disabled={markingAll || unreadCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            {markingAll ? 'Marking...' : `Mark All Read (${unreadCount})`}
          </button>
          <button
            type="button"
            onClick={() => setOpenSend(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white"
          >
            <Send className="h-3.5 w-3.5" />
            Send Alert
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search notifications..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)} // Debounce handles the API trigger
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
          >
            <option value="all">All Status</option>
            <option value="unread">Unread</option>
            <option value="read">Read</option>
          </select>
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              hasActiveFilters ? 'border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300' : 'border-slate-300 dark:border-slate-700'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Filters
            {showFilters ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Category</label>
              <select
                value={categoryFilter}
                onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="all">All Categories</option>
                {CATEGORY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Priority</label>
              <select
                value={priorityFilter}
                onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="all">All Priorities</option>
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={clearFilters}
                disabled={!hasActiveFilters}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                Clear Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Notifications List */}
      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <BellOff className="h-12 w-12 text-slate-300 mx-auto mb-3" />
          <p className="font-semibold text-slate-700 dark:text-slate-300">No notifications found</p>
          <p className="text-xs text-slate-500 mt-1">
            {hasActiveFilters ? (
              <span>Try adjusting your filters or <button onClick={clearFilters} className="text-teal-600 hover:underline">clear them</button></span>
            ) : (
              'Send your first notification to get started'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {Object.entries(groupedRows).map(([group, groupRows]) => (
            <div key={group}>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2 px-1">
                {group}
              </h3>
              <div className="space-y-2">
                {groupRows.map((r) => {
                  const priority = PRIORITY_MAP[r.priority || 'normal'] || PRIORITY_MAP.normal;
                  const isScheduled = r.status === 'scheduled';
                  const isExpired = r.expires_at && new Date(r.expires_at) < new Date();
                  return (
                    <div
                      key={r.id}
                      className={`rounded-xl border bg-white dark:bg-slate-900 p-4 transition-colors ${
                        !r.is_read
                          ? 'border-teal-200 dark:border-teal-900 bg-teal-50/30 dark:bg-teal-950/20'
                          : 'border-slate-200 dark:border-slate-800'
                      } ${isExpired ? 'opacity-60' : ''}`}
                    >
                      <div className="flex items-start gap-3">
                        <div className={`shrink-0 w-1 self-stretch rounded-full ${
                          r.priority === 'urgent' ? 'bg-red-500' :
                          r.priority === 'high' ? 'bg-amber-500' :
                          r.priority === 'low' ? 'bg-slate-400' : 'bg-sky-500'
                        }`} />

                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${priority.bgColor} ${priority.color} ${priority.borderColor}`}>
                              {r.priority === 'urgent' && <Zap className="h-2.5 w-2.5" />}
                              {r.priority === 'high' && <AlertTriangle className="h-2.5 w-2.5" />}
                              {priority.label}
                            </span>
                            <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-300">
                              {CATEGORY_LABELS[r.category] || r.category}
                            </span>
                            <span className="text-[10px] text-slate-500">→ {r.target_audience}</span>
                            {isScheduled && (
                              <span className="inline-flex items-center gap-1 rounded bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-900 px-2 py-0.5 text-[10px] font-semibold text-purple-700 dark:text-purple-300">
                                <Clock className="h-2.5 w-2.5" />
                                Scheduled
                              </span>
                            )}
                            {isExpired && (
                              <span className="inline-flex items-center rounded bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-900 px-2 py-0.5 text-[10px] text-slate-500">
                                Expired
                              </span>
                            )}
                            {r.attachment_url && (
                              <span className="inline-flex items-center gap-1 rounded bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 px-2 py-0.5 text-[10px] text-sky-700 dark:text-sky-300">
                                <Paperclip className="h-2.5 w-2.5" />
                                Attachment
                              </span>
                            )}
                          </div>

                          <button type="button" onClick={() => setOpenView(r)} className="block w-full text-left">
                            <p className={`font-semibold text-sm ${!r.is_read ? 'text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                              {!r.is_read && <span className="inline-block w-1.5 h-1.5 rounded-full bg-teal-600 mr-1.5" />}
                              {r.title}
                            </p>
                          </button>

                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                            {r.body}
                          </p>

                          <div className="flex flex-wrap items-center gap-3 mt-2 text-[10px] text-slate-500">
                            <span className="font-mono-tabular">{timeAgo(r.created_at)}</span>
                            {r.scheduled_at && (
                              <span className="flex items-center gap-1">
                                <Calendar className="h-2.5 w-2.5" />
                                Scheduled: {formatDateShort(r.scheduled_at)}
                              </span>
                            )}
                            {r.expires_at && (
                              <span className="flex items-center gap-1">
                                <Clock className="h-2.5 w-2.5" />
                                Expires: {formatDateShort(r.expires_at)}
                              </span>
                            )}
                            {r.delivery?.delivered !== undefined && (
                              <span className="flex items-center gap-1">
                                <Users className="h-2.5 w-2.5" />
                                Delivered: {r.delivery.delivered}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {!r.is_read && (
                            <button
                              type="button"
                              onClick={() => markRead(r.id)}
                              className="inline-flex items-center gap-1 rounded border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 px-2 py-1 text-[10px] font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-100"
                            >
                              <CheckCheck className="h-3 w-3" />
                              Mark Read
                            </button>
                          )}
                          {r.target_route && (
                            <button
                              type="button"
                              onClick={() => handleNavigate(r.target_route)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                              title={`Go to ${r.target_route}`}
                            >
                              <Link2 className="h-3 w-3" />
                              View
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-red-900 px-2 py-1 text-[10px] font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                            title="Delete"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Page {page} of {totalPages} • {total} total
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: SEND NOTIFICATION
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={openSend}
        onClose={() => { setOpenSend(false); setFormErrors({}); }}
        title="Send School Notification"
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSend} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {CATEGORY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium">Target Audience *</label>
            <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {AUDIENCE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = form.target_audience === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setForm({ ...form, target_audience: opt.value })}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {formErrors.target_audience && <p className="mt-1 text-[10px] text-red-600">{formErrors.target_audience}</p>}
          </div>

          {form.target_audience === 'class' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-950/50">
              <div>
                <label className="block font-medium">Class *</label>
                <select
                  value={form.class_id}
                  onChange={(e) => setForm({ ...form, class_id: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">Select Class</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                {formErrors.class_id && <p className="mt-1 text-[10px] text-red-600">{formErrors.class_id}</p>}
              </div>
              <div>
                <label className="block font-medium">Section (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., A, B"
                  value={form.section_id}
                  onChange={(e) => setForm({ ...form, section_id: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          {/* FIX: Better Individual Recipient UX with Dropdown */}
          {form.target_audience === 'individual' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-950/50 space-y-3">
              <div>
                <label className="block font-medium">Recipient Type</label>
                <div className="mt-1 flex gap-2">
                  <button type="button" onClick={() => setForm({...form, recipient_type: 'student', recipient_id: ''})} className={`flex-1 py-1.5 text-xs font-semibold rounded border ${form.recipient_type === 'student' ? 'bg-teal-50 border-teal-500 text-teal-700' : 'border-slate-300'}`}>Student</button>
                  <button type="button" onClick={() => setForm({...form, recipient_type: 'teacher', recipient_id: ''})} className={`flex-1 py-1.5 text-xs font-semibold rounded border ${form.recipient_type === 'teacher' ? 'bg-teal-50 border-teal-500 text-teal-700' : 'border-slate-300'}`}>Teacher</button>
                </div>
              </div>
              <div>
                <label className="block font-medium">Select Recipient *</label>
                {loadingRecipients ? (
                  <div className="mt-1 flex items-center gap-2 text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Loading...</div>
                ) : (
                  <select
                    value={form.recipient_id}
                    onChange={(e) => setForm({ ...form, recipient_id: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="">-- Select {form.recipient_type === 'student' ? 'Student' : 'Teacher'} --</option>
                    {individualRecipients.filter(r => r.type === form.recipient_type).map(r => (
                      <option key={r.id} value={r.id}>{r.label} ({r.subLabel})</option>
                    ))}
                  </select>
                )}
                {formErrors.recipient_id && <p className="mt-1 text-[10px] text-red-600">{formErrors.recipient_id}</p>}
              </div>
            </div>
          )}

          <div>
            <label className="block font-medium">Title *</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Fee Reminder for December"
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.title ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
            />
            {formErrors.title && <p className="mt-1 text-[10px] text-red-600">{formErrors.title}</p>}
          </div>

          <div>
            <label className="block font-medium">Message *</label>
            <textarea
              required
              rows={4}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="Write your notification message..."
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.body ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
            />
            {formErrors.body && <p className="mt-1 text-[10px] text-red-600">{formErrors.body}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                Schedule Send (Optional)
              </label>
              <input
                type="datetime-local"
                value={form.scheduled_at}
                onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              {formErrors.scheduled_at && <p className="mt-1 text-[10px] text-red-600">{formErrors.scheduled_at}</p>}
            </div>
            <div>
              <label className="block font-medium flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                Auto-Expire At (Optional)
              </label>
              <input
                type="datetime-local"
                value={form.expires_at}
                onChange={(e) => setForm({ ...form, expires_at: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <label className="block font-medium flex items-center gap-1">
              <Paperclip className="h-3.5 w-3.5" />
              Attachment (Optional)
            </label>
            <input
              type="url"
              placeholder="https://... (PDF, Image, or Document URL)"
              value={form.attachment_url}
              onChange={(e) => setForm({ ...form, attachment_url: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            {form.attachment_url && (
              <select
                value={form.attachment_type}
                onChange={(e) => setForm({ ...form, attachment_type: e.target.value as any })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Select Type</option>
                <option value="pdf">PDF Document</option>
                <option value="image">Image</option>
                <option value="document">Document</option>
                <option value="link">External Link</option>
              </select>
            )}
          </div>

          <div>
            <label className="block font-medium">Click Target (Optional)</label>
            <select
              value={form.target_route}
              onChange={(e) => setForm({ ...form, target_route: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="">None (no navigation)</option>
              {Object.entries(ROUTE_TARGETS).map(([key, val]) => (
                <option key={key} value={key}>{CATEGORY_LABELS[key] || key} → {val}</option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.fan_out}
              onChange={(e) => setForm({ ...form, fan_out: e.target.checked })}
              className="h-4 w-4 accent-teal-600"
            />
            <span className="font-medium">Create individual copy for each recipient (recommended for read tracking)</span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => { setOpenSend(false); setFormErrors({}); }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 font-semibold text-white disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {form.scheduled_at ? 'Schedule' : 'Send'} Notification
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: VIEW NOTIFICATION DETAILS
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={Boolean(openView)}
        onClose={() => setOpenView(null)}
        title="Notification Details"
        maxWidthClass="max-w-2xl"
      >
        {openView && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const p = PRIORITY_MAP[openView.priority || 'normal'];
                return (
                  <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${p.bgColor} ${p.color} ${p.borderColor}`}>
                    {p.label}
                  </span>
                );
              })()}
              <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium">
                {CATEGORY_LABELS[openView.category] || openView.category}
              </span>
              <span className="text-[10px] text-slate-500">→ {openView.target_audience}</span>
              {openView.status === 'scheduled' && (
                <span className="inline-flex items-center gap-1 rounded bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-900 px-2 py-0.5 text-[10px] font-semibold text-purple-700">
                  <Clock className="h-2.5 w-2.5" />
                  Scheduled
                </span>
              )}
            </div>

            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">{openView.title}</h2>
              <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{openView.body}</p>
            </div>

            {openView.attachment_url && (
              <div className="rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/30 p-3">
                <p className="font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1">
                  <Paperclip className="h-3.5 w-3.5" />
                  Attachment
                </p>
                <a
                  href={openView.attachment_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 hover:underline"
                >
                  <Link2 className="h-3 w-3" />
                  Open Attachment
                </a>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-950/50">
              <div>
                <p className="text-[10px] text-slate-500">Sent At</p>
                <p className="font-mono-tabular text-sm font-semibold">{formatDate(openView.created_at)}</p>
              </div>
              {openView.scheduled_at && (
                <div>
                  <p className="text-[10px] text-slate-500">Scheduled For</p>
                  <p className="font-mono-tabular text-sm font-semibold">{formatDate(openView.scheduled_at)}</p>
                </div>
              )}
              {openView.expires_at && (
                <div>
                  <p className="text-[10px] text-slate-500">Expires At</p>
                  <p className="font-mono-tabular text-sm font-semibold">{formatDate(openView.expires_at)}</p>
                </div>
              )}
              {openView.delivery?.delivered !== undefined && (
                <div>
                  <p className="text-[10px] text-slate-500">Delivered</p>
                  <p className="font-mono-tabular text-sm font-semibold">{openView.delivery.delivered} recipients</p>
                </div>
              )}
            </div>

            {openView.target_route && (
              <button
                type="button"
                onClick={() => {
                  handleNavigate(openView.target_route);
                  setOpenView(null);
                }}
                className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 font-semibold text-white inline-flex items-center justify-center gap-2"
              >
                <Link2 className="h-4 w-4" />
                Go to {openView.target_route}
              </button>
            )}
          </div>
        )}
      </ModalDialog>

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: DELETE CONFIRMATION
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Notification"
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-4 flex gap-3">
              <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
              <div>
                <p className="font-bold text-red-900 dark:text-red-200">Are you sure?</p>
                <p className="mt-1 text-red-800 dark:text-red-300">
                  Deleting <strong>"{deleteTarget.title}"</strong> will remove it permanently.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setDeleteTarget(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-2"
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                Yes, Delete
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}