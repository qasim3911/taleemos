'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { DataTable, type TableColumn } from '@/components/dashboard/data-table';
import { useToast } from '@/components/providers/toast-provider';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BookOpen,
  Bus,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Library,
  Package,
  Printer,
  RefreshCw,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   TYPES
   ══════════════════════════════════════════════════════════════════ */

type ReportType =
  | 'students'
  | 'teachers'
  | 'admissions'
  | 'attendance'
  | 'fees'
  | 'payments'
  | 'payroll'
  | 'exams'
  | 'library'
  | 'transport'
  | 'inventory';

type Row = Record<string, unknown>;

interface ReportConfig {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  table: string;
  fallbackTables?: string[];
  columns: string[];
  dateColumn?: string;
  studentColumn?: string;
  classColumn?: string;
  statusColumn?: string;
  amountColumn?: string;
  summaryFields: Array<{ key: string; label: string; type: 'count' | 'sum' | 'avg' | 'distinct' }>;
  chartType?: 'bar' | 'line' | 'pie';
  chartGroupBy?: string;
  chartValue?: string;
  color?: string;
}

interface SummaryStat {
  label: string;
  value: string | number;
  color: string;
  icon?: React.ComponentType<{ className?: string }>;
}

interface ChartPoint {
  name: string;
  value: number;
  [key: string]: unknown;
}

/* ══════════════════════════════════════════════════════════════════
   REPORT CONFIGURATIONS
   ══════════════════════════════════════════════════════════════════ */

const REPORT_CONFIGS: Record<ReportType, ReportConfig> = {
  students: {
    label: 'Students',
    icon: GraduationCap,
    table: 'students',
    columns: ['admission_number', 'name_en', 'class_id', 'section_id', 'status', 'admission_date', 'parent_mobile'],
    dateColumn: 'admission_date',
    classColumn: 'class_id',
    statusColumn: 'status',
    summaryFields: [
      { key: 'id', label: 'Total Students', type: 'count' },
      { key: 'status', label: 'Active', type: 'distinct' },
    ],
    chartType: 'pie',
    chartGroupBy: 'status',
    color: '#0f766e',
  },
  teachers: {
    label: 'Teachers & Staff',
    icon: Users,
    table: 'teachers',
    columns: ['employee_code', 'full_name', 'designation', 'status', 'phone', 'email', 'joining_date'],
    dateColumn: 'joining_date',
    statusColumn: 'status',
    summaryFields: [
      { key: 'id', label: 'Total Staff', type: 'count' },
      { key: 'status', label: 'Active', type: 'distinct' },
    ],
    chartType: 'pie',
    chartGroupBy: 'designation',
    color: '#0284c7',
  },
  admissions: {
    label: 'Admissions',
    icon: CheckCircle2,
    table: 'students',
    columns: ['admission_number', 'name_en', 'class_id', 'admission_date', 'father_name', 'parent_mobile'],
    dateColumn: 'admission_date',
    classColumn: 'class_id',
    summaryFields: [
      { key: 'id', label: 'Total Admissions', type: 'count' },
    ],
    chartType: 'bar',
    chartGroupBy: 'admission_month',
    color: '#16a34a',
  },
  attendance: {
    label: 'Attendance',
    icon: Calendar,
    table: 'student_attendance',
    fallbackTables: ['attendance'],
    columns: ['student_id', 'attendance_date', 'status', 'source', 'check_in_at', 'check_out_at'],
    dateColumn: 'attendance_date',
    statusColumn: 'status',
    summaryFields: [
      { key: 'id', label: 'Total Records', type: 'count' },
      { key: 'status', label: 'Present', type: 'distinct' },
    ],
    chartType: 'bar',
    chartGroupBy: 'status',
    color: '#d97706',
  },
  fees: {
    label: 'Fee Vouchers',
    icon: Wallet,
    table: 'fee_vouchers',
    columns: ['voucher_number', 'student_id', 'billing_month', 'due_date', 'total_amount_pkr', 'paid_amount_pkr', 'status'],
    dateColumn: 'due_date',
    statusColumn: 'status',
    amountColumn: 'total_amount_pkr',
    summaryFields: [
      { key: 'id', label: 'Total Vouchers', type: 'count' },
      { key: 'total_amount_pkr', label: 'Total Billed (PKR)', type: 'sum' },
      { key: 'paid_amount_pkr', label: 'Total Collected (PKR)', type: 'sum' },
    ],
    chartType: 'bar',
    chartGroupBy: 'status',
    color: '#dc2626',
  },
  payments: {
    label: 'Payments',
    icon: CheckCircle2,
    table: 'fee_payments',
    fallbackTables: ['payments'],
    columns: ['receipt_no', 'voucher_id', 'amount_paid', 'payment_method', 'paid_at', 'transaction_ref'],
    dateColumn: 'paid_at',
    amountColumn: 'amount_paid',
    summaryFields: [
      { key: 'id', label: 'Total Payments', type: 'count' },
      { key: 'amount_paid', label: 'Total Collected (PKR)', type: 'sum' },
      { key: 'amount_paid', label: 'Average Payment (PKR)', type: 'avg' },
    ],
    chartType: 'bar',
    chartGroupBy: 'payment_method',
    color: '#16a34a',
  },
  payroll: {
    label: 'Payroll',
    icon: Wallet,
    table: 'salary_slips',
    columns: ['teacher_id', 'payroll_month', 'basic_salary', 'allowances', 'deductions', 'net_salary', 'status'],
    dateColumn: 'payroll_month',
    statusColumn: 'status',
    amountColumn: 'net_salary',
    summaryFields: [
      { key: 'id', label: 'Total Slips', type: 'count' },
      { key: 'net_salary', label: 'Total Disbursed (PKR)', type: 'sum' },
    ],
    chartType: 'line',
    chartGroupBy: 'payroll_month',
    color: '#7c3aed',
  },
  exams: {
    label: 'Examinations',
    icon: BookOpen,
    table: 'exam_marks',
    columns: ['student_id', 'exam_id', 'subject_id', 'total_marks', 'obtained_marks', 'grade', 'exam_date'],
    dateColumn: 'exam_date',
    amountColumn: 'obtained_marks',
    summaryFields: [
      { key: 'id', label: 'Total Marks Records', type: 'count' },
      { key: 'obtained_marks', label: 'Average Marks', type: 'avg' },
    ],
    chartType: 'bar',
    chartGroupBy: 'grade',
    color: '#4f46e5',
  },
  library: {
    label: 'Library',
    icon: Library,
    table: 'library_issues',
    fallbackTables: ['library_books', 'book_issues'],
    columns: ['student_id', 'book_id', 'issue_date', 'due_date', 'return_date', 'status'],
    dateColumn: 'issue_date',
    statusColumn: 'status',
    summaryFields: [
      { key: 'id', label: 'Total Issues', type: 'count' },
    ],
    chartType: 'pie',
    chartGroupBy: 'status',
    color: '#0891b2',
  },
  transport: {
    label: 'Transport',
    icon: Bus,
    table: 'transport_routes',
    fallbackTables: ['routes', 'transport'],
    columns: ['route_name', 'vehicle_number', 'driver_name', 'capacity', 'status', 'monthly_fee_pkr'],
    statusColumn: 'status',
    amountColumn: 'monthly_fee_pkr',
    summaryFields: [
      { key: 'id', label: 'Total Routes', type: 'count' },
      { key: 'monthly_fee_pkr', label: 'Total Fee (PKR)', type: 'sum' },
    ],
    color: '#ea580c',
  },
  inventory: {
    label: 'Inventory',
    icon: Package,
    table: 'inventory_items',
    fallbackTables: ['inventory'],
    columns: ['item_name', 'category', 'quantity', 'unit_price', 'total_value', 'status'],
    statusColumn: 'status',
    amountColumn: 'total_value',
    summaryFields: [
      { key: 'id', label: 'Total Items', type: 'count' },
      { key: 'total_value', label: 'Total Value (PKR)', type: 'sum' },
    ],
    color: '#64748b',
  },
};

/* ══════════════════════════════════════════════════════════════════
   UTILITIES
   ══════════════════════════════════════════════════════════════════ */

const getLocalDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const getLocalMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

const formatDate = (v: unknown): string => {
  if (v == null) return '—';
  const s = String(v).trim();
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });
};

const formatCurrency = (v: unknown): string => {
  const n = Number(v || 0);
  if (!Number.isFinite(n)) return 'PKR 0';
  return `PKR ${n.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
};

const formatNumber = (v: unknown, decimals = 0): string => {
  const n = Number(v || 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-PK', { maximumFractionDigits: decimals });
};

const extractDate = (row: Row, dateColumn?: string): string => {
  if (!dateColumn) return '';
  const v = row[dateColumn];
  if (!v) return '';
  const s = String(v);
  // Handle various formats
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return '';
};

const extractMonth = (dateStr: string): string => dateStr.slice(0, 7);

/* ══════════════════════════════════════════════════════════════════
   SUMMARY CARD COMPONENT
   ══════════════════════════════════════════════════════════════════ */

function SummaryCard({ stat }: { stat: SummaryStat }) {
  const Icon = stat.icon;
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{stat.label}</p>
          <p className={`mt-1.5 font-mono-tabular text-lg font-bold ${stat.color}`}>
            {stat.value}
          </p>
        </div>
        {Icon && (
          <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2">
            <Icon className="h-4 w-4 text-slate-600 dark:text-slate-300" />
          </div>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════
   CHART COMPONENTS
   ══════════════════════════════════════════════════════════════════ */

const CHART_COLORS = ['#0f766e', '#0284c7', '#d97706', '#4f46e5', '#16a34a', '#dc2626', '#7c3aed', '#0891b2', '#ea580c', '#64748b'];

function ReportChart({ type, data, color }: { type: 'bar' | 'line' | 'pie'; data: ChartPoint[]; color: string }) {
  if (data.length === 0) {
    return (
      <div className="flex h-[240px] items-center justify-center text-xs text-slate-400">
        No data available for chart.
      </div>
    );
  }

  if (type === 'pie') {
    return (
      <ResponsiveContainer width="100%" height={240}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" outerRadius={84} label>
            {data.map((_, idx) => (
              <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (type === 'line') {
    return (
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
          <XAxis dataKey="name" fontSize={11} />
          <YAxis fontSize={11} />
          <Tooltip />
          <Line type="monotone" dataKey="value" stroke={color} strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.15} />
        <XAxis dataKey="name" fontSize={11} />
        <YAxis fontSize={11} />
        <Tooltip />
        <Bar dataKey="value" fill={color} radius={[6, 6, 0, 0]}>
          {data.map((_, idx) => (
            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ══════════════════════════════════════════════════════════════════
   MAIN PAGE COMPONENT
   ══════════════════════════════════════════════════════════════════ */

export default function ReportsAnalyticsPage() {
  const { school } = useSchool();
  const { toast } = useToast();

  const [reportType, setReportType] = useState<ReportType>('students');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [classes, setClasses] = useState<Array<{ id: string; name: string }>>([]);

  const config = REPORT_CONFIGS[reportType];

  /* ── Load classes for filter ── */
  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    supabase
      .from('classes')
      .select('id, name')
      .eq('school_id', school.id)
      .order('name')
      .then(({ data }: { data: Array<{ id: string; name: string }> | null }) => {
        if (data) setClasses(data as Array<{ id: string; name: string }>);
      });
  }, [school.id]);

  /* ── Load report data ── */
  // ✅ FIX: Pehle server pe dateColumn / created_at se filter + order kar raha tha.
  // Agar wo column table me hai hi nahi (exam_date, issue_date, created_at) to poori query fail ho jati thi.
  // Ab server se sirf school_id se data laate hain, date/status/class ka filter browser me lagate hain.
  // Is se koi bhi column missing ho to bhi page khulega, error nahi aayega.
  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRows([]);
    setPage(1);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError('Supabase client not configured.');
      setLoading(false);
      return;
    }

    try {
      // Try primary table first, then fallbacks
      const tablesToTry = [config.table, ...(config.fallbackTables || [])];
      let data: Row[] = [];
      let lastError: string | null = null;

      for (const table of tablesToTry) {
        // ✅ FIX: Sirf school_id se filter - koi dateColumn / status / created_at ka order nahi.
        // Kuch tables me school_id bhi nahi hota, to us case me baghair filter ke try karo.
        let result: Row[] | null = null;
        let err: { message: string } | null = null;

        const attempt1 = await supabase.from(table).select('*').eq('school_id', school.id).limit(1000);
        if (attempt1.error) {
          // Agar school_id column hi nahi hai to dobara baghair school_id ke try karo
          if (attempt1.error.message.includes('school_id') && attempt1.error.message.includes('does not exist')) {
            const attempt2 = await supabase.from(table).select('*').limit(1000);
            result = (attempt2.data as Row[] | null) ?? null;
            err = attempt2.error;
          } else {
            err = attempt1.error;
          }
        } else {
          result = (attempt1.data as Row[] | null) ?? null;
        }

        if (err) {
          lastError = err.message;
          // Table missing? Try next
          if (err.message.includes('Could not find the table') || err.message.includes('PGRST205')) {
            continue;
          }
          // Column missing wala error aaye to bhi next fallback try karo, poora fail mat karo
          if (err.message.includes('does not exist') || err.message.includes('column')) {
            continue;
          }
          // Other error — break
          break;
        }

        if (result && result.length > 0) {
          data = result as Row[];
          break;
        }
        // Agar is table me 0 rows hain to bhi usko hi final mano, fallback pe mat jao
        // taake khaali table pe bhi "Unable to load" na aaye
        if (result) {
          data = [];
          break;
        }
      }

      // ✅ FIX: Date / Status / Class ka filter ab browser me - yahan koi column missing ho to row skip nahi hogi, bas filter ignore hoga
      let filtered = [...data];
      if (dateFrom || dateTo) {
        filtered = filtered.filter((row) => {
          // Pehle config wala dateColumn try karo, phir common wale
          const candidates = [config.dateColumn, 'created_at', 'issue_date', 'exam_date', 'admission_date', 'attendance_date', 'due_date', 'paid_at', 'joining_date', 'payroll_month'].filter(Boolean) as string[];
          let d = '';
          for (const c of candidates) {
            const v = extractDate(row, c);
            if (v) { d = v; break; }
          }
          if (!d) return true; // date hi nahi hai to row ko mat chhupao
          if (dateFrom && d < dateFrom) return false;
          if (dateTo && d > dateTo) return false;
          return true;
        });
      }
      if (statusFilter && config.statusColumn) {
        filtered = filtered.filter((row) => String(row[config.statusColumn!] ?? '') === statusFilter);
      }
      if (classFilter && config.classColumn) {
        filtered = filtered.filter((row) => String(row[config.classColumn!] ?? '') === classFilter);
      }

      if (filtered.length === 0 && data.length === 0 && lastError) {
        // Sirf tabhi error dikhao jab data hi nahi aaya aur error bhi hai
        // Warna khaali table ko normal khaali report samjho
        const isRealError = lastError && !lastError.includes('Could not find the table') && !lastError.includes('PGRST205');
        if (isRealError && tablesToTry.length === 1) {
          setError(`Unable to load ${config.label}: ${lastError}`);
        } else {
          setRows([]);
        }
      } else {
        setRows(filtered);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [reportType, dateFrom, dateTo, statusFilter, classFilter, school.id, config]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  /* ── Compute summary stats ── */
  const summaryStats: SummaryStat[] = useMemo(() => {
    if (rows.length === 0) return [];

    const stats: SummaryStat[] = [];

    for (const field of config.summaryFields) {
      if (field.type === 'count') {
        stats.push({
          label: field.label,
          value: formatNumber(rows.length),
          color: 'text-slate-900 dark:text-white',
          icon: config.icon,
        });
      } else if (field.type === 'sum' && field.key) {
        const sum = rows.reduce((acc, r) => acc + Number(r[field.key] || 0), 0);
        stats.push({
          label: field.label,
          value: formatCurrency(sum),
          color: 'text-emerald-700 dark:text-emerald-400',
          icon: Wallet,
        });
      } else if (field.type === 'avg' && field.key) {
        const sum = rows.reduce((acc, r) => acc + Number(r[field.key] || 0), 0);
        const avg = rows.length > 0 ? sum / rows.length : 0;
        stats.push({
          label: field.label,
          value: formatCurrency(avg),
          color: 'text-sky-700 dark:text-sky-400',
          icon: Wallet,
        });
      } else if (field.type === 'distinct' && field.key) {
        // Count distinct values (e.g., active students)
        const distinct = new Set(rows.map((r) => String(r[field.key] || '')).filter(Boolean));
        stats.push({
          label: field.label,
          value: formatNumber(distinct.size),
          color: 'text-slate-900 dark:text-white',
          icon: CheckCircle2,
        });
      }
    }

    return stats;
  }, [rows, config]);

  /* ── Compute chart data ── */
  const chartData: ChartPoint[] = useMemo(() => {
    if (!config.chartType || !config.chartGroupBy || rows.length === 0) return [];

    const grouped = new Map<string, number>();

    if (config.chartType === 'pie' || config.chartType === 'bar') {
      // Group by categorical field
      for (const row of rows) {
        const key = String(row[config.chartGroupBy] || 'Unknown');
        grouped.set(key, (grouped.get(key) || 0) + 1);
      }
    } else if (config.chartType === 'line' && config.dateColumn) {
      // Group by month
      for (const row of rows) {
        const date = extractDate(row, config.dateColumn);
        const month = extractMonth(date);
        if (month) {
          const value = config.chartValue ? Number(row[config.chartValue] || 0) : 1;
          grouped.set(month, (grouped.get(month) || 0) + value);
        }
      }
    }

    return Array.from(grouped.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 12); // Top 12 for readability
  }, [rows, config]);

  /* ── Compute table columns ── */
  const columns: TableColumn<Row>[] = useMemo(() => {
    return config.columns.map((key) => ({
      key,
      header: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      render: (r: Row) => {
        const v = r[key];
        if (v == null) return <span className="text-slate-400">—</span>;

        // Format dates
        if (key.includes('date') || key.includes('at')) {
          return <span className="font-mono-tabular">{formatDate(v)}</span>;
        }

        // Format currency
        if (key.includes('_pkr') || key.includes('amount') || key.includes('salary') || key.includes('fee')) {
          return <span className="font-mono-tabular">{formatCurrency(v)}</span>;
        }

        // Format status with badge
        if (key === 'status') {
          const status = String(v).toLowerCase();
          const color =
            status === 'active' || status === 'paid' || status === 'present'
              ? 'text-emerald-700 dark:text-emerald-400'
              : status === 'inactive' || status === 'absent' || status === 'cancelled'
                ? 'text-red-700 dark:text-red-400'
                : status === 'pending' || status === 'partial' || status === 'late'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-700 dark:text-slate-300';
          return <span className={`font-semibold capitalize ${color}`}>{status}</span>;
        }

        return <span className="font-mono-tabular">{String(v)}</span>;
      },
      exportValue: (r: Row) => String(r[key] ?? ''),
    }));
  }, [config]);

  /* ── Pagination ── */
  const paginatedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, page, pageSize]);

  const totalPages = Math.ceil(rows.length / pageSize);

  /* ── Export functions ── */
  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });

    // Header
    doc.setFontSize(16);
    doc.text(school.name_en || 'School', 14, 16);
    doc.setFontSize(12);
    doc.text(`${config.label} Report`, 14, 24);

    // Metadata
    doc.setFontSize(9);
    let y = 32;
    if (dateFrom || dateTo) {
      doc.text(`Period: ${dateFrom || 'Start'} to ${dateTo || 'End'}`, 14, y);
      y += 5;
    }
    doc.text(`Generated: ${formatDate(new Date().toISOString())}`, 14, y);
    y += 5;
    doc.text(`Total Records: ${rows.length}`, 14, y);
    y += 8;

    // Summary stats
    if (summaryStats.length > 0) {
      doc.setFontSize(10);
      doc.text('Summary:', 14, y);
      y += 5;
      for (const stat of summaryStats) {
        doc.text(`${stat.label}: ${stat.value}`, 14, y);
        y += 4;
      }
      y += 4;
    }

    // Table
    autoTable(doc, {
      startY: y,
      head: [config.columns.map((c) => c.replace(/_/g, ' ').toUpperCase())],
      body: rows.map((r) =>
        config.columns.map((c) => {
          const v = r[c];
          if (c.includes('date') || c.includes('at')) return formatDate(v);
          if (c.includes('_pkr') || c.includes('amount')) return formatCurrency(v);
          return String(v ?? '—');
        })
      ),
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [15, 118, 110], textColor: 255 },
      alternateRowStyles: { fillColor: [245, 245, 245] },
    });

    doc.save(`${config.label.toLowerCase().replace(/\s+/g, '-')}-report-${getLocalDate()}.pdf`);
    toast({ title: 'PDF exported', variant: 'success' });
  };

  const exportCsv = () => {
    const headers = config.columns.map((c) => c.replace(/_/g, ' ').toUpperCase());
    const csvRows = rows.map((r) =>
      config.columns.map((c) => {
        const v = r[c];
        const s = String(v ?? '');
        // Escape quotes and wrap in quotes if needed
        return s.includes(',') || s.includes('"') || s.includes('\n')
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      }).join(',')
    );

    const csv = [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${config.label.toLowerCase().replace(/\s+/g, '-')}-report-${getLocalDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: 'CSV exported', variant: 'success' });
  };

  const exportExcel = () => {
    // Excel export (TSV format, opens in Excel)
    const headers = config.columns.map((c) => c.replace(/_/g, ' ').toUpperCase());
    const tsvRows = rows.map((r) =>
      config.columns.map((c) => String(r[c] ?? '')).join('\t')
    );

    const tsv = [headers.join('\t'), ...tsvRows].join('\n');
    const blob = new Blob([tsv], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${config.label.toLowerCase().replace(/\s+/g, '-')}-report-${getLocalDate()}.xls`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: 'Excel exported', variant: 'success' });
  };

  const handlePrint = () => {
    window.print();
  };

  /* ── Unique statuses for filter ── */
  const uniqueStatuses = useMemo(() => {
    if (!config.statusColumn) return [];
    const statuses = new Set(rows.map((r) => String(r[config.statusColumn!] || '')).filter(Boolean));
    return Array.from(statuses).sort();
  }, [rows, config]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Reports & Analytics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Comprehensive reports across all school modules with filters, charts, and exports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadReport()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      {/* Report Type Selector */}
      <div className="flex flex-wrap gap-2">
        {(Object.entries(REPORT_CONFIGS) as Array<[ReportType, ReportConfig]>).map(([key, cfg]) => {
          const Icon = cfg.icon;
          const active = reportType === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setReportType(key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {cfg.label}
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">From:</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">To:</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          />
        </div>

        {config.classColumn && classes.length > 0 && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Class:</label>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="">All Classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        {config.statusColumn && uniqueStatuses.length > 0 && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Status:</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              {uniqueStatuses.map((s) => (
                <option key={s} value={s} className="capitalize">{s}</option>
              ))}
            </select>
          </div>
        )}

        {(dateFrom || dateTo || classFilter || statusFilter) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom('');
              setDateTo('');
              setClassFilter('');
              setStatusFilter('');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Clear Filters
          </button>
        )}
      </div>

      {/* Error UI */}
      {error && (
        <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-display text-sm font-bold text-red-950 dark:text-red-100">
                Unable to load report
              </p>
              <p className="mt-1 text-xs text-red-900 dark:text-red-200">{error}</p>
              <button
                type="button"
                onClick={() => void loadReport()}
                className="mt-2 rounded-lg bg-red-700 hover:bg-red-800 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Summary Cards */}
      {summaryStats.length > 0 && !loading && !error && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {summaryStats.map((stat, idx) => (
            <SummaryCard key={idx} stat={stat} />
          ))}
        </div>
      )}

      {/* Chart */}
      {chartData.length > 0 && !loading && !error && config.chartType && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
            {config.label} Distribution
          </h2>
          <ReportChart type={config.chartType} data={chartData} color={config.color || '#0f766e'} />
        </div>
      )}

      {/* Data Table */}
      {!error && (
        <DataTable
          title={config.label}
          subtitle={`${rows.length} record(s) found${rows.length >= 1000 ? ' (showing first 1000)' : ''}`}
          rows={paginatedRows}
          columns={columns}
          loading={loading}
          getRowKey={(r) => String(r.id || '')}
          getSearchText={(r) => config.columns.map((c) => String(r[c] ?? '')).join(' ')}
          exportFileName={`${config.label.toLowerCase().replace(/\s+/g, '-')}-report`}
          primaryAction={
            rows.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={exportPdf}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 hover:bg-red-800 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={exportExcel}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
              </div>
            ) : null
          }
        />
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Page {page} of {totalPages} · {rows.length} total records
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}