import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'x@y.z' }, loading: false, signOut: vi.fn() }) }));
const FREE_SUB = {
  tier: 'free', level: 'free', isLifetime: false, isComplet: false, isEssentielOrAbove: false,
  isPremium: false, isStandardOrAbove: false, uniqueQuestionsAnswered: 220, loading: false,
};
let sub: any = FREE_SUB;
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));
const trackMock = vi.fn();
vi.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => trackMock(...a) }));
let profileMock: any = null;
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: profileMock, loading: false }) }));
vi.mock('embla-carousel-react', () => ({ default: () => [() => {}, undefined] }));

import SubscriptionGate from './SubscriptionGate';
import SubscriptionLimitWall from './SubscriptionLimitWall';
import PostQuizNudge from './PostQuizNudge';
import TierMismatchPopup from './TierMismatchPopup';
import TierInfoPopup from './TierInfoPopup';
import { waitFor } from '@testing-library/react';
import { beforeEach, afterEach } from 'vitest';

const FORBIDDEN = [/vidéo/i, /video/i, /Fondateur/i, /anticipé/i, /(^|[^,\d])99\s*€/, /(^|[^,\d])30\s*€/, /Rembours/i, /6 mois/i];
const noForbidden = () => {
  const text = document.body.textContent || '';
  for (const re of FORBIDDEN) expect(text).not.toMatch(re);
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    expect(String((el as HTMLElement).className)).not.toMatch(/line-through/);
  }
};

describe('paywall text', () => {
  beforeEach(() => { sub = FREE_SUB; profileMock = null; trackMock.mockClear(); });

  it('SubscriptionGate: i18n text, pricing v2 offer, no removed claims', () => {
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" context="exam_limit" /></MemoryRouter>);
    expect(screen.getByText('gate.title')).toBeInTheDocument();
    expect(screen.getByText('gate.ctx.examLimit')).toBeInTheDocument();
    expect(screen.getAllByText(/^11,99\s*€$/).length).toBe(1);
    expect(screen.getAllByText(/^29,99\s*€$/).length).toBe(1);
    expect(screen.getAllByText(/^69,99\s*€$/).length).toBe(1);
    expect(screen.queryByText(/^44,99\s*€$/)).toBeNull();
    expect(screen.getAllByTestId(/^plan-/)).toHaveLength(3);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(/Débloquez/)).toBeNull();
    expect(trackMock).toHaveBeenCalledWith('paywall_seen', { context: 'exam_limit' });
    noForbidden();
  });

  it('SubscriptionGate: a Complet feature never offers Essentiel', () => {
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="premium" /></MemoryRouter>);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getAllByText(/^11,99\s*€$/).length).toBe(1);
    expect(document.body.textContent).not.toMatch(/(^|[^\d,])7,99|(^|[^\d,])19,99/);
  });

  it('SubscriptionGate: a legacy Essentiel user reaching a Complet feature sees the three cards', () => {
    sub = { ...FREE_SUB, tier: 'standard', level: 'essentiel', isEssentielOrAbove: true, isStandardOrAbove: true };
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="premium" /></MemoryRouter>);
    expect(screen.getByText('gate.title')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^plan-/).map((c) => c.getAttribute('data-testid'))).toEqual(['plan-monthly', 'plan-pass_3m', 'plan-lifetime']);
  });

  it('SubscriptionGate: hidden for users who already have the level', () => {
    sub = { ...FREE_SUB, level: 'essentiel', isEssentielOrAbove: true, isStandardOrAbove: true };
    const { unmount } = render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" /></MemoryRouter>);
    expect(screen.queryByText('gate.title')).toBeNull();
    unmount();
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="premium" /></MemoryRouter>);
    expect(screen.getByText('gate.title')).toBeInTheDocument();
  });

  it('SubscriptionLimitWall: pricing v2 offer, 220 limit, settings reachable', () => {
    render(<MemoryRouter><SubscriptionLimitWall /></MemoryRouter>);
    expect(screen.getAllByText(/^11,99\s*€$/).length).toBe(1);
    expect(screen.getAllByText(/^69,99\s*€$/).length).toBe(1);
    expect(screen.getAllByTestId(/^plan-/)).toHaveLength(3);
    expect(screen.getByText('wall.logout')).toBeInTheDocument();
    expect(screen.getByText('220 / 220')).toBeInTheDocument();
    expect(screen.getByText('wall.settings')).toBeInTheDocument();
    noForbidden();
  });

  it('PostQuizNudge: no refund promise', () => {
    render(<PostQuizNudge scorePercent={72} onUpgrade={() => {}} onDismiss={() => {}} />);
    expect(screen.getByText('nudge.noCommitment')).toBeInTheDocument();
    noForbidden();
  });

  it('TierMismatchPopup: points to the offers, never a plan change or an Essentiel price', () => {
    render(<MemoryRouter><TierMismatchPopup open onOpenChange={() => {}} userTier="standard" requiredTier="premium" featureLabel="X" /></MemoryRouter>);
    expect(screen.getByText('mismatch.seeOffers')).toBeInTheDocument();
    expect(screen.queryByText(/mismatch\.cta|mismatch\.changePlan/)).toBeNull();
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

describe('paywalls pass the exam date to the pricing grid', () => {
  beforeEach(() => {
    sub = FREE_SUB;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T11:00:00Z'));
    profileMock = { exam_date: '2027-01-30' }; // 20 days → monthly
  });
  afterEach(() => { vi.useRealTimers(); profileMock = null; });

  it('SubscriptionGate reads a day-first date and shows no NaN for an unreadable one', () => {
    profileMock = { exam_date: '30/01/2027' };
    const { unmount } = render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" /></MemoryRouter>);
    expect(screen.getByText('pricing.badge.recommended')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN/);
    unmount();
    profileMock = { exam_date: 'mars 2027' };
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" /></MemoryRouter>);
    expect(screen.getByText('pricing.badge.popular')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN/);
  });

  it('SubscriptionGate recommends from the profile exam date', () => {
    render(<MemoryRouter><SubscriptionGate open onOpenChange={() => {}} requiredTier="standard" /></MemoryRouter>);
    expect(screen.getByText('pricing.badge.recommended')).toBeInTheDocument();
    expect(screen.queryByText('pricing.badge.popular')).toBeNull();
  });

  it('SubscriptionLimitWall recommends from the profile exam date', () => {
    render(<MemoryRouter><SubscriptionLimitWall /></MemoryRouter>);
    expect(screen.getByText('pricing.badge.recommended')).toBeInTheDocument();
    expect(screen.queryByText('pricing.badge.popular')).toBeNull();
  });
});
