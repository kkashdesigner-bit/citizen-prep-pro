import { useState, useMemo, useRef, useEffect, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import SEOHead from '@/components/SEOHead';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile, GOAL_LABELS } from '@/hooks/useUserProfile';
import { useSubscription } from '@/hooks/useSubscription';
import { useParcours } from '@/hooks/useParcours';
import LearnSidebar from '@/components/learn/LearnSidebar';
import ModulePath from '@/components/parcours/ModulePath';
import SubscriptionGate from '@/components/SubscriptionGate';
import TierInfoPopup from '@/components/TierInfoPopup';
import TierMismatchPopup from '@/components/TierMismatchPopup';
import { Button } from '@/components/ui/button';
import { motion, AnimatePresence, useMotionValue, useTransform, animate, useReducedMotion } from 'framer-motion';
import {
    ArrowLeft, Route, Lock, CheckCircle2, Play, Trophy,
    Sparkles, Clock, BookOpen, ChevronRight, Star, ShieldCheck, Target
} from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useMinWidth } from '@/hooks/use-mobile';
import type { ParcoursMilestone } from '@/components/learn/CivicParcoursCanvas';

// three.js journey hero — lazy so the 3D bundle only loads on this page, desktop only
const CivicParcoursCanvas = lazy(() => import('@/components/learn/CivicParcoursCanvas'));

/* ─────────────── Module groupings ─────────────── */
const MODULES = [
    { number: 1,  label: 'Module 1 : Les Valeurs Fondamentales de la République', range: [1,  10], icon: '⚖️', color: '#0055A4' },
    { number: 2,  label: 'Module 2 : Les Symboles et Principes Républicains',      range: [11, 20], icon: '🇫🇷', color: '#1B6ED6' },
    { number: 3,  label: 'Module 3 : Le Pouvoir Exécutif',                         range: [21, 30], icon: '🏛️', color: '#7C3AED' },
    { number: 4,  label: 'Module 4 : Le Pouvoir Législatif et Judiciaire',         range: [31, 40], icon: '⚖️', color: '#6D28D9' },
    { number: 5,  label: 'Module 5 : Les Droits Fondamentaux',                     range: [41, 50], icon: '🛡️', color: '#0891B2' },
    { number: 6,  label: 'Module 6 : Les Devoirs et la Citoyenneté',               range: [51, 60], icon: '🤝', color: '#059669' },
    { number: 7,  label: 'Module 7 : L\'Histoire de France',                       range: [61, 70], icon: '📜', color: '#D97706' },
    { number: 8,  label: 'Module 8 : La Géographie et la Culture Française',       range: [71, 80], icon: '🗺️', color: '#B45309' },
    { number: 9,  label: 'Module 9 : Économie, Travail et Protection Sociale',     range: [81, 90], icon: '💼', color: '#DC2626' },
    { number: 10, label: 'Module 10 : Vie Quotidienne et Intégration',             range: [91, 100], icon: '🏠', color: '#EF4135' },
];

/* ─────────────── Mastery helpers ─────────────── */
function getMasteryInfo(score: number): { label: string; color: string; textColor: string; icon: typeof Star } {
    if (score >= 86) return { label: 'Maîtrisé', color: 'bg-amber-400/15', textColor: 'text-amber-500', icon: Trophy };
    if (score >= 70) return { label: 'En cours d\'acquisition', color: 'bg-emerald-500/10', textColor: 'text-emerald-500', icon: ShieldCheck };
    return { label: 'Non acquis', color: 'bg-red-500/10', textColor: 'text-red-500', icon: Star };
}

export default function ParcoursPage() {
    const navigate = useNavigate();
    const { user, loading: authLoading } = useAuth();
    const { profile, loading: profileLoading } = useUserProfile();
    const { tier, isPremium, loading: tierLoading } = useSubscription();
    const { classes, progress, loading: parcoursLoading } = useParcours();
    const { t } = useLanguage();
    const reduceMotion = useReducedMotion();
    const isDesktop = useMinWidth(1024); // JS gate — phones never load the 3D bundle

    const [showGate, setShowGate] = useState(false);
    const [gateTier, setGateTier] = useState<'standard' | 'premium'>('standard');
    const [showMismatch, setShowMismatch] = useState(false);
    const [mismatchFeature, setMismatchFeature] = useState('');
    const nextClassRef = useRef<HTMLDivElement | null>(null);

    // Sticky mini-HUD once the hero has scrolled away — "where am I on the road?"
    const [showHud, setShowHud] = useState(false);
    useEffect(() => {
        const onScroll = () => setShowHud(window.scrollY > 420);
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    const isLoading = authLoading || profileLoading || tierLoading || parcoursLoading;

    // Computations
    const completedCount = useMemo(
        () => Object.values(progress).filter(p => p.status === 'completed').length,
        [progress]
    );
    const totalClasses = classes.length || 100;
    const progressPercent = totalClasses > 0 ? Math.round((completedCount / totalClasses) * 100) : 0;

    const nextClass = useMemo(
        () => classes.find(c => progress[c.id]?.status !== 'completed') || classes[0],
        [classes, progress]
    );

    /* ─── Unlock logic (dynamic state derivation) ─── */
    const isUnlocked = (clazz: any) => {
        // Premium (and lifetime): can jump anywhere
        if (isPremium) return true;

        // Free: only Classes 1–4 are accessible (sequentially) — matches the
        // 200-question free pool enforced server-side by RLS
        if (tier === 'free') {
            if (clazz.class_number > 4) return false;
        }

        // Sequential: Class 1 always open, others need previous class completed WITH passing score
        if (clazz.class_number === 1) return true;
        const prevClass = classes.find(c => c.class_number === clazz.class_number - 1);
        if (!prevClass) return false;
        const prevProgress = progress[prevClass.id];
        // Must be completed AND have a passing score (>= 60%)
        return prevProgress?.status === 'completed' && (prevProgress?.score ?? 0) >= 60;
    };

    /* ── Verre & Lumière hero: count-up % + one 3D marble per module ── */
    const pctMv = useMotionValue(0);
    const pctText = useTransform(pctMv, (v) => String(Math.round(v)));
    useEffect(() => {
        if (isLoading) return;
        if (reduceMotion) { pctMv.set(progressPercent); return; }
        const controls = animate(pctMv, progressPercent, { duration: 1.2, ease: 'easeOut' });
        return () => controls.stop();
    }, [isLoading, progressPercent, reduceMotion, pctMv]);

    const moduleRefs = useRef<Record<number, HTMLDivElement | null>>({});
    const scrollToModule = (key: string) => {
        moduleRefs.current[Number(key)]?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    };
    const milestones: ParcoursMilestone[] = useMemo(() => MODULES.map((mod) => {
        const moduleClasses = classes.filter(c => c.class_number >= mod.range[0] && c.class_number <= mod.range[1]);
        const completed = moduleClasses.filter(c => progress[c.id]?.status === 'completed').length;
        const done = moduleClasses.length > 0 && completed === moduleClasses.length;
        const current = !!nextClass && nextClass.class_number >= mod.range[0] && nextClass.class_number <= mod.range[1];
        return {
            key: String(mod.number),
            label: mod.label.split(' : ')[1] ?? mod.label,
            icon: mod.icon,
            percent: moduleClasses.length > 0 ? Math.round((completed / moduleClasses.length) * 100) : 0,
            done,
            current,
            locked: moduleClasses.length > 0 && moduleClasses.every(c => !isUnlocked(c)),
        };
    }), [classes, progress, nextClass, tier, isPremium]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleClassClick = (clazz: any) => {
        if (isUnlocked(clazz)) {
            navigate(`/parcours/classe/${clazz.id}`);
        } else if (tier === 'standard') {
            // Standard user can't skip courses — show friendly mismatch popup
            setMismatchFeature('Accès libre entre les classes');
            setShowMismatch(true);
        } else {
            // Free user hitting the wall at class 11+
            setGateTier('standard');
            setShowGate(true);
        }
    };

    // Auto-scroll to next class on mount — only once real progress exists,
    // so first-time visitors keep the hero (dial + 3D journey) in view
    useEffect(() => {
        if (!isLoading && completedCount > 0 && nextClassRef.current) {
            setTimeout(() => {
                nextClassRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 600);
        }
    }, [isLoading, nextClass, completedCount]);

    const personaGoalLabel = profile?.goal_type
        ? GOAL_LABELS[profile.goal_type as keyof typeof GOAL_LABELS]
        : 'Naturalisation';

    if (isLoading) {
        return (
            <div className="flex min-h-screen vl-ambient">
                <LearnSidebar />
                <div className="flex-1 md:ml-[260px] flex items-center justify-center">
                    <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-[#0055A4] border-t-transparent" />
                </div>
            </div>
        );
    }

    return (
        <div className="flex min-h-screen vl-ambient overflow-x-hidden">
            <SEOHead
                title="Parcours 100 Niveaux — Examen Civique 2026 | GoCivique"
                description="Progressez niveau par niveau dans votre pr&#233;paration &#224; l'examen civique. 100 niveaux couvrant les 5 th&#232;mes officiels : valeurs, institutions, histoire, droits et vie en soci&#233;t&#233;."
                path="/parcours"
            />
            <LearnSidebar />

            {/* ─── Sticky progress HUD ─── */}
            <AnimatePresence>
                {showHud && nextClass && (
                    <motion.div
                        initial={{ y: -56, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: -56, opacity: 0 }}
                        transition={{ duration: 0.28, ease: 'easeOut' }}
                        className="fixed top-0 inset-x-0 md:left-[260px] z-40 border-b border-[var(--vl-glass-brd)] bg-[var(--vl-glass-bg)] backdrop-blur-xl"
                    >
                        <div className="mx-auto flex h-12 max-w-4xl items-center gap-3 px-4">
                            <Route className="h-4 w-4 shrink-0 text-[#0055A4]" />
                            <span className="shrink-0 text-sm font-extrabold text-[var(--vl-ink)]">
                                Classe {nextClass.class_number}
                            </span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                                <div
                                    className="h-full rounded-full vl-grad-primary transition-all duration-500"
                                    style={{ width: `${progressPercent}%` }}
                                />
                            </div>
                            <span className="shrink-0 text-xs font-bold tabular-nums text-[var(--vl-mut)]">
                                {completedCount}/{totalClasses}
                            </span>
                            <button
                                onClick={() => nextClassRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                                className="shrink-0 rounded-full vl-grad-primary px-3.5 py-1.5 text-xs font-extrabold text-white shadow-[0_6px_16px_-6px_rgba(46,99,231,.6)] transition-transform hover:-translate-y-0.5"
                            >
                                {t('parcours.hud.resume')}
                            </button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <main className="flex-1 md:ml-[260px] pb-24 md:pb-8 flex justify-center overflow-x-hidden">
                <div className="w-full max-w-4xl px-3 sm:px-4 md:px-8 py-6 md:py-8">

                    {/* Header */}
                    <motion.div
                        initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
                        className="mb-6 flex items-center gap-4"
                    >
                        <button
                            onClick={() => navigate('/learn')}
                            className="h-10 w-10 bg-[var(--vl-glass-bg)] border border-[var(--vl-glass-brd)] backdrop-blur rounded-full flex items-center justify-center text-[var(--vl-mut)] hover:text-[#0055A4] hover:border-[#0055A4]/30 transition-colors"
                        >
                            <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div>
                            <h1 className="font-display text-2xl md:text-3xl font-bold text-[var(--vl-ink)] flex items-center gap-2">
                                <Route className="w-6 h-6 text-[#0055A4]" />
                                {t('parcours.title')}
                            </h1>
                            <p className="text-sm font-medium text-[var(--vl-mut)] mt-0.5">
                                {personaGoalLabel} · <span className="text-[#0055A4] font-bold">{t('parcours.classes.count').replace('{done}', String(completedCount)).replace('{total}', String(totalClasses))}</span>
                            </p>
                        </div>
                    </motion.div>

                    {/* ─── Verre & Lumière hero — glass progress panel + the 3D journey ─── */}
                    <motion.div
                        initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.1 }}
                        className="vl-glass relative mb-10 overflow-hidden rounded-[28px]"
                    >
                        {/* soft aurora inside the glass */}
                        <div
                            aria-hidden
                            className="pointer-events-none absolute inset-0"
                            style={{ background: 'radial-gradient(60% 90% at 85% 8%, rgba(46,99,231,0.10), transparent 60%), radial-gradient(50% 80% at 8% 100%, rgba(99,102,241,0.08), transparent 55%), radial-gradient(35% 55% at 60% 0%, rgba(56,189,248,0.08), transparent 60%)' }}
                        />

                        <div className="relative z-10 flex flex-col lg:flex-row lg:items-stretch">
                            {/* Progress panel */}
                            <div className="flex-1 p-6 md:p-8">
                                <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--vl-glass-brd)] bg-white/50 dark:bg-white/5 px-3 py-1 text-xs font-bold text-[var(--vl-mut)]">
                                    <Target className="h-3.5 w-3.5 text-[#0055A4]" />
                                    {personaGoalLabel}
                                </div>

                                <h2 className="font-display mt-3 text-lg font-bold text-[var(--vl-ink)]">
                                    {t('parcours.hero.title')}
                                </h2>
                                <p className="text-sm text-[var(--vl-mut)]">{t('parcours.hero.tagline')}</p>

                                <div className="mt-4 mb-2 flex items-end justify-between gap-3">
                                    <span className="font-display text-5xl font-bold leading-none text-[var(--vl-ink)] tabular-nums">
                                        <motion.span>{pctText}</motion.span>
                                        <span className="text-xl text-[var(--vl-mut)]"> %</span>
                                    </span>
                                    {nextClass && (
                                        <span className="text-sm font-bold text-[var(--vl-mut)]">
                                            {t('parcours.hero.current').replace('{n}', String(nextClass.class_number))}
                                        </span>
                                    )}
                                </div>
                                <div className="h-3 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                                    <motion.div
                                        initial={{ width: 0 }}
                                        animate={{ width: `${progressPercent}%` }}
                                        transition={{ duration: reduceMotion ? 0 : 1.2, ease: 'easeOut' }}
                                        className="h-full rounded-full vl-grad-primary"
                                    />
                                </div>
                                <p className="mt-2 text-xs font-bold tabular-nums text-[var(--vl-mut)]">
                                    {t('parcours.classes.count').replace('{done}', String(completedCount)).replace('{total}', String(totalClasses))}
                                </p>

                                {nextClass && (
                                    <button
                                        onClick={() => handleClassClick(nextClass)}
                                        className="mt-5 inline-flex items-center gap-2 rounded-full vl-grad-primary px-6 py-3 text-sm font-extrabold text-white shadow-[0_16px_34px_-12px_rgba(46,99,231,.65)] transition-transform hover:-translate-y-0.5 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0055A4] focus-visible:ring-offset-2"
                                    >
                                        <Play className="h-4 w-4 fill-current" />
                                        {(completedCount === 0 ? t('parcours.hero.start') : t('parcours.hero.resume')).replace('{n}', String(nextClass.class_number))}
                                    </button>
                                )}

                                <div className="mt-4 flex flex-wrap gap-2">
                                    {isPremium && (
                                        <div className="inline-flex items-center gap-1.5 rounded-full border border-[#F5A93F]/30 bg-[#F5A93F]/10 px-3 py-1 text-xs font-bold text-[#B97514]">
                                            <Sparkles className="h-3.5 w-3.5" /> {t('parcours.hero.premium')}
                                        </div>
                                    )}
                                    {tier === 'free' && (
                                        <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--vl-glass-brd)] bg-white/50 dark:bg-white/5 px-3 py-1 text-xs font-bold text-[var(--vl-mut)]">
                                            <Lock className="h-3.5 w-3.5" /> {t('parcours.hero.free')}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* The 3D journey — desktop only, zero cost on mobile */}
                            {isDesktop && (
                            <div className="relative hidden lg:block lg:w-[46%] min-h-[380px]">
                                <Suspense fallback={null}>
                                    <CivicParcoursCanvas
                                        milestones={milestones}
                                        onSelect={scrollToModule}
                                        className="absolute inset-0"
                                    />
                                </Suspense>
                                <div className="pointer-events-none absolute right-4 top-3 rounded-full border border-[var(--vl-glass-brd)] bg-white/55 dark:bg-white/5 px-2.5 py-1 text-[10px] font-bold text-[var(--vl-mut)] backdrop-blur">
                                    {t('parcours.canvas.hint')}
                                </div>
                                <div className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 text-[10px] font-bold text-[var(--vl-mut)]">
                                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#059669]" /> {t('parcours.legend.done')}</span>
                                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#F5A93F]" /> {t('parcours.legend.current')}</span>
                                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#C7D2E8]" /> {t('parcours.legend.ahead')}</span>
                                </div>
                            </div>
                            )}
                        </div>
                    </motion.div>

                    {/* Empty state */}
                    {classes.length === 0 && (
                        <div className="text-center py-20 vl-glass rounded-[28px]">
                            <BookOpen className="w-12 h-12 text-[var(--vl-mut)] opacity-50 mx-auto mb-4" />
                            <h3 className="text-lg font-bold text-[var(--vl-ink)] mb-2">Parcours en cours de construction</h3>
                            <p className="text-[var(--vl-mut)] max-w-sm mx-auto">
                                Les classes pour l'objectif "{personaGoalLabel}" sont en cours d'élaboration. Revenez bientôt !
                            </p>
                        </div>
                    )}

                    {/* ─── VERTICAL TIMELINE ─── */}
                    <div className="space-y-12">
                        {MODULES.map((mod, modIdx) => {
                            const moduleClasses = classes.filter(
                                c => c.class_number >= mod.range[0] && c.class_number <= mod.range[1]
                            );
                            if (moduleClasses.length === 0) return null;

                            const modCompleted = moduleClasses.filter(c => progress[c.id]?.status === 'completed').length;
                            const modPercent = moduleClasses.length > 0 ? Math.round((modCompleted / moduleClasses.length) * 100) : 0;

                            return (
                                <motion.div
                                    key={modIdx}
                                    ref={(el) => { moduleRefs.current[mod.number] = el; }}
                                    initial={{ opacity: 0, y: 24 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: modIdx * 0.1 }}
                                    className="scroll-mt-20"
                                >
                                    {/* Module Header */}
                                    <div className="flex items-center gap-3 mb-6">
                                        <div
                                            className="h-11 w-11 rounded-xl flex items-center justify-center text-white text-lg shadow-sm"
                                            style={{ backgroundColor: mod.color }}
                                        >
                                            {mod.icon}
                                        </div>
                                        <div className="flex-1">
                                            <h2 className="text-base sm:text-lg font-bold text-[var(--vl-ink)] truncate">{mod.label}</h2>
                                            <div className="flex items-center gap-3 mt-1">
                                                <div className="flex-1 h-1.5 bg-black/5 dark:bg-white/10 rounded-full overflow-hidden max-w-xs">
                                                    <div
                                                        className="h-full rounded-full transition-all duration-700"
                                                        style={{ width: `${modPercent}%`, backgroundColor: mod.color }}
                                                    />
                                                </div>
                                                <span className="text-xs font-bold text-[var(--vl-mut)]">
                                                    {modCompleted}/{moduleClasses.length}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Duolingo-style winding path of classes */}
                                    <ModulePath
                                        classes={moduleClasses}
                                        color={mod.color}
                                        isUnlocked={isUnlocked}
                                        isCompleted={(c) => progress[c.id]?.status === 'completed'}
                                        scoreOf={(c) => progress[c.id]?.score || 0}
                                        nextClassId={nextClass?.id}
                                        onClassClick={handleClassClick}
                                        nextClassRef={nextClassRef}
                                    />
                                </motion.div>
                            );
                        })}
                    </div>

                </div>
            </main >

            <SubscriptionGate open={showGate} onOpenChange={setShowGate} requiredTier={gateTier} featureLabel="90 niveaux supplémentaires, 1 500+ questions, examens blancs, entraînement par catégories et suivi de progression" context="classes" />
            <TierMismatchPopup open={showMismatch} onOpenChange={setShowMismatch} userTier={tier} requiredTier="premium" featureLabel={mismatchFeature} />
            <TierInfoPopup context="parcours" onUpgrade={() => { tier === 'free' ? setShowGate(true) : setShowMismatch(true); }} />
        </div >
    );
}
