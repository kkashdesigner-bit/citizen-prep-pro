import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useCheckout, type CheckoutOutcome } from '@/hooks/useCheckout';
import { setPendingCheckout } from '@/lib/checkout';
import type { PlanSelection } from '@/components/pricing/PricingGrid';
import type { Offer } from '@/lib/pricing';

/**
 * What every pricing surface does when a plan is chosen: a logged-out visitor
 * is sent to sign up with the choice remembered (resumed after auth); a
 * signed-in user goes through the shared checkout rules. `busyOffer` drives
 * the grid's spinner until we leave for Stripe or the attempt ends.
 */
export function usePlanCheckout(onEnd?: (outcome: CheckoutOutcome | 'auth') => void) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const checkout = useCheckout();
  const [busyOffer, setBusyOffer] = useState<Offer | null>(null);

  // Coming back from Stripe with the browser's Back button can restore this
  // page from the back/forward cache with the spinner still on.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) setBusyOffer(null); };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const choose = useCallback(async (selection: PlanSelection) => {
    if (!user) {
      setPendingCheckout(selection);
      onEnd?.('auth');
      navigate('/auth?intent=checkout');
      return;
    }
    setBusyOffer(selection.offer);
    const outcome = await checkout(selection, { id: user.id, email: user.email });
    if (outcome !== 'leaving') {
      setBusyOffer(null);
      onEnd?.(outcome);
    }
  }, [user, checkout, navigate, onEnd]);

  return { busyOffer, choose };
}
