'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { DataTable, type TableColumn } from '@/components/dashboard/data-table';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { WebcamPhotoCapture } from '@/components/dashboard/webcam-capture';
import { useToast } from '@/components/providers/toast-provider';
import {
  generateAdmissionLetterPdf,
  generateStudentIdCardPdf,
} from '@/lib/pdf/generators';
import { fileToOptimizedDataUrl } from '@/lib/utils/image-data-url';
import {
  AlertCircle,
  BookOpen,
  Bus,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileText,
  Heart,
  Loader2,
  MoreVertical,
  Plus,
  QrCode,
  Square,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

type StudentStatus = 'active' | 'inactive' | 'graduated' | 'transferred' | 'withdrawn';
type Gender = 'Male' | 'Female' | 'Other';
type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-' | 'Unknown';

interface StudentRow {
  id: string;
  admission_number: string;
  roll_number: string | null;
  name_en: string;
  name_ur: string | null;
  father_name: string;
  mother_name: string | null;
  father_cnic: string | null;
  b_form_number: string | null;
  gender: Gender;
  blood_group?: BloodGroup;
  date_of_birth: string | null;
  parent_mobile: string | null;
  parent_email: string | null;
  student_email: string | null;
  emergency_contact: string | null;
  province: string | null;
  district: string | null;
  tehsil: string | null;
  village: string | null;
  complete_address: string | null;
  previous_school?: string | null;
  previous_school_name?: string | null;
  tc_number?: string | null;
  reason_for_leaving?: string | null;
  requires_transport?: boolean;
  transport_route?: string | null;
  transport_stop?: string | null;
  allergies?: string | null;
  disabilities?: string | null;
  special_needs?: string | null;
  birth_certificate_url?: string | null;
  previous_report_card_url?: string | null;
  admission_date: string;
  academic_session_id: string | null;
  class_id: string | null;
  section_id: string | null;
  admission_fee_pkr: number;
  monthly_fee_pkr: number;
  discount_pkr: number;
  scholarship_note: string | null;
  photo_url: string | null;
  student_id?: string | null;
  qr_token: string | null;
  status: StudentStatus;
}

interface EditProfileForm {
  admission_number: string;
  roll_number: string;
  name_en: string;
  name_ur: string;
  father_name: string;
  mother_name: string;
  father_cnic: string;
  b_form_number: string;
  date_of_birth: string;
  gender: Gender;
  blood_group: BloodGroup;
  parent_mobile: string;
  parent_email: string;
  student_email: string;
  emergency_contact: string;
  province: string;
  district: string;
  tehsil: string;
  village: string;
  complete_address: string;
  previous_school_name: string;
  tc_number: string;
  reason_for_leaving: string;
  requires_transport: boolean;
  transport_route: string;
  transport_stop: string;
  allergies: string;
  disabilities: string;
  special_needs: string;
  birth_certificate_url: string;
  previous_report_card_url: string;
  admission_date: string;
  academic_session_id: string;
  class_id: string;
  section_id: string;
  admission_fee_pkr: string;
  monthly_fee_pkr: string;
  discount_pkr: string;
  scholarship_note: string;
  status: StudentStatus;
}

const EMPTY_EDIT_FORM: EditProfileForm = {
  admission_number: '', roll_number: '', name_en: '', name_ur: '',
  father_name: '', mother_name: '', father_cnic: '', b_form_number: '',
  date_of_birth: '', gender: 'Male', blood_group: 'Unknown',
  parent_mobile: '', parent_email: '', student_email: '', emergency_contact: '',
  province: 'Punjab', district: '', tehsil: '', village: '', complete_address: '',
  previous_school_name: '', tc_number: '', reason_for_leaving: '',
  requires_transport: false, transport_route: '', transport_stop: '',
  allergies: '', disabilities: '', special_needs: '',
  birth_certificate_url: '', previous_report_card_url: '',
  admission_date: '', academic_session_id: '', class_id: '', section_id: '',
  admission_fee_pkr: '0', monthly_fee_pkr: '0', discount_pkr: '0',
  scholarship_note: '', status: 'active',
};

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'];

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function StudentsPage() {
  const { school } = useSchool();
  const { toast } = useToast();

  const [students, setStudents] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; max_students?: number }>>([]);
  const [sections, setSections] = useState<Array<{ id: string; name: string; class_id: string }>>([]);
  const [sessions, setSessions] = useState<Array<{ id: string; name: string }>>([]);
  
  const [statusFilter, setStatusFilter] = useState('All');
  const [classFilter, setClassFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;

  // Bulk Actions State
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals State
  const [selectedStudent, setSelectedStudent] = useState<StudentRow | null>(null);
  const [historyRows, setHistoryRows] = useState<Array<{ id: string; event_type: string; notes: string | null; created_at: string; recorded_by_name?: string }>>([]);
  const [actionModal, setActionModal] = useState<{ student: StudentRow; mode: 'edit' | 'promote' | 'transfer' | 'withdraw' } | null>(null);
  
  // Edit Form State
  const [editForm, setEditForm] = useState<EditProfileForm>(EMPTY_EDIT_FORM);
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);
  const [editPhotoFile, setEditPhotoFile] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Promote State
  const [targetClassId, setTargetClassId] = useState('');
  const [targetClassCapacity, setTargetClassCapacity] = useState<{ current: number; max: number } | null>(null);
  const [actionNote, setActionNote] = useState('');

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/students', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Unable to load students', description: data.error, variant: 'error' });
        setLoading(false);
        return;
      }
      setStudents(data.students ?? []);
      setClasses(data.classes ?? []);
      setSections(data.sections ?? []);
      setSessions(data.sessions ?? []);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void loadData(); }, [loadData]);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s.name])), [sections]);
  const sessionMap = useMemo(() => new Map(sessions.map((s) => [s.id, s.name])), [sessions]);

  // Filtering & Pagination
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (statusFilter !== 'All' && s.status.toLowerCase() !== statusFilter.toLowerCase()) return false;
      if (classFilter !== 'All' && s.class_id !== classFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const match = s.name_en.toLowerCase().includes(q) || s.admission_number.toLowerCase().includes(q) || s.father_name.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [students, statusFilter, classFilter, searchQuery]);

  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize);

  // Capacity Check for Promotion
  useEffect(() => {
    if (actionModal?.mode === 'promote' && targetClassId) {
      fetch(`/api/classes/${targetClassId}/capacity`)
        .then(res => res.json())
        .then(data => {
          if (data.capacity) {
            setTargetClassCapacity({ current: data.capacity.current_students, max: data.capacity.max_students });
          }
        })
        .catch(() => setTargetClassCapacity(null));
    } else {
      setTargetClassCapacity(null);
    }
  }, [actionModal?.mode, targetClassId]);

  const openProfile = async (stu: StudentRow) => {
    setSelectedStudent(stu);
    const res = await fetch(`/api/students?historyStudentId=${encodeURIComponent(stu.id)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    setHistoryRows(data.history ?? []);
  };

  const openEditModal = (stu: StudentRow) => {
    const normalizedStatus = (stu.status || 'active').toLowerCase() as StudentStatus;
    const normalizedGender = stu.gender === 'Female' || stu.gender === 'Other' ? stu.gender : 'Male';
    const normalizedBlood = (stu.blood_group || 'Unknown') as BloodGroup;

    setEditForm({
      admission_number: stu.admission_number || '',
      roll_number: stu.roll_number || '',
      name_en: stu.name_en || '',
      name_ur: stu.name_ur || '',
      father_name: stu.father_name || '',
      mother_name: stu.mother_name || '',
      father_cnic: stu.father_cnic || '',
      b_form_number: stu.b_form_number || '',
      date_of_birth: stu.date_of_birth || '',
      gender: normalizedGender,
      blood_group: normalizedBlood,
      parent_mobile: stu.parent_mobile || '',
      parent_email: stu.parent_email || '',
      student_email: stu.student_email || '',
      emergency_contact: stu.emergency_contact || '',
      province: stu.province || 'Punjab',
      district: stu.district || '',
      tehsil: stu.tehsil || '',
      village: stu.village || '',
      complete_address: stu.complete_address || '',
      previous_school_name: stu.previous_school_name || stu.previous_school || '',
      tc_number: stu.tc_number || '',
      reason_for_leaving: stu.reason_for_leaving || '',
      requires_transport: stu.requires_transport || false,
      transport_route: stu.transport_route || '',
      transport_stop: stu.transport_stop || '',
      allergies: stu.allergies || '',
      disabilities: stu.disabilities || '',
      special_needs: stu.special_needs || '',
      birth_certificate_url: stu.birth_certificate_url || '',
      previous_report_card_url: stu.previous_report_card_url || '',
      admission_date: stu.admission_date || '',
      academic_session_id: stu.academic_session_id || '',
      class_id: stu.class_id || '',
      section_id: stu.section_id || '',
      admission_fee_pkr: String(Number(stu.admission_fee_pkr || 0)),
      monthly_fee_pkr: String(Number(stu.monthly_fee_pkr || 0)),
      discount_pkr: String(Number(stu.discount_pkr || 0)),
      scholarship_note: stu.scholarship_note || '',
      status: ['active', 'inactive', 'graduated', 'transferred', 'withdrawn'].includes(normalizedStatus) ? normalizedStatus : 'active',
    });
    setEditPhotoPreview(stu.photo_url || null);
    setEditPhotoFile(null);
    setRemovePhoto(false);
    setHasUnsavedChanges(false);
    setActionModal({ student: stu, mode: 'edit' });
  };

  const handleLifecycleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;

    const { student, mode } = actionModal;
    
    // Validation for Promote
    if (mode === 'promote' && targetClassCapacity && targetClassCapacity.current >= targetClassCapacity.max) {
      toast({ title: 'Class is full', description: 'Cannot promote student to a full class.', variant: 'error' });
      return;
    }

    // Unsaved changes check
    if (mode === 'edit' && !hasUnsavedChanges && !editPhotoFile && !removePhoto) {
       // Allow submit anyway but maybe warn? No, just submit.
    }

    setSaving(true);
    try {
      let photoDataUrl: string | null = null;
      if (mode === 'edit' && editPhotoFile && !removePhoto) {
        photoDataUrl = await fileToOptimizedDataUrl(editPhotoFile);
      }

      const payload = mode === 'edit' ? {
        action: 'update_profile',
        student_id: student.id,
        ...editForm,
        photo_data_url: photoDataUrl,
        remove_photo: removePhoto,
        // Ensure nulls for empty strings
        roll_number: editForm.roll_number || null,
        name_ur: editForm.name_ur || null,
        father_name: editForm.father_name || null,
        mother_name: editForm.mother_name || null,
        father_cnic: editForm.father_cnic || null,
        b_form_number: editForm.b_form_number || null,
        date_of_birth: editForm.date_of_birth || null,
        parent_mobile: editForm.parent_mobile || null,
        parent_email: editForm.parent_email || null,
        student_email: editForm.student_email || null,
        emergency_contact: editForm.emergency_contact || null,
        province: editForm.province || null,
        district: editForm.district || null,
        tehsil: editForm.tehsil || null,
        village: editForm.village || null,
        complete_address: editForm.complete_address || null,
        previous_school_name: editForm.previous_school_name || null,
        tc_number: editForm.tc_number || null,
        reason_for_leaving: editForm.reason_for_leaving || null,
        transport_route: editForm.transport_route || null,
        transport_stop: editForm.transport_stop || null,
        allergies: editForm.allergies || null,
        disabilities: editForm.disabilities || null,
        special_needs: editForm.special_needs || null,
        birth_certificate_url: editForm.birth_certificate_url || null,
        previous_report_card_url: editForm.previous_report_card_url || null,
        admission_fee_pkr: Number(editForm.admission_fee_pkr || 0),
        monthly_fee_pkr: Number(editForm.monthly_fee_pkr || 0),
        discount_pkr: Number(editForm.discount_pkr || 0),
        scholarship_note: editForm.scholarship_note || null,
        academic_session_id: editForm.academic_session_id || null,
        class_id: editForm.class_id || null,
        section_id: editForm.section_id || null,
      } : mode === 'promote' ? {
        action: 'promote',
        student_id: student.id,
        class_id: targetClassId || student.class_id,
        notes: actionNote || null,
      } : {
        action: mode,
        student_id: student.id,
        notes: actionNote || null,
      };

      const res = await fetch('/api/students', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Update failed', description: data.error, variant: 'error' });
        return;
      }

      toast({ title: 'Student profile updated', variant: 'success' });
      if (selectedStudent?.id === student.id && data.student) {
        setSelectedStudent(data.student);
      }
      setActionModal(null);
      setEditPhotoFile(null);
      setHasUnsavedChanges(false);
      void loadData();
    } catch (err) {
      toast({ title: 'Photo processing failed', description: err instanceof Error ? err.message : 'Unable to prepare student photo.', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleBulkAction = async (mode: 'promote' | 'transfer' | 'withdraw') => {
    if (selectedIds.size === 0) return;
    if (!confirm(`Are you sure you want to ${mode} ${selectedIds.size} student(s)?`)) return;
    
    // Note: Bulk actions require a new API endpoint or loop. 
    // For now, we show a toast. In production, create /api/students/bulk
    toast({ title: 'Bulk action initiated', description: `${selectedIds.size} students selected for ${mode}. (API endpoint required)`, variant: 'info' });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === paginatedStudents.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(paginatedStudents.map(s => s.id)));
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelectedIds(next);
  };

  const getStatusBadge = (status: StudentStatus) => {
    const styles = {
      active: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
      inactive: 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-950/40 dark:text-slate-300 dark:border-slate-900',
      graduated: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
      transferred: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
      withdrawn: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
    };
    return <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${styles[status]}`}>{status}</span>;
  };

  const editAvailableSections = sections.filter((s) => s.class_id === editForm.class_id);

  const columns: TableColumn<StudentRow>[] = [
    {
      key: 'select',
      header: (
        <button onClick={toggleSelectAll} className="text-slate-400 hover:text-slate-600">
          {selectedIds.size === paginatedStudents.length && paginatedStudents.length > 0 ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
        </button>
      ),
      render: (r) => (
        <button onClick={() => toggleSelect(r.id)} className="text-slate-400 hover:text-slate-600">
          {selectedIds.has(r.id) ? <CheckSquare className="h-4 w-4 text-teal-600" /> : <Square className="h-4 w-4" />}
        </button>
      ),
    },
    {
      key: 'adm',
      header: 'Adm No / ID',
      render: (r) => (
        <div>
          <p className="font-mono-tabular font-semibold text-slate-900 dark:text-white">{r.admission_number}</p>
          {r.student_id && <p className="font-mono-tabular text-[10px] text-teal-700 dark:text-teal-400">ID: {r.student_id}</p>}
        </div>
      ),
      exportValue: (r) => `${r.admission_number}${r.student_id ? ` / ${r.student_id}` : ''}`,
    },
    {
      key: 'name',
      header: 'Student Name',
      render: (r) => (
        <div className="flex items-center gap-2.5">
          {r.photo_url ? (
            <img src={r.photo_url} alt={r.name_en} referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.display = 'none')} className="h-9 w-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0" />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-900 text-[11px] font-bold text-teal-700 dark:text-teal-300">
              {r.name_en.split(' ').slice(0, 2).map((p) => p[0] || '').join('').toUpperCase()}
            </div>
          )}
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">{r.name_en}</p>
            {r.father_name && <p className="text-[10px] text-slate-500">S/D/O: {r.father_name}</p>}
          </div>
        </div>
      ),
      exportValue: (r) => r.name_en,
    },
    {
      key: 'class',
      header: 'Class / Section',
      render: (r) => `${(r.class_id && classMap.get(r.class_id)) || '—'}${r.section_id && sectionMap.get(r.section_id) ? ` (${sectionMap.get(r.section_id)})` : ''}`,
      exportValue: (r) => (r.class_id && classMap.get(r.class_id)) || '',
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (r) => (
        <div className="text-[11px]">
          <p className="font-mono-tabular">{r.parent_mobile || '—'}</p>
          <p className="text-slate-500 truncate max-w-[120px]">{r.parent_email || '—'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => getStatusBadge(r.status),
      exportValue: (r) => r.status,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <button type="button" onClick={() => openProfile(r)} className="rounded border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="View Profile"><User className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => openEditModal(r)} className="rounded border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="Edit"><Edit3 className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => generateStudentIdCardPdf({ nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone }, { admission_no: r.admission_number, roll_no: r.roll_number, student_id: r.student_id, name_en: r.name_en, qr_token: r.qr_token, photo_url: r.photo_url, b_form: r.b_form_number, emergency_contact: r.emergency_contact, className: (r.class_id && classMap.get(r.class_id)) || undefined, sectionName: (r.section_id && sectionMap.get(r.section_id)) || undefined })} className="rounded border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="ID Card"><FileText className="h-3.5 w-3.5" /></button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Student Directory</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Manage profiles, promotions, and documents.</p>
        </div>
        <div className="flex gap-2">
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2 rounded-lg bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 px-3 py-1.5">
              <span className="text-xs font-semibold text-teal-900 dark:text-teal-200">{selectedIds.size} selected</span>
              <button onClick={() => handleBulkAction('promote')} className="text-[10px] font-bold text-teal-700 hover:underline">Promote</button>
              <button onClick={() => handleBulkAction('transfer')} className="text-[10px] font-bold text-amber-700 hover:underline">Transfer</button>
              <button onClick={() => setSelectedIds(new Set())} className="text-[10px] font-bold text-slate-500 hover:underline">Clear</button>
            </div>
          )}
          <Link href="/dashboard/admissions" className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> New Admission
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <input type="text" placeholder="Search name, adm no, father..." value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }} className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs" />
        <select value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setCurrentPage(1); }} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs">
          <option value="All">All Classes</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs">
          <option value="All">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="graduated">Graduated</option>
          <option value="transferred">Transferred</option>
          <option value="withdrawn">Withdrawn</option>
        </select>
      </div>

      {/* Table */}
      <DataTable
        title={`${filteredStudents.length} Student(s) Found`}
        rows={paginatedStudents}
        columns={columns}
        loading={loading}
        getRowKey={(r) => r.id}
        getSearchText={(r) => `${r.admission_number} ${r.name_en} ${r.father_name} ${r.b_form_number || ''}`}
        exportFileName="students-directory"
      />

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">Page {currentPage} of {totalPages}</p>
          <div className="flex gap-2">
            <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      <ModalDialog open={Boolean(selectedStudent)} onClose={() => setSelectedStudent(null)} title={selectedStudent?.name_en || 'Student Profile'} subtitle={selectedStudent ? `Admission No: ${selectedStudent.admission_number}` : undefined} maxWidthClass="max-w-3xl">
        {selectedStudent && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
              {selectedStudent.photo_url ? (
                <img src={selectedStudent.photo_url} alt={selectedStudent.name_en} referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.display = 'none')} className="h-20 w-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0" />
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-900 text-lg font-bold text-teal-700 dark:text-teal-300">
                  {selectedStudent.name_en.split(' ').slice(0, 2).map((p) => p[0] || '').join('').toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-base font-bold text-slate-900 dark:text-white">{selectedStudent.name_en}</p>
                  {getStatusBadge(selectedStudent.status)}
                  {selectedStudent.blood_group && selectedStudent.blood_group !== 'Unknown' && <span className="rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:text-red-300 flex items-center gap-1"><Heart className="h-3 w-3" /> {selectedStudent.blood_group}</span>}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">Class: <span className="font-semibold">{(selectedStudent.class_id && classMap.get(selectedStudent.class_id)) || '—'} {selectedStudent.section_id && sectionMap.get(selectedStudent.section_id) ? `(${sectionMap.get(selectedStudent.section_id)})` : ''}</span></p>
                <p className="text-xs text-slate-500">Guardian: {selectedStudent.father_name || '—'} ({selectedStudent.parent_mobile || 'No Phone'})</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-1">Personal Info</h4>
                <p><span className="text-slate-500">DOB:</span> {selectedStudent.date_of_birth || '—'}</p>
                <p><span className="text-slate-500">Gender:</span> {selectedStudent.gender}</p>
                <p><span className="text-slate-500">B-Form:</span> {selectedStudent.b_form_number || '—'}</p>
                <p><span className="text-slate-500">Address:</span> {selectedStudent.complete_address || '—'}</p>
              </div>
              <div className="space-y-2">
                <h4 className="font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-1">Academic & Fee</h4>
                <p><span className="text-slate-500">Session:</span> {(selectedStudent.academic_session_id && sessionMap.get(selectedStudent.academic_session_id)) || '—'}</p>
                <p><span className="text-slate-500">Monthly Fee:</span> PKR {Number(selectedStudent.monthly_fee_pkr || 0).toLocaleString()}</p>
                <p><span className="text-slate-500">Discount:</span> PKR {Number(selectedStudent.discount_pkr || 0).toLocaleString()}</p>
                {selectedStudent.requires_transport && <p className="text-teal-700 dark:text-teal-400 font-semibold flex items-center gap-1"><Bus className="h-3 w-3" /> Transport: {selectedStudent.transport_route || 'Assigned'}</p>}
              </div>
              {selectedStudent.allergies && (
                <div className="col-span-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-2 text-amber-900 dark:text-amber-200">
                  <span className="font-bold">Medical Alert:</span> {selectedStudent.allergies}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <button type="button" onClick={() => { const t = selectedStudent; setSelectedStudent(null); openEditModal(t); }} className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white">Edit Profile</button>
              <button type="button" onClick={() => { setActionNote(''); setActionModal({ student: selectedStudent, mode: 'transfer' }); setSelectedStudent(null); }} className="rounded-lg border border-amber-300 px-3 py-1.5 font-semibold text-amber-700 dark:text-amber-300">Transfer</button>
              <button type="button" onClick={() => { setActionNote(''); setActionModal({ student: selectedStudent, mode: 'withdraw' }); setSelectedStudent(null); }} className="rounded-lg border border-red-300 px-3 py-1.5 font-semibold text-red-700 dark:text-red-300">Withdraw</button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Action Modal (Edit/Promote/Transfer/Withdraw) */}
      <ModalDialog open={Boolean(actionModal)} onClose={() => { if(hasUnsavedChanges && actionModal?.mode === 'edit' && !confirm('You have unsaved changes. Discard?')) return; setActionModal(null); }} maxWidthClass={actionModal?.mode === 'edit' ? 'max-w-4xl' : 'max-w-xl'} title={actionModal?.mode === 'edit' ? `Edit Profile — ${actionModal.student.name_en}` : actionModal?.mode === 'promote' ? 'Promote Student' : actionModal?.mode === 'transfer' ? 'Transfer Student' : 'Withdraw Student'}>
        {actionModal && (
          <form onSubmit={handleLifecycleSubmit} className="space-y-5 text-xs">
            {actionModal.mode === 'edit' && (
              <>
                {/* Photo & Basic Info */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex justify-between items-center">
                    <p className="font-semibold">01. Photo & Basic Info</p>
                    {editPhotoPreview && <button type="button" onClick={() => { setEditPhotoPreview(null); setEditPhotoFile(null); setRemovePhoto(true); setHasUnsavedChanges(true); }} className="text-red-600 flex items-center gap-1"><Trash2 className="h-3 w-3" /> Remove</button>}
                  </div>
                  <WebcamPhotoCapture valueUrl={editPhotoPreview} onCaptureFile={(file, preview) => { setEditPhotoFile(file); setEditPhotoPreview(preview); setRemovePhoto(false); setHasUnsavedChanges(true); }} />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2">
                    <EditField label="Admission Number *" required value={editForm.admission_number} onChange={(v) => { setEditForm({ ...editForm, admission_number: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="Student Name (English) *" required value={editForm.name_en} onChange={(v) => { setEditForm({ ...editForm, name_en: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="Father Name" value={editForm.father_name} onChange={(v) => { setEditForm({ ...editForm, father_name: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="B-Form" value={editForm.b_form_number} onChange={(v) => { setEditForm({ ...editForm, b_form_number: v }); setHasUnsavedChanges(true); }} />
                    <div>
                      <label className="block font-medium">Gender</label>
                      <select value={editForm.gender} onChange={(e) => { setEditForm({ ...editForm, gender: e.target.value as Gender }); setHasUnsavedChanges(true); }} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                        <option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium">Blood Group</label>
                      <select value={editForm.blood_group} onChange={(e) => { setEditForm({ ...editForm, blood_group: e.target.value as BloodGroup }); setHasUnsavedChanges(true); }} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                        {BLOOD_GROUPS.map(bg => <option key={bg} value={bg}>{bg}</option>)}
                      </select>
                    </div>
                    <EditField label="Date of Birth" type="date" value={editForm.date_of_birth} onChange={(v) => { setEditForm({ ...editForm, date_of_birth: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="Parent Mobile" value={editForm.parent_mobile} onChange={(v) => { setEditForm({ ...editForm, parent_mobile: v }); setHasUnsavedChanges(true); }} />
                    <div>
                      <label className="block font-medium">Status</label>
                      <select value={editForm.status} onChange={(e) => { setEditForm({ ...editForm, status: e.target.value as StudentStatus }); setHasUnsavedChanges(true); }} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                        <option value="active">Active</option><option value="inactive">Inactive</option><option value="graduated">Graduated</option><option value="transferred">Transferred</option><option value="withdrawn">Withdrawn</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Academic & Transport */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <p className="font-semibold">02. Academic & Transport</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block font-medium">Class</label>
                      <select value={editForm.class_id} onChange={(e) => { setEditForm({ ...editForm, class_id: e.target.value, section_id: '' }); setHasUnsavedChanges(true); }} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                        <option value="">Select Class</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium">Section</label>
                      <select value={editForm.section_id} onChange={(e) => { setEditForm({ ...editForm, section_id: e.target.value }); setHasUnsavedChanges(true); }} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                        <option value="">Select Section</option>{editAvailableSections.map((sec) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
                      </select>
                    </div>
                    <EditField label="Previous School" value={editForm.previous_school_name} onChange={(v) => { setEditForm({ ...editForm, previous_school_name: v }); setHasUnsavedChanges(true); }} />
                    <div className="sm:col-span-3 flex items-center gap-2 mt-2">
                      <input type="checkbox" id="req_transport" checked={editForm.requires_transport} onChange={(e) => { setEditForm({ ...editForm, requires_transport: e.target.checked }); setHasUnsavedChanges(true); }} className="h-4 w-4 accent-teal-600" />
                      <label htmlFor="req_transport" className="font-medium cursor-pointer">Requires Transport</label>
                    </div>
                    {editForm.requires_transport && (
                      <>
                        <EditField label="Transport Route" value={editForm.transport_route} onChange={(v) => { setEditForm({ ...editForm, transport_route: v }); setHasUnsavedChanges(true); }} />
                        <EditField label="Pickup Stop" value={editForm.transport_stop} onChange={(v) => { setEditForm({ ...editForm, transport_stop: v }); setHasUnsavedChanges(true); }} />
                      </>
                    )}
                  </div>
                </div>

                {/* Medical */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <p className="font-semibold">03. Medical & Special Needs</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <EditField label="Allergies" value={editForm.allergies} onChange={(v) => { setEditForm({ ...editForm, allergies: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="Disabilities" value={editForm.disabilities} onChange={(v) => { setEditForm({ ...editForm, disabilities: v }); setHasUnsavedChanges(true); }} />
                    <EditField label="Special Needs" value={editForm.special_needs} onChange={(v) => { setEditForm({ ...editForm, special_needs: v }); setHasUnsavedChanges(true); }} />
                  </div>
                </div>
              </>
            )}

            {actionModal.mode === 'promote' && (
              <div className="space-y-3">
                <div>
                  <label className="block font-medium">Target Class</label>
                  <select value={targetClassId} onChange={(e) => setTargetClassId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                    <option value="">Select Class</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                {targetClassCapacity && (
                  <div className={`rounded-lg p-3 text-xs ${targetClassCapacity.current >= targetClassCapacity.max ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                    Capacity: {targetClassCapacity.current} / {targetClassCapacity.max} students.
                    {targetClassCapacity.current >= targetClassCapacity.max && ' Class is full!'}
                  </div>
                )}
                <div>
                  <label className="block font-medium">Remarks</label>
                  <textarea value={actionNote} onChange={(e) => setActionNote(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
              </div>
            )}

            {actionModal.mode !== 'edit' && actionModal.mode !== 'promote' && (
              <div>
                <label className="block font-medium">Remarks / Reason</label>
                <textarea value={actionNote} onChange={(e) => setActionNote(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => { if(hasUnsavedChanges && actionModal?.mode === 'edit' && !confirm('Discard changes?')) return; setActionModal(null); }} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={saving || (actionModal.mode === 'promote' && !! targetClassCapacity && targetClassCapacity.current >= targetClassCapacity.max)} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 font-semibold text-white disabled:opacity-60">
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save Changes
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}

function EditField({ label, value, onChange, type = 'text', required = false, dir }: { label: string; value: string; onChange: (val: string) => void; type?: string; required?: boolean; dir?: 'rtl' | 'ltr' }) {
  return (
    <div>
      <label className="block font-medium">{label}</label>
      <input type={type} required={required} dir={dir} min={type === 'number' ? 0 : undefined} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
    </div>
  );
}