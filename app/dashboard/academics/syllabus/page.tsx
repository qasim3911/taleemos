import Link from 'next/link';
import { BookOpenCheck, ArrowLeft, Construction } from 'lucide-react';

export default function SyllabusPage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-200px)] p-6">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="inline-flex items-center justify-center h-20 w-20 rounded-full bg-teal-100 dark:bg-teal-950/50 mb-4">
          <BookOpenCheck className="h-10 w-10 text-teal-600 dark:text-teal-400" />
        </div>
        
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-bold text-slate-900 dark:text-white">
            Syllabus & Curriculum
          </h1>
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-100 dark:bg-amber-950/50 px-4 py-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300">
            <Construction className="h-4 w-4" />
            Coming Soon
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          This module is under development. Soon you'll be able to manage detailed syllabus, 
          curriculum mapping, and chapter-wise content for each class and subject.
        </p>

        <div className="pt-4">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-sm font-semibold text-white transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}