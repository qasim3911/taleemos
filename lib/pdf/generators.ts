'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';

/* ══════════════════════════════════════════════════════════════════
   TYPES
   ══════════════════════════════════════════════════════════════════ */

interface SchoolBranding {
  nameEn: string;
  nameUr?: string | null;
  address?: string;
  phone?: string;
  city?: string;
  logoUrl?: string | null;
  pdf_primary_color?: string;
  pdf_secondary_color?: string;
  pdf_header_style?: 'simple' | 'bordered' | 'background';
  pdf_logo_position?: 'left' | 'center' | 'right';
  pdf_font_family?: 'helvetica' | 'times' | 'courier' | 'dejavu';
  pdf_show_qr?: boolean;
  pdf_show_watermark?: boolean;
  pdf_watermark_text?: string;
  pdf_show_urdu?: boolean;
  pdf_show_principal_signature?: boolean;
  pdf_show_school_seal?: boolean;
  pdf_footer_text?: string;
  pdf_verification_url?: string;
  principal_signature_url?: string | null;
  school_seal_url?: string | null;
}

interface QRPlacement {
  x: number;
  y: number;
  size: number;
  label?: string;
}

/* ══════════════════════════════════════════════════════════════════
   THEME HELPER: Extract RGB from Hex
   ══════════════════════════════════════════════════════════════════ */

function hexToRgb(hex: string): [number, number, number] {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return [15, 118, 110];
  return [
    parseInt(result[1], 16),
    parseInt(result[2], 16),
    parseInt(result[3], 16),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('');
}

/* ══════════════════════════════════════════════════════════════════
   IMAGE LOADER HELPER
   ══════════════════════════════════════════════════════════════════ */

async function loadImageAsDataUrl(url: string): Promise<{ dataUrl: string; format: 'JPEG' | 'PNG' } | null> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const format: 'JPEG' | 'PNG' = blob.type.includes('png') ? 'PNG' : 'JPEG';
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return null;
    return { dataUrl, format };
  } catch {
    return null;
  }
}

/* ══════════════════════════════════════════════════════════════════
   THEME-AWARE HEADER HELPER (for A4 documents)
   ══════════════════════════════════════════════════════════════════ */

async function addDocumentHeader(
  doc: jsPDF,
  school: SchoolBranding,
  title: string,
  serial?: string
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const headerStyle = school.pdf_header_style || 'bordered';
  const logoPosition = school.pdf_logo_position || 'left';
  const showUrdu = school.pdf_show_urdu ?? false;
  const fontFamily = school.pdf_font_family || 'helvetica';

  if (headerStyle === 'background' || headerStyle === 'bordered') {
    doc.setFillColor(...primaryRgb);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setTextColor(255, 255, 255);
  } else {
    doc.setTextColor(...secondaryRgb);
  }

  let textStartX = 14;
  if (school.logoUrl && logoPosition === 'left') {
    try {
      const logoData = await loadImageAsDataUrl(school.logoUrl);
      if (logoData) {
        doc.addImage(logoData.dataUrl, logoData.format, 4, 4, 20, 20);
        textStartX = 28;
      }
    } catch {}
  }

  doc.setFontSize(16);
  doc.setFont(fontFamily, 'bold');
  const schoolNameX = logoPosition === 'center' ? pageWidth / 2 : textStartX;
  const schoolNameAlign = logoPosition === 'center' ? 'center' : 'left';
  doc.text(school.nameEn || 'School Management Portal', schoolNameX, 13, { align: schoolNameAlign });

  if (showUrdu && school.nameUr) {
    doc.setFontSize(12);
    doc.setFont('dejavu', 'normal');
    doc.text(school.nameUr, schoolNameX, 18, { align: schoolNameAlign });
  }

  doc.setFontSize(9);
  doc.setFont(fontFamily, 'normal');
  const subLine = [school.address, school.city, school.phone].filter(Boolean).join(' · ');
  if (subLine) {
    const subY = showUrdu && school.nameUr ? 23 : 21;
    doc.text(subLine, schoolNameX, subY, { align: schoolNameAlign });
  }

  doc.setTextColor(...secondaryRgb);
  doc.setFontSize(14);
  doc.setFont(fontFamily, 'bold');
  doc.text(title, 14, 40);

  if (serial) {
    doc.setFontSize(9);
    doc.setFont(fontFamily, 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(`Ref: ${serial}`, pageWidth - 14, 40, { align: 'right' });
  }

  if (headerStyle !== 'simple') {
    doc.setDrawColor(226, 232, 240);
    doc.line(14, 44, pageWidth - 14, 44);
  }
}

/* ══════════════════════════════════════════════════════════════════
   WATERMARK HELPER
   ══════════════════════════════════════════════════════════════════ */

function addWatermark(doc: jsPDF, school: SchoolBranding) {
  if (!school.pdf_show_watermark) return;
  const watermarkText = school.pdf_watermark_text || 'ORIGINAL';
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.saveGraphicsState();
  doc.setGState(new (doc as any).GState({ opacity: 0.08 }));
  doc.setFontSize(80);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(150, 150, 150);
  doc.text(watermarkText, pageWidth / 2, pageHeight / 2, { align: 'center', angle: 45 });
  doc.restoreGraphicsState();
}

/* ══════════════════════════════════════════════════════════════════
   QR CODE HELPER
   ══════════════════════════════════════════════════════════════════ */

async function addVerificationQR(
  doc: jsPDF,
  school: SchoolBranding,
  url: string | null | undefined,
  placement: QRPlacement
): Promise<boolean> {
  if (!school.pdf_show_qr || !url) return false;
  try {
    const qrDataUrl = await QRCode.toDataURL(url, {
      margin: 1,
      width: 220,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    doc.addImage(qrDataUrl, 'PNG', placement.x, placement.y, placement.size, placement.size);
    const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
    doc.setDrawColor(...primaryRgb);
    doc.setLineWidth(0.4);
    doc.rect(placement.x - 1, placement.y - 1, placement.size + 2, placement.size + 2);
    if (placement.label !== undefined) {
      const label = placement.label || 'Scan to verify authenticity';
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(6.5);
      doc.setTextColor(71, 85, 105);
      doc.text(label, placement.x + placement.size / 2, placement.y + placement.size + 3, { align: 'center' });
    }
    return true;
  } catch (err) {
    console.warn('[PDF] QR generation failed:', err);
    return false;
  }
}

/* ══════════════════════════════════════════════════════════════════
   SIGNATURE & SEAL HELPERS
   ══════════════════════════════════════════════════════════════════ */

async function addPrincipalSignature(
  doc: jsPDF,
  school: SchoolBranding,
  x: number,
  y: number,
  width: number = 40,
  height: number = 20
) {
  if (!school.pdf_show_principal_signature || !school.principal_signature_url) return;
  try {
    const sigData = await loadImageAsDataUrl(school.principal_signature_url);
    if (sigData) doc.addImage(sigData.dataUrl, sigData.format, x, y, width, height);
  } catch {}
}

async function addSchoolSeal(
  doc: jsPDF,
  school: SchoolBranding,
  x: number,
  y: number,
  size: number = 30
) {
  if (!school.pdf_show_school_seal || !school.school_seal_url) return;
  try {
    const sealData = await loadImageAsDataUrl(school.school_seal_url);
    if (sealData) doc.addImage(sealData.dataUrl, sealData.format, x, y, size, size);
  } catch {}
}

/* ══════════════════════════════════════════════════════════════════
   FOOTER HELPER
   ══════════════════════════════════════════════════════════════════ */

function addCustomFooter(doc: jsPDF, school: SchoolBranding, extraInfo?: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const footerText = school.pdf_footer_text || '';
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  const footerY = pageHeight - 10;
  const centerX = pageWidth / 2;
  if (footerText) {
    const processedText = footerText
      .replace(/\{\{school_name\}\}/g, school.nameEn)
      .replace(/\{\{date\}\}/g, new Date().toLocaleDateString('en-GB'))
      .replace(/\{\{serial\}\}/g, extraInfo || '');
    doc.text(processedText, centerX, footerY, { align: 'center', maxWidth: pageWidth - 28 });
  } else if (extraInfo) {
    doc.text(extraInfo, centerX, footerY, { align: 'center' });
  }
}

/* ══════════════════════════════════════════════════════════════════
   STUDENT ID CARD - PROFESSIONAL (Front + Back)
   ══════════════════════════════════════════════════════════════════ */

export async function generateStudentIdCardPdf(
  school: SchoolBranding,
  student: {
    name_en: string;
    name_ur?: string | null;
    father_name?: string | null;
    admission_no: string;
    roll_no?: string | null;
    student_id?: string | null;
    className?: string;
    sectionName?: string;
    dob?: string | null;
    blood_group?: string | null;
    b_form?: string | null;
    gender?: string | null;
    emergency_contact?: string | null;
    qr_token?: string | null;
    photo_url?: string | null;
    session?: string;
    valid_until?: string;
  }
) {
  // CR80 Standard ID Card Size
  const CARD_W = 86;
  const CARD_H = 54;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [CARD_W, CARD_H] });

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const fontFamily = school.pdf_font_family || 'helvetica';

  // ═══════════════════════════════════════════════════════════════
  // FRONT SIDE
  // ═══════════════════════════════════════════════════════════════

  // 1. White background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, CARD_W, CARD_H, 'F');

  // 2. Header bar with school logo
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, CARD_W, 11, 'F');

  // Load and add school logo
  const logoData = school.logoUrl ? await loadImageAsDataUrl(school.logoUrl) : null;
  if (logoData) {
    doc.addImage(logoData.dataUrl, logoData.format, 2, 1.5, 8, 8);
  }

  // School name (right of logo)
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.setFont(fontFamily, 'bold');
  const schoolNameX = logoData ? 11 : 4;
  doc.text(school.nameEn.slice(0, 32), schoolNameX, 5);
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'normal');
  doc.text('STUDENT IDENTITY CARD', schoolNameX, 9);

  // 3. Student Photo
  const photoX = 3;
  const photoY = 13;
  const photoW = 18;
  const photoH = 22;

  const loadedPhoto = student.photo_url ? await loadImageAsDataUrl(student.photo_url) : null;
  if (loadedPhoto) {
    doc.addImage(loadedPhoto.dataUrl, loadedPhoto.format, photoX, photoY, photoW, photoH);
  } else {
    doc.setDrawColor(200, 200, 200);
    doc.setFillColor(240, 240, 240);
    doc.rect(photoX, photoY, photoW, photoH, 'FD');
    doc.setFontSize(6);
    doc.setTextColor(150, 150, 150);
    doc.text('PHOTO', photoX + photoW / 2, photoY + photoH / 2, { align: 'center' });
  }

  // 4. Student Info (right of photo)
  const infoX = 23;
  let infoY = 15;
  const lineGap = 3.2;

  // Student Name (bold, larger)
  doc.setTextColor(...secondaryRgb);
  doc.setFontSize(8);
  doc.setFont(fontFamily, 'bold');
  doc.text(student.name_en.slice(0, 28), infoX, infoY);
  infoY += lineGap + 1;

  // Father Name
  if (student.father_name) {
    doc.setFontSize(5.5);
    doc.setFont(fontFamily, 'normal');
    doc.setTextColor(80, 80, 80);
    doc.text(`S/D/O: ${student.father_name.slice(0, 30)}`, infoX, infoY);
    infoY += lineGap;
  }

  // Admission No + Student ID
  doc.setFontSize(5.5);
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Adm No: ${student.admission_no}`, infoX, infoY);
  infoY += lineGap;

  // Class + Section
  doc.text(`Class: ${student.className || 'N/A'}${student.sectionName ? ` (${student.sectionName})` : ''}`, infoX, infoY);
  infoY += lineGap;

  // Roll No
  doc.text(`Roll No: ${student.roll_no || '—'}`, infoX, infoY);
  infoY += lineGap;

  // B-Form
  doc.text(`B-Form: ${student.b_form || '—'}`, infoX, infoY);
  infoY += lineGap;

  // Blood Group (highlighted)
  if (student.blood_group && student.blood_group !== 'Unknown') {
    doc.setFillColor(254, 226, 226);
    doc.setDrawColor(220, 38, 38);
    doc.roundedRect(infoX, infoY - 1.5, 18, 3.5, 0.5, 0.5, 'FD');
    doc.setFontSize(5);
    doc.setFont(fontFamily, 'bold');
    doc.setTextColor(185, 28, 28);
    doc.text(`Blood: ${student.blood_group}`, infoX + 1, infoY + 0.5);
    infoY += 4;
  } else {
    doc.text(`Blood: ${student.blood_group || '—'}`, infoX, infoY);
    infoY += lineGap;
  }

  // DOB
  doc.setFontSize(5.5);
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`DOB: ${student.dob || '—'}`, infoX, infoY);
  infoY += lineGap;

  // Gender
  doc.text(`Gender: ${student.gender || '—'}`, infoX, infoY);

  // 5. QR Code (Attendance Scan URL)
  if (school.pdf_show_qr !== false) {
    const qrToken = student.qr_token || student.student_id || student.admission_no;
    const studentId = student.student_id || student.admission_no;
    const appUrl = typeof window !== 'undefined'
      ? window.location.origin
      : (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000');
    const scanUrl = `${appUrl}/attendance/scan?token=${encodeURIComponent(qrToken)}&student_id=${encodeURIComponent(studentId)}`;

    const qrX = 64;
    const qrY = 13;
    const qrSize = 19;

    try {
      const qrDataUrl = await QRCode.toDataURL(scanUrl, {
        margin: 1,
        width: 120,
        errorCorrectionLevel: 'H',
        color: {
          dark: rgbToHex(secondaryRgb),
          light: '#ffffff',
        },
      });
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

      // QR border
      doc.setDrawColor(...primaryRgb);
      doc.setLineWidth(0.3);
      doc.rect(qrX - 0.5, qrY - 0.5, qrSize + 1, qrSize + 1);

      // Label
      doc.setFontSize(4);
      doc.setTextColor(71, 85, 105);
      doc.setFont(fontFamily, 'italic');
      doc.text('Scan for Attendance', qrX + qrSize / 2, qrY + qrSize + 2.5, { align: 'center' });
    } catch (err) {
      console.warn('[PDF] QR generation failed:', err);
      doc.setDrawColor(200, 200, 200);
      doc.rect(qrX, qrY, qrSize, qrSize);
      doc.setFontSize(4);
      doc.setTextColor(71, 85, 105);
      doc.text('QR Error', qrX + qrSize / 2, qrY + qrSize / 2, { align: 'center' });
    }
  }

  // 6. Front Footer bar
  doc.setFillColor(...primaryRgb);
  doc.rect(0, CARD_H - 5, CARD_W, 5, 'F');
  doc.setFontSize(4.5);
  doc.setTextColor(255, 255, 255);
  doc.setFont(fontFamily, 'bold');
  doc.text('Scan QR at School Gate for IN/OUT Attendance', CARD_W / 2, CARD_H - 2, { align: 'center' });

  // ═══════════════════════════════════════════════════════════════
  // BACK SIDE
  // ═══════════════════════════════════════════════════════════════

  doc.addPage([CARD_W, CARD_H], 'landscape');

  // 1. White background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, CARD_W, CARD_H, 'F');

  // 2. Header bar
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, CARD_W, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.setFont(fontFamily, 'bold');
  doc.text('TERMS & CONDITIONS', CARD_W / 2, 5, { align: 'center' });

  // 3. Terms text
  doc.setTextColor(...secondaryRgb);
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'normal');

  const terms = [
    '1. This card is the property of the school.',
    '2. If found, please return to the school office.',
    '3. Misuse of this card will result in disciplinary action.',
    '4. Lost cards must be reported immediately.',
    '5. A fee will be charged for replacement.',
    '6. This card is non-transferable.',
  ];

  let termsY = 11;
  terms.forEach((t) => {
    doc.text(t, 3, termsY);
    termsY += 2.8;
  });

  // 4. Emergency Contact box
  termsY += 1;
  doc.setFillColor(240, 249, 255);
  doc.setDrawColor(...primaryRgb);
  doc.roundedRect(3, termsY, CARD_W - 6, 8, 1, 1, 'FD');

  doc.setFontSize(5);
  doc.setFont(fontFamily, 'bold');
  doc.setTextColor(...secondaryRgb);
  doc.text('Emergency Contact:', 5, termsY + 3);
  doc.setFont(fontFamily, 'normal');
  doc.text(student.father_name ? `${student.father_name} - ${student.emergency_contact || school.phone || '—'}` : (student.emergency_contact || school.phone || '—'), 5, termsY + 6);

  // 5. School Address
  termsY += 10;
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'bold');
  doc.text('School Address:', 3, termsY);
  doc.setFont(fontFamily, 'normal');
  const addressLines = doc.splitTextToSize(school.address || '—', CARD_W - 6);
  doc.text(addressLines, 3, termsY + 3);

  // 6. Principal Signature (left)
  const sigY = CARD_H - 14;
  if (school.pdf_show_principal_signature) {
    doc.setDrawColor(150, 150, 150);
    doc.line(5, sigY + 7, 35, sigY + 7);

    const sigData = school.principal_signature_url ? await loadImageAsDataUrl(school.principal_signature_url) : null;
    if (sigData) {
      doc.addImage(sigData.dataUrl, sigData.format, 10, sigY - 2, 20, 9);
    }

    doc.setFontSize(4.5);
    doc.setFont(fontFamily, 'italic');
    doc.setTextColor(...secondaryRgb);
    doc.text('Principal Signature', 5, sigY + 9.5);
  }

  // 7. School Seal (right)
  if (school.pdf_show_school_seal) {
    const sealX = CARD_W - 22;
    const sealY = sigY - 2;
    const sealData = school.school_seal_url ? await loadImageAsDataUrl(school.school_seal_url) : null;

    if (sealData) {
      doc.addImage(sealData.dataUrl, sealData.format, sealX, sealY, 14, 14);
    } else {
      doc.setDrawColor(150, 150, 150);
      doc.circle(sealX + 7, sealY + 7, 6, 'S');
      doc.setFontSize(4);
      doc.text('SEAL', sealX + 7, sealY + 8, { align: 'center' });
    }
  }

  // 8. Valid Until info
  if (student.valid_until) {
    doc.setFontSize(4.5);
    doc.setFont(fontFamily, 'bold');
    doc.setTextColor(...secondaryRgb);
    doc.text(`Valid Until: ${student.valid_until}`, 5, CARD_H - 6);
  }

  // 9. Back Footer bar
  doc.setFillColor(...primaryRgb);
  doc.rect(0, CARD_H - 5, CARD_W, 5, 'F');
  doc.setFontSize(4.5);
  doc.setTextColor(255, 255, 255);
  doc.setFont(fontFamily, 'bold');
  doc.text(school.nameEn.slice(0, 40), CARD_W / 2, CARD_H - 2, { align: 'center' });

  // ═══════════════════════════════════════════════════════════════
  // SAVE PDF
  // ═══════════════════════════════════════════════════════════════
  const safeName = student.name_en.replace(/[^a-zA-Z0-9]/g, '_');
  doc.save(`ID-Card-${student.admission_no}-${safeName}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   TEACHER ID CARD - PROFESSIONAL (Front + Back)
   ══════════════════════════════════════════════════════════════════ */

export async function generateTeacherIdCardPdf(
  school: SchoolBranding,
  teacher: {
    full_name: string;
    employee_code: string;
    designation?: string | null;
    cnic?: string | null;
    phone?: string | null;
    email?: string | null;
    photo_url?: string | null;
    qr_token?: string | null;
  }
) {
  const CARD_W = 86;
  const CARD_H = 54;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [CARD_W, CARD_H] });

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const fontFamily = school.pdf_font_family || 'helvetica';

  // ═══════════════════════════════════════════════════════════════
  // FRONT SIDE
  // ═══════════════════════════════════════════════════════════════

  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, CARD_W, CARD_H, 'F');

  // Header with logo
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, CARD_W, 11, 'F');

  const logoData = school.logoUrl ? await loadImageAsDataUrl(school.logoUrl) : null;
  if (logoData) {
    doc.addImage(logoData.dataUrl, logoData.format, 2, 1.5, 8, 8);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.setFont(fontFamily, 'bold');
  const schoolNameX = logoData ? 11 : 4;
  doc.text(school.nameEn.slice(0, 32), schoolNameX, 5);
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'normal');
  doc.text('TEACHER / STAFF IDENTITY CARD', schoolNameX, 9);

  // Photo
  const photoX = 3;
  const photoY = 13;
  const photoW = 18;
  const photoH = 22;

  const loadedPhoto = teacher.photo_url ? await loadImageAsDataUrl(teacher.photo_url) : null;
  if (loadedPhoto) {
    doc.addImage(loadedPhoto.dataUrl, loadedPhoto.format, photoX, photoY, photoW, photoH);
  } else {
    doc.setDrawColor(200, 200, 200);
    doc.setFillColor(240, 240, 240);
    doc.rect(photoX, photoY, photoW, photoH, 'FD');
    doc.setFontSize(6);
    doc.setTextColor(150, 150, 150);
    doc.text('PHOTO', photoX + photoW / 2, photoY + photoH / 2, { align: 'center' });
  }

  // Teacher Info
  const infoX = 23;
  let infoY = 15;
  const lineGap = 3.2;

  doc.setTextColor(...secondaryRgb);
  doc.setFontSize(8);
  doc.setFont(fontFamily, 'bold');
  doc.text(teacher.full_name.slice(0, 28), infoX, infoY);
  infoY += lineGap + 1;

  doc.setFontSize(5.5);
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Emp Code: ${teacher.employee_code}`, infoX, infoY);
  infoY += lineGap;
  doc.text(`Designation: ${teacher.designation || '—'}`, infoX, infoY);
  infoY += lineGap;
  doc.text(`CNIC: ${teacher.cnic || '—'}`, infoX, infoY);
  infoY += lineGap;
  doc.text(`Phone: ${teacher.phone || '—'}`, infoX, infoY);
  infoY += lineGap;
  doc.text(`Email: ${teacher.email || '—'}`, infoX, infoY);

  // QR Code
  if (school.pdf_show_qr !== false) {
    const qrToken = teacher.qr_token || teacher.employee_code;
    const qrX = 64;
    const qrY = 13;
    const qrSize = 19;

    try {
      const qrDataUrl = await QRCode.toDataURL(qrToken, {
        margin: 1,
        width: 120,
        errorCorrectionLevel: 'H',
        color: { dark: rgbToHex(secondaryRgb), light: '#ffffff' },
      });
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
      doc.setDrawColor(...primaryRgb);
      doc.setLineWidth(0.3);
      doc.rect(qrX - 0.5, qrY - 0.5, qrSize + 1, qrSize + 1);
      doc.setFontSize(4);
      doc.setTextColor(71, 85, 105);
      doc.setFont(fontFamily, 'italic');
      doc.text('Staff Verification', qrX + qrSize / 2, qrY + qrSize + 2.5, { align: 'center' });
    } catch (err) {
      console.warn('[PDF] QR generation failed:', err);
      doc.setDrawColor(200, 200, 200);
      doc.rect(qrX, qrY, qrSize, qrSize);
    }
  }

  // Footer
  doc.setFillColor(...primaryRgb);
  doc.rect(0, CARD_H - 5, CARD_W, 5, 'F');
  doc.setFontSize(4.5);
  doc.setTextColor(255, 255, 255);
  doc.setFont(fontFamily, 'bold');
  doc.text('Authorized Staff Member', CARD_W / 2, CARD_H - 2, { align: 'center' });

  // ═══════════════════════════════════════════════════════════════
  // BACK SIDE
  // ═══════════════════════════════════════════════════════════════

  doc.addPage([CARD_W, CARD_H], 'landscape');

  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, CARD_W, CARD_H, 'F');

  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, CARD_W, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.setFont(fontFamily, 'bold');
  doc.text('TERMS & CONDITIONS', CARD_W / 2, 5, { align: 'center' });

  doc.setTextColor(...secondaryRgb);
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'normal');

  const terms = [
    '1. This card is the property of the school.',
    '2. Must be worn visibly at all times on campus.',
    '3. Misuse will result in disciplinary action.',
    '4. Report loss immediately to administration.',
    '5. Replacement fee applies for lost cards.',
    '6. Non-transferable to any other person.',
  ];

  let termsY = 11;
  terms.forEach((t) => {
    doc.text(t, 3, termsY);
    termsY += 2.8;
  });

  // Emergency Contact
  termsY += 1;
  doc.setFillColor(240, 249, 255);
  doc.setDrawColor(...primaryRgb);
  doc.roundedRect(3, termsY, CARD_W - 6, 8, 1, 1, 'FD');

  doc.setFontSize(5);
  doc.setFont(fontFamily, 'bold');
  doc.text('Emergency Contact:', 5, termsY + 3);
  doc.setFont(fontFamily, 'normal');
  doc.text(teacher.phone || school.phone || '—', 5, termsY + 6);

  // School Address
  termsY += 10;
  doc.setFontSize(5);
  doc.setFont(fontFamily, 'bold');
  doc.text('School Address:', 3, termsY);
  doc.setFont(fontFamily, 'normal');
  const addressLines = doc.splitTextToSize(school.address || '—', CARD_W - 6);
  doc.text(addressLines, 3, termsY + 3);

  // Principal Signature
  const sigY = CARD_H - 14;
  if (school.pdf_show_principal_signature) {
    doc.setDrawColor(150, 150, 150);
    doc.line(5, sigY + 7, 35, sigY + 7);
    const sigData = school.principal_signature_url ? await loadImageAsDataUrl(school.principal_signature_url) : null;
    if (sigData) {
      doc.addImage(sigData.dataUrl, sigData.format, 10, sigY - 2, 20, 9);
    }
    doc.setFontSize(4.5);
    doc.setFont(fontFamily, 'italic');
    doc.text('Principal Signature', 5, sigY + 9.5);
  }

  // School Seal
  if (school.pdf_show_school_seal) {
    const sealX = CARD_W - 22;
    const sealY = sigY - 2;
    const sealData = school.school_seal_url ? await loadImageAsDataUrl(school.school_seal_url) : null;
    if (sealData) {
      doc.addImage(sealData.dataUrl, sealData.format, sealX, sealY, 14, 14);
    } else {
      doc.setDrawColor(150, 150, 150);
      doc.circle(sealX + 7, sealY + 7, 6, 'S');
      doc.setFontSize(4);
      doc.text('SEAL', sealX + 7, sealY + 8, { align: 'center' });
    }
  }

  // Footer
  doc.setFillColor(...primaryRgb);
  doc.rect(0, CARD_H - 5, CARD_W, 5, 'F');
  doc.setFontSize(4.5);
  doc.setTextColor(255, 255, 255);
  doc.setFont(fontFamily, 'bold');
  doc.text(school.nameEn.slice(0, 40), CARD_W / 2, CARD_H - 2, { align: 'center' });

  doc.save(`ID-Card-Teacher-${teacher.employee_code}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   ADMISSION LETTER
   ══════════════════════════════════════════════════════════════════ */

export async function generateAdmissionLetterPdf(
  school: SchoolBranding,
  student: {
    name_en: string;
    admission_no: string;
    admission_date: string;
    className?: string;
    sectionName?: string;
    b_form?: string | null;
    gender?: string;
    address?: string | null;
    verificationUrl?: string;
  }
) {
  const doc = new jsPDF();
  await addDocumentHeader(doc, school, 'OFFICIAL ADMISSION LETTER', student.admission_no);
  addWatermark(doc, school);

  const fontFamily = school.pdf_font_family || 'helvetica';
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');

  doc.setFontSize(10.5);
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(...secondaryRgb);
  doc.text(`Date: ${student.admission_date}`, 14, 54);
  doc.text(`This is to certify that ${student.name_en} has been formally admitted to ${school.nameEn}.`, 14, 64, { maxWidth: 180 });

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  autoTable(doc, {
    startY: 74,
    head: [['Field', 'Particulars']],
    body: [
      ['Student Name', student.name_en],
      ['Admission Number', student.admission_no],
      ['Assigned Class & Section', `${student.className || '—'} ${student.sectionName ? `(${student.sectionName})` : ''}`],
      ['B-Form / CRC Number', student.b_form || '—'],
      ['Gender', student.gender || '—'],
      ['Admission Date', student.admission_date],
      ['Residential Address', student.address || '—'],
    ],
    theme: 'grid',
    headStyles: { fillColor: primaryRgb },
  });

  const defaultUrl = student.verificationUrl || school.pdf_verification_url || `${typeof window !== 'undefined' ? window.location.origin : ''}/verify/admission/${student.admission_no}`;
  await addVerificationQR(doc, school, defaultUrl, { x: 145, y: 130, size: 30, label: 'Scan to verify admission' });

  if (school.pdf_show_principal_signature) {
    await addPrincipalSignature(doc, school, 14, 165, 40, 15);
    doc.line(14, 185, 72, 185);
    doc.setFontSize(9.5);
    doc.setTextColor(...secondaryRgb);
    doc.text('Principal / Authorized Signatory', 14, 190);
  }

  addCustomFooter(doc, school, student.admission_no);
  doc.save(`Admission-Letter-${student.admission_no}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   FEE VOUCHER
   ══════════════════════════════════════════════════════════════════ */

export function generateFeeVoucherPdf(
  school: SchoolBranding,
  voucher: {
    voucher_no: string;
    studentName: string;
    admissionNo: string;
    className?: string;
    billing_month: string;
    due_date: string;
    gross_amount: number;
    discount_amount: number;
    fine_amount: number;
    net_amount: number;
    paid_amount: number;
    status: string;
  }
) {
  const doc = new jsPDF();
  addDocumentHeader(doc, school, 'MONTHLY FEE CHALLAN / VOUCHER', voucher.voucher_no);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const fontFamily = school.pdf_font_family || 'helvetica';

  autoTable(doc, {
    startY: 52,
    head: [['Student Particulars', 'Details']],
    body: [
      ['Student Name', voucher.studentName],
      ['Admission No', voucher.admissionNo],
      ['Class', voucher.className || '—'],
      ['Billing Month', voucher.billing_month],
      ['Due Date', voucher.due_date],
      ['Status', voucher.status],
    ],
    theme: 'striped',
    headStyles: { fillColor: primaryRgb },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;

  autoTable(doc, {
    startY: finalY + 8,
    head: [['Fee Breakdown', 'Amount (PKR)']],
    body: [
      ['Gross Fee', `PKR ${Number(voucher.gross_amount).toLocaleString()}`],
      ['Discount / Concession', `- PKR ${Number(voucher.discount_amount).toLocaleString()}`],
      ['Late Fine', `PKR ${Number(voucher.fine_amount).toLocaleString()}`],
      ['Net Payable', `PKR ${Number(voucher.net_amount).toLocaleString()}`],
      ['Paid Amount', `PKR ${Number(voucher.paid_amount).toLocaleString()}`],
      ['Balance Due', `PKR ${Math.max(0, Number(voucher.net_amount) - Number(voucher.paid_amount)).toLocaleString()}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: secondaryRgb },
  });

  addCustomFooter(doc, school, voucher.voucher_no);
  doc.save(`Fee-Voucher-${voucher.voucher_no}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   FEE RECEIPT
   ══════════════════════════════════════════════════════════════════ */

export function generateFeeReceiptPdf(
  school: SchoolBranding,
  receipt: {
    receipt_no: string;
    studentName: string;
    admissionNo: string;
    voucherNo: string;
    amount_paid: number;
    payment_method: string;
    transaction_ref?: string | null;
    paid_at: string;
  }
) {
  const doc = new jsPDF();
  addDocumentHeader(doc, school, 'OFFICIAL FEE PAYMENT RECEIPT', receipt.receipt_no);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');

  autoTable(doc, {
    startY: 52,
    head: [['Receipt Information', 'Value']],
    body: [
      ['Receipt Number', receipt.receipt_no],
      ['Voucher Reference', receipt.voucherNo],
      ['Student Name', receipt.studentName],
      ['Admission No', receipt.admissionNo],
      ['Amount Paid', `PKR ${Number(receipt.amount_paid).toLocaleString()}`],
      ['Payment Method', receipt.payment_method],
      ['Transaction Reference', receipt.transaction_ref || 'Cash / Counter'],
      ['Payment Date', new Date(receipt.paid_at).toLocaleString()],
    ],
    theme: 'grid',
    headStyles: { fillColor: primaryRgb },
  });

  addCustomFooter(doc, school, receipt.receipt_no);
  doc.save(`Fee-Receipt-${receipt.receipt_no}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   SALARY SLIP
   ══════════════════════════════════════════════════════════════════ */

export function generateSalarySlipPdf(
  school: SchoolBranding,
  slip: {
    employeeName: string;
    employeeCode: string;
    designation: string;
    payroll_month: string;
    base_salary: number;
    allowances: number;
    bonuses: number;
    deductions: number;
    advance_salary: number;
    absent_days?: number;
    present_days?: number;
    late_days?: number;
    leave_days?: number;
    attendance_deduction: number;
    net_salary: number;
    status: string;
    payment_method?: string | null;
  }
) {
  const doc = new jsPDF();
  addDocumentHeader(doc, school, 'STAFF SALARY SLIP', `${slip.employeeCode}-${slip.payroll_month}`);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');

  const attendanceSummary =
    slip.present_days !== undefined || slip.absent_days !== undefined
      ? `Present: ${slip.present_days ?? 0} · Absent: ${slip.absent_days ?? 0} · Late: ${slip.late_days ?? 0} · Leave: ${slip.leave_days ?? 0}`
      : 'Attendance Synced';

  autoTable(doc, {
    startY: 52,
    head: [['Employee Details', 'Value']],
    body: [
      ['Staff Name', slip.employeeName],
      ['Employee Code', slip.employeeCode],
      ['Designation', slip.designation],
      ['Payroll Month', slip.payroll_month],
      ['Monthly Attendance', attendanceSummary],
      ['Payment Status', `${slip.status}${slip.payment_method ? ` (${slip.payment_method})` : ''}`],
    ],
    theme: 'striped',
    headStyles: { fillColor: primaryRgb },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 108;
  autoTable(doc, {
    startY: finalY + 8,
    head: [['Earnings / Deductions', 'Amount (PKR)']],
    body: [
      ['Base Monthly Salary', `PKR ${Number(slip.base_salary).toLocaleString()}`],
      ['Allowances', `+ PKR ${Number(slip.allowances).toLocaleString()}`],
      ['Bonuses', `+ PKR ${Number(slip.bonuses).toLocaleString()}`],
      ['Standard Deductions', `- PKR ${Number(slip.deductions).toLocaleString()}`],
      ['Advance Salary Adjustment', `- PKR ${Number(slip.advance_salary).toLocaleString()}`],
      [`Attendance Deduction (${slip.absent_days ?? 0} Absent Day${(slip.absent_days ?? 0) === 1 ? '' : 's'})`, `- PKR ${Number(slip.attendance_deduction).toLocaleString()}`],
      ['Net Payable Salary', `PKR ${Number(slip.net_salary).toLocaleString()}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: secondaryRgb },
  });

  addCustomFooter(doc, school, `${slip.employeeCode}-${slip.payroll_month}`);
  doc.save(`Salary-Slip-${slip.employeeCode}-${slip.payroll_month}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   REPORT CARD
   ══════════════════════════════════════════════════════════════════ */

export function generateReportCardPdf(
  school: SchoolBranding,
  report: {
    examName: string;
    studentName: string;
    admissionNo: string;
    className: string;
    position?: string;
    subjects: Array<{
      subjectName: string;
      totalMarks: number;
      obtainedMarks: number;
      grade: string;
      remarks?: string | null;
    }>;
  }
) {
  const doc = new jsPDF();
  addDocumentHeader(doc, school, `EXAMINATION REPORT CARD — ${report.examName}`, report.admissionNo);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');

  const totalMax = report.subjects.reduce((acc, s) => acc + s.totalMarks, 0);
  const totalObt = report.subjects.reduce((acc, s) => acc + s.obtainedMarks, 0);
  const pct = totalMax > 0 ? ((totalObt / totalMax) * 100).toFixed(2) : '0.00';

  autoTable(doc, {
    startY: 50,
    head: [['Student', 'Admission No', 'Class', 'Position', 'Overall %']],
    body: [[report.studentName, report.admissionNo, report.className, report.position || '—', `${pct}%`]],
    theme: 'plain',
    headStyles: { fillColor: [241, 245, 249], textColor: secondaryRgb },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 72;
  autoTable(doc, {
    startY: finalY + 6,
    head: [['Subject', 'Total Marks', 'Obtained Marks', 'Grade', 'Remarks']],
    body: report.subjects.map((s) => [s.subjectName, String(s.totalMarks), String(s.obtainedMarks), s.grade, s.remarks || '—']),
    foot: [['Total', String(totalMax), String(totalObt), `${pct}%`, '']],
    theme: 'grid',
    headStyles: { fillColor: primaryRgb },
    footStyles: { fillColor: secondaryRgb, textColor: [255, 255, 255] },
  });

  addCustomFooter(doc, school, report.admissionNo);
  doc.save(`Report-Card-${report.admissionNo}-${report.examName}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   CERTIFICATE
   ══════════════════════════════════════════════════════════════════ */

export async function generateCertificatePdf(
  school: SchoolBranding,
  cert: {
    certificateType: 'School Leaving' | 'Character' | 'Bonafide' | 'Admission Letter';
    serialNo: string;
    studentName: string;
    fatherName?: string;
    admissionNo: string;
    className: string;
    issuedDate: string;
    validUntil?: string;
    remarks?: string | null;
    verificationUrl?: string;
  }
) {
  const doc = new jsPDF();
  await addDocumentHeader(doc, school, `${cert.certificateType.toUpperCase()} CERTIFICATE`, cert.serialNo);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const fontFamily = school.pdf_font_family || 'helvetica';

  doc.setDrawColor(...primaryRgb);
  doc.setLineWidth(1.2);
  doc.rect(8, 32, 194, 257);
  doc.setLineWidth(0.4);
  doc.rect(10, 34, 190, 253);

  doc.setFontSize(11);
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(...secondaryRgb);
  doc.text(`Date of Issue: ${cert.issuedDate}`, 18, 56);

  if (cert.validUntil) {
    doc.text(`Valid Until: ${cert.validUntil}`, 18, 63);
  }

  let bodyText = '';
  if (cert.certificateType === 'School Leaving') {
    bodyText = `This is to certify that ${cert.studentName}${cert.fatherName ? ` S/O or D/O ${cert.fatherName}` : ''}, bearing Admission No. ${cert.admissionNo}, was a bonafide student of Class ${cert.className} at ${school.nameEn}. All school dues have been cleared and the student is leaving the institution with a satisfactory conduct record.`;
  } else if (cert.certificateType === 'Character') {
    bodyText = `This is to certify that ${cert.studentName}${cert.fatherName ? ` S/O or D/O ${cert.fatherName}` : ''} (Admission No. ${cert.admissionNo}, Class ${cert.className}) bears a good moral character and demonstrated disciplined conduct during their stay at ${school.nameEn}.`;
  } else {
    bodyText = `This is to certify that ${cert.studentName}${cert.fatherName ? ` S/O or D/O ${cert.fatherName}` : ''} (Admission No. ${cert.admissionNo}) is a bonafide regular student currently enrolled in Class ${cert.className} at ${school.nameEn}.`;
  }

  doc.setFontSize(11);
  doc.setTextColor(...secondaryRgb);
  doc.text(bodyText, 18, 80, { maxWidth: 174, lineHeightFactor: 1.6 });

  if (cert.remarks) {
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Remarks: ${cert.remarks}`, 18, 135, { maxWidth: 120 });
  }

  const defaultVerifyUrl = cert.verificationUrl || school.pdf_verification_url || (typeof window !== 'undefined' ? `${window.location.origin}/verify/certificate/${encodeURIComponent(cert.serialNo)}` : '');

  const qrAdded = await addVerificationQR(doc, school, defaultVerifyUrl, { x: 152, y: 140, size: 34, label: 'Scan to verify authenticity' });

  if (qrAdded) {
    doc.setFillColor(...primaryRgb);
    doc.roundedRect(152, 132, 34, 6, 1, 1, 'F');
    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(5.5);
    doc.setTextColor(255, 255, 255);
    doc.text('VERIFIED COPY', 169, 136, { align: 'center' });
  }

  if (school.pdf_show_principal_signature) {
    await addPrincipalSignature(doc, school, 130, 170, 40, 15);
  }
  if (school.pdf_show_school_seal) {
    await addSchoolSeal(doc, school, 95, 165, 30);
  }

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);

  doc.line(18, 200, 80, 200);
  doc.setFont(fontFamily, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...secondaryRgb);
  doc.text('Prepared By', 18, 206);
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Admin / Registrar', 18, 210);

  doc.line(130, 200, 192, 200);
  doc.setFontSize(9);
  doc.setTextColor(...secondaryRgb);
  doc.text('Principal Signature & Stamp', 130, 206);
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${school.nameEn}`, 130, 210);

  addCustomFooter(doc, school, cert.serialNo);
  doc.save(`${cert.certificateType.replace(/\s+/g, '-')}-${cert.serialNo}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   QUESTION PAPER
   ══════════════════════════════════════════════════════════════════ */

export interface PrintablePaperQuestion {
  id: string;
  type: 'mcq' | 'short' | 'long' | 'fill_blank' | 'true_false';
  prompt: string;
  marks: number;
  options?: string[];
  correctAnswer?: string;
}

export interface PrintablePaperSection {
  id: string;
  title: string;
  instructions?: string;
  questions: PrintablePaperQuestion[];
}

export function generateQuestionPaperPdf(
  school: SchoolBranding,
  paper: {
    title: string;
    paper_code?: string | null;
    paper_type?: string;
    className?: string;
    sectionName?: string;
    subjectName?: string;
    examDate?: string | null;
    timeAllowed: string;
    totalMarks: number;
    passingMarks?: number;
    academicSession?: string | null;
    instructions?: string | null;
    showStudentInfoBox?: boolean;
    showAnswerLines?: boolean;
    sections: PrintablePaperSection[];
  },
  options?: { includeAnswerKey?: boolean }
) {
  const isKey = Boolean(options?.includeAnswerKey);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');
  const secondaryRgb = hexToRgb(school.pdf_secondary_color || '#0f172a');
  const fontFamily = school.pdf_font_family || 'helvetica';

  const ensureSpace = (neededMm: number, currentY: number) => {
    if (currentY + neededMm > pageHeight - 16) {
      doc.addPage();
      return 16;
    }
    return currentY;
  };

  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(15);
  doc.text(school.nameEn || 'School Examination Board', pageWidth / 2, 10, { align: 'center' });
  doc.setFont(fontFamily, 'normal');
  doc.setFontSize(8.5);
  const sub = [school.address, school.city, school.phone].filter(Boolean).join(' · ');
  if (sub) {
    doc.text(sub.slice(0, 95), pageWidth / 2, 17, { align: 'center' });
  }

  let y = 32;
  doc.setTextColor(...secondaryRgb);
  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(13);
  const heading = isKey ? `${paper.title} — ANSWER KEY & MARKING SCHEME` : paper.title;
  doc.text(heading, pageWidth / 2, y, { align: 'center' });
  y += 6;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, y, contentWidth, 16, 1.5, 1.5, 'FD');

  doc.setFontSize(8.5);
  doc.setFont(fontFamily, 'bold');
  doc.setTextColor(...secondaryRgb);
  doc.text(`Class: ${paper.className || 'All'}${paper.sectionName ? ` (${paper.sectionName})` : ''}`, marginX + 3, y + 5.5);
  doc.text(`Subject: ${paper.subjectName || 'General'}`, pageWidth / 2, y + 5.5, { align: 'center' });
  doc.text(`Total Marks: ${paper.totalMarks}`, pageWidth - marginX - 3, y + 5.5, { align: 'right' });

  doc.setFont(fontFamily, 'normal');
  doc.text(`Type: ${paper.paper_type || 'Exam'}${paper.paper_code ? ` · Code: ${paper.paper_code}` : ''}`, marginX + 3, y + 12);
  doc.text(`Time Allowed: ${paper.timeAllowed || '—'}`, pageWidth / 2, y + 12, { align: 'center' });
  doc.text(`Date: ${paper.examDate || '____________'}`, pageWidth - marginX - 3, y + 12, { align: 'right' });
  y += 20;

  if (!isKey && paper.showStudentInfoBox !== false) {
    doc.setDrawColor(148, 163, 184);
    doc.rect(marginX, y, contentWidth, 10);
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text('Student Name: ________________________________', marginX + 3, y + 6.5);
    doc.text('Roll No: ______________', marginX + 102, y + 6.5);
    doc.text('Invigilator Sign: __________', pageWidth - marginX - 3, y + 6.5, { align: 'right' });
    y += 14;
  }

  if (!isKey && paper.instructions?.trim()) {
    doc.setFontSize(8.5);
    doc.setFont(fontFamily, 'italic');
    doc.setTextColor(71, 85, 105);
    const instrLines = doc.splitTextToSize(`Instructions: ${paper.instructions.trim()}`, contentWidth);
    doc.text(instrLines, marginX, y);
    y += instrLines.length * 4.2 + 3;
  }

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  let globalQNum = 1;

  for (const sec of paper.sections) {
    const secTotal = sec.questions.reduce((acc, q) => acc + (Number(q.marks) || 0), 0);
    y = ensureSpace(16, y);

    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y - 4, contentWidth, 8, 'F');
    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...primaryRgb);
    doc.text(sec.title, marginX + 2.5, y + 1.2);
    doc.setTextColor(...secondaryRgb);
    doc.setFontSize(8.5);
    doc.text(`[${secTotal} Marks]`, pageWidth - marginX - 2.5, y + 1.2, { align: 'right' });
    y += 7;

    if (sec.instructions?.trim()) {
      doc.setFont(fontFamily, 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      const secNote = doc.splitTextToSize(sec.instructions.trim(), contentWidth - 4);
      doc.text(secNote, marginX + 2, y);
      y += secNote.length * 4 + 2;
    }

    for (const q of sec.questions) {
      const qLabel = `Q${globalQNum++}. `;
      const marksLabel = `[${q.marks} ${Number(q.marks) === 1 ? 'Mark' : 'Marks'}]`;
      const promptLines = doc.splitTextToSize(`${qLabel}${q.prompt}`, contentWidth - 24);
      const approxHeight = promptLines.length * 4.5 + (q.type === 'mcq' ? 12 : 0) + (isKey ? 7 : 0) + (!isKey && paper.showAnswerLines && (q.type === 'short' || q.type === 'long') ? (q.type === 'long' ? 24 : 12) : 0) + 4;

      y = ensureSpace(Math.min(approxHeight, 55), y);

      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...secondaryRgb);
      doc.text(promptLines, marginX + 1, y);

      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(marksLabel, pageWidth - marginX - 1, y, { align: 'right' });

      y += promptLines.length * 4.6 + 1;

      if (q.type === 'mcq' && Array.isArray(q.options) && q.options.length > 0) {
        const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
        const formatted = q.options.map((opt, idx) => `(${optionLetters[idx] || idx + 1}) ${opt || '—'}`).filter(Boolean);
        const maxOptLen = Math.max(...formatted.map((s) => s.length));
        doc.setFont(fontFamily, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(...secondaryRgb);

        if (maxOptLen <= 34 && formatted.length <= 4) {
          for (let i = 0; i < formatted.length; i += 2) {
            y = ensureSpace(6, y);
            doc.text(formatted[i], marginX + 6, y);
            if (formatted[i + 1]) {
              doc.text(formatted[i + 1], marginX + contentWidth / 2 + 2, y);
            }
            y += 5;
          }
        } else {
          for (const optText of formatted) {
            const optLines = doc.splitTextToSize(optText, contentWidth - 10);
            y = ensureSpace(optLines.length * 4.5 + 1, y);
            doc.text(optLines, marginX + 6, y);
            y += optLines.length * 4.5;
          }
        }
      } else if (q.type === 'true_false' && !isKey) {
        doc.setFont(fontFamily, 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);
        doc.text('[   ] True      [   ] False', marginX + 6, y);
        y += 5.5;
      }

      if (isKey && q.correctAnswer?.trim()) {
        y = ensureSpace(7, y);
        doc.setFont(fontFamily, 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...primaryRgb);
        const ansLines = doc.splitTextToSize(`Answer / Key: ${q.correctAnswer.trim()}`, contentWidth - 8);
        doc.text(ansLines, marginX + 6, y);
        y += ansLines.length * 4.3 + 1;
      } else if (!isKey && paper.showAnswerLines && (q.type === 'short' || q.type === 'long')) {
        const lineCount = q.type === 'long' ? 4 : 2;
        doc.setDrawColor(203, 213, 225);
        for (let l = 0; l < lineCount; l++) {
          y = ensureSpace(6, y);
          doc.line(marginX + 6, y + 3, pageWidth - marginX - 2, y + 3);
          y += 5.5;
        }
      }

      y += 2.5;
    }

    y += 3;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${paper.title} · ${school.nameEn}`, marginX, pageHeight - 8);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }

  const safeSlug = paper.title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 45) || 'Question-Paper';
  doc.save(`${safeSlug}${isKey ? '-Answer-Key' : ''}.pdf`);
}

/* ══════════════════════════════════════════════════════════════════
   CLASS RESULT SHEET
   ══════════════════════════════════════════════════════════════════ */

export function generateClassResultSheetPdf(
  school: SchoolBranding,
  sheet: {
    examTitle: string;
    className: string;
    rows: Array<{
      position: string;
      admissionNo: string;
      studentName: string;
      subjectsSummary: string;
      totalMarks: number;
      obtainedMarks: number;
      percentage: number;
      grade: string;
      status: 'Pass' | 'Fail';
    }>;
  }
) {
  const doc = new jsPDF({ orientation: 'landscape' });
  addDocumentHeader(doc, school, `EXAMINATION RESULT SHEET — ${sheet.examTitle}`, sheet.className);
  addWatermark(doc, school);

  const primaryRgb = hexToRgb(school.pdf_primary_color || '#0f766e');

  autoTable(doc, {
    startY: 50,
    head: [['Pos', 'Adm No', 'Student Name', 'Subject Breakdown', 'Total', 'Obtained', '%', 'Grade', 'Result']],
    body: sheet.rows.map((r) => [r.position, r.admissionNo, r.studentName, r.subjectsSummary, String(r.totalMarks), String(r.obtainedMarks), `${r.percentage.toFixed(1)}%`, r.grade, r.status]),
    theme: 'grid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: primaryRgb },
  });

  addCustomFooter(doc, school, sheet.className);
  const safeExam = sheet.examTitle.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'Exam';
  doc.save(`Result-Sheet-${safeExam}.pdf`);
}