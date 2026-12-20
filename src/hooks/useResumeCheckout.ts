import { useEffect, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useCheckout } from '@/hooks/useCheckout';
import { getPendingCheckout, clearPendingCheckout } from '@/lib/checkout';

/**
 * After a logged-out visitor clicks a paid plan and then signs up / logs in,
 * resume Stripe checkout instead of dropping them on a dashboard.
 *
 * Only a pending intent from the last 30 minutes is resumed, only once, and
 * through the shared checkout rules (a paying user goes to billing settings,
 * failures show a toast).
 */
export function useResumeCheckout(): boolean {
  const { user, loading } = useAuth();
  const checkout = useCheckout();
  const fired = useRef(false);

  useEffect(() => {
    if (loading || !user || fired.current) return;
    const selection = getPendingCheckout();
    if (!selection) return;
    fired.current = true;
    clearPendingCheckout();
    void checkout(selection, { id: user.id, email: user.email });
  }, [user, loading, checkout]);

  // True while a redirect is pending so callers can show a spinner / skip nav.
  return !loading && !!user && !!getPendingCheckout();
}
