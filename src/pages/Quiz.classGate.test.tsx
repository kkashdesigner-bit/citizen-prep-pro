import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// ── Mocks: everything Quiz depends on that would hit the network ──
const useQuizMock = vi.fn();
let mockTier: 'free' | 'standard' | 'premium' | 'lifetime' = 'free';
let mockParcours: any;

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
    maybeSingle: async () => ({ data: { exam_history: [] } }),
  };
  return { supabase: { from: () => chain } };
});
vi.mock('@/components/SEOHead', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionGate', () => ({
  default: ({ open, context }: any) => (open ? <div data-testid="gate">{context}</div> : null),
}));

import Quiz from './Quiz';

const CLASS_1 = '11111111-1111-1111-1111-111111111111';
const CLASS_2 = '22222222-2222-2222-2222-222222222222';
const classes = [
  { id: CLASS_1, class_number: 1, title: 'C1', description: '', estimated_minutes: 5 },
  { id: CLASS_2, class_number: 2, title: 'C2', description: '', estimated_minutes: 5 },
];

function renderQuiz(classId: string) {
  return render(
    <MemoryRouter initialEntries={[`/quiz?mode=training&classId=${classId}`]}>
      <Quiz />
    </MemoryRouter>,
  );
}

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
  });

  it('free user + first class → quiz loads, no gate', () => {
    renderQuiz(CLASS_1);
    expect(screen.queryByTestId('gate')).toBeNull();
    expect(lastQuizCall()).toMatchObject({ classId: CLASS_1, enabled: true });
  });

  it.each([
    ['locked second class', CLASS_2],
    ['made-up uuid', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
    ['non-uuid', '480'],
  ])('free user + %s → gate (classes), questions never fetched', (_label, id) => {
    renderQuiz(id);
    expect(screen.getByTestId('gate')).toHaveTextContent('classes');
    expect(useQuizMock.mock.calls.every(([o]) => o.enabled === false)).toBe(true);
  });

  it('free user while Parcours data is not ready → no fetch, no gate yet', () => {
    mockParcours = { ...mockParcours, ready: false, loading: true, classes: [] };
    renderQuiz(CLASS_1);
    expect(screen.queryByTestId('gate')).toBeNull();
    expect(lastQuizCall().enabled).toBe(false);
  });

  it.each(['standard', 'premium', 'lifetime'] as const)('%s user + locked class → unchanged (allowed)', (tier) => {
    mockTier = tier;
    renderQuiz(CLASS_2);
    expect(screen.queryByTestId('gate')).toBeNull();
    expect(lastQuizCall()).toMatchObject({ classId: CLASS_2, enabled: true });
  });
});
