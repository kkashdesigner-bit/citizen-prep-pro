import { useState } from 'react';
import SEOHead from '@/components/SEOHead';
import { useNavigate } from 'react-router-dom';
import { useSubscription } from '@/hooks/useSubscription';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useLanguage } from '@/contexts/LanguageContext';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import LearnSidebar from '@/components/learn/LearnSidebar';
import DashboardRightSidebar from '@/components/learn/DashboardRightSidebar';
import SubscriptionGate from '@/components/SubscriptionGate';
import StatCards from '@/components/learn/StatCards';
import DashboardTabs from '@/components/learn/DashboardTabs';
import ResumeStudyCard from '@/components/learn/ResumeStudyCard';
import WeeklyActivityChart from '@/components/learn/WeeklyActivityChart';
import DomainMasteryBars from '@/components/learn/DomainMasteryBars';
import DailyQuestionCard from '@/components/daily-question/DailyQuestionCard';
import WeaknessDrillCard from '@/components/weakness-drill/WeaknessDrillCard';
import ExamReadinessCard from '@/components/learn/ExamReadinessCard';
import ParcoursCard from '@/components/learn/ParcoursCard';
import RevisionCard from '@/components/learn/RevisionCard';
import { useParcours } from '@/hooks/useParcours';
import MiniatureIcon from '@/components/MiniatureIcon';
import OnboardingChecklist from '@/components/learn/OnboardingChecklist';
import NextActionCard from '@/components/learn/NextActionCard';
import ReadinessDial from '@/components/learn/ReadinessDial';
import GlassModeTiles from '@/components/learn/GlassModeTiles';
import ScoreTrendCard from '@/components/learn/ScoreTrendCard';
import { useMinWidth } from '@/hooks/use-mobile';
import { lazy, Suspense } from 'react';

// three.js hero graphic — lazy so the 3D bundle never blocks the dashboard
const DataSphere = lazy(() => import('@/components/learn/DataSphere'));
import GuidedTour from '@/components/learn/GuidedTour';
import { Target, FileText, Clock, X, Check, Lock, Crown, Sparkles, Flame, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { motion } from 'framer-motion';
import type { GoalType } from '@/hooks/useUserProfile';
import NotificationBell from '@/components/notifications/NotificationBell';
import ReferralSection from '@/components/ReferralSection';
import { generateReferralCode } from '@/utils/referral';
import { useAuth } from '@/hooks/useAuth';

const CATEGORY_MAP: Record<string, { emoji: string; gradient: string; shadow: string; labelKey: string; descKey: string; dbCategory: string; image: string; imageAltKey: string }> = {
  Principles: { emoji: '⚖️', gradient: 'from-blue-600 via-blue-500 to-indigo-600', shadow: 'shadow-blue-500/30', labelKey: 'theme.valeurs.label', descKey: 'cat.Principles.desc', dbCategory: 'Principles and values of the Republic', image: '/examen-civique-qcm-valeurs-republique-francaise.jpg', imageAltKey: 'theme.valeurs.label' },
  Institutions: { emoji: '🏛️', gradient: 'from-indigo-600 via-purple-500 to-violet-600', shadow: 'shadow-indigo-500/30', labelKey: 'theme.institutions.label', descKey: 'cat.Institutions.desc', dbCategory: 'Institutional and political system', image: '/examen-civique-qcm-institutions-systeme-politique.jpg', imageAltKey: 'theme.institutions.label' },
  Rights: { emoji: '🛡️', gradient: 'from-emerald-600 via-green-500 to-teal-600', shadow: 'shadow-emerald-500/30', labelKey: 'theme.droits.label', descKey: 'cat.Rights.desc', dbCategory: 'Rights and duties', image: '/examen-civique-qcm-droits-devoirs-citoyen.jpg', imageAltKey: 'theme.droits.label' },
  History: { emoji: '📜', gradient: 'from-amber-600 via-orange-500 to-yellow-600', shadow: 'shadow-amber-500/30', labelKey: 'theme.histoire.label', descKey: 'cat.History.desc', dbCategory: 'History, geography and culture', image: '/examen-civique-qcm-histoire-geographie-culture.jpg', imageAltKey: 'theme.histoire.label' },
  Living: { emoji: '🏠', gradient: 'from-sky-600 via-cyan-500 to-blue-600', shadow: 'shadow-sky-500/30', labelKey: 'theme.societe.label', descKey: 'cat.Living.desc', dbCategory: 'Living in French society', image: '/examen-civique-qcm-vivre-societe-integration.jpg', imageAltKey: 'theme.societe.label' },
};

export default function LearningDashboard() {
  const { tier, isPremium, isStandardOrAbove, isLifetime, loading: tierLoading } = useSubscription();
  const isXl = useMinWidth(1280); // JS gate — phones never load the 3D bundle
  const navigate = useNavigate();
  const { profile: userProfile, loading: profileLoading, saveProfile } = useUserProfile();
  const stats = useDashboardStats();

  const { user } = useAuth();
  const { classes: parcoursClasses, progress: parcoursProgress } = useParcours();
  const [showGate, setShowGate] = useState(false);
  const [gateTier, setGateTier] = useState<'standard' | 'premium'>('standard');
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);
  const [catOffset, setCatOffset] = useState(0);

  // ── Level Up Promotion Logic ──
  const { t } = useLanguage();
  const [promoDismissed, setPromoDismissed] = useState(() => {
    return sessionStorage.getItem('level_promo_dismissed') === 'true';
  });

  const currentGoal = userProfile?.goal_type;
  const isCspOrCr = currentGoal === 'csp' || currentGoal === 'carte_resident';

  const examHistory = stats.examHistory || [];
  const mockExams = [...examHistory]
    .filter(e => e.mode === 'exam')
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const hasThreeExamPassingStreak = mockExams.length >= 3 && mockExams.slice(0, 3).every(e => {
    return e.passed || (e.score / (e.totalQuestions || 40)) >= 0.8;
  });

  const showPromoCard = isCspOrCr && hasThreeExamPassingStreak && !promoDismissed;

  // Readiness % for the dial (NOT an exam score — /40 belongs to the Results page):
  // average of the last 3 mock-exam results expressed as a percentage vs the pass bar.
  const readinessPercent = mockExams.length > 0
    ? Math.min(100, Math.round(
        (mockExams.slice(0, 3).reduce((sum, e) => sum + e.score / (e.totalQuestions || 40), 0) /
          Math.min(3, mockExams.length)) * 100
      ))
    : null;

  const handleUpgradeGoal = async () => {
    if (!currentGoal) return;
    const nextGoalMap: Record<string, GoalType> = {
      csp: 'carte_resident',
      carte_resident: 'naturalisation'
    };
    const nextGoal = nextGoalMap[currentGoal];
    if (nextGoal) {
      try {
        await saveProfile({ goal_type: nextGoal });
      } catch (err) {
        console.error('Failed to upgrade goal level:', err);
      }
    }
  };

  const handleDismissPromo = () => {
    sessionStorage.setItem('level_promo_dismissed', 'true');
    setPromoDismissed(true);
  };

  const openGate = (required: 'standard' | 'premium') => { setGateTier(required); setShowGate(true); };

  // ── Loading ──
  if (stats.loading || tierLoading || profileLoading) {
    return (
      <div className="flex min-h-screen vl-ambient">
        <LearnSidebar />
        <div className="flex-1 md:ml-[260px] flex items-center justify-center pb-20 md:pb-0">
          <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-[#0055A4] border-t-transparent" />
        </div>
      </div>
    );
  }

  const getGoalTranslationKey = (goal: string) => {
    if (goal === 'naturalisation') return 'dashboard.goal.option.nat.label';
    if (goal === 'carte_resident') return 'dashboard.goal.option.cr.label';
    if (goal === 'csp') return 'dashboard.goal.option.csp.label';
    return '';
  };
  const firstName = userProfile?.first_name || stats.displayName.split(' ')[0] || stats.displayName || t('dashboard.greeting.student');
  const displayAvatar = userProfile?.avatar_url || stats.avatarUrl;
  const goalKey = userProfile?.goal_type ? getGoalTranslationKey(userProfile.goal_type) : '';
  const personaGoalLabel = goalKey ? t(goalKey) : t('dashboard.goal.option.nat.label');

  // Find domain mastery for category grid
  const getMasteryForCategory = (dbCategory: string) => {
    const mastery = stats.domainMastery.find(d => d.dbCategory === dbCategory);
    return mastery?.percent || 0;
  };

  const handleStartExam = (category?: string) => {
    if (tier === 'free' && !stats.canTakeExamFree) { openGate('standard'); return; }
    if (category && tier !== 'premium') { openGate('premium'); return; }
    if (category) {
      navigate(`/quiz?category=${encodeURIComponent(CATEGORY_MAP[category]?.dbCategory || category)}`);
    } else {
      navigate('/quiz?mode=exam&limit=40');
    }
  };

  return (
    <div className="flex min-h-screen vl-ambient transition-colors duration-300 overflow-x-hidden">
      <SEOHead
        titleKey="seo.dashboardTitle"
        descriptionKey="seo.dashboardDesc"
        path="/learn"
        noindex
      />
      <LearnSidebar />

      <main className="flex-1 md:ml-[260px] pb-24 md:pb-8 flex justify-center overflow-x-hidden">
        <div className="w-full max-w-[1400px] px-4 md:px-6 lg:px-8 py-6 md:py-8 flex flex-col xl:flex-row gap-6 overflow-x-hidden">

          {/* ═══════ CENTER COLUMN ═══════ */}
          <motion.div
            initial="hidden" animate="visible"
            variants={{ hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.06 } } }}
            className="flex-1 min-w-0"
          >
            {/* ─── Verre & Lumière hero: tiles + dial + trend, chrome sphere behind (desktop) ─── */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }} className="relative">
              {isXl && (
                <Suspense fallback={null}>
                  <div className="pointer-events-none absolute right-0 top-[54px] z-0 hidden xl:block h-[340px] w-[340px]" aria-hidden>
                    <DataSphere className="h-full w-full" />
                  </div>
                </Suspense>
              )}
              <div className="relative z-10">
                <GlassModeTiles onStartExam={() => handleStartExam()} />
                <div className="flex flex-col items-center gap-4 xl:flex-row xl:items-center xl:gap-6">
                  <ReadinessDial
                    readiness={readinessPercent}
                    examDate={userProfile?.exam_date ?? null}
                    onSaveDate={async (d) => { await saveProfile({ exam_date: d }); }}
                  />
                  <ScoreTrendCard
                    exams={mockExams}
                    className="w-full xl:max-w-[400px] xl:mr-[210px] mb-4 sm:mb-6"
                  />
                </div>
              </div>
            </motion.div>

            {/* ─── User Profile Card + Inline Stats (mobile) ─── */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }} className="mb-4 sm:mb-6 bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] shadow-[0_8px_30px_-12px_rgba(0,85,164,0.12)] relative overflow-hidden">
              {/* Tricolor hairline */}
              <div aria-hidden className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-[#0055A4] via-white to-[#EF4135] opacity-80" />
              {/* Gradient mesh backdrop */}
              <div aria-hidden className="absolute inset-0 pointer-events-none opacity-70 dark:opacity-40"
                style={{ background: 'radial-gradient(420px 180px at 12% 0%, rgba(0,85,164,0.10), transparent 60%), radial-gradient(380px 200px at 88% 10%, rgba(239,65,53,0.06), transparent 60%), radial-gradient(300px 160px at 55% 100%, rgba(27,110,214,0.07), transparent 60%)' }} />
              <motion.div
                aria-hidden
                className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"
                animate={{ scale: [1, 1.15, 1], opacity: [0.7, 1, 0.7] }}
                transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
              />

              {/* Profile row */}
              <div className="p-4 sm:p-6 flex items-center gap-3 sm:gap-5">
                {/* Avatar wrapped in an SVG daily-goal progress ring */}
                <div className="relative shrink-0 w-[52px] h-[52px] sm:w-[96px] sm:h-[96px]">
                  <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full -rotate-90">
                    <defs>
                      <linearGradient id="heroRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#0055A4" />
                        <stop offset="60%" stopColor="#1B6ED6" />
                        <stop offset="100%" stopColor="#4D94E0" />
                      </linearGradient>
                    </defs>
                    <circle cx="50" cy="50" r="46" stroke="var(--dash-card-border)" strokeWidth="5" fill="none" />
                    <motion.circle
                      cx="50" cy="50" r="46"
                      stroke="url(#heroRingGrad)" strokeWidth="5" fill="none" strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 46}
                      initial={{ strokeDashoffset: 2 * Math.PI * 46 }}
                      animate={{ strokeDashoffset: (2 * Math.PI * 46) * (1 - Math.min(1, stats.dailyGoalTarget > 0 ? stats.dailyGoalCurrent / stats.dailyGoalTarget : 0)) }}
                      transition={{ duration: 1.4, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
                      style={{ filter: 'drop-shadow(0 0 4px rgba(27,110,214,0.45))' }}
                    />
                  </svg>
                  <div className="absolute inset-[7px] sm:inset-[9px] rounded-full overflow-hidden ring-2 ring-[var(--dash-card)] shadow-lg">
                    {displayAvatar ? (
                      <img src={displayAvatar} alt="Avatar" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-300 flex items-center justify-center font-bold text-lg sm:text-2xl">
                        {firstName.charAt(0)}
                      </div>
                    )}
                  </div>
                  {/* Streak flame badge */}
                  {stats.streak > 0 && (
                    <motion.div
                      initial={{ scale: 0, rotate: -30 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.9 }}
                      className="absolute -bottom-0.5 -right-0.5 sm:bottom-0 sm:right-0 flex items-center gap-0.5 rounded-full bg-gradient-to-br from-[#F59E0B] to-[#F97316] text-white text-[9px] sm:text-[11px] font-bold pl-1 pr-1.5 py-0.5 shadow-[0_2px_8px_rgba(245,158,11,0.5)] ring-2 ring-[var(--dash-card)]"
                      title={t('dashboard.streak.days').replace('{count}', String(stats.streak))}
                    >
                      <Flame className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
                      {stats.streak}
                    </motion.div>
                  )}
                </div>

                <div className="flex-1 min-w-0 z-10">
                  <div className="flex items-start justify-between gap-2">
                    <h1 className="text-base sm:text-2xl md:text-3xl font-bold text-[var(--dash-text)] tracking-tight truncate">
                      {new Date().getHours() >= 18 ? t('dashboard.greeting.evening') : t('dashboard.greeting.morning')},{' '}
                      <span className="bg-gradient-to-r from-[#0055A4] to-[#1B6ED6] bg-clip-text text-transparent">{firstName}</span>{' '}
                      <span className="inline-block animate-wave origin-bottom-right">👋</span>
                    </h1>
                    <div className="sm:hidden shrink-0 mt-0.5">
                      <NotificationBell align="right" />
                    </div>
                  </div>
                  <p className="hidden sm:block text-sm text-[var(--dash-text-muted)] mt-0.5 font-medium">
                    {stats.dailyGoalCurrent >= stats.dailyGoalTarget
                      ? t('dashboard.daily.reached')
                      : t('dashboard.daily.remaining')
                          .replace('{count}', String(Math.max(0, stats.dailyGoalTarget - stats.dailyGoalCurrent)))
                          .replace('{s}', stats.dailyGoalTarget - stats.dailyGoalCurrent > 1 ? 's' : '')}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mt-1.5 sm:mt-3">
                    {/* Tier Badge */}
                    {isLifetime ? (
                      <div className="inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border bg-violet-100 text-violet-700 border-violet-200">
                        <Sparkles className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> {t('dashboard.tier.lifetime')}
                      </div>
                    ) : isPremium ? (
                      <div className="inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border bg-amber-100 text-amber-700 border-amber-200">
                        <Crown className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> {t('dashboard.tier.premium')}
                      </div>
                    ) : isStandardOrAbove ? (
                      <div className="inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border bg-[#f04e42]/10 text-[#f04e42] border-[#f04e42]/20">
                        <Sparkles className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> {t('dashboard.tier.standard')}
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border bg-[#f04e42]/10 text-[#f04e42] border-[#f04e42]/20">
                        {t('dashboard.tier.free')}
                      </div>
                    )}

                    {/* Goal Badge */}
                    <motion.button
                      whileHover={{ y: -1, scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setShowGoalModal(true)}
                      className="inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border border-[var(--dash-card-border)] bg-[var(--dash-card)] text-[var(--dash-text-muted)] hover:border-[#0055A4]/40 hover:text-[#0055A4] transition-colors shadow-sm"
                    >
                      <Target className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#0055A4]" />
                      <span className="hidden sm:inline">{t('dashboard.goal.prefix')}</span>{personaGoalLabel}
                    </motion.button>
                  </div>
                </div>
              </div>

              {/* Inline Stats Strip — mobile only */}
              <div className="sm:hidden border-t border-[var(--dash-card-border)] grid grid-cols-3 divide-x divide-[var(--dash-card-border)]">
                {/* Success Rate */}
                <div className="flex flex-col items-center py-3 gap-0.5">
                  <span className="text-lg font-bold text-[#0055A4]">{stats.successRate}%</span>
                  <span className="text-[9px] font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">{t('dashboard.stats.success')}</span>
                </div>
                {/* Streak */}
                <div className="flex flex-col items-center py-3 gap-0.5">
                  <div className="flex items-center gap-1">
                    <Flame className={`h-4 w-4 ${stats.streak > 0 ? 'text-[#F59E0B]' : 'text-[var(--dash-text-muted)]'}`} />
                    <span className="text-lg font-bold text-[var(--dash-text)]">{stats.streak}</span>
                  </div>
                  <span className="text-[9px] font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">{t('dashboard.stats.streak')}</span>
                </div>
                {/* Daily Goal */}
                <div className="flex flex-col items-center py-3 gap-0.5">
                  <span className="text-lg font-bold text-[#22C55E]">{stats.dailyGoalCurrent}/{stats.dailyGoalTarget}</span>
                  <span className="text-[9px] font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">{t('dashboard.stats.daily')}</span>
                </div>
              </div>
            </motion.div>

            {showPromoCard && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 20 }}
                className="mb-6 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 rounded-2xl p-5 md:p-6 text-white border border-indigo-500/20 shadow-[0_8px_30px_rgba(99,102,241,0.2)] relative overflow-hidden"
              >
                {/* Decorative glowing blobs */}
                <div className="absolute -top-12 -left-12 w-32 h-32 bg-white/10 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-12 -right-12 w-40 h-40 bg-indigo-400/20 rounded-full blur-3xl pointer-events-none" />

                <div className="flex flex-col md:flex-row items-center md:items-start gap-4 z-10 relative">
                  <div className="bg-white/10 p-3 rounded-2xl shrink-0 backdrop-blur-md shadow-inner animate-pulse">
                    <Sparkles className="h-8 w-8 text-yellow-300 fill-yellow-300" />
                  </div>
                  <div className="flex-1 text-center md:text-left">
                    <h3 className="text-lg md:text-xl font-bold tracking-wide">
                      {t('dashboard.promotion.title')}
                    </h3>
                    <p className="text-sm text-blue-100 mt-1.5 leading-relaxed max-w-2xl font-medium">
                      {currentGoal === 'csp' 
                        ? t('dashboard.promotion.csp_to_cr') 
                        : t('dashboard.promotion.cr_to_nat')}
                    </p>
                    <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-4">
                      <Button
                        onClick={handleUpgradeGoal}
                        className="bg-white text-indigo-700 hover:bg-blue-50 font-bold px-5 py-2.5 rounded-xl transition-all duration-300 transform hover:scale-[1.03] active:scale-[0.98] shadow-md flex items-center gap-1.5"
                      >
                        {t('dashboard.promotion.upgrade_btn')}
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={handleDismissPromo}
                        className="text-blue-100 hover:text-white hover:bg-white/10 font-medium px-4 py-2.5 rounded-xl transition-colors"
                      >
                        {t('dashboard.promotion.dismiss')}
                      </Button>
                    </div>
                  </div>
                  <button 
                    onClick={handleDismissPromo}
                    className="absolute top-2 right-2 md:relative md:top-auto md:right-auto text-blue-200 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors"
                    aria-label="Close"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </motion.div>
            )}

            {/* Stat Cards & Readiness — desktop only (hidden on mobile, merged into profile card above) */}
            <motion.div variants={{ hidden: { opacity: 0 }, visible: { opacity: 1 } }} className="hidden sm:block">
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 mb-6 sm:mb-8 items-stretch">
                <div className="lg:col-span-3">
                  <StatCards
                    successRate={stats.successRate}
                    streak={stats.streak}
                    dailyGoalCurrent={stats.dailyGoalCurrent}
                    dailyGoalTarget={stats.dailyGoalTarget}
                  />
                </div>
                <div className="lg:col-span-1">
                  <ExamReadinessCard
                    successRate={stats.successRate}
                    totalExams={stats.examHistory.length}
                    themeStats={Object.fromEntries(
                      stats.domainMastery.map(d => {
                        const themeKey =
                          d.dbCategory.includes('History') ? 'histoire' :
                          d.dbCategory.includes('Institutional') ? 'institutions' :
                          d.dbCategory.includes('Principles') ? 'valeurs' :
                          d.dbCategory.includes('Rights') ? 'symboles' :
                          d.dbCategory.includes('Living') ? 'europe' : d.dbCategory;
                        return [themeKey, { correct: d.correct, total: d.total }];
                      })
                    )}
                  />
                </div>
              </div>
            </motion.div>

            {/* Onboarding Checklist Guide */}
            <div data-tour="checklist"><OnboardingChecklist stats={stats} /></div>

            {/* Next Recommended Study Action (Funnel) */}
            <NextActionCard stats={stats} />

            {/* Daily Question */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }} className="mb-6">
              <DailyQuestionCard />
            </motion.div>

            {/* Revision Card — wrong answers drill */}
            {stats.wrongQuestionsCount > 0 && (
              <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }}>
                <RevisionCard
                  wrongQuestionsCount={stats.wrongQuestionsCount}
                  isStandardOrAbove={isStandardOrAbove}
                  onGate={() => openGate('standard')}
                />
              </motion.div>
            )}

            {/* Parcours Card — Real progress */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }}>
              <div data-tour="parcours"><ParcoursCard /></div>
            </motion.div>

            {/* Révision du jour — SM-2 spaced repetition */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }} className="mb-6">
              <div data-tour="revision" className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] p-5 shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-[var(--dash-text)] flex items-center gap-2">
                      <span className="text-lg">🧠</span> {t('dashboard.revision.title')}
                    </h3>
                    <p className="text-xs text-[var(--dash-text-muted)] mt-1">
                      {t('dashboard.revision.desc')}
                    </p>
                  </div>
                  <Button
                    onClick={() => navigate('/quiz?mode=revision')}
                    className="bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold rounded-xl h-10 px-5 text-sm"
                  >
                    {t('dashboard.revision.btn')}
                  </Button>
                </div>
              </div>
            </motion.div>

            {/* Referral Section */}
            {user && (
              <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }} className="mb-6">
                <ReferralSection
                  referralCode={generateReferralCode(user.id)}
                  referralCount={0}
                />
              </motion.div>
            )}

            {/* Category Grid — Real mastery % */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }}>
              <div className="mb-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-bold text-[var(--dash-text)]" data-tour="categories">{t('dashboard.categories.title')}</h3>
                  {/* Desktop nav arrows */}
                  <div className="hidden sm:flex gap-2">
                    <button
                      onClick={() => setCatOffset(o => Math.max(0, o - 1))}
                      disabled={catOffset === 0}
                      className="w-8 h-8 rounded-full border border-[var(--dash-card-border)] flex items-center justify-center disabled:opacity-30 hover:border-[#0055A4] hover:text-[#0055A4] transition-all"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setCatOffset(o => Math.min(Object.keys(CATEGORY_MAP).length - 3, o + 1))}
                      disabled={catOffset >= Object.keys(CATEGORY_MAP).length - 3}
                      className="w-8 h-8 rounded-full border border-[var(--dash-card-border)] flex items-center justify-center disabled:opacity-30 hover:border-[#0055A4] hover:text-[#0055A4] transition-all"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {/* Mobile: horizontal swipe */}
                <div className="flex sm:hidden gap-3 overflow-x-auto snap-x snap-mandatory pb-2 scrollbar-hide">
                  {Object.entries(CATEGORY_MAP).map(([cat, info], idx) => {
                    const masteryPercent = getMasteryForCategory(info.dbCategory);
                    return (
                      <motion.div
                        key={cat}
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ delay: idx * 0.05 }}
                        className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] shadow-[0_2px_10px_rgba(0,0,0,0.03)] flex flex-col overflow-hidden snap-center shrink-0 w-[72vw] max-w-[280px]"
                      >
                        <div className="relative w-full h-[150px] overflow-hidden">
                          <img src={info.image} alt={t(info.imageAltKey)} className="w-full h-full object-cover" loading="lazy" />
                          {tier !== 'premium' && (
                            <span className="absolute top-2.5 right-2.5 bg-amber-500/90 backdrop-blur-sm text-white text-[9px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider shadow-lg">Premium</span>
                          )}
                        </div>
                        <div className="p-4 flex flex-col flex-1">
                          <h4 className="font-bold text-sm text-[var(--dash-text)] mb-1.5 flex items-center gap-1.5">
                            <span className="text-base">{info.emoji}</span>
                            {t(info.labelKey)}
                          </h4>
                          <p className="text-xs text-[var(--dash-text-muted)] font-medium mb-4 flex-1 line-clamp-2">{t(info.descKey)}</p>
                          <div className="space-y-2.5 mt-auto">
                            <div className="flex justify-between items-center text-[10px] font-bold text-[var(--dash-text-muted)] uppercase tracking-widest">
                              <span>{t('dashboard.categories.progression')}</span>
                              <span className="text-[#0055A4]">{masteryPercent}%</span>
                            </div>
                            <div className="h-1.5 w-full bg-[var(--dash-surface)] rounded-full overflow-hidden">
                              <motion.div initial={{ width: 0 }} animate={{ width: `${masteryPercent}%` }} transition={{ duration: 0.8, delay: 0.2 + idx * 0.1, ease: "easeOut" }} className="h-full bg-[#0055A4] rounded-full" />
                            </div>
                            <Button onClick={() => handleStartExam(cat)} variant="outline" className="w-full border-[var(--dash-card-border)] hover:border-[#0055A4] bg-transparent text-[var(--dash-text)] hover:text-[#0055A4] hover:bg-blue-500/5 font-bold rounded-xl h-9 text-sm transition-all gap-1.5">
                              {tier !== 'premium' && <Lock className="h-3.5 w-3.5 text-slate-400" />}
                              {t('dashboard.categories.practice')}
                            </Button>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
                {/* Desktop: 3-col carousel */}
                <div className="hidden sm:grid sm:grid-cols-3 gap-4">
                  {Object.entries(CATEGORY_MAP).slice(catOffset, catOffset + 3).map(([cat, info], idx) => {
                    const masteryPercent = getMasteryForCategory(info.dbCategory);
                    return (
                      <motion.div
                        key={cat}
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ delay: idx * 0.05 }}
                        whileHover={{ y: -3, boxShadow: "0 10px 28px rgba(0,0,0,0.08)" }}
                        className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] shadow-[0_2px_10px_rgba(0,0,0,0.03)] flex flex-col overflow-hidden"
                      >
                        {/* Category Image Banner */}
                        <div className="relative w-full h-[150px] overflow-hidden">
                          <img
                            src={info.image}
                            alt={t(info.imageAltKey)}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                          {tier !== 'premium' && (
                            <span className="absolute top-2.5 right-2.5 bg-amber-500/90 backdrop-blur-sm text-white text-[9px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider shadow-lg">Premium</span>
                          )}
                        </div>
                        <div className="p-4 flex flex-col flex-1">
                          <h4 className="font-bold text-sm text-[var(--dash-text)] mb-1.5 flex items-center gap-1.5">
                            <span className="text-base">{info.emoji}</span>
                            {t(info.labelKey)}
                          </h4>
                          <p className="text-xs text-[var(--dash-text-muted)] font-medium mb-4 flex-1 line-clamp-2">{t(info.descKey)}</p>

                          <div className="space-y-2.5 mt-auto">
                            <div className="flex justify-between items-center text-[10px] font-bold text-[var(--dash-text-muted)] uppercase tracking-widest">
                              <span>{t('dashboard.categories.progression')}</span>
                              <span className="text-[#0055A4]">{masteryPercent}%</span>
                            </div>
                            <div className="h-1.5 w-full bg-[var(--dash-surface)] rounded-full overflow-hidden">
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${masteryPercent}%` }}
                                transition={{ duration: 0.8, delay: 0.2 + idx * 0.1, ease: "easeOut" }}
                                className="h-full bg-[#0055A4] rounded-full"
                              />
                            </div>
                            <Button
                              onClick={() => handleStartExam(cat)}
                              variant="outline"
                              className="w-full border-[var(--dash-card-border)] hover:border-[#0055A4] bg-transparent text-[var(--dash-text)] hover:text-[#0055A4] hover:bg-blue-500/5 font-bold rounded-xl h-9 text-sm transition-all gap-1.5"
                            >
                              {tier !== 'premium' && <Lock className="h-3.5 w-3.5 text-slate-400" />}
                              {t('dashboard.categories.practice')}
                            </Button>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
            {/* Tabs */}
            <motion.div variants={{ hidden: { opacity: 0, y: 16 }, visible: { opacity: 1, y: 0 } }}>
              <DashboardTabs>
                {/* Resume study — real parcours data */}
                {(() => {
                  const completedCount = Object.values(parcoursProgress).filter(p => p.status === 'completed').length;
                  const nextClass = parcoursClasses.find(c => parcoursProgress[c.id]?.status !== 'completed');
                  const total = parcoursClasses.length || 100;
                  const pct = total > 0 ? Math.round((completedCount / total) * 100) : 0;
                  return (
                    <ResumeStudyCard
                      chapterTitle={nextClass ? nextClass.title : 'Parcours terminé'}
                      chapterNumber={nextClass?.class_number ?? total}
                      totalChapters={total}
                      progressPercent={pct}
                    />
                  );
                })()}

                {/* Analytics row — Real data */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                  <WeeklyActivityChart data={stats.weeklyActivity} />
                  <DomainMasteryBars domains={stats.domainMastery} />
                </div>

                {/* Weakness drill — Real data */}
                <WeaknessDrillCard alerts={stats.weaknessAlerts} />

                {/* Recommended Exam */}
                <motion.div
                  whileHover={{ y: -2 }}
                  data-tour="exam" className="bg-[var(--dash-card)] rounded-2xl border-2 border-[#0055A4] p-5 md:p-6 shadow-[0_4px_20px_rgba(0,85,164,0.06)] mb-8 relative overflow-hidden"
                >
                  <div className="absolute top-0 right-0 p-3">
                    <span className="bg-blue-500/10 text-[#0055A4] text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-widest">{t('dashboard.exam.badge')}</span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-[var(--dash-text)] mb-1.5 mt-3">{t('dashboard.exam.title')}</h2>
                  <p className="text-xs sm:text-sm text-[var(--dash-text-muted)] font-medium mb-4 sm:mb-5 max-w-lg">
                    {t('dashboard.exam.desc')}
                  </p>
                  <div className="flex flex-wrap items-center gap-5 mb-6">
                    {[
                      { icon: FileText, text: t('dashboard.exam.questions') },
                      { icon: Clock, text: t('dashboard.exam.duration') },
                      { icon: Target, text: t('dashboard.exam.threshold') },
                    ].map(({ icon: Icon, text }) => (
                      <div key={text} className="flex items-center gap-1.5">
                        <Icon className="h-4 w-4 text-[var(--dash-text-muted)]" />
                        <span className="text-sm font-semibold text-[var(--dash-text)]">{text}</span>
                      </div>
                    ))}
                  </div>
                  <Button
                    onClick={() => handleStartExam()}
                    className="w-full sm:w-auto bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold rounded-xl h-11 px-8 shadow-[0_4px_14px_rgba(0,85,164,0.25)] hover:-translate-y-0.5 transition-all"
                  >
                    {t('dashboard.exam.btn')}
                  </Button>
                </motion.div>

              </DashboardTabs>
            </motion.div>
          </motion.div>

          {/* ═══════ RIGHT COLUMN — Real data ═══════ */}
          <DashboardRightSidebar
            tier={tier}
            onUpgrade={() => openGate('premium')}
            recentActivity={stats.recentActivity}
            totalXP={stats.totalXP}
            leaderboard={stats.leaderboard}
            currentUserRank={stats.currentUserRank}
            currentUserElo={stats.currentUserElo}
            currentUserGoalType={userProfile?.goal_type ?? null}
          />
        </div>
      </main>

      <SubscriptionGate open={showGate} onOpenChange={setShowGate} requiredTier={gateTier} featureLabel={gateTier === 'premium' ? t('gate.feat4') : t('gate.feat2')} />

      <GuidedTour />

      {/* Goal Modal */}
      <Dialog open={showGoalModal} onOpenChange={setShowGoalModal}>
        <DialogContent className="sm:max-w-md p-0 rounded-2xl overflow-hidden bg-[var(--dash-card)] border border-[var(--dash-card-border)] shadow-2xl">
          <div className="p-6">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-[var(--dash-text)]">{t('dashboard.goal.title')}</h2>
              <button onClick={() => setShowGoalModal(false)} className="h-8 w-8 rounded-full bg-[var(--dash-surface)] hover:bg-[var(--dash-card-border)] flex items-center justify-center text-[var(--dash-text-muted)] transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              {([
                { value: 'naturalisation' as GoalType, label: t('dashboard.goal.option.nat.label'), desc: t('dashboard.goal.option.nat.desc') },
                { value: 'carte_resident' as GoalType, label: t('dashboard.goal.option.cr.label'), desc: t('dashboard.goal.option.cr.desc') },
                { value: 'csp' as GoalType, label: t('dashboard.goal.option.csp.label'), desc: t('dashboard.goal.option.csp.desc') },
              ]).map(goal => {
                const isActive = userProfile?.goal_type === goal.value;
                return (
                  <button
                    key={goal.value}
                    disabled={savingGoal}
                    onClick={async () => { setSavingGoal(true); await saveProfile({ goal_type: goal.value }); setSavingGoal(false); setShowGoalModal(false); }}
                    className={`w-full flex items-center gap-4 rounded-xl border-2 p-4 text-left transition-all hover:-translate-y-0.5 ${isActive ? 'border-[#0055A4] bg-blue-500/5' : 'border-[var(--dash-card-border)] hover:border-[#0055A4]/40'}`}
                  >
                    <div className={`flex-shrink-0 h-10 w-10 rounded-xl flex items-center justify-center transition-colors ${isActive ? 'bg-[#0055A4] text-white' : 'bg-blue-500/10 text-[#0055A4]'}`}>
                      <Target className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-[var(--dash-text)]">{goal.label}</p>
                      <p className="text-sm text-[var(--dash-text-muted)] mt-0.5">{goal.desc}</p>
                    </div>
                    {isActive && <Check className="h-5 w-5 text-[#0055A4] flex-shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
