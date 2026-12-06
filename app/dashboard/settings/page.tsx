'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { useToast } from '@/components/providers/toast-provider';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileText,
  Globe,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Palette,
  Phone,
  Printer,
  QrCode,
  Save,
  School,
  Settings2,
  Shield,
  ShieldAlert,
  Stamp,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES
   ══════════════════════════════════════════════════════════════════ */

type TabKey = 'branding' | 'modules' | 'academic' | 'pdf_theme' | 'security' | 'danger';

interface SchoolForm {
  name_en: string;
  name_ur: string;
  mobile_number: string;
  email: string;
  address: string;
  district: string;
  tehsil: string;
  province: string;
  principal_name: string;
  bise_peira_number: string;
  school_code: string;
  website: string;
  facebook: string;
  whatsapp: string;
  default_language: string;
  timezone: string;
  // Module toggles
  fees_enabled: boolean;
  transport_enabled: boolean;
  library_enabled: boolean;
  online_classes_enabled: boolean;
  payroll_enabled: boolean;
  leave_requests_enabled: boolean;
  communication_enabled: boolean;
  profile_edit_enabled: boolean;
  // Academic
  current_session: string;
  grading_scale: string;
  pass_percentage: number;
  late_threshold_minutes: number;
  invoice_prefix: string;
  // ═══════════════════════════════════════════════════════════════
  // PDF & Print Theme Fields (NEW)
  // ═══════════════════════════════════════════════════════════════
  pdf_primary_color: string;
  pdf_secondary_color: string;
  pdf_header_style: 'simple' | 'bordered' | 'background';
  pdf_logo_position: 'left' | 'center' | 'right';
  pdf_font_family: 'helvetica' | 'times' | 'courier' | 'dejavu';
  pdf_show_qr: boolean;
  pdf_show_watermark: boolean;
  pdf_watermark_text: string;
  pdf_show_urdu: boolean;
  pdf_show_principal_signature: boolean;
  pdf_show_school_seal: boolean;
  pdf_footer_text: string;
  pdf_verification_url: string;
}

interface PasswordForm {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/* ══════════════════════════════════════════════════════════════════
   CONSTANTS
   ══════════════════════════════════════════════════════════════════ */

const PROVINCES = [
  'Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan',
  'Gilgit-Baltistan', 'Azad Jammu & Kashmir', 'Islamabad Capital Territory',
];

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'ur', label: 'Urdu' },
  { value: 'en-ur', label: 'English + Urdu (Bilingual)' },
];

const TIMEZONES = [
  'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'UTC',
];

const GRADING_SCALES = [
  { value: 'standard', label: 'Standard (A+/A/B/C/D/F)' },
  { value: 'percentage', label: 'Percentage Only' },
  { value: 'gpa', label: 'GPA (4.0 Scale)' },
  { value: 'custom', label: 'Custom' },
];

const SESSIONS = Array.from({ length: 10 }, (_, i) => {
  const year = new Date().getFullYear() - i;
  return `${year}-${year + 1}`;
});

const MODULES: Array<{ key: keyof SchoolForm; label: string; icon: React.ComponentType<{ className?: string }>; description: string }> = [
  { key: 'fees_enabled', label: 'Fees & Billing', icon: FileText, description: 'Fee vouchers, payments, and reminders' },
  { key: 'transport_enabled', label: 'Transport', icon: Globe, description: 'Routes, vehicles, and tracking' },
  { key: 'library_enabled', label: 'Library', icon: BookOpen, description: 'Book issues and returns' },
  { key: 'online_classes_enabled', label: 'Online Classes', icon: Users, description: 'Live sessions and recordings' },
  { key: 'payroll_enabled', label: 'Payroll', icon: FileText, description: 'Salary slips and attendance sync' },
  { key: 'leave_requests_enabled', label: 'Leave Requests', icon: Calendar, description: 'Student/teacher leave management' },
  { key: 'communication_enabled', label: 'Communication', icon: Phone, description: 'SMS, email, and notifications' },
  { key: 'profile_edit_enabled', label: 'Profile Editing', icon: Users, description: 'Allow students to edit profiles' },
];

// PDF Theme Presets
const PDF_PRESETS = [
  {
    name: 'Classic Teal',
    primary: '#0f766e',
    secondary: '#0f172a',
  },
  {
    name: 'Royal Blue',
    primary: '#1e40af',
    secondary: '#1e293b',
  },
  {
    name: 'Maroon Red',
    primary: '#991b1b',
    secondary: '#450a0a',
  },
  {
    name: 'Forest Green',
    primary: '#166534',
    secondary: '#14532d',
  },
  {
    name: 'Purple Elite',
    primary: '#6b21a8',
    secondary: '#3b0764',
  },
];

const HEADER_STYLES = [
  { value: 'simple', label: 'Simple (Text Only)', icon: FileText },
  { value: 'bordered', label: 'Bordered (With Lines)', icon: Settings2 },
  { value: 'background', label: 'With Background Color', icon: Palette },
];

const LOGO_POSITIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

const FONT_FAMILIES = [
  { value: 'helvetica', label: 'Helvetica (Clean, Modern)' },
  { value: 'times', label: 'Times New Roman (Formal)' },
  { value: 'courier', label: 'Courier (Monospace)' },
  { value: 'dejavu', label: 'DejaVu (Supports Urdu)' },
];

/* ══════════════════════════════════════════════════════════════════
   UTILITIES
   ══════════════════════════════════════════════════════════════════ */

async function compressLogo(file: File): Promise<File> {
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') return file;
  if (file.size <= 500 * 1024) return file;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const maxSize = 800;
    let { width, height } = bitmap;
    if (width > maxSize || height > maxSize) {
      const ratio = Math.min(maxSize / width, maxSize / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);

    let quality = 0.85;
    let blob: Blob | null = null;
    const mimeTypes = ['image/webp', 'image/jpeg'];
    for (const mime of mimeTypes) {
      for (let i = 0; i < 4; i++) {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
        if (blob && blob.size <= 500 * 1024) break;
        if (!blob || quality <= 0.4) break;
        quality -= 0.15;
      }
      if (blob && blob.size <= 500 * 1024) break;
    }
    if (!blob) return file;
    const ext = mimeTypes[0] === 'image/webp' ? '.webp' : '.jpg';
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + ext, { type: blob.type });
  } finally {
    if (bitmap) bitmap.close();
  }
}

function validatePassword(pw: string): { valid: boolean; message: string } {
  if (pw.length < 8) return { valid: false, message: 'At least 8 characters required.' };
  if (!/[A-Za-z]/.test(pw)) return { valid: false, message: 'Must contain at least one letter.' };
  if (!/[0-9]/.test(pw)) return { valid: false, message: 'Must contain at least one number.' };
  return { valid: true, message: '' };
}

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function SchoolSettingsPage() {
  const router = useRouter();
  const { school, member, entitlements, refreshSchool } = useSchool();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('branding');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Permission guard
  const canManageSettings = useMemo(() => {
    if (!member) return false;
    const role = member.role_name?.toLowerCase() || '';
    return ['school owner', 'principal', 'admin'].includes(role) || entitlements?.isOwner === true;
  }, [member, entitlements]);

  // Form state
  const [form, setForm] = useState<SchoolForm>(() => ({
    name_en: school.name_en || '',
    name_ur: school.name_ur || '',
    mobile_number: school.mobile_number || '',
    email: school.email || '',
    address: school.address || '',
    district: school.district || '',
    tehsil: school.tehsil || '',
    province: school.province || 'Punjab',
    principal_name: school.principal_name || '',
    bise_peira_number: school.bise_peira_number || '',
    school_code: school.school_code || '',
    website: school.website || '',
    facebook: school.facebook || '',
    whatsapp: school.whatsapp || '',
    default_language: school.default_language || 'en',
    timezone: school.timezone || 'Asia/Karachi',
    fees_enabled: school.fees_enabled ?? true,
    transport_enabled: school.transport_enabled ?? false,
    library_enabled: school.library_enabled ?? false,
    online_classes_enabled: school.online_classes_enabled ?? true,
    payroll_enabled: school.payroll_enabled ?? false,
    leave_requests_enabled: school.leave_requests_enabled ?? true,
    communication_enabled: school.communication_enabled ?? true,
    profile_edit_enabled: school.profile_edit_enabled ?? false,
    current_session: school.current_session || SESSIONS[0],
    grading_scale: school.grading_scale || 'standard',
    pass_percentage: school.pass_percentage ?? 40,
    late_threshold_minutes: school.late_threshold_minutes ?? 15,
    invoice_prefix: school.invoice_prefix || 'INV',
    // PDF Theme defaults
    pdf_primary_color: school.pdf_primary_color || '#0f766e',
    pdf_secondary_color: school.pdf_secondary_color || '#0f172a',
    pdf_header_style: school.pdf_header_style || 'bordered',
    pdf_logo_position: school.pdf_logo_position || 'left',
    pdf_font_family: school.pdf_font_family || 'helvetica',
    pdf_show_qr: school.pdf_show_qr ?? true,
    pdf_show_watermark: school.pdf_show_watermark ?? false,
    pdf_watermark_text: school.pdf_watermark_text || 'ORIGINAL',
    pdf_show_urdu: school.pdf_show_urdu ?? false,
    pdf_show_principal_signature: school.pdf_show_principal_signature ?? true,
    pdf_show_school_seal: school.pdf_show_school_seal ?? true,
    pdf_footer_text: school.pdf_footer_text || `This is a computer-generated document. Verify at: ${typeof window !== 'undefined' ? window.location.origin : ''}/verify`,
    pdf_verification_url: school.pdf_verification_url || '',
  }));

  // Sync form if school prop updates
  useEffect(() => {
    if (!hasUnsavedChanges) {
      setForm((prev) => ({
        ...prev,
        name_en: school.name_en || prev.name_en,
        name_ur: school.name_ur || prev.name_ur,
        email: school.email || prev.email,
        mobile_number: school.mobile_number || prev.mobile_number,
      }));
    }
  }, [school.name_en, school.name_ur, school.email, school.mobile_number, hasUnsavedChanges]);

  // Unsaved changes warning
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Logo state
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string>(school.logo_url || '');
  const [logoUrlInput, setLogoUrlInput] = useState<string>(school.logo_url || '');
  const [removeLogo, setRemoveLogo] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [logoError, setLogoError] = useState(false);

  // PDF Theme Uploads
  const [principalSigFile, setPrincipalSigFile] = useState<File | null>(null);
  const [principalSigPreview, setPrincipalSigPreview] = useState<string>(school.principal_signature_url || '');
  const [schoolSealFile, setSchoolSealFile] = useState<File | null>(null);
  const [schoolSealPreview, setSchoolSealPreview] = useState<string>(school.school_seal_url || '');

  // Password state
  const [pwForm, setPwForm] = useState<PasswordForm>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [showPw, setShowPw] = useState({ current: false, new: false, confirm: false });
  const [changingPw, setChangingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: 'Logo too large', description: 'Please choose an image under 10 MB.', variant: 'error' });
      return;
    }
    setCompressing(true);
    setLogoError(false);
    try {
      const compressed = await compressLogo(file);
      if (compressed.size > 500 * 1024) {
        toast({ title: 'Compressed to ' + Math.round(compressed.size / 1024) + ' KB', description: 'Logo auto-compressed for storage saving.', variant: 'success' });
      }
      setLogoFile(compressed);
      setRemoveLogo(false);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setLogoPreview(reader.result);
      };
      reader.readAsDataURL(compressed);
    } catch {
      setLogoFile(file);
      const reader = new FileReader();
      reader.onload = () => { if (typeof reader.result === 'string') setLogoPreview(reader.result); };
      reader.readAsDataURL(file);
    } finally {
      setCompressing(false);
      e.target.value = '';
      setHasUnsavedChanges(true);
    }
  };

  const handleRemoveLogo = () => {
    setLogoFile(null);
    setLogoPreview('');
    setLogoUrlInput('');
    setRemoveLogo(true);
    setHasUnsavedChanges(true);
  };

  const handleLogoUrlChange = (url: string) => {
    setLogoFile(null);
    setRemoveLogo(false);
    setLogoUrlInput(url);
    setLogoPreview(url);
    setHasUnsavedChanges(true);
  };

  // PDF Theme file handlers
  const handleSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: 'Signature too large', description: 'Max 2 MB allowed.', variant: 'error' });
      return;
    }
    setPrincipalSigFile(file);
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') setPrincipalSigPreview(reader.result); };
    reader.readAsDataURL(file);
    setHasUnsavedChanges(true);
  };

  const handleSealUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: 'Seal too large', description: 'Max 2 MB allowed.', variant: 'error' });
      return;
    }
    setSchoolSealFile(file);
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') setSchoolSealPreview(reader.result); };
    reader.readAsDataURL(file);
    setHasUnsavedChanges(true);
  };

  const applyPreset = (preset: typeof PDF_PRESETS[0]) => {
    setForm((prev) => ({
      ...prev,
      pdf_primary_color: preset.primary,
      pdf_secondary_color: preset.secondary,
    }));
    setHasUnsavedChanges(true);
    toast({ title: `Applied "${preset.name}" preset`, variant: 'success' });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (compressing) {
      toast({ title: 'Please wait', description: 'Logo is still compressing...', variant: 'info' });
      return;
    }
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('name_en', form.name_en);
      fd.append('name_ur', form.name_ur);
      fd.append('mobile_number', form.mobile_number);
      fd.append('email', form.email);
      fd.append('address', form.address);
      fd.append('district', form.district);
      fd.append('tehsil', form.tehsil || form.district);
      fd.append('province', form.province);
      fd.append('principal_name', form.principal_name);
      fd.append('bise_peira_number', form.bise_peira_number);
      fd.append('school_code', form.school_code);
      fd.append('website', form.website);
      fd.append('facebook', form.facebook);
      fd.append('whatsapp', form.whatsapp);
      fd.append('default_language', form.default_language);
      fd.append('timezone', form.timezone);
      fd.append('fees_enabled', String(form.fees_enabled));
      fd.append('transport_enabled', String(form.transport_enabled));
      fd.append('library_enabled', String(form.library_enabled));
      fd.append('online_classes_enabled', String(form.online_classes_enabled));
      fd.append('payroll_enabled', String(form.payroll_enabled));
      fd.append('leave_requests_enabled', String(form.leave_requests_enabled));
      fd.append('communication_enabled', String(form.communication_enabled));
      fd.append('profile_edit_enabled', String(form.profile_edit_enabled));
      fd.append('current_session', form.current_session);
      fd.append('grading_scale', form.grading_scale);
      fd.append('pass_percentage', String(form.pass_percentage));
      fd.append('late_threshold_minutes', String(form.late_threshold_minutes));
      fd.append('invoice_prefix', form.invoice_prefix);
      fd.append('remove_logo', removeLogo ? 'true' : 'false');
      
      // PDF Theme fields
      fd.append('pdf_primary_color', form.pdf_primary_color);
      fd.append('pdf_secondary_color', form.pdf_secondary_color);
      fd.append('pdf_header_style', form.pdf_header_style);
      fd.append('pdf_logo_position', form.pdf_logo_position);
      fd.append('pdf_font_family', form.pdf_font_family);
      fd.append('pdf_show_qr', String(form.pdf_show_qr));
      fd.append('pdf_show_watermark', String(form.pdf_show_watermark));
      fd.append('pdf_watermark_text', form.pdf_watermark_text);
      fd.append('pdf_show_urdu', String(form.pdf_show_urdu));
      fd.append('pdf_show_principal_signature', String(form.pdf_show_principal_signature));
      fd.append('pdf_show_school_seal', String(form.pdf_show_school_seal));
      fd.append('pdf_footer_text', form.pdf_footer_text);
      fd.append('pdf_verification_url', form.pdf_verification_url);

      if (logoFile) fd.append('logo_file', logoFile);
      else if (!removeLogo && logoUrlInput.trim()) fd.append('logo_url', logoUrlInput.trim());
      if (principalSigFile) fd.append('principal_signature_file', principalSigFile);
      if (schoolSealFile) fd.append('school_seal_file', schoolSealFile);

      const res = await fetch('/api/school/settings', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({ error: 'Invalid server response' }));

      if (!res.ok) {
        toast({ title: 'Unable to update settings', description: data.error || 'Unknown error', variant: 'error' });
        return;
      }

      const savedLogoUrl = data.school?.logo_url || '';
      setLogoFile(null);
      setPrincipalSigFile(null);
      setSchoolSealFile(null);
      setRemoveLogo(false);
      setLogoPreview(savedLogoUrl);
      setLogoUrlInput(savedLogoUrl);
      setHasUnsavedChanges(false);
      toast({ title: 'School settings updated', variant: 'success' });
      if (refreshSchool) await refreshSchool();
      router.refresh();
    } catch (err) {
      toast({ title: 'Network error', description: err instanceof Error ? err.message : 'Please try again.', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);

    const pwValidation = validatePassword(pwForm.newPassword);
    if (!pwValidation.valid) { setPwError(pwValidation.message); return; }
    if (pwForm.newPassword !== pwForm.confirmPassword) { setPwError('Passwords do not match.'); return; }
    if (pwForm.newPassword === pwForm.currentPassword) { setPwError('New password must be different.'); return; }

    setChangingPw(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword }),
      });
      const data = await res.json().catch(() => ({ error: 'Invalid server response' }));

      if (!res.ok) {
        const msg = data.error || 'Unable to update password.';
        setPwError(msg);
        toast({ title: 'Password update failed', description: msg, variant: 'error' });
        return;
      }

      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast({ title: 'Password updated successfully', variant: 'success' });
    } catch {
      const msg = 'Network error while updating password.';
      setPwError(msg);
      toast({ title: 'Password update failed', description: msg, variant: 'error' });
    } finally {
      setChangingPw(false);
    }
  };

  const updateForm = (key: keyof SchoolForm, value: string | number | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setHasUnsavedChanges(true);
  };

  if (!canManageSettings) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center">
        <ShieldAlert className="h-12 w-12 text-red-500 mb-4" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Access Denied</h2>
        <p className="mt-2 text-sm text-slate-500">Only School Owners, Principals, and Admins can access settings.</p>
      </div>
    );
  }

  const tabs: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'branding', label: 'Branding & Contact', icon: Building2 },
    { key: 'modules', label: 'Modules', icon: Settings2 },
    { key: 'academic', label: 'Academic', icon: School },
    { key: 'pdf_theme', label: 'PDF & Print Themes', icon: Palette },
    { key: 'security', label: 'Security', icon: Shield },
    { key: 'danger', label: 'Danger Zone', icon: AlertTriangle },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">School Settings</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage branding, modules, academic config, PDF themes, and security.
          </p>
        </div>
        {hasUnsavedChanges && (
          <div className="inline-flex items-center gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
            <Clock className="h-3.5 w-3.5" />
            Unsaved changes
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ═══════════════════════════════════════════════════════════════
          TAB 1: BRANDING & CONTACT
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'branding' && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6 text-xs">
          {/* Logo Section */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {logoPreview && !logoError ? (
                  <img
                    src={logoPreview}
                    alt={form.name_en || 'School Logo'}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoError(true)}
                    className="h-16 w-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400">
                    <Building2 className="h-7 w-7" />
                  </div>
                )}
                <div>
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-white">School Logo</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    PNG, JPG, WebP, SVG, GIF · Auto-compressed to under 500 KB
                  </p>
                  {compressing && <p className="text-[11px] text-teal-600 font-semibold mt-1">Compressing image...</p>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white transition-colors">
                  <Upload className="h-3.5 w-3.5" />
                  {logoPreview ? 'Change Logo' : 'Upload Logo'}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" onChange={handleFileChange} className="hidden" />
                </label>
                {logoPreview && (
                  <button type="button" onClick={handleRemoveLogo} className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30">
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                <ImagePlus className="h-3.5 w-3.5" /> Or Paste Logo Image URL (optional)
              </label>
              <input
                type="url"
                value={logoUrlInput}
                onChange={(e) => handleLogoUrlChange(e.target.value)}
                placeholder="https://example.com/school-logo.png"
                className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* School Info Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium">School Name (English) *</label>
              <input required value={form.name_en} onChange={(e) => updateForm('name_en', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">School Name (Urdu)</label>
              <input dir="rtl" value={form.name_ur} onChange={(e) => updateForm('name_ur', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Official Email *</label>
              <input type="email" required value={form.email} onChange={(e) => updateForm('email', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Mobile / Contact Number</label>
              <input value={form.mobile_number} onChange={(e) => updateForm('mobile_number', e.target.value)} placeholder="03XX-XXXXXXX" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Principal Name</label>
              <input value={form.principal_name} onChange={(e) => updateForm('principal_name', e.target.value)} placeholder="Principal / Owner Name" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">BISE / PEIRA / Board Number</label>
              <input value={form.bise_peira_number} onChange={(e) => updateForm('bise_peira_number', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">School Code / Abbreviation</label>
              <input value={form.school_code} onChange={(e) => updateForm('school_code', e.target.value)} placeholder="e.g., BHS" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Website</label>
              <input type="url" value={form.website} onChange={(e) => updateForm('website', e.target.value)} placeholder="https://school.edu.pk" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Facebook Page</label>
              <input value={form.facebook} onChange={(e) => updateForm('facebook', e.target.value)} placeholder="https://facebook.com/..." className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">WhatsApp Number</label>
              <input value={form.whatsapp} onChange={(e) => updateForm('whatsapp', e.target.value)} placeholder="03XX-XXXXXXX" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">District / City</label>
              <input value={form.district} onChange={(e) => updateForm('district', e.target.value)} placeholder="e.g., Sheikhupura" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Tehsil</label>
              <input value={form.tehsil} onChange={(e) => updateForm('tehsil', e.target.value)} placeholder="e.g., Sheikhupura" className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Province *</label>
              <select value={form.province} onChange={(e) => updateForm('province', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                {PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium">Default Language</label>
              <select value={form.default_language} onChange={(e) => updateForm('default_language', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium">Timezone</label>
              <select value={form.timezone} onChange={(e) => updateForm('timezone', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                {TIMEZONES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium">Campus Address</label>
              <textarea rows={2} value={form.address} onChange={(e) => updateForm('address', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving || compressing} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <Save className="h-4 w-4" />
              Save Settings
            </button>
          </div>
        </form>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB 2: MODULES
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'modules' && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6 text-xs">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-1">Module Access Control</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Enable or disable features for your school. Disabled modules will be hidden from all users.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {MODULES.map((mod) => {
              const Icon = mod.icon;
              const enabled = form[mod.key] as boolean;
              return (
                <label key={mod.key} className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors ${enabled ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'}`}>
                  <input type="checkbox" checked={enabled} onChange={(e) => updateForm(mod.key, e.target.checked)} className="mt-0.5 h-4 w-4 accent-teal-600" />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                      <span className="font-semibold text-slate-900 dark:text-white">{mod.label}</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{mod.description}</p>
                  </div>
                </label>
              );
            })}
          </div>
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <Save className="h-4 w-4" />
              Save Module Settings
            </button>
          </div>
        </form>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB 3: ACADEMIC
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'academic' && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6 text-xs">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-1">Academic Configuration</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Set current session, grading rules, and attendance thresholds.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium">Current Academic Session *</label>
              <select value={form.current_session} onChange={(e) => updateForm('current_session', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                {SESSIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium">Grading Scale</label>
              <select value={form.grading_scale} onChange={(e) => updateForm('grading_scale', e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                {GRADING_SCALES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium">Pass Percentage (%)</label>
              <input type="number" min={0} max={100} value={form.pass_percentage} onChange={(e) => updateForm('pass_percentage', Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block font-medium">Late Threshold (minutes)</label>
              <input type="number" min={0} max={60} value={form.late_threshold_minutes} onChange={(e) => updateForm('late_threshold_minutes', Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              <p className="mt-1 text-[10px] text-slate-500">Students arriving after this many minutes are marked "Late"</p>
            </div>
            <div>
              <label className="block font-medium">Invoice / Voucher Prefix</label>
              <input value={form.invoice_prefix} onChange={(e) => updateForm('invoice_prefix', e.target.value)} placeholder="INV" maxLength={5} className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              <p className="mt-1 text-[10px] text-slate-500">e.g., "INV" → INV-2026-0001</p>
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <Save className="h-4 w-4" />
              Save Academic Settings
            </button>
          </div>
        </form>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB 4: PDF & PRINT THEMES (NEW)
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'pdf_theme' && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6 text-xs">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
              <Palette className="h-5 w-5 text-teal-600" />
              PDF & Print Themes
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Customize how your certificates, fee vouchers, ID cards, and reports look. Changes apply to all future PDFs.
            </p>
          </div>

          {/* Color Presets */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Quick Theme Presets</p>
                <p className="text-[10px] text-slate-500">One-click professional color schemes</p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {PDF_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="flex items-center gap-1 mb-1.5">
                    <div className="w-4 h-4 rounded-full border border-slate-300" style={{ backgroundColor: preset.primary }} />
                    <div className="w-4 h-4 rounded-full border border-slate-300" style={{ backgroundColor: preset.secondary }} />
                  </div>
                  <p className="text-[10px] font-medium text-slate-700 dark:text-slate-300 truncate">{preset.name}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Brand Colors */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Palette className="h-4 w-4" />
              Brand Colors
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium">Primary Color</label>
                <p className="text-[10px] text-slate-500 mb-1">Used for headers, borders, and accents</p>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={form.pdf_primary_color}
                    onChange={(e) => updateForm('pdf_primary_color', e.target.value)}
                    className="h-10 w-16 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={form.pdf_primary_color}
                    onChange={(e) => updateForm('pdf_primary_color', e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                    placeholder="#0f766e"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium">Secondary Color</label>
                <p className="text-[10px] text-slate-500 mb-1">Used for text and subtle elements</p>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={form.pdf_secondary_color}
                    onChange={(e) => updateForm('pdf_secondary_color', e.target.value)}
                    className="h-10 w-16 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={form.pdf_secondary_color}
                    onChange={(e) => updateForm('pdf_secondary_color', e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                    placeholder="#0f172a"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Layout Options */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Settings2 className="h-4 w-4" />
              Layout & Style
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-medium">Header Style</label>
                <div className="mt-1 space-y-1">
                  {HEADER_STYLES.map((style) => {
                    const Icon = style.icon;
                    const active = form.pdf_header_style === style.value;
                    return (
                      <button
                        key={style.value}
                        type="button"
                        onClick={() => updateForm('pdf_header_style', style.value)}
                        className={`w-full flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {style.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block font-medium">Logo Position</label>
                <div className="mt-1 space-y-1">
                  {LOGO_POSITIONS.map((pos) => {
                    const active = form.pdf_logo_position === pos.value;
                    return (
                      <button
                        key={pos.value}
                        type="button"
                        onClick={() => updateForm('pdf_logo_position', pos.value)}
                        className={`w-full rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {pos.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block font-medium">Font Family</label>
                <select
                  value={form.pdf_font_family}
                  onChange={(e) => updateForm('pdf_font_family', e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {FONT_FAMILIES.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Content Toggles */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Settings2 className="h-4 w-4" />
              Content & Features
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { key: 'pdf_show_qr' as const, label: 'Show QR Code', desc: 'Verification QR on certificates', icon: QrCode },
                { key: 'pdf_show_watermark' as const, label: 'Show Watermark', desc: 'Background text on PDFs', icon: Eye },
                { key: 'pdf_show_urdu' as const, label: 'Include Urdu Text', desc: 'Bilingual headers', icon: Globe },
                { key: 'pdf_show_principal_signature' as const, label: 'Principal Signature', desc: 'Signature line on certificates', icon: FileText },
                { key: 'pdf_show_school_seal' as const, label: 'School Seal / Stamp', desc: 'Official stamp placeholder', icon: Stamp },
              ].map((toggle) => {
                const Icon = toggle.icon;
                const enabled = form[toggle.key] as boolean;
                return (
                  <label key={toggle.key} className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${enabled ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'}`}>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => updateForm(toggle.key, e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-teal-600"
                    />
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                        <span className="font-semibold text-slate-900 dark:text-white">{toggle.label}</span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{toggle.desc}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            {form.pdf_show_watermark && (
              <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <label className="block font-medium">Watermark Text</label>
                <input
                  value={form.pdf_watermark_text}
                  onChange={(e) => updateForm('pdf_watermark_text', e.target.value)}
                  placeholder="e.g., ORIGINAL, DRAFT, CONFIDENTIAL"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            )}
          </div>

          {/* Signatures & Stamps Upload */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Stamp className="h-4 w-4" />
              Signatures & Official Stamps
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Principal Signature */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                <p className="font-medium text-slate-700 dark:text-slate-300">Principal Signature</p>
                {principalSigPreview ? (
                  <img
                    src={principalSigPreview}
                    alt="Principal Signature"
                    className="h-20 w-full object-contain rounded border border-slate-200 dark:border-slate-700 bg-white"
                  />
                ) : (
                  <div className="h-20 w-full rounded border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-400">
                    <FileText className="h-6 w-6" />
                  </div>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3 w-3" />
                  {principalSigPreview ? 'Change Signature' : 'Upload Signature'}
                  <input type="file" accept="image/png,image/jpeg" onChange={handleSignatureUpload} className="hidden" />
                </label>
                <p className="text-[10px] text-slate-500">PNG/JPG, max 2 MB. Transparent background recommended.</p>
              </div>

              {/* School Seal */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                <p className="font-medium text-slate-700 dark:text-slate-300">School Seal / Stamp</p>
                {schoolSealPreview ? (
                  <img
                    src={schoolSealPreview}
                    alt="School Seal"
                    className="h-20 w-full object-contain rounded border border-slate-200 dark:border-slate-700 bg-white"
                  />
                ) : (
                  <div className="h-20 w-full rounded border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-400">
                    <Stamp className="h-6 w-6" />
                  </div>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white">
                  <Upload className="h-3 w-3" />
                  {schoolSealPreview ? 'Change Seal' : 'Upload Seal'}
                  <input type="file" accept="image/png,image/jpeg" onChange={handleSealUpload} className="hidden" />
                </label>
                <p className="text-[10px] text-slate-500">PNG/JPG, max 2 MB. Circular stamp works best.</p>
              </div>
            </div>
          </div>

          {/* Custom Footer & Verification */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Custom Text & Verification
            </p>
            <div>
              <label className="block font-medium">Footer Note (appears on every PDF)</label>
              <textarea
                rows={2}
                value={form.pdf_footer_text}
                onChange={(e) => updateForm('pdf_footer_text', e.target.value)}
                placeholder="e.g., This is a computer-generated document. Verify at: https://school.com/verify"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-[10px] text-slate-500">Use variables: {'{{school_name}}'}, {'{{date}}'}, {'{{serial}}'}</p>
            </div>
            <div>
              <label className="block font-medium">Verification URL (optional)</label>
              <input
                type="url"
                value={form.pdf_verification_url}
                onChange={(e) => updateForm('pdf_verification_url', e.target.value)}
                placeholder="https://yourschool.com/verify"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-[10px] text-slate-500">QR code will link to this URL for certificate verification</p>
            </div>
          </div>

          {/* Preview Note */}
          <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/60 dark:bg-teal-950/20 p-4 flex items-start gap-3">
            <Printer className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-teal-900 dark:text-teal-200 text-xs">Preview Your Theme</p>
              <p className="text-[11px] text-teal-800 dark:text-teal-300 mt-0.5">
                After saving, generate any certificate or fee voucher to see your new theme in action. Changes apply to all future PDFs immediately.
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <Save className="h-4 w-4" />
              Save PDF Theme Settings
            </button>
          </div>
        </form>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB 5: SECURITY (Password)
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'security' && (
        <form onSubmit={handlePasswordChange} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-400">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Account Security & Change Password</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Update the login password for <span className="font-semibold text-slate-700 dark:text-slate-200">{member?.email || 'your account'}</span>.
                </p>
              </div>
            </div>
          </div>

          {pwError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
              {pwError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(['current', 'new', 'confirm'] as const).map((type) => (
              <div key={type}>
                <label className="block font-medium">
                  {type === 'current' ? 'Current Password' : type === 'new' ? 'New Password' : 'Confirm New Password'} *
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPw[type] ? 'text' : 'password'}
                    required
                    autoComplete={type === 'current' ? 'current-password' : 'new-password'}
                    value={pwForm[`${type}Password` as keyof PasswordForm]}
                    onChange={(e) => {
                      setPwForm((prev) => ({ ...prev, [`${type}Password`]: e.target.value }));
                      if (pwError) setPwError(null);
                    }}
                    placeholder={type === 'current' ? 'Enter current password' : 'Min 8 characters'}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 pr-9 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((prev) => ({ ...prev, [type]: !prev[type] }))}
                    aria-label={showPw[type] ? 'Hide' : 'Show'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showPw[type] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Use at least 8 characters with a mix of letters and numbers.
            </p>
            <button type="submit" disabled={changingPw} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-800 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {changingPw ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
              Update Password
            </button>
          </div>
        </form>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          TAB 6: DANGER ZONE
          ═══════════════════════════════════════════════════════════════ */}
      {activeTab === 'danger' && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 p-6 space-y-6 text-xs">
          <div>
            <h2 className="font-display text-base font-bold text-red-700 dark:text-red-400 mb-1">Danger Zone</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Irreversible actions. Proceed with caution.</p>
          </div>
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Transfer Ownership</p>
                <p className="text-[11px] text-slate-500">Transfer school ownership to another admin. This action cannot be undone.</p>
              </div>
              <button type="button" onClick={() => toast({ title: 'Contact Super Admin', description: 'Ownership transfer requires Super Admin approval.', variant: 'info' })} className="rounded-lg border border-amber-300 dark:border-amber-800 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30">
                <LogOut className="h-3.5 w-3.5 inline mr-1" />
                Transfer
              </button>
            </div>
            <div className="rounded-xl border border-red-200 dark:border-red-900 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-semibold text-red-700 dark:text-red-400">Delete School Account</p>
                <p className="text-[11px] text-slate-500">Permanently delete this school and all its data. This action CANNOT be undone.</p>
              </div>
              <button type="button" onClick={() => { if (confirm('Are you absolutely sure? This will delete ALL data.')) toast({ title: 'Contact Super Admin', description: 'School deletion requires Super Admin approval.', variant: 'info' }); }} className="rounded-lg border border-red-300 dark:border-red-900 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30">
                <Trash2 className="h-3.5 w-3.5 inline mr-1" />
                Delete School
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}