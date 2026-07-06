import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Globe, Zap, Trophy, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecentActivityLog from './RecentActivityLog';
import type { ActivityItem, LeaderboardEntry } from '@/hooks/useDashboardStats';
import type { SubscriptionTier } from '@/hooks/useSubscription';
import { useLanguage } from '@/contexts/LanguageContext';

interface DashboardRightSidebarProps {
    tier: SubscriptionTier;
    onUpgrade: () => void;
    recentActivity: ActivityItem[];
    totalXP: number;
    leaderboard: LeaderboardEntry[];
    currentUserRank: number;
    currentUserElo: number;
    currentUserGoalType?: string | null;
}

export default function DashboardRightSidebar({
    tier,
    onUpgrade,
    recentActivity,
    totalXP,
    leaderboard,
    currentUserRank,
    currentUserElo,
    currentUserGoalType,
}: DashboardRightSidebarProps) {
    const { t, language } = useLanguage();
    const reduced = useReducedMotion();
    const goalLabelKey = (g?: string | null) =>
        g === 'naturalisation' ? 'dashboard.goal.option.nat.label'
        : g === 'carte_resident' ? 'dashboard.goal.option.cr.label'
        : g === 'csp' ? 'dashboard.goal.option.csp.label'
        : null;
    const formattedXP = language === 'ar' ? totalXP.toLocaleString('ar-EG') : totalXP.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US');

    return (
        <motion.aside
            initial="hidden" animate="visible"
            variants={{ hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.25 } } }}
            className="w-full xl:w-[330px] flex-shrink-0 flex flex-col gap-5"
        >
            {/* ── Score strip: XP · rank · ELO ── */}
            <motion.div
                variants={{ hidden: { opacity: 0, x: 20 }, visible: { opacity: 1, x: 0 } }}
                className="bg-gradient-to-br from-[#0055A4] to-[#1B6ED6] rounded-[22px] p-4 shadow-[0_14px_34px_-16px_rgba(0,85,164,0.6)] text-white relative overflow-hidden"
            >
                <div aria-hidden className="absolute -right-6 -top-8 w-28 h-28 bg-white/10 rounded-full blur-2xl" />
                <div className="relative z-10 grid grid-cols-3 divide-x divide-white/15">
                    <div className="px-1 text-center">
                        <p className="text-lg font-black tabular-nums leading-tight flex items-center justify-center gap-1">
                            <Zap className="h-3.5 w-3.5 text-amber-300" />{formattedXP}
                        </p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-white/60 mt-0.5">XP</p>
                    </div>
                    <div className="px-1 text-center">
                        <p className="text-lg font-black tabular-nums leading-tight">#{currentUserRank}</p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-white/60 mt-0.5">{t('dashboard.rail.rank')}</p>
                    </div>
                    <div className="px-1 text-center">
                        <p className="text-lg font-black tabular-nums leading-tight">{currentUserElo}</p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-white/60 mt-0.5">ELO</p>
                    </div>
                </div>
            </motion.div>

            {/* ── Leaderboard ── */}
            <motion.div
                variants={{ hidden: { opacity: 0, x: 20 }, visible: { opacity: 1, x: 0 } }}
                className="bg-[var(--dash-card)] rounded-[22px] border border-[var(--dash-card-border)] p-5 shadow-[0_2px_12px_rgba(0,0,0,0.04)] relative overflow-hidden"
            >
                <div className="flex items-center justify-between mb-4">
                    <h3 className="font-bold text-[var(--dash-text)] text-sm flex items-center gap-2">
                        <Trophy className="h-4 w-4 text-amber-500 fill-amber-500/20" />
                        {t('dashboard.right.eloLeaderboard')}
                    </h3>
                    <span className="text-[10px] font-bold text-blue-600 bg-blue-50 dark:bg-blue-950 px-2 py-0.5 rounded-full uppercase tracking-wider">
                        Top 5
                    </span>
                </div>

                <div className="space-y-2">
                    {leaderboard.map((entry) => {
                        const rankColors: Record<number, string> = {
                            1: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/20',
                            2: 'bg-slate-300/20 text-slate-500 dark:text-slate-400 border-slate-300/30',
                            3: 'bg-amber-600/10 text-amber-700 dark:text-amber-500 border-amber-600/20',
                        };
                        const badgeStyle = rankColors[entry.rank] || 'bg-[var(--dash-surface)] text-[var(--dash-text-muted)] border-[var(--dash-card-border)]';

                        return (
                            <motion.div
                                key={entry.id}
                                whileHover={reduced ? undefined : { x: 3 }}
                                className={`flex items-center justify-between p-2 rounded-xl border transition-colors ${entry.isCurrentUser ? 'bg-blue-500/5 border-blue-500/30 shadow-sm' : 'border-transparent hover:bg-[var(--dash-surface)]'}`}
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className={`h-6 w-6 rounded-lg border text-xs font-bold flex items-center justify-center shrink-0 ${badgeStyle}`}>
                                        {entry.rank}
                                    </div>
                                    <div className="h-7 w-7 rounded-full overflow-hidden bg-blue-50 dark:bg-blue-950 border border-[var(--dash-card-border)] shrink-0 flex items-center justify-center font-bold text-xs text-blue-600 dark:text-blue-300">
                                        {entry.avatarUrl ? (
                                            <img src={entry.avatarUrl} alt="" className="h-full w-full object-cover" />
                                        ) : (
                                            (entry.displayName || 'A').charAt(0).toUpperCase()
                                        )}
                                    </div>
                                    <div className="flex flex-col min-w-0">
                                        <span className={`text-xs font-semibold truncate ${entry.isCurrentUser ? 'text-blue-600 dark:text-blue-400 font-bold' : 'text-[var(--dash-text)]'}`}>
                                            {(entry.displayName || 'Apprenant').split('@')[0]}{entry.isCurrentUser && ` (${t('dashboard.right.you')})`}
                                        </span>
                                        {goalLabelKey(entry.goalType) && (
                                            <span className="flex items-center gap-1 text-[10px] text-[var(--dash-text-muted)] truncate">
                                                <Target className="h-2.5 w-2.5 shrink-0 text-[#0055A4]" />
                                                {t(goalLabelKey(entry.goalType)!)}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-xs font-bold text-[var(--dash-text)] tabular-nums">{entry.eloRating}</span>
                                    <span className="text-[9px] font-bold text-[var(--dash-text-muted)]">ELO</span>
                                </div>
                            </motion.div>
                        );
                    })}

                    {!leaderboard.some(e => e.isCurrentUser) && (
                        <>
                            <div className="border-t border-dashed border-[var(--dash-card-border)] my-2" />
                            <div className="flex items-center justify-between p-2 rounded-xl border bg-blue-500/5 border-blue-500/30 shadow-sm">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="h-6 w-6 rounded-lg border text-xs font-bold flex items-center justify-center shrink-0 bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20">
                                        {currentUserRank}
                                    </div>
                                    <div className="flex flex-col min-w-0">
                                        <span className="text-xs font-bold text-blue-600 dark:text-blue-400 truncate">
                                            {t('dashboard.right.you')}
                                        </span>
                                        {goalLabelKey(currentUserGoalType) && (
                                            <span className="flex items-center gap-1 text-[10px] text-[var(--dash-text-muted)] truncate">
                                                <Target className="h-2.5 w-2.5 shrink-0 text-[#0055A4]" />
                                                {t(goalLabelKey(currentUserGoalType)!)}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-xs font-bold text-[var(--dash-text)] tabular-nums">{currentUserElo}</span>
                                    <span className="text-[9px] font-bold text-[var(--dash-text-muted)]">ELO</span>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </motion.div>

            {/* ── Recent Activity ── */}
            <motion.div variants={{ hidden: { opacity: 0, x: 20 }, visible: { opacity: 1, x: 0 } }}>
                <RecentActivityLog activities={recentActivity} />
            </motion.div>

            {/* ── Premium Upsell (single placement; lifetime = premium) ── */}
            {tier !== 'premium' && tier !== 'lifetime' && (
                <motion.div
                    variants={{ hidden: { opacity: 0, x: 20 }, visible: { opacity: 1, x: 0 } }}
                    className="bg-gradient-to-br from-[#0055A4] to-[#3B82F6] rounded-[22px] p-5 shadow-md text-white relative overflow-hidden group hover:shadow-lg transition-all"
                >
                    <div className="absolute -right-4 -top-4 w-24 h-24 bg-white/10 rounded-full blur-2xl group-hover:bg-white/20 transition-all" />
                    <div className="flex items-center gap-2 mb-3 relative z-10">
                        <Globe className="h-5 w-5 text-white/90" />
                        <h3 className="font-bold text-base">{t('dashboard.right.upgradeTitle')}</h3>
                    </div>
                    <p className="text-sm text-white/80 mb-5 font-medium leading-relaxed relative z-10">
                        {t('dashboard.right.upgradeDesc')}
                    </p>
                    <Button
                        onClick={onUpgrade}
                        className="w-full bg-white text-[#0055A4] hover:bg-white/90 font-bold border-0 shadow-sm rounded-xl py-5 relative z-10"
                    >
                        {t('dashboard.right.upgradeBtn')}
                        <ArrowRight className="h-4 w-4 ml-2" />
                    </Button>
                </motion.div>
            )}
        </motion.aside>
    );
}
