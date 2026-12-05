import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePublicUserProfile } from '@/lib/auth/ensure-user-profile';
import { hasStudentsColumn } from '@/lib/students/identifiers';
import { computeExamGrade } from '@/lib/exams/grading';

/* ══════════════════════════════════════════════════════════════════
   CONSTANTS & SCHEMAS
   ══════════════════════════════════════════════════════════════════ */

const VALID_EXAM_TYPES = ['Monthly', 'Midterm', 'Final', 'Test'] as const;

const EXAM_TYPE_MAP: Record<string, (typeof VALID_EXAM_TYPES)[number]> = {
  monthly: 'Monthly',
  'monthly test': 'Monthly',
  midterm: 'Midterm',
  'mid-term': 'Midterm',
  'term exam': 'Midterm',
  final: 'Final',
  'final exam': 'Final',
  test: 'Test',
  'send-up': 'Test',
  'pre-board': 'Test',
};

// FIX: Added grace_marks and re_evaluation support
const BulkMarkRowSchema = z.object({
  student_id: z.string().uuid(),
  obtained_marks: z.number().min(0).max(10000),
  grace_marks: z.number().min(0).max(100).optional().default(0),
  re_evaluation: z.boolean().optional().default(false),
  attendance_status: z.enum(['present', 'absent']).default('present'),
  remarks: z.string().max(500).nullable().optional(),
});

const ExamActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_exam'),
    title: z.string().trim().min(1).max(200),
    exam_type: z.string().min(1),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  // NEW: Update Exam Action
  z.object({
    action: z.literal('update_exam'),
    exam_id: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    exam_type: z.string().min(1),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    action: z.literal('delete_exam'),
    exam_id: z.string().uuid(),
  }),
  // FIX: Added grace_marks and re_evaluation to save_marks
  z.object({
    action: z.literal('save_marks'),
    exam_id: z.string().uuid(),
    student_id: z.string().uuid(),
    subject_id: z.string().uuid(),
    total_marks: z.number().positive().max(10000),
    passing_marks: z.number().min(0).max(10000).optional(),
    obtained_marks: z.number().min(0).max(10000),
    grace_marks: z.number().min(0).max(100).optional().default(0),
    re_evaluation: z.boolean().optional().default(false),
    attendance_status: z.enum(['present', 'absent']).default('present'),
    remarks: z.string().max(500).nullable().optional(),
  }),
  // FIX: Added grace_marks and re_evaluation to bulk_save_marks
  z.object({
    action: z.literal('bulk_save_marks'),
    exam_id: z.string().uuid(),
    subject_id: z.string().uuid(),
    total_marks: z.number().positive().max(10000),
    passing_marks: z.number().min(0).max(10000).optional(),
    rows: z.array(BulkMarkRowSchema).min(1).max(300),
  }),
  z.object({
    action: z.literal('delete_mark'),
    mark_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('quick_create_subject'),
    name: z.string().trim().min(1).max(120),
    code: z.string().trim().max(30).optional().nullable(),
  }),
  z.object({
    action: z.literal('toggle_publish'),
    exam_id: z.string().uuid(),
    is_published: z.boolean(),
  }),
]);

type DbClient = NonNullable<ReturnType<typeof createSupabaseAdminClient>>;

/* ══════════════════════════════════════════════════════════════════
   GET HANDLER
   ══════════════════════════════════════════════════════════════════ */
export async function GET() {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
    }

    const { context } = authResult;
    const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    const supportsStudentId = await hasStudentsColumn(db, 'student_id');
    const studentSelect = supportsStudentId
      ? 'id, admission_number, roll_number, student_id, name_en, class_id, section_id'
      : 'id, admission_number, roll_number, name_en, class_id, section_id';

    const [
      { data: exams, error: eErr },
      { data: students, error: sErr },
      { data: subjects, error: subErr },
      { data: classes, error: cErr },
      { data: sections, error: secErr },
      { data: marks, error: mErr },
    ] = await Promise.all([
      db.from('exams').select('*').eq('school_id', context.school.id).order('created_at', { ascending: false }),
      db.from('students').select(studentSelect).eq('school_id', context.school.id).in('status', ['active', 'Active']).order('admission_number'),
      db.from('subjects').select('id, name, code').eq('school_id', context.school.id).order('name'),
      db.from('classes').select('id, name, level_order').eq('school_id', context.school.id).order('level_order'),
      db.from('sections').select('id, name, class_id').eq('school_id', context.school.id).order('name'),
      db.from('exam_marks').select('*').eq('school_id', context.school.id),
    ]);

    if (eErr || sErr || subErr || cErr || secErr || mErr) {
      const err = eErr || sErr || subErr || cErr || secErr || mErr;
      return NextResponse.json({ error: err?.message || 'Failed to fetch data.' }, { status: 400 });
    }

    return NextResponse.json({
      exams: exams ?? [],
      students: students ?? [],
      subjects: subjects ?? [],
      classes: classes ?? [],
      sections: sections ?? [],
      marks: marks ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error.' },
      { status: 500 }
    );
  }
}

/* ══════════════════════════════════════════════════════════════════
   POST HANDLER
   ══════════════════════════════════════════════════════════════════ */
export async function POST(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
    }

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'exams')) {
      return NextResponse.json({ error: 'Insufficient permissions for Exams & Results.' }, { status: 403 });
    }

    const body = await request.json();
    const parsed = ExamActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid exam or marks payload.', issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    const data = parsed.data;

    /* ── CREATE EXAM ── */
    if (data.action === 'create_exam') {
      const normalizedType =
        EXAM_TYPE_MAP[data.exam_type.trim().toLowerCase()] ??
        (VALID_EXAM_TYPES.includes(data.exam_type as (typeof VALID_EXAM_TYPES)[number])
          ? (data.exam_type as (typeof VALID_EXAM_TYPES)[number])
          : 'Monthly');

      const { data: exam, error } = await db
        .from('exams')
        .insert({
          school_id: context.school.id,
          title: data.title,
          exam_type: normalizedType,
          start_date: data.start_date,
          end_date: data.end_date < data.start_date ? data.start_date : data.end_date,
          is_published: false,
          created_by: context.userId,
          created_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await db.from('audit_logs').insert({
        school_id: context.school.id,
        user_id: context.userId,
        action: 'EXAM_CREATED',
        table_name: 'exams',
        record_id: exam.id,
        new_values: { title: exam.title, exam_type: exam.exam_type },
        created_at: new Date().toISOString(),
      });

      return NextResponse.json({ success: true, exam });
    }

    /* ── UPDATE EXAM (NEW) ── */
    if (data.action === 'update_exam') {
      const normalizedType =
        EXAM_TYPE_MAP[data.exam_type.trim().toLowerCase()] ??
        (VALID_EXAM_TYPES.includes(data.exam_type as (typeof VALID_EXAM_TYPES)[number])
          ? (data.exam_type as (typeof VALID_EXAM_TYPES)[number])
          : 'Monthly');

      const { data: exam, error } = await db
        .from('exams')
        .update({
          title: data.title,
          exam_type: normalizedType,
          start_date: data.start_date,
          end_date: data.end_date < data.start_date ? data.start_date : data.end_date,
          updated_at: new Date().toISOString(),
        })
        .eq('id', data.exam_id)
        .eq('school_id', context.school.id)
        .select('*')
        .single();

      if (error || !exam) {
        return NextResponse.json({ error: error?.message || 'Exam not found.' }, { status: 404 });
      }

      await db.from('audit_logs').insert({
        school_id: context.school.id,
        user_id: context.userId,
        action: 'EXAM_UPDATED',
        table_name: 'exams',
        record_id: exam.id,
        new_values: { title: exam.title, exam_type: exam.exam_type },
        created_at: new Date().toISOString(),
      });

      return NextResponse.json({ success: true, exam });
    }

    /* ── DELETE EXAM (FIX: Cascade delete marks + Audit log) ── */
    if (data.action === 'delete_exam') {
      // First, delete all marks associated with this exam
      await db.from('exam_marks').delete().eq('exam_id', data.exam_id).eq('school_id', context.school.id);

      const { error } = await db
        .from('exams')
        .delete()
        .eq('id', data.exam_id)
        .eq('school_id', context.school.id);

      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await db.from('audit_logs').insert({
        school_id: context.school.id,
        user_id: context.userId,
        action: 'EXAM_DELETED',
        table_name: 'exams',
        record_id: data.exam_id,
        created_at: new Date().toISOString(),
      });

      return NextResponse.json({ success: true });
    }

    /* ── QUICK CREATE SUBJECT ── */
    if (data.action === 'quick_create_subject') {
      const { data: existingSub } = await db
        .from('subjects')
        .select('id, name, code')
        .eq('school_id', context.school.id)
        .ilike('name', data.name)
        .maybeSingle();

      if (existingSub) {
        return NextResponse.json({ success: true, subject: existingSub, alreadyExists: true });
      }

      const { data: subject, error } = await db
        .from('subjects')
        .insert({
          school_id: context.school.id,
          name: data.name,
          code: data.code?.trim() || null,
        })
        .select('id, name, code')
        .single();

      if (error || !subject) {
        return NextResponse.json({ error: error?.message || 'Unable to create subject.' }, { status: 400 });
      }

      return NextResponse.json({ success: true, subject }, { status: 201 });
    }

    /* ── SAVE MARKS (Single) ── */
    if (data.action === 'save_marks') {
      if (data.obtained_marks > data.total_marks) {
        return NextResponse.json({ error: 'Obtained marks cannot exceed total marks.' }, { status: 400 });
      }

      await ensurePublicUserProfile(db, context.userId, context.userEmail, context.member.full_name);

      const passing =
        data.passing_marks !== undefined
          ? Math.min(data.total_marks, data.passing_marks)
          : Math.round(data.total_marks * 0.33);
      
      const effectiveObtained = data.attendance_status === 'absent' ? 0 : data.obtained_marks;
      const grade = data.attendance_status === 'absent' ? 'F' : computeExamGrade(effectiveObtained, data.total_marks);

      const { data: existing } = await db
        .from('exam_marks')
        .select('id')
        .eq('school_id', context.school.id)
        .eq('exam_id', data.exam_id)
        .eq('student_id', data.student_id)
        .eq('subject_id', data.subject_id)
        .maybeSingle();

      const payload: Record<string, unknown> = {
        school_id: context.school.id,
        exam_id: data.exam_id,
        student_id: data.student_id,
        subject_id: data.subject_id,
        total_marks: data.total_marks,
        obtained_marks: effectiveObtained,
        passing_marks: passing,
        attendance_status: data.attendance_status,
        grade,
        remarks: data.remarks?.trim() || null,
        entered_by: context.userId,
        updated_at: new Date().toISOString(),
      };

      // Add new fields if supported by schema
      if ('grace_marks' in data) payload.grace_marks = data.grace_marks || 0;
      if ('re_evaluation' in data) payload.re_evaluation = data.re_evaluation || false;

      const { data: mark, error } = existing
        ? await db.from('exam_marks').update(payload).eq('id', existing.id).select('*').single()
        : await db.from('exam_marks').insert(payload).select('*').single();

      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      return NextResponse.json({ success: true, mark });
    }

    /* ── BULK SAVE MARKS ── */
    if (data.action === 'bulk_save_marks') {
      const { exam_id, subject_id, total_marks, rows } = data;
      const passing =
        data.passing_marks !== undefined
          ? Math.min(total_marks, data.passing_marks)
          : Math.round(total_marks * 0.33);

      for (const row of rows) {
        if (row.attendance_status === 'present' && row.obtained_marks > total_marks) {
          return NextResponse.json(
            { error: `Obtained marks (${row.obtained_marks}) cannot exceed total marks (${total_marks}).` },
            { status: 400 }
          );
        }
      }

      await ensurePublicUserProfile(db, context.userId, context.userEmail, context.member.full_name);

      const studentIds = rows.map((r) => r.student_id);
      const { data: existingRows } = await db
        .from('exam_marks')
        .select('id, student_id')
        .eq('school_id', context.school.id)
        .eq('exam_id', exam_id)
        .eq('subject_id', subject_id)
        .in('student_id', studentIds);

      const existingMap = new Map<string, string>(
        (existingRows ?? []).map((r) => [String(r.student_id), String(r.id)])
      );

      const now = new Date().toISOString();
      const toInsert: Array<Record<string, unknown>> = [];
      const toUpdate: Array<{ id: string; payload: Record<string, unknown> }> = [];

      for (const row of rows) {
        const effectiveObtained = row.attendance_status === 'absent' ? 0 : row.obtained_marks;
        const grade = row.attendance_status === 'absent' ? 'F' : computeExamGrade(effectiveObtained, total_marks);

        const basePayload: Record<string, unknown> = {
          school_id: context.school.id,
          exam_id,
          student_id: row.student_id,
          subject_id,
          total_marks,
          obtained_marks: effectiveObtained,
          passing_marks: passing,
          attendance_status: row.attendance_status,
          grade,
          remarks: row.remarks?.trim() || null,
          entered_by: context.userId,
          updated_at: now,
        };

        if ('grace_marks' in row) basePayload.grace_marks = row.grace_marks || 0;
        if ('re_evaluation' in row) basePayload.re_evaluation = row.re_evaluation || false;

        const existingId = existingMap.get(row.student_id);
        if (existingId) {
          toUpdate.push({ id: existingId, payload: basePayload });
        } else {
          toInsert.push(basePayload);
        }
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await db.from('exam_marks').insert(toInsert);
        if (insErr) return NextResponse.json({ error: insErr.message }, { status: 400 });
      }

      if (toUpdate.length > 0) {
        const updateResults = await Promise.all(
          toUpdate.map((u) =>
            db.from('exam_marks').update(u.payload).eq('id', u.id).eq('school_id', context.school.id)
          )
        );
        const firstErr = updateResults.find((r) => r.error)?.error;
        if (firstErr) return NextResponse.json({ error: firstErr.message }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        savedCount: rows.length,
        insertedCount: toInsert.length,
        updatedCount: toUpdate.length,
      });
    }

    /* ── DELETE MARK (FIX: Audit log) ── */
    if (data.action === 'delete_mark') {
      const { data: markToDelete } = await db.from('exam_marks').select('exam_id, student_id').eq('id', data.mark_id).single();
      
      const { error } = await db
        .from('exam_marks')
        .delete()
        .eq('id', data.mark_id)
        .eq('school_id', context.school.id);

      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      if (markToDelete) {
        await db.from('audit_logs').insert({
          school_id: context.school.id,
          user_id: context.userId,
          action: 'MARK_DELETED',
          table_name: 'exam_marks',
          record_id: data.mark_id,
          new_values: { exam_id: markToDelete.exam_id, student_id: markToDelete.student_id },
          created_at: new Date().toISOString(),
        });
      }

      return NextResponse.json({ success: true });
    }

    /* ── TOGGLE PUBLISH ── */
    const { data: updatedExam, error } = await db
      .from('exams')
      .update({
        is_published: data.is_published,
        published_at: data.is_published ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', data.exam_id)
      .eq('school_id', context.school.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    if (data.is_published && updatedExam) {
      await db.from('notifications').insert({
        school_id: context.school.id,
        target_audience: 'Students',
        category: 'results',
        title: `Results Published: ${updatedExam.title}`,
        body: `Results for ${updatedExam.title} are now published and visible in the Student App.`,
        metadata: { exam_id: updatedExam.id },
        is_read: false,
      });

      await db.from('audit_logs').insert({
        school_id: context.school.id,
        user_id: context.userId,
        action: 'EXAM_PUBLISHED',
        table_name: 'exams',
        record_id: updatedExam.id,
        created_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ success: true, exam: updatedExam });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to save exam data.' },
      { status: 500 }
    );
  }
}