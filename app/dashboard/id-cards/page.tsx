'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  CreditCard,
  Eye,
  GraduationCap,
  Loader2,
  Printer,
  Search,
  Users,
  CheckSquare,
  Square,
  Layout,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES — DB column names se exact match (FIX #3)
   ══════════════════════════════════════════════════════════════════ */

interface StudentCard {
  id: string;
  admission_number: string;
  name_en: string;
  name_ur?: string | null;
  father_name?: string | null;
  date_of_birth?: string | null;   // ✅ DB column (pehle 'dob' tha — galat)
  blood_group?: string | null;
  gender?: string | null;
  b_form_number?: string | null;   // ✅ DB column (pehle 'b_form' tha — galat)
  class_id: string | null;
  section_id?: string | null;
  photo_url?: string | null;
  qr_token?: string | null;
  student_id?: string | null;
  roll_number?: string | null;
  emergency_contact?: string | null;
  parent_mobile?: string | null;
  status: string;
}

interface TeacherCard {
  id: string;
  employee_code: string;
  full_name: string;
  designation?: string | null;
  cnic?: string | null;
  phone?: string | null;
  email?: string | null;
  photo_url?: string | null;
  qr_token?: string | null;
  status: string;
}

interface ClassOption { id: string; name: string; }
interface SectionOption { id: string; name: string; class_id: string; }

type CardType = 'student' | 'teacher';
type TemplateStyle = 'modern' | 'classic' | 'minimal';

const TEMPLATES: Array<{ id: TemplateStyle; name: string; description: string }> = [
  { id: 'modern', name: 'Modern', description: 'Clean design with photo on left' },
  { id: 'classic', name: 'Classic', description: 'Traditional layout with centered photo' },
  { id: 'minimal', name: 'Minimal', description: 'Simple text-focused design' },
];

/* Helper: session end date (Pakistan schools: March 31) */
const getValidUntil = (): string => {
  const now = new Date();
  const endYear = now.getMonth() >= 3 ? now.getFullYear() + 1 : now.getFullYear();
  return `${endYear}-03-31`;
};

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function IDCardsPage() {
  const router = useRouter();
  const { school } = useSchool();
  const { toast } = useToast();

  const [cardType, setCardType] = useState<CardType>('student');
  const [students, setStudents] = useState<StudentCard[]>([]);
  const [teachers, setTeachers] = useState<TeacherCard[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [selectedTemplate, setSelectedTemplate] = useState<TemplateStyle>('modern');
  const [showPreview, setShowPreview] = useState(false);
  const [previewCard, setPreviewCard] = useState<any>(null);
  const [generating, setGenerating] = useState(false);

  /* ══════════════════════════════════════════════════════════════════
     DATA LOADING
     ══════════════════════════════════════════════════════════════════ */
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;

      const { data: studentsData } = await supabase
        .from('students').select('*')
        .eq('school_id', school.id).eq('status', 'active').order('name_en');
      setStudents(studentsData || []);

      const { data: teachersData } = await supabase
        .from('teachers').select('*')
        .eq('school_id', school.id).eq('status', 'active').order('full_name');
      setTeachers(teachersData || []);

      const { data: classesData } = await supabase
        .from('classes').select('id, name')
        .eq('school_id', school.id).order('name');
      setClasses(classesData || []);

      const { data: sectionsData } = await supabase
        .from('sections').select('id, name, class_id')
        .eq('school_id', school.id).order('name');
      setSections(sectionsData || []);
    } catch {
      toast({ title: 'Load failed', description: 'Unable to load data', variant: 'error' });
    } finally {
      setLoading(false);
    }
  }, [school.id, toast]);

  useEffect(() => { void loadData(); }, [loadData]);

  /* ══════════════════════════════════════════════════════════════════
     FILTERS
     ══════════════════════════════════════════════════════════════════ */
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!s.name_en.toLowerCase().includes(q) && !s.admission_number.toLowerCase().includes(q)) return false;
      }
      if (selectedClassId && s.class_id !== selectedClassId) return false;
      if (selectedSectionId && s.section_id !== selectedSectionId) return false;
      return true;
    });
  }, [students, searchQuery, selectedClassId, selectedSectionId]);

  const filteredTeachers = useMemo(() => {
    return teachers.filter((t) => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!t.full_name.toLowerCase().includes(q) && !t.employee_code.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [teachers, searchQuery]);

  const filteredSections = useMemo(() => {
    if (!selectedClassId) return [];
    return sections.filter((s) => s.class_id === selectedClassId);
  }, [sections, selectedClassId]);

  const currentList = cardType === 'student' ? filteredStudents : filteredTeachers;

  const toggleSelectAll = () => {
    if (selectedIds.size === currentList.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(currentList.map((item) => item.id)));
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelectedIds(next);
  };

  /* ══════════════════════════════════════════════════════════════════
     SCHOOL INFO — FIX #1: logoUrl key (pehle logo_url tha → undefined)
     ══════════════════════════════════════════════════════════════════ */
  const getSchoolInfo = () => ({
    nameEn: school.name_en,
    nameUr: school.name_ur ?? undefined,
    address: school.address ?? undefined,
    city: school.city ?? undefined,
    phone: school.phone ?? undefined,
    logoUrl: school.logo_url ?? undefined,   // ✅ FIX: logoUrl (interface se match)
    pdf_primary_color: (school as any).pdf_primary_color ?? undefined,
    pdf_secondary_color: (school as any).pdf_secondary_color ?? undefined,
    pdf_header_style: ((school as any).pdf_header_style ?? undefined) as 'simple' | 'bordered' | 'background' | undefined,
    pdf_logo_position: ((school as any).pdf_logo_position ?? undefined) as 'left' | 'center' | 'right' | undefined,
    pdf_font_family: ((school as any).pdf_font_family ?? undefined) as 'helvetica' | 'times' | 'courier' | 'dejavu' | undefined,
    pdf_show_qr: (school as any).pdf_show_qr ?? undefined,
    pdf_show_principal_signature: (school as any).pdf_show_principal_signature ?? undefined,
    pdf_show_school_seal: (school as any).pdf_show_school_seal ?? undefined,
    principal_signature_url: (school as any).principal_signature_url ?? undefined,
    school_seal_url: (school as any).school_seal_url ?? undefined,
  });

  /* ══════════════════════════════════════════════════════════════════
     STUDENT PAYLOAD MAPPER — FIX #2: saare fields pass karein
     ✅ UPDATED: QR me ab student_id jayega, lamba qr_token nahi — QR halka + fast scan
     ══════════════════════════════════════════════════════════════════ */
  const mapStudentPayload = (card: StudentCard) => ({
    name_en: card.name_en,
    name_ur: card.name_ur,
    father_name: card.father_name,
    admission_no: card.admission_number,
    roll_no: card.roll_number,                          // ✅ DB: roll_number
    student_id: card.student_id,
    className: classes.find((c) => c.id === card.class_id)?.name,
    sectionName: sections.find((s) => s.id === card.section_id)?.name,
    dob: card.date_of_birth,                            // ✅ DB: date_of_birth
    blood_group: card.blood_group,                      // ✅ pass ho raha hai ab
    b_form: card.b_form_number,                         // ✅ DB: b_form_number
    gender: card.gender,                                // ✅ pass ho raha hai ab
    emergency_contact: card.emergency_contact || card.parent_mobile || school.phone,
    qr_token: card.student_id || card.admission_number || card.qr_token,
    photo_url: card.photo_url,
    session: (school as any).current_session ?? undefined,
    valid_until: getValidUntil(),
  });

  const mapTeacherPayload = (card: TeacherCard) => ({
    full_name: card.full_name,
    employee_code: card.employee_code,
    designation: card.designation,
    cnic: card.cnic,
    phone: card.phone,
    email: card.email,
    qr_token: card.employee_code || card.qr_token,
    photo_url: card.photo_url,
  });

  /* ══════════════════════════════════════════════════════════════════
     PREVIEW & PRINT
     ══════════════════════════════════════════════════════════════════ */
  const handlePreview = (card: any) => {
    setPreviewCard(card);
    setShowPreview(true);
  };

  const handlePrintSingle = async (card: any) => {
    try {
      const schoolInfo = getSchoolInfo();
      if (cardType === 'student') {
        const { generateStudentIdCardPdf } = await import('@/lib/pdf/generators');
        await generateStudentIdCardPdf(schoolInfo, mapStudentPayload(card));
      } else {
        const { generateTeacherIdCardPdf } = await import('@/lib/pdf/generators');
        await generateTeacherIdCardPdf(schoolInfo, mapTeacherPayload(card));
      }
      toast({ title: 'ID Card downloaded', variant: 'success' });
    } catch (err) {
      toast({ title: 'Print failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'error' });
    }
  };

  const handleBulkPrint = async () => {
    if (selectedIds.size === 0) {
      toast({ title: 'No cards selected', variant: 'error' });
      return;
    }

    setGenerating(true);
    try {
      const schoolInfo = getSchoolInfo();

      if (cardType === 'student') {
        const { generateStudentIdCardPdf } = await import('@/lib/pdf/generators');
        const selectedCards = filteredStudents.filter((s) => selectedIds.has(s.id));
        for (const card of selectedCards) {
          await generateStudentIdCardPdf(schoolInfo, mapStudentPayload(card));
        }
        toast({ title: `${selectedCards.length} Student ID Card(s) generated`, variant: 'success' });
      } else {
        const { generateTeacherIdCardPdf } = await import('@/lib/pdf/generators');
        const selectedCards = filteredTeachers.filter((t) => selectedIds.has(t.id));
        for (const card of selectedCards) {
          await generateTeacherIdCardPdf(schoolInfo, mapTeacherPayload(card));
        }
        toast({ title: `${selectedCards.length} Teacher ID Card(s) generated`, variant: 'success' });
      }
    } catch (err) {
      toast({ title: 'Bulk print failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'error' });
    } finally {
      setGenerating(false);
    }
  };

  /* ══════════════════════════════════════════════════════════════════
     RENDER
     ══════════════════════════════════════════════════════════════════ */
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <CreditCard className="h-6 w-6" />
            ID Cards Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Generate professional ID cards for students and staff with customizable templates
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleBulkPrint}
            disabled={generating || selectedIds.size === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
            {generating ? 'Generating...' : `Print ${selectedIds.size} Cards`}
          </button>
        </div>
      </div>

      {/* Card Type Toggle */}
      <div className="flex gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 w-fit border border-slate-200 dark:border-slate-800">
        <button
          onClick={() => { setCardType('student'); setSelectedIds(new Set()); }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            cardType === 'student' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <GraduationCap className="h-4 w-4" />
          Students ({students.length})
        </button>
        <button
          onClick={() => { setCardType('teacher'); setSelectedIds(new Set()); }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            cardType === 'teacher' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Users className="h-4 w-4" />
          Teachers ({teachers.length})
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder={`Search ${cardType === 'student' ? 'students' : 'teachers'}...`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          {cardType === 'student' && (
            <>
              <select
                value={selectedClassId}
                onChange={(e) => { setSelectedClassId(e.target.value); setSelectedSectionId(''); }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="">All Classes</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                disabled={!selectedClassId}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <option value="">All Sections</option>
                {filteredSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </>
          )}
        </div>

        {/* Template Selection */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Layout className="h-4 w-4 text-slate-500" />
            <span className="text-xs font-medium">Template:</span>
          </div>
          <div className="flex gap-2">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelectedTemplate(t.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  selectedTemplate === t.id
                    ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs">
            <CheckSquare className="h-4 w-4 text-teal-600" />
            <span className="font-semibold">{selectedIds.size}</span>
            <span>selected</span>
            <button onClick={toggleSelectAll} className="text-teal-700 hover:underline">
              {selectedIds.size === currentList.length ? 'Deselect All' : 'Select All'}
            </button>
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : currentList.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <CreditCard className="h-12 w-12 text-slate-300 mx-auto mb-3" />
          <p className="font-semibold text-slate-700 dark:text-slate-300">No {cardType}s found</p>
          <p className="text-xs text-slate-500 mt-1">Try adjusting your filters</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {currentList.map((card) => {
            const isSelected = selectedIds.has(card.id);
            return (
              <div
                key={card.id}
                className={`rounded-xl border bg-white dark:bg-slate-900 p-4 transition-all ${
                  isSelected ? 'border-teal-500 ring-2 ring-teal-500/20' : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between mb-3">
                  <button onClick={() => toggleSelect(card.id)} className="text-slate-400 hover:text-teal-600">
                    {isSelected ? <CheckSquare className="h-5 w-5 text-teal-600" /> : <Square className="h-5 w-5" />}
                  </button>
                  <div className="flex gap-1">
                    <button
                      onClick={() => handlePreview(card)}
                      className="rounded border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Preview"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => handlePrintSingle(card)}
                      className="rounded border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Print"
                    >
                      <Printer className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 mb-3">
                  {card.photo_url ? (
                    <img
                      src={card.photo_url}
                      alt={cardType === 'student' ? (card as StudentCard).name_en : (card as TeacherCard).full_name}
                      className="h-12 w-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-lg bg-teal-100 dark:bg-teal-950/30 flex items-center justify-center">
                      {cardType === 'student' ? <GraduationCap className="h-6 w-6 text-teal-600" /> : <Users className="h-6 w-6 text-teal-600" />}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                      {cardType === 'student' ? (card as StudentCard).name_en : (card as TeacherCard).full_name}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {cardType === 'student' ? (card as StudentCard).admission_number : (card as TeacherCard).employee_code}
                    </p>
                  </div>
                </div>

                {cardType === 'student' && (
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <p>Class: {classes.find((c) => c.id === (card as StudentCard).class_id)?.name || '—'}</p>
                    <p>Father: {(card as StudentCard).father_name || '—'}</p>
                    <p>Roll: {(card as StudentCard).roll_number || '—'} · Blood: {(card as StudentCard).blood_group || '—'}</p>
                  </div>
                )}
                {cardType === 'teacher' && (
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <p>Designation: {(card as TeacherCard).designation || '—'}</p>
                    <p>Phone: {(card as TeacherCard).phone || '—'}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {showPreview && previewCard && (
        <ModalDialog open={showPreview} onClose={() => setShowPreview(false)} title="ID Card Preview" maxWidthClass="max-w-2xl">
          <div className="space-y-4">
            <div className="rounded-xl border-2 border-slate-300 dark:border-slate-700 p-6 bg-white">
              <div className="text-center">
                <div className="inline-flex h-24 w-24 items-center justify-center rounded-full bg-teal-100 mb-4 overflow-hidden">
                  {previewCard.photo_url ? (
                    <img src={previewCard.photo_url} alt="Preview" className="h-full w-full object-cover" />
                  ) : (
                    <CreditCard className="h-12 w-12 text-teal-600" />
                  )}
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  {cardType === 'student' ? previewCard.name_en : previewCard.full_name}
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  {cardType === 'student' ? `Adm: ${previewCard.admission_number}` : `Emp: ${previewCard.employee_code}`}
                </p>
                {cardType === 'student' && (
                  <div className="text-xs text-slate-500 mt-2 space-y-0.5">
                    <p>Class: {classes.find((c) => c.id === previewCard.class_id)?.name || '—'}</p>
                    <p>Roll No: {previewCard.roll_number || '—'} · B-Form: {previewCard.b_form_number || '—'}</p>
                    <p>Blood: {previewCard.blood_group || '—'} · DOB: {previewCard.date_of_birth || '—'} · Gender: {previewCard.gender || '—'}</p>
                  </div>
                )}
                {cardType === 'teacher' && (
                  <p className="text-xs text-slate-500 mt-2">Designation: {previewCard.designation || '—'}</p>
                )}
                <p className="text-xs text-slate-500 mt-1 font-semibold">{school.name_en}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowPreview(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">
                Close
              </button>
              <button onClick={() => handlePrintSingle(previewCard)} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                Download PDF
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}