'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useSchool } from '@/components/dashboard/school-context-provider';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;

interface DashboardMetrics {
  totalStudents: number;
  activeStudents: number;
  totalTeachers: number;
  totalStaff: number;
  presentToday: number;
  lateToday: number;
  absentToday: number;
  leaveToday: number;
  studentsNotMarked: number;
  studentAttendancePct: number | null;
  teacherMarked: number;
  teacherAttendancePct: number | null;
  monthlyFeeCollection: number;
  pendingFees: number;
  admissionsThisYear: number;
  upcomingExams: number;
  liveOrUpcomingClasses: number;
  teacherAppAccounts: number;
  studentAppAccounts: number;
}

const EMPTY_METRICS: DashboardMetrics = {
  totalStudents: 0,
  activeStudents: 0,
  totalTeachers: 0,
  totalStaff: 0,
  presentToday: 0,
  lateToday: 0,
  absentToday: 0,
  leaveToday: 0,
  studentsNotMarked: 0,
  studentAttendancePct: null,
  teacherMarked: 0,
  teacherAttendancePct: null,
  monthlyFeeCollection: 0,
  pendingFees: 0,
  admissionsThisYear: 0,
  upcomingExams: 0,
  liveOrUpcomingClasses: 0,
  teacherAppAccounts: 0,
  studentAppAccounts: 0,
};

const CHART_COLORS = ['#0f766e', '#0284c7', '#d97706', '#4f46e5', '#16a34a', '#dc2626', '#7c3aed', '#0891b2'];

/** FIX #16: left / withdrawn students roster se exclude (attendance page ke sath consistent) */
const INACTIVE_STATUSES = new Set([
  'inactive', 'left', 'withdrawn', 'tc_issued', 'expelled',
  'graduated', 'archived', 'deleted', 'resigned', 'terminated', 'suspended',
]);

/** FIX #17: pending fees se exclude hone wale statuses (spellings ke saath) */
const SETTLED_VOUCHER_STATUSES = new Set([
  'paid', 'settled', 'completed', 'cleared', 'cancelled', 'canceled',
  'void', 'voided', 'waived', 'written_off', 'writeoff', 'refunded',
]);

const FAILED_PAYMENT_STATUSES = new Set([
  'failed', 'cancelled', 'canceled', 'rejected', 'refunded', 'pending', 'reversed',
]);

/** FIX #9: sirf approved / published marks (draft & submitted exclude) */
const APPROVED_MARK_STATUSES = new Set(['approved', 'published', 'verified', 'final', 'released']);
const REJECTED_MARK_STATUSES = new Set(['draft', 'submitted', 'pending', 'rejected', 'unapproved']);

/* ------------------------------------------------------------------ */
/* Safe row accessors                                                 */
/* ------------------------------------------------------------------ */

const s = (r: Row, ...keys: string[]): string => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string' && v.trim() && v !== 'null') return v.trim();
  }
  return '';
};

const n = (r: Row, ...keys: string[]): number => {
  for (const k of keys) {
    const v = r[k];
    const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (Number.isFinite(x)) return x;
  }
  return 0;
};

const b = (r: Row, ...keys: string[]): boolean | null => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return null;
};

/* ------------------------------------------------------------------ */
/* FIX #7: LOCAL date helpers (UTC drift khatam)                      */
/* ------------------------------------------------------------------ */

const pad = (x: number) => String(x).padStart(2, '0');

/** Local calendar date — Pakistan (UTC+5) mein "aaj" sahi rahega */
const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** timestamptz ko LOCAL date mein badlo (payment month attribution sahi) */
const localIsoFromTs = (ts: string): string => {
  if (!ts) return '';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts.slice(0, 10) : localIso(d);
};

const addDays = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  return localIso(dt);
};

/** FIX #8: 'Unknown' bucket hatao — proper连续 months with zero-fill */
const lastNMonths = (count: number, anchorIso: string): string[] => {
  const [y, m] = anchorIso.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(y, (m || 1) - 1 - i, 1);
    out.push(`${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`);
  }
  return out;
};

const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleString('en-US', { month: 'short', year: '2-digit' });
};

/* ------------------------------------------------------------------ */
/* Generic query runner with column / order fallback + error capture   */
/* FIX #6 (limits & ranges) + FIX #12 (errors never silent)            */
/* ------------------------------------------------------------------ */

type FilterOp = 'eq' | 'gte' | 'lte' | 'gt' | 'in' | 'is';
interface QFilter { col: string; op: FilterOp; val?: unknown }
interface QOpts { order?: { col: string; asc: boolean }; limit?: number }

interface QResult { rows: Row[]; error?: string; usedCols?: string }

export default function SchoolDashboardPage() {
  const { school, entitlements } = useSchool();

  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetrics>(EMPTY_METRICS);
  const [dataErrors, setDataErrors] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const [feeChart, setFeeChart] = useState<Array<{ month: string; collected: number }>>([]);
  const [attendanceChart, setAttendanceChart] = useState<Array<{ status: string; count: number }>>([]);
  const [enrollmentChart, setEnrollmentChart] = useState<Array<{ month: string; students: number }>>([]);
  const [classDistChart, setClassDistChart] = useState<Array<{ name: string; value: number }>>([]);
  const [examPerfChart, setExamPerfChart] = useState<Array<{ exam: string; averagePct: number }>>([]);
  const [admissionsChart, setAdmissionsChart] = useState<Array<{ month: string; admissions: number }>>([]);
  const [recentActivities, setRecentActivities] = useState<Array<{ id: string; action: string; table_name: string; created_at: string }>>([]);
  const [recentNotifications, setRecentNotifications] = useState<Array<{ id: string; title: string; body: string; created_at: string }>>([]);
  const [notificationSource, setNotificationSource] = useState<'announcements' | 'broadcast'>('announcements');

  // FIX #13: race-condition guard + debounce
  const loadSeq = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDashboard = useCallback(async () => {
    const seq = ++loadSeq.current;
    const supabase = createSupabaseBrowserClient();

    // FIX #12: pehle ye `return` loading=true forever chhor deta tha
    if (!supabase) {
      setDataErrors(['Supabase client configured nahi hai. .env mein SUPABASE_URL / ANON_KEY check karein.']);
      setLoading(false);
      return;
    }

    const errors: string[] = [];
    const today = localIso(new Date());
    const monthPrefix = today.slice(0, 7);
    const yearPrefix = today.slice(0, 4);
    const sixMonthsAgoIso = `${lastNMonths(6, today)[0]}-01`;
    const horizonIso = addDays(today, 90);

    /** Multi-column-set + order fallback runner */
    const run = async (
      table: string,
      colSets: string[],
      filters: QFilter[],
      opts: QOpts = {}
    ): Promise<QResult> => {
      let lastErr = '';
      for (const cols of colSets) {
        for (const withOrder of opts.order ? [true, false] : [false]) {
          try {
            let q: any = supabase.from(table).select(cols);
            for (const f of filters) {
              if (f.op === 'eq') q = q.eq(f.col, f.val);
              else if (f.op === 'gte') q = q.gte(f.col, f.val);
              else if (f.op === 'lte') q = q.lte(f.col, f.val);
              else if (f.op === 'gt') q = q.gt(f.col, f.val);
              else if (f.op === 'in') q = q.in(f.col, f.val as unknown[]);
              else if (f.op === 'is') q = q.is(f.col, f.val);
            }
            if (withOrder && opts.order) q = q.order(opts.order.col, { ascending: opts.order.asc });
            if (opts.limit) q = q.limit(opts.limit);
            const { data, error } = await q;
            if (!error) return { rows: (data ?? []) as Row[], usedCols: cols };
            lastErr = error.message || String(error);
          } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
          }
        }
      }
      errors.push(`${table}: ${lastErr || 'query failed'}`);
      return { rows: [], error: lastErr };
    };

    try {
      /* ---------------- Phase 1: parallel base data ---------------- */
      const [
        studentsRes,
        teachersRes,
        classesRes,
        studentAttRes,
        teacherAttRes,
        vouchersRes,
        paymentsRes,
        examsRes,
        onlineRes,
        auditRes,
        announcementsRes,
      ] = await Promise.all([
        // FIX #5: user_id + app_blocked select (app account count sahi)
        run('students',
          ['id,status,class_id,admission_date,app_access_enabled,app_blocked,user_id',
           'id,status,class_id,admission_date,app_access_enabled'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { limit: 10000 }),

        // FIX #4: is_teaching_staff select (designation string par bharosa nahi)
        run('teachers',
          ['id,designation,status,is_teaching_staff,app_access_enabled,app_blocked,user_id',
           'id,designation,status,app_access_enabled'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { limit: 5000 }),

        run('classes', ['id,name', 'id,name_en'],
          [{ col: 'school_id', op: 'eq', val: school.id }], { limit: 500 }),

        run('student_attendance', ['student_id,status', 'status'],
          [
            { col: 'school_id', op: 'eq', val: school.id },
            { col: 'attendance_date', op: 'eq', val: today },
          ],
          { limit: 20000 }),

        // FIX #12b: staff_attendance fallback (table name variance)
        (async () => {
          const primary = await run('teacher_attendance', ['teacher_id,status', 'status'],
            [
              { col: 'school_id', op: 'eq', val: school.id },
              { col: 'attendance_date', op: 'eq', val: today },
            ], { limit: 5000 });
          if (primary.rows.length > 0 || !primary.error) return primary;
          errors.pop();
          return run('staff_attendance', ['teacher_id,staff_id,status', 'status'],
            [
              { col: 'school_id', op: 'eq', val: school.id },
              { col: 'attendance_date', op: 'eq', val: today },
            ], { limit: 5000 });
        })(),

        // FIX #6: bounded + remaining_balance select
        run('fee_vouchers',
          ['id,total_amount_pkr,paid_amount_pkr,remaining_balance_pkr,status,due_date',
           'id,total_amount_pkr,paid_amount_pkr,status,due_date',
           'id,total_amount_pkr,paid_amount_pkr,status'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'due_date', asc: false }, limit: 5000 }),

        // FIX #6 + #7: sirf last 6 months, local-date attribution
        run('fee_payments',
          ['amount_paid,paid_at,status', 'amount_paid,paid_at'],
          [
            { col: 'school_id', op: 'eq', val: school.id },
            { col: 'paid_at', op: 'gte', val: `${sixMonthsAgoIso}T00:00:00` },
          ],
          { order: { col: 'paid_at', asc: false }, limit: 5000 }),

        // FIX #10: status + end_date select
        run('exams',
          ['id,title,start_date,end_date,status', 'id,title,start_date,status', 'id,title,start_date'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'start_date', asc: false }, limit: 500 }),

        // FIX #11: scheduled_at select
        run('online_classes',
          ['id,status,scheduled_at', 'id,status'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'scheduled_at', asc: false }, limit: 500 }),

        run('audit_logs', ['id,action,table_name,created_at'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'created_at', asc: false }, limit: 8 }),

        // FIX #15: school-wide announcements (students ke private alerts nahi)
        run('announcements',
          ['id,title,body,message,content,created_at,published_at',
           'id,title,body,created_at'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'created_at', asc: false }, limit: 6 }),
      ]);

      const sListRaw = studentsRes.rows;
      const tListRaw = teachersRes.rows;
      const eList = examsRes.rows;

      /* ---------------- Phase 2: bounded exam marks ---------------- */
      // FIX #6 + #9: sirf recent exams ke marks + approval/attendance columns
      const recentExamIds = eList
        .map((e) => s(e, 'id'))
        .filter(Boolean)
        .slice(0, 12);

      const marksRes = recentExamIds.length > 0
        ? await run('exam_marks',
            ['exam_id,student_id,subject_id,total_marks,obtained_marks,approval_status,attendance_status',
             'exam_id,student_id,subject_id,total_marks,obtained_marks,approval_status',
             'exam_id,total_marks,obtained_marks'],
            [
              { col: 'school_id', op: 'eq', val: school.id },
              { col: 'exam_id', op: 'in', val: recentExamIds },
            ],
            { limit: 20000 })
        : { rows: [] as Row[] };

      /* ---------------- Roster ---------------- */
      // FIX #16: inactive/left/withdrawn exclude
      const roster = sListRaw.filter((r) => !INACTIVE_STATUSES.has(s(r, 'status').toLowerCase()));
      const rosterIds = new Set(roster.map((r) => s(r, 'id')).filter(Boolean));
      const activeStudents = roster.filter((r) => {
        const st = s(r, 'status').toLowerCase();
        return st === 'active' || st === 'activated' || st === '';
      }).length;

      const staffRows = tListRaw.filter((r) => !INACTIVE_STATUSES.has(s(r, 'status').toLowerCase()));
      const totalStaff = staffRows.length;

      // FIX #4: reliable boolean flag first, designation fallback
      const totalTeachers = staffRows.filter((r) => {
        const flag = b(r, 'is_teaching_staff');
        if (flag !== null) return flag;
        const d = s(r, 'designation').toLowerCase();
        return /teach|lectur|faculty|instruct|tutor|master|ustad/.test(d);
      }).length;

      /* ---------------- Attendance (FIX #2: normalize case) ---------------- */
      const norm = (v: string) => v.trim().toLowerCase();

      // duplicate scans protect: ek student ka ek hi record per day
      const studentDayMap = new Map<string, string>();
      for (const r of studentAttRes.rows) {
        const sid = s(r, 'student_id');
        const st = norm(s(r, 'status'));
        if (!st) continue;
        if (sid) {
          if (!studentDayMap.has(sid)) studentDayMap.set(sid, st);
        } else {
          studentDayMap.set(`anon-${studentDayMap.size}`, st);
        }
      }

      const attCounts = { present: 0, absent: 0, late: 0, leave: 0 };
      let markedStudents = 0;
      for (const [sid, st] of studentDayMap) {
        if (rosterIds.size > 0 && !sid.startsWith('anon-') && !rosterIds.has(sid)) continue;
        if (st in attCounts) {
          attCounts[st as keyof typeof attCounts] += 1;
          markedStudents += 1;
        }
      }

      // FIX #19: Present aur Late alag cards
      const presentToday = attCounts.present;
      const lateToday = attCounts.late;
      const absentToday = attCounts.absent;
      const leaveToday = attCounts.leave;
      const studentsNotMarked = Math.max(0, activeStudents - markedStudents);
      const studentAttendancePct = markedStudents > 0
        ? Math.round(((presentToday + lateToday) / markedStudents) * 100)
        : null;

      /* ---------------- Teacher attendance (FIX #3) ---------------- */
      const teacherDayMap = new Map<string, string>();
      for (const r of teacherAttRes.rows) {
        const tid = s(r, 'teacher_id', 'staff_id');
        const st = norm(s(r, 'status'));
        if (!st) continue;
        if (tid) {
          if (!teacherDayMap.has(tid)) teacherDayMap.set(tid, st);
        } else {
          teacherDayMap.set(`anon-${teacherDayMap.size}`, st);
        }
      }
      let teacherMarked = 0;
      let teacherPresent = 0;
      for (const [, st] of teacherDayMap) {
        teacherMarked += 1;
        if (st === 'present' || st === 'late') teacherPresent += 1;
      }
      // Denominator = MARKED teachers (poora staff nahi). 0 marked → null ("—", holiday/not-marked)
      const teacherAttendancePct = teacherMarked > 0
        ? Math.round((teacherPresent / teacherMarked) * 100)
        : null;

      /* ---------------- Fees ---------------- */
      const validPayments = paymentsRes.rows.filter(
        (p) => !FAILED_PAYMENT_STATUSES.has(s(p, 'status').toLowerCase())
      );

      // FIX #7: local month attribution
      const monthlyFeeCollection = validPayments
        .filter((p) => localIsoFromTs(s(p, 'paid_at')).startsWith(monthPrefix))
        .reduce((acc, p) => acc + n(p, 'amount_paid'), 0);

      // FIX #17: remaining_balance preferred + expanded status list
      const pendingFees = vouchersRes.rows
        .filter((v) => !SETTLED_VOUCHER_STATUSES.has(s(v, 'status').toLowerCase()))
        .reduce((acc, v) => {
          const remaining = n(v, 'remaining_balance_pkr');
          if (remaining > 0) return acc + remaining;
          return acc + Math.max(0, n(v, 'total_amount_pkr') - n(v, 'paid_amount_pkr'));
        }, 0);

      /* ---------------- Exams & online classes ---------------- */
      // FIX #10: null date exclude + 90-day window + cancelled/completed exclude
      const upcomingExams = eList.filter((e) => {
        const start = s(e, 'start_date').slice(0, 10);
        if (!start) return false;
        const st = s(e, 'status').toLowerCase();
        if (st === 'cancelled' || st === 'canceled' || st === 'completed') return false;
        return start >= today && start <= horizonIso;
      }).length;

      // FIX #11: sirf live / aaj ya aage ki classes
      const liveOrUpcomingClasses = onlineRes.rows.filter((c) => {
        const st = s(c, 'status').toLowerCase();
        if (st === 'cancelled' || st === 'canceled' || st === 'completed' || st === 'ended') return false;
        if (st === 'live' || st === 'ongoing' || st === 'in_progress') return true;
        const when = s(c, 'scheduled_at');
        if (!when) return st === 'scheduled';
        return localIsoFromTs(when) >= today;
      }).length;

      /* ---------------- App accounts (FIX #5) ---------------- */
      const hasApp = (r: Row) =>
        Boolean(s(r, 'user_id')) && b(r, 'app_access_enabled') !== false && b(r, 'app_blocked') !== true;
      const teacherAppAccounts = staffRows.filter(hasApp).length;
      const studentAppAccounts = roster.filter(hasApp).length;

      // FIX #18: label "Admissions This Year"
      const admissionsThisYear = roster.filter((r) =>
        s(r, 'admission_date').startsWith(yearPrefix)
      ).length;

      /* ---------------- Charts ---------------- */
      const months = lastNMonths(6, today);

      // FIX #8: zero-filled continuous months, koi 'Unknown' nahi
      const feeByMonth = new Map<string, number>(months.map((m) => [m, 0]));
      for (const p of validPayments) {
        const iso = localIsoFromTs(s(p, 'paid_at'));
        if (!iso) continue;
        const m = iso.slice(0, 7);
        if (feeByMonth.has(m)) feeByMonth.set(m, (feeByMonth.get(m) ?? 0) + n(p, 'amount_paid'));
      }

      const admByMonth = new Map<string, number>(months.map((m) => [m, 0]));
      let preWindowCount = 0;
      for (const r of roster) {
        const iso = s(r, 'admission_date').slice(0, 10);
        if (!iso) continue;
        const m = iso.slice(0, 7);
        if (admByMonth.has(m)) admByMonth.set(m, (admByMonth.get(m) ?? 0) + 1);
        else if (m < months[0]) preWindowCount += 1; // FIX #1 ka seed
      }

      // FIX #1: Enrollment Growth = TRUE cumulative total (pre-window seed ke sath)
      let running = preWindowCount;
      const enrollmentPoints = months.map((m) => {
        running += admByMonth.get(m) ?? 0;
        return { month: monthLabel(m), students: running };
      });

      // Class distribution: inactive excluded, sorted, top 7 + Other
      const classNameMap = new Map<string, string>(
        classesRes.rows.map((c) => [s(c, 'id'), s(c, 'name', 'name_en') || 'Class'])
      );
      const classCounts = new Map<string, number>();
      for (const r of roster) {
        const cid = s(r, 'class_id');
        const name = (cid && classNameMap.get(cid)) || 'Unassigned';
        classCounts.set(name, (classCounts.get(name) ?? 0) + 1);
      }
      const sortedClasses = Array.from(classCounts.entries()).sort((a, b) => b[1] - a[1]);
      const topClasses = sortedClasses.slice(0, 7);
      const otherTotal = sortedClasses.slice(7).reduce((a, [, v]) => a + v, 0);
      const classDist = topClasses.map(([name, value]) => ({ name, value }));
      if (otherTotal > 0) classDist.push({ name: 'Other', value: otherTotal });

      // FIX #9: draft/unapproved + absent marks exclude, dedupe per student/subject
      const examNameMap = new Map<string, string>(eList.map((e) => [s(e, 'id'), s(e, 'title') || 'Exam']));
      const examAgg = new Map<string, { max: number; obt: number }>();
      const seenMarks = new Set<string>();
      for (const m of marksRes.rows) {
        const approval = s(m, 'approval_status').toLowerCase();
        if (approval && REJECTED_MARK_STATUSES.has(approval)) continue;
        if (approval && !APPROVED_MARK_STATUSES.has(approval)) continue;
        if (s(m, 'attendance_status').toLowerCase() === 'absent') continue;

        const eid = s(m, 'exam_id');
        if (!eid) continue;
        const dedupeKey = `${eid}|${s(m, 'student_id')}|${s(m, 'subject_id')}`;
        if (seenMarks.has(dedupeKey)) continue;
        seenMarks.add(dedupeKey);

        const max = n(m, 'total_marks');
        if (max <= 0) continue;
        const curr = examAgg.get(eid) ?? { max: 0, obt: 0 };
        curr.max += max;
        curr.obt += n(m, 'obtained_marks');
        examAgg.set(eid, curr);
      }
      const examPerf = recentExamIds
        .filter((id) => examAgg.has(id))
        .map((id) => {
          const agg = examAgg.get(id)!;
          return {
            exam: examNameMap.get(id) || 'Exam',
            averagePct: agg.max > 0 ? Math.round((agg.obt / agg.max) * 100) : 0,
          };
        })
        .reverse();

      /* ---------------- Notifications (FIX #15) ---------------- */
      let notifRows = announcementsRes.rows.map((r) => ({
        id: s(r, 'id'),
        title: s(r, 'title') || 'Announcement',
        body: s(r, 'body', 'message', 'content'),
        created_at: s(r, 'created_at', 'published_at'),
      }));
      let notifSource: 'announcements' | 'broadcast' = 'announcements';

      if (notifRows.length === 0) {
        // fallback: sirf BROADCAST notifications (kisi student ko targeted nahi)
        const bRes = await run('notifications',
          ['id,title,body,message,created_at,student_id,recipient_user_id,user_id,recipient_id',
           'id,title,body,created_at'],
          [{ col: 'school_id', op: 'eq', val: school.id }],
          { order: { col: 'created_at', asc: false }, limit: 40 });
        const wildcard = new Set(['all', 'all_students', 'all_users', 'everyone', '*', 'any', 'none']);
        notifRows = bRes.rows
          .filter((r) => {
            const targets = [
              s(r, 'student_id'), s(r, 'recipient_user_id'),
              s(r, 'user_id'), s(r, 'recipient_id'),
            ].map((v) => v.toLowerCase());
            return targets.every((v) => !v || wildcard.has(v));
          })
          .slice(0, 6)
          .map((r) => ({
            id: s(r, 'id'),
            title: s(r, 'title') || 'Notification',
            body: s(r, 'body', 'message'),
            created_at: s(r, 'created_at'),
          }));
        notifSource = 'broadcast';
      }

      /* ---------------- Commit (race guard) ---------------- */
      if (seq !== loadSeq.current) return; // stale response ignore

      setMetrics({
        totalStudents: roster.length,
        activeStudents,
        totalTeachers,
        totalStaff,
        presentToday,
        lateToday,
        absentToday,
        leaveToday,
        studentsNotMarked,
        studentAttendancePct,
        teacherMarked,
        teacherAttendancePct,
        monthlyFeeCollection,
        pendingFees,
        admissionsThisYear,
        upcomingExams,
        liveOrUpcomingClasses,
        teacherAppAccounts,
        studentAppAccounts,
      });

      setFeeChart(months.map((m) => ({ month: monthLabel(m), collected: feeByMonth.get(m) ?? 0 })));
      setAttendanceChart([
        { status: 'Present', count: presentToday },
        { status: 'Late', count: lateToday },
        { status: 'Absent', count: absentToday },
        { status: 'Leave', count: leaveToday },
      ]);
      setAdmissionsChart(months.map((m) => ({ month: monthLabel(m), admissions: admByMonth.get(m) ?? 0 })));
      setEnrollmentChart(enrollmentPoints);
      setClassDistChart(classDist);
      setExamPerfChart(examPerf);
      setRecentActivities(
        auditRes.rows.map((r) => ({
          id: s(r, 'id'),
          action: s(r, 'action'),
          table_name: s(r, 'table_name'),
          created_at: s(r, 'created_at'),
        }))
      );
      setRecentNotifications(notifRows);
      setNotificationSource(notifSource);
      setDataErrors(errors);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (e) {
      // FIX #12: network throw par bhi loading clear + error visible
      if (seq === loadSeq.current) {
        setDataErrors([e instanceof Error ? e.message : 'Dashboard load failed.']);
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [school.id]);

  /* ------------------------------------------------------------------ */
  /* Mount + realtime (FIX #13 debounce, #14 POST guard)                  */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    void loadDashboard();

    // FIX #14: read-only page par har mount POST nahi — din mein ek baar
    const today = localIso(new Date());
    const guardKey = `fees-autogen-${school.id}-${today}`;
    let alreadyRan = false;
    try {
      alreadyRan = sessionStorage.getItem(guardKey) === '1';
      if (!alreadyRan) sessionStorage.setItem(guardKey, '1');
    } catch { /* private mode */ }

    if (!alreadyRan) {
      void fetch('/api/fees/auto-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: false }),
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((res) => {
          if (res && Number(res.createdCount) > 0) void loadDashboard();
        })
        .catch((err) => {
          // silent nahi — surface karo
          setDataErrors((prev) => [...prev, `Fee auto-generate: ${err?.message || 'failed'}`]);
        });
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    // FIX #13: 800ms debounce — bulk marking par query storm nahi
    const scheduleReload = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => { void loadDashboard(); }, 800);
    };

    // FIX #13b: saari relevant tables watch
    const watchTables = [
      'student_attendance', 'teacher_attendance', 'staff_attendance',
      'students', 'teachers', 'fee_payments', 'fee_vouchers',
      'exams', 'exam_marks', 'online_classes', 'announcements', 'audit_logs',
    ];

    let channel = supabase.channel(`dashboard-sync-${school.id}`);
    for (const table of watchTables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `school_id=eq.${school.id}` },
        scheduleReload
      );
    }
    channel.subscribe();

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [loadDashboard, school.id]);

  /* ------------------------------------------------------------------ */
  /* Cards                                                             */
  /* ------------------------------------------------------------------ */
  const pctText = (v: number | null) => (v === null ? '—' : `${v}%`);

  const statCards = useMemo(() => [
    { label: 'Total Students', value: metrics.totalStudents.toLocaleString(), hint: 'Active roster (left / withdrawn excluded)' },
    { label: 'Active Students', value: metrics.activeStudents.toLocaleString() },
    { label: 'Teaching Staff', value: metrics.totalTeachers.toLocaleString(), hint: 'is_teaching_staff flag' },
    { label: 'Total Staff', value: metrics.totalStaff.toLocaleString() },
    { label: 'Present Today', value: metrics.presentToday.toLocaleString(), tone: 'good' },
    { label: 'Late Today', value: metrics.lateToday.toLocaleString(), tone: 'warn' },
    { label: 'Absent Today', value: metrics.absentToday.toLocaleString(), tone: 'bad' },
    { label: 'On Leave Today', value: metrics.leaveToday.toLocaleString() },
    { label: 'Students Not Marked', value: metrics.studentsNotMarked.toLocaleString(), tone: metrics.studentsNotMarked > 0 ? 'warn' : undefined },
    { label: 'Student Attendance %', value: pctText(metrics.studentAttendancePct), hint: 'Present + Late ÷ marked' },
    { label: 'Teacher Attendance %', value: pctText(metrics.teacherAttendancePct), hint: `${metrics.teacherMarked} marked today` },
    { label: 'Monthly Fee Collection', value: `PKR ${metrics.monthlyFeeCollection.toLocaleString()}` },
    { label: 'Pending Fees', value: `PKR ${metrics.pendingFees.toLocaleString()}`, tone: metrics.pendingFees > 0 ? 'warn' : undefined },
    { label: 'Admissions This Year', value: metrics.admissionsThisYear.toLocaleString() },
    { label: 'Upcoming Exams (90d)', value: metrics.upcomingExams.toLocaleString() },
    { label: 'Live / Upcoming Classes', value: metrics.liveOrUpcomingClasses.toLocaleString() },
    { label: 'Teacher App Accounts', value: metrics.teacherAppAccounts.toLocaleString(), hint: 'Linked & not blocked' },
    { label: 'Student App Accounts', value: metrics.studentAppAccounts.toLocaleString(), hint: 'Linked & not blocked' },
  ], [metrics]);

  const toneClass = (tone?: string) =>
    tone === 'good' ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'warn' ? 'text-amber-700 dark:text-amber-400'
        : tone === 'bad' ? 'text-red-700 dark:text-red-400'
          : 'text-slate-900 dark:text-white';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            School Operations Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {school.name_en} · {school.board_type} · Plan: {entitlements.planName} ({entitlements.subscriptionStatus})
            {lastUpdated && ` · Updated ${lastUpdated}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setLoading(true); void loadDashboard(); }}
          className="w-fit rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {/* FIX #12: errors ab visible hain (pehle chup jate the) */}
      {dataErrors.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4">
          <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
            {dataErrors.length} data source(s) load nahi ho sake — in metrics ko 0 samajh kar faisla na karein:
          </p>
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
            {dataErrors.slice(0, 6).map((e, i) => (
              <li key={i} className="font-mono-tabular break-all">• {e}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
              {card.label}
            </p>
            <p className={`mt-1.5 font-mono-tabular text-lg font-bold ${toneClass(card.tone)}`}>
              {loading ? '—' : card.value}
            </p>
            {card.hint && (
              <p className="mt-0.5 text-[10px] text-slate-400 truncate">{card.hint}</p>
            )}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ChartPanel title="Monthly Fee Collection (PKR) — last 6 months" empty={feeChart.every((f) => f.collected === 0)}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={feeChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
              <XAxis dataKey="month" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Bar dataKey="collected" fill="#0f766e" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Today Attendance Overview" empty={attendanceChart.every((a) => a.count === 0)}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={attendanceChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
              <XAxis dataKey="status" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                {attendanceChart.map((a, idx) => (
                  <Cell
                    key={idx}
                    fill={
                      a.status === 'Present' ? '#16a34a'
                        : a.status === 'Late' ? '#d97706'
                          : a.status === 'Absent' ? '#dc2626'
                            : '#0284c7'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Student Enrollment Growth (true cumulative)" empty={enrollmentChart.every((e) => e.students === 0)}>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={enrollmentChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
              <XAxis dataKey="month" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Line type="monotone" dataKey="students" stroke="#0f766e" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Class-wise Student Distribution" empty={classDistChart.length === 0}>
          <ResponsiveContainer width="100%" height={240}>
            <PieChart>
              <Pie data={classDistChart} dataKey="value" nameKey="name" outerRadius={84} label>
                {classDistChart.map((_, idx) => (
                  <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Examination Performance (%) — approved marks only" empty={examPerfChart.length === 0}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={examPerfChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
              <XAxis dataKey="exam" fontSize={11} />
              <YAxis domain={[0, 100]} fontSize={11} />
              <Tooltip />
              <Bar dataKey="averagePct" fill="#4f46e5" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Monthly Admissions — last 6 months" empty={admissionsChart.every((a) => a.admissions === 0)}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={admissionsChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
              <XAxis dataKey="month" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Bar dataKey="admissions" fill="#16a34a" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="font-display text-base font-bold">Recent School Activities</h2>
          {recentActivities.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No audit activities recorded yet. Actions across admissions, fees, and app access appear here.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {recentActivities.map((act, i) => (
                <div key={act.id || i} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">{act.action}</p>
                    <p className="text-slate-500 dark:text-slate-400">{act.table_name}</p>
                  </div>
                  <span className="font-mono-tabular text-slate-400">
                    {act.created_at ? new Date(act.created_at).toLocaleString() : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="font-display text-base font-bold">
            {notificationSource === 'announcements' ? 'School Announcements' : 'School-wide Notifications'}
          </h2>
          <p className="mt-0.5 text-[10px] text-slate-400">
            Individual student alerts yahan show nahi hote (privacy).
          </p>
          {recentNotifications.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No school-wide announcements yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {recentNotifications.map((nt, i) => (
                <div key={nt.id || i} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">{nt.title}</p>
                    <span className="font-mono-tabular text-slate-400">
                      {nt.created_at ? new Date(nt.created_at).toLocaleDateString() : '—'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-slate-500 dark:text-slate-400">{nt.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChartPanel({
  title,
  empty,
  children,
}: {
  title: string;
  empty: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">{title}</h2>
      {empty ? (
        <div className="flex h-[240px] items-center justify-center text-xs text-slate-400">
          No live records available for this metric yet.
        </div>
      ) : (
        <div className="mt-4">{children}</div>
      )}
    </div>
  );
}