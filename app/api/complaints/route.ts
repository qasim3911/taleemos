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

/* ══════════════════════════════════════════════════════════════════
   TYPES  (Builder par `select` — Supabase update/delete ke baad bhi
   .select() support karta hai, is liye chain valid hai)
   ══════════════════════════════════════════════════════════════════ */

type Row = Record<string, unknown>;
type PgError = { message?: string; code?: string; details?: string | null; hint?: string | null };
type QueryResult = { data: unknown; error: PgError | null; count?: number | null };
type CountMode = 'exact' | 'planned' | 'estimated';

type Builder = {
  select(cols: string, opts?: { count?: CountMode }): Builder;
  eq(col: string, val: unknown): Builder;
  neq(col: string, val: unknown): Builder;
  is(col: string, val: unknown): Builder;
  not(col: string, op: string, val: unknown): Builder;
  or(expr: string): Builder;
  gte(col: string, val: unknown): Builder;
  lte(col: string, val: unknown): Builder;
  ilike(col: string, val: string): Builder;
  in(col: string, vals: unknown[]): Builder;
  order(col: string, opts?: { ascending?: boolean }): Builder;
  range(from: number, to: number): Builder;
  limit(n: number): Builder;
} & PromiseLike<QueryResult>;

type Db = {
  from(table: string): {
    select(cols: string, opts?: { count?: CountMode }): Builder;
    insert(payload: unknown): Builder;
    update(payload: unknown): Builder;
    upsert(payload: unknown, opts?: { onConflict?: string }): Builder;
    delete(): Builder;
  };
};

/* ══════════════════════════════════════════════════════════════════
   CATEGORY NORMALIZATION  (Fee / fees / FEE → fees)
   ══════════════════════════════════════════════════════════════════ */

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

const LEAVE_CATEGORIES = new Set(['leave_request', 'leave']);

const normalizeCategory = (raw: string): { value: string; known: boolean } => {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const direct = CATEGORY_ALIASES[key];
  if (direct) return { value: direct, known: true };
  const snake = key.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const viaSnake = CATEGORY_ALIASES[snake];
  if (viaSnake) return { value: viaSnake, known: true };
  return { value: snake || 'general', known: false };
};

const CLOSED_STATUSES = ['resolved', 'closed', 'rejected', 'cancelled', 'canceled'];
const OPEN_STATUSES = ['open', 'pending', 'new', 'submitted', 'in_review', 'in_progress', 'reopened'];

/** Service ke literal union ko preserve karta hai (TypeScript-safe) */
const findStatus = (...candidates: string[]) =>
  COMPLAINT_STATUSES.find((s) => candidates.includes(String(s).toLowerCase()));

const RESOLVED_LIKE = findStatus('resolved', 'closed');
const OPEN_LIKE = findStatus('open', 'pending', 'new');

const DEDUPE_WINDOW_SECONDS = 120;
const REPLY_DEDUPE_SECONDS = 60;
const MAX_BULK_DELETE = 100;
const MAX_ADAPT_ATTEMPTS = 20;

/* ══════════════════════════════════════════════════════════════════
   SCHEMAS
   ══════════════════════════════════════════════════════════════════ */

const ComplaintActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reply'),
    complaintId: z.string().uuid(),
    message: z.string().trim().min(1).max(2000),
    status: z.enum(COMPLAINT_STATUSES).optional(),
    /** internal note → submitter ko notify NAHI hoga */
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
    /** on-behalf-of linking — student app ko complaint dikhegi */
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
    complaintIds: z.array(z.string().uuid()).max(MAX_BULK_DELETE).optional(),
    hard: z.boolean().optional(),
  }),
]);

/* ══════════════════════════════════════════════════════════════════
   HELPERS
   ══════════════════════════════════════════════════════════════════ */

const NO_STORE = { headers: { 'Cache-Control': 'no-store, max-age=0' } };
const ok = (payload: Row, status = 200) => NextResponse.json(payload, { status, ...NO_STORE });

const str = (r: Row, ...keys: string[]): string => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string' && v.trim() && v !== 'null') return v.trim();
  }
  return '';
};

const asRows = (data: unknown): Row[] =>
  Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];

async function resolveDb(): Promise<Db | null> {
  try {
    const admin = createSupabaseAdminClient();
    if (admin) return admin as unknown as Db;
    const server = await createSupabaseServerClient();
    return (server ?? null) as unknown as Db | null;
  } catch {
    return null;
  }
}

const DB_UNAVAILABLE = () =>
  ok({ error: 'Database connection is not configured on the server.', code: 'db_unavailable' }, 503);

function fail(error: PgError | null | undefined, fallback: string, ctx: string) {
  const msg = error?.message ?? '';
  const code = error?.code ?? '';
  console.error(`[complaints:${ctx}]`, code, msg, error?.details ?? '');

  const detail = process.env.NODE_ENV !== 'production' ? msg : undefined;

  if (code === '42501' || /row-level security|permission denied|insufficient_privilege/i.test(msg))
    return ok({ error: 'Database policy blocked this action.', code: 'rls_denied', detail }, 403);
  if (code === '42P01' || /Could not find the table|PGRST205/i.test(msg))
    return ok({ error: 'Complaints storage is not set up yet.', code: 'table_missing', detail }, 501);
  if (code === '42703' || /PGRST204|does not exist/i.test(msg))
    return ok({ error: 'Complaints schema is missing a required column.', code: 'column_missing', detail }, 501);
  if (code === '23505' || /duplicate key|unique constraint/i.test(msg))
    return ok({ error: 'This record already exists.', code: 'duplicate', detail }, 409);
  if (code === '23514' || /check constraint|invalid input value for enum/i.test(msg))
    return ok({ error: 'A value was rejected by the database (status / priority / category).', code: 'invalid_value', detail }, 400);
  if (code === '23503' || /foreign key constraint/i.test(msg))
    return ok({ error: 'Referenced student, teacher or complaint was not found.', code: 'bad_reference', detail }, 400);
  return ok({ error: fallback, code: 'server_error', detail }, 500);
}

/** Service se aane wali raw string error ko safe status/message mein map */
function failMessage(raw: string, fallback: string, ctx: string) {
  console.error(`[complaints:${ctx}] service:`, raw);
  const detail = process.env.NODE_ENV !== 'production' ? raw : undefined;
  if (/row-level security|permission denied|42501/i.test(raw))
    return ok({ error: 'Database policy blocked this action.', code: 'rls_denied', detail }, 403);
  if (/not found|no rows|does not exist/i.test(raw))
    return ok({ error: 'Complaint not found in this school.', code: 'not_found', detail }, 404);
  if (/duplicate|unique constraint/i.test(raw))
    return ok({ error: 'This record already exists.', code: 'duplicate', detail }, 409);
  if (/Could not find the table|PGRST205/i.test(raw))
    return ok({ error: 'Complaints storage is not set up yet.', code: 'table_missing', detail }, 501);
  return ok({ error: fallback, code: 'service_error', detail }, 400);
}

const RE_SCHEMA_CACHE = /Could not find the '([^']+)' column/i;
const RE_COL_RELATION = /column "([^"]+)" of relation/i;
const RE_COL_DOT = /column [a-z0-9_]+\.([a-z0-9_]+) does not exist/i;
const RE_COL_PLAIN = /column "([^"]+)" does not exist/i;

function extractMissingColumn(msg: string): string | null {
  return (
    RE_SCHEMA_CACHE.exec(msg)?.[1] ??
    RE_COL_RELATION.exec(msg)?.[1] ??
    RE_COL_DOT.exec(msg)?.[1] ??
    RE_COL_PLAIN.exec(msg)?.[1] ??
    null
  );
}

async function insertAdaptive(db: Db, table: string, payload: Row | Row[]) {
  const many = Array.isArray(payload);
  let body: Row | Row[] = many ? (payload as Row[]).map((r) => ({ ...r })) : { ...(payload as Row) };
  const dropped: string[] = [];
  for (let i = 0; i < MAX_ADAPT_ATTEMPTS; i++) {
    const res = await db.from(table).insert(body).select('*');
    if (!res.error) return { rows: asRows(res.data), dropped, error: null as PgError | null };
    const col = extractMissingColumn(res.error.message ?? '');
    const sample = many ? (body as Row[])[0] ?? {} : (body as Row);
    if (col && col in sample) {
      dropped.push(col);
      body = many
        ? (body as Row[]).map((r) => { const c = { ...r }; delete c[col]; return c; })
        : (() => { const c = { ...(body as Row) }; delete c[col]; return c; })();
      continue;
    }
    return { rows: [] as Row[], dropped, error: res.error };
  }
  return { rows: [] as Row[], dropped, error: { message: 'Too many schema adaptations' } as PgError };
}

async function updateAdaptive(db: Db, table: string, patch: Row, apply: (q: Builder) => Builder) {
  let body: Row = { ...patch };
  const dropped: string[] = [];
  for (let i = 0; i < 12; i++) {
    const res = await apply(db.from(table).update(body)).select('*');
    if (!res.error) return { rows: asRows(res.data), dropped, error: null as PgError | null };
    const col = extractMissingColumn(res.error.message ?? '');
    if (col && col in body) {
      dropped.push(col);
      delete body[col];
      if (Object.keys(body).length === 0) return { rows: [] as Row[], dropped, error: null as PgError | null };
      continue;
    }
    return { rows: [] as Row[], dropped, error: res.error };
  }
  return { rows: [] as Row[], dropped, error: { message: 'Too many schema adaptations' } as PgError };
}

async function auditLog(db: Db, schoolId: string, action: string, actorId: string) {
  try {
    await insertAdaptive(db, 'audit_logs', {
      school_id: schoolId,
      action,
      table_name: 'complaints',
      actor_user_id: actorId || null,
      created_at: new Date().toISOString(),
    });
  } catch { /* best-effort */ }
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

async function fetchComplaint(db: Db, schoolId: string, complaintId: string): Promise<Row | null> {
  for (const table of ['complaints', 'support_tickets']) {
    const res = await db.from(table).select('*').eq('school_id', schoolId).eq('id', complaintId).limit(1);
    if (!res.error) {
      const row = asRows(res.data)[0];
      if (row) return { ...row, __table: table };
    }
  }
  return null;
}

/* ══════════════════════════════════════════════════════════════════
   GET  — filters + pagination + counts + replies
   ══════════════════════════════════════════════════════════════════ */

export async function GET(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized or unapproved school.' }, 403);

    const { context } = authResult;
    const canManage =
      hasModulePermission(context.member, 'communication') ||
      hasModulePermission(context.member, 'support');
    if (!canManage) return ok({ error: 'Insufficient permissions for Complaints.' }, 403);

    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    const schoolId = context.school.id;
    const actorId = String(context.userId ?? '');

    const { searchParams } = new URL(request.url);
    const rawLimit = Number.parseInt(searchParams.get('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) ? Math.max(rawPage, 1) : 1;

    const statusParam = norm(searchParams.get('status'));
    const priorityParam = norm(searchParams.get('priority'));
    const categoryParam = searchParams.get('category');
    const submitterType = norm(searchParams.get('submitterType'));
    const scope = norm(searchParams.get('scope')) === 'mine' ? 'mine' : 'all';
    const source = norm(searchParams.get('source')) === 'tickets' ? 'support_tickets' : 'complaints';
    const includeLeave = norm(searchParams.get('includeLeave')) === 'true';
    const includeReplies = norm(searchParams.get('includeReplies')) !== 'false';
    const q = (searchParams.get('q') ?? '').trim().slice(0, 120);
    const from = (searchParams.get('from') ?? '').trim().slice(0, 10);
    const to = (searchParams.get('to') ?? '').trim().slice(0, 10);

    interface Filter { label: string; cols: string[]; build: (b: Builder) => Builder }

    const filters: Filter[] = [
      { label: 'school', cols: ['school_id'], build: (b) => b.eq('school_id', schoolId) },
      { label: 'not_deleted', cols: ['is_deleted'], build: (b) => b.is('is_deleted', false) },
    ];

    if (statusParam && statusParam !== 'all') {
      const matched = COMPLAINT_STATUSES.find((s) => norm(s) === statusParam);
      if (matched) filters.push({ label: 'status', cols: ['status'], build: (b) => b.eq('status', matched) });
    }
    if (priorityParam && priorityParam !== 'all') {
      const matched = COMPLAINT_PRIORITIES.find((p) => norm(p) === priorityParam);
      if (matched) filters.push({ label: 'priority', cols: ['priority'], build: (b) => b.eq('priority', matched) });
    }
    if (categoryParam) {
      const c = normalizeCategory(categoryParam).value;
      filters.push({ label: 'category', cols: ['category'], build: (b) => b.eq('category', c) });
    }
    if (submitterType && submitterType !== 'all') {
      filters.push({ label: 'submitter_type', cols: ['submitter_type'], build: (b) => b.eq('submitter_type', submitterType) });
    }
    if (scope === 'mine' && actorId) {
      filters.push({
        label: 'scope_mine',
        cols: ['submitted_by_user_id', 'assigned_to'],
        build: (b) => b.or(`submitted_by_user_id.eq.${actorId},assigned_to.eq.${actorId}`),
      });
    }
    // FIX: leave requests complaints list mein mix na hon
    if (!includeLeave && !categoryParam) {
      filters.push({ label: 'exclude_leave', cols: ['category'], build: (b) => b.not('category', 'in', '(leave_request,leave)') });
    }
    if (from) filters.push({ label: 'from', cols: ['created_at'], build: (b) => b.gte('created_at', `${from}T00:00:00`) });
    if (to) filters.push({ label: 'to', cols: ['created_at'], build: (b) => b.lte('created_at', `${to}T23:59:59`) });
    if (q) {
      const safe = q.replace(/[%,()]/g, ' ');
      filters.push({
        label: 'search',
        cols: ['subject', 'description', 'submitter_name'],
        build: (b) => b.or(`subject.ilike.%${safe}%,description.ilike.%${safe}%,submitter_name.ilike.%${safe}%`),
      });
    }

    const run = async (fs: Filter[], withOrder: boolean) => {
      let b = db.from(source).select('*', { count: 'exact' as const });
      for (const f of fs) b = f.build(b);
      if (withOrder) b = b.order('created_at', { ascending: false });
      return await b.range((page - 1) * limit, page * limit - 1);
    };

    let active = [...filters];
    const warnings: string[] = [];
    let rows: Row[] = [];
    let total: number | null = null;
    let ordered = true;
    let usedService = false;

    for (let i = 0; i < 16; i++) {
      const res = await run(active, ordered);
      if (!res.error) {
        rows = asRows(res.data);
        total = typeof res.count === 'number' ? res.count : null;
        break;
      }
      const msg = res.error.message ?? '';
      if (/Could not find the table|PGRST205|42P01/i.test(msg) && source === 'complaints') {
        // service fallback (school-scoped)
        try {
          const svc = await listSchoolComplaints(db as never, schoolId);
          const svcRows = asRows((svc as Row)?.complaints ?? svc);
          return ok({ complaints: svcRows, total: svcRows.length, page: 1, limit: svcRows.length, source: 'service', warnings: ['Direct query unavailable — service fallback used (no pagination).'] });
        } catch (e) {
          return fail({ message: e instanceof Error ? e.message : String(e) }, 'Unable to load complaints.', 'GET:service');
        }
      }
      const col = extractMissingColumn(msg);
      const hit = col ? active.find((f) => f.cols.includes(col)) : null;
      if (hit && hit.label !== 'school') {
        active = active.filter((f) => f !== hit);
        warnings.push(`Filter "${hit.label}" skipped — column missing.`);
        continue;
      }
      if (ordered && /created_at/i.test(msg)) {
        ordered = false;
        warnings.push('Sorting by created_at unavailable — natural order used.');
        continue;
      }
      return fail(res.error, 'Unable to load complaints.', 'GET');
    }
    if (rows.length === 0 && usedService) warnings.push('Service fallback returned no rows.');

    // FIX: replies complaint IDs se fetch (school-wide limit(80) nahi)
    let repliesByComplaint: Record<string, Row[]> = {};
    if (includeReplies && rows.length > 0) {
      const ids = rows.map((r) => str(r, 'id')).filter(Boolean);
      const rRes = await db
        .from('complaint_replies')
        .select('*')
        .in('complaint_id', ids)
        .order('created_at', { ascending: true })
        .limit(1000);
      if (!rRes.error) {
        for (const rep of asRows(rRes.data)) {
          const cid = str(rep, 'complaint_id', 'ticket_id');
          if (!cid) continue;
          (repliesByComplaint[cid] ??= []).push(rep);
        }
      } else {
        warnings.push('Replies could not be loaded.');
      }
    }

    const complaints = rows.map((r) => ({
      ...r,
      replies: repliesByComplaint[str(r, 'id')] ?? [],
    }));

    // counts
    const countFor = async (extra: (b: Builder) => Builder): Promise<number | null> => {
      let b = db.from(source).select('id', { count: 'exact' as const }).eq('school_id', schoolId);
      b = extra(b);
      const res = await b.limit(1);
      return !res.error && typeof res.count === 'number' ? res.count : null;
    };
    const openStatuses = COMPLAINT_STATUSES.filter((s) => OPEN_STATUSES.includes(norm(s)));
    const openCount = openStatuses.length
      ? await countFor((b) => b.in('status', openStatuses as unknown as unknown[]))
      : null;
    const urgentPriorities = COMPLAINT_PRIORITIES.filter((p) => ['urgent', 'high', 'critical'].includes(norm(p)));
    const urgentCount = urgentPriorities.length
      ? await countFor((b) => b.in('priority', urgentPriorities as unknown as unknown[]))
      : null;

    return ok({
      complaints,
      total,
      page,
      limit,
      source,
      open_count: openCount,
      urgent_count: urgentCount,
      warnings,
    });
  } catch (err) {
    console.error('[complaints:GET] unhandled', err);
    return ok({ error: 'Unable to load complaints.', code: 'server_error' }, 500);
  }
}

/* ══════════════════════════════════════════════════════════════════
   POST
   ══════════════════════════════════════════════════════════════════ */

export async function POST(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized or unapproved school.' }, 403);

    const { context } = authResult;
    const canManage =
      hasModulePermission(context.member, 'communication') ||
      hasModulePermission(context.member, 'support');
    if (!canManage) return ok({ error: 'Insufficient permissions for Complaints.' }, 403);

    const schoolId = context.school.id;
    const actorId = String(context.userId ?? '');
    const actorEmail = String(context.member.email ?? '');
    const actorName = String(context.member.full_name ?? '') || 'School Admin';

    const raw = await request.json().catch(() => null);
    const parsed = ComplaintActionSchema.safeParse(raw);
    if (!parsed.success) {
      return ok({ error: 'Invalid complaint request payload.', code: 'validation', issues: parsed.error.issues.slice(0, 5) }, 400);
    }
    const input = parsed.data;

    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    /* ── CREATE ─────────────────────────────────────────────── */
    if (input.action === 'create') {
      const cat = normalizeCategory(input.category);
      const warnings: string[] = [];
      if (!cat.known) warnings.push(`Category "${input.category}" normalized to "${cat.value}" (unknown category).`);

      // FIX: on-behalf-of link — actual submitter resolve
      let linkedStudentId: string | null = null;
      let linkedTeacherId: string | null = null;
      let submitterUserId = actorId;

      if (input.submitterType === 'student') {
        if (!input.student_id) {
          return ok({ error: 'student_id is required when submitterType is "student".', code: 'validation' }, 400);
        }
        const sRes = await db.from('students').select('id,user_id,name_en,school_id').eq('school_id', schoolId).eq('id', input.student_id).limit(1);
        const stu = asRows(sRes.data)[0];
        if (!stu) return ok({ error: 'Student not found in this school.', code: 'bad_reference' }, 400);
        linkedStudentId = str(stu, 'id');
        submitterUserId = str(stu, 'user_id') || actorId;
        if (!str(stu, 'user_id')) warnings.push('Student has no linked app account — they will not see this complaint in the app.');
      }

      if (input.submitterType === 'teacher') {
        if (!input.teacher_id) {
          return ok({ error: 'teacher_id is required when submitterType is "teacher".', code: 'validation' }, 400);
        }
        const tRes = await db.from('teachers').select('id,user_id,full_name,school_id').eq('school_id', schoolId).eq('id', input.teacher_id).limit(1);
        const tch = asRows(tRes.data)[0];
        if (!tch) return ok({ error: 'Teacher not found in this school.', code: 'bad_reference' }, 400);
        linkedTeacherId = str(tch, 'id');
        submitterUserId = str(tch, 'user_id') || actorId;
      }

      // FIX: dedupe
      const dRes = await db
        .from('complaints')
        .select('*')
        .eq('school_id', schoolId)
        .eq('subject', input.subject)
        .eq('description', input.description)
        .gte('created_at', new Date(Date.now() - DEDUPE_WINDOW_SECONDS * 1000).toISOString())
        .limit(1);
      if (!dRes.error) {
        const existing = asRows(dRes.data)[0];
        if (existing) return ok({ success: true, deduped: true, complaint: existing }, 200);
      }

      const result = await createComplaintRecord({
        db: db as never,
        schoolId,
        submittedByUserId: submitterUserId,
        submitterEmail: actorEmail,
        submitterType: input.submitterType,
        submitterName: input.submitterName,
        category: cat.value,
        priority: input.priority,
        subject: input.subject,
        description: input.description,
      });

      if (result.error) return failMessage(String(result.error), 'Unable to create complaint.', 'POST:create');

      let complaint = (result.complaint ?? {}) as Row;
      const cid = str(complaint, 'id');

      // link columns service ne set na kiye hon to patch
      if (cid) {
        const patch: Row = {};
        if (linkedStudentId) patch.student_id = linkedStudentId;
        if (linkedTeacherId) patch.teacher_id = linkedTeacherId;
        if (submitterUserId && submitterUserId !== actorId) patch.submitted_by_user_id = submitterUserId;
        if (actorId) patch.on_behalf_by = actorId;
        if (input.idempotency_key) patch.idempotency_key = input.idempotency_key;
        if (Object.keys(patch).length > 0) {
          const up = await updateAdaptive(db, 'complaints', patch, (b) => b.eq('school_id', schoolId).eq('id', cid));
          if (!up.error && up.rows[0]) complaint = { ...complaint, ...up.rows[0] };
          if (up.dropped.length) warnings.push(`Columns not persisted: ${up.dropped.join(', ')}`);
        }
      }

      void auditLog(db, schoolId, `Complaint created (${cat.value}, ${input.priority})`, actorId);
      return ok({ success: true, complaint, warnings }, 201);
    }

    /* ── REPLY ──────────────────────────────────────────────── */
    if (input.action === 'reply') {
      const existing = await fetchComplaint(db, schoolId, input.complaintId);
      if (!existing) return ok({ error: 'Complaint not found in this school.', code: 'not_found' }, 404);

      const isInternal = input.is_internal === true;
      const notify = !isInternal && input.notify_submitter !== false;

      // transition guard on reply-status
      if (input.status) {
        const cur = norm(existing.status);
        const next = norm(input.status);
        if (CLOSED_STATUSES.includes(cur) && OPEN_STATUSES.includes(next)) {
          return ok({ error: 'Reopening a closed complaint requires update_status with reopen_reason.', code: 'transition_blocked' }, 400);
        }
      }

      // reply dedupe
      const rd = await db
        .from('complaint_replies')
        .select('*')
        .eq('complaint_id', input.complaintId)
        .eq('message', input.message)
        .gte('created_at', new Date(Date.now() - REPLY_DEDUPE_SECONDS * 1000).toISOString())
        .limit(1);
      if (!rd.error) {
        const dup = asRows(rd.data)[0];
        if (dup) return ok({ success: true, deduped: true, reply: dup, status: norm(existing.status) });
      }

      const result = await replyToComplaintRecord({
        db: db as never,
        schoolId,
        complaintId: input.complaintId,
        senderUserId: actorId,
        senderEmail: actorEmail,
        senderName: actorName,
        message: input.message,
        nextStatus: input.status,
        notifySubmitter: notify,
      });

      if (result.error) return failMessage(String(result.error), 'Unable to send reply.', 'POST:reply');

      let reply = (result.reply ?? {}) as Row;
      const rid = str(reply, 'id');
      const warnings: string[] = [];

      if (rid) {
        const patch: Row = {};
        if (isInternal) patch.is_internal = true;
        patch.sender_role = 'admin';
        if (input.attachment_url) patch.attachment_url = input.attachment_url;
        if (input.idempotency_key) patch.idempotency_key = input.idempotency_key;
        const up = await updateAdaptive(db, 'complaint_replies', patch, (b) => b.eq('id', rid));
        if (!up.error && up.rows[0]) reply = { ...reply, ...up.rows[0] };
        if (up.dropped.includes('is_internal') && isInternal) {
          warnings.push('is_internal column missing — note may be visible to submitter. Add the column to store internal notes safely.');
        }
      }

      void auditLog(db, schoolId, `Complaint reply${isInternal ? ' (internal note)' : ''}`, actorId);
      return ok({ success: true, reply, status: result.status, notified: notify, warnings });
    }

    /* ── ASSIGN ─────────────────────────────────────────────── */
    if (input.action === 'assign') {
      const existing = await fetchComplaint(db, schoolId, input.complaintId);
      if (!existing) return ok({ error: 'Complaint not found in this school.', code: 'not_found' }, 404);

      let assigneeUserId: string | null = null;
      if (input.assignedTeacherId) {
        const tRes = await db.from('teachers').select('id,user_id,full_name').eq('school_id', schoolId).eq('id', input.assignedTeacherId).limit(1);
        const tch = asRows(tRes.data)[0];
        if (!tch) return ok({ error: 'Teacher not found in this school.', code: 'bad_reference' }, 400);
        assigneeUserId = str(tch, 'user_id') || null;
      }

      const table = str(existing, '__table') || 'complaints';
      const up = await updateAdaptive(
        db,
        table,
        {
          assigned_teacher_id: input.assignedTeacherId,
          assigned_to: assigneeUserId,
          assigned_by: actorId || null,
          assigned_at: new Date().toISOString(),
          assignment_note: input.note ?? null,
        },
        (b) => b.eq('school_id', schoolId).eq('id', input.complaintId)
      );
      if (up.error) return fail(up.error, 'Unable to assign complaint.', 'POST:assign');
      if (up.rows.length === 0) return ok({ error: 'Assignment did not affect any row.', code: 'no_op' }, 409);

      void auditLog(db, schoolId, `Complaint assigned${input.assignedTeacherId ? '' : ' (cleared)'}`, actorId);
      return ok({ success: true, complaint: up.rows[0], dropped_columns: up.dropped });
    }

    /* ── DELETE ─────────────────────────────────────────────── */
    if (input.action === 'delete') {
      const ids: string[] = input.complaintIds ?? (input.complaintId ? [input.complaintId] : []);
      if (ids.length === 0) return ok({ error: 'Provide complaintId or complaintIds.', code: 'validation' }, 400);

      if (!input.hard) {
        const soft = await updateAdaptive(
          db,
          'complaints',
          { is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId || null },
          (b) => b.eq('school_id', schoolId).in('id', ids)
        );
        if (!soft.error && soft.rows.length > 0) {
          void auditLog(db, schoolId, `Complaint deleted (${soft.rows.length})`, actorId);
          return ok({ success: true, mode: 'soft', deleted: soft.rows.length });
        }
        if (soft.error && !/is_deleted|deleted_at|deleted_by/i.test(soft.error.message ?? '')) {
          return fail(soft.error, 'Unable to delete complaint.', 'POST:delete:soft');
        }
      }

      const hard = await db.from('complaints').delete().eq('school_id', schoolId).in('id', ids).select('id');
      if (hard.error) return fail(hard.error, 'Unable to delete complaint.', 'POST:delete:hard');
      const count = asRows(hard.data).length;
      if (count === 0) return ok({ error: 'No matching complaint in this school.', code: 'not_found' }, 404);

      void auditLog(db, schoolId, `Complaint permanently deleted (${count})`, actorId);
      return ok({ success: true, mode: 'hard', deleted: count });
    }

    /* ── UPDATE STATUS ──────────────────────────────────────── */
    const existing = await fetchComplaint(db, schoolId, input.complaintId);
    if (!existing) return ok({ error: 'Complaint not found in this school.', code: 'not_found' }, 404);

    const cur = norm(existing.status);
    const next = norm(input.status);

    // FIX: transition guard
    if (CLOSED_STATUSES.includes(cur) && OPEN_STATUSES.includes(next)) {
      if (!input.reopen_reason || input.reopen_reason.trim().length < 5) {
        return ok({
          error: 'Reopening a closed complaint requires reopen_reason (min 5 characters).',
          code: 'reopen_reason_required',
        }, 400);
      }
    }
    if (cur === next) {
      return ok({ success: true, status: input.status, unchanged: true });
    }

    const statusResult = await updateComplaintOrTicketStatus({
      db: db as never,
      schoolId,
      complaintId: input.complaintId,
      status: input.status,
    });

    if (statusResult.error) {
      return failMessage(String(statusResult.error), 'Unable to update status.', 'POST:update_status');
    }

    // FIX: actor + timestamps record (service mein nahi hote)
    const table = str(existing, '__table') || 'complaints';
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
      if (input.reopen_reason) patch.reopen_reason = input.reopen_reason;
      patch.resolved_at = null;
      patch.resolved_by = null;
    }

    const up = await updateAdaptive(db, table, patch, (b) => b.eq('school_id', schoolId).eq('id', input.complaintId));
    const warnings: string[] = [];
    if (up.dropped.length) warnings.push(`Audit columns not persisted: ${up.dropped.join(', ')}`);
    if (up.error) warnings.push('Status changed but audit fields could not be saved.');

    // FIX: silent no-op verify
    const verify = await fetchComplaint(db, schoolId, input.complaintId);
    if (verify && norm(verify.status) !== next) {
      return ok({
        error: 'Status update did not persist. Check database constraints / RLS.',
        code: 'no_op',
        expected: input.status,
        actual: str(verify, 'status'),
      }, 409);
    }

    void auditLog(db, schoolId, `Complaint status ${cur || '?'} → ${next}`, actorId);
    return ok({ success: true, status: statusResult.status ?? input.status, complaint: verify ?? undefined, warnings });
  } catch (err) {
    console.error('[complaints:POST] unhandled', err);
    return ok({ error: 'Unable to process complaint action.', code: 'server_error' }, 500);
  }
}

/* ══════════════════════════════════════════════════════════════════
   DELETE (REST convenience — same as action:'delete')
   ══════════════════════════════════════════════════════════════════ */

export async function DELETE(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized or unapproved school.' }, 403);

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication') && !hasModulePermission(context.member, 'support')) {
      return ok({ error: 'Insufficient permissions for Complaints.' }, 403);
    }

    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    const schoolId = context.school.id;
    const actorId = String(context.userId ?? '');
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id') ?? '';
    const hard = searchParams.get('hard') === 'true';
    if (!id) return ok({ error: 'Provide ?id=<uuid>', code: 'validation' }, 400);

    if (!hard) {
      const soft = await updateAdaptive(
        db,
        'complaints',
        { is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId || null },
        (b) => b.eq('school_id', schoolId).eq('id', id)
      );
      if (!soft.error && soft.rows.length > 0) {
        void auditLog(db, schoolId, 'Complaint deleted', actorId);
        return ok({ success: true, mode: 'soft', deleted: 1 });
      }
    }

    const res = await db.from('complaints').delete().eq('school_id', schoolId).eq('id', id).select('id');
    if (res.error) return fail(res.error, 'Unable to delete complaint.', 'DELETE');
    const count = asRows(res.data).length;
    if (count === 0) return ok({ error: 'Complaint not found in this school.', code: 'not_found' }, 404);

    void auditLog(db, schoolId, 'Complaint permanently deleted', actorId);
    return ok({ success: true, mode: 'hard', deleted: count });
  } catch (err) {
    console.error('[complaints:DELETE] unhandled', err);
    return ok({ error: 'Unable to delete complaint.', code: 'server_error' }, 500);
  }
}