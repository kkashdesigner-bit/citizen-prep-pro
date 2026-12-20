import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'x@y.z' }, loading: false, signOut: vi.fn() }) }));
vi.mock('@/hooks/useSubscription', () => ({
  useSubscription: () => ({ tier: 'free', isPremium: false, isStandardOrAbove: false, uniqueQuestionsAnswered: 220, loading: false }),
}));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null, loading: false }) }));
vi.mock('embla-carousel-react', () => ({ default: () => [() => {}, undefined] }));

import SubscriptionGate from './SubscriptionGate';
import SubscriptionLimitWall from './SubscriptionLimitWall';
import PostQuizNudge from './PostQuizNudge';
import TierMismatchPopup from './TierMismatchPopup';
import TierInfoPopup from './TierInfoPopup';
import { waitFor } from '@testing-library/react';

const FORBIDDEN = [/vidéo/i, /video/i, /Fondateur/i, /anticipé/i, /(^|[^,\d])99\s*€/, /Rembours/i, /6 mois/i];
const noForbidden = () => {
  const text = document.body.textContent || '';
  for (const re of FORBIDDEN) expect(text).not.toMatch(re);
};

describe('paywall text', () => {
  it('SubscriptionGate: i18n text, shared prices, no removed claims', () => {
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" /></MemoryRouter>);
    expect(screen.getByText('gate.title')).toBeInTheDocument();
    expect(screen.getAllByText(/^30\s*€$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^6,99\s*€$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('plan.periodLabel.subscription').length).toBe(2);
    expect(screen.queryByText(/Débloquez/)).toBeNull();
    noForbidden();
  });

  it('SubscriptionLimitWall: lifetime at 30 €, 220 limit, settings reachable', () => {
    render(<MemoryRouter><SubscriptionLimitWall /></MemoryRouter>);
    expect(screen.getAllByText(/30\s*€/).length).toBeGreaterThan(0);
    expect(screen.getByText('220 / 220')).toBeInTheDocument();
    expect(screen.getByText('wall.settings')).toBeInTheDocument();
    noForbidden();
  });

  it('PostQuizNudge: no refund promise', () => {
    render(<PostQuizNudge scorePercent={72} onUpgrade={() => {}} onDismiss={() => {}} />);
    expect(screen.getByText('nudge.noCommitment')).toBeInTheDocument();
    noForbidden();
  });

  it('TierMismatchPopup: a paying user is offered a plan change, not a second checkout', () => {
    render(<MemoryRouter><TierMismatchPopup open onOpenChange={() => {}} userTier="standard" requiredTier="premium" featureLabel="X" /></MemoryRouter>);
    expect(screen.getByText('mismatch.changePlan')).toBeInTheDocument();
    expect(screen.queryByText(/mismatch\.cta/)).toBeNull();
    noForbidden();
  });

  it('TierInfoPopup: free plan facts through i18n keys (classes 1–4)', async () => {
    sessionStorage.clear();
    render(<MemoryRouter><TierInfoPopup context="parcours" /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('tierinfo.sub.free.parcours')).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText('tier.free.parcoursAllowed')).toBeInTheDocument();
    expect(screen.getByText('tierinfo.included')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Classes 1 à 10|Forfait Gratuit|Inclus dans/);
  });
});
