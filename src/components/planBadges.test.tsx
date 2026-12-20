import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Real LanguageContext: without a provider it falls back to the French texts.
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'x@y.z' }, displayName: 'Ana Test', avatarUrl: null, signOut: vi.fn(), loading: false }),
}));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null, loading: false }), GOAL_LABELS: {} }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useNextAction', () => ({
  useNextAction: () => ({ icon: () => null, title: 'next', description: '', route: '/', cta: 'go' }),
}));

const base = { loading: false, uniqueQuestionsAnswered: 0, isQuestionsLimitReached: false };
const SUBS = {
  free: { ...base, tier: 'free', level: 'free', isLifetime: false, isComplet: false, isEssentielOrAbove: false, isPremium: false, isStandardOrAbove: false },
  essentiel: { ...base, tier: 'standard', level: 'essentiel', isLifetime: false, isComplet: false, isEssentielOrAbove: true, isPremium: false, isStandardOrAbove: true },
  complet: { ...base, tier: 'premium', level: 'complet', isLifetime: false, isComplet: true, isEssentielOrAbove: true, isPremium: true, isStandardOrAbove: true },
  lifetime: { ...base, tier: 'lifetime', level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, isPremium: true, isStandardOrAbove: true },
} as const;
let sub: (typeof SUBS)[keyof typeof SUBS] = SUBS.free;
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));

import MarketingHeader from './MarketingHeader';
import DashboardHero from './learn/DashboardHero';
import TierInfoPopup from './TierInfoPopup';

const OLD = /\b(Standard|Premium)\b/;
const STATS: any = { domainMastery: [], streak: 0, dailyGoalTarget: 10, dailyGoalCurrent: 0, successRate: 0 };

function hero(s: (typeof SUBS)[keyof typeof SUBS]) {
  return render(
    <MemoryRouter>
      <DashboardHero stats={STATS} firstName="Ana" avatarUrl={null} accessLevel={s.level} isPremium={s.isPremium}
        isLifetime={s.isLifetime} goalLabel="goal" onGoalClick={() => {}} />
    </MemoryRouter>,
  );
}

describe('signed-in plan badges', () => {
  beforeEach(() => { sub = SUBS.free; sessionStorage.clear(); });

  it('MarketingHeader shows Complet / Essentiel / Accès à vie, never the old names', () => {
    for (const [s, label] of [[SUBS.complet, 'Complet'], [SUBS.essentiel, 'Essentiel'], [SUBS.lifetime, 'Accès à vie']] as const) {
      sub = s;
      const { unmount } = render(<MemoryRouter><MarketingHeader /></MemoryRouter>);
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
      expect(document.body.textContent).not.toMatch(OLD);
      unmount();
    }
  });

  it('DashboardHero badge shows Complet / Essentiel / Accès à vie / Gratuit', () => {
    for (const [s, label] of [[SUBS.complet, 'Complet'], [SUBS.essentiel, 'Essentiel'], [SUBS.lifetime, 'Accès à vie'], [SUBS.free, 'Gratuit']] as const) {
      const { unmount } = hero(s);
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(OLD);
      unmount();
    }
  });
});

describe('TierInfoPopup upsell', () => {
  beforeEach(() => { sessionStorage.clear(); });

  it.each(['parcours', 'exams', 'courses'] as const)('free user (%s): the CTA says Complet and never Essentiel', async (context) => {
    sub = SUBS.free;
    const onUpgrade = vi.fn();
    render(<MemoryRouter><TierInfoPopup context={context} onUpgrade={onUpgrade} /></MemoryRouter>);
    const cta = await waitFor(() => screen.getByRole('button', { name: /Complet/ }), { timeout: 3000 });
    expect(cta.textContent).not.toMatch(/Essentiel/);
    expect(document.body.textContent).not.toMatch(OLD);
    cta.click();
    expect(onUpgrade).toHaveBeenCalled();
  });

  it('legacy Essentiel user: title says Essentiel, CTA says Complet', async () => {
    sub = SUBS.essentiel;
    render(<MemoryRouter><TierInfoPopup context="parcours" /></MemoryRouter>);
    const cta = await waitFor(() => screen.getByRole('button', { name: /Complet/ }), { timeout: 3000 });
    expect(cta.textContent).not.toMatch(/Essentiel/);
    expect(screen.getByText(/Essentiel/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(OLD);
  });
});
