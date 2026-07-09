import { useState } from 'react';
import SEOHead from '@/components/SEOHead';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useSubscription } from '@/hooks/useSubscription';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useLanguage } from '@/contexts/LanguageContext';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import LearnSidebar from '@/components/learn/LearnSidebar';
import TodayPlan from '@/components/learn/TodayPlan';
import ThemesGrid, { THEMES } from '@/components/learn/ThemesGrid';
import MockExamBanner from '@/components/learn/MockExamBanner';
import DashboardRightSidebar from '@/components/learn/DashboardRightSidebar';
import OnboardingChecklist from '@/components/learn/OnboardingChecklist';
import ReadinessDial from '@/components/learn/ReadinessDial';
import GlassModeTiles from '@/components/learn/GlassModeTiles';
import ScoreTrendCard from '@/components/learn/ScoreTrendCard';
import { useMinWidth } from '@/hooks/use-mobile';
import { lazy, Suspense } from 'react';
import GuidedTour from '@/components/learn/GuidedTour';
import SubscriptionGate from '@/components/SubscriptionGate';
import NotificationBell from '@/components/notifications/NotificationBell';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Target, X, Check, Sparkles, ChevronRight } from 'lucide-react';
import type { GoalType } from '@/hooks/useUserProfile';

// three.js hero graphic — lazy so the 3D bundle never blocks the dashboard
const DataSphere = lazy(() => import('@/components/learn/DataSphere'));

export default function LearningDashboard() {
  const { tier, isPremium, isStandardOrAbove, isLifetime, loading: tierLoading } = useSubscription();
  const isXl = useMinWidth(1280); // JS gate — phones never load the 3D bundle
  const navigate = useNavigate();
  const { profile: userProfile, loading: profileLoading, saveProfile } = useUserProfile();
  const stats = useDashboardStats();
  const { t } = useLanguage();

  const [showGate, setShowGate] = useState(false);
  const [gateTier, setGateTier] = useState<'standard' | 'premium'>('standard');
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);

  // ── Level-up promotion (3 passed mock exams in a row on CSP/CR) ──
  const [promoDismissed, setPromoDismissed] = useState(() => sessionStorage.getItem('level_promo_dismissed') === 'true');
  const currentGoal = userProfile?.goal_type;
  const isCspOrCr = currentGoal === 'csp' || currentGoal === 'carte_resident';
  const mockExams = [...(stats.examHistory || [])]
    .filter(e => e.mode === 'exam')
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const hasThreeExamPassingStreak = mockExams.length >= 3 && mockExams.slice(0, 3).every(e =>
    e.passed || (e.score / (e.totalQuestions || 40)) >= 0.8
  );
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
    const nextGoalMap: Record<string, GoalType> = { csp: 'carte_resident', carte_resident: 'naturalisation' };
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

  const handleStartExam = (themeKey?: string) => {
    if (tier === 'free' && !stats.canTakeExamFree) { openGate('standard'); return; }
    if (themeKey && !isPremium) { openGate('premium'); return; }
    if (themeKey) {
      const dbCategory = THEMES.find(th => th.key === themeKey)?.dbCategory || themeKey;
      navigate(`/quiz?category=${encodeURIComponent(dbCategory)}`);
    } else {
      navigate('/quiz?mode=exam&limit=40');
    }
  };

  // ── Loading skeleton (matches the new layout) ──
  if (stats.loading || tierLoading || profileLoading) {
    return (
      <div className="flex min-h-screen vl-ambient">
        <LearnSidebar />
        <div className="flex-1 md:ml-[260px] pb-24 md:pb-8 flex justify-center">
          <div className="w-full max-w-[1280px] px-4 md:px-6 lg:px-8 py-6 md:py-8 space-y-5 animate-pulse">
            <div className="h-[280px] rounded-[28px] bg-gradient-to-br from-[#0055A4]/15 to-[#1B6ED6]/10" />
            <div className="flex flex-col xl:flex-row gap-5">
              <div className="flex-1 space-y-5">
                <div className="h-[240px] rounded-[24px] bg-[var(--dash-card)] border border-[var(--dash-card-border)]" />
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {[...Array(3)].map((_, i) => <div key={i} className="h-[260px] rounded-[22px] bg-[var(--dash-card)] border border-[var(--dash-card-border)]" />)}
                </div>
              </div>
              <div className="w-full xl:w-[330px] space-y-5">
                <div className="h-[72px] rounded-[22px] bg-[var(--dash-card)] border border-[var(--dash-card-border)]" />
                <div className="h-[300px] rounded-[22px] bg-[var(--dash-card)] border border-[var(--dash-card-border)]" />
              </div>
            </div>
          </div>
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

  return (
    <div className="flex min-h-screen vl-ambient transition-colors duration-300 overflow-x-hidden">
      <SEOHead titleKey="seo.dashboardTitle" descriptionKey="seo.dashboardDesc" path="/learn" noindex />
      <LearnSidebar />

      <main className="flex-1 md:ml-[260px] pb-24 md:pb-10 flex justify-center overflow-x-hidden">
        <div className="w-full max-w-[1280px] px-4 md:px-6 lg:px-8 py-5 md:py-8">

          {/* Mobile-only notification row */}
          <div className="sm:hidden flex justify-end mb-3">
            <NotificationBell align="right" />
          </div>

          {/* ═══ ZONE A · Verre & Lumière hero: tiles + readiness % dial + trend (approved), chrome sphere behind on xl ═══ */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="relative">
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
                  className="w-full xl:max-w-[400px] xl:mr-[210px]"
                />
              </div>
            </div>
          </motion.div>

          {/* Level-up promo — slim contextual banner */}
          {showPromoCard && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 flex items-center gap-3 rounded-2xl border border-indigo-500/25 bg-gradient-to-r from-indigo-500/10 to-violet-500/5 px-4 py-3"
            >
              <Sparkles className="h-5 w-5 text-indigo-500 shrink-0" />
              <p className="flex-1 text-xs sm:text-sm font-medium text-[var(--dash-text)] min-w-0">
                {currentGoal === 'csp' ? t('dashboard.promotion.csp_to_cr') : t('dashboard.promotion.cr_to_nat')}
              </p>
              <Button onClick={handleUpgradeGoal} size="sm" className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl h-9 px-4 text-xs gap-1">
                {t('dashboard.promotion.upgrade_btn')}
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <button onClick={handleDismissPromo} aria-label={t('dashboard.promotion.dismiss')} className="shrink-0 p-1.5 rounded-lg text-[var(--dash-text-muted)] hover:bg-[var(--dash-surface)] transition-colors">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}

          <div className="mt-5 flex flex-col xl:flex-row gap-5">
            {/* ═══ Center column ═══ */}
            <div className="flex-1 min-w-0 flex flex-col gap-5">

              {/* First-steps checklist (new users; self-dismissing) */}
              <div data-tour="checklist"><OnboardingChecklist stats={stats} /></div>

              {/* ═══ ZONE B · Today's plan ═══ */}
              <TodayPlan stats={stats} onGate={openGate} />

              {/* ═══ ZONE C · Exam themes ═══ */}
              <ThemesGrid
                domainMastery={stats.domainMastery}
                isPremium={isPremium}
                onPractice={handleStartExam}
              />

              {/* Mock exam CTA + last result */}
              <MockExamBanner examHistory={stats.examHistory} onStart={() => handleStartExam()} />
            </div>

            {/* ═══ Right rail ═══ */}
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
