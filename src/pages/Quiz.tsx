import { useState, useCallback, useRef, useEffect } from 'react';
import SEOHead from '@/components/SEOHead';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';

import { useQuiz, QuizMode } from '@/hooks/useQuiz';
import { useSubscription } from '@/hooks/useSubscription';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile } from '@/hooks/useUserProfile';
import { supabase } from '@/integrations/supabase/client';
import { Question, getCorrectAnswerText, getQuestionOptions } from '@/lib/types';
import { parseExamLevel } from '@/lib/examLevel';
import { useParcours } from '@/hooks/useParcours';
import {
  EXAM_DURATION_S,
  StoredExamSession,
  clearExamSession,
  readExamSession,
  secondsLeft,
  writeExamSession,
} from '@/lib/examSession';
import { saveExamResult, countMockExamsOn, countEntriesOn, isMockExamEntry, type ExamHistoryEntry } from '@/lib/examHistory';
import { toast } from 'sonner';

import QuizQuestion from '@/components/QuizQuestion';
import ExamNavigator from '@/components/ExamNavigator';
import SubscriptionGate from '@/components/SubscriptionGate';
import ExamBottomBar from '@/components/exam/ExamBottomBar';
import KeyCap from '@/components/exam/KeyCap';
import { useExamShortcuts } from '@/hooks/useExamShortcuts';
import { Dialog, DialogContent } from '@/components/ui/dialog';

import { Progress } from '@/components/ui/progress';
import { ChevronLeft, ChevronRight, Flag, CheckCircle, SkipForward, BookmarkCheck, X, AlertTriangle, Zap, ZapOff, Keyboard } from 'lucide-react';
import Logo from '@/components/Logo';

export interface QuizError {
  questionText: string;
  options: string[];
  selectedAnswer: string;
  correctAnswer: string;
  category: string;
  explanation: string;
}


export default function Quiz() {
  const [searchParams] = useSearchParams();
  const rawMode = (searchParams.get('mode') as QuizMode) || 'exam';
  const categoryParam = searchParams.get('category');
  const subcategoryParam = searchParams.get('subcategory');
  // Without a level in the link, useQuiz picks the level from the user's profile goal.
  const levelParam = parseExamLevel(searchParams.get('level'));
  const isMiniQuiz = searchParams.get('mini') === '1';
  const limitParam = searchParams.get('limit');
  const questionLimit = limitParam && Number.isFinite(Number(limitParam)) && Number(limitParam) > 0
    ? Number(limitParam)
    : undefined;
  const classIdParam = searchParams.get('classId');
  const freshOnlyParam = searchParams.get('fresh') === '1';
  const hardModeParam = searchParams.get('hard') === '1';
  const adaptiveParam = searchParams.get('adaptive') === '1';
  const isRetake = searchParams.get('retake') === '1';
  const [retakeIds] = useState<number[] | null>(() => {
    if (!isRetake || typeof window === 'undefined') return null;

    const stored = window.sessionStorage.getItem('retakeQuestionIds');
    window.sessionStorage.removeItem('retakeQuestionIds');

    try {
      return stored ? (JSON.parse(stored) as number[]) : null;
    } catch {
      return null;
    }
  });

  const navigate = useNavigate();
  const { t, language } = useLanguage();
  const { tier, isStandardOrAbove, isPremium, loading: tierLoading } = useSubscription();

  const isFreeUser = tier === 'free';
  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading } = useUserProfile();

  // Non-authenticated users must sign up first
  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!user) {
      // Anonymous visitors may take ONE free demo exam before being asked to sign up.
      if (rawMode === 'demo') return;
      navigate('/auth', { replace: true });
      return;
    }
    if (profile && !profile.onboarding_completed) {
      navigate('/onboarding', { replace: true });
    }
  }, [user, profile, authLoading, profileLoading, navigate]);
  const { updateProgress: updateClassProgress } = useParcours();
  // Today's history, counted for the free daily allowance: full mock exams, and all
  // entries. Kept with the account it was read for, so counts read before sign-in
  // completes are never used for the signed-in account.
  const currentUserId = user?.id ?? null;
  const [todayCounts, setTodayCounts] = useState<{ userId: string | null; mocks: number; all: number } | null>(null);

  useEffect(() => {
    if (!user) {
      setTodayCounts({ userId: null, mocks: 0, all: 0 });
      return;
    }
    const userId = user.id;
    const fetchExams = async () => {
      const { data } = await supabase.from('profiles').select('exam_history').eq('id', userId).maybeSingle();
      const history = Array.isArray(data?.exam_history) ? (data.exam_history as unknown as ExamHistoryEntry[]) : [];
      setTodayCounts({ userId, mocks: countMockExamsOn(history), all: countEntriesOn(history) });
    };
    fetchExams();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  const countsReady = !authLoading && todayCounts !== null && todayCounts.userId === currentUserId;

  // This run is a full mock exam (as it will be stored in the history).
  const isMockExamRun = isMockExamEntry({ mode: rawMode, category: categoryParam || undefined, classId: classIdParam || undefined });

  // --- Tier-based access gate ---
  // undefined: not decided yet; null: no gate for this run; otherwise the tier the gate asks for.
  let requiredGateTier: 'standard' | 'premium' | null | undefined;
  if (tierLoading || !countsReady) {
    requiredGateTier = undefined;
  } else if (isPremium) {
    // Premium users never see gates
    requiredGateTier = null;
  } else if (isFreeUser && rawMode !== 'demo' && rawMode !== 'exam' && !classIdParam) {
    // Free users can't access study/training modes
    requiredGateTier = 'standard';
  } else if (isFreeUser && rawMode === 'exam' && (isMockExamRun ? todayCounts!.mocks : todayCounts!.all) >= 1) {
    // Free users get 1 full mock exam per day; theme and class quizzes do not use it up.
    // An exam-mode theme or class quiz stays limited to days with nothing taken yet.
    requiredGateTier = 'standard';
  } else if (isStandardOrAbove && !isPremium && rawMode === 'study') {
    requiredGateTier = 'premium';
  } else {
    requiredGateTier = null;
  }
  // The exam clock runs, and a timed exam is submitted, only once this run is cleared.
  const accessCleared = requiredGateTier === null;

  const [showGate, setShowGate] = useState(false);
  const [gateTier, setGateTier] = useState<'standard' | 'premium'>('standard');

  useEffect(() => {
    if (!requiredGateTier) return;
    setGateTier(requiredGateTier);
    setShowGate(true);
  }, [requiredGateTier]);

  // Free users can take full exams (1/day) — no longer forced to demo mode
  const effectiveMode: QuizMode = rawMode;

  // Retry counter — incrementing forces useQuiz to re-fetch fresh questions
  const [retryKey, setRetryKey] = useState(0);

  // Clear stale quiz sessionStorage on mount to prevent mode leakage between sessions
  useEffect(() => {
    if (!isRetake) {
      sessionStorage.removeItem('quizResults');
      sessionStorage.removeItem('quizErrors');
      sessionStorage.removeItem('quizQuestionIds');
      sessionStorage.removeItem('quizMode');
    }
  }, []);

  const { questions: fetchedQuestions, loading: fetchLoading, saveAnswer, saveAnswers } = useQuiz({
    category: categoryParam || undefined,
    subcategory: subcategoryParam || undefined,
    level: levelParam,
    isMiniQuiz,
    mode: effectiveMode,
    questionLimit,
    retryKey,
    classId: classIdParam || undefined,
    retakeIds: retakeIds || undefined,
    freshOnly: freshOnlyParam,
    hardMode: hardModeParam,
    adaptive: adaptiveParam,
  });

  // Only the full exam is timed (45 min); mini-tests, demo, study, training and
  // revision run without a clock.
  const isTimed = effectiveMode === 'exam' && !isMiniQuiz;
  const examStorageIdentity = searchParams.toString();
  // A timed exam interrupted by a reload of this tab resumes with the same questions,
  // answers and deadline, so reloading never grants extra time.
  const [resumed, setResumed] = useState<StoredExamSession | null>(
    () => (isTimed ? readExamSession(examStorageIdentity) : null),
  );

  const [currentIndex, setCurrentIndex] = useState(() => resumed?.index ?? 0);
  const [answers, setAnswers] = useState<Record<number, string>>(() => resumed?.answers ?? {});
  const [flagged, setFlagged] = useState<Set<number>>(() => new Set(resumed?.flagged ?? []));
  // Timed exams end at a fixed wall-clock deadline; the remaining time is derived
  // from it, so it stays right after a background tab or a sleeping phone.
  const [deadline, setDeadline] = useState<number | null>(() => resumed?.deadline ?? null);
  const [now, setNow] = useState(() => Date.now());
  const [startTime, setStartTime] = useState(Date.now());
  const finishedRef = useRef(false);
  // Auto-advance: selecting an answer moves to the next question (exam mode only).
  // Persisted preference; toggleable from the bottom bar (mobile) and hint row (desktop).
  const [autoAdvance, setAutoAdvance] = useState(() => localStorage.getItem('exam_auto_advance') !== 'off');
  const toggleAutoAdvance = () => setAutoAdvance(prev => {
    localStorage.setItem('exam_auto_advance', prev ? 'off' : 'on');
    return !prev;
  });
  // Per-question timer for SM-2 spaced repetition quality scoring
  const questionStartTime = useRef(Date.now());
  const questionTimes = useRef<Record<number, number>>({});
  // When each question got its current answer (ISO), stored with the answer
  const answerTimes = useRef<Record<number, string>>({});

  // Once the user has started (an answer or a flag), the question set stays fixed for
  // this quiz until its parameters change or the user restarts it (retryKey). A later
  // refetch from useQuiz must not swap the questions under an attempt in progress.
  const quizIdentity = `${searchParams.toString()}|${retryKey}`;
  const startedSetRef = useRef<{ identity: string; questions: Question[] } | null>(
    resumed ? { identity: quizIdentity, questions: resumed.questions } : null,
  );
  const hasProgress = resumed !== null || Object.keys(answers).length > 0 || flagged.size > 0;
  const keepStartedSet = hasProgress
    && startedSetRef.current !== null
    && startedSetRef.current.identity === quizIdentity
    && startedSetRef.current.questions.length > 0;
  const questions = keepStartedSet ? startedSetRef.current!.questions : fetchedQuestions;
  const loading = keepStartedSet ? false : fetchLoading;
  useEffect(() => {
    if (!loading && questions.length > 0) {
      startedSetRef.current = { identity: quizIdentity, questions };
    }
  }, [loading, questions, quizIdentity]);

  // Safety net: reset quiz state if the question set is replaced before the user started
  // (e.g. mode flicker), or when the quiz parameters change.
  const prevQuestionSetKey = useRef<string>('');
  const questionSetKey = questions.map(q => q.id).join(',');
  useEffect(() => {
    if (questionSetKey === '' || questionSetKey === prevQuestionSetKey.current) return;
    if (prevQuestionSetKey.current !== '') {
      // Questions changed after initial load — reset quiz state
      setAnswers({});
      setCurrentIndex(0);
      setFlagged(new Set());
      setDeadline(null);
      setResumed(null);
      setStartTime(Date.now());
    }
    prevQuestionSetKey.current = questionSetKey;
  }, [questionSetKey]);
  const [warpState, setWarpState] = useState<'idle' | 'exit' | 'enter'>('idle');
  const pendingIndex = useRef<number | null>(null);

  // Inline results overlay state
  const [showResults, setShowResults] = useState(false);
  const [resultData, setResultData] = useState<import('@/lib/types').ExamResult | null>(null);
  const [resultErrors, setResultErrors] = useState<QuizError[]>([]);

  // ─── Exit warning ───
  const [showExitWarning, setShowExitWarning] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const examInProgress = questions.length > 0 && !showResults && effectiveMode === 'exam';

  // Block browser refresh / tab close
  useEffect(() => {
    if (!examInProgress) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [examInProgress]);

  // Warn when switching tabs / minimizing window
  useEffect(() => {
    if (!examInProgress) return;
    const handler = () => {
      if (document.hidden) setShowExitWarning(true);
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [examInProgress]);

  // Intercept in-app navigation (back button, sidebar links, etc.)
  useEffect(() => {
    if (!examInProgress) return;
    const handlePopState = (e: PopStateEvent) => {
      e.preventDefault();
      // Push state back so the URL doesn't change
      window.history.pushState(null, '', window.location.href);
      setShowExitWarning(true);
      pendingNavRef.current = () => navigate(-1);
    };
    window.history.pushState(null, '', window.location.href);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [examInProgress, navigate]);

  const handleExitConfirm = () => {
    setShowExitWarning(false);
    clearExamSession();
    if (pendingNavRef.current) {
      pendingNavRef.current();
      pendingNavRef.current = null;
    } else {
      navigate('/learn');
    }
  };

  // Start the clock once the questions are on screen (not while they load) and the
  // run is cleared to go ahead (not while the access check runs or the paywall shows)
  useEffect(() => {
    if (!isTimed || deadline !== null || loading || questions.length === 0 || !accessCleared) return;
    const start = Date.now();
    setNow(start);
    setDeadline(start + EXAM_DURATION_S * 1000);
  }, [isTimed, deadline, loading, questions.length, accessCleared]);

  // Refresh the clock every second, and as soon as the page is visible again
  useEffect(() => {
    if (!isTimed || deadline === null) return;
    const sync = () => setNow(Date.now());
    sync();
    const interval = setInterval(sync, 1000);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('pageshow', sync);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('pageshow', sync);
    };
  }, [isTimed, deadline]);

  const timeRemaining = isTimed && deadline !== null ? secondsLeft(deadline, now) : EXAM_DURATION_S;

  // A stored exam only resumes for the account that started it
  const resumeBelongsToOther = resumed !== null && !authLoading && resumed.userId !== currentUserId;
  useEffect(() => {
    if (!resumeBelongsToOther) return;
    clearExamSession();
    startedSetRef.current = null;
    setResumed(null);
    setAnswers({});
    setFlagged(new Set());
    setCurrentIndex(0);
    setDeadline(null);
  }, [resumeBelongsToOther]);

  // Keep the timed exam in sessionStorage so a reload of this tab resumes it
  useEffect(() => {
    if (!isTimed || deadline === null || authLoading || resumeBelongsToOther) return;
    if (questions.length === 0 || finishedRef.current) return;
    writeExamSession({
      v: 1,
      identity: examStorageIdentity,
      userId: currentUserId,
      questions,
      answers,
      flagged: [...flagged],
      index: currentIndex,
      deadline,
    });
  }, [isTimed, deadline, authLoading, resumeBelongsToOther, questions, answers, flagged, currentIndex, examStorageIdentity, currentUserId]);

  // Leaving the quiz in the app (finish, exit, navigation) drops the stored exam.
  // A reload does not run this cleanup, which is what lets it resume.
  useEffect(() => () => clearExamSession(), []);

  // Modes that show feedback lock a question once it is answered.
  const locksAfterAnswer = effectiveMode === 'study' || effectiveMode === 'training' || !!classIdParam;
  // Answers recorded (user_answers, Elo, review schedule) in this attempt. Where the
  // answer can still be changed (exam, revision), the final answers are recorded
  // once, when the quiz is finished, so what is stored matches what is scored.
  // Modes that lock a question record its answer right away.
  const recordsAtFinish = effectiveMode === 'exam' || !locksAfterAnswer;
  const recordedRef = useRef<{ key: string; ids: Set<number> }>({ key: '', ids: new Set() });
  const attemptKey = `${quizIdentity}|${questionSetKey}`;
  const recordedIds = () => {
    if (recordedRef.current.key !== attemptKey) recordedRef.current = { key: attemptKey, ids: new Set() };
    return recordedRef.current.ids;
  };

  const handleAnswer = (answer: string) => {
    const question = questions[currentIndex];
    if (!question) return;
    const isFirstAnswer = answers[question.id] === undefined;
    const timeSpentMs = Date.now() - questionStartTime.current;
    questionTimes.current[question.id] = timeSpentMs;
    answerTimes.current[question.id] = new Date().toISOString();
    setAnswers((prev) => ({ ...prev, [question.id]: answer }));
    if (!recordsAtFinish) {
      const ids = recordedIds();
      if (!ids.has(question.id)) {
        ids.add(question.id);
        saveAnswer(question, answer, timeSpentMs);
      }
    }
    // Auto-advance: exam mode only (no feedback to read), first answer on this
    // question, and not the last one. 450ms lets the selection register visually.
    if (autoAdvance && effectiveMode === 'exam' && isFirstAnswer && currentIndex < questions.length - 1) {
      setTimeout(() => warpTo(currentIndex + 1), 450);
    }
  };

  const toggleFlag = () => {
    const qId = questions[currentIndex]?.id;
    if (qId === undefined) return;
    setFlagged(prev => {
      const next = new Set(prev);
      if (next.has(qId)) next.delete(qId);
      else next.add(qId);
      return next;
    });
  };

  const warpTo = (newIndex: number) => {
    if (newIndex === currentIndex || warpState !== 'idle') return;
    pendingIndex.current = newIndex;
    setWarpState('exit');
    setTimeout(() => {
      setCurrentIndex(newIndex);
      questionStartTime.current = Date.now();
      setWarpState('enter');
      setTimeout(() => setWarpState('idle'), 250);
    }, 200);
  };

  // ─── Swipe navigation (mobile): left = next, right = previous ───
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStart.current) return;
    const dx = e.changedTouches[0].clientX - touchStart.current.x;
    const dy = e.changedTouches[0].clientY - touchStart.current.y;
    touchStart.current = null;
    // Require a deliberate horizontal swipe; ignore scrolls and taps
    if (Math.abs(dx) < 60 || Math.abs(dy) > 50) return;
    if (dx < 0) warpTo(Math.min(questions.length - 1, currentIndex + 1));
    else warpTo(Math.max(0, currentIndex - 1));
  };

  // ─── Keyboard shortcuts: 1–4/A–D answer, Enter/→ next, ← prev, F flag ───
  useExamShortcuts({
    enabled: questions.length > 0 && !showResults,
    optionCount: questions[currentIndex] ? getQuestionOptions(questions[currentIndex]).length : 0,
    onSelect: (i) => {
      const q = questions[currentIndex];
      if (!q) return;
      // Feedback modes lock the question once answered
      if (effectiveMode !== 'exam' && answers[q.id] !== undefined) return;
      const opts = getQuestionOptions(q);
      if (opts[i] !== undefined) handleAnswer(opts[i]);
    },
    onNext: () => warpTo(Math.min(questions.length - 1, currentIndex + 1)),
    onPrev: () => warpTo(Math.max(0, currentIndex - 1)),
    onFlag: toggleFlag,
  });

  const handleFinish = useCallback(() => {
    // One submission per attempt (time-out and the finish button can coincide)
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearExamSession();
    const timeSpent = isTimed && deadline !== null
      ? Math.min(EXAM_DURATION_S, Math.max(0, Math.round((Date.now() - (deadline - EXAM_DURATION_S * 1000)) / 1000)))
      : Math.floor((Date.now() - startTime) / 1000);
    const results = questions.map((q) => ({
      questionId: q.id,
      category: q.category,
      correct: answers[q.id] === getCorrectAnswerText(q),
      selectedAnswer: answers[q.id],
      correctAnswer: q.correct_answer,
    }));

    const score = results.filter((r) => r.correct).length;
    const answeredTotal = results.filter(r => r.selectedAnswer !== undefined).length;
    const unansweredCount = questions.length - answeredTotal;
    const categoryBreakdown: Record<string, { correct: number; total: number }> = {};
    results.forEach((r) => {
      if (!categoryBreakdown[r.category]) {
        categoryBreakdown[r.category] = { correct: 0, total: 0 };
      }
      categoryBreakdown[r.category].total++;
      if (r.correct) categoryBreakdown[r.category].correct++;
    });

    const resultPayload = {
      id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      date: new Date().toISOString(),
      score,
      totalQuestions: questions.length,
      answeredCount: answeredTotal,
      unansweredCount,
      passed: score / questions.length >= 0.8,
      timeSpent,
      categoryBreakdown,
    };

    // Build the errors list for the review section (only questions the user actually answered wrong)
    const quizErrors: QuizError[] = results
      .filter(r => !r.correct && r.selectedAnswer !== undefined)
      .map(r => {
        const q = questions.find(qq => qq.id === r.questionId);
        if (!q) return null;
        return {
          questionText: q.question_text,
          options: [q.option_a, q.option_b, q.option_c, q.option_d],
          selectedAnswer: r.selectedAnswer || '—',
          correctAnswer: getCorrectAnswerText(q),
          category: r.category,
          explanation: q.explanation || '',
        };
      })
      .filter((e): e is QuizError => e !== null);

    // Record each answered question once, with its final answer
    if (recordsAtFinish) {
      const ids = recordedIds();
      const toRecord = questions
        .filter((q) => answers[q.id] !== undefined && !ids.has(q.id))
        .map((q) => ({
          question: q,
          selectedAnswer: answers[q.id],
          timeSpentMs: questionTimes.current[q.id],
          answeredAt: answerTimes.current[q.id],
        }));
      toRecord.forEach((r) => ids.add(r.question.id));
      // Kept on this device until saved; Elo and reviews move once they are saved
      saveAnswers(toRecord).catch(console.error);
    }

    sessionStorage.setItem('quizResults', JSON.stringify(resultPayload));
    sessionStorage.setItem('quizErrors', JSON.stringify(quizErrors));
    // Store question IDs + mode so "Refaire l'examen" can reload the same questions
    sessionStorage.setItem('quizQuestionIds', JSON.stringify(questions.map(q => q.id)));
    sessionStorage.setItem('quizMode', rawMode);

    // Persist exam result to profiles.exam_history for dashboard stats. A result that
    // cannot be saved stays on this device and is saved later (same id, never twice).
    if (user) {
      saveExamResult(user.id, {
        id: resultPayload.id,
        date: resultPayload.date,
        score,
        totalQuestions: questions.length,
        passed: score / questions.length >= 0.8,
        category: categoryParam || undefined,
        mode: rawMode,
        classId: classIdParam || undefined,
        timeSpent,
        categoryBreakdown,
      }).then((saved) => {
        if (!saved) toast.error(t('quiz.resultSaveFailed'));
      });
    }

    // If this is a parcours class quiz, update class progress and store classId
    if (classIdParam) {
      sessionStorage.setItem('quizClassId', classIdParam);
      const percent = Math.round((score / questions.length) * 100);
      const passed = score / questions.length >= 0.7; // Parcours uses 70% threshold
      updateClassProgress(classIdParam, percent, passed).catch(console.error);

      // NOTE: "seen / already-answered" questions are tracked via the user_answers
      // table (written by useQuiz.saveAnswer / saveAnswers), which is the single source
      // of truth used by the fresh/unseen filters. The old profiles.used_questions
      // mirror was redundant (and only populated on passed quizzes), so it's gone.
    } else {
      sessionStorage.removeItem('quizClassId');
    }

    // First-time anonymous demo: remember it's been used so the next attempt asks for sign-up.
    // The 5-question mini-test doesn't consume it — it's the landing hook, not the full demo.
    if (rawMode === 'demo' && !user && !isMiniQuiz) {
      try { localStorage.setItem('gocivique_demo_used', '1'); } catch { /* ignore */ }
    }
    // Navigate to the results page
    navigate('/results');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, questions, startTime, isTimed, deadline, classIdParam, categoryParam, updateClassProgress, user, rawMode, isMiniQuiz, navigate, t, effectiveMode, saveAnswers, attemptKey, recordsAtFinish]);

  // Time is up: submit the answers given so far through the normal finish path
  useEffect(() => {
    if (!isTimed || deadline === null || timeRemaining > 0) return;
    if (loading || questions.length === 0 || authLoading || resumeBelongsToOther || !accessCleared) return;
    handleFinish();
  }, [isTimed, deadline, timeRemaining, loading, questions.length, authLoading, resumeBelongsToOther, accessCleared, handleFinish]);

  const handleRetry = useCallback(() => {
    sessionStorage.removeItem('quizResults');
    sessionStorage.removeItem('quizErrors');
    setShowResults(false);
    setResultData(null);
    setResultErrors([]);
    setCurrentIndex(0);
    setAnswers({});
    setFlagged(new Set());
    clearExamSession();
    finishedRef.current = false;
    setResumed(null);
    setDeadline(null);
    setStartTime(Date.now());
    setRetryKey(prev => prev + 1);
  }, []);

  const handleGoHome = useCallback(() => {
    sessionStorage.removeItem('quizResults');
    sessionStorage.removeItem('quizErrors');
    navigate('/');
  }, [navigate]);

  // ─── Loading State ───
  if (loading || tierLoading) {
    return (
      <div className="min-h-screen bg-background">
        <div className="sticky top-0 z-50 bg-white border-b border-slate-200 h-14 flex items-center px-4">
          <button onClick={() => navigate('/learn')} className="text-slate-500 hover:text-slate-800 flex items-center gap-2 text-sm font-medium">
            <X className="h-4 w-4" /> Quitter
          </button>
        </div>
        <div className="container flex items-center justify-center py-20">
          <div className="text-center">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            <p className="text-muted-foreground">Chargement des questions...</p>
          </div>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen bg-background">
        <div className="sticky top-0 z-50 bg-white border-b border-slate-200 h-14 flex items-center px-4">
          <button onClick={() => navigate('/learn')} className="text-slate-500 hover:text-slate-800 flex items-center gap-2 text-sm font-medium">
            <X className="h-4 w-4" /> Quitter
          </button>
        </div>
        <div className="container flex flex-col items-center justify-center py-20 gap-4">
          <p className="text-muted-foreground">Aucune question disponible.</p>
          <Button variant="outline" onClick={() => navigate('/')}>
            Retour à l'accueil
          </Button>
        </div>
      </div>
    );
  }

  const currentQuestion = questions[currentIndex];
  if (!currentQuestion) return null;
  const answeredCount = Object.keys(answers).length;
  const showFeedback = locksAfterAnswer;
  const progressPercent = ((currentIndex + 1) / questions.length) * 100;
  const completedPercent = Math.round((answeredCount / questions.length) * 100);

  const timerMinutes = Math.floor(timeRemaining / 60);
  const timerSeconds = timeRemaining % 60;

  const modeLabel = classIdParam ? t('quiz.parcours')
    : effectiveMode === 'exam' ? t('quiz.exam')
      : effectiveMode === 'demo' ? t('quiz.demo')
        : effectiveMode === 'study' ? t('quiz.study')
          : t('quiz.training');

  const isFlaggedCurrent = flagged.has(currentQuestion.id);

  const flaggedCount = flagged.size;
  const remainingCount = questions.length - answeredCount;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        titleKey="seo.quizTitle"
        descriptionKey="seo.quizDesc"
        path="/quiz"
      />
      {/* ─── Exam Header ─── */}
      <div className="sticky top-0 z-50 bg-white border-b border-[#E6EAF0] shadow-sm">
        <div className="flex items-center justify-between py-2.5 px-3 sm:py-3 sm:px-4 md:px-6 max-w-7xl mx-auto w-full">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Logo size="sm" />
            <div className="min-w-0">
              <p className="text-[10px] sm:text-xs text-slate-400 truncate">{modeLabel}</p>
            </div>
          </div>

          {/* Timer — hidden on very small screens in demo mode, always visible in exam mode */}
          {effectiveMode === 'exam' && !isMiniQuiz && (
            <div className="text-center mx-2">
              <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 hidden sm:block">Temps restant</p>
              <p className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight tabular-nums text-slate-900">
                {String(timerMinutes).padStart(2, '0')}:{String(timerSeconds).padStart(2, '0')}
              </p>
            </div>
          )}

          <Button
            variant="secondary"
            size="sm"
            onClick={handleFinish}
            className="gap-1.5 sm:gap-2 rounded-full bg-[#0055A4] text-white font-bold hover:bg-[#1B6ED6] px-3 sm:px-5 text-xs sm:text-sm shrink-0"
          >
            <span className="hidden sm:inline">{t('quiz.finishExam')}</span>
            <span className="sm:hidden">{t('quiz.finish')}</span>
            <CheckCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </Button>
        </div>
      </div>

      {/* ─── Main Content ─── */}
      <div className="flex-1 w-full max-w-7xl mx-auto pt-4 sm:pt-6 pb-28 sm:pb-6 px-3 sm:px-4 md:px-6">
        <div className="flex gap-6 items-start">

          {/* ─── Left Column: Question Area ─── */}
          <div className="flex-1 min-w-0">
            {/* Progress strip */}
            <div className="glass-card rounded-xl p-3 sm:p-4 mb-4 sm:mb-6">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs sm:text-sm font-bold text-foreground">
                  Question <span className="text-primary">{currentIndex + 1}</span> sur {questions.length}
                </p>
                <p className="text-xs sm:text-sm font-bold text-primary">{completedPercent}% Complété</p>
              </div>
              <Progress value={progressPercent} className="h-1.5 sm:h-2" />
            </div>

            {/* Question card */}
            <div
              className="glass-card rounded-xl p-4 sm:p-6 md:p-8 mb-4 sm:mb-6"
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              {/* Flag toggle — desktop only (mobile version is below) */}
              <div className="hidden sm:flex justify-end mb-4">
                <button
                  onClick={toggleFlag}
                  className={`flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest transition-colors ${isFlaggedCurrent ? 'text-[#EF4135]' : 'text-muted-foreground hover:text-[#EF4135]'
                    }`}
                >
                  <Flag className={`h-3.5 w-3.5 ${isFlaggedCurrent ? 'fill-current' : ''}`} />
                  {isFlaggedCurrent ? 'Marquée' : 'Marquer pour révision'}
                </button>
              </div>

              {/* Question body */}
              <div className={warpState === 'exit' ? 'warp-exit' : warpState === 'enter' ? 'warp-enter' : ''}>
                <QuizQuestion
                  question={currentQuestion}
                  questionNumber={currentIndex + 1}
                  totalQuestions={questions.length}
                  selectedAnswer={answers[currentQuestion.id]}
                  onAnswer={handleAnswer}
                  showFeedback={showFeedback}
                  showTranslateButton={true}
                  allowFreeTranslate={false}
                  showKeyHints={true}
                />
              </div>
            </div>

            {/* ─── Mobile Flag Button (prominent, visible only on small screens) ─── */}
            <div className="sm:hidden mb-3">
              <button
                onClick={toggleFlag}
                className={`w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 font-bold text-sm uppercase tracking-widest transition-all ${isFlaggedCurrent
                  ? 'border-[#EF4135] bg-red-50 text-[#EF4135]'
                  : 'border-border/60 bg-card text-muted-foreground hover:border-[#EF4135] hover:text-[#EF4135]'
                  }`}
              >
                <Flag className={`h-4 w-4 ${isFlaggedCurrent ? 'fill-current' : ''}`} />
                {isFlaggedCurrent ? '🚩 Marquée' : '🏳️ Marquer la question'}
              </button>
            </div>

            {/* Navigation buttons — desktop/tablet only; mobile uses the fixed bottom bar */}
            <div className="hidden sm:flex items-center justify-between gap-2 sm:gap-3">
              <Button
                variant="outline"
                onClick={() => warpTo(Math.max(0, currentIndex - 1))}
                disabled={currentIndex === 0}
                className="gap-1 sm:gap-2 text-xs sm:text-sm px-3 sm:px-4 h-10 sm:h-11 rounded-xl"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Question précédente</span>
                <span className="sm:hidden">Précédent</span>
              </Button>

              <Button
                variant="ghost"
                onClick={() => warpTo(Math.min(questions.length - 1, currentIndex + 1))}
                disabled={currentIndex === questions.length - 1}
                className="gap-1 sm:gap-2 text-muted-foreground text-xs sm:text-sm h-10 sm:h-11"
              >
                Passer
              </Button>

              {currentIndex === questions.length - 1 ? (
                <Button onClick={handleFinish} className="gap-1 sm:gap-2 btn-glow text-xs sm:text-sm px-4 sm:px-6 h-10 sm:h-11 rounded-xl">
                  {t('quiz.finishExam')}
                  <CheckCircle className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  onClick={() => warpTo(Math.min(questions.length - 1, currentIndex + 1))}
                  className="gap-1 sm:gap-2 btn-glow text-xs sm:text-sm px-4 sm:px-6 h-10 sm:h-11 rounded-xl"
                >
                  <span className="hidden sm:inline">Enregistrer &</span> Suivant
                  <ChevronRight className="h-4 w-4" />
                </Button>
              )}
            </div>

            {/* Keyboard shortcuts legend + auto-advance toggle (desktop) */}
            <div className="hidden sm:flex items-center justify-between gap-3 mt-3 flex-wrap rounded-xl border border-border/50 bg-card/60 px-3 py-2">
              <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-primary">
                  <Keyboard className="h-3.5 w-3.5" />
                  {t('quiz.kbd.title')}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <KeyCap>A</KeyCap><KeyCap>D</KeyCap>
                  <span className="ml-0.5 font-medium">{t('quiz.kbd.answer')}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <KeyCap>←</KeyCap><KeyCap>→</KeyCap>
                  <span className="ml-0.5 font-medium">{t('quiz.kbd.nav')}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <KeyCap>↵</KeyCap>
                  <span className="ml-0.5 font-medium">{t('quiz.kbd.next')}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <KeyCap>F</KeyCap>
                  <span className="ml-0.5 font-medium">{t('quiz.kbd.flag')}</span>
                </span>
              </div>
              <button
                onClick={toggleAutoAdvance}
                aria-pressed={autoAdvance}
                className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest transition-colors ${autoAdvance ? 'text-primary' : 'text-muted-foreground hover:text-primary'}`}
              >
                {autoAdvance ? <Zap className="h-3.5 w-3.5" /> : <ZapOff className="h-3.5 w-3.5" />}
                {t('quiz.autoAdvance')}
              </button>
            </div>

            {/* Fixed thumb-zone action bar (mobile) */}
            {!showResults && (
              <ExamBottomBar
                current={currentIndex}
                total={questions.length}
                answered={answeredCount}
                isLast={currentIndex === questions.length - 1}
                autoAdvance={autoAdvance}
                onPrev={() => warpTo(Math.max(0, currentIndex - 1))}
                onNext={() => warpTo(Math.min(questions.length - 1, currentIndex + 1))}
                onFinish={handleFinish}
                onToggleAuto={toggleAutoAdvance}
              />
            )}

            {/* ─── Mobile Stats + Navigator (visible only on small screens) ─── */}
            <div className="lg:hidden mt-5 space-y-4">
              {/* Stats row */}
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="rounded-xl border border-border/60 bg-card p-3 text-center">
                  <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">
                    Répondu
                  </p>
                  <p className="text-xl sm:text-2xl font-extrabold text-foreground">{String(answeredCount).padStart(2, '0')}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card p-3 text-center">
                  <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">
                    Marqué
                  </p>
                  <p className="text-xl sm:text-2xl font-extrabold text-[#EF4135]">{String(flaggedCount).padStart(2, '0')}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card p-3 text-center">
                  <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">
                    Restant
                  </p>
                  <p className="text-xl sm:text-2xl font-extrabold text-foreground">{String(remainingCount).padStart(2, '0')}</p>
                </div>
              </div>

              {/* Question navigator grid */}
              <div className="rounded-xl border border-border/60 bg-card p-4">
                <h3 className="text-xs font-bold text-foreground mb-3 uppercase tracking-widest">Navigation</h3>
                <div className="grid grid-cols-5 gap-1.5">
                  {questions.map((q, idx) => {
                    const isCurrent = idx === currentIndex;
                    const isAnswered = answers[q.id] !== undefined;
                    const isFlagged = flagged.has(q.id);

                    let cls = 'bg-muted/50 text-muted-foreground border-transparent';
                    if (isCurrent) cls = 'bg-primary text-primary-foreground border-primary shadow-md';
                    else if (isFlagged) cls = 'bg-card text-[#EF4135] border-[#EF4135]/50';
                    else if (isAnswered) cls = 'bg-card text-primary border-primary/40';

                    return (
                      <button
                        key={q.id}
                        onClick={() => warpTo(idx)}
                        className={`relative h-9 rounded-lg border-2 text-[11px] font-bold transition-all ${cls}`}
                      >
                        {String(idx + 1).padStart(2, '0')}
                        {isFlagged && !isCurrent && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-[#EF4135] rounded-full border border-white" />
                        )}
                      </button>
                    );
                  })}
                </div>
                {/* Mobile legend */}
                <div className="grid grid-cols-2 gap-1.5 mt-3 text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-primary" /> Actuelle
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm border-2 border-primary/40" /> Répondu
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm border-2 border-[#EF4135]/50 relative">
                      <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 bg-[#EF4135] rounded-full" />
                    </span>
                    Marquée
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-muted/50" /> Non visité
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ─── Right Column: Sidebar (hidden on small screens) ─── */}
          <div className="hidden lg:block w-72 xl:w-80 flex-shrink-0 sticky top-20">
            <ExamNavigator
              totalQuestions={questions.length}
              currentIndex={currentIndex}
              answers={answers}
              questionIds={questions.map(q => q.id)}
              flagged={flagged}
              onJump={warpTo}
            />
          </div>
        </div>
      </div>

      <SubscriptionGate
        open={showGate}
        onOpenChange={(open) => {
          setShowGate(open);
          if (!open) navigate(-1);
        }}
        requiredTier={gateTier}
        featureLabel={gateTier === 'premium' ? 'Entraînement par catégorie' : 'Examens illimités'}
        context={gateTier === 'premium' ? 'category_training' : 'exam_limit'}
      />

      {/* ─── Exit Warning Modal ─── */}
      <Dialog open={showExitWarning} onOpenChange={setShowExitWarning}>
        <DialogContent className="p-0 sm:max-w-[420px] bg-white border-0 rounded-3xl shadow-2xl overflow-hidden [&>button]:hidden">
          {/* Top banner */}
          <div className="bg-gradient-to-br from-amber-500 to-orange-500 px-8 pt-8 pb-6 text-center relative overflow-hidden">
            <div className="absolute -top-6 -right-6 w-24 h-24 bg-white/10 rounded-full blur-xl pointer-events-none" />
            <div className="mx-auto mb-4 w-16 h-16 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border border-white/30">
              <AlertTriangle className="w-8 h-8 text-white" />
            </div>
            <h2 className="text-xl font-bold text-white mb-1">Ne partez pas encore !</h2>
            <p className="text-white/80 text-sm leading-relaxed">
              Votre examen est en cours. Si vous quittez maintenant, votre progression sera perdue et l'examen sera annulé.
            </p>
          </div>

          {/* Body */}
          <div className="px-8 py-6 space-y-3">
            <div className="rounded-xl bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-800 leading-relaxed">
              💡 <span className="font-semibold">Conseil :</span> Terminez l'examen pour voir votre score et identifier vos points faibles.
            </div>

            <Button
              onClick={() => setShowExitWarning(false)}
              className="w-full rounded-xl font-bold h-12 text-white bg-gradient-to-r from-[#0055A4] to-[#3a7cc7] hover:from-[#003d7a] hover:to-[#2f6aad] shadow-lg transition-all hover:scale-[1.02]"
            >
              Continuer l'examen
            </Button>
            <Button
              variant="ghost"
              onClick={handleExitConfirm}
              className="w-full rounded-xl font-medium h-11 text-slate-500 hover:text-slate-700 hover:bg-slate-100"
            >
              Quitter quand même
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
}
