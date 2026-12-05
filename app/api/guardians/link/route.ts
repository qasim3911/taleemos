import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

/* ══════════════════════════════════════════════════════════════════
   SCHEMAS (with proper validation)
   ══════════════════════════════════════════════════════════════════ */

const RELATIONSHIP_TYPES = [
  'Father', 'Mother', 'Legal Guardian', 'Step-Parent',
  'Grandparent', 'Brother', 'Uncle', 'Aunt', 'Other'
] as const;

const LinkSchema = z.object({
  guardianId: z.string().uuid(),
  studentId: z.string().uuid(),
  relationshipType: z.enum(RELATIONSHIP_TYPES).default('Father'),
  isPrimary: z.boolean().default(true),
});

const UnlinkSchema = z.object({
  guardianId: z.string().uuid(),
  studentId: z.string().uuid(),
});

type DbClient = NonNullable<ReturnType<typeof createSupabaseAdminClient>>;

/* ══════════════════════════════════════════════════════════════════
   HELPER: Safe DB Client
   ══════════════════════════════════════════════════════════════════ */
async function getDb(): Promise<DbClient | null> {
  return createSupabaseAdminClient() ?? (await createSupabaseServerClient());
}

/* ══════════════════════════════════════════════════════════════════
   GET Handler — Fetch Links
   ══════════════════════════════════════════════════════════════════ */
export async function GET(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
    }

    const { context } = authResult;
    const db = await getDb();
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    const url = new URL(request.url);
    const studentId = url.searchParams.get('studentId');
    const guardianId = url.searchParams.get('guardianId');

    if (studentId) {
      // FIX #10: Added limit
      const { data: links, error: lErr } = await db
        .from('student_guardians')
        .select('id, guardian_id, is_primary, relationship_type, status, created_at')
        .eq('school_id', context.school.id)
        .eq('student_id', studentId)
        .limit(20);

      if (lErr) {
        return NextResponse.json({ error: lErr.message }, { status: 400 });
      }

      const guardianIds = (links ?? []).map((l) => l.guardian_id);
      const { data: guardians } =
        guardianIds.length > 0
          ? await db.from('guardians').select('id, full_name, phone, email, cnic, is_verified, status').in('id', guardianIds)
          : { data: [] };

      const gMap = new Map((guardians ?? []).map((g) => [g.id, g]));
      
      // FIX #13: Enhanced response with more guardian info
      const result = (links ?? []).map((l) => ({
        linkId: l.id,
        guardian: gMap.get(l.guardian_id) ?? null,
        isPrimary: l.is_primary,
        relationshipType: l.relationship_type || 'Father',
        linkStatus: l.status || 'active',
        createdAt: l.created_at,
      }));

      return NextResponse.json({ links: result });
    }

    if (guardianId) {
      // FIX #10: Added limit
      const { data: links, error: lErr } = await db
        .from('student_guardians')
        .select('id, student_id, is_primary, relationship_type, status, created_at')
        .eq('school_id', context.school.id)
        .eq('guardian_id', guardianId)
        .limit(50);

      if (lErr) {
        return NextResponse.json({ error: lErr.message }, { status: 400 });
      }

      const studentIds = (links ?? []).map((l) => l.student_id);
      const [{ data: students }, { data: classes }, { data: sections }] = await Promise.all([
        studentIds.length > 0
          ? db.from('students').select('id, name_en, admission_number, class_id, section_id, status').in('id', studentIds)
          : Promise.resolve({ data: [] }),
        db.from('classes').select('id, name').eq('school_id', context.school.id),
        db.from('sections').select('id, name').eq('school_id', context.school.id),
      ]);

      const classMap = new Map((classes ?? []).map((c) => [c.id as string, c.name as string]));
      const sectionMap = new Map((sections ?? []).map((s) => [s.id as string, s.name as string]));
      const sMap = new Map((students ?? []).map((s) => [s.id, s]));

      const result = (links ?? []).map((l) => {
        const s = sMap.get(l.student_id);
        return {
          linkId: l.id,
          student: s
            ? {
                ...s,
                className: s.class_id ? classMap.get(s.class_id) || 'Class' : 'Unassigned',
                sectionName: s.section_id ? sectionMap.get(s.section_id) || '' : '',
              }
            : null,
          isPrimary: l.is_primary,
          relationshipType: l.relationship_type || 'Father',
          linkStatus: l.status || 'active',
          createdAt: l.created_at,
        };
      });

      return NextResponse.json({ links: result });
    }

    return NextResponse.json({ error: 'Specify either studentId or guardianId.' }, { status: 400 });
  } catch (err) {
    // FIX #5: Added try/catch
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch links.' },
      { status: 500 }
    );
  }
}

/* ══════════════════════════════════════════════════════════════════
   POST Handler — Link Guardian to Student
   ══════════════════════════════════════════════════════════════════ */
export async function POST(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
    }

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'parents') && !hasModulePermission(context.member, 'students')) {
      return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
    }

    const body = await request.json();
    const parsed = LinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid link payload.', issues: parsed.error.issues }, { status: 400 });
    }

    const { guardianId, studentId, relationshipType, isPrimary } = parsed.data;
    const db = await getDb();
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    // Validate both guardian and student belong to this school
    const [{ data: guardian }, { data: student }] = await Promise.all([
      db.from('guardians').select('id, full_name, phone, status, app_blocked').eq('id', guardianId).eq('school_id', context.school.id).maybeSingle(),
      db.from('students').select('id, name_en, admission_number, status').eq('id', studentId).eq('school_id', context.school.id).maybeSingle(),
    ]);

    if (!guardian) {
      return NextResponse.json({ error: 'Guardian not found in this school.' }, { status: 404 });
    }
    if (!student) {
      return NextResponse.json({ error: 'Student not found in this school.' }, { status: 404 });
    }

    // FIX #2: Check guardian status
    if (guardian.status === 'deleted' || guardian.app_blocked === true) {
      return NextResponse.json({ error: 'Cannot link to a deleted or blocked guardian.' }, { status: 400 });
    }

    // FIX #3: Check student status
    const inactiveStatuses = ['transferred', 'withdrawn', 'graduated'];
    if (student.status && inactiveStatuses.includes(student.status.toLowerCase())) {
      return NextResponse.json({ error: `Cannot link to a ${student.status} student.` }, { status: 400 });
    }

    // Check if active relationship already exists
    const { data: existingLink } = await db
      .from('student_guardians')
      .select('id, is_verified, status, is_primary')
      .eq('school_id', context.school.id)
      .eq('guardian_id', guardianId)
      .eq('student_id', studentId)
      .maybeSingle();

    let linkId: string | undefined = existingLink?.id ? String(existingLink.id) : undefined;
    let warnings: string[] = [];

    if (existingLink) {
      // If active and verified, prevent duplicate
      if (existingLink.is_verified === true && existingLink.status === 'active') {
        return NextResponse.json(
          { error: `Student "${student.name_en}" is already linked to Guardian "${guardian.full_name}".` },
          { status: 409 }
        );
      }

      // Reactivate inactive/deleted link
      const { error: reactivateErr } = await db
        .from('student_guardians')
        .update({
          relationship_type: relationshipType,
          is_primary: isPrimary,
          is_verified: true,
          status: 'active',
          verified_by: context.userId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingLink.id)
        .eq('school_id', context.school.id);

      if (reactivateErr) {
        return NextResponse.json({ error: reactivateErr.message }, { status: 400 });
      }
    } else {
      // FIX #1: Handle primary guardian uniqueness
      if (isPrimary) {
        // Check if student already has a primary guardian
        const { data: existingPrimary } = await db
          .from('student_guardians')
          .select('id, guardian_id')
          .eq('school_id', context.school.id)
          .eq('student_id', studentId)
          .eq('is_primary', true)
          .eq('status', 'active')
          .limit(1)
          .maybeSingle();

        if (existingPrimary) {
          // Demote existing primary to non-primary
          await db
            .from('student_guardians')
            .update({ is_primary: false, updated_at: new Date().toISOString() })
            .eq('id', existingPrimary.id)
            .eq('school_id', context.school.id);
          
          warnings.push(`Previous primary guardian has been demoted to non-primary.`);
        }
      }

      // Create new link
      // FIX #11: Added created_at
      const { data: link, error: linkErr } = await db
        .from('student_guardians')
        .insert({
          school_id: context.school.id,
          guardian_id: guardianId,
          student_id: studentId,
          relationship_type: relationshipType,
          is_primary: isPrimary,
          is_verified: true,
          status: 'active',
          verified_by: context.userId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (linkErr) {
        return NextResponse.json({ error: linkErr.message }, { status: 400 });
      }
      linkId = link?.id ? String(link.id) : undefined;
    }

    // Ensure the guardian profile is marked active & verified
    await db
      .from('guardians')
      .update({
        is_verified: true,
        status: 'active',
        access_state: 'ACTIVE',
        updated_at: new Date().toISOString(),
      })
      .eq('id', guardianId)
      .eq('school_id', context.school.id);

    // FIX #8: Audit log with record_id
    await db.from('audit_logs').insert({
      school_id: context.school.id,
      user_id: context.userId,
      action: 'GUARDIAN_STUDENT_LINKED',
      table_name: 'student_guardians',
      record_id: linkId,
      new_values: {
        guardianId,
        studentId,
        guardianName: guardian.full_name,
        studentName: student.name_en,
        relationshipType,
        isPrimary,
      },
      created_at: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      message: `Linked ${student.name_en} to ${guardian.full_name}.`,
      linkId,
      warnings: warnings.length > 0 ? warnings : undefined,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Linking failed.' },
      { status: 500 }
    );
  }
}

/* ══════════════════════════════════════════════════════════════════
   DELETE Handler — Unlink Guardian from Student (Soft Delete)
   ══════════════════════════════════════════════════════════════════ */
export async function DELETE(request: Request) {
  try {
    const authResult = await getSchoolContext();
    if (authResult.status !== 'ok') {
      return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
    }

    const { context } = authResult;
    if (!hasModulePermission(context.member, 'parents') && !hasModulePermission(context.member, 'students')) {
      return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
    }

    const body = await request.json();
    const parsed = UnlinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid unlink payload.', issues: parsed.error.issues }, { status: 400 });
    }

    const { guardianId, studentId } = parsed.data;
    const db = await getDb();
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    // FIX #6: Soft delete instead of hard delete
    const { data: link, error: updateErr } = await db
      .from('student_guardians')
      .update({
        status: 'inactive',
        is_verified: false,
        updated_at: new Date().toISOString(),
      })
      .eq('school_id', context.school.id)
      .eq('guardian_id', guardianId)
      .eq('student_id', studentId)
      .select('id')
      .single();

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 400 });
    }

    // FIX #8: Audit log with record_id
    await db.from('audit_logs').insert({
      school_id: context.school.id,
      user_id: context.userId,
      action: 'GUARDIAN_STUDENT_UNLINKED',
      table_name: 'student_guardians',
      record_id: link?.id,
      new_values: { guardianId, studentId },
      created_at: new Date().toISOString(),
    });

    return NextResponse.json({ 
      success: true, 
      message: 'Student unlinked from guardian.',
      linkId: link?.id 
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unlinking failed.' },
      { status: 500 }
    );
  }
}