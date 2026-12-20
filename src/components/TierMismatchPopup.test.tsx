import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }));
const authUser = { id: 'u1', email: 'x@y.z' };
let auth: { user: typeof authUser | null; loading: boolean } = { user: authUser, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
// The popup never starts a checkout itself and never reaches change_plan.
const checkoutMock = vi.fn();
vi.mock('@/hooks/useCheckout', () => ({ useCheckout: () => checkoutMock }));
const changePlanMock = vi.fn();
vi.mock('@/lib/billing', () => ({ changePlan: (...a: unknown[]) => changePlanMock(...a) }));

import TierMismatchPopup from './TierMismatchPopup';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderPopup(userTier: any, requiredTier: 'standard' | 'premium' = 'premium') {
  return render(
    <MemoryRouter initialEntries={['/parcours']}>
      <Routes>
        <Route path="*" element={<><TierMismatchPopup open onOpenChange={() => {}} userTier={userTier} requiredTier={requiredTier} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('TierMismatchPopup', () => {
  beforeEach(() => { auth = { user: authUser, loading: false }; checkoutMock.mockClear(); changePlanMock.mockClear(); });

  it.each(['free', 'standard', 'premium', 'lifetime'])('%s: the CTA opens the offers in billing settings, no checkout, no plan change', (tier) => {
    renderPopup(tier);
    fireEvent.click(screen.getByText('mismatch.seeOffers'));
    expect(screen.getByTestId('where').textContent).toBe('/settings?tab=billing');
    expect(checkoutMock).not.toHaveBeenCalled();
    expect(changePlanMock).not.toHaveBeenCalled();
  });

  it('logged out: the CTA goes to sign-in', () => {
    auth = { user: null, loading: false };
    renderPopup('free');
    fireEvent.click(screen.getByText('mismatch.seeOffers'));
    expect(screen.getByTestId('where').textContent).toBe('/auth');
  });

  it('never sells Essentiel: the level shown is Complet, even for a "standard" requirement', () => {
    renderPopup('free', 'standard');
    expect(screen.getByText('plan.complet')).toBeInTheDocument();
    expect(screen.queryByText('plan.essentiel')).toBeNull();
    expect(screen.queryByText(/mismatch\.cta|mismatch\.changePlan/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/€/);
  });

  it('labels the level with the new plan name', () => {
    renderPopup('free');
    expect(screen.getByText('plan.complet')).toBeInTheDocument();
    expect(screen.queryByText('Premium')).toBeNull();
  });
});
