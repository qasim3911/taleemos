'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, XCircle, Loader2, User, Calendar, Clock, RefreshCw } from 'lucide-react';

function AttendanceScanContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const studentIdParam = searchParams.get('student_id');
  const employeeCodeParam = searchParams.get('employee_code') || searchParams.get('teacher_id');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marked, setMarked] = useState(false);
  const [alreadyMarked, setAlreadyMarked] = useState(false);
  const [personName, setPersonName] = useState('');
  const [personType, setPersonType] = useState<'Student' | 'Teacher'>('Student');
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!token && !studentIdParam && !employeeCodeParam) {
      setError('Invalid QR Code. Please scan a valid School ID Card.');
      setLoading(false);
      return;
    }

    const lookupValue = token || studentIdParam || employeeCodeParam;

    const markAttendance = async () => {
      try {
        const today = new Date().toISOString().split('T')[0];

        // 1. Pehle STUDENT try karo
        let res = await fetch('/api/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'student',
            token: lookupValue,
            date: today,
            status: 'Present',
            source: 'qr_gate',
            qrMode: 'IN',
            allowOnHoliday: false,
          }),
        });
        let data = await res.json();

        // 2. Agar student nahi mila to TEACHER try karo
        if (!res.ok && (data.error?.toLowerCase().includes('not found') || data.error?.toLowerCase().includes('student'))) {
          const teacherRes = await fetch('/api/attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'teacher',
              token: lookupValue,
              employee_code: lookupValue,
              date: today,
              status: 'Present',
              source: 'qr_gate',
              qrMode: 'IN',
              allowOnHoliday: false,
            }),
          });
          const teacherData = await teacherRes.json();
          if (teacherRes.ok) {
            setPersonType('Teacher');
            setPersonName(teacherData.teacherName || teacherData.studentName || 'Teacher');
            setMarked(true);
            setLoading(false);
            return;
          }
          // Dono me nahi mila
          if (teacherRes.status === 409 || teacherData.isDuplicate || teacherData.error?.toLowerCase().includes('already')) {
            setPersonType('Teacher');
            setPersonName(teacherData.teacherName || 'Teacher');
            setAlreadyMarked(true);
            setLoading(false);
            return;
          }
          setError(teacherData.error || data.error || 'No student or teacher found with this code.');
          setLoading(false);
          return;
        }

        if (!res.ok) {
          if (res.status === 409 || data.isDuplicate || data.error?.toLowerCase().includes('already')) {
            setAlreadyMarked(true);
            setPersonName(data.studentName || 'Student');
          } else {
            setError(data.error || 'Unable to mark attendance. Please contact admin.');
          }
          setLoading(false);
          return;
        }

        setPersonType('Student');
        setPersonName(data.studentName || 'Student');
        setMarked(true);
      } catch {
        setError('Network error. Please check your internet connection and try again.');
      } finally {
        setLoading(false);
      }
    };

    void markAttendance();
  }, [token, studentIdParam, employeeCodeParam]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-blue-50 p-4">
        <div className="bg-white rounded-3xl shadow-xl p-8 max-w-sm w-full text-center border border-slate-100">
          <Loader2 className="h-16 w-16 animate-spin text-teal-600 mx-auto mb-6" />
          <h1 className="text-xl font-bold text-slate-900 mb-2">Processing QR Code</h1>
          <p className="text-sm text-slate-500">Verifying student / teacher and marking attendance...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 to-rose-50 p-4">
        <div className="bg-white rounded-3xl shadow-xl p-8 max-w-md w-full text-center border border-red-100">
          <div className="inline-flex h-20 w-20 items-center justify-center rounded-full bg-red-100 mb-6">
            <XCircle className="h-12 w-12 text-red-500" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-3">Scan Failed</h1>
          <p className="text-slate-600 mb-8 px-4">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="w-full rounded-xl bg-red-600 hover:bg-red-700 transition-colors px-6 py-3.5 font-semibold text-white flex items-center justify-center gap-2"
          >
            <RefreshCw className="h-4 w-4" />
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (alreadyMarked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-amber-50 to-orange-50 p-4">
        <div className="bg-white rounded-3xl shadow-xl p-8 max-w-md w-full text-center border border-amber-100">
          <div className="inline-flex h-20 w-20 items-center justify-center rounded-full bg-amber-100 mb-6">
            <Clock className="h-12 w-12 text-amber-500" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-3">Already Marked Today</h1>
          <p className="text-slate-600 mb-6">
            <strong>{personName}</strong> ({personType}) ka attendance pehle hi mark ho chuka hai.
          </p>
          <div className="bg-amber-50 rounded-2xl p-5 text-left space-y-3 border border-amber-200 mb-6">
            <p className="text-sm text-amber-900 flex items-center gap-3"><User className="h-4 w-4" /><strong>{personName}</strong></p>
            <p className="text-sm text-amber-900 flex items-center gap-3"><Calendar className="h-4 w-4" />Date: {new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
            <p className="text-sm text-amber-900 flex items-center gap-3"><CheckCircle2 className="h-4 w-4" />Status: <strong>Present</strong></p>
          </div>
          <button onClick={() => window.location.reload()} className="w-full rounded-xl bg-amber-600 hover:bg-amber-700 transition-colors px-6 py-3.5 font-semibold text-white">Scan Next</button>
        </div>
      </div>
    );
  }

  if (marked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-50 to-teal-50 p-4">
        <div className="bg-white rounded-3xl shadow-xl p-8 max-w-md w-full text-center border border-emerald-100">
          <div className="inline-flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100 mb-6">
            <CheckCircle2 className="h-12 w-12 text-emerald-500" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-3">Attendance Marked!</h1>
          <p className="text-slate-600 mb-6"><strong>{personName}</strong> ({personType}) ko aaj ke liye <span className="text-emerald-600 font-bold">Present</span> mark kar diya gaya hai.</p>
          <div className="bg-emerald-50 rounded-2xl p-5 text-left space-y-3 border border-emerald-200 mb-6">
            <p className="text-sm text-emerald-900 flex items-center gap-3"><User className="h-4 w-4" /><strong>{personName}</strong></p>
            <p className="text-sm text-emerald-900 flex items-center gap-3"><Clock className="h-4 w-4" />Time: {currentTime.toLocaleTimeString()}</p>
            <p className="text-sm text-emerald-900 flex items-center gap-3"><CheckCircle2 className="h-4 w-4" />Gate Status: <strong>IN (Present)</strong></p>
          </div>
          <button onClick={() => window.location.reload()} className="w-full rounded-xl bg-teal-700 hover:bg-teal-800 transition-colors px-6 py-3.5 font-semibold text-white flex items-center justify-center gap-2"><RefreshCw className="h-4 w-4" />Scan Next</button>
        </div>
      </div>
    );
  }

  return null;
}

export default function AttendanceScanPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-teal-600" /></div>}>
      <AttendanceScanContent />
    </Suspense>
  );
}