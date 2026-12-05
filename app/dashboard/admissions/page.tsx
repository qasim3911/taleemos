'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { canAddStudent } from '@/lib/subscription/entitlements';
import { WebcamPhotoCapture } from '@/components/dashboard/webcam-capture';
import { useToast } from '@/components/providers/toast-provider';
import { fileToOptimizedDataUrl } from '@/lib/utils/image-data-url';
import {
  AlertTriangle,
  Baby,
  BookOpen,
  Bus,
  CheckCircle2,
  ClipboardList,
  FileText,
  Heart,
  Loader2,
  RefreshCw,
  Save,
  School,
  Shield,
  User,
  Users,
  XCircle,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

type Gender = 'Male' | 'Female' | 'Other';
type Relationship = 'Father' | 'Mother' | 'Guardian' | 'Step-Parent' | 'Grandparent' | 'Uncle' | 'Aunt' | 'Other';
type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-' | 'Unknown';

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'];

const RELATIONSHIPS: Relationship[] = ['Father', 'Mother', 'Guardian', 'Step-Parent', 'Grandparent', 'Uncle', 'Aunt', 'Other'];

// Validation Regex
const CNIC_REGEX = /^\d{5}-\d{7}-\d{1}$/;
const PHONE_REGEX = /^03\d{2}-?\d{7}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AdmissionForm {
  // Student Info
  admission_no: string;
  student_id_code: string;
  roll_no: string;
  name_en: string;
  name_ur: string;
  b_form: string;
  dob: string;
  gender: Gender;
  blood_group: BloodGroup;
  address: string;
  admission_date: string;
  email: string;
  emergency_contact: string;
  
  // Class Placement
  session_id: string;
  class_id: string;
  section_id: string;
  
  // Guardian Info
  guardian_name: string;
  guardian_relationship: Relationship;
  guardian_phone: string;
  guardian_email: string;
  guardian_cnic: string;
  
  // Previous School
  previous_school_name: string;
  previous_school_address: string;
  tc_number: string;
  reason_for_leaving: string;
  
  // Transport
  requires_transport: boolean;
  transport_route: string;
  transport_stop: string;
  
  // Documents
  birth_certificate_url: string;
  previous_report_card_url: string;
  additional_documents_url: string;
  
  // Medical
  allergies: string;
  disabilities: string;
  special_needs: string;
}

interface ClassCapacity {
  class_id: string;
  class_name: string;
  current_students: number;
  max_students: number;
  available_seats: number;
}

interface DuplicateStudent {
  id: string;
  name_en: string;
  b_form: string;
  dob: string;
  class_name: string;
}

const INITIAL_FORM: AdmissionForm = {
  admission_no: '',
  student_id_code: '',
  roll_no: '',
  name_en: '',
  name_ur: '',
  b_form: '',
  dob: '',
  gender: 'Male',
  blood_group: 'Unknown',
  address: '',
  admission_date: new Date().toISOString().slice(0, 10),
  email: '',
  emergency_contact: '',
  session_id: '',
  class_id: '',
  section_id: '',
  guardian_name: '',
  guardian_relationship: 'Father',
  guardian_phone: '',
  guardian_email: '',
  guardian_cnic: '',
  previous_school_name: '',
  previous_school_address: '',
  tc_number: '',
  reason_for_leaving: '',
  requires_transport: false,
  transport_route: '',
  transport_stop: '',
  birth_certificate_url: '',
  previous_report_card_url: '',
  additional_documents_url: '',
  allergies: '',
  disabilities: '',
  special_needs: '',
};

/* ══════════════════════════════════════════════════════════════════
   UTILITIES
   ══════════════════════════════════════════════════════════════════ */

async function compressStudentPhoto(file: File): Promise<File> {
  // FIX #1: GIF/SVG skip
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') return file;
  if (file.size <= 200 * 1024) return file;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const maxSize = 600;
    let { width, height } = bitmap;
    if (width > maxSize || height > maxSize) {
      const ratio = Math.min(maxSize / width, maxSize / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);

    // FIX #2: WebP try, JPEG fallback
    let quality = 0.82;
    let blob: Blob | null = null;
    const mimeTypes = ['image/webp', 'image/jpeg'];
    for (const mime of mimeTypes) {
      for (let i = 0; i < 4; i++) {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
        if (blob && blob.size <= 200 * 1024) break;
        if (!blob || quality <= 0.4) break;
        quality -= 0.15;
      }
      if (blob && blob.size <= 200 * 1024) break;
    }
    if (!blob) return file;
    const ext = mimeTypes[0] === 'image/webp' ? '.webp' : '.jpg';
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + ext, { type: blob.type });
  } finally {
    // FIX #3: Memory leak fix
    if (bitmap) bitmap.close();
  }
}

function validateCNIC(cnic: string): boolean {
  if (!cnic) return true; // Optional
  return CNIC_REGEX.test(cnic);
}

function validatePhone(phone: string): boolean {
  if (!phone) return true; // Optional
  return PHONE_REGEX.test(phone);
}

function validateEmail(email: string): boolean {
  if (!email) return true; // Optional
  return EMAIL_REGEX.test(email);
}

function validateDOB(dob: string): { valid: boolean; message: string } {
  if (!dob) return { valid: false, message: 'Date of Birth is required.' };
  const birthDate = new Date(dob);
  const today = new Date();
  const age = today.getFullYear() - birthDate.getFullYear();
  if (birthDate > today) return { valid: false, message: 'Date of Birth cannot be in the future.' };
  if (age < 3) return { valid: false, message: 'Student must be at least 3 years old.' };
  if (age > 25) return { valid: false, message: 'Student age exceeds maximum limit (25 years).' };
  return { valid: true, message: '' };
}

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function AdmissionsPage() {
  const router = useRouter();
  const { school, entitlements } = useSchool();
  const { toast } = useToast();

  const [sessions, setSessions] = useState<Array<{ id: string; name: string }>>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; max_students?: number }>>([]);
  const [sections, setSections] = useState<Array<{ id: string; name: string; class_id: string }>>([]);
  const [classCapacities, setClassCapacities] = useState<Map<string, ClassCapacity>>(new Map());
  
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loadingIds, setLoadingIds] = useState(true);
  const [admManuallyEdited, setAdmManuallyEdited] = useState(false);
  
  const [matchedGuardian, setMatchedGuardian] = useState<{
    id: string;
    full_name: string;
    relationship?: string;
    phone: string;
    email?: string | null;
    cnic?: string | null;
    address?: string | null;
    existing_children_count?: number;
  } | null>(null);

  const [duplicateStudent, setDuplicateStudent] = useState<DuplicateStudent | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [autoSaveTimer, setAutoSaveTimer] = useState<NodeJS.Timeout | null>(null);

  const [form, setForm] = useState<AdmissionForm>(() => {
    // Load from localStorage (auto-save)
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('admission_draft');
      if (saved) {
        try {
          return { ...INITIAL_FORM, ...JSON.parse(saved) };
        } catch {
          return INITIAL_FORM;
        }
      }
    }
    return INITIAL_FORM;
  });

  // Auto-save to localStorage
  useEffect(() => {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    const timer = setTimeout(() => {
      localStorage.setItem('admission_draft', JSON.stringify(form));
    }, 1000);
    setAutoSaveTimer(timer);
    return () => clearTimeout(timer);
  }, [form]);

  // Fetch initial data
  useEffect(() => {
    let active = true;
    const supabase = createSupabaseBrowserClient();
    if (supabase) {
      Promise.all([
        supabase.from('academic_sessions').select('id, name').eq('school_id', school.id),
        supabase.from('classes').select('id, name, max_students').eq('school_id', school.id).order('level_order'),
        supabase.from('sections').select('id, name, class_id').eq('school_id', school.id),
      ]).then(([sessRes, clsRes, secRes]) => {
        if (!active) return;
        setSessions(sessRes.data ?? []);
        setClasses(clsRes.data ?? []);
        setSections(secRes.data ?? []);
      });
    }

    fetch('/api/students?nextIdentifiers=1', { cache: 'no-store' })
      .then((res) => res.json().catch(() => ({})).then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!active) return;
        if (ok && data.admissionNumber) {
          setForm((prev) => ({
            ...prev,
            admission_no: data.admissionNumber,
            student_id_code: data.studentId || '',
            roll_no: data.rollNumber || prev.roll_no,
          }));
          setAdmManuallyEdited(false);
        }
      })
      .finally(() => {
        if (active) setLoadingIds(false);
      });

    return () => {
      active = false;
    };
  }, [school.id]);

  // Guardian matching
  useEffect(() => {
    const phone = form.guardian_phone.trim();
    const cnic = form.guardian_cnic.trim();

    const timer = setTimeout(async () => {
      if (!phone && !cnic) {
        setMatchedGuardian(null);
        return;
      }
      try {
        const query = phone ? `phone=${encodeURIComponent(phone)}` : `cnic=${encodeURIComponent(cnic)}`;
        const res = await fetch(`/api/guardians?${query}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.guardian) {
          setMatchedGuardian(data.guardian);
        } else {
          setMatchedGuardian(null);
        }
      } catch (err) {
        console.error('[Admissions] Guardian lookup failed:', err);
      }
    }, !phone && !cnic ? 0 : 400);

    return () => clearTimeout(timer);
  }, [form.guardian_phone, form.guardian_cnic]);

  // Duplicate detection
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!form.b_form && !form.name_en) {
        setDuplicateStudent(null);
        return;
      }
      try {
        const params = new URLSearchParams();
        if (form.b_form) params.append('b_form', form.b_form);
        if (form.name_en && form.dob) {
          params.append('name', form.name_en);
          params.append('dob', form.dob);
        }
        const res = await fetch(`/api/students/check-duplicate?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.duplicate) {
          setDuplicateStudent(data.duplicate);
        } else {
          setDuplicateStudent(null);
        }
      } catch (err) {
        console.error('[Admissions] Duplicate check failed:', err);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [form.b_form, form.name_en, form.dob]);

  // Class capacity check
  useEffect(() => {
    const fetchCapacity = async () => {
      if (!form.class_id) return;
      try {
        const res = await fetch(`/api/classes/${form.class_id}/capacity`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.capacity) {
          setClassCapacities((prev) => {
            const next = new Map(prev);
            next.set(form.class_id, data.capacity);
            return next;
          });
        }
      } catch (err) {
        console.error('[Admissions] Capacity check failed:', err);
      }
    };
    fetchCapacity();
  }, [form.class_id]);

  const limitCheck = canAddStudent(entitlements);
  const availableSections = sections.filter((s) => s.class_id === form.class_id);
  const selectedClassCapacity = classCapacities.get(form.class_id);

  // Form validation
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    
    if (!form.name_en.trim()) errors.name_en = 'Student Name (English) is required.';
    if (!form.dob) errors.dob = 'Date of Birth is required.';
    else {
      const dobValidation = validateDOB(form.dob);
      if (!dobValidation.valid) errors.dob = dobValidation.message;
    }
    if (!form.gender) errors.gender = 'Gender is required.';
    if (!form.class_id) errors.class_id = 'Class is required.';
    if (!form.guardian_name.trim()) errors.guardian_name = 'Guardian Name is required.';
    if (!form.guardian_phone.trim()) errors.guardian_phone = 'Guardian Phone is required.';
    else if (!validatePhone(form.guardian_phone)) errors.guardian_phone = 'Invalid phone format (e.g., 0300-1234567).';
    
    if (form.b_form && !validateCNIC(form.b_form)) errors.b_form = 'Invalid B-Form format (e.g., 35202-1234567-1).';
    if (form.guardian_cnic && !validateCNIC(form.guardian_cnic)) errors.guardian_cnic = 'Invalid CNIC format.';
    if (form.email && !validateEmail(form.email)) errors.email = 'Invalid email format.';
    if (form.guardian_email && !validateEmail(form.guardian_email)) errors.guardian_email = 'Invalid email format.';
    
    if (selectedClassCapacity && selectedClassCapacity.available_seats <= 0) {
      errors.class_id = `Class ${selectedClassCapacity.class_name} is full (${selectedClassCapacity.current_students}/${selectedClassCapacity.max_students}).`;
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const fetchNextIdentifiers = async () => {
    setLoadingIds(true);
    try {
      const res = await fetch('/api/students?nextIdentifiers=1', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.admissionNumber) {
        setForm((prev) => ({
          ...prev,
          admission_no: data.admissionNumber,
          student_id_code: data.studentId || '',
          roll_no: data.rollNumber || prev.roll_no,
        }));
        setAdmManuallyEdited(false);
      }
    } finally {
      setLoadingIds(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!validateForm()) {
      toast({ title: 'Please fix the errors', description: 'Check the highlighted fields.', variant: 'error' });
      return;
    }
    
    if (!limitCheck.allowed) {
      toast({ title: 'Admission blocked', description: limitCheck.reason, variant: 'error' });
      return;
    }

    if (duplicateStudent) {
      if (!confirm(`A student with similar details already exists: ${duplicateStudent.name_en} (${duplicateStudent.class_name}). Do you still want to proceed?`)) {
        return;
      }
    }

    setSubmitting(true);
    try {
      let photoDataUrl: string | undefined;
      if (photoFile) {
        const compressedFile = await compressStudentPhoto(photoFile);
        photoDataUrl = await fileToOptimizedDataUrl(compressedFile);
      }

      const res = await fetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          photo_data_url: photoDataUrl || null,
          auto_generate_ids: !admManuallyEdited,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        toast({ title: 'Admission failed', description: data.error, variant: 'error' });
        return;
      }

      // Clear draft
      localStorage.removeItem('admission_draft');
      
      const sidText = data.student?.student_id
        ? ` · Student ID: ${data.student.student_id}`
        : data.studentIdColumnMissing
          ? ' (Run SQL migration 003 in /setup-guide to save Student ID column in Supabase)'
          : '';
      toast({
        title: 'Student admitted successfully',
        description: data.student
          ? `Adm No: ${data.student.admission_number}${sidText}`
          : undefined,
        variant: 'success',
      });
      router.push('/dashboard/students');
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  const updateForm = (key: keyof AdmissionForm, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (formErrors[key]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">New Student Admission</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Student quota: <span className="font-mono-tabular font-semibold">{entitlements.currentStudents} / {entitlements.maxStudents || 'Unlimited'}</span>
          </p>
        </div>
      </div>

      {!limitCheck.allowed && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          {limitCheck.reason}
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
        
        {/* ═══════════════════════════════════════════════════════════════
            SECTION 1: STUDENT PHOTO & IDENTIFICATION
            ═══════════════════════════════════════════════════════════════ */}
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <User className="h-4 w-4" />
            01. Student Photo & Identification
          </h2>
          <div className="mt-3">
            <WebcamPhotoCapture
              valueUrl={photoPreview}
              onCaptureFile={async (file, preview) => {
                const compressed = await compressStudentPhoto(file);
                setPhotoFile(compressed);
                setPhotoPreview(preview);
              }}
            />
          </div>

          {/* Auto-Generated IDs */}
          <div className="mt-4 rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/60 dark:bg-teal-950/20 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">Auto-Generated Unique Identifiers</p>
                <p className="text-[11px] text-teal-700 dark:text-teal-400">Admission No, Student ID & Roll No are automatically assigned.</p>
              </div>
              <button
                type="button"
                onClick={fetchNextIdentifiers}
                disabled={loadingIds}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-[11px] font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-50 dark:hover:bg-slate-900 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingIds ? 'animate-spin' : ''}`} />
                Generate New IDs
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Admission Number *</label>
                <input
                  type="text"
                  value={form.admission_no}
                  onChange={(e) => {
                    updateForm('admission_no', e.target.value);
                    setAdmManuallyEdited(true);
                  }}
                  placeholder="Auto-generated"
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm font-mono-tabular font-semibold ${formErrors.admission_no ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Student ID</label>
                <input
                  type="text"
                  readOnly
                  value={form.student_id_code}
                  placeholder="Auto-generated"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 px-3 py-2 text-sm font-mono-tabular font-semibold text-teal-800 dark:text-teal-300"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Roll Number</label>
                <input
                  type="text"
                  value={form.roll_no}
                  onChange={(e) => updateForm('roll_no', e.target.value)}
                  placeholder="Auto-assigned"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
            </div>
          </div>

          {/* Student Basic Info */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">B-Form / CRC Number</label>
              <input
                type="text"
                value={form.b_form}
                onChange={(e) => updateForm('b_form', e.target.value)}
                placeholder="35202-1234567-1"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.b_form ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.b_form && <p className="mt-1 text-[10px] text-red-600">{formErrors.b_form}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Student Name (English) *</label>
              <input
                type="text"
                required
                value={form.name_en}
                onChange={(e) => updateForm('name_en', e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.name_en ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.name_en && <p className="mt-1 text-[10px] text-red-600">{formErrors.name_en}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Student Name (Urdu)</label>
              <input
                dir="rtl"
                type="text"
                value={form.name_ur}
                onChange={(e) => updateForm('name_ur', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Gender *</label>
              <select
                value={form.gender}
                onChange={(e) => updateForm('gender', e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.gender ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
              {formErrors.gender && <p className="mt-1 text-[10px] text-red-600">{formErrors.gender}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Blood Group *</label>
              <select
                value={form.blood_group}
                onChange={(e) => updateForm('blood_group', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>{bg}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Date of Birth *</label>
              <input
                type="date"
                value={form.dob}
                onChange={(e) => updateForm('dob', e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.dob ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.dob && <p className="mt-1 text-[10px] text-red-600">{formErrors.dob}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Admission Date</label>
              <input
                type="date"
                value={form.admission_date}
                onChange={(e) => updateForm('admission_date', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Student Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => updateForm('email', e.target.value)}
                placeholder="student@school.edu"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.email ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.email && <p className="mt-1 text-[10px] text-red-600">{formErrors.email}</p>}
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 2: CLASS & SESSION PLACEMENT
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <School className="h-4 w-4" />
            02. Class & Session Placement
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Academic Session</label>
              <select
                value={form.session_id}
                onChange={(e) => updateForm('session_id', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Select Session</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Class *</label>
              <select
                value={form.class_id}
                onChange={(e) => updateForm('class_id', e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.class_id ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              >
                <option value="">Select Class</option>
                {classes.map((c) => {
                  const capacity = classCapacities.get(c.id);
                  const isFull = capacity && capacity.available_seats <= 0;
                  return (
                    <option key={c.id} value={c.id} disabled={isFull}>
                      {c.name} {capacity ? `(${capacity.current_students}/${capacity.max_students})` : ''} {isFull ? '— FULL' : ''}
                    </option>
                  );
                })}
              </select>
              {formErrors.class_id && <p className="mt-1 text-[10px] text-red-600">{formErrors.class_id}</p>}
              {selectedClassCapacity && (
                <p className="mt-1 text-[10px] text-slate-500">
                  Available seats: <span className={selectedClassCapacity.available_seats <= 5 ? 'text-amber-600 font-semibold' : 'text-emerald-600 font-semibold'}>{selectedClassCapacity.available_seats}</span>
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Section</label>
              <select
                value={form.section_id}
                onChange={(e) => updateForm('section_id', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Select Section</option>
                {availableSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>{sec.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Emergency Contact</label>
              <input
                type="tel"
                value={form.emergency_contact}
                onChange={(e) => updateForm('emergency_contact', e.target.value)}
                placeholder="0300-1234567"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Residential Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => updateForm('address', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 3: PARENT / GUARDIAN PROFILE
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Users className="h-4 w-4" />
                03. Parent / Guardian Profile
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verified guardian enables multi-child linking in the Student App.
              </p>
            </div>
            {matchedGuardian && (
              <span className="inline-flex items-center gap-1 rounded-full border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 px-3 py-1 text-xs font-semibold text-purple-700 dark:text-purple-300">
                <CheckCircle2 className="h-3 w-3" />
                Existing Guardian Found {matchedGuardian.existing_children_count ? `(${matchedGuardian.existing_children_count} children)` : ''}
              </span>
            )}
          </div>

          {matchedGuardian && (
            <div className="mt-3 rounded-xl border border-purple-300 dark:border-purple-800 bg-purple-50/80 dark:bg-purple-950/30 p-4 text-xs text-purple-950 dark:text-purple-200 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="font-bold text-sm">Existing Guardian: {matchedGuardian.full_name} ({matchedGuardian.phone})</p>
                <p className="text-[11px] text-purple-800 dark:text-purple-300">
                  This student will be linked as a sibling. {matchedGuardian.existing_children_count && matchedGuardian.existing_children_count > 0 && 'Sibling discount may apply.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setForm((prev) => ({
                    ...prev,
                    guardian_name: matchedGuardian.full_name,
                    guardian_relationship: (matchedGuardian.relationship as Relationship) || prev.guardian_relationship,
                    guardian_email: matchedGuardian.email || prev.guardian_email,
                    guardian_cnic: matchedGuardian.cnic || prev.guardian_cnic,
                    address: matchedGuardian.address || prev.address,
                  }));
                }}
                className="rounded-lg bg-purple-700 hover:bg-purple-800 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
              >
                Use Guardian Details
              </button>
            </div>
          )}

          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Guardian Name *</label>
              <input
                type="text"
                value={form.guardian_name}
                onChange={(e) => updateForm('guardian_name', e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.guardian_name ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.guardian_name && <p className="mt-1 text-[10px] text-red-600">{formErrors.guardian_name}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Relationship *</label>
              <select
                value={form.guardian_relationship}
                onChange={(e) => updateForm('guardian_relationship', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {RELATIONSHIPS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Contact Number *</label>
              <input
                type="tel"
                value={form.guardian_phone}
                onChange={(e) => updateForm('guardian_phone', e.target.value)}
                placeholder="0300-1234567"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.guardian_phone ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.guardian_phone && <p className="mt-1 text-[10px] text-red-600">{formErrors.guardian_phone}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">CNIC Number</label>
              <input
                type="text"
                value={form.guardian_cnic}
                onChange={(e) => updateForm('guardian_cnic', e.target.value)}
                placeholder="35202-1234567-1"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.guardian_cnic ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.guardian_cnic && <p className="mt-1 text-[10px] text-red-600">{formErrors.guardian_cnic}</p>}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Email</label>
              <input
                type="email"
                value={form.guardian_email}
                onChange={(e) => updateForm('guardian_email', e.target.value)}
                placeholder="guardian@email.com"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.guardian_email ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.guardian_email && <p className="mt-1 text-[10px] text-red-600">{formErrors.guardian_email}</p>}
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 4: PREVIOUS SCHOOL INFO
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <BookOpen className="h-4 w-4" />
            04. Previous School Information
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Previous School Name</label>
              <input
                type="text"
                value={form.previous_school_name}
                onChange={(e) => updateForm('previous_school_name', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">TC / Transfer Certificate Number</label>
              <input
                type="text"
                value={form.tc_number}
                onChange={(e) => updateForm('tc_number', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Previous School Address</label>
              <input
                type="text"
                value={form.previous_school_address}
                onChange={(e) => updateForm('previous_school_address', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Reason for Leaving</label>
              <textarea
                rows={2}
                value={form.reason_for_leaving}
                onChange={(e) => updateForm('reason_for_leaving', e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 5: TRANSPORT
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Bus className="h-4 w-4" />
            05. Transport Facility
          </h2>
          <div className="mt-3 space-y-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.requires_transport}
                onChange={(e) => updateForm('requires_transport', e.target.checked)}
                className="h-4 w-4 accent-teal-600"
              />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Student requires school transport</span>
            </label>
            {form.requires_transport && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pl-6">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Route</label>
                  <input
                    type="text"
                    value={form.transport_route}
                    onChange={(e) => updateForm('transport_route', e.target.value)}
                    placeholder="e.g., Route 5 - Main Boulevard"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Pickup/Drop Stop</label>
                  <input
                    type="text"
                    value={form.transport_stop}
                    onChange={(e) => updateForm('transport_stop', e.target.value)}
                    placeholder="e.g., Stop 12 - Market Square"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 6: MEDICAL & SPECIAL NEEDS
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Heart className="h-4 w-4" />
            06. Medical & Special Needs
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Allergies (if any)</label>
              <input
                type="text"
                value={form.allergies}
                onChange={(e) => updateForm('allergies', e.target.value)}
                placeholder="e.g., Peanuts, Penicillin"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Disabilities (if any)</label>
              <input
                type="text"
                value={form.disabilities}
                onChange={(e) => updateForm('disabilities', e.target.value)}
                placeholder="e.g., None"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Special Needs</label>
              <input
                type="text"
                value={form.special_needs}
                onChange={(e) => updateForm('special_needs', e.target.value)}
                placeholder="e.g., Wheelchair access"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 7: DOCUMENTS
            ═══════════════════════════════════════════════════════════════ */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <FileText className="h-4 w-4" />
            07. Required Documents
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Birth Certificate URL</label>
              <input
                type="url"
                value={form.birth_certificate_url}
                onChange={(e) => updateForm('birth_certificate_url', e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Previous Report Card URL</label>
              <input
                type="url"
                value={form.previous_report_card_url}
                onChange={(e) => updateForm('previous_report_card_url', e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Additional Documents URL</label>
              <input
                type="url"
                value={form.additional_documents_url}
                onChange={(e) => updateForm('additional_documents_url', e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Submit Button */}
        <div className="flex justify-end gap-3 border-t border-slate-200 dark:border-slate-800 pt-5">
          <button
            type="button"
            onClick={() => {
              if (confirm('Clear all fields? This cannot be undone.')) {
                setForm(INITIAL_FORM);
                localStorage.removeItem('admission_draft');
              }
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Clear Form
          </button>
          <button
            type="submit"
            disabled={submitting || !limitCheck.allowed}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-white"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <Save className="h-4 w-4" />
            Complete Admission
          </button>
        </div>
      </form>
    </div>
  );
}