import { NextResponse } from 'next/server';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

/* ══════════════════════════════════════════════════════════════════
   CONSTANTS & HELPERS
   ══════════════════════════════════════════════════════════════════ */

// UI mein 10MB limit hai, yahan bhi 10MB rakhte hain
const MAX_LOGO_BYTES = 10 * 1024 * 1024; 
const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
  'image/gif',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Helper: FormData se string nikalna
const getStr = (fd: FormData, key: string, fallback = '') => 
  String(fd.get(key) ?? fallback).trim();

// Helper: FormData se boolean nikalna ("true"/"false" string ko handle karta hai)
const getBool = (fd: FormData, key: string, fallback = false) => 
  fd.get(key) === 'true' ? true : (fd.get(key) === 'false' ? false : fallback);

// Helper: FormData se number nikalna
const getNum = (fd: FormData, key: string, fallback = 0) => {
  const val = Number(fd.get(key));
  return isNaN(val) ? fallback : val;
};

/* ══════════════════════════════════════════════════════════════════
   POST HANDLER
   ══════════════════════════════════════════════════════════════════ */

export async function POST(request: Request) {
  // 1. Authentication & Permission Check
  const authResult = await getSchoolContext();
  if (authResult.status !== 'ok') {
    return NextResponse.json({ error: 'Unauthorized or unapproved school.' }, { status: 403 });
  }

  const { context } = authResult;
  
  // FIX #8: Strict permission check (sirf Admin/Owner/Principal)
  if (!hasModulePermission(context.member, 'settings')) {
    return NextResponse.json({ error: 'Insufficient permissions for School Settings.' }, { status: 403 });
  }

  // FIX: Safe DB initialization (no '!' operator crash)
  const db = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
  if (!db) {
    return NextResponse.json({ error: 'Database connection unavailable.' }, { status: 503 });
  }

  try {
    const formData = await request.formData();

    // 2. Logo Handling
    const logoFile = formData.get('logo_file');
    const removeLogo = getBool(formData, 'remove_logo', false);
    const manualLogoUrl = getStr(formData, 'logo_url');

    let nextLogoUrl: string | null = context.school.logo_url ?? null;

    if (removeLogo) {
      nextLogoUrl = null;
    } else if (logoFile instanceof File && logoFile.size > 0) {
      // Validation: Size
      if (logoFile.size > MAX_LOGO_BYTES) {
        return NextResponse.json({ error: 'Logo image must be 10 MB or smaller.' }, { status: 400 });
      }
      // Validation: Type
      if (logoFile.type && !ALLOWED_IMAGE_TYPES.has(logoFile.type)) {
        return NextResponse.json(
          { error: 'Invalid file type. Please upload PNG, JPG, WebP, GIF, or SVG.' },
          { status: 400 }
        );
      }

      const ext = (logoFile.name.split('.').pop() || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
      const path = `${context.school.id}/logo-${Date.now()}.${ext}`;
      const buffer = Buffer.from(await logoFile.arrayBuffer());

      const { error: uploadErr } = await db.storage.from('school-logos').upload(path, buffer, {
        contentType: logoFile.type || 'image/png',
        upsert: true,
      });

      if (uploadErr) {
        console.error('[Settings] Logo upload error:', uploadErr);
        return NextResponse.json({ error: 'Unable to upload school logo.' }, { status: 400 });
      }

      const { data: pub } = db.storage.from('school-logos').getPublicUrl(path);
      nextLogoUrl = pub.publicUrl;
    } else if (manualLogoUrl) {
      // Validation: Basic URL check
      if (!manualLogoUrl.startsWith('http://') && !manualLogoUrl.startsWith('https://')) {
         return NextResponse.json({ error: 'Invalid logo URL format.' }, { status: 400 });
      }
      nextLogoUrl = manualLogoUrl;
    }

    // 3. Core Data Extraction & Validation
    const nameEn = getStr(formData, 'name_en', context.school.name_en);
    if (!nameEn) {
      return NextResponse.json({ error: 'School Name (English) is required.' }, { status: 400 });
    }

    const email = getStr(formData, 'email', context.school.email);
    if (email && !EMAIL_REGEX.test(email)) {
      return NextResponse.json({ error: 'Invalid email format.' }, { status: 400 });
    }

    const mobileNumber = getStr(formData, 'mobile_number') || null;
    const district = getStr(formData, 'district');
    const tehsil = getStr(formData, 'tehsil') || district || null;

    // 4. Build Update Payload (Includes all new fields from UI)
    const updatePayload: Record<string, any> = {
      // Basic Info
      name_en: nameEn,
      name: nameEn, // Legacy fallback
      school_name: nameEn, // Legacy fallback
      name_ur: getStr(formData, 'name_ur') || null,
      email: email,
      mobile_number: mobileNumber,
      phone: mobileNumber, // Legacy fallback
      address: getStr(formData, 'address') || null,
      district: district || null,
      tehsil: tehsil,
      city: district || tehsil || null,
      province: getStr(formData, 'province') || 'Punjab',
      principal_name: getStr(formData, 'principal_name') || null,
      bise_peira_number: getStr(formData, 'bise_peira_number') || null,
      
      // New: Identity & Social
      school_code: getStr(formData, 'school_code') || null,
      website: getStr(formData, 'website') || null,
      facebook: getStr(formData, 'facebook') || null,
      whatsapp: getStr(formData, 'whatsapp') || null,
      default_language: getStr(formData, 'default_language') || 'en',
      timezone: getStr(formData, 'timezone') || 'Asia/Karachi',

      // New: Module Toggles (Booleans)
      fees_enabled: getBool(formData, 'fees_enabled', true),
      transport_enabled: getBool(formData, 'transport_enabled', false),
      library_enabled: getBool(formData, 'library_enabled', false),
      online_classes_enabled: getBool(formData, 'online_classes_enabled', true),
      payroll_enabled: getBool(formData, 'payroll_enabled', false),
      leave_requests_enabled: getBool(formData, 'leave_requests_enabled', true),
      communication_enabled: getBool(formData, 'communication_enabled', true),
      profile_edit_enabled: getBool(formData, 'profile_edit_enabled', false),

      // New: Academic Settings
      current_session: getStr(formData, 'current_session') || null,
      grading_scale: getStr(formData, 'grading_scale') || 'standard',
      pass_percentage: getNum(formData, 'pass_percentage', 40),
      late_threshold_minutes: getNum(formData, 'late_threshold_minutes', 15),
      invoice_prefix: getStr(formData, 'invoice_prefix') || 'INV',

      // Logo & Meta
      logo_url: nextLogoUrl,
      updated_at: new Date().toISOString(),
    };

    // 5. Database Update
    // Note: Agar DB mein koi naya column (jaise fees_enabled) nahi hai, 
    // toh ye query fail ho sakti hai. User ko niche diya gaya SQL run karna hoga.
    const { data: updatedSchool, error: updateErr } = await db
      .from('schools')
      .update(updatePayload)
      .eq('id', context.school.id)
      .select('*')
      .single();

    if (updateErr || !updatedSchool) {
      console.error('[Settings] DB Update error:', updateErr);
      // Agar column missing error aaye to user ko batayein
      if (updateErr?.message?.includes('does not exist')) {
         return NextResponse.json({ 
            error: 'Database schema needs update. Please run the settings migration SQL.', 
            code: 'COLUMN_MISSING' 
         }, { status: 400 });
      }
      return NextResponse.json({ error: updateErr?.message || 'Unable to update school settings.' }, { status: 400 });
    }

    // 6. Sync School Profile (Optional but good for consistency)
    await db.from('school_profiles').upsert(
      {
        school_id: context.school.id,
        name: nameEn,
        school_name: nameEn,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'school_id' }
    );

    // 7. Audit Logging (Detailed)
    const changesLog: Record<string, any> = {};
    if (updatedSchool.name_en !== context.school.name_en) changesLog.name_en = updatedSchool.name_en;
    if (updatedSchool.logo_url !== context.school.logo_url) changesLog.logo_url = 'updated';
    if (updatedSchool.email !== context.school.email) changesLog.email = updatedSchool.email;
    
    // Modules changes log karna
    const modulesChanged: string[] = [];
    ['fees_enabled', 'transport_enabled', 'library_enabled', 'online_classes_enabled', 'payroll_enabled'].forEach(key => {
        if (updatePayload[key] !== (context.school as any)[key]) modulesChanged.push(key);
    });
    if (modulesChanged.length > 0) changesLog.modules_toggled = modulesChanged;

    await db.from('audit_logs').insert({
      school_id: context.school.id,
      user_id: context.userId,
      action: 'SCHOOL_SETTINGS_UPDATED',
      table_name: 'schools',
      record_id: context.school.id,
      new_values: Object.keys(changesLog).length > 0 ? changesLog : { general: 'settings updated' },
      created_at: new Date().toISOString(),
    });

    return NextResponse.json({ success: true, school: updatedSchool });

  } catch (err) {
    console.error('[Settings] Unhandled error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to save school settings.' },
      { status: 500 }
    );
  }
}