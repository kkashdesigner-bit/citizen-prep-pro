import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
const USER = { id: 'u1', email: 'x@y.z' };
let authUser: typeof USER | null = USER;
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
vi.mock('@/hooks/useSubscription', () => ({
  useSubscription: () => ({ level: 'free', isLifetime: false, isComplet: false, isEssentielOrAbove: false, loading: false }),
}));
vi.mock('@/hooks/usePlanCheckout', () => ({ usePlanCheckout: () => ({ busyOffer: null, choose: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('@/components/AnimatedSection', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
const PROFILE = { exam_date: '2027-05-10' }; // 120 days → pass until the exam
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: PROFILE, loading: false }) }));

import PricingSection from './PricingSection';

describe('PricingSection', () => {
  beforeEach(() => {
    authUser = USER;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T11:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('signed in: recommends the offer for the profile exam date', () => {
    render(<MemoryRouter><PricingSection /></MemoryRouter>);
    expect(within(screen.getByTestId('plan-pass_exam')).getByText('pricing.badge.recommended')).toBeInTheDocument();
  });

  it('signed out: no exam date, "most chosen" on the 3-month card', () => {
    authUser = null;
    render(<MemoryRouter><PricingSection /></MemoryRouter>);
    expect(screen.queryByText('pricing.badge.recommended')).toBeNull();
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('pricing.badge.popular')).toBeInTheDocument();
  });
});
