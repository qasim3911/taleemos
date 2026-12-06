'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { DataTable, type TableColumn } from '@/components/dashboard/data-table';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import { generateCertificatePdf } from '@/lib/pdf/generators';
import {
  AlertTriangle,
  Award,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Loader2,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

type CertType = 'School Leaving' | 'Character' | 'Bonafide' | 'Admission Letter';
type CertStatus = 'Active' | 'Revoked' | 'Expired';

interface CertRow {
  id: string;
  student_id: string;
  certificate_type: CertType;
  serial_no: string;
  issued_date: string;
  valid_until?: string | null;
  remarks: string | null;
  status?: CertStatus;
  student_name_snapshot?: string | null;
  father_name_snapshot?: string | null;
  class_name_snapshot?: string | null;
  admission_no_snapshot?: string | null;
  verification_hash?: string | null;
}

interface StudentRow {
  id: string;
  admission_number: string;
  name_en: string;
  father_name?: string | null;
  class_id: string | null;
}

interface ClassRow {
  id: string;
  name: string;
}

const CERT_TYPES: { value: CertType; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'Bonafide', label: 'Bonafide Certificate', icon: FileText },
  { value: 'Character', label: 'Character Certificate', icon: Award },
  { value: 'School Leaving', label: 'School Leaving (TC)', icon: FileText },
  { value: 'Admission Letter', label: 'Admission Letter', icon: FileText },
];

// FIX: http://192.168... pe crypto.randomUUID kaam nahi karta, is liye fallback
function makeUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function CertificatesPage() {
  const { school, userId } = useSchool();
  const { toast } = useToast();

  const [certs, setCerts] = useState<CertRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [openAdd, setOpenAdd] = useState(false);
  const [openRevoke, setOpenRevoke] = useState<CertRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [form, setForm] = useState({
    student_id: '',
    certificate_type: 'Bonafide' as CertType,
    father_name: '',
    remarks: '',
    valid_until: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    try {
      const [{ data: cRows }, { data: sRows }, { data: clsRows }] = await Promise.all([
        supabase.from('certificates_issued').select('*').eq('school_id', school.id).order('issued_date', { ascending: false }),
        supabase.from('students').select('id, admission_number, name_en, father_name, class_id').eq('school_id', school.id),
        supabase.from('classes').select('id, name').eq('school_id', school.id),
      ]);

      setCerts(cRows ?? []);
      setStudents(sRows ?? []);
      setClasses(clsRows ?? []);
    } finally {
      setLoading(false);
    }
  }, [school.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);

  const stats = useMemo(() => {
    const now = new Date();
    const thisMonth = now.toISOString().slice(0, 7);
    return {
      total: certs.length,
      active: certs.filter((c) => c.status !== 'Revoked').length,
      revoked: certs.filter((c) => c.status === 'Revoked').length,
      thisMonth: certs.filter((c) => c.issued_date?.startsWith(thisMonth)).length,
    };
  }, [certs]);

  const handleStudentChange = (studentId: string) => {
    const stu = studentMap.get(studentId);
    setForm((prev) => ({
      ...prev,
      student_id: studentId,
      father_name: stu?.father_name || prev.father_name,
    }));
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = studentMap.get(form.student_id);
    if (!stu) {
      toast({ title: 'Please select a student', variant: 'error' });
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;

      const serialNo = `CERT-${makeUUID().slice(0, 8).toUpperCase()}`;
      const issuedDate = new Date().toISOString().slice(0, 10);
      const verificationHash = makeUUID();
      const verificationUrl = `${window.location.origin}/verify/${serialNo}`;

      const payload: Record<string, unknown> = {
        school_id: school.id,
        student_id: stu.id,
        certificate_type: form.certificate_type,
        serial_no: serialNo,
        issued_date: issuedDate,
        remarks: form.remarks || null,
        issued_by: userId,
        status: 'Active',
        verification_hash: verificationHash,
        student_name_snapshot: stu.name_en,
        father_name_snapshot: form.father_name || stu.father_name,
        class_name_snapshot: stu.class_id ? classMap.get(stu.class_id) : null,
        admission_no_snapshot: stu.admission_number,
      };

      if (form.valid_until) payload.valid_until = form.valid_until;

      const { error } = await supabase.from('certificates_issued').insert(payload);

      if (error) {
        toast({ title: 'Error issuing certificate', description: error.message, variant: 'error' });
        return;
      }

      try {
        await generateCertificatePdf(
          { nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone },
          {
            certificateType: form.certificate_type,
            serialNo,
            studentName: stu.name_en,
            fatherName: form.father_name || stu.father_name || undefined,
            admissionNo: stu.admission_number,
            className: (stu.class_id && classMap.get(stu.class_id)) || '—',
            issuedDate,
            remarks: form.remarks || undefined,
          }
        );
      } catch (pdfErr: any) {
        console.error('REAL PDF ERROR:', pdfErr);
        toast({ title: `Certificate ${serialNo} saved, but PDF failed`, description: String(pdfErr?.message || pdfErr), variant: 'error' });
        setOpenAdd(false);
        setForm({ student_id: '', certificate_type: 'Bonafide', father_name: '', remarks: '', valid_until: '' });
        void loadData();
        return;
      }

      toast({ title: `Certificate ${serialNo} issued successfully`, variant: 'success' });
      setOpenAdd(false);
      setForm({ student_id: '', certificate_type: 'Bonafide', father_name: '', remarks: '', valid_until: '' });
      void loadData();
    } catch (err: any) {
      console.error('REAL ISSUE ERROR:', err);
      toast({ title: 'Failed to generate', description: String(err?.message || err), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (reason: string) => {
    if (!openRevoke) return;
    setRevoking(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;

      const { error } = await supabase
        .from('certificates_issued')
        .update({ status: 'Revoked', remarks: `${openRevoke.remarks || ''} [REVOKED: ${reason}]` })
        .eq('id', openRevoke.id);

      if (error) throw error;

      toast({ title: 'Certificate Revoked', description: `Serial: ${openRevoke.serial_no}`, variant: 'info' });
      setOpenRevoke(null);
      void loadData();
    } catch (err) {
      toast({ title: 'Revocation failed', variant: 'error' });
    } finally {
      setRevoking(false);
    }
  };

  const handleDownload = (cert: CertRow) => {
    try {
      const stu = studentMap.get(cert.student_id);
      const name = cert.student_name_snapshot || stu?.name_en || 'Unknown';
      const father = cert.father_name_snapshot || stu?.father_name || '';
      const admNo = cert.admission_no_snapshot || stu?.admission_number || '';
      const cls = cert.class_name_snapshot || (stu?.class_id ? classMap.get(stu.class_id) : '—');

      const verificationUrl = `${window.location.origin}/verify/${cert.serial_no}`;

      generateCertificatePdf(
        { nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone },
        {
          certificateType: cert.certificate_type,
          serialNo: cert.serial_no,
          studentName: name,
          fatherName: father,
          admissionNo: admNo,
          className: cls || '-',
          issuedDate: cert.issued_date,
          remarks: cert.remarks || undefined,
        }
      );
    } catch (err: any) {
      console.error('REAL DOWNLOAD PDF ERROR:', err);
      toast({ title: 'PDF failed', description: String(err?.message || err), variant: 'error' });
    }
  };

  const columns: TableColumn<CertRow>[] = [
    {
      key: 'serial',
      header: 'Serial No',
      render: (r) => (
        <div className="flex items-center gap-2">
          <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">{r.serial_no}</span>
          {r.verification_hash && (
            <span title="Verified">
              <QrCode className="h-3 w-3 text-teal-600" />
            </span>
          )}
        </div>
      ),
      exportValue: (r) => r.serial_no,
    },
    {
      key: 'type',
      header: 'Type',
      render: (r) => {
        const Icon = CERT_TYPES.find(t => t.value === r.certificate_type)?.icon || FileText;
        return (
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4 text-slate-500" />
            <span className="font-medium">{r.certificate_type}</span>
          </div>
        );
      },
      exportValue: (r) => r.certificate_type,
    },
    {
      key: 'student',
      header: 'Student',
      render: (r) => {
        const name = r.student_name_snapshot || studentMap.get(r.student_id)?.name_en || '—';
        const adm = r.admission_no_snapshot || studentMap.get(r.student_id)?.admission_number;
        return (
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">{name}</p>
            <p className="text-[10px] text-slate-500 font-mono-tabular">{adm}</p>
          </div>
        );
      },
    },
    {
      key: 'date',
      header: 'Issued / Valid',
      render: (r) => (
        <div className="text-[11px]">
          <p className="font-mono-tabular">{r.issued_date}</p>
          {r.valid_until && (
            <p className={`flex items-center gap-1 mt-0.5 ${new Date(r.valid_until) < new Date() ? 'text-red-600 font-bold' : 'text-slate-500'}`}>
              <Clock className="h-3 w-3" />
              Exp: {r.valid_until}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => {
        const status = r.status || 'Active';
        const isExpired = r.valid_until && new Date(r.valid_until) < new Date();
        const displayStatus = isExpired && status === 'Active' ? 'Expired' : status;
        const colors = {
          Active: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
          Revoked: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300',
          Expired: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
        };
        return (
          <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${colors[displayStatus as keyof typeof colors] || colors.Active}`}>
            {displayStatus}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => handleDownload(r)}
            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            title="Download PDF"
          >
            <Download className="h-3 w-3" />
            PDF
          </button>
          {(!r.status || r.status === 'Active') && (
            <button
              type="button"
              onClick={() => setOpenRevoke(r)}
              className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-red-900 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
              title="Revoke Certificate"
            >
              <Ban className="h-3 w-3" />
              Revoke
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Certificates & Documents</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Issue official documents with QR verification and audit trails.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpenAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            Issue Certificate
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-xs text-slate-500">Total Issued</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">{stats.total}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-4">
            <p className="text-xs text-emerald-600">Active</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400">{stats.active}</p>
          </div>
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-4">
            <p className="text-xs text-amber-600">This Month</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-400">{stats.thisMonth}</p>
          </div>
          <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/20 p-4">
            <p className="text-xs text-red-600">Revoked</p>
            <p className="mt-1 text-2xl font-bold text-red-700 dark:text-red-400">{stats.revoked}</p>
          </div>
        </div>
      </div>

      <DataTable
        title="Issued Certificates"
        subtitle="Manage all official documents. Revoke invalid certificates immediately."
        rows={certs}
        columns={columns}
        loading={loading}
        getRowKey={(r) => r.id}
        getSearchText={(r) => {
          const stu = studentMap.get(r.student_id);
          return `${r.serial_no} ${r.certificate_type} ${stu?.name_en || ''} ${r.student_name_snapshot || ''}`;
        }}
        exportFileName="certificates-log"
      />

      <ModalDialog open={openAdd} onClose={() => setOpenAdd(false)} title="Issue New Certificate" maxWidthClass="max-w-2xl">
        <form onSubmit={handleIssue} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium">Certificate Type *</label>
              <select
                value={form.certificate_type}
                onChange={(e) => setForm({ ...form, certificate_type: e.target.value as CertType })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {CERT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium">Student *</label>
              <select
                required
                value={form.student_id}
                onChange={(e) => handleStudentChange(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Select Student</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.name_en} ({s.admission_number})</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium">Father / Guardian Name *</label>
              <input
                required
                value={form.father_name}
                onChange={(e) => setForm({ ...form, father_name: e.target.value })}
                placeholder="Auto-filled from student record"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium">Valid Until (Optional)</label>
              <input
                type="date"
                value={form.valid_until}
                onChange={(e) => setForm({ ...form, valid_until: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-[10px] text-slate-500">Required for Bonafide/Temporary docs</p>
            </div>
          </div>

          <div>
            <label className="block font-medium">Remarks / Purpose</label>
            <textarea
              rows={2}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="e.g., For scholarship application"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-3 flex gap-3">
            <ShieldCheck className="h-5 w-5 text-blue-600 shrink-0" />
            <div>
              <p className="font-semibold text-blue-900 dark:text-blue-200 text-[11px]">Security & Verification</p>
              <p className="text-[10px] text-blue-800 dark:text-blue-300 mt-0.5">
                This certificate will include a unique QR code and verification hash. Data is snapshot at issue time to prevent future tampering.
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={() => setOpenAdd(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              Generate & Download
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(openRevoke)} onClose={() => setOpenRevoke(null)} title="Revoke Certificate">
        {openRevoke && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const formData = new FormData(e.currentTarget);
              handleRevoke(String(formData.get('reason') || 'No reason provided'));
            }}
            className="space-y-4 text-xs"
          >
            <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-4">
              <p className="font-semibold text-red-900 dark:text-red-200">Warning: Irreversible Action</p>
              <p className="text-[11px] text-red-800 dark:text-red-300 mt-1">
                Revoking certificate <strong>{openRevoke.serial_no}</strong> will mark it as invalid in the system and verification portal.
              </p>
            </div>
            <div>
              <label className="block font-medium">Reason for Revocation *</label>
              <textarea
                name="reason"
                required
                rows={3}
                placeholder="e.g., Data entry error, Student left school..."
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpenRevoke(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={revoking} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-60">
                {revoking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                Confirm Revocation
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}