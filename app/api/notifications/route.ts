import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/* ══════════════════════════════════════════════════════════════════
   CONFIGURATION & CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

// Production Config (Override via Environment Variables)
const DEDUPE_WINDOW_SECONDS = Number(process.env.NOTIF_DEDUPE_SECONDS || 120);
const FANOUT_CHUNK = Number(process.env.NOTIF_CHUNK_SIZE || 200);
const MAX_BULK_DELETE = Number(process.env.NOTIF_MAX_BULK_DELETE || 100);
const MAX_ADAPT_ATTEMPTS = 24;
const MAX_METADATA_BYTES = 4096;
const MAX_METADATA_KEYS = 25;

// Rate Limiting Config (In-memory for serverless)
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 15; // Max 15 broadcasts per minute per admin
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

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
   ZOD SCHEMAS (Production-Ready)
   ══════════════════════════════════════════════════════════════════ */

const CreateNotificationSchema = z.object({
  category: z.string().trim().min(1).max(60),
  target_audience: z.string().trim().min(1).max(40).default('students'),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(2000),
  
  // Targeting
  recipient_user_id: z.string().uuid().nullable().optional(),
  student_id: z.string().uuid().nullable().optional(),
  class_id: z.string().uuid().nullable().optional(),
  section_id: z.string().uuid().nullable().optional(),
  target_route: z.string().trim().max(60).nullable().optional(),
  
  // Production Features
  priority: z.enum(['urgent', 'high', 'normal', 'low']).default('normal'),
  scheduled_at: z.string().datetime().nullable().optional(), // ISO 8601
  expires_at: z.string().datetime().nullable().optional(),   // ISO 8601
  attachment_url: z.string().url().max(1000).nullable().optional(),
  attachment_type: z.enum(['pdf', 'image', 'document', 'link']).nullable().optional(),
  
  // Control
  fan_out: z.boolean().optional(),
  idempotency_key: z.string().trim().max(120).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const MarkReadSchema = z.object({
  id: z.string().uuid().optional(),
  ids: z.array(z.string().uuid()).max(200).optional(),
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

const NO_STORE = { headers: { 'Cache-Control': 'no-store, max-age=0' } };
const ok = (payload: Row, status = 200) => NextResponse.json(payload, { status, ...NO_STORE });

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

const DB_UNAVAILABLE = () =>
  ok({ error: 'Database connection is not configured on the server.', code: 'db_unavailable' }, 503);

function fail(error: PgError | null | undefined, fallback: string, context: string) {
  const msg = error?.message ?? '';
  const code = error?.code ?? '';
  console.error(`[notifications:${context}]`, code, msg, error?.details ?? '');
  const isRls = code === '42501' || /row-level security|permission denied|insufficient_privilege/i.test(msg);
  const isMissingTable = code === '42P01' || /Could not find the table|PGRST205/i.test(msg);
  const isMissingColumn = code === '42703' || /PGRST204|does not exist/i.test(msg);
  const isDuplicate = code === '23505' || /duplicate key|unique constraint/i.test(msg);
  const isCheck = code === '23514' || /check constraint|invalid input value for enum/i.test(msg);
  const isFk = code === '23503' || /foreign key constraint/i.test(msg);
  const detail = process.env.NODE_ENV !== 'production' ? msg : undefined;
  if (isRls) return ok({ error: 'Database policy blocked this action.', code: 'rls_denied', detail }, 403);
  if (isMissingTable) return ok({ error: 'Notifications storage is not set up yet.', code: 'table_missing', detail }, 501);
  if (isMissingColumn) return ok({ error: 'Notifications schema is missing a required column.', code: 'column_missing', detail }, 501);
  if (isDuplicate) return ok({ error: 'This notification already exists.', code: 'duplicate', detail }, 409);
  if (isCheck) return ok({ error: 'A value was rejected by the database.', code: 'invalid_value', detail }, 400);
  if (isFk) return ok({ error: 'Referenced student, class or user was not found.', code: 'bad_reference', detail }, 400);
  return ok({ error: fallback, code: 'server_error', detail }, 500);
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

async function insertAdaptive(db: Db, table: string, payload: Row | Row[]): Promise<{ rows: Row[]; dropped: string[]; error: PgError | null }> {
  const many = Array.isArray(payload);
  let body: Row | Row[] = many ? (payload as Row[]).map((r) => ({ ...r })) : { ...(payload as Row) };
  const dropped: string[] = [];
  for (let attempt = 0; attempt < MAX_ADAPT_ATTEMPTS; attempt++) {
    const res = await db.from(table).insert(body).select('*');
    if (!res.error) return { rows: asRows(res.data), dropped, error: null };
    const col = extractMissingColumn(res.error.message ?? '');
    const sample = many ? (body as Row[])[0] ?? {} : (body as Row);
    if (col && col in sample) {
      dropped.push(col);
      body = many ? (body as Row[]).map((r) => { const c = { ...r }; delete c[col]; return c; }) : (() => { const c = { ...(body as Row) }; delete c[col]; return c; })();
      continue;
    }
    return { rows: [], dropped, error: res.error };
  }
  return { rows: [], dropped, error: { message: 'Too many schema adaptations' } };
}

async function updateAdaptive(db: Db, table: string, patch: Row, apply: (q: Builder) => Builder): Promise<{ rows: Row[]; dropped: string[]; error: PgError | null }> {
  let body: Row = { ...patch };
  const dropped: string[] = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    const res = await apply(db.from(table).update(body)).select('*');
    if (!res.error) return { rows: asRows(res.data), dropped, error: null };
    const col = extractMissingColumn(res.error.message ?? '');
    if (col && col in body) {
      dropped.push(col);
      delete body[col];
      if (Object.keys(body).length === 0) return { rows: [], dropped, error: null };
      continue;
    }
    return { rows: [], dropped, error: res.error };
  }
  return { rows: [], dropped, error: { message: 'Too many schema adaptations' } };
}

async function auditLog(db: Db, schoolId: string, action: string, actorId: string) {
  try {
    await insertAdaptive(db, 'audit_logs', { school_id: schoolId, action, table_name: 'notifications', actor_user_id: actorId || null, created_at: new Date().toISOString() });
  } catch {}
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

function resolveActorId(context: unknown): string {
  const c = context as Row | null;
  if (!c) return '';
  const user = c.user as Row | undefined;
  const member = c.member as Row | undefined;
  return str(user ?? {}, 'id', 'user_id') || str(c, 'userId', 'user_id') || str(member ?? {}, 'user_id', 'id');
}

// Rate Limiter Helper
function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(userId);
  if (record && record.resetAt > now) {
    if (record.count >= RATE_LIMIT_MAX_REQUESTS) return false;
    record.count++;
  } else {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  }
  return true;
}

interface Recipient { userId: string; studentId?: string; teacherId?: string; guardianId?: string; kind: 'student' | 'teacher' | 'guardian'; }
interface AudienceResolution { recipients: Recipient[]; total: number; deliverable: number; skippedNoAccount: number; skippedBlocked: number; warnings: string[]; }

async function selectSchoolRows(db: Db, table: string, schoolId: string, cols: string, limit = 5000): Promise<Row[]> {
  const res = await db.from(table).select(cols).eq('school_id', schoolId).limit(limit);
  if (res.error) return [];
  return asRows(res.data);
}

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
      out.push({ userId: uid, kind, studentId: kind === 'student' ? str(r, 'id') : undefined, teacherId: kind === 'teacher' ? str(r, 'id') : undefined, guardianId: kind === 'guardian' ? str(r, 'id') : undefined });
    }
  };

  const wantStudents = audience === 'all' || audience === 'students' || audience === 'class';
  const wantTeachers = audience === 'all' || audience === 'teachers' || audience === 'staff';
  const wantGuardians = audience === 'all' || audience === 'guardians';

  if (wantStudents) {
    let rows = await selectSchoolRows(db, 'students', schoolId, 'id,user_id,status,class_id,section_id,app_access_enabled,app_blocked');
    if (rows.length === 0) { rows = await selectSchoolRows(db, 'students', schoolId, 'id,user_id,status,class_id,section_id'); if (rows.length > 0) warnings.push('students.app_access_enabled / app_blocked missing.'); }
    if (opts.classId) rows = rows.filter((r) => str(r, 'class_id') === opts.classId);
    if (opts.sectionId) rows = rows.filter((r) => str(r, 'section_id') === opts.sectionId);
    pushPeople(rows, 'student');
  }
  if (wantTeachers) {
    let rows = await selectSchoolRows(db, 'teachers', schoolId, 'id,user_id,status,app_access_enabled,app_blocked');
    if (rows.length === 0) rows = await selectSchoolRows(db, 'teachers', schoolId, 'id,user_id,status');
    pushPeople(rows, 'teacher');
  }
  if (wantGuardians) {
    let rows: Row[] = [];
    for (const t of ['guardians', 'parents', 'guardian_profiles']) { rows = await selectSchoolRows(db, t, schoolId, 'id,user_id,status'); if (rows.length > 0) break; }
    if (rows.length === 0) warnings.push('No guardians table found.');
    pushPeople(rows, 'guardian');
  }

  if (audience === 'individual') {
    const uid = opts.recipientUserId ?? '';
    if (!uid && !opts.studentId) return { recipients: [], total: 0, deliverable: 0, skippedNoAccount: 0, skippedBlocked: 0, warnings: ['recipient_user_id required.'] };
    let found: Recipient | null = null;
    const studentRows = await selectSchoolRows(db, 'students', schoolId, 'id,user_id,status');
    const sHit = studentRows.find((r) => (uid && str(r, 'user_id') === uid) || (opts.studentId && str(r, 'id') === opts.studentId));
    if (sHit) { const resolvedUid = str(sHit, 'user_id'); if (resolvedUid) found = { userId: resolvedUid, kind: 'student', studentId: str(sHit, 'id') }; }
    if (!found && uid) {
      const teacherRows = await selectSchoolRows(db, 'teachers', schoolId, 'id,user_id,status');
      const tHit = teacherRows.find((r) => str(r, 'user_id') === uid);
      if (tHit) found = { userId: uid, kind: 'teacher', teacherId: str(tHit, 'id') };
    }
    if (!found && uid) {
      for (const t of ['guardians', 'parents', 'guardian_profiles']) {
        const gRows = await selectSchoolRows(db, t, schoolId, 'id,user_id,status');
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

async function writeReadReceipts(db: Db, schoolId: string, userId: string, notificationIds: string[]): Promise<{ written: number; localOnly: string[] }> {
  if (!userId || notificationIds.length === 0) return { written: 0, localOnly: notificationIds };
  const now = new Date().toISOString();
  const payload = notificationIds.map((id) => ({ school_id: schoolId, notification_id: id, user_id: userId, is_read: true, read_at: now }));
  const res = await db.from('notification_reads').upsert(payload, { onConflict: 'notification_id,user_id' }).select('notification_id');
  if (res.error) return { written: 0, localOnly: notificationIds };
  const done = new Set(asRows(res.data).map((r) => str(r, 'notification_id')));
  return { written: done.size, localOnly: notificationIds.filter((id) => !done.has(id)) };
}

async function fetchReadOverlay(db: Db, userId: string, ids: string[]): Promise<Set<string>> {
  if (!userId || ids.length === 0) return new Set();
  const res = await db.from('notification_reads').select('notification_id,is_read').eq('user_id', userId).in('notification_id', ids);
  if (res.error) return new Set();
  return new Set(asRows(res.data).filter((r) => bool(r, 'is_read') !== false).map((r) => str(r, 'notification_id')).filter(Boolean));
}

/* ══════════════════════════════════════════════════════════════════
   GET HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function GET(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized.' }, 403);
    const { context } = authResult;
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    const { searchParams } = new URL(request.url);
    
    // Check if this is a lightweight count request
    if (searchParams.get('action') === 'unread_count') {
      const res = await db.from('notifications').select('id', { count: 'exact' })
        .eq('school_id', schoolId)
        .eq('recipient_user_id', actorId)
        .or('is_read.is.false,is_read.is.null');
      return ok({ unread_count: res.count || 0 });
    }

    const rawLimit = Number.parseInt(searchParams.get('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) ? Math.max(rawPage, 1) : 1;
    const scopeParam = (searchParams.get('scope') ?? 'school').toLowerCase();
    const scope = scopeParam === 'mine' || scopeParam === 'all' ? scopeParam : 'school';

    if (scope === 'all' && !hasModulePermission(context.member, 'communication')) {
      return ok({ error: "Insufficient permissions." }, 403);
    }

    const categoryRaw = searchParams.get('category');
    const category = categoryRaw ? CATEGORY_ALIASES[categoryRaw.trim().toLowerCase()] ?? null : null;
    const priorityParam = searchParams.get('priority');
    const statusParam = (searchParams.get('status') ?? 'all').toLowerCase();
    const q = (searchParams.get('q') ?? '').trim().slice(0, 120);
    const from = (searchParams.get('from') ?? '').trim().slice(0, 10);
    const to = (searchParams.get('to') ?? '').trim().slice(0, 10);

    interface Filter { label: string; cols: string[]; build: (b: Builder) => Builder }
    const baseFilters: Filter[] = [
      { label: 'school', cols: ['school_id'], build: (b) => b.eq('school_id', schoolId) },
      { label: 'not_deleted', cols: ['is_deleted'], build: (b) => b.is('is_deleted', false) },
    ];

    // Expiry filter (hide expired notifications by default)
    baseFilters.push({ label: 'not_expired', cols: ['expires_at'], build: (b) => b.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString()) });

    if (scope === 'school') {
      baseFilters.push({ label: 'scope_school', cols: ['recipient_user_id'], build: (b) => (actorId ? b.or(`recipient_user_id.is.null,recipient_user_id.eq.${actorId}`) : b.is('recipient_user_id', null)) });
    } else if (scope === 'mine') {
      if (!actorId) return ok({ error: 'Session user id missing.' }, 400);
      baseFilters.push({ label: 'scope_mine', cols: ['recipient_user_id'], build: (b) => b.eq('recipient_user_id', actorId) });
    }
    if (category) baseFilters.push({ label: 'category', cols: ['category'], build: (b) => b.eq('category', category) });
    if (priorityParam) baseFilters.push({ label: 'priority', cols: ['priority'], build: (b) => b.eq('priority', priorityParam) });
    if (from) baseFilters.push({ label: 'from', cols: ['created_at'], build: (b) => b.gte('created_at', `${from}T00:00:00`) });
    if (to) baseFilters.push({ label: 'to', cols: ['created_at'], build: (b) => b.lte('created_at', `${to}T23:59:59`) });
    if (q) {
      const safe = q.replace(/[%,()]/g, ' ');
      baseFilters.push({ label: 'search', cols: ['title', 'body'], build: (b) => b.or(`title.ilike.%${safe}%,body.ilike.%${safe}%`) });
    }
    if (statusParam === 'unread') baseFilters.push({ label: 'unread', cols: ['is_read'], build: (b) => b.or('is_read.is.false,is_read.is.null') });
    else if (statusParam === 'read') baseFilters.push({ label: 'read', cols: ['is_read'], build: (b) => b.eq('is_read', true) });

    const runQuery = async (filters: Filter[], withOrder: boolean) => {
      let b = db.from('notifications').select('*', { count: 'exact' as const });
      for (const f of filters) b = f.build(b);
      if (withOrder) b = b.order('created_at', { ascending: false });
      b = b.range((page - 1) * limit, page * limit - 1);
      return await b;
    };

    let active = [...baseFilters];
    const warnings: string[] = [];
    let rows: Row[] = [];
    let total: number | null = null;
    let ordered = true;

    for (let attempt = 0; attempt < 14; attempt++) {
      const res = await runQuery(active, ordered);
      if (!res.error) { rows = asRows(res.data); total = typeof res.count === 'number' ? res.count : null; break; }
      const msg = res.error.message ?? '';
      const col = extractMissingColumn(msg);
      const hit = col ? active.find((f) => f.cols.includes(col)) : null;
      if (hit) { active = active.filter((f) => f !== hit); warnings.push(`Filter "${hit.label}" skipped.`); continue; }
      if (ordered && /created_at/i.test(msg)) { ordered = false; warnings.push('Sorting unavailable.'); continue; }
      return fail(res.error, 'Unable to load notifications.', 'GET');
    }

    const ids = rows.map((r) => str(r, 'id')).filter(Boolean);
    const overlay = await fetchReadOverlay(db, actorId, ids);

    const notifications: Row[] = rows.map((r: Row): Row => {
      const id = str(r, 'id');
      const recipient = str(r, 'recipient_user_id');
      const ownRow = Boolean(actorId) && recipient === actorId;
      const shared = !recipient;
      const isRead = ownRow || !shared ? bool(r, 'is_read') === true : overlay.has(id);
      const fixedDate = normalizeDate(r);
      return { ...r, title: str(r, 'title') || 'Notification', body: str(r, 'body', 'message') || '', is_read: isRead, read_is_personal: shared, created_at: fixedDate, createdAt: fixedDate, updated_at: r.updated_at ?? fixedDate };
    });

    const totalFixed = total ?? notifications.length;
    let unreadCount: number | null = null;
    if (statusParam !== 'read') {
      let ua = active.filter((f) => f.label !== 'unread' && f.label !== 'read');
      ua.push({ label: 'unread_count', cols: ['is_read'], build: (b) => b.or('is_read.is.false,is_read.is.null') });
      for (let attempt = 0; attempt < 10; attempt++) {
        let b = db.from('notifications').select('id', { count: 'exact' as const });
        for (const f of ua) b = f.build(b);
        const res = await b.limit(1);
        if (!res.error) { unreadCount = typeof res.count === 'number' ? res.count : null; break; }
        const col = extractMissingColumn(res.error.message ?? '');
        const hit = col ? ua.find((f) => f.cols.includes(col)) : null;
        if (hit) { ua = ua.filter((f) => f !== hit); continue; }
        break;
      }
    }
    if (unreadCount === null) unreadCount = notifications.filter((n: Row) => bool(n, 'is_read') !== true).length;

    return ok({ notifications, total: totalFixed, total_count: totalFixed, page, limit, unread_count: unreadCount, scope, warnings });
  } catch (err) {
    console.error('[notifications:GET] unhandled', err);
    return ok({ error: 'Unable to load notifications.', code: 'server_error' }, 500);
  }
}

/* ══════════════════════════════════════════════════════════════════
   POST HANDLER (Create & Fan-out)
   ══════════════════════════════════════════════════════════════════ */

export async function POST(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized.' }, 403);
    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication')) return ok({ error: 'Insufficient permissions.' }, 403);
    
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);

    // Rate Limiting Check
    if (!checkRateLimit(actorId || schoolId)) {
      return ok({ error: 'Too many requests. Please wait a minute before sending more notifications.', code: 'rate_limited' }, 429);
    }

    const raw = await request.json().catch(() => null);
    const parsed = CreateNotificationSchema.safeParse(raw);
    if (!parsed.success) return ok({ error: 'Invalid payload.', code: 'validation', issues: parsed.error.flatten() }, 400);
    
    const input = parsed.data;
    const category = CATEGORY_ALIASES[input.category.trim().toLowerCase()];
    if (!category) return ok({ error: `Unknown category "${input.category}".`, code: 'invalid_category' }, 400);
    const audience = AUDIENCE_ALIASES[input.target_audience.trim().toLowerCase()];
    if (!audience) return ok({ error: `Unknown audience "${input.target_audience}".`, code: 'invalid_audience' }, 400);
    if (audience === 'class' && !input.class_id) return ok({ error: 'class_id required for class audience.' }, 400);
    if (audience === 'individual' && !input.recipient_user_id && !input.student_id) return ok({ error: 'recipient_user_id or student_id required.' }, 400);

    const meta = sanitizeMetadata(input.metadata);
    if (meta.error) return ok({ error: meta.error, code: 'metadata_invalid' }, 400);

    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    // Check Scheduled Status
    const nowIso = new Date().toISOString();
    const isScheduled = input.scheduled_at && new Date(input.scheduled_at) > new Date();
    const status = isScheduled ? 'scheduled' : 'sent';

    const resolution = await resolveRecipients(db, schoolId, audience, {
      classId: input.class_id ?? null, sectionId: input.section_id ?? null,
      recipientUserId: input.recipient_user_id ?? null, studentId: input.student_id ?? null,
    });

    if (audience === 'individual' && resolution.deliverable === 0) {
      return ok({ error: 'Recipient not found or blocked.', code: 'recipient_unresolved' }, 400);
    }

    const route = (input.target_route && input.target_route.trim()) || CATEGORY_ROUTE[category];

    // Dedupe Check (Only for immediate sends)
    if (!isScheduled) {
      const dedupeRes = await db.from('notifications').select('*').eq('school_id', schoolId).eq('title', input.title).eq('body', input.body).eq('category', category).gte('created_at', new Date(Date.now() - DEDUPE_WINDOW_SECONDS * 1000).toISOString()).limit(1);
      if (!dedupeRes.error) {
        const existing = asRows(dedupeRes.data)[0];
        if (existing) {
          const sameAudience = str(existing, 'target_audience').toLowerCase() === audience;
          const keyMatches = !input.idempotency_key || str((existing.metadata as Row) ?? {}, 'idempotency_key') === input.idempotency_key;
          if (sameAudience && keyMatches) return ok({ success: true, deduped: true, notification: existing, delivery: { mode: 'deduped', delivered: 0 } });
        }
      }
    }

    const metadata: Row = { ...meta.value, audience, target_route: route, sent_by: actorId || null, ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}) };
    
    const commonRow: Row = {
      school_id: schoolId, category, title: input.title, body: input.body, message: input.body,
      target_audience: audience, target_route: route, priority: input.priority,
      scheduled_at: input.scheduled_at || null, expires_at: input.expires_at || null,
      attachment_url: input.attachment_url || null, attachment_type: input.attachment_type || null,
      data: { audience, target_route: route, category, priority: input.priority },
      payload: { audience, target_route: route, category }, metadata,
      class_id: input.class_id ?? null, section_id: input.section_id ?? null,
      sender_user_id: actorId || null, sent_by: actorId || null,
      is_read: false, is_deleted: false, status, created_at: nowIso,
    };

    const fanOut = input.fan_out ?? true;
    const droppedAll = new Set<string>();

    if (fanOut && resolution.recipients.length > 0 && !isScheduled) {
      const rowsToInsert: Row[] = resolution.recipients.map((r) => ({
        ...commonRow, recipient_user_id: r.userId, student_id: r.studentId ?? null,
        teacher_id: r.teacherId ?? null, guardian_id: r.guardianId ?? null, recipient_role: r.kind,
      }));
      const inserted: Row[] = [];
      for (let i = 0; i < rowsToInsert.length; i += FANOUT_CHUNK) {
        const chunk = rowsToInsert.slice(i, i + FANOUT_CHUNK);
        const res = await insertAdaptive(db, 'notifications', chunk);
        res.dropped.forEach((d) => droppedAll.add(d));
        if (res.error) return fail(res.error, 'Unable to send notification.', 'POST:fanout');
        inserted.push(...res.rows);
      }
      void auditLog(db, schoolId, `Notification sent (${category} → ${audience}, ${inserted.length} recipients, Priority: ${input.priority})`, actorId);
      return ok({ success: true, notification: inserted[0] ?? null, delivery: { mode: 'fan_out', audience, recipients_total: resolution.total, delivered: inserted.length, skipped_no_app_account: resolution.skippedNoAccount, skipped_blocked: resolution.skippedBlocked, warnings: resolution.warnings, dropped_columns: [...droppedAll] } });
    }

    // Broadcast or Scheduled
    const res = await insertAdaptive(db, 'notifications', {
      ...commonRow,
      recipient_user_id: audience === 'individual' ? resolution.recipients[0]?.userId ?? null : null,
      student_id: input.student_id ?? null,
    });
    res.dropped.forEach((d) => droppedAll.add(d));
    if (res.error) return fail(res.error, 'Unable to send notification.', 'POST:broadcast');
    
    void auditLog(db, schoolId, `Notification ${isScheduled ? 'scheduled' : 'broadcast'} (${category} → ${audience}, Priority: ${input.priority})`, actorId);
    return ok({ success: true, notification: res.rows[0] ?? null, delivery: { mode: isScheduled ? 'scheduled' : 'broadcast', audience, recipients_total: resolution.total, delivered: resolution.deliverable, skipped_no_app_account: resolution.skippedNoAccount, skipped_blocked: resolution.skippedBlocked, warnings: [...resolution.warnings, isScheduled ? 'Scheduled for later delivery.' : 'Broadcast row is shared.'], dropped_columns: [...droppedAll] } });
  } catch (err) {
    console.error('[notifications:POST] unhandled', err);
    return ok({ error: 'Unable to send notification.', code: 'server_error' }, 500);
  }
}

/* ══════════════════════════════════════════════════════════════════
   PATCH HANDLER (Mark Read / Update)
   ══════════════════════════════════════════════════════════════════ */

export async function PATCH(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized.' }, 403);
    const { context } = authResult;
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const canManage = hasModulePermission(context.member, 'communication');
    const raw = await request.json().catch(() => null);
    const parsed = MarkReadSchema.safeParse(raw);
    if (!parsed.success) return ok({ error: 'Invalid payload.', code: 'validation' }, 400);
    const input = parsed.data;
    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    if (input.mark_all) {
      if (!canManage) return ok({ error: 'Insufficient permissions.' }, 403);
      if (input.is_read === false) return ok({ error: 'Bulk un-read not allowed.', code: 'forbidden_bulk' }, 400);
      if (!actorId) return ok({ error: 'Session user id missing.' }, 400);
      
      const category = input.category ? CATEGORY_ALIASES[input.category.trim().toLowerCase()] ?? null : null;
      let ownFilters: Array<{ cols: string[]; build: (b: Builder) => Builder }> = [
        { cols: ['school_id'], build: (b) => b.eq('school_id', schoolId) },
        { cols: ['recipient_user_id'], build: (b) => b.eq('recipient_user_id', actorId) },
        { cols: ['is_read'], build: (b) => b.or('is_read.is.false,is_read.is.null') },
      ];
      if (category) ownFilters.push({ cols: ['category'], build: (b) => b.eq('category', category) });

      let ownUpdated = 0;
      for (let attempt = 0; attempt < 8; attempt++) {
        const res = await updateAdaptive(db, 'notifications', { is_read: true }, (b) => { let q = b; for (const f of ownFilters) q = f.build(q); return q; });
        if (!res.error) { ownUpdated = res.rows.length; break; }
        const col = extractMissingColumn(res.error.message ?? '');
        const hit = col ? ownFilters.find((f) => f.cols.includes(col)) : null;
        if (hit && hit.cols[0] !== 'school_id' && hit.cols[0] !== 'recipient_user_id') { ownFilters = ownFilters.filter((f) => f !== hit); continue; }
        return fail(res.error, 'Unable to mark notifications as read.', 'PATCH:mark_all');
      }

      const broadcastIds: string[] = [];
      for (let offset = 0; offset < 10000; offset += 500) {
        let broadcastQuery = db.from('notifications').select('id').eq('school_id', schoolId).is('recipient_user_id', null);
        if (category) broadcastQuery = broadcastQuery.eq('category', category);
        const bRes = await broadcastQuery.range(offset, offset + 499);
        if (bRes.error) break;
        const pageIds = asRows(bRes.data).map((r) => str(r, 'id')).filter(Boolean);
        broadcastIds.push(...pageIds);
        if (pageIds.length < 500) break;
      }

      let receiptsWritten = 0; const localOnly: string[] = [];
      for (let i = 0; i < broadcastIds.length; i += 200) {
        const chunk = broadcastIds.slice(i, i + 200);
        const receipts = await writeReadReceipts(db, schoolId, actorId, chunk);
        receiptsWritten += receipts.written; localOnly.push(...receipts.localOnly);
      }
      return ok({ success: true, marked_all: true, scope: 'own_rows_and_broadcast_receipts', updated_own_rows: ownUpdated, read_receipts_written: receiptsWritten, local_only_ids: localOnly });
    }

    const ids: string[] = input.ids ?? (input.id ? [input.id] : []);
    if (ids.length === 0) return ok({ error: 'Provide id, ids, or mark_all.', code: 'validation' }, 400);
    const fetchRes = await db.from('notifications').select('*').eq('school_id', schoolId).in('id', ids);
    if (fetchRes.error) return fail(fetchRes.error, 'Unable to load notifications.', 'PATCH:fetch');
    const rows = asRows(fetchRes.data);
    if (rows.length === 0) return ok({ error: 'No matching notification.', code: 'not_found' }, 404);

    const ownRows: string[] = []; const sharedRows: string[] = []; const foreignRows: string[] = [];
    for (const r of rows) {
      const id = str(r, 'id'); const recipient = str(r, 'recipient_user_id');
      if (!recipient) sharedRows.push(id);
      else if (actorId && recipient === actorId) ownRows.push(id);
      else foreignRows.push(id);
    }
    if (foreignRows.length > 0) return ok({ error: 'Cannot change read state for another user.', code: 'foreign_recipient', blocked_ids: foreignRows }, 403);

    let updated = 0;
    if (ownRows.length > 0) {
      const res = await updateAdaptive(db, 'notifications', { is_read: input.is_read }, (b) => b.eq('school_id', schoolId).in('id', ownRows));
      if (res.error) return fail(res.error, 'Unable to update notification.', 'PATCH:single');
      updated = res.rows.length;
    }
    let receipts = { written: 0, localOnly: [] as string[] };
    if (sharedRows.length > 0) {
      if (input.is_read) receipts = await writeReadReceipts(db, schoolId, actorId, sharedRows);
      else if (actorId) {
        const del = await db.from('notification_reads').delete().eq('user_id', actorId).in('notification_id', sharedRows).select('notification_id');
        receipts = del.error ? { written: 0, localOnly: sharedRows } : { written: asRows(del.data).length, localOnly: [] };
      } else { receipts = { written: 0, localOnly: sharedRows }; }
    }
    return ok({ success: true, updated_own_rows: updated, read_receipts_written: receipts.written, local_only_ids: receipts.localOnly, requested: ids.length, matched: rows.length });
  } catch (err) {
    console.error('[notifications:PATCH] unhandled', err);
    return ok({ error: 'Unable to update notification.', code: 'server_error' }, 500);
  }
}

/* ══════════════════════════════════════════════════════════════════
   DELETE HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function DELETE(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') return ok({ error: 'Unauthorized.' }, 403);
    const { context } = authResult;
    if (!hasModulePermission(context.member, 'communication')) return ok({ error: 'Insufficient permissions.' }, 403);
    const schoolId = context.school.id;
    const actorId = resolveActorId(context);
    const raw = await request.json().catch(() => null);
    const parsed = DeleteSchema.safeParse(raw);
    if (!parsed.success) return ok({ error: 'Provide id or ids to delete.', code: 'validation' }, 400);
    const ids: string[] = parsed.data.ids ?? (parsed.data.id ? [parsed.data.id] : []);
    if (ids.length === 0) return ok({ error: 'Provide id or ids to delete.', code: 'validation' }, 400);
    const db = await resolveDb();
    if (!db) return DB_UNAVAILABLE();

    if (!parsed.data.hard) {
      const soft = await updateAdaptive(db, 'notifications', { is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId || null }, (b) => b.eq('school_id', schoolId).in('id', ids));
      if (!soft.error && soft.rows.length > 0) { void auditLog(db, schoolId, `Notification soft deleted (${soft.rows.length})`, actorId); return ok({ success: true, mode: 'soft', deleted: soft.rows.length }); }
      if (soft.error && !/is_deleted|deleted_at|deleted_by/i.test(soft.error.message ?? '')) return fail(soft.error, 'Unable to delete notification.', 'DELETE:soft');
    }
    const hard = await db.from('notifications').delete().eq('school_id', schoolId).in('id', ids).select('id');
    if (hard.error) return fail(hard.error, 'Unable to delete notification.', 'DELETE:hard');
    const count = asRows(hard.data).length;
    if (count === 0) return ok({ error: 'No matching notification.', code: 'not_found' }, 404);
    void auditLog(db, schoolId, `Notification permanently deleted (${count})`, actorId);
    return ok({ success: true, mode: 'hard', deleted: count });
  } catch (err) {
    console.error('[notifications:DELETE] unhandled', err);
    return ok({ error: 'Unable to delete notification.', code: 'server_error' }, 500);
  }
}