import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion, animate } from 'framer-motion';
import { Flame, Target, Crown, Sparkles, ArrowRight, TrendingUp, BarChart3 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/LanguageContext';
import { calculateReadiness, EXAM_WEIGHTS, type ThemeScore } from '@/lib/exam-prediction';
import { useNextAction } from '@/hooks/useNextAction';
import type { DashboardStats } from '@/hooks/useDashboardStats';
import type { AccessLevel } from '@/hooks/useSubscription';
import { levelLabel } from '@/lib/subscriptionTiers';

interface DashboardHeroProps {
  stats: DashboardStats;
  firstName: string;
  avatarUrl: string | null;
  /** The user's access level (pricing v2); the badge reads it via levelLabel. */
  accessLevel: AccessLevel;
  isPremium: boolean;
  isLifetime: boolean;
  goalLabel: string;
  onGoalClick: () => void;
}

/** Animated count-up number (respects prefers-reduced-motion). */
function CountUp({ value, className }: { value: number; className?: string }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) { el.textContent = String(value); return; }
    const controls = animate(0, value, {
      duration: 1.4,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: v => { el.textContent = String(Math.round(v)); },
    });
    return () => controls.stop();
  }, [value, reduced]);
  return <span ref={ref} className={className}>0</span>;
}

const DB_TO_THEME: Record<string, string> = {
  'History, geography and culture': 'histoire',
  'Institutional and political system': 'institutions',
  'Principles and values of the Republic': 'valeurs',
  'Rights and duties': 'symboles',
  'Living in French society': 'europe',
};

export default function DashboardHero({
  stats, firstName, avatarUrl, accessLevel, isPremium, isLifetime, goalLabel, onGoalClick,
}: DashboardHeroProps) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const nextAction = useNextAction(stats);
  const [ctaHover, setCtaHover] = useState(false);

  // ── Readiness (same model as /mastery) ──
  const themeStats = Object.fromEntries(
    stats.domainMastery.map(d => [DB_TO_THEME[d.dbCategory] ?? d.dbCategory, { correct: d.correct, total: d.total }])
  );
  const themeScores: ThemeScore[] = Object.entries(EXAM_WEIGHTS).map(([theme, weight]) => {
    const s = themeStats[theme];
    return { theme, totalQuestions: weight, correctRate: s && s.total > 0 ? s.correct / s.total : 0, questionsAttempted: s?.total ?? 0 };
  });
  const readiness = calculateReadiness(themeScores);
  const hasSignal = stats.domainMastery.some(d => d.total > 0);
  const displayPct = hasSignal ? Math.max(0, Math.min(100, readiness.predictedPct)) : 0;

  const level = !hasSignal
    ? { label: t('dashboard.hero.level.eval'), color: '#FBBF24' }
    : displayPct >= 80
      ? { label: t('dashboard.hero.level.high'), color: '#4ADE80' }
      : displayPct >= 55
        ? { label: t('dashboard.hero.level.medium'), color: '#7DD3FC' }
        : { label: t('dashboard.hero.level.low'), color: '#FCA5A5' };

  const greeting = new Date().getHours() >= 18 ? t('dashboard.greeting.evening') : t('dashboard.greeting.morning');
  const remaining = Math.max(0, stats.dailyGoalTarget - stats.dailyGoalCurrent);
  const NextIcon = nextAction.icon;

  // Ring geometry
  const R = 84;
  const CIRC = 2 * Math.PI * R;

  return (
    <motion.section
      initial={reduced ? false : { opacity: 0, y: 24, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-[28px] text-white shadow-[0_24px_60px_-24px_rgba(0,42,92,0.55)]"
      style={{ background: 'linear-gradient(120deg, #002A5C 0%, #0055A4 55%, #1B6ED6 100%)' }}
    >
      {/* Tricolore hairline */}
      <div aria-hidden className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-[#0055A4] via-white to-[#EF4135]" />

      {/* Aurora layers */}
      <div aria-hidden className="absolute inset-0 pointer-events-none">
        <div className="absolute -top-24 -left-20 w-[420px] h-[420px] rounded-full opacity-35 blur-3xl animate-hero-drift"
          style={{ background: 'radial-gradient(circle at center, #4D94E0 0%, transparent 65%)' }} />
        <div className="absolute -bottom-32 right-[18%] w-[380px] h-[380px] rounded-full opacity-25 blur-3xl animate-hero-drift-slow"
          style={{ background: 'radial-gradient(circle at center, #EF4135 0%, transparent 62%)' }} />
        <div className="absolute top-[-40%] right-[-10%] w-[520px] h-[520px] rounded-full opacity-30 blur-3xl animate-hero-drift-reverse"
          style={{ background: 'radial-gradient(circle at center, #7DB8F0 0%, transparent 60%)' }} />
        {/* Fine grid texture */}
        <div className="absolute inset-0 opacity-[0.06]"
          style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)', backgroundSize: '44px 44px' }} />
      </div>

      <div className="relative z-10 px-5 py-6 sm:px-8 sm:py-8 flex flex-col lg:flex-row lg:items-center gap-6 lg:gap-10">
        {/* ── Left: identity + next action ── */}
        <div className="flex-1 min-w-0">
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15, duration: 0.5 }}
            className="flex items-center gap-3"
          >
            <div className="relative shrink-0">
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl overflow-hidden ring-2 ring-white/30 shadow-lg">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full bg-white/15 backdrop-blur flex items-center justify-center font-bold text-xl">
                    {firstName.charAt(0)}
                  </div>
                )}
              </div>
              {stats.streak > 0 && (
                <motion.div
                  initial={reduced ? false : { scale: 0, rotate: -25 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.8 }}
                  className="absolute -bottom-1.5 -right-1.5 flex items-center gap-0.5 rounded-full bg-gradient-to-br from-[#F59E0B] to-[#F97316] text-[10px] font-bold px-1.5 py-0.5 shadow-lg ring-2 ring-[#0055A4]"
                  title={t('dashboard.streak.days').replace('{count}', String(stats.streak))}
                >
                  <Flame className="h-3 w-3" />{stats.streak}
                </motion.div>
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-3xl font-bold tracking-tight truncate">
                {greeting}, <span className="text-white">{firstName}</span>
              </h1>
              <p className="text-xs sm:text-sm text-white/70 font-medium mt-0.5">
                {remaining === 0
                  ? t('dashboard.daily.reached')
                  : t('dashboard.daily.remaining').replace('{count}', String(remaining)).replace('{s}', remaining > 1 ? 's' : '')}
              </p>
            </div>
          </motion.div>

          {/* Badges */}
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3, duration: 0.5 }}
            className="flex flex-wrap items-center gap-2 mt-4"
          >
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/12 border border-white/20 backdrop-blur-md">
              {isLifetime ? <Sparkles className="h-3.5 w-3.5 text-violet-200" /> : isPremium ? <Crown className="h-3.5 w-3.5 text-amber-300" /> : <Sparkles className="h-3.5 w-3.5 text-white/70" />}
              {levelLabel(t, accessLevel, isLifetime)}
            </span>
            <button
              onClick={onGoalClick}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/12 border border-white/20 backdrop-blur-md hover:bg-white/20 transition-colors"
            >
              <Target className="h-3.5 w-3.5" />
              {goalLabel}
            </button>
            <button
              onClick={() => navigate('/mastery')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold text-white/70 hover:text-white hover:bg-white/10 border border-transparent hover:border-white/20 transition-colors"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              {t('dashboard.hero.viewStats')}
            </button>
          </motion.div>

          {/* Next best action */}
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.45, duration: 0.55 }}
            className="mt-6 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md p-4 sm:p-5"
          >
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-white/60">
              <Sparkles className="h-3 w-3 text-amber-300" />
              {t('next.badge')}
            </span>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 mt-1.5">
              <div className="flex-1 min-w-0">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight">{nextAction.title}</h2>
                <p className="text-xs sm:text-sm text-white/70 mt-0.5 line-clamp-2">{nextAction.description}</p>
              </div>
              <motion.button
                onClick={() => navigate(nextAction.route)}
                onHoverStart={() => setCtaHover(true)}
                onHoverEnd={() => setCtaHover(false)}
                whileHover={reduced ? undefined : { scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                className="shrink-0 inline-flex items-center justify-center gap-2 h-12 px-6 rounded-2xl bg-white text-[#0055A4] font-bold text-sm shadow-[0_10px_30px_-8px_rgba(255,255,255,0.5)] transition-shadow hover:shadow-[0_14px_36px_-8px_rgba(255,255,255,0.65)]"
              >
                <NextIcon className="h-4 w-4" />
                {nextAction.cta}
                <motion.span animate={reduced ? undefined : { x: ctaHover ? 4 : 0 }} transition={{ type: 'spring', stiffness: 400, damping: 24 }}>
                  <ArrowRight className="h-4 w-4" />
                </motion.span>
              </motion.button>
            </div>
          </motion.div>
        </div>

        {/* ── Right: readiness ring ── */}
        <motion.div
          initial={reduced ? false : { opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.3, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="shrink-0 flex lg:flex-col items-center gap-4 lg:gap-2 self-center"
        >
          <div className="relative w-[150px] h-[150px] sm:w-[190px] sm:h-[190px]">
            <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90">
              <defs>
                <linearGradient id="readinessGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={level.color} />
                  <stop offset="100%" stopColor="#FFFFFF" />
                </linearGradient>
              </defs>
              <circle cx="100" cy="100" r={R} stroke="rgba(255,255,255,0.15)" strokeWidth="11" fill="none" />
              <motion.circle
                cx="100" cy="100" r={R}
                stroke="url(#readinessGrad)" strokeWidth="11" fill="none" strokeLinecap="round"
                strokeDasharray={CIRC}
                initial={{ strokeDashoffset: reduced ? CIRC * (1 - displayPct / 100) : CIRC }}
                animate={{ strokeDashoffset: CIRC * (1 - displayPct / 100) }}
                transition={{ duration: 1.6, delay: 0.5, ease: [0.22, 1, 0.36, 1] }}
                style={{ filter: `drop-shadow(0 0 10px ${level.color}66)` }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-[0.12em] text-white/55 max-w-[100px] sm:max-w-[130px] text-center leading-tight">{t('dashboard.exam.title')}</span>
              <div className="flex items-baseline mt-0.5">
                <CountUp value={hasSignal ? readiness.predictedScore : 0} className="text-4xl sm:text-5xl font-black tabular-nums" />
                <span className="text-base sm:text-lg font-bold text-white/60">/40</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold mt-1 px-2.5 py-0.5 rounded-full" style={{ color: level.color, background: 'rgba(255,255,255,0.1)' }}>
                <TrendingUp className="h-3 w-3" />
                {level.label}
              </span>
            </div>
          </div>

          {/* Stat chips under/beside the ring */}
          <div className="flex lg:flex-row flex-col gap-2">
            {[
              { label: t('dashboard.stats.success'), value: `${stats.successRate}%` },
              { label: t('dashboard.stats.streak'), value: `${stats.streak} 🔥` },
              { label: t('dashboard.stats.daily'), value: `${stats.dailyGoalCurrent}/${stats.dailyGoalTarget}` },
            ].map((c, i) => (
              <motion.div
                key={c.label}
                initial={reduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.7 + i * 0.08 }}
                className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 backdrop-blur-md text-center min-w-[76px]"
              >
                <p className="text-sm font-black tabular-nums leading-tight">{c.value}</p>
                <p className="text-[9px] font-bold uppercase tracking-wider text-white/55">{c.label}</p>
              </motion.div>
            ))}
          </div>
        </motion.div>
      </div>
    </motion.section>
  );
}
