import { NextResponse } from 'next/server';
import { getSchoolContext } from '@/lib/auth/school-context';
import { createSupabaseAdminClient } from '@/lib/supabase/server';

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const authResult = await getSchoolContext();
  if (authResult.status !== 'ok') return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });

  const { context } = authResult;
  const db = createSupabaseAdminClient();
  if (!db) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
  }
  const classId = params.id;

  const { data: classData, error: classErr } = await db.from('classes').select('id, name, max_students').eq('id', classId).eq('school_id', context.school.id).single();
  if (classErr || !classData) return NextResponse.json({ error: 'Class not found' }, { status: 404 });

  const { count: currentStudents, error: countErr } = await db.from('students').select('*', { count: 'exact', head: true }).eq('class_id', classId).eq('school_id', context.school.id).eq('status', 'active');
  if (countErr) return NextResponse.json({ error: countErr.message }, { status: 400 });

  const maxStudents = classData.max_students || 40;
  const availableSeats = Math.max(0, maxStudents - (currentStudents || 0));

  return NextResponse.json({
    capacity: {
      class_id: classId,
      class_name: classData.name,
      current_students: currentStudents || 0,
      max_students: maxStudents,
      available_seats: availableSeats,
    },
  });
}