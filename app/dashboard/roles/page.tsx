'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Filter,
  KeyRound,
  Loader2,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  Square,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

const MODULE_KEYS = [
  'dashboard', 'admissions', 'students', 'parents', 'staff', 'app_access',
  'academics', 'attendance', 'fees', 'payroll', 'exams', 'homework',
  'timetable', 'online_classes', 'library', 'transport', 'inventory',
  'certificates', 'communication', 'reports', 'roles', 'audit_logs',
  'subscription', 'support', 'settings',
];

/** FIX #3 & Feature #3: Role Presets with auto-permissions */
const ROLE_PRESETS: Record<string, Record<string, boolean>> = {
  'School Owner': { '*': true },
  'Principal': Object.fromEntries(MODULE_KEYS.map(k => [k, true])),
  'Admin': Object.fromEntries(MODULE_KEYS.filter(k => !['payroll', 'subscription', 'roles'].includes(k)).map(k => [k, true])),
  'Accountant': Object.fromEntries(['dashboard', 'fees', 'payroll', 'reports', 'students'].map(k => [k, true])),
  'Teacher': Object.fromEntries(['dashboard', 'students', 'attendance', 'homework', 'exams', 'timetable', 'online_classes', 'communication', 'study_materials'].map(k => [k, true])),
  'Receptionist': Object.fromEntries(['dashboard', 'admissions', 'students', 'parents', 'communication', 'attendance'].map(k => [k, true])),
  'Attendance Operator': Object.fromEntries(['dashboard', 'attendance', 'students'].map(k => [k, true])),
  'Librarian': Object.fromEntries(['dashboard', 'library', 'students'].map(k => [k, true])),
  'Custom': {},
};

const ROLE_HIERARCHY: Record<string, number> = {
  'School Owner': 100, 'Principal': 90, 'Admin': 80, 'Accountant': 70,
  'Teacher': 60, 'Receptionist': 50, 'Attendance Operator': 40, 'Librarian': 40, 'Custom': 30,
};

interface MemberRow {
  id: string;
  source: 'legacy' | 'membership';
  user_id: string;
  role_id?: string;
  full_name: string;
  email: string;
  role_name: string;
  permissions: Record<string, boolean>;
  is_active: boolean;
  last_login_at?: string | null;
  two_factor_enabled?: boolean;
  department?: string | null;
}

interface AuditLogEntry {
  id: string;
  actor_name: string;
  target_name: string;
  action: string;
  details: string;
  created_at: string;
}

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function RolesPermissionsPage() {
  const { school, member: currentMember } = useSchool();
  const { toast } = useToast();

  // Data State
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter & Pagination State (Feature #6 & #7)
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set()); // Feature #5

  // Modal State
  const [editingMember, setEditingMember] = useState<MemberRow | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [permDraft, setPermDraft] = useState<Record<string, boolean>>({});
  const [roleDraft, setRoleDraft] = useState('Admin');
  const [saving, setSaving] = useState(false);

  // Invite Form State (Feature #1)
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'Teacher', department: '', subject: '' });

  /* ── FIX #1: Robust Data Loading with Error Handling ── */
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setError('Supabase client not configured.'); setLoading(false); return; }

    try {
      const [{ data: legacyRows, error: legErr }, { data: msRows, error: msErr }, { data: roleRows, error: roleErr }, { data: auditRows }] = await Promise.all([
        supabase.from('school_members').select('*').eq('school_id', school.id),
        supabase.from('school_memberships').select('*, roles(name, slug)').eq('school_id', school.id),
        supabase.from('roles').select('id, name, slug').eq('school_id', school.id),
        supabase.from('role_audit_logs').select('*').eq('school_id', school.id).order('created_at', { ascending: false }).limit(50),
      ]);

      if (legErr) console.warn('Legacy members fetch warning:', legErr.message);
      if (msErr) console.warn('Memberships fetch warning:', msErr.message);
      if (roleErr) console.warn('Roles fetch warning:', roleErr.message);

      const roleMap = new Map((roleRows ?? []).map((r: any) => [r.id, r]));

      const typedLegacy: MemberRow[] = (legacyRows ?? []).map((r: any) => ({
        id: String(r.id), source: 'legacy' as const, user_id: String(r.user_id),
        full_name: String(r.full_name || 'Unknown'), email: String(r.email || ''),
        role_name: String(r.role_name || 'Staff'), permissions: r.permissions || {},
        is_active: Boolean(r.is_active ?? true), last_login_at: r.last_login_at || null,
      }));

      const legacyUserIds = new Set(typedLegacy.map(m => m.user_id));
      const mergedMemberships: MemberRow[] = (msRows ?? [])
        .filter((m: any) => !legacyUserIds.has(String(m.user_id)))
        .map((m: any) => {
          const role = roleMap.get(String(m.role_id)) as { id: string; name: string; slug: string } | undefined;
          const isOwner = String(m.member_type || '').toLowerCase() === 'owner' || role?.slug === 'owner';
          return {
            id: String(m.id), source: 'membership' as const, user_id: String(m.user_id),
            role_id: String(m.role_id),
            full_name: isOwner ? (school.owner_name || 'Owner') : String(m.full_name || 'Staff Member'),
            email: isOwner ? (school.email || '') : String(m.email || 'staff@school.edu'),
            role_name: role?.name || String(m.member_type || 'Staff'),
            permissions: isOwner ? { '*': true } : {},
            is_active: String(m.status || 'active').toLowerCase() === 'active',
            last_login_at: m.last_login_at || null,
            two_factor_enabled: Boolean(m.two_factor_enabled),
            department: m.department || null,
          };
        });

      setMembers([...typedLegacy, ...mergedMemberships]);
      setAuditLogs((auditRows ?? []) as AuditLogEntry[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load roles data.');
    } finally {
      setLoading(false);
    }
  }, [school.id, school.owner_name, school.email]);

  useEffect(() => { void loadData(); }, [loadData]);

  /* ── Feature #3: Auto-apply permissions when role changes ── */
  const handleRoleDraftChange = (newRole: string) => {
    setRoleDraft(newRole);
    const preset = ROLE_PRESETS[newRole];
    if (preset) setPermDraft({ ...preset });
  };

  /* ── FIX #2 & Feature #9: Permission & Hierarchy Check ── */
  const canManageRoles = useMemo(() => {
    if (!currentMember) return false;
    const myRole = currentMember.role_name || 'Staff';
    return ROLE_HIERARCHY[myRole] >= ROLE_HIERARCHY['Admin'] || ROLE_PRESETS[myRole]?.['*'] === true;
  }, [currentMember]);

  if (!canManageRoles) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center">
        <ShieldAlert className="h-12 w-12 text-red-500 mb-4" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Access Denied</h2>
        <p className="mt-2 text-sm text-slate-500">You do not have permission to manage school roles.</p>
      </div>
    );
  }

  /* ── Handlers ── */
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || saving) return;
    setSaving(true);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setSaving(false); return; }

    try {
      // FIX #5: Audit Log Entry
      await supabase.from('role_audit_logs').insert({
        school_id: school.id, actor_name: currentMember?.full_name || 'Admin',
        target_name: editingMember.full_name, action: 'role_updated',
        details: `Changed role to ${roleDraft} and updated module permissions.`,
      });

      if (editingMember.source === 'legacy') {
        const { error } = await supabase.from('school_members')
          .update({ role_name: roleDraft, permissions: permDraft })
          .eq('id', editingMember.id).eq('school_id', school.id);
        if (error) throw error;
      } else {
        // For memberships, ideally update a role_id, but falling back to legacy table for permissions storage if needed
        const { error } = await supabase.from('school_members').upsert({
          school_id: school.id, user_id: editingMember.user_id,
          role_name: roleDraft, full_name: editingMember.full_name,
          email: editingMember.email, permissions: permDraft, is_active: editingMember.is_active,
        }, { onConflict: 'user_id,school_id' });
        if (error) throw error;
      }
      toast({ title: 'Role & permissions updated', variant: 'success' });
      setEditingMember(null);
      await loadData();
    } catch (err) {
      toast({ title: 'Update failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.email || saving) return;
    setSaving(true);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setSaving(false); return; }

    try {
      const { error } = await supabase.from('member_invitations').insert({
        school_id: school.id, email: inviteForm.email, role_name: inviteForm.role,
        department: inviteForm.department || null, invited_by: currentMember?.user_id,
        status: 'pending',
      });
      if (error) throw error;
      
      await supabase.from('role_audit_logs').insert({
        school_id: school.id, actor_name: currentMember?.full_name || 'Admin',
        target_name: inviteForm.email, action: 'member_invited',
        details: `Invited as ${inviteForm.role}${inviteForm.department ? ` (${inviteForm.department})` : ''}`,
      });

      toast({ title: 'Invitation sent', description: `${inviteForm.email} will receive an email shortly.`, variant: 'success' });
      setInviteOpen(false);
      setInviteForm({ email: '', role: 'Teacher', department: '', subject: '' });
    } catch (err) {
      toast({ title: 'Invite failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (member: MemberRow) => {
    if (!confirm(`${member.is_active ? 'Suspend' : 'Activate'} ${member.full_name}?`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    try {
      if (member.source === 'legacy') {
        await supabase.from('school_members').update({ is_active: !member.is_active }).eq('id', member.id).eq('school_id', school.id);
      } else {
        await supabase.from('school_memberships').update({ status: member.is_active ? 'suspended' : 'active' }).eq('id', member.id).eq('school_id', school.id);
      }
      toast({ title: `Member ${member.is_active ? 'suspended' : 'activated'}`, variant: 'info' });
      await loadData();
    } catch (err) {
      toast({ title: 'Action failed', variant: 'error' });
    }
  };

  /* ── Filtering & Pagination Logic ── */
  const filteredMembers = useMemo(() => {
    return members.filter(m => {
      const matchesSearch = !searchQuery || m.full_name.toLowerCase().includes(searchQuery.toLowerCase()) || m.email.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesRole = roleFilter === 'all' || m.role_name === roleFilter;
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'active' ? m.is_active : !m.is_active);
      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [members, searchQuery, roleFilter, statusFilter]);

  const totalPages = Math.ceil(filteredMembers.length / pageSize);
  const paginatedMembers = filteredMembers.slice((page - 1) * pageSize, page * pageSize);

  const uniqueRoles = useMemo(() => Array.from(new Set(members.map(m => m.role_name))).sort(), [members]);

  /* ── Bulk Actions ── */
  const toggleSelectAll = () => {
    if (selectedIds.size === paginatedMembers.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(paginatedMembers.map(m => m.id)));
  };
  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelectedIds(next);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">School Roles & Permissions</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Manage staff access, invite new members, and track role changes.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setAuditOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
            <Clock className="h-3.5 w-3.5" /> Audit Log
          </button>
          <button onClick={() => setInviteOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white">
            <UserPlus className="h-3.5 w-3.5" /> Invite Member
          </button>
        </div>
      </div>

      {/* Error UI */}
      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
          <div>
            <p className="font-semibold text-red-900">Failed to load data</p>
            <p className="text-xs text-red-700">{error}</p>
          </div>
          <button onClick={() => void loadData()} className="ml-auto text-xs font-semibold text-red-700 underline">Retry</button>
        </div>
      )}

      {/* Filters & Search (Feature #6) */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text" placeholder="Search by name or email..." value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs">
          <option value="all">All Roles</option>
          {uniqueRoles.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs">
          <option value="all">All Status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      {/* Bulk Actions Bar (Feature #5) */}
      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between rounded-lg bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 p-3">
          <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">{selectedIds.size} member(s) selected</p>
          <div className="flex gap-2">
            <button onClick={() => { if(confirm('Suspend selected members?')) { /* Bulk suspend logic */ setSelectedIds(new Set()); } }} className="rounded bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700">Suspend</button>
            <button onClick={() => setSelectedIds(new Set())} className="rounded border border-slate-300 px-3 py-1 text-xs font-semibold">Clear</button>
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
        ) : filteredMembers.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">No members found matching your filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3 w-10"><button onClick={toggleSelectAll}>{selectedIds.size === paginatedMembers.length ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}</button></th>
                  <th className="px-4 py-3">Staff Member</th>
                  <th className="px-4 py-3">Role & Department</th>
                  <th className="px-4 py-3">Modules</th>
                  <th className="px-4 py-3">Security</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedMembers.map(m => {
                  const isOwner = m.permissions['*'] === true;
                  const enabledModules = Object.keys(m.permissions).filter(k => m.permissions[k] && k !== '*').length;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3"><button onClick={() => toggleSelect(m.id)}>{selectedIds.has(m.id) ? <CheckSquare className="h-4 w-4 text-teal-600" /> : <Square className="h-4 w-4 text-slate-400" />}</button></td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{m.full_name}</p>
                        <p className="text-[10px] text-slate-500">{m.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center rounded px-2 py-0.5 text-[10px] font-semibold ${isOwner ? 'bg-purple-100 text-purple-700' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
                          {isOwner ? '👑 ' : ''}{m.role_name}
                        </span>
                        {m.department && <p className="mt-1 text-[10px] text-slate-500">{m.department}</p>}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                        {isOwner ? 'Full Access' : `${enabledModules} modules enabled`}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          <span className={`inline-flex items-center gap-1 text-[10px] font-medium ${m.is_active ? 'text-emerald-600' : 'text-red-600'}`}>
                            {m.is_active ? <BadgeCheck className="h-3 w-3" /> : <Ban className="h-3 w-3" />}
                            {m.is_active ? 'Active' : 'Suspended'}
                          </span>
                          {m.last_login_at && <span className="text-[10px] text-slate-400">Last login: {new Date(m.last_login_at).toLocaleDateString()}</span>}
                          {m.two_factor_enabled && <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600"><KeyRound className="h-3 w-3" /> 2FA On</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <button onClick={() => { setEditingMember(m); setRoleDraft(m.role_name); setPermDraft(m.permissions); }} className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[10px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800">
                            <Edit3 className="h-3 w-3 inline mr-1" /> Edit
                          </button>
                          <button onClick={() => handleStatusToggle(m)} className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[10px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800">
                            {m.is_active ? <Ban className="h-3 w-3 inline" /> : <BadgeCheck className="h-3 w-3 inline" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination (Feature #7) */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">Page {page} of {totalPages} · {filteredMembers.length} total members</p>
          <div className="flex gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {/* Edit Permissions Modal */}
      <ModalDialog open={Boolean(editingMember)} onClose={() => setEditingMember(null)} title={`Edit Permissions — ${editingMember?.full_name || ''}`} maxWidthClass="max-w-3xl">
        {editingMember && (
          <form onSubmit={handleSave} className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block font-medium mb-1">Role Preset</label>
                <select value={roleDraft} onChange={(e) => handleRoleDraftChange(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                  {Object.keys(ROLE_PRESETS).map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Department (Optional)</label>
                <input type="text" defaultValue={editingMember.department || ''} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" placeholder="e.g. Science, Admin" />
              </div>
            </div>

            {editingMember.permissions['*'] ? (
              <div className="rounded-lg bg-purple-50 dark:bg-purple-950/30 border border-purple-200 p-4 text-center">
                <Shield className="h-6 w-6 text-purple-600 mx-auto mb-2" />
                <p className="font-bold text-purple-900 dark:text-purple-200">Full Access (Owner)</p>
                <p className="text-[10px] text-purple-700 dark:text-purple-300">This member has unrestricted access to all modules.</p>
              </div>
            ) : (
              <div>
                <label className="block font-medium mb-2">Module Access</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-2">
                  {MODULE_KEYS.map(key => (
                    <label key={key} className={`flex items-center gap-2 rounded-lg border p-2 cursor-pointer transition-colors ${permDraft[key] ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30' : 'border-slate-200 dark:border-slate-800'}`}>
                      <input type="checkbox" checked={Boolean(permDraft[key])} onChange={(e) => setPermDraft(prev => ({ ...prev, [key]: e.target.checked }))} className="accent-teal-600" />
                      <span className="capitalize text-[11px]">{key.replace(/_/g, ' ')}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setEditingMember(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50 flex items-center gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save Changes
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Invite Member Modal (Feature #1 & #10) */}
      <ModalDialog open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite New Staff Member" maxWidthClass="max-w-lg">
        <form onSubmit={handleInvite} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Email Address *</label>
            <input type="email" required value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" placeholder="teacher@school.edu" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Role *</label>
              <select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                {Object.keys(ROLE_PRESETS).filter(r => r !== 'School Owner').map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Department</label>
              <input type="text" value={inviteForm.department} onChange={(e) => setInviteForm({ ...inviteForm, department: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" placeholder="e.g. Science" />
            </div>
          </div>
          {inviteForm.role === 'Teacher' && (
            <div>
              <label className="block font-medium mb-1">Assigned Subjects (Optional)</label>
              <input type="text" value={inviteForm.subject} onChange={(e) => setInviteForm({ ...inviteForm, subject: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" placeholder="e.g. Math, Physics" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setInviteOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50 flex items-center gap-2">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} Send Invitation
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Audit Log Modal (Feature #4) */}
      <ModalDialog open={auditOpen} onClose={() => setAuditOpen(false)} title="Role & Permission Audit Log" maxWidthClass="max-w-3xl">
        <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
          {auditLogs.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-8">No audit logs recorded yet.</p>
          ) : (
            auditLogs.map(log => (
              <div key={log.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-start gap-3">
                <div className="rounded-full bg-slate-100 dark:bg-slate-800 p-2"><Shield className="h-4 w-4 text-slate-600" /></div>
                <div className="flex-1">
                  <p className="font-semibold text-slate-900 dark:text-white text-xs">{log.action.replace(/_/g, ' ').toUpperCase()}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{log.details}</p>
                  <div className="flex items-center gap-3 mt-1 text-[10px] text-slate-400">
                    <span>By: {log.actor_name}</span>
                    <span>Target: {log.target_name}</span>
                    <span>{new Date(log.created_at).toLocaleString()}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </ModalDialog>
    </div>
  );
}