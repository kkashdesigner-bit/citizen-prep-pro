import { motion, useReducedMotion } from 'framer-motion';
import { FileText, Clock, Target, Play, CheckCircle2, XCircle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import type { ExamHistoryEntry } from '@/hooks/useDashboardStats';
import { latestEntry, isMockExamEntry } from '@/lib/examHistory';

interface MockExamBannerProps {
  examHistory: ExamHistoryEntry[];
  onStart: () => void;
}

/** Compact mock-exam CTA with the last real exam result. Replaces the card buried in the old tabs. */
export default function MockExamBanner({ examHistory, onStart }: MockExamBannerProps) {
  const { t } = useLanguage();
  const reduced = useReducedMotion();

  const lastExam = latestEntry(examHistory, (e) => isMockExamEntry(e));
  const lastPct = lastExam ? Math.round((lastExam.score / (lastExam.totalQuestions || 40)) * 100) : null;

  return (
    <motion.section
      initial={reduced ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, delay: 0.35, ease: [0.22, 1, 0.36, 1] }}
      data-tour="exam"
      className="relative overflow-hidden rounded-[24px] border-2 border-[#0055A4]/25 bg-[var(--dash-card)] p-5 sm:p-6 shadow-[0_10px_36px_-18px_rgba(0,42,92,0.3)]"
    >
      <div aria-hidden className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-[#0055A4]/5 blur-3xl pointer-events-none" />
      <div aria-hidden className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-[#0055A4] via-white to-[#EF4135] opacity-70" />

      <div className="relative z-10 flex flex-col md:flex-row md:items-center gap-5">
        <div className="flex-1 min-w-0">
          <span className="inline-block bg-blue-500/10 text-[#0055A4] text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-widest mb-2">
            {t('dashboard.exam.badge')}
          </span>
          <h2 className="text-lg sm:text-xl font-extrabold text-[var(--dash-text)] tracking-tight">
            {t('dashboard.exam.title')}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--dash-text-muted)] mt-1 max-w-lg">{t('dashboard.exam.desc')}</p>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3.5">
            {[
              { icon: FileText, text: t('dashboard.exam.questions') },
              { icon: Clock, text: t('dashboard.exam.duration') },
              { icon: Target, text: t('dashboard.exam.threshold') },
            ].map(({ icon: Icon, text }) => (
              <span key={text} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--dash-text)]">
                <Icon className="h-3.5 w-3.5 text-[var(--dash-text-muted)]" />
                {text}
              </span>
            ))}
          </div>
        </div>

        <div className="shrink-0 flex flex-col items-stretch sm:items-end gap-2.5">
          {lastExam && lastPct !== null ? (
            <span className={`inline-flex items-center justify-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full ${lastExam.passed ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-[#EF4135]/10 text-[#EF4135]'}`}>
              {lastExam.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {t('dashboard.mock.last')} : {lastExam.score}/{lastExam.totalQuestions} · {lastPct}%
            </span>
          ) : (
            <span className="inline-flex items-center justify-center text-[11px] font-semibold px-3 py-1.5 rounded-full bg-[var(--dash-surface)] text-[var(--dash-text-muted)]">
              {t('dashboard.mock.none')}
            </span>
          )}
          <motion.button
            whileHover={reduced ? undefined : { scale: 1.03, y: -1 }}
            whileTap={{ scale: 0.97 }}
            onClick={onStart}
            className="inline-flex items-center justify-center gap-2 h-12 px-7 rounded-2xl bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold text-sm shadow-[0_10px_26px_-8px_rgba(0,85,164,0.55)] transition-colors"
          >
            <Play className="h-4 w-4" />
            {t('dashboard.exam.btn')}
          </motion.button>
        </div>
      </div>
    </motion.section>
  );
}
