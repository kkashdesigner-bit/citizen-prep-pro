import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }));
const authUser = { id: 'u1', email: 'x@y.z' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
const checkoutMock = vi.fn(async (..._a: any[]) => 'billing');
vi.mock('@/hooks/useCheckout', () => ({ useCheckout: () => checkoutMock }));

import TierMismatchPopup from './TierMismatchPopup';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderPopup(userTier: any) {
  return render(
    <MemoryRouter initialEntries={['/parcours']}>
      <Routes>
        <Route path="*" element={<><TierMismatchPopup open onOpenChange={() => {}} userTier={userTier} requiredTier="premium" /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('TierMismatchPopup', () => {
  beforeEach(() => checkoutMock.mockClear());

  it('lets the server route a paying user (plan change or pass upgrade), never guessing from the tier', async () => {
    renderPopup('standard');
    fireEvent.click(screen.getByText('mismatch.changePlan'));
    await waitFor(() => expect(checkoutMock).toHaveBeenCalledWith({ level: 'complet', offer: 'monthly' }, { id: 'u1', email: 'x@y.z' }));
  });

  it('sends a lifetime owner to billing without any checkout', () => {
    renderPopup('lifetime');
    fireEvent.click(screen.getByText('mismatch.changePlan'));
    expect(checkoutMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/settings?tab=billing');
  });

  it('labels the level with the new plan name', () => {
    renderPopup('free');
    expect(screen.getByText('plan.complet')).toBeInTheDocument();
    expect(screen.queryByText('Premium')).toBeNull();
  });
});
