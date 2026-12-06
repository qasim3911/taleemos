import { NextResponse } from 'next/server';
import { getSchoolContext, hasModulePermission } from '@/lib/auth/school-context';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';

/* ══════════════════════════════════════════════════════════════════
   CONSTANTS & HELPERS
   ══════════════════════════════════════════════════════════════════ */

// File size limits
const MAX_LOGO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_SEAL_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
  'image/gif',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// FIX #4: Color validation
const HEX_COLOR_REGEX = /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/;
const VALID_HEADER_STYLES = ['simple', 'bordered', 'background'];
const VALID_LOGO_POSITIONS = ['left', 'center', 'right'];
const VALID_FONT_FAMILIES = ['helvetica', 'times', 'courier', 'dejavu'];

// Helpers
const getStr = (fd: FormData, key: string, fallback = '') => 
  String(fd.get(key) ?? fallback).trim();

const getBool = (fd: FormData, key: string, fallback = false) => 
  fd.get(key) === 'true' ? true : (fd.get(key) === 'false' ? false : fallback);

const getNum = (fd: FormData, key: string, fallback = 0) => {
  const val = Number(fd.get(key));
  return isNaN(val) ? fallback : val;
};

// FIX #9: Helper that returns null for empty strings
const getStrOrNull = (fd: FormData, key: string): string | null => {
  const val = String(fd.get(key) ?? '').trim();
  return val || null;
};

// FIX #7: Graceful column missing handler
async function updateWithGracefulFallback(
  db: any,
  table: string,
  payload: Record<string, any>,
  schoolId: string
): Promise<{ data: any; error: any; droppedColumns: string[] }> {
  const droppedColumns: string[] = [];
  let currentPayload = { ...payload };
  
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await db
      .from(table)
      .update(currentPayload)
      .eq('id', schoolId)
      .select('*')
      .single();
    
    if (!error) {
      return { data, error: null, droppedColumns };
    }
    
    // Check if error is due to missing column
    const match = /column "([^"]+)" of relation/.exec(error.message || '');
    if (match && match[1]) {
      const col = match[1];
      if (col in currentPayload) {
        droppedColumns.push(col);
        delete currentPayload[col];
        continue;
      }
    }
    
    return { data: null, error, droppedColumns };
  }
  
  return { data: null, error: { message: 'Too many missing columns' }, droppedColumns };
}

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
  
  if (!hasModulePermission(context.member, 'settings')) {
    return NextResponse.json({ error: 'Insufficient permissions for School Settings.' }, { status: 403 });
  }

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
    const oldLogoUrl = context.school.logo_url;

    if (removeLogo) {
      nextLogoUrl = null;
    } else if (logoFile instanceof File && logoFile.size > 0) {
      if (logoFile.size > MAX_LOGO_BYTES) {
        return NextResponse.json({ error: 'Logo image must be 10 MB or smaller.' }, { status: 400 });
      }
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
      if (!manualLogoUrl.startsWith('http://') && !manualLogoUrl.startsWith('https://')) {
         return NextResponse.json({ error: 'Invalid logo URL format.' }, { status: 400 });
      }
      nextLogoUrl = manualLogoUrl;
    }

    // FIX #2: Principal Signature Upload
    const principalSigFile = formData.get('principal_signature_file');
    let nextPrincipalSigUrl: string | null = context.school.principal_signature_url ?? null;
    const oldPrincipalSigUrl = context.school.principal_signature_url;

    if (principalSigFile instanceof File && principalSigFile.size > 0) {
      if (principalSigFile.size > MAX_SIGNATURE_BYTES) {
        return NextResponse.json({ error: 'Signature must be under 2 MB.' }, { status: 400 });
      }
      if (principalSigFile.type && !ALLOWED_IMAGE_TYPES.has(principalSigFile.type)) {
        return NextResponse.json({ error: 'Invalid signature file type.' }, { status: 400 });
      }

      const ext = (principalSigFile.name.split('.').pop() || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
      const path = `${context.school.id}/principal-signature-${Date.now()}.${ext}`;
      const buffer = Buffer.from(await principalSigFile.arrayBuffer());

      const { error: uploadErr } = await db.storage.from('school-logos').upload(path, buffer, {
        contentType: principalSigFile.type || 'image/png',
        upsert: true,
      });

      if (uploadErr) {
        console.error('[Settings] Signature upload error:', uploadErr);
        return NextResponse.json({ error: 'Unable to upload principal signature.' }, { status: 400 });
      }

      const { data: pub } = db.storage.from('school-logos').getPublicUrl(path);
      nextPrincipalSigUrl = pub.publicUrl;
    }

    // FIX #3: School Seal Upload
    const schoolSealFile = formData.get('school_seal_file');
    let nextSchoolSealUrl: string | null = context.school.school_seal_url ?? null;
    const oldSchoolSealUrl = context.school.school_seal_url;

    if (schoolSealFile instanceof File && schoolSealFile.size > 0) {
      if (schoolSealFile.size > MAX_SEAL_BYTES) {
        return NextResponse.json({ error: 'Seal must be under 2 MB.' }, { status: 400 });
      }
      if (schoolSealFile.type && !ALLOWED_IMAGE_TYPES.has(schoolSealFile.type)) {
        return NextResponse.json({ error: 'Invalid seal file type.' }, { status: 400 });
      }

      const ext = (schoolSealFile.name.split('.').pop() || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
      const path = `${context.school.id}/school-seal-${Date.now()}.${ext}`;
      const buffer = Buffer.from(await schoolSealFile.arrayBuffer());

      const { error: uploadErr } = await db.storage.from('school-logos').upload(path, buffer, {
        contentType: schoolSealFile.type || 'image/png',
        upsert: true,
      });

      if (uploadErr) {
        console.error('[Settings] Seal upload error:', uploadErr);
        return NextResponse.json({ error: 'Unable to upload school seal.' }, { status: 400 });
      }

      const { data: pub } = db.storage.from('school-logos').getPublicUrl(path);
      nextSchoolSealUrl = pub.publicUrl;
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

    // FIX #1: PDF Theme Fields Extraction with Validation
    const pdfPrimaryColor = getStr(formData, 'pdf_primary_color', context.school.pdf_primary_color || '#0f766e');
    const pdfSecondaryColor = getStr(formData, 'pdf_secondary_color', context.school.pdf_secondary_color || '#0f172a');
    const pdfHeaderStyle = getStr(formData, 'pdf_header_style', context.school.pdf_header_style || 'bordered');
    const pdfLogoPosition = getStr(formData, 'pdf_logo_position', context.school.pdf_logo_position || 'left');
    const pdfFontFamily = getStr(formData, 'pdf_font_family', context.school.pdf_font_family || 'helvetica');
    const pdfShowQr = getBool(formData, 'pdf_show_qr', context.school.pdf_show_qr ?? true);
    const pdfShowWatermark = getBool(formData, 'pdf_show_watermark', context.school.pdf_show_watermark ?? false);
    const pdfWatermarkText = getStr(formData, 'pdf_watermark_text', context.school.pdf_watermark_text || 'ORIGINAL');
    const pdfShowUrdu = getBool(formData, 'pdf_show_urdu', context.school.pdf_show_urdu ?? false);
    const pdfShowPrincipalSignature = getBool(formData, 'pdf_show_principal_signature', context.school.pdf_show_principal_signature ?? true);
    const pdfShowSchoolSeal = getBool(formData, 'pdf_show_school_seal', context.school.pdf_show_school_seal ?? true);
    const pdfFooterText = getStr(formData, 'pdf_footer_text', context.school.pdf_footer_text || '');
    const pdfVerificationUrl = getStr(formData, 'pdf_verification_url', context.school.pdf_verification_url || '');

    // Color validation
    if (pdfPrimaryColor && !HEX_COLOR_REGEX.test(pdfPrimaryColor)) {
      return NextResponse.json({ error: 'Invalid primary color format. Use hex format like #0f766e.' }, { status: 400 });
    }
    if (pdfSecondaryColor && !HEX_COLOR_REGEX.test(pdfSecondaryColor)) {
      return NextResponse.json({ error: 'Invalid secondary color format. Use hex format like #0f172a.' }, { status: 400 });
    }

    // Enum validation
    if (pdfHeaderStyle && !VALID_HEADER_STYLES.includes(pdfHeaderStyle)) {
      return NextResponse.json({ error: 'Invalid header style.' }, { status: 400 });
    }
    if (pdfLogoPosition && !VALID_LOGO_POSITIONS.includes(pdfLogoPosition)) {
      return NextResponse.json({ error: 'Invalid logo position.' }, { status: 400 });
    }
    if (pdfFontFamily && !VALID_FONT_FAMILIES.includes(pdfFontFamily)) {
      return NextResponse.json({ error: 'Invalid font family.' }, { status: 400 });
    }

    // 4. Build Update Payload
    const updatePayload: Record<string, any> = {
      // Basic Info
      name_en: nameEn,
      name: nameEn,
      school_name: nameEn,
      name_ur: getStrOrNull(formData, 'name_ur'),
      email: email,
      mobile_number: mobileNumber,
      phone: mobileNumber,
      address: getStrOrNull(formData, 'address'),
      district: district || null,
      tehsil: tehsil,
      city: district || tehsil || null,
      province: getStr(formData, 'province') || 'Punjab',
      principal_name: getStrOrNull(formData, 'principal_name'),
      bise_peira_number: getStrOrNull(formData, 'bise_peira_number'),
      
      // Identity & Social
      school_code: getStrOrNull(formData, 'school_code'),
      website: getStrOrNull(formData, 'website'),
      facebook: getStrOrNull(formData, 'facebook'),
      whatsapp: getStrOrNull(formData, 'whatsapp'),
      default_language: getStr(formData, 'default_language') || 'en',
      timezone: getStr(formData, 'timezone') || 'Asia/Karachi',

      // Module Toggles
      fees_enabled: getBool(formData, 'fees_enabled', true),
      transport_enabled: getBool(formData, 'transport_enabled', false),
      library_enabled: getBool(formData, 'library_enabled', false),
      online_classes_enabled: getBool(formData, 'online_classes_enabled', true),
      payroll_enabled: getBool(formData, 'payroll_enabled', false),
      leave_requests_enabled: getBool(formData, 'leave_requests_enabled', true),
      communication_enabled: getBool(formData, 'communication_enabled', true),
      profile_edit_enabled: getBool(formData, 'profile_edit_enabled', false),

      // Academic Settings
      current_session: getStrOrNull(formData, 'current_session'),
      grading_scale: getStr(formData, 'grading_scale') || 'standard',
      pass_percentage: getNum(formData, 'pass_percentage', 40),
      late_threshold_minutes: getNum(formData, 'late_threshold_minutes', 15),
      invoice_prefix: getStr(formData, 'invoice_prefix') || 'INV',

      // Logo & Signatures
      logo_url: nextLogoUrl,
      principal_signature_url: nextPrincipalSigUrl,
      school_seal_url: nextSchoolSealUrl,

      // PDF Theme Settings
      pdf_primary_color: pdfPrimaryColor,
      pdf_secondary_color: pdfSecondaryColor,
      pdf_header_style: pdfHeaderStyle,
      pdf_logo_position: pdfLogoPosition,
      pdf_font_family: pdfFontFamily,
      pdf_show_qr: pdfShowQr,
      pdf_show_watermark: pdfShowWatermark,
      pdf_watermark_text: pdfWatermarkText,
      pdf_show_urdu: pdfShowUrdu,
      pdf_show_principal_signature: pdfShowPrincipalSignature,
      pdf_show_school_seal: pdfShowSchoolSeal,
      pdf_footer_text: pdfFooterText,
      pdf_verification_url: pdfVerificationUrl,

      // Meta
      updated_at: new Date().toISOString(),
    };

    // 5. Database Update with Graceful Fallback
    const { data: updatedSchool, error: updateErr, droppedColumns } = await updateWithGracefulFallback(
      db,
      'schools',
      updatePayload,
      context.school.id
    );

    if (updateErr || !updatedSchool) {
      console.error('[Settings] DB Update error:', updateErr);
      if (updateErr?.message?.includes('does not exist')) {
         return NextResponse.json({ 
            error: 'Database schema needs update. Please run the settings migration SQL.', 
            code: 'COLUMN_MISSING' 
         }, { status: 400 });
      }
      return NextResponse.json({ error: updateErr?.message || 'Unable to update school settings.' }, { status: 400 });
    }

    // 6. Sync School Profile
    await db.from('school_profiles').upsert(
      {
        school_id: context.school.id,
        name: nameEn,
        school_name: nameEn,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'school_id' }
    );

    // 7. Enhanced Audit Logging
    const changesLog: Record<string, any> = {};
    
    // Basic changes
    if (updatedSchool.name_en !== context.school.name_en) changesLog.name_en = updatedSchool.name_en;
    if (updatedSchool.logo_url !== context.school.logo_url) changesLog.logo_url = 'updated';
    if (updatedSchool.email !== context.school.email) changesLog.email = updatedSchool.email;
    
    // Module changes
    const modulesChanged: string[] = [];
    ['fees_enabled', 'transport_enabled', 'library_enabled', 'online_classes_enabled', 'payroll_enabled'].forEach(key => {
        if (updatePayload[key] !== (context.school as any)[key]) modulesChanged.push(key);
    });
    if (modulesChanged.length > 0) changesLog.modules_toggled = modulesChanged;

    // FIX #5: PDF Theme changes audit
    const pdfChanges: string[] = [];
    ['pdf_primary_color', 'pdf_secondary_color', 'pdf_header_style', 'pdf_logo_position', 'pdf_font_family'].forEach(key => {
      if (updatePayload[key] !== (context.school as any)[key]) pdfChanges.push(key);
    });
    if (pdfChanges.length > 0) changesLog.pdf_theme_updated = pdfChanges;

    // Signature/Seal changes
    if (nextPrincipalSigUrl !== oldPrincipalSigUrl) changesLog.principal_signature = 'updated';
    if (nextSchoolSealUrl !== oldSchoolSealUrl) changesLog.school_seal = 'updated';

    await db.from('audit_logs').insert({
      school_id: context.school.id,
      user_id: context.userId,
      action: 'SCHOOL_SETTINGS_UPDATED',
      table_name: 'schools',
      record_id: context.school.id,
      new_values: Object.keys(changesLog).length > 0 ? changesLog : { general: 'settings updated' },
      created_at: new Date().toISOString(),
    });

    return NextResponse.json({ 
      success: true, 
      school: updatedSchool,
      droppedColumns: droppedColumns.length > 0 ? droppedColumns : undefined
    });

  } catch (err) {
    console.error('[Settings] Unhandled error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to save school settings.' },
      { status: 500 }
    );
  }
}