import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/* ══════════════════════════════════════════════════════════════════
   CONFIGURATION & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

const FANOUT_CHUNK = 200;
const MAX_BULK_DELETE = 100;
const MAX_METADATA_BYTES = 4096;
const MAX_METADATA_KEYS = 25;
const RATE_LIMIT_MAX_REQUESTS = 15; // per minute per admin

const VALID_CATEGORIES = [
  'attendance', 'fees', 'homework', 'results', 'timetable',
  'online_classes', 'announcements', 'subscription', 'support', 'leave',
] as const;
type Category = (typeof VALID_CATEGORIES)[number];

const CATEGORY_ALIASES: Record<string, Category> = {
  attendance: 'attendance', 'attendance alert': 'attendance', absent: 'attendance',
  fees: 'fees', fee: 'fees', 'fee reminder': 'fees', 'fees reminder': 'fees', voucher: 'fees', challan: 'fees',
  homework: 'homework', 'daily homework': 'homework', 'homework notification': 'homework', diary: 'homework',
  results: 'results', result: 'results', exam: 'results', exams: 'results', exam_marks: 'results', 'exam notification': 'results', marks: 'results',
  timetable: 'timetable', 'timetable update': 'timetable', schedule: 'timetable',
  online_classes: 'online_classes', 'online class': 'online_classes', 'online classes': 'online_classes',
  announcements: 'announcements', announcement: 'announcements', notice: 'announcements',
  subscription: 'subscription', plan: 'subscription',
  support: 'support', complaint: 'support', message: 'support',
  leave: 'leave', 'leave request': 'leave',
};

const CATEGORY_ROUTE: Record<Category, string> = {
  attendance: 'attendance', fees: 'fees', homework: 'daily_homework', results: 'results',
  timetable: 'timetable', online_classes: 'online_classes', announcements: 'announcements',
  subscription: 'subscription', support: 'support', leave: 'leave',
};

const CANONICAL_AUDIENCES = ['all', 'students', 'teachers', 'staff', 'guardians', 'class', 'individual'] as const;
type Audience = (typeof CANONICAL_AUDIENCES)[number];

const AUDIENCE_ALIASES: Record<string, Audience> = {
  all: 'all', everyone: 'all', both: 'all',
  students: 'students', student: 'students',
  teachers: 'teachers', teacher: 'teachers',
  staff: 'staff', school_staff: 'staff', 'school staff': 'staff', employees: 'staff',
  guardians: 'guardians', guardian: 'guardians', parents: 'guardians', parent: 'guardians',
  class: 'class', class_wise: 'class',
  individual: 'individual', single: 'individual', specific: 'individual',
};

const INACTIVE_STATUSES = new Set([
  'inactive', 'left', 'withdrawn', 'tc_issued', 'expelled',
  'graduated', 'archived', 'deleted', 'resigned', 'terminated', 'suspended',
]);

/* ══════════════════════════════════════════════════════════════════
   ZOD SCHEMAS
   ══════════════════════════════════════════════════════════════════ */

const CreateNotificationSchema = z.object({
  category: z.string().trim().min(1).max(60),
  target_audience: z.string().trim().min(1).max(40).default('students'),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(2000),
  recipient_user_id: z.string().uuid().nullable().optional(),
  student_id: z.string().uuid().nullable().optional(),
  class_id: z.string().uuid().nullable().optional(),
  section_id: z.string().uuid().nullable().optional(),
  target_route: z.string().trim().max(60).nullable().optional(),
  priority: z.enum(['urgent', 'high', 'normal', 'low']).default('normal'),
  scheduled_at: z.string().datetime().nullable().optional(),
  expires_at: z.string().datetime().nullable().optional(),
  attachment_url: z.string().url().max(1000).nullable().optional(),
  attachment_type: z.enum(['pdf', 'image', 'document', 'link']).nullable().optional(),
  fan_out: z.boolean().optional(),
  idempotency_key: z.string().trim().max(120).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const MarkReadSchema = z.object({
  id: z.string().uuid().optional(),
  ids: z.array(z.string().uuid()).max(MAX_BULK_DELETE).optional(),
  mark_all: z.boolean().optional(),
  is_read: z.boolean().default(true),
  category: z.string().trim().max(60).optional(),
});

const DeleteSchema = z.object({
  id: z.string().uuid().optional(),
  ids: z.array(z.string().uuid()).max(MAX_BULK_DELETE).optional(),
  hard: z.boolean().optional(),
});

/* ══════════════════════════════════════════════════════════════════
   TYPES & HELPERS
   ══════════════════════════════════════════════════════════════════ */

type Row = Record<string, unknown>;
type PgError = { message?: string; code?: string; details?: string | null; hint?: string | null };
type QueryResult = { data: unknown; error: PgError | null; count?: number | null };

type Builder = {
  select(cols: string, opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): Builder;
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
    select(cols: string, opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): Builder;
    insert(payload: unknown): Builder;
    update(payload: unknown): Builder;
    upsert(payload: unknown, opts?: { onConflict?: string }): Builder;
    delete(): Builder;
  };
};

const NO_STORE = { headers: { 'Cache-Control': 'no-store, max-age=0' } };

const str = (r: Row, ...keys: string[]): string => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string' && v.trim() && v !== 'null') return v.trim();
  }
  return '';
};

const bool = (r: Row, ...keys: string[]): boolean | null => {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return null;
};

const asRows = (data: unknown): Row[] =>
  Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];

const normalizeDate = (r: Row): string | null => {
  const raw = r.created_at ?? r.createdAt ?? r.inserted_at ?? r.updated_at ?? r.sent_at ?? null;
  if (!raw) return null;
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
};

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

function resolveActorId(context: unknown): string {
  const c = context as Row | null;
  if (!c) return '';
  const user = c.user as Row | undefined;
  const member = c.member as Row | undefined;
  return str(user ?? {}, 'id', 'user_id') || str(c, 'userId', 'user_id') || str(member ?? {}, 'user_id', 'id');
}

// FIX: DB-based rate limiting (works in serverless)
async function checkRateLimit(db: Db, actorId: string): Promise<boolean> {
  if (!actorId) return true;
  const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();
  try {
    const res = await db.from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('sender_user_id', actorId)
      .gte('created_at', oneMinuteAgo);
    if (res.error) return true;
    return (res.count ?? 0) < RATE_LIMIT_MAX_REQUESTS;
  } catch {
    return true;
  }
}

// FIX: Pagination to prevent silent data truncation
async function selectAllSchoolRows(db: Db, table: string, schoolId: string, cols: string): Promise<Row[]> {
  const allRows: Row[] = [];
  let offset = 0;
  const limit = 1000;
  while (true) {
    const res = await db.from(table).select(cols).eq('school_id', schoolId).range(offset, offset + limit - 1);
    if (res.error) break;
    const rows = asRows(res.data);
    allRows.push(...rows);
    if (rows.length < limit) break;
    offset += limit;
  }
  return allRows;
}

function sanitizeMetadata(input: unknown): { value: Row; error?: string } {
  if (input == null) return { value: {} };
  if (typeof input !== 'object' || Array.isArray(input)) return { value: {}, error: 'metadata must be an object.' };
  const entries = Object.entries(input as Row).slice(0, MAX_METADATA_KEYS);
  const clean: Row = {};
  for (const [k, v] of entries) {
    if (typeof v === 'function' || typeof v === 'undefined') continue;
    clean[k.slice(0, 60)] = v;
  }
  let serialized = '{}';
  try { serialized = JSON.stringify(clean); } catch { return { value: {}, error: 'metadata must be JSON-serialisable.' }; }
  if (serialized.length > MAX_METADATA_BYTES) return { value: {}, error: `metadata exceeds ${MAX_METADATA_BYTES} bytes.` };
  return { value: clean };
}

async function auditLog(db: Db, schoolId: string, action: string, actorId: string) {
  try {
    await db.from('audit_logs').insert({
      school_id: schoolId,
      action,
      table_name: 'notifications',
      actor_user_id: actorId || null,
      created_at: new Date().toISOString(),
    });
  } catch {
    // Silent fail
  }
}

// FIX: Safe filter application - skips missing columns gracefully
function applyFilterSafe(query: Builder, filterFn: (q: Builder) => Builder): Builder {
  try {
    return filterFn(query);
  } catch (err) {
    console.warn('[notifications] Filter skipped due to missing column:', err);
    return query;
  }
}

interface Recipient { userId: string; studentId?: string; teacherId?: string; guardianId?: string; kind: 'student' | 'teacher' | 'guardian'; }
interface AudienceResolution { recipients: Recipient[]; total: number; deliverable: number; skippedNoAccount: number; skippedBlocked: number; warnings: string[]; }

async function resolveRecipients(db: Db, schoolId: string, audience: Audience, opts: { classId?: string | null; sectionId?: string | null; recipientUserId?: string | null; studentId?: string | null }): Promise<AudienceResolution> {
  const warnings: string[] = [];
  const out: Recipient[] = [];
  let total = 0; let skippedNoAccount = 0; let skippedBlocked = 0;

  const pushPeople = (rows: Row[], kind: 'student' | 'teacher' | 'guardian') => {
    for (const r of rows) {
      const status = str(r, 'status').toLowerCase();
      if (status && INACTIVE_STATUSES.has(status)) continue;
      total += 1;
      const uid = str(r, 'user_id');
      const blocked = bool(r, 'app_blocked') === true || bool(r, 'app_access_enabled') === false;
      if (!uid) { skippedNoAccount += 1; continue; }
      if (blocked) { skippedBlocked += 1; continue; }
      out.push({
        userId: uid,
        kind,
        studentId: kind === 'student' ? str(r, 'id') : undefined,
        teacherId: kind === 'teacher' ? str(r, 'id') : undefined,
        guardianId: kind === 'guardian' ? str(r, 'id') : undefined,
      });
    }
  };

  const wantStudents = audience === 'all' || audience === 'students' || audience === 'class';
  const wantTeachers = audience === 'all' || audience === 'teachers' || audience === 'staff';
  const wantGuardians = audience === 'all' || audience === 'guardians';

  if (wantStudents) {
    let rows = await selectAllSchoolRows(db, 'students', schoolId, 'id,user_id,status,class_id,section_id,app_access_enabled,app_blocked');
    if (rows.length === 0) {
      rows = await selectAllSchoolRows(db, 'students', schoolId, 'id,user_id,status,class_id,section_id');
      if (rows.length > 0) warnings.push('students.app_access_enabled / app_blocked columns missing.');
    }
    if (opts.classId) rows = rows.filter((r) => str(r, 'class_id') === opts.classId);
    if (opts.sectionId) rows = rows.filter((r) => str(r, 'section_id') === opts.sectionId);
    pushPeople(rows, 'student');
  }

  if (wantTeachers) {
    let rows = await selectAllSchoolRows(db, 'teachers', schoolId, 'id,user_id,status,app_access_enabled,app_blocked');
    if (rows.length === 0) rows = await selectAllSchoolRows(db, 'teachers', schoolId, 'id,user_id,status');
    pushPeople(rows, 'teacher');
  }

  if (wantGuardians) {
    let rows: Row[] = [];
    for (const t of ['guardians', 'parents', 'guardian_profiles']) {
      rows = await selectAllSchoolRows(db, t, schoolId, 'id,user_id,status');
      if (rows.length > 0) break;
    }
    if (rows.length === 0) warnings.push('No guardians table found.');
    pushPeople(rows, 'guardian');
  }

  if (audience === 'individual') {
    const uid = opts.recipientUserId ?? '';
    if (!uid && !opts.studentId) return { recipients: [], total: 0, deliverable: 0, skippedNoAccount: 0, skippedBlocked: 0, warnings: ['recipient_user_id required.'] };
    let found: Recipient | null = null;

    const studentRows = await selectAllSchoolRows(db, 'students', schoolId, 'id,user_id,status');
    const sHit = studentRows.find((r) => (uid && str(r, 'user_id') === uid) || (opts.studentId && str(r, 'id') === opts.studentId));
    if (sHit) { const resolvedUid = str(sHit, 'user_id'); if (resolvedUid) found = { userId: resolvedUid, kind: 'student', studentId: str(sHit, 'id') }; }

    if (!found && uid) {
      const teacherRows = await selectAllSchoolRows(db, 'teachers', schoolId, 'id,user_id,status');
      const tHit = teacherRows.find((r) => str(r, 'user_id') === uid);
      if (tHit) found = { userId: uid, kind: 'teacher', teacherId: str(tHit, 'id') };
    }

    if (!found && uid) {
      for (const t of ['guardians', 'parents', 'guardian_profiles']) {
        const gRows = await selectAllSchoolRows(db, t, schoolId, 'id,user_id,status');
        const gHit = gRows.find((r) => str(r, 'user_id') === uid);
        if (gHit) { found = { userId: uid, kind: 'guardian', guardianId: str(gHit, 'id') }; break; }
      }
    }

    if (!found) return { recipients: [], total: 1, deliverable: 0, skippedNoAccount: 1, skippedBlocked: 0, warnings: ['Recipient not found or blocked.'] };
    total = 1; out.push(found);
  }

  const unique = new Map<string, Recipient>();
  for (const r of out) if (!unique.has(r.userId)) unique.set(r.userId, r);

  return { recipients: [...unique.values()], total, deliverable: unique.size, skippedNoAccount, skippedBlocked, warnings };
}

/* ══════════════════════════════════════════════════════════════════
   GET HANDLER (FIX: Safe actorId handling + missing column safety)
   ══════════════════════════════════════════════════════════════════ */

export async function GET(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return NextResponse.json({ error: 'Unauthorized.' }, { status: 403, ...NO_STORE });

    const { context } = authResult;
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const db = await resolveDb();
    if (!db) return NextResponse.json({ error: 'Database connection is not configured.' }, { status: 503, ...NO_STORE });

    const { searchParams } = new URL(request.url);

    // FIX: Safe unread count query
    if (searchParams.get('action') === 'unread_count') {
      let countQuery = db.from('notifications').select('id', { count: 'exact', head: true })
        .eq('school_id', schoolId);

      if (actorId) {
        countQuery = countQuery.or(`recipient_user_id.is.null,recipient_user_id.eq.${actorId}`);
      } else {
        countQuery = countQuery.is('recipient_user_id', null);
      }

      countQuery = applyFilterSafe(countQuery, (q) => q.or('is_read.is.false,is_read.is.null'));
      countQuery = applyFilterSafe(countQuery, (q) => q.is('is_deleted', false));

      const res = await countQuery;
      if (res.error) {
        console.error('[notifications:GET] unread_count error:', res.error);
        return NextResponse.json({ unread_count: 0 }, { ...NO_STORE });
      }
      return NextResponse.json({ unread_count: res.count || 0 }, { ...NO_STORE });
    }

    const rawLimit = Number.parseInt(searchParams.get('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) ? Math.max(rawPage, 1) : 1;
    const scopeParam = (searchParams.get('scope') ?? 'school').toLowerCase();
    const scope = scopeParam === 'mine' || scopeParam === 'all' ? scopeParam : 'school';

    if (scope === 'all' && !hasModulePermission(context.member, 'communication')) {
      return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403, ...NO_STORE });
    }

    const categoryRaw = searchParams.get('category');
    const category = categoryRaw ? CATEGORY_ALIASES[categoryRaw.trim().toLowerCase()] ?? null : null;
    const priorityParam = searchParams.get('priority');
    const statusParam = (searchParams.get('status') ?? 'all').toLowerCase();
    const q = (searchParams.get('q') ?? '').trim().slice(0, 120);
    const from = (searchParams.get('from') ?? '').trim().slice(0, 10);
    const to = (searchParams.get('to') ?? '').trim().slice(0, 10);

    // FIX: Build query with safe filters (won't crash on missing columns)
    let query = db.from('notifications').select('*', { count: 'exact' })
      .eq('school_id', schoolId);

    // Safe filters
    query = applyFilterSafe(query, (q) => q.is('is_deleted', false));
    query = applyFilterSafe(query, (q) => q.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString()));

    if (scope === 'school') {
      if (actorId) {
        query = query.or(`recipient_user_id.is.null,recipient_user_id.eq.${actorId}`);
      } else {
        query = query.is('recipient_user_id', null);
      }
    } else if (scope === 'mine') {
      if (!actorId) return NextResponse.json({ error: 'Session user id missing.' }, { status: 400, ...NO_STORE });
      query = query.eq('recipient_user_id', actorId);
    }

    if (category) query = query.eq('category', category);
    if (priorityParam) query = applyFilterSafe(query, (q) => q.eq('priority', priorityParam));
    if (from) query = query.gte('created_at', `${from}T00:00:00`);
    if (to) query = query.lte('created_at', `${to}T23:59:59`);
    if (q) {
      const safe = q.replace(/[%,()]/g, ' ');
      query = applyFilterSafe(query, (q) => q.or(`title.ilike.%${safe}%,body.ilike.%${safe}%`));
    }
    if (statusParam === 'unread') {
      query = applyFilterSafe(query, (q) => q.or('is_read.is.false,is_read.is.null'));
    } else if (statusParam === 'read') {
      query = applyFilterSafe(query, (q) => q.eq('is_read', true));
    }

    const res = await query.order('created_at', { ascending: false }).range((page - 1) * limit, page * limit - 1);

    if (res.error) {
      console.error('[notifications:GET] DB Error:', res.error);
      return NextResponse.json({
        error: 'Unable to load notifications.',
        code: 'server_error',
        detail: process.env.NODE_ENV !== 'production' ? res.error.message : undefined,
      }, { status: 500, ...NO_STORE });
    }

    const rows = asRows(res.data);
    const total = typeof res.count === 'number' ? res.count : rows.length;

    const notifications = rows.map((r: Row): Row => {
      const recipient = str(r, 'recipient_user_id');
      const ownRow = Boolean(actorId) && recipient === actorId;
      const shared = !recipient;
      const isRead = ownRow ? bool(r, 'is_read') === true : (shared ? false : bool(r, 'is_read') === true);
      const fixedDate = normalizeDate(r);
      return {
        ...r,
        title: str(r, 'title') || 'Notification',
        body: str(r, 'body', 'message') || '',
        is_read: isRead,
        created_at: fixedDate,
        updatedAt: r.updated_at ?? fixedDate,
      };
    });

    let unreadCount = 0;
    if (statusParam !== 'read' && actorId) {
      let countQ = db.from('notifications').select('id', { count: 'exact', head: true })
        .eq('school_id', schoolId);
      countQ = countQ.or(`recipient_user_id.is.null,recipient_user_id.eq.${actorId}`);
      countQ = applyFilterSafe(countQ, (q) => q.is('is_deleted', false));
      countQ = applyFilterSafe(countQ, (q) => q.or('is_read.is.false,is_read.is.null'));

      const countRes = await countQ;
      if (!countRes.error) unreadCount = countRes.count ?? 0;
    }

    return NextResponse.json({
      notifications,
      total,
      page,
      limit,
      unread_count: unreadCount,
      scope,
    }, { ...NO_STORE });

  } catch (err) {
    console.error('[notifications:GET] unhandled exception:', err);
    return NextResponse.json({ error: 'Unable to load notifications.', code: 'server_error' }, { status: 500, ...NO_STORE });
  }
}

/* ══════════════════════════════════════════════════════════════════
   POST HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function POST(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return NextResponse.json({ error: 'Unauthorized.' }, { status: 403 });

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication')) {
      return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
    }

    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const db = await resolveDb();
    if (!db) return NextResponse.json({ error: 'Database connection is not configured.' }, { status: 503 });

    if (!await checkRateLimit(db, actorId)) {
      return NextResponse.json({ error: 'Too many requests. Please wait a minute.', code: 'rate_limited' }, { status: 429 });
    }

    const raw = await request.json().catch(() => null);
    const parsed = CreateNotificationSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payload.', code: 'validation', issues: parsed.error.flatten() }, { status: 400 });
    }

    const input = parsed.data;
    const category = CATEGORY_ALIASES[input.category.trim().toLowerCase()];
    if (!category) return NextResponse.json({ error: `Unknown category "${input.category}".`, code: 'invalid_category' }, { status: 400 });

    const audience = AUDIENCE_ALIASES[input.target_audience.trim().toLowerCase()];
    if (!audience) return NextResponse.json({ error: `Unknown audience "${input.target_audience}".`, code: 'invalid_audience' }, { status: 400 });

    if (audience === 'class' && !input.class_id) {
      return NextResponse.json({ error: 'class_id required for class audience.' }, { status: 400 });
    }
    if (audience === 'individual' && !input.recipient_user_id && !input.student_id) {
      return NextResponse.json({ error: 'recipient_user_id or student_id required.' }, { status: 400 });
    }

    const meta = sanitizeMetadata(input.metadata);
    if (meta.error) return NextResponse.json({ error: meta.error, code: 'metadata_invalid' }, { status: 400 });

    const nowIso = new Date().toISOString();
    const isScheduled = Boolean(input.scheduled_at && new Date(input.scheduled_at) > new Date());
    const status = isScheduled ? 'scheduled' : 'sent';

    const resolution = await resolveRecipients(db, schoolId, audience, {
      classId: input.class_id ?? null,
      sectionId: input.section_id ?? null,
      recipientUserId: input.recipient_user_id ?? null,
      studentId: input.student_id ?? null,
    });

    if (audience === 'individual' && resolution.deliverable === 0) {
      return NextResponse.json({ error: 'Recipient not found or blocked.', code: 'recipient_unresolved' }, { status: 400 });
    }

    const route = (input.target_route && input.target_route.trim()) || CATEGORY_ROUTE[category];

    // FIX: Deduplication based ONLY on idempotency_key
    if (!isScheduled && input.idempotency_key) {
      try {
        const dedupeRes = await db.from('notifications')
          .select('id')
          .eq('school_id', schoolId)
          .eq('category', category)
          .eq('metadata->>idempotency_key', input.idempotency_key)
          .limit(1);

        if (!dedupeRes.error && asRows(dedupeRes.data).length > 0) {
          return NextResponse.json({ success: true, deduped: true, notification: asRows(dedupeRes.data)[0], delivery: { mode: 'deduped', delivered: 0 } });
        }
      } catch {
        // Continue if dedupe check fails
      }
    }

    const metadata: Row = {
      ...meta.value,
      audience,
      target_route: route,
      sent_by: actorId || null,
      ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
    };

    const commonRow: Row = {
      school_id: schoolId,
      category,
      title: input.title,
      body: input.body,
      message: input.body,
      target_audience: audience,
      target_route: route,
      priority: input.priority,
      scheduled_at: input.scheduled_at || null,
      expires_at: input.expires_at || null,
      attachment_url: input.attachment_url || null,
      attachment_type: input.attachment_type || null,
      data: { audience, target_route: route, category, priority: input.priority },
      payload: { audience, target_route: route, category },
      metadata,
      class_id: input.class_id ?? null,
      section_id: input.section_id ?? null,
      sender_user_id: actorId || null,
      sent_by: actorId || null,
      is_read: false,
      is_deleted: false,
      status,
      created_at: nowIso,
    };

    const fanOut = input.fan_out ?? true;

    if (fanOut && resolution.recipients.length > 0 && !isScheduled) {
      const rowsToInsert: Row[] = resolution.recipients.map((r) => ({
        ...commonRow,
        recipient_user_id: r.userId,
        student_id: r.studentId ?? null,
        teacher_id: r.teacherId ?? null,
        guardian_id: r.guardianId ?? null,
        recipient_role: r.kind,
      }));

      const inserted: Row[] = [];
      for (let i = 0; i < rowsToInsert.length; i += FANOUT_CHUNK) {
        const chunk = rowsToInsert.slice(i, i + FANOUT_CHUNK);
        const res = await db.from('notifications').insert(chunk).select('id');
        if (res.error) {
          console.error('[notifications:POST] Fan-out chunk error:', res.error);
          return NextResponse.json({ error: 'Unable to send notification.', code: 'fanout_error', detail: res.error.message }, { status: 500 });
        }
        inserted.push(...asRows(res.data));
      }

      void auditLog(db, schoolId, `Notification sent (${category} → ${audience}, ${inserted.length} recipients)`, actorId);

      return NextResponse.json({
        success: true,
        notification: inserted[0] ?? null,
        delivery: {
          mode: 'fan_out',
          audience,
          recipients_total: resolution.total,
          delivered: inserted.length,
          skipped_no_app_account: resolution.skippedNoAccount,
          skipped_blocked: resolution.skippedBlocked,
          warnings: resolution.warnings,
        },
      });
    }

    const res = await db.from('notifications').insert({
      ...commonRow,
      recipient_user_id: audience === 'individual' ? resolution.recipients[0]?.userId ?? null : null,
      student_id: input.student_id ?? null,
    }).select('*');

    if (res.error) {
      console.error('[notifications:POST] Broadcast error:', res.error);
      return NextResponse.json({ error: 'Unable to send notification.', code: 'broadcast_error', detail: res.error.message }, { status: 500 });
    }

    void auditLog(db, schoolId, `Notification ${isScheduled ? 'scheduled' : 'broadcast'} (${category} → ${audience})`, actorId);

    return NextResponse.json({
      success: true,
      notification: res.data,
      delivery: {
        mode: isScheduled ? 'scheduled' : 'broadcast',
        audience,
        recipients_total: resolution.total,
        delivered: resolution.deliverable,
        skipped_no_app_account: resolution.skippedNoAccount,
        skipped_blocked: resolution.skippedBlocked,
        warnings: resolution.warnings,
      },
    });

  } catch (err) {
    console.error('[notifications:POST] unhandled exception:', err);
    return NextResponse.json({ error: 'Unable to send notification.', code: 'server_error' }, { status: 500 });
  }
}

/* ══════════════════════════════════════════════════════════════════
   PATCH HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function PATCH(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return NextResponse.json({ error: 'Unauthorized.' }, { status: 403 });

    const { context } = authResult;
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const canManage = hasModulePermission(context.member, 'communication');

    const raw = await request.json().catch(() => null);
    const parsed = MarkReadSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: 'Invalid payload.', code: 'validation' }, { status: 400 });

    const input = parsed.data;
    const db = await resolveDb();
    if (!db) return NextResponse.json({ error: 'Database connection is not configured.' }, { status: 503 });

    if (input.mark_all) {
      if (!canManage) return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
      if (input.is_read === false) return NextResponse.json({ error: 'Bulk un-read not allowed.', code: 'forbidden_bulk' }, { status: 400 });
      if (!actorId) return NextResponse.json({ error: 'Session user id missing.' }, { status: 400 });

      const category = input.category ? CATEGORY_ALIASES[input.category.trim().toLowerCase()] ?? null : null;

      let ownQuery = db.from('notifications').update({ is_read: input.is_read })
        .eq('school_id', schoolId)
        .eq('recipient_user_id', actorId);
      ownQuery = applyFilterSafe(ownQuery, (q) => q.or('is_read.is.false,is_read.is.null'));
      if (category) ownQuery = ownQuery.eq('category', category);

      const ownRes = await ownQuery.select('id');
      const ownUpdated = ownRes.error ? 0 : asRows(ownRes.data).length;

      let receiptsWritten = 0;
      if (input.is_read) {
        let offset = 0;
        const limit = 500;
        while (true) {
          let bQuery = db.from('notifications').select('id').eq('school_id', schoolId).is('recipient_user_id', null);
          if (category) bQuery = bQuery.eq('category', category);
          const bRes = await bQuery.range(offset, offset + limit - 1);

          if (bRes.error) break;
          const pageIds = asRows(bRes.data).map((r) => str(r, 'id')).filter(Boolean);
          if (pageIds.length === 0) break;

          const payload = pageIds.map((id) => ({
            school_id: schoolId,
            notification_id: id,
            user_id: actorId,
            is_read: true,
            read_at: new Date().toISOString(),
          }));

          const receiptRes = await db.from('notification_reads').upsert(payload, { onConflict: 'notification_id,user_id' });
          if (!receiptRes.error) receiptsWritten += pageIds.length;

          if (pageIds.length < limit) break;
          offset += limit;
        }
      }

      return NextResponse.json({
        success: true,
        marked_all: true,
        updated_own_rows: ownUpdated,
        read_receipts_written: receiptsWritten,
      });
    }

    const ids: string[] = input.ids ?? (input.id ? [input.id] : []);
    if (ids.length === 0) return NextResponse.json({ error: 'Provide id, ids, or mark_all.', code: 'validation' }, { status: 400 });

    const fetchRes = await db.from('notifications').select('id, recipient_user_id').eq('school_id', schoolId).in('id', ids);
    if (fetchRes.error) return NextResponse.json({ error: 'Unable to load notifications.', code: 'server_error' }, { status: 500 });

    const rows = asRows(fetchRes.data);
    if (rows.length === 0) return NextResponse.json({ error: 'No matching notification.', code: 'not_found' }, { status: 404 });

    const ownRows: string[] = [];
    const sharedRows: string[] = [];
    const foreignRows: string[] = [];

    for (const r of rows) {
      const id = str(r, 'id');
      const recipient = str(r, 'recipient_user_id');
      if (!recipient) sharedRows.push(id);
      else if (actorId && recipient === actorId) ownRows.push(id);
      else foreignRows.push(id);
    }

    if (foreignRows.length > 0) {
      return NextResponse.json({ error: 'Cannot change read state for another user.', code: 'foreign_recipient', blocked_ids: foreignRows }, { status: 403 });
    }

    let updated = 0;
    if (ownRows.length > 0) {
      const res = await db.from('notifications').update({ is_read: input.is_read }).eq('school_id', schoolId).in('id', ownRows).select('id');
      if (!res.error) updated = asRows(res.data).length;
    }

    let receiptsWritten = 0;
    if (sharedRows.length > 0 && input.is_read) {
      const payload = sharedRows.map((id) => ({
        school_id: schoolId,
        notification_id: id,
        user_id: actorId,
        is_read: true,
        read_at: new Date().toISOString(),
      }));
      const res = await db.from('notification_reads').upsert(payload, { onConflict: 'notification_id,user_id' });
      if (!res.error) receiptsWritten = sharedRows.length;
    }

    return NextResponse.json({
      success: true,
      updated_own_rows: updated,
      read_receipts_written: receiptsWritten,
      requested: ids.length,
      matched: rows.length,
    });

  } catch (err) {
    console.error('[notifications:PATCH] unhandled exception:', err);
    return NextResponse.json({ error: 'Unable to update notification.', code: 'server_error' }, { status: 500 });
  }
}

/* ══════════════════════════════════════════════════════════════════
   DELETE HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function DELETE(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return NextResponse.json({ error: 'Unauthorized.' }, { status: 403 });

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication')) {
      return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
    }

    const schoolId = context.school.id;
    const actorId = resolveActorId(context);

    const raw = await request.json().catch(() => null);
    const parsed = DeleteSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: 'Provide id or ids to delete.', code: 'validation' }, { status: 400 });

    const ids: string[] = parsed.data.ids ?? (parsed.data.id ? [parsed.data.id] : []);
    if (ids.length === 0) return NextResponse.json({ error: 'Provide id or ids to delete.', code: 'validation' }, { status: 400 });

    const db = await resolveDb();
    if (!db) return NextResponse.json({ error: 'Database connection is not configured.' }, { status: 503 });

    if (!parsed.data.hard) {
      const soft = await db.from('notifications')
        .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId || null })
        .eq('school_id', schoolId)
        .in('id', ids)
        .select('id');

      if (!soft.error && asRows(soft.data).length > 0) {
        void auditLog(db, schoolId, `Notification soft deleted (${asRows(soft.data).length})`, actorId);
        return NextResponse.json({ success: true, mode: 'soft', deleted: asRows(soft.data).length });
      }
      if (soft.error) {
        console.error('[notifications:DELETE] Soft delete error:', soft.error);
        return NextResponse.json({ error: 'Unable to delete notification.', code: 'server_error', detail: soft.error.message }, { status: 500 });
      }
    }

    const hard = await db.from('notifications').delete().eq('school_id', schoolId).in('id', ids).select('id');
    if (hard.error) {
      console.error('[notifications:DELETE] Hard delete error:', hard.error);
      return NextResponse.json({ error: 'Unable to delete notification.', code: 'server_error', detail: hard.error.message }, { status: 500 });
    }

    const count = asRows(hard.data).length;
    if (count === 0) return NextResponse.json({ error: 'No matching notification.', code: 'not_found' }, { status: 404 });

    void auditLog(db, schoolId, `Notification permanently deleted (${count})`, actorId);
    return NextResponse.json({ success: true, mode: 'hard', deleted: count });

  } catch (err) {
    console.error('[notifications:DELETE] unhandled exception:', err);
    return NextResponse.json({ error: 'Unable to delete notification.', code: 'server_error' }, { status: 500 });
  }
}