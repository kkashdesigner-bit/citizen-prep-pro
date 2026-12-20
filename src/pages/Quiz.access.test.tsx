import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// ── Mocks: everything Quiz depends on that would hit the network ──
const useQuizMock = vi.fn();
let mockTier: 'free' | 'standard' | 'premium' | 'lifetime' = 'free';
let mockParcours: any;
let mockExamHistory: any[] = [];
let rpcReplies: Record<string, { data: any; error: any }> = {};
const rpcCalls: string[] = [];

vi.mock('@/hooks/useQuiz', () => ({ useQuiz: (opts: any) => useQuizMock(opts) }));
vi.mock('@/hooks/useSubscription', () => ({
  useSubscription: () => ({
    tier: mockTier,
    isStandardOrAbove: mockTier !== 'free',
    isPremium: mockTier === 'premium' || mockTier === 'lifetime',
    loading: false,
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, loading: false }) }));
vi.mock('@/hooks/useUserProfile', () => ({
  useUserProfile: () => ({ profile: { onboarding_completed: true }, loading: false }),
}));
vi.mock('@/hooks/useParcours', () => ({ useParcours: () => mockParcours }));
vi.mock('@/contexts/LanguageContext', () => ({
  useLanguage: () => ({ t: (k: string) => k, language: 'fr' }),
}));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { exam_history: mockExamHistory } }),
  };
  return {
    supabase: {
      from: () => chain,
      rpc: async (fn: string) => { rpcCalls.push(fn); return rpcReplies[fn] ?? { data: null, error: { code: 'PGRST202' } }; },
    },
  };
});
vi.mock('@/components/SEOHead', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionGate', () => ({
  default: ({ open, context, requiredTier, onOpenChange }: any) => (open ? (
    <div data-testid="gate">
      {context}|{requiredTier}
      <button onClick={() => onOpenChange(false)}>close-gate</button>
    </div>
  ) : null),
}));

import Quiz from './Quiz';

const CLASS_1 = '11111111-1111-1111-1111-111111111111';
const CLASS_2 = '22222222-2222-2222-2222-222222222222';
const classes = [
  { id: CLASS_1, class_number: 1, title: 'C1', description: '', estimated_minutes: 5 },
  { id: CLASS_2, class_number: 2, title: 'C2', description: '', estimated_minutes: 5 },
];

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/quiz" element={<Quiz />} />
        <Route path="/learn" element={<div>LEARN PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}
const renderQuiz = (classId: string) => renderAt(`/quiz?mode=training&classId=${classId}`);
const neverFetched = () => useQuizMock.mock.calls.every(([o]) => o.enabled === false);

const lastQuizCall = () => useQuizMock.mock.calls[useQuizMock.mock.calls.length - 1][0];

describe('Quiz ?classId= paywall', () => {
  beforeEach(() => {
    useQuizMock.mockReset();
    // Loading state: no questions rendered either way — we assert on the gate and on `enabled`.
    useQuizMock.mockReturnValue({ questions: [], loading: true, saveAnswer: vi.fn() });
    mockParcours = {
      classes, progress: {}, ready: true, loading: false,
      updateProgress: vi.fn(),
    };
    mockTier = 'free';
    mockExamHistory = [];
  });

  it('free user + first class → quiz loads, no gate', async () => {
    renderQuiz(CLASS_1);
    await waitFor(() => expect(lastQuizCall()).toMatchObject({ classId: CLASS_1, enabled: true }));
    expect(screen.queryByTestId('gate')).toBeNull();
  });

  it.each([
    ['locked second class', CLASS_2],
    ['made-up uuid', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
    ['non-uuid', '480'],
  ])('free user + %s → gate (classes), questions never fetched', async (_label, id) => {
    renderQuiz(id);
    expect(await screen.findByTestId('gate')).toHaveTextContent('classes');
    expect(neverFetched()).toBe(true);
  });

  it('free user while Parcours data is not ready → no fetch, no gate yet', () => {
    mockParcours = { ...mockParcours, ready: false, loading: true, classes: [] };
    renderQuiz(CLASS_1);
    expect(screen.queryByTestId('gate')).toBeNull();
    expect(lastQuizCall().enabled).toBe(false);
  });

  it.each(['standard', 'premium', 'lifetime'] as const)('%s user + known locked class → unchanged (allowed)', async (tier) => {
    mockTier = tier;
    renderQuiz(CLASS_2);
    await waitFor(() => expect(lastQuizCall()).toMatchObject({ classId: CLASS_2, enabled: true }));
    expect(screen.queryByTestId('gate')).toBeNull();
  });
});

describe('Quiz access is decided before anything loads', () => {
  beforeEach(() => {
    useQuizMock.mockReset();
    useQuizMock.mockReturnValue({ questions: [], loading: true, saveAnswer: vi.fn() });
    mockParcours = { classes, progress: {}, ready: true, loading: false, updateProgress: vi.fn() };
    mockExamHistory = [];
  });

  it.each([
    '/quiz?mode=study&category=Rights%20and%20duties',
    '/quiz?mode=training&category=Rights%20and%20duties',
    '/quiz?mode=training&subcategory=DDHC',
    '/quiz?mode=training&hard=1',
    '/quiz?mode=training&adaptive=1',
    '/quiz?mode=revision&category=Rights%20and%20duties',
  ])('standard + %s → premium gate, nothing fetched', async (url) => {
    mockTier = 'standard';
    renderAt(url);
    expect(await screen.findByTestId('gate')).toHaveTextContent('premium');
    expect(neverFetched()).toBe(true);
  });

  it('premium + category training → loads', async () => {
    mockTier = 'premium';
    renderAt('/quiz?mode=training&category=Rights%20and%20duties');
    await waitFor(() => expect(lastQuizCall().enabled).toBe(true));
    expect(screen.queryByTestId('gate')).toBeNull();
  });

  it('free + training → gate, nothing fetched', async () => {
    mockTier = 'free';
    renderAt('/quiz?mode=training');
    expect(await screen.findByTestId('gate')).toHaveTextContent('standard');
    expect(neverFetched()).toBe(true);
  });

  it('free + second exam today → gate, nothing fetched', async () => {
    mockTier = 'free';
    mockExamHistory = [{ date: new Date().toISOString() }];
    renderAt('/quiz?mode=exam');
    expect(await screen.findByTestId('gate')).toHaveTextContent('exam_limit');
    expect(neverFetched()).toBe(true);
  });

  it('free + first exam today → loads', async () => {
    mockTier = 'free';
    renderAt('/quiz?mode=exam');
    await waitFor(() => expect(lastQuizCall().enabled).toBe(true));
  });

  it('closing the gate goes to /learn, never back in history', async () => {
    mockTier = 'free';
    renderAt('/quiz?mode=training');
    fireEvent.click(await screen.findByText('close-gate'));
    expect(await screen.findByText('LEARN PAGE')).toBeInTheDocument();
  });

});

describe('Quiz daily exam limit from the server', () => {
  beforeEach(() => {
    useQuizMock.mockReset();
    mockParcours = { classes, progress: {}, ready: true, loading: false, updateProgress: vi.fn() };
    mockExamHistory = [];
    rpcReplies = {};
    rpcCalls.length = 0;
    mockTier = 'free';
  });

  it('can_start_exam false → gate before any question loads (even with no local history)', async () => {
    useQuizMock.mockReturnValue({ questions: [], loading: true, saveAnswer: vi.fn() });
    rpcReplies.can_start_exam = { data: false, error: null };
    renderAt('/quiz?mode=exam');
    expect(await screen.findByTestId('gate')).toHaveTextContent('exam_limit');
    expect(neverFetched()).toBe(true);
  });

  it('start_exam answers daily_exam_limit → gate', async () => {
    useQuizMock.mockReturnValue({ questions: [{ id: 1, question_text: 'Q', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_answer: 'A', category: 'Rights and duties' }], loading: false, saveAnswer: vi.fn() });
    rpcReplies.can_start_exam = { data: true, error: null };
    rpcReplies.start_exam = { data: null, error: { code: 'P0001', message: 'daily_exam_limit' } };
    renderAt('/quiz?mode=exam');
    expect(await screen.findByTestId('gate')).toHaveTextContent('exam_limit');
    expect(rpcCalls).toContain('start_exam');
  });

  it('RPCs missing → falls back to the local count (first exam allowed)', async () => {
    useQuizMock.mockReturnValue({ questions: [], loading: true, saveAnswer: vi.fn() });
    renderAt('/quiz?mode=exam');
    await waitFor(() => expect(lastQuizCall().enabled).toBe(true));
    expect(screen.queryByTestId('gate')).toBeNull();
  });

  it('a retake runs a new scored exam: it registers with start_exam and the limit applies', async () => {
    sessionStorage.setItem('retakeQuestionIds', JSON.stringify([1]));
    useQuizMock.mockReturnValue({ questions: [{ id: 1, question_text: 'Q', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_answer: 'A', category: 'Rights and duties' }], loading: false, saveAnswer: vi.fn() });
    rpcReplies.can_start_exam = { data: true, error: null };
    rpcReplies.start_exam = { data: null, error: { code: 'P0001', message: 'daily_exam_limit' } };
    renderAt('/quiz?mode=exam&retake=1');
    expect(await screen.findByTestId('gate')).toHaveTextContent('exam_limit');
    expect(rpcCalls).toContain('start_exam');
  });
});
