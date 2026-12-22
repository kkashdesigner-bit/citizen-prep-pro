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
  if (has('insert')) return { error: null };
  if (has('update')) { H.updates.push({ table, payload: has('update')![1][0] }); return { error: null }; }
  if (has('upsert')) return { error: null };
  if (table === 'profiles') {
    const sel = String(has('select')?.[1][0] ?? '');
    if (sel === 'exam_history') return { data: { exam_history: [] }, error: null };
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
      rpc: () => Promise.resolve({ error: null }),
      functions: { invoke: async () => ({ error: null }) },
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
const PROFILE = { onboarding_completed: true, goal_type: 'csp' };
vi.mock('@/hooks/useUserProfile', () => ({
  GOAL_TO_LEVEL: { naturalisation: 'Naturalisation', carte_resident: 'CR', csp: 'CSP' },
  useUserProfile: () => ({ profile: H.auth.user ? PROFILE : null, loading: false }),
}));
const SUB = { tier: 'premium', isStandardOrAbove: true, isPremium: true, loading: false, isQuestionsLimitReached: false };
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => SUB }));
const PARCOURS = { updateProgress: async () => {} };
vi.mock('@/hooks/useParcours', () => ({ useParcours: () => PARCOURS }));
const LANG = { t: (k: string) => k, language: 'fr', setLanguage: () => {} };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));
vi.mock('@/components/SEOHead', () => ({ default: () => null }));
vi.mock('@/components/Logo', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionGate', () => ({ default: () => null }));
vi.mock('@/lib/sounds', () => ({ playCorrectSound: () => {}, playIncorrectSound: () => {} }));
vi.mock('@/components/TranslateButton', () => ({ default: () => null }));

import Quiz from '@/pages/Quiz';
import { useQuiz } from '@/hooks/useQuiz';

const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
function renderQuiz(url = '/quiz?mode=exam&limit=40') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/quiz" element={<Quiz />} />
        <Route path="/results" element={<div>RESULTS PAGE</div>} />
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
  H.log = []; H.updates = [];
  fetchRound = 0;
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
