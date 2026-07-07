import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import SEOHead from '@/components/SEOHead';
import Logo from '@/components/Logo';
import { useLanguage } from '@/contexts/LanguageContext';
import { CATEGORY_LABELS, ExamResult } from '@/lib/types';
import SubscriptionGate from '@/components/SubscriptionGate';
import PostQuizNudge from '@/components/PostQuizNudge';
import { useParcours } from '@/hooks/useParcours';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { fireConfetti } from '@/lib/confetti';
import {
    ArrowRight, RotateCcw, AlertTriangle, Check, X, ChevronDown, ChevronUp,
    ChevronRight, Share2, LayoutDashboard, Clock, Crown,
} from 'lucide-react';

interface QuizError {
    questionText: string;
    options: string[];
    selectedAnswer: string;
    correctAnswer: string;
    category: string;
    explanation: string;
}

const RING_R = 62;
const RING_CIRC = 2 * Math.PI * RING_R;

/** Animated score ring with the red 80% pass notch — same visual language as the Jour J band. */
function ScoreRing({ percent, passed }: { percent: number; passed: boolean }) {
    const [displayed, setDisplayed] = useState(0);
    useEffect(() => {
        let raf = 0;
        const start = performance.now();
        const tick = (now: number) => {
            const p = Math.min(1, (now - start) / 1100);
            setDisplayed(Math.round(percent * (1 - Math.pow(1 - p, 3))));
            if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [percent]);

    return (
        <div className="relative h-40 w-40" role="img" aria-label={`Score ${percent}%`}>
            <svg viewBox="0 0 148 148" className="h-full w-full -rotate-90">
                <circle cx="74" cy="74" r={RING_R} fill="none" stroke="#EDF1F7" strokeWidth="11" />
                <motion.circle
                    cx="74" cy="74" r={RING_R} fill="none"
                    stroke={passed ? '#10B981' : '#0055A4'}
                    strokeWidth="11" strokeLinecap="round"
                    strokeDasharray={RING_CIRC}
                    initial={{ strokeDashoffset: RING_CIRC }}
                    animate={{ strokeDashoffset: RING_CIRC * (1 - Math.min(percent, 100) / 100) }}
                    transition={{ duration: 1.1, ease: 'easeOut', delay: 0.2 }}
                />
                {/* 80% pass notch */}
                <line
                    x1="74" y1="5" x2="74" y2="19"
                    stroke="#EF4135" strokeWidth="4" strokeLinecap="round"
                    transform="rotate(288 74 74)"
                />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={`text-4xl font-extrabold tabular-nums tracking-tight ${passed ? 'text-emerald-600' : 'text-slate-900'}`}>
                    {displayed}%
                </span>
                <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Objectif 80 %</span>
            </div>
        </div>
    );
}

const item = { hidden: { opacity: 0, y: 18 }, visible: { opacity: 1, y: 0 } };

export default function Results() {
    const navigate = useNavigate();
    const { t, language } = useLanguage();
    const { user } = useAuth();
    const { isStandardOrAbove } = useSubscription();
    const { classes } = useParcours();

    const [result, setResult] = useState<ExamResult | null>(null);
    const [errors, setErrors] = useState<QuizError[]>([]);
    const [showErrors, setShowErrors] = useState(false);
    const [showGate, setShowGate] = useState(false);
    const [gateTier, setGateTier] = useState<'standard' | 'premium'>('premium');
    const [showNudge, setShowNudge] = useState(false);
    const [classId, setClassId] = useState<string | null>(null);
    const errorsRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const stored = sessionStorage.getItem('quizResults');
        if (!stored) { navigate('/'); return; }
        const parsed = JSON.parse(stored);
        setResult(parsed);
        const storedErrors = sessionStorage.getItem('quizErrors');
        if (storedErrors) setErrors(JSON.parse(storedErrors));
        const storedClassId = sessionStorage.getItem('quizClassId');
        if (storedClassId) setClassId(storedClassId);
        if (parsed?.passed) setTimeout(() => fireConfetti(), 500);
        const nudgeDismissed = sessionStorage.getItem('nudgeDismissed');
        const pct = parsed?.totalQuestions > 0 ? Math.round((parsed.score / parsed.totalQuestions) * 100) : 0;
        if (!nudgeDismissed && pct >= 65) setTimeout(() => setShowNudge(true), 2500);
    }, [navigate]);

    const clearSession = () => {
        sessionStorage.removeItem('quizResults');
        sessionStorage.removeItem('quizErrors');
        sessionStorage.removeItem('quizClassId');
    };

    const handleToggleErrors = () => {
        setShowErrors(prev => !prev);
        if (!showErrors) setTimeout(() => errorsRef.current?.scrollIntoView({ behavior: 'smooth' }), 120);
    };

    const handleShare = async () => {
        if (!result) return;
        const pct = result.totalQuestions > 0 ? Math.round((result.score / result.totalQuestions) * 100) : 0;
        const text = (result.passed
            ? t('results.shareTextPass').replace('{score}', String(pct))
            : t('results.shareTextFail')) + ' https://gocivique.fr';
        if (navigator.share) {
            try { await navigator.share({ text }); } catch { /* user cancelled */ }
        } else {
            window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
        }
    };

    const handleRetake = () => {
        const storedIds = sessionStorage.getItem('quizQuestionIds');
        const storedMode = sessionStorage.getItem('quizMode') || 'exam';
        clearSession();
        sessionStorage.removeItem('quizQuestionIds');
        sessionStorage.removeItem('quizMode');
        if (storedIds) sessionStorage.setItem('retakeQuestionIds', storedIds);
        navigate(`/quiz?mode=${storedMode}&retake=1`);
    };

    if (!result) return null;

    const scorePercent = result.totalQuestions > 0 ? Math.round((result.score / result.totalQuestions) * 100) : 0;
    const neededCorrect = Math.ceil(result.totalQuestions * 0.8);
    const missingCorrect = Math.max(0, neededCorrect - result.score);
    const minutes = Math.floor((result.timeSpent || 0) / 60);
    const seconds = (result.timeSpent || 0) % 60;
    const isGuestDemo = !user && typeof sessionStorage !== 'undefined' && sessionStorage.getItem('quizMode') === 'demo';

    const entries = result.categoryBreakdown ? Object.entries(result.categoryBreakdown) : [];
    const catName = (cat: string) =>
        CATEGORY_LABELS[language as keyof typeof CATEGORY_LABELS]?.[cat as keyof typeof CATEGORY_LABELS.fr] || cat;
    const weakest = entries
        .filter(([, d]) => d.total > 0)
        .sort((a, b) => (a[1].correct / a[1].total) - (b[1].correct / b[1].total))[0];

    const currentClass = classId ? classes.find(c => c.id === classId) : null;
    const nextClass = currentClass ? classes.find(c => c.class_number === currentClass.class_number + 1) : null;

    // One primary action, chosen by situation
    const primary = isGuestDemo
        ? { label: t('results.saveProgress'), icon: <ArrowRight className="h-5 w-5" />, run: () => navigate('/auth?redirect=/results') }
        : !result.passed && errors.length > 0
        ? { label: `Revoir mes ${errors.length} erreurs`, icon: <AlertTriangle className="h-5 w-5" />, run: handleToggleErrors }
        : nextClass
        ? { label: `Classe suivante (${nextClass.class_number})`, icon: <ChevronRight className="h-5 w-5" />, run: () => { clearSession(); navigate(`/parcours/classe/${nextClass.id}`); } }
        : { label: 'Nouvel examen blanc', icon: <ArrowRight className="h-5 w-5" />, run: () => { clearSession(); navigate('/quiz?mode=exam'); } };

    return (
        <div className="min-h-screen bg-[#F7F9FC] text-slate-900">
            <SEOHead noindex />

            {/* Minimal top bar — full focus on the result */}
            <header className="sticky top-0 z-40 border-b border-[#E6EAF0] bg-white/90 backdrop-blur">
                <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
                    <Logo size="sm" />
                    <button
                        onClick={() => { if (isGuestDemo) { navigate('/auth?redirect=/results'); return; } clearSession(); navigate('/learn'); }}
                        className="flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold text-[#0055A4] transition-colors hover:bg-[#0055A4]/5"
                    >
                        <LayoutDashboard className="h-4 w-4" />
                        {isGuestDemo ? t('results.saveProgress') : 'Tableau de bord'}
                    </button>
                </div>
            </header>

            <motion.main
                initial="hidden" animate="visible"
                variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.08 } } }}
                className="mx-auto max-w-2xl px-4 pb-20 pt-8"
            >
                {/* ─── Verdict ─── */}
                <motion.section variants={item} className="relative overflow-hidden rounded-3xl border border-[#E6EAF0] bg-white shadow-[0_8px_30px_-12px_rgba(0,85,164,0.12)]">
                    <div aria-hidden className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-[#0055A4] via-white to-[#EF4135] opacity-80" />
                    <div className="flex flex-col items-center px-6 py-10 text-center">
                        <span className={`mb-6 rounded-full px-5 py-1.5 text-xs font-black uppercase tracking-[0.18em] text-white ${result.passed ? 'bg-emerald-500' : 'bg-amber-500'}`}>
                            {result.passed ? t('results.badgePass') : t('results.trainingNeeded')}
                        </span>

                        <ScoreRing percent={scorePercent} passed={result.passed} />

                        <h1 className="mt-6 text-2xl font-extrabold tracking-tight sm:text-3xl">
                            {result.passed ? t('results.congratulations') : t('results.tooBad')}
                        </h1>
                        <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500">
                            {result.passed
                                ? t('results.abovePassBar')
                                : t('results.gapToPass').replace('{n}', String(missingCorrect))}
                        </p>

                        <div className="mt-6 flex items-center gap-6 text-sm font-semibold text-slate-500">
                            <span className="tabular-nums">
                                <span className={`text-lg font-extrabold ${result.passed ? 'text-emerald-600' : 'text-slate-900'}`}>{result.score}</span>
                                /{result.totalQuestions}
                            </span>
                            <span className="h-4 w-px bg-slate-200" aria-hidden />
                            <span className="flex items-center gap-1.5 tabular-nums">
                                <Clock className="h-4 w-4 text-slate-400" />
                                {minutes}:{String(seconds).padStart(2, '0')}
                            </span>
                        </div>
                    </div>
                </motion.section>

                {/* ─── Primary action ─── */}
                <motion.div variants={item} className="mt-4">
                    <button
                        onClick={primary.run}
                        className="flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[#0055A4] text-base font-extrabold text-white shadow-[0_10px_30px_-10px_rgba(0,85,164,0.5)] transition-all hover:bg-[#1B6ED6] active:scale-[0.99]"
                    >
                        {primary.label}
                        {primary.icon}
                    </button>
                </motion.div>

                {/* ─── Guest hook ─── */}
                {isGuestDemo && (
                    <motion.section variants={item} className="mt-4 rounded-3xl bg-gradient-to-br from-[#0055A4] to-[#1B6ED6] p-6 text-white shadow-[0_10px_30px_-10px_rgba(0,85,164,0.5)]">
                        {weakest && (
                            <p className="mb-3 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-bold">
                                {t('results.guestHook').replace('{cat}', String(catName(weakest[0]))).replace('{score}', String(scorePercent))}
                            </p>
                        )}
                        <p className="text-sm text-blue-100">
                            Créez un compte gratuit pour débloquer la correction détaillée, les explications, et plus de 7 000 questions.
                        </p>
                        <button
                            onClick={() => navigate('/auth?redirect=/results')}
                            className="mt-4 h-12 w-full rounded-xl bg-white text-sm font-extrabold text-[#0055A4] transition-transform hover:scale-[1.01]"
                        >
                            {t('results.saveProgress')}
                        </button>
                        <p className="mt-2.5 text-center text-[11px] text-blue-100/80">Sans carte bancaire</p>
                    </motion.section>
                )}

                {/* ─── Category breakdown ─── */}
                {entries.length > 0 && (
                    <motion.section variants={item} className="mt-4 rounded-3xl border border-[#E6EAF0] bg-white p-6 shadow-sm">
                        <h2 className="mb-5 text-sm font-extrabold uppercase tracking-widest text-slate-400">Résultats par thème</h2>
                        <div className="space-y-4">
                            {entries.map(([cat, data], idx) => {
                                const pct = data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0;
                                const isWeakest = weakest && cat === weakest[0] && pct < 80;
                                const barColor = pct >= 80 ? '#10B981' : pct >= 60 ? '#0055A4' : '#EF4135';
                                return (
                                    <div key={cat}>
                                        <div className="mb-1.5 flex items-baseline justify-between gap-3">
                                            <span className="flex items-center gap-2 truncate text-sm font-bold text-slate-700">
                                                {catName(cat)}
                                                {isWeakest && (
                                                    <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#EF4135]">
                                                        Point faible
                                                    </span>
                                                )}
                                            </span>
                                            <span className="shrink-0 text-sm font-extrabold tabular-nums" style={{ color: barColor }}>
                                                {pct}% <span className="font-semibold text-slate-300">· {data.correct}/{data.total}</span>
                                            </span>
                                        </div>
                                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                                            <motion.div
                                                className="h-full rounded-full"
                                                style={{ backgroundColor: barColor }}
                                                initial={{ width: 0 }}
                                                animate={{ width: `${pct}%` }}
                                                transition={{ duration: 0.7, ease: 'easeOut', delay: 0.3 + idx * 0.08 }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </motion.section>
                )}

                {/* ─── Secondary actions ─── */}
                {!isGuestDemo && (
                    <motion.section variants={item} className="mt-4 grid grid-cols-2 gap-3">
                        <button
                            onClick={() => { clearSession(); navigate('/quiz?mode=exam'); }}
                            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-[#E6EAF0] bg-white text-sm font-bold text-slate-700 transition-colors hover:border-[#0055A4]/40 hover:text-[#0055A4]"
                        >
                            <ArrowRight className="h-4 w-4 text-[#0055A4]" /> Nouvel examen
                        </button>
                        <button
                            onClick={handleRetake}
                            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-[#E6EAF0] bg-white text-sm font-bold text-slate-700 transition-colors hover:border-[#0055A4]/40 hover:text-[#0055A4]"
                        >
                            <RotateCcw className="h-4 w-4 text-[#EF4135]" /> {t('results.retakeExam')}
                        </button>
                        <button
                            onClick={handleShare}
                            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-50"
                        >
                            <Share2 className="h-4 w-4" /> {t('results.share')}
                        </button>
                        {errors.length > 0 ? (
                            <button
                                onClick={handleToggleErrors}
                                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/60 text-sm font-bold text-amber-700 transition-colors hover:bg-amber-50"
                            >
                                <AlertTriangle className="h-4 w-4" />
                                {errors.length} erreur{errors.length > 1 ? 's' : ''}
                                {showErrors ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </button>
                        ) : (
                            <button
                                onClick={() => { clearSession(); navigate('/learn'); }}
                                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-[#E6EAF0] bg-white text-sm font-bold text-slate-700 transition-colors hover:border-[#0055A4]/40 hover:text-[#0055A4]"
                            >
                                <LayoutDashboard className="h-4 w-4 text-[#0055A4]" /> Tableau de bord
                            </button>
                        )}
                    </motion.section>
                )}

                {/* ─── Error review ─── */}
                {showErrors && errors.length > 0 && (
                    <div ref={errorsRef} className="mt-6 space-y-4">
                        <h2 className="flex items-center gap-2 px-1 text-sm font-extrabold uppercase tracking-widest text-slate-400">
                            <AlertTriangle className="h-4 w-4 text-[#EF4135]" />
                            Vos erreurs ({errors.length})
                        </h2>
                        {errors.map((err, idx) => (
                            <motion.div
                                key={idx}
                                initial={{ opacity: 0, y: 14 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: idx * 0.05 }}
                                className="rounded-3xl border border-[#E6EAF0] bg-white p-5 shadow-sm"
                            >
                                <p className="mb-1.5 text-[10px] font-black uppercase tracking-widest text-[#0055A4]">{catName(err.category)}</p>
                                <p className="mb-4 text-base font-bold text-slate-900">{err.questionText}</p>
                                <div className="mb-4 space-y-2">
                                    {err.options.map((opt, oi) => {
                                        const isSelected = opt.trim() === err.selectedAnswer.trim();
                                        const isCorrect = opt.trim() === err.correctAnswer.trim();
                                        return (
                                            <div
                                                key={oi}
                                                className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold ${
                                                    isCorrect ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                                    : isSelected ? 'border-red-300 bg-red-50 text-red-700'
                                                    : 'border-slate-100 bg-white text-slate-500'
                                                }`}
                                            >
                                                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${
                                                    isCorrect ? 'bg-emerald-100' : isSelected ? 'bg-red-100' : 'bg-slate-100'
                                                }`}>
                                                    {String.fromCharCode(65 + oi)}
                                                </span>
                                                <span className="min-w-0 flex-1">{opt}</span>
                                                {isCorrect && <Check className="h-4 w-4 shrink-0 text-emerald-600" strokeWidth={3} />}
                                                {isSelected && !isCorrect && <X className="h-4 w-4 shrink-0 text-red-500" strokeWidth={3} />}
                                            </div>
                                        );
                                    })}
                                </div>
                                {err.explanation && (
                                    <p className="rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-sm font-medium leading-relaxed text-[#0055A4]">
                                        {err.explanation}
                                    </p>
                                )}
                            </motion.div>
                        ))}
                    </div>
                )}

                {/* ─── Upsell (free users only) ─── */}
                {user && !isStandardOrAbove && (
                    <motion.section variants={item} className="mt-6 overflow-hidden rounded-3xl bg-slate-900 p-6 text-white">
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h3 className="flex items-center gap-2 text-base font-extrabold">
                                    <Crown className="h-4 w-4 text-amber-400" /> Passez en illimité
                                </h3>
                                <p className="mt-1 text-sm text-slate-400">
                                    Examens blancs illimités, entraînement ciblé sur vos points faibles et révision de toutes vos erreurs.
                                </p>
                            </div>
                        </div>
                        <button
                            onClick={() => { setGateTier('premium'); setShowGate(true); }}
                            className="mt-4 h-11 w-full rounded-xl bg-white text-sm font-extrabold text-slate-900 transition-transform hover:scale-[1.01]"
                        >
                            Voir les offres
                        </button>
                    </motion.section>
                )}
            </motion.main>

            {showGate && <SubscriptionGate open={showGate} onOpenChange={setShowGate} requiredTier={gateTier} context={result.passed ? 'exam_limit' : 'revision'} />}

            {showNudge && user && !isStandardOrAbove && !isGuestDemo && (
                <PostQuizNudge
                    scorePercent={scorePercent}
                    onUpgrade={() => { setShowNudge(false); setGateTier('standard'); setShowGate(true); }}
                    onDismiss={() => { setShowNudge(false); sessionStorage.setItem('nudgeDismissed', '1'); }}
                />
            )}
        </div>
    );
}
