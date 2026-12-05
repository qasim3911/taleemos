'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { DataTable, type TableColumn } from '@/components/dashboard/data-table';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import { QuestionPaperBuilder } from '@/components/exams/question-paper-builder';
import { CreateExamMarks } from '@/components/exams/create-exam-marks';
import { computeExamGrade, computeExamPositions } from '@/lib/exams/grading';
import {
  generateClassResultSheetPdf,
  generateReportCardPdf,
} from '@/lib/pdf/generators';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardEdit,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Filter,
  GraduationCap,
  Loader2,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  XCircle,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

interface ExamRow {
  id: string;
  title: string;
  exam_type: string;
  start_date: string;
  end_date: string;
  is_published: boolean;
  created_at?: string;
}

interface StudentRow {
  id: string;
  admission_number: string;
  roll_number?: string | null;
  student_id?: string | null;
  name_en: string;
  class_id: string | null;
  section_id?: string | null;
}

interface SubjectRow {
  id: string;
  name: string;
  code?: string | null;
}

interface ClassRow {
  id: string;
  name: string;
}

interface SectionRow {
  id: string;
  name: string;
  class_id: string;
}

interface MarkRow {
  id: string;
  exam_id: string;
  student_id: string;
  subject_id: string;
  total_marks: number;
  obtained_marks: number;
  passing_marks: number;
  attendance_status: string;
  grade: string | null;
  remarks: string | null;
  grace_marks?: number;
  re_evaluation?: boolean;
}

interface ResultRow {
  student: StudentRow;
  stuMarks: MarkRow[];
  className: string;
  position: string;
  totalMax: number;
  totalObt: number;
  percentage: number;
  grade: string;
  status: 'Pass' | 'Fail' | 'Supplementary';
  subjectsSummary: string;
}

const EXAM_TYPE_OPTIONS = [
  { value: 'Monthly', label: 'Monthly Test' },
  { value: 'Midterm', label: 'Midterm / Term Exam' },
  { value: 'Final', label: 'Final Exam' },
  { value: 'Test', label: 'Class Test / Send-Up' },
];

type ActiveTab = 'papers' | 'marks' | 'exams' | 'results';
type ExamFilter = 'all' | 'published' | 'draft' | 'monthly' | 'midterm' | 'final' | 'test';

const TODAY_STR = new Date().toISOString().slice(0, 10);

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function ExamsResultsPage() {
  const { school } = useSchool();
  const { toast } = useToast();

  // Data State
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [marks, setMarks] = useState<MarkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Tab & Filter State
  const [activeTab, setActiveTab] = useState<ActiveTab>('papers');
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [resultClassFilter, setResultClassFilter] = useState<string>('');
  const [examFilter, setExamFilter] = useState<ExamFilter>('all');
  const [examSearch, setExamSearch] = useState('');
  const [examPage, setExamPage] = useState(1);
  const examPageSize = 10;

  // Modals State
  const [openExamModal, setOpenExamModal] = useState(false);
  const [editExamId, setEditExamId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<ExamRow | null>(null);
  const [publishConfirm, setPublishConfirm] = useState<{ exam: ExamRow; action: 'publish' | 'unpublish' } | null>(null);

  // Exam Form
  const [examForm, setExamForm] = useState({
    title: '',
    exam_type: 'Midterm',
    start_date: TODAY_STR,
    end_date: TODAY_STR,
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  /* ══════════════════════════════════════════════════════════════════
     DATA LOADING (FIX #5: Error handling)
     ══════════════════════════════════════════════════════════════════ */
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/exams', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to load exams data.');
        toast({ title: 'Load failed', description: data.error, variant: 'error' });
        setLoading(false);
        return;
      }
      const loadedExams: ExamRow[] = data.exams ?? [];
      setExams(loadedExams);
      setStudents(data.students ?? []);
      setSubjects(data.subjects ?? []);
      setClasses(data.classes ?? []);
      setSections(data.sections ?? []);
      setMarks(data.marks ?? []);
      setSelectedExamId((prev) => {
        if (prev && loadedExams.some((e) => e.id === prev)) return prev;
        return loadedExams[0]?.id || '';
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      setError(msg);
      toast({ title: 'Network error', description: msg, variant: 'error' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  /* ══════════════════════════════════════════════════════════════════
     MEMOIZED MAPS (FIX #10: Performance)
     ══════════════════════════════════════════════════════════════════ */
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const studentClassMap = useMemo(
    () => new Map(students.map((s) => [s.id, s.class_id ?? null])),
    [students]
  );

  // FIX #10: Pre-compute marks count per exam
  const marksCountByExam = useMemo(() => {
    const map = new Map<string, number>();
    marks.forEach((m) => map.set(m.exam_id, (map.get(m.exam_id) || 0) + 1));
    return map;
  }, [marks]);

  const positionsByExam = useMemo(() => {
    const map = new Map<string, Map<string, string>>();
    for (const ex of exams) {
      const exMarks = marks.filter((m) => m.exam_id === ex.id);
      map.set(ex.id, computeExamPositions(exMarks, studentClassMap));
    }
    return map;
  }, [exams, marks, studentClassMap]);

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || exams[0] || null,
    [exams, selectedExamId]
  );

  /* ══════════════════════════════════════════════════════════════════
     EXAM FILTERING & PAGINATION
     ══════════════════════════════════════════════════════════════════ */
  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (examSearch) {
        const q = examSearch.toLowerCase();
        if (!e.title.toLowerCase().includes(q) && !e.exam_type.toLowerCase().includes(q)) return false;
      }
      if (examFilter === 'published' && !e.is_published) return false;
      if (examFilter === 'draft' && e.is_published) return false;
      if (examFilter !== 'all' && examFilter !== 'published' && examFilter !== 'draft') {
        if (e.exam_type !== examFilter) return false;
      }
      return true;
    });
  }, [exams, examSearch, examFilter]);

  const paginatedExams = useMemo(() => {
    const start = (examPage - 1) * examPageSize;
    return filteredExams.slice(start, start + examPageSize);
  }, [filteredExams, examPage]);

  const examTotalPages = Math.ceil(filteredExams.length / examPageSize);

  /* ══════════════════════════════════════════════════════════════════
     RESULTS COMPUTATION (FIX #4, #13)
     ══════════════════════════════════════════════════════════════════ */
  const resultRows: ResultRow[] = useMemo(() => {
    if (!activeExam) return [];
    const examMarks = marks.filter((m) => m.exam_id === activeExam.id);
    const posMap = positionsByExam.get(activeExam.id) ?? new Map<string, string>();

    const byStudent = new Map<string, MarkRow[]>();
    for (const m of examMarks) {
      const stu = studentMap.get(m.student_id);
      if (!stu) continue; // FIX #4: Skip if student not found
      if (resultClassFilter && stu.class_id !== resultClassFilter) continue;
      const list = byStudent.get(m.student_id) ?? [];
      list.push(m);
      byStudent.set(m.student_id, list);
    }

    return Array.from(byStudent.entries())
      .map(([studentId, stuMarks]) => {
        const stu = studentMap.get(studentId);
        if (!stu) return null; // FIX #4: Safety check
        
        const totalMax = stuMarks.reduce((acc, m) => acc + Number(m.total_marks || 0), 0);
        const totalObt = stuMarks.reduce(
          (acc, m) => acc + (m.attendance_status === 'absent' ? 0 : Number(m.obtained_marks || 0) + Number(m.grace_marks || 0)),
          0
        );
        const pct = totalMax > 0 ? (totalObt / totalMax) * 100 : 0;
        const failedSubjects = stuMarks.filter(
          (m) => m.attendance_status === 'absent' || Number(m.obtained_marks) < Number(m.passing_marks)
        );
        const hasFailedSubject = failedSubjects.length > 0;
        const allAbsent = stuMarks.every((m) => m.attendance_status === 'absent');
        
        // FIX #13: Better grade logic
        let grade = computeExamGrade(totalObt, totalMax);
        let status: 'Pass' | 'Fail' | 'Supplementary' = 'Pass';
        
        if (allAbsent) {
          status = 'Fail';
          grade = 'AB';
        } else if (hasFailedSubject) {
          const failCount = failedSubjects.length;
          const totalSubjects = stuMarks.length;
          // Supplementary if failed 1-2 subjects, Fail if more
          if (failCount <= 2 && pct >= 30) {
            status = 'Supplementary';
            grade = `${grade} (Supp)`;
          } else {
            status = 'Fail';
            grade = 'F';
          }
        }

        const subjectsSummary = stuMarks
          .map((m) => {
            const subjName = subjectMap.get(m.subject_id) || 'Sub';
            const marks = m.attendance_status === 'absent' ? 'AB' : `${m.obtained_marks}/${m.total_marks}`;
            return `${subjName}: ${marks}`;
          })
          .join(' · ');

        return {
          student: stu,
          stuMarks,
          className: (stu.class_id && classMap.get(stu.class_id)) || '—',
          position: posMap.get(studentId) || '—',
          totalMax,
          totalObt,
          percentage: pct,
          grade,
          status,
          subjectsSummary,
        };
      })
      .filter((r): r is ResultRow => r !== null)
      .sort((a, b) => b.percentage - a.percentage);
  }, [activeExam, marks, positionsByExam, studentMap, resultClassFilter, subjectMap, classMap]);

  /* ══════════════════════════════════════════════════════════════════
     RESULT ANALYTICS (NEW FEATURE #8)
     ══════════════════════════════════════════════════════════════════ */
  const resultAnalytics = useMemo(() => {
    if (resultRows.length === 0) return null;
    const total = resultRows.length;
    const passed = resultRows.filter((r) => r.status === 'Pass').length;
    const supplementary = resultRows.filter((r) => r.status === 'Supplementary').length;
    const failed = resultRows.filter((r) => r.status === 'Fail').length;
    const avgPercentage = resultRows.reduce((sum, r) => sum + r.percentage, 0) / total;
    const highest = Math.max(...resultRows.map((r) => r.percentage));
    const lowest = Math.min(...resultRows.map((r) => r.percentage));
    const passPercentage = (passed / total) * 100;

    return { total, passed, supplementary, failed, avgPercentage, highest, lowest, passPercentage };
  }, [resultRows]);

  /* ══════════════════════════════════════════════════════════════════
     EXAM FORM HANDLERS
     ══════════════════════════════════════════════════════════════════ */
  const validateExamForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!examForm.title.trim()) errors.title = 'Title is required';
    if (!examForm.start_date) errors.start_date = 'Start date is required';
    if (!examForm.end_date) errors.end_date = 'End date is required';
    
    // FIX #3: Date validation
    if (examForm.start_date && examForm.end_date && examForm.end_date < examForm.start_date) {
      errors.end_date = 'End date cannot be before start date';
    }

    // FIX #14: Check for date conflicts with existing exams
    if (examForm.start_date && examForm.end_date) {
      const conflicting = exams.find((e) => {
        if (editExamId && e.id === editExamId) return false;
        return !(examForm.end_date < e.start_date || examForm.start_date > e.end_date);
      });
      if (conflicting) {
        errors.start_date = `Date overlaps with "${conflicting.title}"`;
      }
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const openCreateExam = () => {
    setEditExamId(null);
    setExamForm({ title: '', exam_type: 'Midterm', start_date: TODAY_STR, end_date: TODAY_STR });
    setFormErrors({});
    setOpenExamModal(true);
  };

  const openEditExam = (exam: ExamRow) => {
    setEditExamId(exam.id);
    setExamForm({
      title: exam.title,
      exam_type: exam.exam_type,
      start_date: exam.start_date,
      end_date: exam.end_date,
    });
    setFormErrors({});
    setOpenExamModal(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateExamForm()) return;
    
    setSaving(true);
    try {
      const action = editExamId ? 'update_exam' : 'create_exam';
      const res = await fetch('/api/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          exam_id: editExamId || undefined,
          title: examForm.title.trim(),
          exam_type: examForm.exam_type,
          start_date: examForm.start_date,
          end_date: examForm.end_date,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: editExamId ? 'Update failed' : 'Create failed', description: data.error, variant: 'error' });
        return;
      }
      toast({ title: editExamId ? 'Exam updated' : 'Exam created', variant: 'success' });
      if (data.exam?.id && !editExamId) {
        setSelectedExamId(data.exam.id);
      }
      setOpenExamModal(false);
      setEditExamId(null);
      setExamForm({ title: '', exam_type: 'Midterm', start_date: TODAY_STR, end_date: TODAY_STR });
      await loadData();
    } catch (err) {
      toast({ title: 'Network error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExam = async () => {
    if (!deleteConfirm) return;
    setSaving(true);
    try {
      const res = await fetch('/api/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_exam', exam_id: deleteConfirm.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Delete failed', description: data.error, variant: 'error' });
        return;
      }
      toast({ title: `Deleted "${deleteConfirm.title}"`, variant: 'success' });
      setDeleteConfirm(null);
      await loadData();
    } catch {
      toast({ title: 'Network error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async () => {
    if (!publishConfirm) return;
    setSaving(true);
    try {
      const res = await fetch('/api/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_publish',
          exam_id: publishConfirm.exam.id,
          is_published: publishConfirm.action === 'publish',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: 'Update failed', description: data.error, variant: 'error' });
        return;
      }
      toast({
        title: publishConfirm.action === 'publish' ? 'Results published' : 'Results unpublished',
        variant: 'success',
      });
      setPublishConfirm(null);
      await loadData();
    } catch {
      toast({ title: 'Network error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  /* ══════════════════════════════════════════════════════════════════
     PDF DOWNLOADS
     ══════════════════════════════════════════════════════════════════ */
  const downloadStudentReport = (exam: ExamRow, studentId: string) => {
    const stu = studentMap.get(studentId);
    if (!stu) return;
    const stuMarks = marks.filter((m) => m.exam_id === exam.id && m.student_id === studentId);
    const pos = positionsByExam.get(exam.id)?.get(studentId);
    generateReportCardPdf(
      { nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone },
      {
        examName: exam.title,
        studentName: stu.name_en,
        admissionNo: stu.admission_number,
        className: (stu.class_id && classMap.get(stu.class_id)) || '—',
        position: pos,
        subjects: stuMarks.map((m) => ({
          subjectName: subjectMap.get(m.subject_id) || 'Subject',
          totalMarks: Number(m.total_marks),
          obtainedMarks: m.attendance_status === 'absent' ? 0 : Number(m.obtained_marks) + Number(m.grace_marks || 0),
          grade: m.grade || '—',
          remarks: m.attendance_status === 'absent' ? 'Absent' : m.remarks,
        })),
      }
    );
  };

  const downloadClassGazette = () => {
    if (!activeExam || resultRows.length === 0) return;
    generateClassResultSheetPdf(
      { nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone },
      {
        examTitle: activeExam.title,
        className: resultClassFilter ? classMap.get(resultClassFilter) || 'Class' : 'All Classes',
        rows: resultRows.map((r) => ({
          position: r.position,
          admissionNo: r.student.admission_number,
          studentName: r.student.name_en,
          subjectsSummary: r.subjectsSummary,
          totalMarks: r.totalMax,
          obtainedMarks: r.totalObt,
          percentage: r.percentage,
          grade: r.grade,
          status: (r.status === 'Supplementary' ? 'Fail' : r.status) as 'Pass' | 'Fail',
        })),
      }
    );
  };

  /* ══════════════════════════════════════════════════════════════════
     TABLE COLUMNS
     ══════════════════════════════════════════════════════════════════ */
  const examColumns: TableColumn<ExamRow>[] = [
    {
      key: 'title',
      header: 'Examination',
      render: (r) => <span className="font-semibold">{r.title}</span>,
      exportValue: (r) => r.title,
    },
    {
      key: 'type',
      header: 'Type',
      render: (r) => r.exam_type,
      exportValue: (r) => r.exam_type,
    },
    {
      key: 'dates',
      header: 'Schedule',
      render: (r) => (
        <span className="font-mono-tabular">
          {r.start_date || 'TBD'} → {r.end_date || 'TBD'}
        </span>
      ),
    },
    {
      key: 'marks_count',
      header: 'Marks Entries',
      render: (r) => (
        <span className="font-mono-tabular">
          {marksCountByExam.get(r.id) || 0}
        </span>
      ),
    },
    {
      key: 'pub',
      header: 'Student App Visibility',
      render: (r) =>
        r.is_published ? (
          <span className="rounded bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Published
          </span>
        ) : (
          <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
            Draft
          </span>
        ),
      exportValue: (r) => (r.is_published ? 'Published' : 'Draft'),
    },
    {
      key: 'act',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedExamId(r.id);
              setActiveTab('papers');
            }}
            className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Question Paper
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedExamId(r.id);
              setActiveTab('marks');
            }}
            className="rounded border border-teal-700 px-2.5 py-1 text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30"
          >
            Create Marks
          </button>
          <button
            type="button"
            onClick={() => openEditExam(r)}
            className="rounded border border-slate-300 dark:border-slate-700 p-1 text-slate-600 hover:bg-slate-100"
            title="Edit exam"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPublishConfirm({ exam: r, action: r.is_published ? 'unpublish' : 'publish' })}
            className={`rounded px-2.5 py-1 text-[11px] font-semibold text-white ${
              r.is_published ? 'bg-amber-600 hover:bg-amber-700' : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {r.is_published ? 'Unpublish' : 'Publish'}
          </button>
          <button
            type="button"
            onClick={() => setDeleteConfirm(r)}
            title="Delete exam"
            className="rounded border border-red-200 dark:border-red-900/50 p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const handleSubjectCreated = (newSub: SubjectRow) => {
    setSubjects((prev) => {
      if (prev.some((s) => s.id === newSub.id)) return prev;
      return [...prev, newSub].sort((a, b) => a.name.localeCompare(b.name));
    });
  };

  /* ══════════════════════════════════════════════════════════════════
     RENDER
     ══════════════════════════════════════════════════════════════════ */
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
          {[
            { id: 'papers', label: 'Question Paper Builder', icon: FileText },
            { id: 'marks', label: 'Create Exam Marks', icon: ClipboardEdit },
            { id: 'results', label: 'Results & Report Cards', icon: Award },
            { id: 'exams', label: `Exams & Tests (${exams.length})`, icon: GraduationCap },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as ActiveTab)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={openCreateExam}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Plus className="h-3.5 w-3.5" />
          New Exam / Test
        </button>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-red-900 dark:text-red-200">Failed to load data</p>
            <p className="text-xs text-red-700 dark:text-red-300 mt-1">{error}</p>
          </div>
          <button onClick={() => void loadData()} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700">
            Retry
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB: QUESTION PAPERS
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'papers' && (
        <QuestionPaperBuilder
          exams={exams}
          classes={classes}
          sections={sections}
          subjects={subjects}
          onSubjectCreated={handleSubjectCreated}
          defaultExamId={selectedExamId}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB: CREATE MARKS
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'marks' && (
        <CreateExamMarks
          exams={exams}
          students={students}
          subjects={subjects}
          classes={classes}
          sections={sections}
          marks={marks}
          selectedExamId={selectedExamId}
          onSelectExamId={setSelectedExamId}
          onRefresh={loadData}
          onOpenNewExam={openCreateExam}
          onSubjectCreated={handleSubjectCreated}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB: EXAMS LIST
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'exams' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search exams..."
                value={examSearch}
                onChange={(e) => { setExamSearch(e.target.value); setExamPage(1); }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={examFilter}
              onChange={(e) => { setExamFilter(e.target.value as ExamFilter); setExamPage(1); }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
            >
              <option value="all">All Exams</option>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
              <option value="monthly">Monthly</option>
              <option value="midterm">Midterm</option>
              <option value="final">Final</option>
              <option value="test">Test</option>
            </select>
            <button
              onClick={() => { setExamSearch(''); setExamFilter('all'); setExamPage(1); }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Clear
            </button>
          </div>

          <DataTable
            title="Examinations & Tests"
            subtitle="Create tests or term exams, jump directly to Question Paper Builder or Create Marks, and publish results to Student Portal."
            rows={paginatedExams}
            columns={examColumns}
            loading={loading}
            getRowKey={(r) => r.id}
            getSearchText={(r) => `${r.title} ${r.exam_type}`}
            exportFileName="examinations"
            primaryAction={
              <button
                type="button"
                onClick={openCreateExam}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                New Exam
              </button>
            }
          />

          {/* Pagination */}
          {examTotalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Page {examPage} of {examTotalPages} · {filteredExams.length} total
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setExamPage((p) => Math.max(1, p - 1))}
                  disabled={examPage === 1}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setExamPage((p) => Math.min(examTotalPages, p + 1))}
                  disabled={examPage === examTotalPages}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB: RESULTS & ANALYTICS
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'results' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block font-medium">Select Exam / Test</label>
                <select
                  value={activeExam?.id || ''}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {exams.length === 0 && <option value="">No exams available</option>}
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.exam_type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium">Filter Class</label>
                <select
                  value={resultClassFilter}
                  onChange={(e) => setResultClassFilter(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">All Classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeExam && (
                <button
                  type="button"
                  onClick={() => setPublishConfirm({ exam: activeExam, action: activeExam.is_published ? 'unpublish' : 'publish' })}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold text-white ${
                    activeExam.is_published ? 'bg-amber-600 hover:bg-amber-700' : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  {activeExam.is_published ? 'Unpublish from Student App' : 'Publish Results to Student App'}
                </button>
              )}
              <button
                type="button"
                disabled={resultRows.length === 0}
                onClick={downloadClassGazette}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Class Result Sheet PDF
              </button>
            </div>
          </div>

          {/* Analytics Cards (NEW FEATURE #8) */}
          {resultAnalytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <p className="text-[10px] text-slate-500">Total Students</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold">{resultAnalytics.total}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                <p className="text-[10px] text-emerald-600">Passed</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-emerald-700">{resultAnalytics.passed}</p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                <p className="text-[10px] text-amber-600">Supplementary</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-amber-700">{resultAnalytics.supplementary}</p>
              </div>
              <div className="rounded-xl border border-red-200 bg-red-50/50 dark:bg-red-950/20 p-3">
                <p className="text-[10px] text-red-600">Failed</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-red-700">{resultAnalytics.failed}</p>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 dark:bg-sky-950/20 p-3">
                <p className="text-[10px] text-sky-600">Pass Rate</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-sky-700">{resultAnalytics.passPercentage.toFixed(1)}%</p>
              </div>
              <div className="rounded-xl border border-purple-200 bg-purple-50/50 dark:bg-purple-950/20 p-3">
                <p className="text-[10px] text-purple-600">Highest</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-purple-700">{resultAnalytics.highest.toFixed(1)}%</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-950/20 p-3">
                <p className="text-[10px] text-slate-600">Average</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold">{resultAnalytics.avgPercentage.toFixed(1)}%</p>
              </div>
            </div>
          )}

          {resultRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-3 text-xs">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                No exam marks recorded for this selection yet
              </p>
              <p className="text-slate-500">
                Go to &ldquo;Create Exam Marks&rdquo; to enter marks for students and generate report cards automatically.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('marks')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white"
              >
                <ClipboardEdit className="h-3.5 w-3.5" />
                Go to Create Exam Marks
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Position</th>
                      <th className="px-4 py-3 font-semibold">Student</th>
                      <th className="px-4 py-3 font-semibold">Class</th>
                      <th className="px-4 py-3 font-semibold">Subject Marks</th>
                      <th className="px-4 py-3 font-semibold">Total</th>
                      <th className="px-4 py-3 font-semibold">% / Grade</th>
                      <th className="px-4 py-3 font-semibold">Result</th>
                      <th className="px-4 py-3 text-right font-semibold">Report Card</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {resultRows.map((row) => (
                      <tr
                        key={row.student.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3 font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                          {row.position}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {row.student.name_en}
                          </p>
                          <p className="font-mono-tabular text-[11px] text-slate-500">
                            {row.student.admission_number}
                          </p>
                        </td>
                        <td className="px-4 py-3">{row.className}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-md">
                          {row.subjectsSummary}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular whitespace-nowrap">
                          <strong>{row.totalObt}</strong> / {row.totalMax}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular whitespace-nowrap">
                          {row.percentage.toFixed(1)}% · <strong>{row.grade}</strong>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                              row.status === 'Pass'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : row.status === 'Supplementary'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {activeExam && (
                            <button
                              type="button"
                              onClick={() => downloadStudentReport(activeExam, row.student.id)}
                              className="inline-flex items-center gap-1 rounded bg-slate-900 dark:bg-slate-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <Download className="h-3 w-3" />
                              Report PDF
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: CREATE/EDIT EXAM
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={openExamModal}
        onClose={() => { setOpenExamModal(false); setEditExamId(null); }}
        title={editExamId ? 'Edit Examination' : 'Create Examination / Test'}
      >
        <form onSubmit={handleSaveExam} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium">Exam / Test Title *</label>
            <input
              required
              value={examForm.title}
              onChange={(e) => setExamForm({ ...examForm, title: e.target.value })}
              placeholder="First Term Examination 2026"
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.title ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
            />
            {formErrors.title && <p className="mt-1 text-[10px] text-red-600">{formErrors.title}</p>}
          </div>
          <div>
            <label className="block font-medium">Exam Type</label>
            <select
              value={examForm.exam_type}
              onChange={(e) => setExamForm({ ...examForm, exam_type: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {EXAM_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium">Start Date *</label>
              <input
                type="date"
                required
                value={examForm.start_date}
                onChange={(e) => setExamForm({ ...examForm, start_date: e.target.value })}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.start_date ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.start_date && <p className="mt-1 text-[10px] text-red-600">{formErrors.start_date}</p>}
            </div>
            <div>
              <label className="block font-medium">End Date *</label>
              <input
                type="date"
                required
                value={examForm.end_date}
                onChange={(e) => setExamForm({ ...examForm, end_date: e.target.value })}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${formErrors.end_date ? 'border-red-500' : 'border-slate-300 dark:border-slate-700'} bg-white dark:bg-slate-950`}
              />
              {formErrors.end_date && <p className="mt-1 text-[10px] text-red-600">{formErrors.end_date}</p>}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => { setOpenExamModal(false); setEditExamId(null); }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-60 inline-flex items-center gap-2"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editExamId ? 'Update Exam' : 'Save Exam'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: DELETE CONFIRMATION (FIX #1)
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        title="Confirm Exam Deletion"
      >
        {deleteConfirm && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-4 flex gap-3">
              <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
              <div>
                <p className="font-bold text-red-900 dark:text-red-200">Are you sure?</p>
                <p className="mt-1 text-red-800 dark:text-red-300">
                  Deleting <strong>"{deleteConfirm.title}"</strong> will permanently remove this exam and <strong>all associated marks</strong>. This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setDeleteConfirm(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">
                Cancel
              </button>
              <button onClick={handleDeleteExam} disabled={saving} className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Yes, Delete Exam
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* ═══════════════════════════════════════════════════════════════
          MODAL: PUBLISH CONFIRMATION (FIX #2)
          ═══════════════════════════════════════════════════════════════ */}
      <ModalDialog
        open={Boolean(publishConfirm)}
        onClose={() => setPublishConfirm(null)}
        title={publishConfirm?.action === 'publish' ? 'Confirm Publish Results' : 'Confirm Unpublish Results'}
      >
        {publishConfirm && (
          <div className="space-y-4 text-xs">
            <div className={`rounded-lg border p-4 flex gap-3 ${
              publishConfirm.action === 'publish' 
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900' 
                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900'
            }`}>
              {publishConfirm.action === 'publish' ? (
                <Eye className="h-5 w-5 text-emerald-600 shrink-0" />
              ) : (
                <EyeOff className="h-5 w-5 text-amber-600 shrink-0" />
              )}
              <div>
                <p className={`font-bold ${publishConfirm.action === 'publish' ? 'text-emerald-900 dark:text-emerald-200' : 'text-amber-900 dark:text-amber-200'}`}>
                  {publishConfirm.action === 'publish' ? 'Publish to Student App?' : 'Unpublish from Student App?'}
                </p>
                <p className={`mt-1 ${publishConfirm.action === 'publish' ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                  {publishConfirm.action === 'publish'
                    ? `This will make results of "${publishConfirm.exam.title}" visible to all students and parents in the Student App. Please ensure all marks are verified before publishing.`
                    : `This will hide results of "${publishConfirm.exam.title}" from the Student App. Students will no longer be able to view their results.`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setPublishConfirm(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">
                Cancel
              </button>
              <button
                onClick={handleTogglePublish}
                disabled={saving}
                className={`rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50 inline-flex items-center gap-2 ${
                  publishConfirm.action === 'publish' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {publishConfirm.action === 'publish' ? 'Yes, Publish Results' : 'Yes, Unpublish Results'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}