import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent, renderHook } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { useEffect, useReducer } from 'react';

const H = vi.hoisted(() => ({
  // Stable auth value: only replaced when a test simulates an auth event
  auth: { user: { id: 'u1' } as any, loading: false },
  listeners: new Set<() => void>(),
  log: [] as { table: string; m: string; args: any[] }[],
  updates: [] as any[],
  inserts: [] as any[],
  rpcs: [] as any[],
  historyReads: 0,
  historyResponder: null as null | ((n: number) => any),
  updateError: null as null | ((payload: any) => any),
  toasts: [] as string[],
  upserts: [] as any[],
  pastAnswers: [] as any[],
  profileLoading: false,
  // Number of next user_answers writes that fail as if the network were down
  answerFailures: 0,
}));

const CATS = [
  'Principles and values of the Republic',
  'Institutional and political system',
  'Rights and duties',
  'History, geography and culture',
  'Living in French society',
];
function q(id: number, cat: string) {
  return {
    id, question_text: `Q${id}`, option_a: `A${id}`, option_b: `B${id}`, option_c: `C${id}`, option_d: `D${id}`,
    correct_answer: 'option_a', explanation: '', language: 'fr', category: cat, subcategory: null, level: 'CSP',
    exam_category: 'CSP',
  };
}
// Every fetch returns a different slice of the pool, like the cooldown filter does after answers.
let fetchRound = 0;
function resolve(table: string, calls: [string, any[]][]) {
  const has = (m: string) => calls.find((c) => c[0] === m);
  if (has('insert')) { H.inserts.push({ table, row: has('insert')![1][0] }); return { error: null }; }
  if (has('update')) {
    const payload = has('update')![1][0];
    const error = H.updateError?.(payload) ?? null;
    if (error) return { error };
    H.updates.push({ table, payload });
    return { error: null };
  }
  if (has('upsert')) {
    if (table === 'user_answers' && H.answerFailures > 0) {
      H.answerFailures--;
      return { error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 };
    }
    H.upserts.push({ table, row: has('upsert')![1][0], options: has('upsert')![1][1] });
    return { error: null };
  }
  if (table === 'user_answers') return { data: H.pastAnswers, error: null };
  if (table === 'profiles') {
    const sel = String(has('select')?.[1][0] ?? '');
    if (sel === 'exam_history') {
      H.historyReads++;
      if (H.historyResponder) return H.historyResponder(H.historyReads);
      return { data: { exam_history: [] }, error: null };
    }
    if (sel === 'preferred_language') return { data: { preferred_language: 'fr' }, error: null };
    return { data: null, error: null };
  }
  if (table === 'questions') {
    const catCall = calls.find((c) => c[0] === 'eq' && c[1][0] === 'category');
    const inCall = calls.find((c) => c[0] === 'in' && c[1][0] === 'id');
    if (inCall) {
      const ids = inCall[1][1] as number[];
      return { data: ids.map((id) => q(id, CATS[Math.floor(id / 1000) % 5])), error: null };
    }
    const lim = (has('limit')?.[1][0] as number) ?? 100;
    if (!catCall) return { data: [], error: null };
    const ci = CATS.indexOf(catCall[1][1]);
    const off = (fetchRound++ % 7) * 3;
    const pool = Array.from({ length: 100 }, (_, i) => q(ci * 1000 + i + 1 + off, CATS[ci]));
    return { data: pool.slice(0, lim), error: null };
  }
  return { data: [], error: null };
}
vi.mock('@/integrations/supabase/client', () => {
  const mk = (table: string) => {
    const calls: [string, any[]][] = [];
    const b: any = {};
    ['select', 'eq', 'in', 'not', 'gte', 'lte', 'lt', 'order', 'limit', 'insert', 'update', 'upsert', 'neq', 'is', 'maybeSingle', 'single']
      .forEach((m) => { b[m] = (...args: any[]) => { calls.push([m, args]); H.log.push({ table, m, args }); return b; }; });
    b.then = (res: any, rej: any) => Promise.resolve(resolve(table, calls)).then(res, rej);
    return b;
  };
  return {
    supabase: {
      from: (t: string) => mk(t),
      rpc: (...a: any[]) => { H.rpcs.push(a); return Promise.resolve({ error: null }); },
      functions: { invoke: async () => ({ error: null }) },
      // The session follows the signed-in user of the test
      auth: { getSession: async () => ({ data: { session: H.auth.user ? { user: H.auth.user } : null }, error: null }) },
    },
  };
});
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => {
    const [, force] = useReducer((x: number) => x + 1, 0);
    useEffect(() => { H.listeners.add(force); return () => { H.listeners.delete(force); }; }, []);
    return H.auth;
  },
}));
const PROFILE = { onboarding_completed: true, goal_type: 'csp' as string | null };
vi.mock('@/hooks/useUserProfile', () => ({
  GOAL_TO_LEVEL: { naturalisation: 'Naturalisation', carte_resident: 'CR', csp: 'CSP' },
  useUserProfile: () => ({
    profile: H.auth.user && !H.profileLoading ? PROFILE : null,
    loading: H.auth.user ? H.profileLoading : false,
  }),
}));
const SUB = { tier: 'premium', isStandardOrAbove: true, isPremium: true, loading: false, isQuestionsLimitReached: false };
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => SUB }));
const PARCOURS = { updateProgress: async () => {} };
vi.mock('@/hooks/useParcours', () => ({ useParcours: () => PARCOURS }));
const LANG = { t: (k: string) => k, language: 'fr', setLanguage: () => {} };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));
vi.mock('@/components/SEOHead', () => ({ default: () => null }));
vi.mock('@/components/Logo', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionGate', () => ({ default: ({ open }: any) => (open ? <div>PAYWALL</div> : null) }));
vi.mock('@/lib/sounds', () => ({ playCorrectSound: () => {}, playIncorrectSound: () => {} }));
vi.mock('@/components/TranslateButton', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: (m: string) => { H.toasts.push(m); }, success: () => {} } }));

import Quiz from '@/pages/Quiz';
import PendingExamResultsSync from '@/components/PendingExamResultsSync';
import { readPendingAnswers } from '@/lib/pendingAnswers';
import { useQuiz } from '@/hooks/useQuiz';

const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
let resultsMounts = 0;
function ResultsStub() {
  useEffect(() => { resultsMounts++; }, []);
  return <div>RESULTS PAGE</div>;
}
function renderQuiz(url = '/quiz?mode=exam&limit=40') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/quiz" element={<Quiz />} />
        <Route path="/learn" element={<div>LEARN PAGE</div>} />
        <Route path="/results" element={<ResultsStub />} />
      </Routes>
    </MemoryRouter>,
  );
}
const answered = () => screen.getAllByText('Répondu')[0].nextElementSibling!.textContent;
const timer = () => Array.from(document.querySelectorAll('p')).find((p) => /^\d\d:\d\d$/.test(p.textContent || ''))?.textContent;
const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
const questionQueries = () => H.log.filter((l) => l.table === 'questions' && l.m === 'select').length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  H.auth = { user: { id: 'u1' }, loading: false };
  H.log = []; H.updates = []; H.inserts = []; H.rpcs = [];
  H.historyReads = 0; H.historyResponder = null; H.updateError = null; H.toasts = [];
  H.upserts = []; H.pastAnswers = []; H.profileLoading = false; H.answerFailures = 0;
  PROFILE.goal_type = 'csp';
  Object.assign(SUB, { tier: 'premium', isStandardOrAbove: true, isPremium: true });
  fetchRound = 0;
  resultsMounts = 0;
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('Quiz exam: auth refresh', () => {
  it('keeps answers when the auth user object is replaced with the same id', async () => {
    renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    await key('2'); await flush(1000);
    await flush(60_000);
    expect(answered()).toBe('02');
    const before = timer();
    // Tab refocus / token refresh: a new object for the same user
    await act(async () => { H.auth = { user: { id: 'u1' }, loading: false }; H.listeners.forEach((f) => f()); });
    await flush(50);
    expect(answered()).toBe('02');
    expect(timer()).toBe(before);
  });

  it('does not query questions while auth is loading, then fetches once', async () => {
    // Reference: number of question queries for one exam fetch with auth ready
    renderHook(() => useQuiz({ mode: 'exam' }));
    await flush(50);
    const single = questionQueries();
    expect(single).toBeGreaterThan(0);

    H.log = [];
    H.auth = { user: null, loading: true };
    const { result } = renderHook(() => useQuiz({ mode: 'exam' }));
    await flush(50);
    expect(questionQueries()).toBe(0);
    expect(result.current.loading).toBe(true);

    await act(async () => { H.auth = { user: { id: 'u1' }, loading: false }; H.listeners.forEach((f) => f()); });
    await flush(50);
    expect(questionQueries()).toBe(single);
    expect(result.current.loading).toBe(false);
    expect(result.current.questions.length).toBe(40);
  });

  it('does not refetch when the auth user is replaced with the same id', async () => {
    const { result } = renderHook(() => useQuiz({ mode: 'exam' }));
    await flush(50);
    const ids = result.current.questions.map((x) => x.id).join(',');
    await act(async () => { H.auth = { user: { id: 'u1' }, loading: false }; H.listeners.forEach((f) => f()); });
    await flush(50);
    expect(result.current.questions.map((x) => x.id).join(',')).toBe(ids);
  });
});

const MIN = 60 * 1000;
const EXAM_KEY = 'examInProgress';
const historyWrites = () => H.updates.filter((u) => u.table === 'profiles' && u.payload.exam_history).length;
const storedResult = () => JSON.parse(sessionStorage.getItem('quizResults') || 'null');
const firstQuestionText = () => screen.getAllByText(/^Q\d+$/)[0].textContent;
const showTab = async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
};

describe('Quiz exam: 45-minute limit', () => {
  it('submits automatically once when the time runs out', async () => {
    renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    await flush(45 * MIN + 5000);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(resultsMounts).toBe(1);
    expect(historyWrites()).toBe(1);
    expect(storedResult().answeredCount).toBe(1);
    expect(storedResult().timeSpent).toBeLessThanOrEqual(45 * 60);
  });

  it('shows the right remaining time after the tab was in the background', async () => {
    renderQuiz();
    await flush(50);
    expect(timer()).toBe('45:00');
    // Background tab / phone asleep: the clock moves on but no interval ticks run
    vi.setSystemTime(Date.now() + 10 * MIN);
    await showTab();
    expect(timer()).toBe('35:00');
  });

  it('submits once when the deadline passed while the tab was in the background', async () => {
    renderQuiz();
    await flush(50);
    vi.setSystemTime(Date.now() + 50 * MIN);
    await showTab();
    await showTab();
    await flush(3000);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(resultsMounts).toBe(1);
    expect(historyWrites()).toBe(1);
    expect(storedResult().timeSpent).toBeLessThanOrEqual(45 * 60);
  });

  it('starts the countdown when the questions are shown, not on mount', async () => {
    renderQuiz();
    // Questions take a while to arrive
    vi.setSystemTime(Date.now() + 2 * MIN);
    await flush(50);
    await showTab();
    expect(timer()).toBe('45:00');
  });

  it('leaves untimed modes alone', async () => {
    renderQuiz('/quiz?mode=training&category=Rights%20and%20duties');
    await flush(50);
    expect(screen.getAllByText('Répondu').length).toBeGreaterThan(0);
    expect(timer()).toBeUndefined();
    await flush(46 * MIN);
    expect(screen.queryByText('RESULTS PAGE')).toBeNull();
    expect(sessionStorage.getItem(EXAM_KEY)).toBeNull();
  });

  it('resumes the same exam with the same deadline after a reload in the same tab', async () => {
    const first = renderQuiz();
    await flush(50);
    const q1 = firstQuestionText();
    await key('1'); await flush(1000);
    await key('2'); await flush(1000);
    await key('f');
    await flush(10 * MIN);
    const before = timer();
    // A reload does not run React cleanups: keep what was stored
    const snapshot = sessionStorage.getItem(EXAM_KEY);
    expect(snapshot).not.toBeNull();
    first.unmount();
    sessionStorage.setItem(EXAM_KEY, snapshot!);

    renderQuiz();
    await flush(50);
    expect(answered()).toBe('02');
    expect(timer()).toBe(before);
    expect(screen.getAllByText('Marqué')[0].nextElementSibling!.textContent).toBe('01');
    // Back on the question the user was on
    expect(screen.getAllByText(/^Q\d+$/)[0].textContent).not.toBe(q1);
    fireEvent.click(document.querySelectorAll('.grid-cols-5')[0].querySelectorAll('button')[0]);
    await flush(500);
    expect(firstQuestionText()).toBe(q1);
  });

  it('submits on reload when the stored deadline has passed', async () => {
    const first = renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    const snapshot = sessionStorage.getItem(EXAM_KEY)!;
    first.unmount();
    sessionStorage.setItem(EXAM_KEY, snapshot);
    vi.setSystemTime(Date.now() + 50 * MIN);

    renderQuiz();
    await flush(50);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(resultsMounts).toBe(1);
    expect(storedResult().answeredCount).toBe(1);
    expect(storedResult().timeSpent).toBeLessThanOrEqual(45 * 60);
  });

  it('does not resume an exam stored for another account', async () => {
    const first = renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    const snapshot = sessionStorage.getItem(EXAM_KEY)!;
    first.unmount();
    sessionStorage.setItem(EXAM_KEY, snapshot);

    H.auth = { user: { id: 'u2' }, loading: false };
    renderQuiz();
    await flush(50);
    expect(answered()).toBe('00');
    expect(timer()).toBe('45:00');
  });

  it('clears the stored exam when the exam ends or the user leaves', async () => {
    const a = renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    expect(sessionStorage.getItem(EXAM_KEY)).not.toBeNull();
    a.unmount();
    expect(sessionStorage.getItem(EXAM_KEY)).toBeNull();

    renderQuiz();
    await flush(50);
    await act(() => { fireEvent.click(screen.getAllByText('quiz.finishExam')[0]); });
    await flush(50);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(sessionStorage.getItem(EXAM_KEY)).toBeNull();
  });
});

const finishExam = async () => {
  await act(() => { fireEvent.click(screen.getAllByText('quiz.finishExam')[0]); });
};
const historyPayloads = () => H.updates.filter((u) => u.table === 'profiles' && u.payload.exam_history).map((u) => u.payload.exam_history);
const OLD = Array.from({ length: 5 }, (_, i) => ({ date: `2026-01-0${i + 1}T10:00:00.000Z`, score: 30, totalQuestions: 40, passed: false }));
const PENDING_KEY = 'gocivique_pending_exam_results:u1';

describe('Quiz exam: saving the result', () => {
  it('does not overwrite the history when reading it fails', async () => {
    // First read (daily count) works; every read at the end of the exam fails
    H.historyResponder = (n) => (n === 1
      ? { data: { exam_history: OLD }, error: null }
      : { data: null, error: { message: 'Failed to fetch' } });
    renderQuiz();
    await flush(50);
    await finishExam();
    await flush(30_000);
    expect(historyPayloads()).toEqual([]);
    expect(H.toasts).toEqual(['quiz.resultSaveFailed']);
    const kept = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe(storedResult().id);
  });

  it('retries a failed save and appends to the existing history', async () => {
    H.historyResponder = () => ({ data: { exam_history: OLD }, error: null });
    let failures = 1;
    H.updateError = (p) => (p.exam_history && failures-- > 0 ? { message: 'timeout' } : null);
    renderQuiz();
    await flush(50);
    await finishExam();
    await flush(30_000);
    const writes = historyPayloads();
    expect(writes).toHaveLength(1);
    expect(writes[0].slice(0, 5)).toEqual(OLD);
    expect(writes[0]).toHaveLength(6);
    expect(writes[0][5].id).toBe(storedResult().id);
    expect(H.toasts).toEqual([]);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('saves a result kept from an earlier failed save with the next exam, once', async () => {
    const earlier = { id: 'earlier-1', date: '2026-02-01T10:00:00.000Z', score: 25, totalQuestions: 40, passed: false };
    localStorage.setItem(PENDING_KEY, JSON.stringify([earlier]));
    H.historyResponder = () => ({ data: { exam_history: OLD }, error: null });
    renderQuiz();
    await flush(50);
    await finishExam();
    await flush(30_000);
    const writes = historyPayloads();
    expect(writes).toHaveLength(1);
    expect(writes[0].map((e: any) => e.id)).toEqual([...OLD.map(() => undefined), 'earlier-1', storedResult().id]);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });
});

const answerRows = () => [...H.inserts, ...H.upserts]
  .filter((i) => i.table === 'user_answers')
  .flatMap((i) => (Array.isArray(i.row) ? i.row : [i.row]));
const eloUpdates = () => H.rpcs.filter((r) => r[0] === 'update_elo_rating');
const reviewUpdates = () => H.upserts.filter((u) => u.table === 'question_reviews');
const currentQuestionId = () => Number(firstQuestionText()!.slice(1));

describe('Quiz: recording answers', () => {
  it('exam: records the final answer of each question once, when the exam is submitted', async () => {
    localStorage.setItem('exam_auto_advance', 'off');
    renderQuiz();
    await flush(50);
    const first = currentQuestionId();
    await key('1'); await key('2'); await key('1'); await key('3');
    await flush(50);
    await key('ArrowRight'); await flush(500);
    const second = currentQuestionId();
    await key('2'); await key('1');
    await flush(50);
    // Nothing is recorded while the exam is in progress
    expect(answerRows()).toHaveLength(0);
    expect(eloUpdates()).toHaveLength(0);
    expect(reviewUpdates()).toHaveLength(0);

    await finishExam();
    await flush(5000);
    const rows = answerRows();
    expect(rows.map((r) => r.question_id).sort()).toEqual([first, second].sort());
    expect(rows.find((r) => r.question_id === first).selected_answer).toBe(`C${first}`);
    expect(rows.find((r) => r.question_id === first).is_correct).toBe(false);
    expect(rows.find((r) => r.question_id === second).selected_answer).toBe(`A${second}`);
    expect(rows.find((r) => r.question_id === second).is_correct).toBe(true);
    expect(eloUpdates().map((r) => r[1].p_question_id).sort()).toEqual([first, second].sort());
    expect(reviewUpdates().map((u) => u.row.question_id).sort()).toEqual([first, second].sort());
  });

  it('exam: answers are written with their own ids, without updating rows already saved', async () => {
    renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    await finishExam();
    await flush(5000);
    const writes = H.upserts.filter((u) => u.table === 'user_answers');
    expect(writes).toHaveLength(1);
    expect(writes[0].options).toEqual({ onConflict: 'id', ignoreDuplicates: true });
    expect(writes[0].row[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(writes[0].row[0].user_id).toBe('u1');
    expect(typeof writes[0].row[0].answered_at).toBe('string');
    expect(H.inserts.filter((i) => i.table === 'user_answers')).toHaveLength(0);
  });

  it('exam: answers that cannot be saved stay on the device, and Elo and reviews wait for them', async () => {
    H.answerFailures = 3;
    localStorage.setItem('exam_auto_advance', 'off');
    renderQuiz();
    await flush(50);
    const first = currentQuestionId();
    await key('1'); await flush(1000);
    await key('ArrowRight'); await flush(500);
    const second = currentQuestionId();
    await key('2'); await flush(1000);
    await finishExam();
    await flush(10_000);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(answerRows()).toHaveLength(0);
    expect(eloUpdates()).toHaveLength(0);
    expect(reviewUpdates()).toHaveLength(0);
    const kept = readPendingAnswers('u1');
    expect(kept.flatMap((b) => b.answers.map((a) => a.question_id)).sort()).toEqual([first, second].sort());
    // Only the exam result toast, no second message for the answers
    expect(H.toasts).toEqual([]);

    // Next app load: saved once, then Elo and reviews once per question
    render(<PendingExamResultsSync />);
    await flush(5000);
    render(<PendingExamResultsSync />);
    await flush(5000);
    expect(answerRows().map((r) => r.question_id).sort()).toEqual([first, second].sort());
    expect(answerRows().map((r) => r.id).sort()).toEqual(kept.flatMap((b) => b.answers.map((a) => a.id)).sort());
    expect(eloUpdates().map((r) => r[1].p_question_id).sort()).toEqual([first, second].sort());
    expect(reviewUpdates().map((u) => u.row.question_id).sort()).toEqual([first, second].sort());
    expect(readPendingAnswers('u1')).toEqual([]);
  });

  it('exam: submitting twice (time-out and button together) records the answers once', async () => {
    renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    await flush(45 * MIN + 5000);
    expect(answerRows()).toHaveLength(1);
    expect(eloUpdates()).toHaveLength(1);
  });

  it('revision: records the final answer once, when the quiz is finished', async () => {
    H.pastAnswers = [{ question_id: 1001, is_correct: false }, { question_id: 2002, is_correct: false }];
    renderQuiz('/quiz?mode=revision');
    await flush(50);
    const id = currentQuestionId();
    // No feedback in revision: the options stay clickable after answering
    const pick = async (o: string) => { await act(() => { fireEvent.click(screen.getByText(`${o}${id}`)); }); await flush(50); };
    await pick('B'); await pick('A');
    // Nothing is recorded while the answer can still be changed
    expect(answerRows()).toHaveLength(0);
    expect(eloUpdates()).toHaveLength(0);
    expect(reviewUpdates()).toHaveLength(0);

    await finishExam();
    await flush(5000);
    expect(answerRows()).toHaveLength(1);
    expect(answerRows()[0].question_id).toBe(id);
    expect(answerRows()[0].selected_answer).toBe(`A${id}`);
    expect(answerRows()[0].is_correct).toBe(true);
    expect(eloUpdates()).toHaveLength(1);
    expect(eloUpdates()[0][1]).toMatchObject({ p_question_id: id, p_is_correct: true });
    expect(reviewUpdates()).toHaveLength(1);
    // A correct answer gives a passing review quality (an incorrect one gives 1)
    expect(reviewUpdates()[0].row.last_quality).toBeGreaterThanOrEqual(2);
    // The stored answer matches the scored one
    expect(storedResult().score).toBe(1);
  });

  it('revision: a changed answer that ends up wrong is recorded as wrong', async () => {
    H.pastAnswers = [{ question_id: 1001, is_correct: false }, { question_id: 2002, is_correct: false }];
    renderQuiz('/quiz?mode=revision');
    await flush(50);
    const id = currentQuestionId();
    const pick = async (o: string) => { await act(() => { fireEvent.click(screen.getByText(`${o}${id}`)); }); await flush(50); };
    await pick('A'); await pick('B');
    await finishExam();
    await flush(5000);
    expect(answerRows()).toHaveLength(1);
    expect(answerRows()[0].selected_answer).toBe(`B${id}`);
    expect(answerRows()[0].is_correct).toBe(false);
    expect(eloUpdates()).toHaveLength(1);
    expect(eloUpdates()[0][1].p_is_correct).toBe(false);
    expect(reviewUpdates()[0].row.last_quality).toBe(1);
    expect(storedResult().score).toBe(0);
  });

  it('demo: records no answers', async () => {
    const csv = 'question_text;option_a;option_b;option_c;option_d;correct_answer\n'
      + Array.from({ length: 5 }, (_, i) => `D${i};a${i};b${i};c${i};d${i};option_a`).join('\n');
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => csv }));
    try {
      renderQuiz('/quiz?mode=demo');
      await flush(50);
      const n = screen.getAllByText(/^D\d$/)[0].textContent!.slice(1);
      await act(() => { fireEvent.click(screen.getByText(`b${n}`)); }); await flush(50);
      await act(() => { fireEvent.click(screen.getByText(`a${n}`)); }); await flush(50);
      await finishExam();
      await flush(5000);
      expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
      expect(answerRows()).toHaveLength(0);
      expect(eloUpdates()).toHaveLength(0);
      expect(reviewUpdates()).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('training: one row per answered question', async () => {
    renderQuiz('/quiz?mode=training&category=Rights%20and%20duties');
    await flush(50);
    await key('1'); await flush(50);
    await key('2'); await flush(50);
    await key('ArrowRight'); await flush(500);
    await key('3'); await flush(50);
    expect(answerRows()).toHaveLength(2);
    expect(eloUpdates()).toHaveLength(2);
  });
});

describe('Quiz exam: stored history entry', () => {
  it('stores the time spent and the per-theme results with the exam', async () => {
    renderQuiz();
    await flush(50);
    await key('1'); await flush(1000);
    await key('2'); await flush(1000);
    await flush(3 * MIN);
    await finishExam();
    await flush(5000);
    const [written] = historyPayloads();
    const entry = written[written.length - 1];
    const shown = storedResult();
    expect(entry.timeSpent).toBe(shown.timeSpent);
    expect(entry.timeSpent).toBeGreaterThanOrEqual(3 * 60);
    expect(entry.categoryBreakdown).toEqual(shown.categoryBreakdown);
    const totals = Object.values(entry.categoryBreakdown as Record<string, { correct: number; total: number }>);
    expect(totals.reduce((n, c) => n + c.total, 0)).toBe(40);
    expect(totals.reduce((n, c) => n + c.correct, 0)).toBe(1);
  });
});

describe('Quiz exam: level', () => {
  const levelQueries = () => H.log
    .filter((l) => l.table === 'questions' && l.m === 'in' && l.args[0] === 'exam_category')
    .map((l) => [...l.args[1]].sort().join(','));
  const shownTotal = () => {
    const el = Array.from(document.querySelectorAll('div')).find((d) => /^Question \d+ sur \d+$/.test(d.textContent || ''));
    return Number(el!.textContent!.match(/sur (\d+)/)![1]);
  };

  it('uses the Naturalisation pool for a Naturalisation candidate', async () => {
    PROFILE.goal_type = 'naturalisation';
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    const levels = levelQueries();
    expect(levels.length).toBeGreaterThan(0);
    expect(new Set(levels)).toEqual(new Set(['CR,CSP,Naturalisation']));
  });

  it('uses the carte de résident pool for a carte de résident candidate', async () => {
    PROFILE.goal_type = 'carte_resident';
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(new Set(levelQueries())).toEqual(new Set(['CR,CSP']));
  });

  it('waits for the profile before loading questions', async () => {
    PROFILE.goal_type = 'naturalisation';
    H.profileLoading = true;
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(questionQueries()).toBe(0);
    H.profileLoading = false;
    await act(async () => { H.listeners.forEach((f) => f()); });
    await flush(50);
    expect(new Set(levelQueries())).toEqual(new Set(['CR,CSP,Naturalisation']));
  });

  it('a level given in the link wins over the profile goal', async () => {
    PROFILE.goal_type = 'naturalisation';
    renderQuiz('/quiz?mode=exam&level=CSP&limit=40');
    await flush(50);
    expect(new Set(levelQueries())).toEqual(new Set(['CSP']));
  });

  it('ignores an unknown level in the link and uses the profile goal', async () => {
    PROFILE.goal_type = 'carte_resident';
    renderQuiz('/quiz?mode=exam&level=XYZ&limit=40');
    await flush(50);
    expect(new Set(levelQueries())).toEqual(new Set(['CR,CSP']));
  });

  it('uses the CSP pool when the profile has no goal', async () => {
    PROFILE.goal_type = null;
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(new Set(levelQueries())).toEqual(new Set(['CSP']));
  });

  for (const goal of ['naturalisation', 'carte_resident']) {
    it(`a free ${goal} candidate gets a full 40-question exam`, async () => {
      PROFILE.goal_type = goal;
      Object.assign(SUB, { tier: 'free', isStandardOrAbove: false, isPremium: false });
      renderQuiz('/quiz?mode=exam');
      await flush(50);
      expect(levelQueries().length).toBeGreaterThan(0);
      expect(shownTotal()).toBe(40);
    });
  }
});

describe('Quiz: free daily mock exam', () => {
  const todayAt = (extra: Record<string, unknown>) =>
    ({ date: new Date().toISOString(), score: 30, totalQuestions: 40, passed: false, ...extra });
  const withHistory = (history: any[]) => {
    H.historyResponder = () => ({ data: { exam_history: history }, error: null });
  };
  const paywall = () => screen.queryByText('PAYWALL');
  beforeEach(() => {
    Object.assign(SUB, { tier: 'free', isStandardOrAbove: false, isPremium: false });
  });

  it('a theme quiz, a class quiz or a demo taken today leaves the mock exam available', async () => {
    withHistory([
      todayAt({ mode: 'exam', category: 'Rights and duties' }),
      todayAt({ mode: 'exam', classId: 'c1' }),
      todayAt({ mode: 'demo' }),
    ]);
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(paywall()).toBeNull();
  });

  it('a mock exam taken today uses up the free mock exam', async () => {
    withHistory([todayAt({ mode: 'exam' })]);
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(paywall()).not.toBeNull();
  });

  it('a mock exam taken yesterday does not count', async () => {
    withHistory([{ ...todayAt({ mode: 'exam' }), date: new Date(Date.now() - 36 * 3600 * 1000).toISOString() }]);
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(paywall()).toBeNull();
  });

  it('while the paywall is shown the exam clock does not run and nothing is submitted', async () => {
    withHistory([todayAt({ mode: 'exam' })]);
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(paywall()).not.toBeNull();
    await flush(46 * MIN);
    expect(historyWrites()).toBe(0);
    expect(screen.queryByText('RESULTS PAGE')).toBeNull();
    expect(resultsMounts).toBe(0);
    expect(sessionStorage.getItem(EXAM_KEY)).toBeNull();
  });

  it('the exam clock waits until today\'s exams are known', async () => {
    // Today's history takes longer to arrive than the exam lasts
    H.historyResponder = () => new Promise((r) => setTimeout(() => r({ data: { exam_history: [todayAt({ mode: 'exam' })] }, error: null }), 50 * MIN));
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    await flush(46 * MIN);
    expect(historyWrites()).toBe(0);
    expect(screen.queryByText('RESULTS PAGE')).toBeNull();
    await flush(5 * MIN);
    expect(paywall()).not.toBeNull();
    await flush(46 * MIN);
    expect(historyWrites()).toBe(0);
    expect(screen.queryByText('RESULTS PAGE')).toBeNull();
  });

  it('starts the clock once a free user is cleared to take the exam', async () => {
    withHistory([]);
    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(paywall()).toBeNull();
    expect(timer()).toBe('45:00');
    await flush(10 * MIN);
    expect(timer()).toBe('35:00');
  });

  it('a resumed exam whose time ran out is submitted for a free user cleared to take it', async () => {
    withHistory([]);
    const first = renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    await key('1'); await flush(1000);
    const snapshot = sessionStorage.getItem(EXAM_KEY)!;
    expect(snapshot).not.toBeNull();
    first.unmount();
    sessionStorage.setItem(EXAM_KEY, snapshot);
    vi.setSystemTime(Date.now() + 50 * MIN);

    renderQuiz('/quiz?mode=exam&limit=40');
    await flush(50);
    expect(screen.queryByText('RESULTS PAGE')).not.toBeNull();
    expect(resultsMounts).toBe(1);
    await flush(5000);
    expect(historyWrites()).toBe(1);
    expect(storedResult().answeredCount).toBe(1);
  });

  it('a theme quiz in exam mode stays limited as before once anything was taken today', async () => {
    withHistory([todayAt({ mode: 'exam', category: 'Rights and duties' })]);
    renderQuiz('/quiz?category=Rights%20and%20duties');
    await flush(50);
    expect(paywall()).not.toBeNull();
  });
});
