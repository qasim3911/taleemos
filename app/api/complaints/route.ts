import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';
import {
  COMPLAINT_PRIORITIES,
  COMPLAINT_STATUSES,
  createComplaintRecord,
  listSchoolComplaints,
  replyToComplaintRecord,
  updateComplaintOrTicketStatus,
} from '@/lib/complaints/complaint-service';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Row = Record<string, unknown>;

const CATEGORY_ALIASES: Record<string, string> = {
  fee: 'fees', fees: 'fees', 'fee issue': 'fees', 'fee_issue': 'fees', challan: 'fees', voucher: 'fees',
  attendance: 'attendance', absent: 'attendance', 'attendance issue': 'attendance',
  academic: 'academics', academics: 'academics', study: 'academics', studies: 'academics',
  homework: 'homework', diary: 'homework', 'daily homework': 'homework',
  exam: 'exams', exams: 'exams', result: 'exams', results: 'exams', marks: 'exams',
  transport: 'transport', bus: 'transport', van: 'transport',
  discipline: 'discipline', behaviour: 'discipline', behavior: 'discipline', conduct: 'discipline',
  facility: 'facilities', facilities: 'facilities', building: 'facilities', furniture: 'facilities',
  staff: 'staff', teacher: 'staff', 'staff issue': 'staff',
  health: 'health', medical: 'health', sick: 'health',
  safety: 'safety', security: 'safety',
  admission: 'admission', admissions: 'admission', enrollment: 'admission',
  technical: 'technical', app: 'technical', portal: 'technical', login: 'technical',
  leave: 'leave_request', 'leave request': 'leave_request', leave_request: 'leave_request',
  complaint: 'general', general: 'general', other: 'other',
  inquiry: 'inquiry', enquiry: 'inquiry', feedback: 'feedback', support: 'support',
};

const normalizeCategory = (raw: string): string => {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const direct = CATEGORY_ALIASES[key];
  if (direct) return direct;
  const snake = key.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return CATEGORY_ALIASES[snake] ?? (snake || 'general');
};

const CLOSED_STATUSES = ['resolved', 'closed', 'rejected', 'cancelled', 'canceled'];
const OPEN_STATUSES = ['open', 'pending', 'new', 'submitted', 'in_review', 'in_progress', 'reopened'];
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

const str = (r: Row, ...keys: string[]): string => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string' && v.trim() && v !== 'null') return v.trim();
  }
  return '';
};

const asRows = (data: unknown): Row[] =>
  Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];

const normalizeDate = (r: Row): string | null => {
  const raw = r.created_at ?? r.createdAt ?? r.inserted_at ?? r.updated_at ?? r.filed_at ?? r.sent_at ?? null;
  if (!raw) return null;
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
};

const NO_STORE = { headers: { 'Cache-Control': 'no-store, max-age=0' } };

const ComplaintActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reply'),
    complaintId: z.string().uuid(),
    message: z.string().trim().min(1).max(2000),
    status: z.enum(COMPLAINT_STATUSES).optional(),
    is_internal: z.boolean().optional(),
    notify_submitter: z.boolean().optional(),
    attachment_url: z.string().trim().url().max(1000).nullable().optional(),
    idempotency_key: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({
    action: z.literal('update_status'),
    complaintId: z.string().uuid(),
    status: z.enum(COMPLAINT_STATUSES),
    reopen_reason: z.string().trim().max(500).nullable().optional(),
    resolution_note: z.string().trim().max(1000).nullable().optional(),
  }),
  z.object({
    action: z.literal('create'),
    submitterType: z.enum(['teacher', 'student', 'admin']).default('admin'),
    submitterName: z.string().trim().min(2).max(120),
    category: z.string().trim().min(2).max(80),
    priority: z.enum(COMPLAINT_PRIORITIES).default('normal'),
    subject: z.string().trim().min(2).max(200),
    description: z.string().trim().min(3).max(2000),
    student_id: z.string().uuid().nullable().optional(),
    teacher_id: z.string().uuid().nullable().optional(),
    idempotency_key: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({
    action: z.literal('assign'),
    complaintId: z.string().uuid(),
    assignedTeacherId: z.string().uuid().nullable(),
    note: z.string().trim().max(500).nullable().optional(),
  }),
  z.object({
    action: z.literal('delete'),
    complaintId: z.string().uuid().optional(),
    complaintIds: z.array(z.string().uuid()).max(100).optional(),
    hard: z.boolean().optional(),
  }),
]);

export async function GET(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403, ...NO_STORE });
    }
    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication') && !hasModulePermission(context.member, 'support')) {
      return NextResponse.json({ error: 'Insufficient permissions for Complaints.' }, { status: 403, ...NO_STORE });
    }
    const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!db) {
      return NextResponse.json({ error: 'Database connection is not configured on the server.', code: 'db_unavailable' }, { status: 503, ...NO_STORE });
    }
    const { searchParams } = new URL(request.url);
    const rawLimit = Number.parseInt(searchParams.get('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) ? Math.max(rawPage, 1) : 1;
    const statusParam = norm(searchParams.get('status'));
    const priorityParam = norm(searchParams.get('priority'));
    const categoryParam = searchParams.get('category');
    const submitterType = norm(searchParams.get('submitterType'));
    const q = (searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 120);
    const from = (searchParams.get('from') ?? '').trim().slice(0, 10);
    const to = (searchParams.get('to') ?? '').trim().slice(0, 10);
    const data = await listSchoolComplaints(db as never, context.school.id);
    const rawRows: Row[] = asRows((data as Row)?.complaints ?? data);
    const normalized: Row[] = rawRows.map((r) => {
      const fixedDate = normalizeDate(r);
      const rawReplies = asRows(r.replies);
      const fixedReplies = rawReplies.map((rep) => {
        const d = normalizeDate(rep) ?? fixedDate;
        return { ...rep, message: str(rep, 'message', 'reply', 'body') || '', created_at: d, createdAt: d, updated_at: rep.updated_at ?? d };
      });
      const submitterTypeVal = str(r, 'submitter_type', 'submitterType', 'role', 'submitted_by_type') || 'admin';
      return {
        ...r,
        subject: str(r, 'subject', 'title') || 'No Subject',
        description: str(r, 'description', 'message') || '',
        submitter_name: str(r, 'submitter_name', 'submitted_by_name', 'name') || 'Unknown',
        submitterName: str(r, 'submitter_name', 'submitted_by_name', 'name') || 'Unknown',
        submitter_type: submitterTypeVal,
        submitterType: submitterTypeVal,
        role: submitterTypeVal,
        category: normalizeCategory(str(r, 'category') || 'general'),
        status: norm(r.status) || 'open',
        priority: norm(r.priority) || 'normal',
        created_at: fixedDate,
        createdAt: fixedDate,
        updated_at: r.updated_at ?? fixedDate,
        replies: fixedReplies,
      };
    });
    let filtered = normalized;
    if (statusParam && statusParam !== 'all') filtered = filtered.filter((c) => norm(c.status) === statusParam);
    if (priorityParam && priorityParam !== 'all') filtered = filtered.filter((c) => norm(c.priority) === priorityParam);
    if (categoryParam) {
      const c = normalizeCategory(categoryParam);
      filtered = filtered.filter((cc) => norm(cc.category) === c);
    }
    if (submitterType && submitterType !== 'all') filtered = filtered.filter((c) => norm(c.submitter_type) === submitterType);
    if (from) filtered = filtered.filter((c) => String(c.created_at ?? '') >= `${from}T00:00:00`);
    if (to) filtered = filtered.filter((c) => String(c.created_at ?? '') <= `${to}T23:59:59`);
    if (q) {
      filtered = filtered.filter((c) => `${str(c, 'subject')} ${str(c, 'description')} ${str(c, 'submitter_name')}`.toLowerCase().includes(q));
    }
    if (!categoryParam) {
      filtered = filtered.filter((c) => !['leave_request', 'leave'].includes(norm(c.category)));
    }
    const open_count = normalized.filter((c) => OPEN_STATUSES.includes(norm(c.status))).length;
    const in_progress_count = normalized.filter((c) => norm(c.status) === 'in_progress' || norm(c.status) === 'in_review').length;
    const resolved_count = normalized.filter((c) => CLOSED_STATUSES.includes(norm(c.status))).length;
    const urgent_count = normalized.filter((c) => ['urgent', 'high', 'critical'].includes(norm(c.priority))).length;
    const teacher_count = normalized.filter((c) => norm(c.submitter_type) === 'teacher').length;
    const student_count = normalized.filter((c) => norm(c.submitter_type) === 'student').length;
    const admin_count = normalized.filter((c) => norm(c.submitter_type) === 'admin').length;
    const total = normalized.length;
    const filtered_total = filtered.length;
    const paged = filtered.slice((page - 1) * limit, page * limit);
    // FIX: undefined khatam karne ke liye har mumkin naam se count bheja ja raha hai
    // snake_case + camelCase + plural + stats + counts + summary - sab me
    const allCounts: Record<string, number> = {
      total, total_count: total, totalComplaints: total, total_complaints: total,
      open: open_count, open_count: open_count, openCount: open_count,
      in_progress: in_progress_count, in_progress_count, inProgress: in_progress_count, inProgressCount: in_progress_count,
      resolved: resolved_count, resolved_count: resolved_count, resolvedCount: resolved_count,
      closed: resolved_count, closed_count: resolved_count, closedCount: resolved_count,
      urgent: urgent_count, urgent_count: urgent_count, urgentCount: urgent_count,
      teacher: teacher_count, teacher_count: teacher_count, teacherCount: teacher_count,
      teachers: teacher_count, teachers_count: teacher_count, teachersCount: teacher_count,
      teacherComplaints: teacher_count, teacher_complaints: teacher_count,
      student: student_count, student_count: student_count, studentCount: student_count,
      students: student_count, students_count: student_count, studentsCount: student_count,
      studentComplaints: student_count, student_complaints: student_count,
      admin: admin_count, admin_count: admin_count, adminCount: admin_count,
      all: total, all_count: total, allCount: total,
    };
    return NextResponse.json({
      complaints: paged,
      ...allCounts,
      filtered_total,
      filteredTotal: filtered_total,
      page,
      limit,
      source: 'service',
      stats: { ...allCounts },
      counts: { ...allCounts },
      summary: { ...allCounts },
      breakdown: { ...allCounts },
      byType: { teacher: teacher_count, student: student_count, admin: admin_count, all: total },
      by_type: { teacher: teacher_count, student: student_count, admin: admin_count, all: total },
    }, NO_STORE);
  } catch (err) {
    console.error('[complaints:GET]', err);
    return NextResponse.json({ error: 'Unable to load complaints.', code: 'server_error' }, { status: 500, ...NO_STORE });
  }
}

export async function POST(request: Request) {
  const authResult = await getSchoolContext();
  if (authResult.status !== 'ok') {
    return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403, ...NO_STORE });
  }
  const { context } = authResult;
  if (!hasModulePermission(context.member, 'communication') && !hasModulePermission(context.member, 'support')) {
    return NextResponse.json({ error: 'Insufficient permissions for Complaints.' }, { status: 403, ...NO_STORE });
  }
  try {
    const body = await request.json();
    const parsed = ComplaintActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid complaint request payload.', code: 'validation', issues: parsed.error.issues.slice(0, 5) }, { status: 400, ...NO_STORE });
    }
    const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!db) {
      return NextResponse.json({ error: 'Database connection is not configured on the server.', code: 'db_unavailable' }, { status: 503, ...NO_STORE });
    }
    const input = parsed.data;
    const schoolId = context.school.id;
    const actorId = String(context.userId ?? '');
    const getAll = async (): Promise<Row[]> => {
      try {
        const d = await listSchoolComplaints(db as never, schoolId);
        return asRows((d as Row)?.complaints ?? d);
      } catch {
        return [];
      }
    };
    if (input.action === 'create') {
      const category = normalizeCategory(input.category);
      const all = await getAll();
      const now = Date.now();
      const dup = all.find((c) => {
        const d = c.created_at ? new Date(String(c.created_at)).getTime() : 0;
        return str(c, 'subject') === input.subject && str(c, 'description') === input.description && now - d < 120 * 1000;
      });
      if (dup) return NextResponse.json({ success: true, deduped: true, complaint: dup }, { status: 200, ...NO_STORE });
      let submitterUserId = actorId;
      let linkedStudentId: string | null = null;
      let linkedTeacherId: string | null = null;
      if (input.submitterType === 'student') {
        if (!input.student_id) return NextResponse.json({ error: 'student_id is required when submitterType is "student".', code: 'validation' }, { status: 400, ...NO_STORE });
        try {
          const sRes = await (db as any).from('students').select('id,user_id').eq('school_id', schoolId).eq('id', input.student_id).limit(1);
          const stu = asRows(sRes.data)[0];
          if (!stu) return NextResponse.json({ error: 'Student not found in this school.', code: 'bad_reference' }, { status: 400, ...NO_STORE });
          linkedStudentId = str(stu, 'id');
          submitterUserId = str(stu, 'user_id') || actorId;
        } catch {}
      }
      if (input.submitterType === 'teacher') {
        if (!input.teacher_id) return NextResponse.json({ error: 'teacher_id is required when submitterType is "teacher".', code: 'validation' }, { status: 400, ...NO_STORE });
        try {
          const tRes = await (db as any).from('teachers').select('id,user_id').eq('school_id', schoolId).eq('id', input.teacher_id).limit(1);
          const tch = asRows(tRes.data)[0];
          if (!tch) return NextResponse.json({ error: 'Teacher not found in this school.', code: 'bad_reference' }, { status: 400, ...NO_STORE });
          linkedTeacherId = str(tch, 'id');
          submitterUserId = str(tch, 'user_id') || actorId;
        } catch {}
      }
      const result = await createComplaintRecord({
        db: db as never,
        schoolId: context.school.id,
        submittedByUserId: submitterUserId,
        submitterEmail: context.member.email,
        submitterType: input.submitterType,
        submitterName: input.submitterName,
        category,
        priority: input.priority,
        subject: input.subject,
        description: input.description,
      });
      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: 400, ...NO_STORE });
      }
      let complaint = (result.complaint ?? {}) as Row;
      const cid = str(complaint, 'id');
      if (cid && (linkedStudentId || linkedTeacherId)) {
        try {
          const patch: Row = {};
          if (linkedStudentId) patch.student_id = linkedStudentId;
          if (linkedTeacherId) patch.teacher_id = linkedTeacherId;
          if (submitterUserId && submitterUserId !== actorId) patch.submitted_by_user_id = submitterUserId;
          await (db as any).from('complaints').update(patch).eq('school_id', schoolId).eq('id', cid).select('*');
        } catch {}
      }
      const fixedDate = normalizeDate(complaint) ?? new Date().toISOString();
      complaint = { ...complaint, created_at: fixedDate, createdAt: fixedDate };
      return NextResponse.json({ success: true, complaint }, { status: 201, ...NO_STORE });
    }
    if (input.action === 'reply') {
      const all = await getAll();
      const existing = all.find((c) => str(c, 'id') === input.complaintId);
      const wasClosed = existing ? CLOSED_STATUSES.includes(norm(existing.status)) : false;
      const dupReply = (asRows(existing?.replies) ?? []).find((r) => {
        const d = r.created_at ? new Date(String(r.created_at)).getTime() : 0;
        return str(r, 'message') === input.message && Date.now() - d < 60 * 1000;
      });
      if (dupReply) return NextResponse.json({ success: true, deduped: true, reply: dupReply, status: norm(existing?.status) }, { status: 200, ...NO_STORE });
      const isInternal = input.is_internal === true;
      const notify = !isInternal && input.notify_submitter !== false;
      const result = await replyToComplaintRecord({
        db: db as never,
        schoolId: context.school.id,
        complaintId: input.complaintId,
        senderUserId: context.userId,
        senderEmail: context.member.email,
        senderName: context.member.full_name || 'School Admin',
        message: input.message,
        nextStatus: (input.status ?? (wasClosed ? 'open' : undefined)) as never,
        notifySubmitter: notify,
      });
      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: 400, ...NO_STORE });
      }
      let reply = (result.reply ?? {}) as Row;
      const replyDate = normalizeDate(reply) ?? new Date().toISOString();
      reply = { ...reply, created_at: replyDate, createdAt: replyDate, is_internal: isInternal ? true : reply.is_internal, sender_role: 'admin', attachment_url: input.attachment_url ?? reply.attachment_url };
      return NextResponse.json({ success: true, reply, status: result.status ?? (wasClosed ? 'reopened' : norm(existing?.status)), auto_reopened: wasClosed, notified: notify }, { status: 200, ...NO_STORE });
    }
    if (input.action === 'assign') {
      try {
        let assigneeUserId: string | null = null;
        if (input.assignedTeacherId) {
          const tRes = await (db as any).from('teachers').select('id,user_id').eq('school_id', schoolId).eq('id', input.assignedTeacherId).limit(1);
          const tch = asRows(tRes.data)[0];
          if (!tch) return NextResponse.json({ error: 'Teacher not found in this school.', code: 'bad_reference' }, { status: 400, ...NO_STORE });
          assigneeUserId = str(tch, 'user_id') || null;
        }
        const up = await (db as any).from('complaints').update({ assigned_teacher_id: input.assignedTeacherId, assigned_to: assigneeUserId, assigned_by: actorId || null, assigned_at: new Date().toISOString(), assignment_note: input.note ?? null }).eq('school_id', schoolId).eq('id', input.complaintId).select('*');
        if (up.error) return NextResponse.json({ error: up.error.message ?? 'Unable to assign complaint.' }, { status: 400, ...NO_STORE });
        return NextResponse.json({ success: true, complaint: asRows(up.data)[0] }, { status: 200, ...NO_STORE });
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Unable to assign complaint.' }, { status: 500, ...NO_STORE });
      }
    }
    if (input.action === 'delete') {
      const ids: string[] = input.complaintIds ?? (input.complaintId ? [input.complaintId] : []);
      if (ids.length === 0) return NextResponse.json({ error: 'Provide complaintId or complaintIds.', code: 'validation' }, { status: 400, ...NO_STORE });
      try {
        const soft = await (db as any).from('complaints').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId || null }).eq('school_id', schoolId).in('id', ids).select('id');
        if (!soft.error && asRows(soft.data).length > 0) {
          return NextResponse.json({ success: true, mode: 'soft', deleted: asRows(soft.data).length }, { status: 200, ...NO_STORE });
        }
        const hard = await (db as any).from('complaints').delete().eq('school_id', schoolId).in('id', ids).select('id');
        if (hard.error) return NextResponse.json({ error: hard.error.message ?? 'Unable to delete complaint.' }, { status: 400, ...NO_STORE });
        return NextResponse.json({ success: true, mode: 'hard', deleted: asRows(hard.data).length }, { status: 200, ...NO_STORE });
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Unable to delete complaint.' }, { status: 500, ...NO_STORE });
      }
    }
    const allForStatus = await getAll();
    const curRow = allForStatus.find((c) => str(c, 'id') === input.complaintId);
    const cur = curRow ? norm(curRow.status) : '';
    const next = norm(input.status);
    const effectiveReopenReason = input.reopen_reason && input.reopen_reason.trim().length >= 5 ? input.reopen_reason.trim() : CLOSED_STATUSES.includes(cur) && OPEN_STATUSES.includes(next) ? 'Reopened by admin' : input.reopen_reason ?? null;
    if (cur === next) {
      return NextResponse.json({ success: true, status: input.status, unchanged: true }, { status: 200, ...NO_STORE });
    }
    const statusResult = await updateComplaintOrTicketStatus({ db: db as never, schoolId: context.school.id, complaintId: input.complaintId, status: input.status });
    if (statusResult.error) {
      return NextResponse.json({ error: statusResult.error }, { status: 400, ...NO_STORE });
    }
    try {
      const nowIso = new Date().toISOString();
      const patch: Row = { updated_by: actorId || null, updated_at: nowIso };
      if (CLOSED_STATUSES.includes(next)) {
        patch.resolved_by = actorId || null;
        patch.resolved_at = nowIso;
        if (input.resolution_note) patch.resolution_note = input.resolution_note;
      }
      if (OPEN_STATUSES.includes(next) && CLOSED_STATUSES.includes(cur)) {
        patch.reopened_by = actorId || null;
        patch.reopened_at = nowIso;
        if (effectiveReopenReason) patch.reopen_reason = effectiveReopenReason;
        patch.resolved_at = null;
        patch.resolved_by = null;
      }
      await (db as any).from('complaints').update(patch).eq('school_id', schoolId).eq('id', input.complaintId).select('*');
    } catch {}
    return NextResponse.json({ success: true, status: statusResult.status, reopen_reason: effectiveReopenReason }, { status: 200, ...NO_STORE });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unable to process complaint action.' }, { status: 500, ...NO_STORE });
  }
}