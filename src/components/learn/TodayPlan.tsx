import { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, ChevronDown, ChevronRight, Check, GraduationCap, RotateCcw, Zap, Lock } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useDailyQuestion } from '@/hooks/useDailyQuestion';
import { useParcours } from '@/hooks/useParcours';
import { useSubscription } from '@/hooks/useSubscription';
import DailyQuestionCard from '@/components/daily-question/DailyQuestionCard';
import FlashQuizModal from '@/components/flash-quiz/FlashQuizModal';
import type { DashboardStats } from '@/hooks/useDashboardStats';

interface TodayPlanProps {
  stats: DashboardStats;
  onGate: (tier: 'standard' | 'premium') => void;
}

/**
 * "Votre plan du jour" — the daily loop in one card: daily question (inline),
 * next parcours lesson, targeted mistake review. Replaces the former stack of
 * DailyQuestionCard + ParcoursCard + RevisionCard + SM-2 card + FlashQuizCard.
 */
export default function TodayPlan({ stats, onGate }: TodayPlanProps) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const { hasAnswered, loading: dailyLoading, dailyQuestion } = useDailyQuestion();
  const { classes: parcoursClasses, progress: parcoursProgress } = useParcours();
  const { isStandardOrAbove } = useSubscription();

  const [dailyOpen, setDailyOpen] = useState(false);
  const [showFlash, setShowFlash] = useState(false);

  const hasDaily = !dailyLoading && !!dailyQuestion?.question;
  const nextClass = parcoursClasses.find(c => parcoursProgress[c.id]?.status !== 'completed');
  const completedClasses = Object.values(parcoursProgress).filter(p => p.status === 'completed').length;
  const totalClasses = parcoursClasses.length || 100;
  const reviewDone = stats.wrongQuestionsCount === 0;

  const doneCount = [hasDaily ? hasAnswered : true, false, reviewDone].filter(Boolean).length;
  const allDone = (!hasDaily || hasAnswered) && reviewDone;

  const rowBase = 'group w-full flex items-center gap-3.5 px-4 sm:px-5 py-4 text-left transition-colors hover:bg-[var(--dash-surface)]';

  const StatusBadge = ({ done }: { done: boolean }) => (
    done ? (
      <motion.span
        initial={reduced ? false : { scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 18 }}
        className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold"
      >
        <Check className="h-3.5 w-3.5" />
        {t('dashboard.today.done')}
      </motion.span>
    ) : (
      <span className="shrink-0 w-8 h-8 rounded-full border border-[var(--dash-card-border)] flex items-center justify-center text-[var(--dash-text-muted)] group-hover:border-[#0055A4] group-hover:text-[#0055A4] transition-colors">
        <ChevronRight className="h-4 w-4" />
      </span>
    )
  );

  return (
    <motion.section
      initial={reduced ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
      className="bg-[var(--dash-card)] rounded-[24px] border border-[var(--dash-card-border)] shadow-[0_10px_36px_-18px_rgba(0,42,92,0.25)] overflow-hidden"
      data-tour="today"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 sm:px-5 pt-5 pb-3">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-[var(--dash-text)] tracking-tight">
            {allDone ? t('dashboard.today.allDone') : t('dashboard.today.title')}
          </h2>
          <p className="text-xs text-[var(--dash-text-muted)] mt-0.5">{t('dashboard.today.subtitle')}</p>
        </div>
        {/* Progress dots */}
        <div className="flex items-center gap-1.5" aria-hidden>
          {[0, 1, 2].map(i => (
            <motion.span
              key={i}
              initial={false}
              animate={{ scale: i < doneCount ? 1 : 0.8, backgroundColor: i < doneCount ? '#22C55E' : 'var(--dash-card-border)' }}
              className="w-2.5 h-2.5 rounded-full"
            />
          ))}
        </div>
      </div>

      <div className="divide-y divide-[var(--dash-card-border)] border-t border-[var(--dash-card-border)]">
        {/* ── 1 · Daily question (expands inline) ── */}
        {hasDaily && (
          <div>
            <button className={rowBase} onClick={() => setDailyOpen(o => !o)} aria-expanded={dailyOpen}>
              <span className="shrink-0 w-11 h-11 rounded-2xl bg-gradient-to-br from-[#0055A4] to-[#1B6ED6] text-white flex items-center justify-center shadow-[0_6px_16px_-6px_rgba(0,85,164,0.5)]">
                <CalendarDays className="h-5 w-5" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-[var(--dash-text)]">{t('dashboard.today.daily.title')}</span>
                <span className="block text-xs text-[var(--dash-text-muted)] truncate">{t('dashboard.today.daily.desc')}</span>
              </span>
              {hasAnswered
                ? <StatusBadge done />
                : (
                  <motion.span animate={reduced ? undefined : { rotate: dailyOpen ? 180 : 0 }} className="shrink-0 w-8 h-8 rounded-full border border-[var(--dash-card-border)] flex items-center justify-center text-[var(--dash-text-muted)] group-hover:border-[#0055A4] group-hover:text-[#0055A4] transition-colors">
                    <ChevronDown className="h-4 w-4" />
                  </motion.span>
                )}
            </button>
            <AnimatePresence initial={false}>
              {dailyOpen && (
                <motion.div
                  initial={reduced ? false : { height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={reduced ? undefined : { height: 0, opacity: 0 }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="px-4 sm:px-5 pb-5">
                    <DailyQuestionCard />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* ── 2 · Next parcours lesson ── */}
        <button
          className={rowBase}
          onClick={() => navigate(nextClass ? `/parcours/classe/${nextClass.id}` : '/parcours')}
          data-tour="parcours"
        >
          <span className="shrink-0 w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <GraduationCap className="h-5 w-5" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-[var(--dash-text)]">{t('dashboard.today.lesson.title')}</span>
            <span className="block text-xs text-[var(--dash-text-muted)] truncate">
              {nextClass ? `${nextClass.class_number}/${totalClasses} · ${nextClass.title}` : `${completedClasses}/${totalClasses}`}
            </span>
            {/* Mini progress */}
            <span className="mt-1.5 block h-1 w-full max-w-[220px] bg-[var(--dash-surface)] rounded-full overflow-hidden">
              <motion.span
                className="block h-full bg-emerald-500 rounded-full"
                initial={reduced ? false : { width: 0 }}
                animate={{ width: `${Math.round((completedClasses / totalClasses) * 100)}%` }}
                transition={{ duration: 1, delay: 0.4, ease: 'easeOut' }}
              />
            </span>
          </span>
          <StatusBadge done={false} />
        </button>

        {/* ── 3 · Targeted review ── */}
        <button
          className={rowBase}
          onClick={() => {
            if (reviewDone) { navigate('/quiz?mode=revision'); return; }
            if (!isStandardOrAbove) { onGate('standard'); return; }
            navigate('/revision');
          }}
          data-tour="revision"
        >
          <span className="shrink-0 w-11 h-11 rounded-2xl bg-[#EF4135]/10 text-[#EF4135] flex items-center justify-center">
            <RotateCcw className="h-5 w-5" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-2 text-sm font-bold text-[var(--dash-text)]">
              {t('dashboard.today.review.title')}
              {!isStandardOrAbove && !reviewDone && <Lock className="h-3.5 w-3.5 text-[var(--dash-text-muted)]" />}
            </span>
            <span className="block text-xs text-[var(--dash-text-muted)] truncate">
              {reviewDone
                ? t('dashboard.today.review.none')
                : t('dashboard.today.review.desc').replace('{count}', String(stats.wrongQuestionsCount))}
            </span>
          </span>
          <StatusBadge done={reviewDone} />
        </button>
      </div>

      {/* Footer: flash quiz */}
      <div className="px-4 sm:px-5 py-3.5 border-t border-[var(--dash-card-border)] bg-[var(--dash-surface)]/60 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
            <Zap className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[var(--dash-text)]">{t('dashboard.today.flash')}</p>
            <p className="text-[10px] text-[var(--dash-text-muted)]">{t('dashboard.today.flashDesc')}</p>
          </div>
        </div>
        <motion.button
          whileHover={reduced ? undefined : { scale: 1.04 }}
          whileTap={{ scale: 0.96 }}
          onClick={() => (isStandardOrAbove ? setShowFlash(true) : onGate('standard'))}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-[0_6px_16px_-6px_rgba(139,92,246,0.6)] transition-colors"
        >
          {!isStandardOrAbove && <Lock className="h-3 w-3" />}
          {t('dashboard.today.flashBtn')}
        </motion.button>
      </div>

      <FlashQuizModal open={showFlash} onOpenChange={setShowFlash} />
    </motion.section>
  );
}
