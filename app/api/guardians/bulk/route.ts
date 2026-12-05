import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

const BulkActionSchema = z.object({
  ids: z.array(z.string().uuid()).min(1),
  action: z.enum(['verify', 'delete', 'block', 'unblock']),
});

export async function POST(request: Request) {
  const authResult = await getSchoolContext();
  if (authResult.status !== 'ok') {
    return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
  }

  const { context } = authResult;
  if (!hasModulePermission(context.member, 'parents')) {
    return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const parsed = BulkActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid bulk action payload.' }, { status: 400 });
    }

    const { ids, action } = parsed.data;
    const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!db) {
      return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
    }

    const now = new Date().toISOString();
    let updatePayload: Record<string, unknown> = {};

    switch (action) {
      case 'verify':
        updatePayload = { is_verified: true, verified_by: context.userId, updated_at: now };
        break;
      case 'delete':
        updatePayload = { status: 'deleted', app_access_enabled: false, app_blocked: true, updated_at: now };
        break;
      case 'block':
        updatePayload = { app_blocked: true, app_access_enabled: false, app_account_status: 'blocked', updated_at: now };
        break;
      case 'unblock':
        updatePayload = { app_blocked: false, app_access_enabled: true, app_account_status: 'active', updated_at: now };
        break;
    }

    const { error } = await db
      .from('guardians')
      .update(updatePayload)
      .in('id', ids)
      .eq('school_id', context.school.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // If delete, also unlink students
    if (action === 'delete') {
      await db
        .from('student_guardians')
        .update({ status: 'inactive', updated_at: now })
        .in('guardian_id', ids)
        .eq('school_id', context.school.id);
    }

    await db.from('audit_logs').insert({
      school_id: context.school.id,
      user_id: context.userId,
      action: `GUARDIANS_BULK_${action.toUpperCase()}`,
      table_name: 'guardians',
      record_id: ids.join(','),
      new_values: { count: ids.length, action },
      created_at: now,
    });

    return NextResponse.json({ success: true, count: ids.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Bulk action failed.' },
      { status: 500 }
    );
  }
}