'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSchool } from '@/components/dashboard/school-context-provider';
import { DataTable, type TableColumn } from '@/components/dashboard/data-table';
import { ModalDialog } from '@/components/dashboard/modal-dialog';
import { useToast } from '@/components/providers/toast-provider';
import { generateSalarySlipPdf } from '@/lib/pdf/generators';
import {
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';

interface SalarySlipRow {
  id: string;
  teacher_id: string;
  employeeName: string;
  employeeCode: string;
  designation: string;
  department: string;
  payroll_month: string;
  base_salary: number;
  allowances: number;
  bonuses: number;
  deductions: number;
  advance_salary: number;
  present_days: number;
  absent_days: number;
  late_days: number;
  leave_days: number;
  marked_days: number;
  days_in_month: number;
  per_day_rate: number;
  attendance_deduction: number;
  net_salary: number;
  status: string;
  payment_method: string | null;
  paid_at: string | null;
}

interface PayrollSummary {
  totalStaff: number;
  totalBaseSalary: number;
  totalAttendanceDeduction: number;
  totalNetPayable: number;
  totalPaidAmount: number;
  totalUnpaidAmount: number;
  paidCount: number;
  unpaidCount: number;
}

const EMPTY_SUMMARY: PayrollSummary = {
  totalStaff: 0,
  totalBaseSalary: 0,
  totalAttendanceDeduction: 0,
  totalNetPayable: 0,
  totalPaidAmount: 0,
  totalUnpaidAmount: 0,
  paidCount: 0,
  unpaidCount: 0,
};

// FIX 2: Pakistan time ke hisab se current month - toISOString UTC bug fix
function getCurrentMonthPK() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export default function PayrollPage() {
  const { school } = useSchool();
  const { toast } = useToast();

  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentMonthPK());
  const [statusFilter, setStatusFilter] = useState<'All' | 'Unpaid' | 'Paid'>('All');
  const [slips, setSlips] = useState<SalarySlipRow[]>([]);
  const [daysInMonth, setDaysInMonth] = useState(30);
  const [summary, setSummary] = useState<PayrollSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editSlip, setEditSlip] = useState<SalarySlipRow | null>(null);
  const [adjForm, setAdjForm] = useState({
    allowances: '0',
    bonuses: '0',
    deductions: '0',
    advance_salary: '0',
  });

  const [payModalSlip, setPayModalSlip] = useState<SalarySlipRow | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [savingAction, setSavingAction] = useState(false);

  // FIX 3: Pay All ke liye alag modal + method
  const [payAllModal, setPayAllModal] = useState(false);
  const [payAllMethod, setPayAllMethod] = useState('Cash');

  // FIX 1: Sirf ek hi fetch function - pehle 2 jagah tha
  const fetchPayroll = useCallback(async (month: string) => {
    if (!month) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/payroll?month=${encodeURIComponent(month)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load monthly payroll.');
      }
      setSlips(data.slips ?? []);
      setDaysInMonth(Number(data.daysInMonth || 30));
      setSummary(data.summary ?? EMPTY_SUMMARY);
    } catch (err: any) {
      toast({ title: 'Payroll load error', description: err.message, variant: 'error' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void fetchPayroll(selectedMonth);
  }, [selectedMonth, fetchPayroll]);

  // FIX PRINT: Poore page ka screenshot nahi, sirf saaf Salary Sheet print hogi
  const handlePrintPayroll = () => {
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      toast({ title: 'Popup blocked', description: 'Please allow popups to print payroll.', variant: 'error' });
      return;
    }
    const rowsHtml = filteredSlips.map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${r.employeeName}<br><small>${r.employeeCode} · ${r.designation}</small></td>
        <td style="text-align:center">P:${r.present_days} A:${r.absent_days} L:${r.late_days} Lv:${r.leave_days}</td>
        <td style="text-align:right">${Number(r.base_salary).toLocaleString()}</td>
        <td style="text-align:right;color:red">-${Number(r.attendance_deduction).toLocaleString()}</td>
        <td style="text-align:right">${(Number(r.allowances || 0) + Number(r.bonuses || 0) - Number(r.deductions || 0) - Number(r.advance_salary || 0)).toLocaleString()}</td>
        <td style="text-align:right"><b>${Number(r.net_salary).toLocaleString()}</b></td>
        <td style="text-align:center">${r.status}</td>
        <td style="text-align:center">${r.payment_method || '-'}</td>
      </tr>
    `).join('');

    printWindow.document.write(`
      <html><head><title>Payroll - ${selectedMonth}</title>
      <style>
        body{font-family:Arial,sans-serif;padding:20px;color:#111}
        h2{margin:0} p{margin:4px 0;color:#555;font-size:13px}
        .summary{display:flex;gap:12px;margin:16px 0}
        .box{border:1px solid #ddd;padding:10px;border-radius:8px;flex:1}
        table{width:100%;border-collapse:collapse;font-size:12px}
        th,td{border:1px solid #ddd;padding:7px}
        th{background:#0f766e;color:#fff;text-align:left}
        @media print{ button{display:none} }
      </style></head>
      <body>
        <h2>${school.name_en || 'School Payroll'}</h2>
        <p>Monthly Staff Salary Slips — ${selectedMonth} · Filter: ${statusFilter}</p>
        <div class="summary">
          <div class="box"><b>Gross Base</b><br>PKR ${summary.totalBaseSalary.toLocaleString()}<br><small>${summary.totalStaff} staff</small></div>
          <div class="box"><b>Attendance Deduction</b><br>- PKR ${summary.totalAttendanceDeduction.toLocaleString()}</div>
          <div class="box"><b>Paid</b><br>PKR ${summary.totalPaidAmount.toLocaleString()}<br><small>${summary.paidCount} paid</small></div>
          <div class="box"><b>Unpaid</b><br>PKR ${summary.totalUnpaidAmount.toLocaleString()}<br><small>${summary.unpaidCount} pending</small></div>
        </div>
        <table><thead><tr><th>#</th><th>Staff</th><th>Attendance</th><th>Base</th><th>Absent Cut</th><th>Allow / Ded</th><th>Net Salary</th><th>Status</th><th>Method</th></tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="9" style="text-align:center">No slips found</td></tr>'}</tbody></table>
        <p style="margin-top:20px;font-size:11px">Generated on ${new Date().toLocaleString()} · ${school.name_en || ''}</p>
        <script>window.onload = () => window.print();</script>
      </body></html>
    `);
    printWindow.document.close();
  };

  const handleRecalculateAll = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_month',
          payroll_month: selectedMonth,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Sync failed', description: data.error, variant: 'error' });
        return;
      }
      // FIX 5: fetchPayroll ka error ab chupega nahi, is me try/catch hai
      await fetchPayroll(selectedMonth);
      toast({
        title: 'Monthly salary slips synced from attendance',
        description: `Created: ${data.createdCount ?? 0} · Updated from attendance: ${data.updatedCount ?? 0}`,
        variant: 'success',
      });
    } catch (err: any) {
      toast({ title: 'Sync failed', description: err.message, variant: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveAdjustments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editSlip) return;
    setSavingAction(true);
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_adjustment',
          teacher_id: editSlip.teacher_id,
          payroll_month: editSlip.payroll_month,
          allowances: Math.max(0, Number(adjForm.allowances || 0)),
          bonuses: Math.max(0, Number(adjForm.bonuses || 0)),
          deductions: Math.max(0, Number(adjForm.deductions || 0)),
          advance_salary: Math.max(0, Number(adjForm.advance_salary || 0)),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Unable to update adjustments', description: data.error, variant: 'error' });
        return;
      }
      toast({ title: 'Salary adjustments saved & net salary recalculated', variant: 'success' });
      setEditSlip(null);
      await fetchPayroll(selectedMonth);
    } finally {
      setSavingAction(false);
    }
  };

  const handleMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalSlip) return;
    setSavingAction(true);
    try {
      const res = await fetch('/api/payroll', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_paid',
          slip_id: payModalSlip.id,
          payment_method: paymentMethod,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Payment update failed', description: data.error, variant: 'error' });
        return;
      }
      toast({
        title: 'Salary marked as Paid',
        description: `${payModalSlip.employeeName} · PKR ${Number(payModalSlip.net_salary).toLocaleString()} (${paymentMethod})`,
        variant: 'success',
      });
      setPayModalSlip(null);
      await fetchPayroll(selectedMonth);
    } finally {
      setSavingAction(false);
    }
  };

  const handleMarkUnpaid = async (slip: SalarySlipRow) => {
    setBusyId(slip.id);
    try {
      const res = await fetch('/api/payroll', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_unpaid', slip_id: slip.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Revert failed', description: data.error, variant: 'error' });
        return;
      }
      toast({ title: 'Salary reverted to Unpaid & synced with attendance', variant: 'success' });
      await fetchPayroll(selectedMonth);
    } finally {
      setBusyId(null);
    }
  };

  const handlePayAllUnpaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (summary.unpaidCount === 0) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/payroll', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pay_all_unpaid',
          payroll_month: selectedMonth,
          payment_method: payAllMethod,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Batch payment failed', description: data.error, variant: 'error' });
        return;
      }
      toast({
        title: `Marked ${data.paidCount ?? 0} salary slip(s) as Paid (${payAllMethod})`,
        variant: 'success',
      });
      setPayAllModal(false);
      await fetchPayroll(selectedMonth);
    } finally {
      setSyncing(false);
    }
  };

  const filteredSlips = useMemo(() => {
    if (statusFilter === 'All') return slips;
    return slips.filter((s) => s.status === statusFilter);
  }, [slips, statusFilter]);

  const columns: TableColumn<SalarySlipRow>[] = [
    {
      key: 'staff',
      header: 'Staff Member',
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{r.employeeName}</p>
          <p className="font-mono-tabular text-[11px] text-slate-500">
            {r.employeeCode} · {r.designation}
          </p>
        </div>
      ),
      exportValue: (r) => `${r.employeeCode} ${r.employeeName}`,
    },
    {
      key: 'attendance',
      header: 'Monthly Attendance',
      render: (r) => (
        <div className="space-y-0.5 text-[11px]">
          <div className="flex flex-wrap gap-1.5 font-mono-tabular">
            <span className="rounded bg-emerald-50 dark:bg-emerald-950/50 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              P: {r.present_days}
            </span>
            <span className="rounded bg-red-50 dark:bg-red-950/50 px-1.5 py-0.5 font-semibold text-red-700 dark:text-red-300">
              A: {r.absent_days}
            </span>
            <span className="rounded bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
              L: {r.late_days}
            </span>
            <span className="rounded bg-sky-50 dark:bg-sky-950/50 px-1.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
              Lv: {r.leave_days}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">
            Rate: PKR {Number(r.per_day_rate || 0).toLocaleString()}/day
          </p>
        </div>
      ),
      exportValue: (r) => `P:${r.present_days} A:${r.absent_days} L:${r.late_days} Lv:${r.leave_days}`,
    },
    {
      key: 'base',
      header: 'Base Salary',
      align: 'right',
      render: (r) => (
        <span className="font-mono-tabular text-slate-700 dark:text-slate-300">
          PKR {Number(r.base_salary).toLocaleString()}
        </span>
      ),
      exportValue: (r) => Number(r.base_salary),
    },
    {
      key: 'att_cut',
      header: 'Absent Cut',
      align: 'right',
      render: (r) => (
        <span
          className={`font-mono-tabular font-medium ${
            Number(r.attendance_deduction) > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-400'
          }`}
        >
          {Number(r.attendance_deduction) > 0
            ? `- PKR ${Number(r.attendance_deduction).toLocaleString()}`
            : 'PKR 0'}
        </span>
      ),
      exportValue: (r) => Number(r.attendance_deduction),
    },
    {
      key: 'adj',
      header: 'Allow / Ded',
      align: 'right',
      render: (r) => {
        const extra = Number(r.allowances || 0) + Number(r.bonuses || 0);
        const cut = Number(r.deductions || 0) + Number(r.advance_salary || 0);
        return (
          <div className="font-mono-tabular text-[11px]">
            <p className="text-emerald-700 dark:text-emerald-400">+{extra.toLocaleString()}</p>
            <p className="text-amber-700 dark:text-amber-400">-{cut.toLocaleString()}</p>
          </div>
        );
      },
      exportValue: (r) =>
        Number(r.allowances || 0) + Number(r.bonuses || 0) - Number(r.deductions || 0) - Number(r.advance_salary || 0),
    },
    {
      key: 'net',
      header: 'Net Salary',
      align: 'right',
      render: (r) => (
        <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
          PKR {Number(r.net_salary).toLocaleString()}
        </span>
      ),
      exportValue: (r) => Number(r.net_salary),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
            r.status === 'Paid'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
          }`}
        >
          {r.status === 'Paid' ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
          {r.status}
        </span>
      ),
      exportValue: (r) => r.status,
    },
    {
      key: 'act',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          {/* FIX 4: Paid pe bhi Adjust dikhega, pehle chup jata tha */}
          <button
            type="button"
            onClick={() => {
              setEditSlip(r);
              setAdjForm({
                allowances: String(Number(r.allowances || 0)),
                bonuses: String(Number(r.bonuses || 0)),
                deductions: String(Number(r.deductions || 0)),
                advance_salary: String(Number(r.advance_salary || 0)),
              });
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="h-3 w-3" />
            Adjust
          </button>
          <button
            type="button"
            onClick={() =>
              generateSalarySlipPdf(
                { nameEn: school.name_en, address: school.address, city: school.city, phone: school.phone },
                r
              )
            }
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FileText className="h-3 w-3" />
            Slip PDF
          </button>
          {r.status !== 'Paid' ? (
            <button
              type="button"
              onClick={() => {
                setPaymentMethod('Cash');
                setPayModalSlip(r);
              }}
              className="inline-flex items-center gap-1 rounded bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              <Wallet className="h-3 w-3" />
              Mark Paid
            </button>
          ) : (
            <button
              type="button"
              disabled={busyId === r.id}
              onClick={() => handleMarkUnpaid(r)}
              className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {busyId === r.id ? 'Reverting...' : 'Mark Unpaid'}
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/20 px-4 py-3 text-xs text-teal-900 dark:text-teal-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Automatic Attendance-Driven Monthly Payroll ({selectedMonth})</p>
          <p className="text-[11px] text-teal-700 dark:text-teal-400">
            Monthly salary slips auto-generate for all active staff and recalculate whenever teacher attendance is marked (Absent deduction = Base Salary ÷ {daysInMonth} days per absent day).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => {
              if (!e.target.value) return;
              setLoading(true);
              setSelectedMonth(e.target.value);
            }}
            className="rounded-lg border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono-tabular font-semibold"
          />
          <button
            type="button"
            disabled={syncing}
            onClick={handleRecalculateAll}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Sync Attendance & Slips
          </button>
          {/* FIX PRINT: Naya Print button */}
          <button
            type="button"
            onClick={handlePrintPayroll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Payroll
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500">Gross Base Salary</p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">
            PKR {summary.totalBaseSalary.toLocaleString()}
          </p>
          <p className="text-[10px] text-slate-400">{summary.totalStaff} active staff slips</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-red-600 dark:text-red-400">Attendance Deductions</p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-red-600 dark:text-red-400">
            - PKR {summary.totalAttendanceDeduction.toLocaleString()}
          </p>
          <p className="text-[10px] text-slate-400">Auto-calculated from teacher attendance</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Paid This Month</p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-emerald-700 dark:text-emerald-300">
            PKR {summary.totalPaidAmount.toLocaleString()}
          </p>
          <p className="text-[10px] text-slate-400">{summary.paidCount} paid slip(s)</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Unpaid Payable</p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-amber-700 dark:text-amber-300">
            PKR {summary.totalUnpaidAmount.toLocaleString()}
          </p>
          <p className="text-[10px] text-slate-400">{summary.unpaidCount} pending slip(s)</p>
        </div>
      </div>

      <DataTable
        title={`Monthly Staff Salary Slips — ${selectedMonth}`}
        subtitle="Automatically calculated from staff base salary and monthly teacher attendance records."
        rows={filteredSlips}
        columns={columns}
        loading={loading}
        getRowKey={(r) => r.id}
        getSearchText={(r) => `${r.employeeCode} ${r.employeeName} ${r.designation} ${r.payroll_month}`}
        exportFileName={`staff-payroll-${selectedMonth}`}
        filters={
          <div className="flex items-center gap-1.5">
            {(['All', 'Unpaid', 'Paid'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  statusFilter === st
                    ? 'bg-slate-900 dark:bg-teal-700 text-white'
                    : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        }
        primaryAction={
          summary.unpaidCount > 0 ? (
            <button
              type="button"
              disabled={syncing}
              onClick={() => { setPayAllMethod('Cash'); setPayAllModal(true); }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Mark All Unpaid ({summary.unpaidCount}) Paid
            </button>
          ) : undefined
        }
      />

      <ModalDialog
        open={Boolean(editSlip)}
        onClose={() => setEditSlip(null)}
        title={`Salary Adjustments — ${editSlip?.employeeName || ''}`}
        subtitle={
          editSlip
            ? `${editSlip.payroll_month} · Base: PKR ${Number(editSlip.base_salary).toLocaleString()} · Absent Cut: -PKR ${Number(editSlip.attendance_deduction).toLocaleString()}`
            : undefined
        }
      >
        {editSlip && (
          <form onSubmit={handleSaveAdjustments} className="space-y-4 text-xs">
            {editSlip.status === 'Paid' && (
              <p className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-700 font-medium">
                Note: This slip is already Paid. Adjusting will recalculate Net Salary.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium">Allowances (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={adjForm.allowances}
                  onChange={(e) => setAdjForm({ ...adjForm, allowances: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Bonuses (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={adjForm.bonuses}
                  onChange={(e) => setAdjForm({ ...adjForm, bonuses: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Other Deductions (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={adjForm.deductions}
                  onChange={(e) => setAdjForm({ ...adjForm, deductions: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Advance Adjustment (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={adjForm.advance_salary}
                  onChange={(e) => setAdjForm({ ...adjForm, advance_salary: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 flex justify-between font-semibold">
              <span>Preview Net Salary</span>
              <span className="font-mono-tabular text-teal-700 dark:text-teal-400">
                PKR{' '}
                {Math.max(
                  0,
                  Math.round(
                    Number(editSlip.base_salary) +
                      Number(adjForm.allowances || 0) +
                      Number(adjForm.bonuses || 0) -
                      Number(adjForm.deductions || 0) -
                      Number(adjForm.advance_salary || 0) -
                      Number(editSlip.attendance_deduction || 0)
                  )
                ).toLocaleString()}
              </span>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditSlip(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAction}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-60"
              >
                {savingAction && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save & Recalculate
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(payModalSlip)}
        onClose={() => setPayModalSlip(null)}
        title={`Pay Monthly Salary — ${payModalSlip?.employeeName || ''}`}
        subtitle={
          payModalSlip
            ? `${payModalSlip.payroll_month} · Net Payable: PKR ${Number(payModalSlip.net_salary).toLocaleString()}`
            : undefined
        }
      >
        {payModalSlip && (
          <form onSubmit={handleMarkPaid} className="space-y-4 text-xs">
            <div>
              <label className="block font-medium">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
                <option value="JazzCash">JazzCash</option>
                <option value="Easypaisa">Easypaisa</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayModalSlip(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAction}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-60"
              >
                {savingAction && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Salary Payment
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Pay All - Method Select Modal */}
      <ModalDialog
        open={payAllModal}
        onClose={() => setPayAllModal(false)}
        title={`Pay All Unpaid Salaries — ${selectedMonth}`}
        subtitle={`${summary.unpaidCount} slip(s) · Total: PKR ${summary.totalUnpaidAmount.toLocaleString()}`}
      >
        <form onSubmit={handlePayAllUnpaid} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium">Payment Method for All</label>
            <select
              value={payAllMethod}
              onChange={(e) => setPayAllMethod(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Cheque">Cheque</option>
              <option value="JazzCash">JazzCash</option>
              <option value="Easypaisa">Easypaisa</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayAllModal(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={syncing} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
              {syncing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Confirm Pay All
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}