import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { captureReferralFromUrl, claimStoredReferral } from '@/utils/referral';

/**
 * Claims a stored referral code whenever an auth event carries a session.
 * Covers every path: email sign-up/confirmation, Google OAuth redirect and
 * login (SIGNED_IN), and an already-signed-in visitor (INITIAL_SESSION).
 * Deferred out of the auth callback (supabase-js warns against calling the
 * client inside it) and fire-and-forget; repeat calls are harmless because
 * the key is removed after the first claim.
 */
export function onAuthSession(_event: string, session: Session | null): void {
  if (!session?.user) return;
  setTimeout(() => {
    void claimStoredReferral();
  }, 0);
}

interface RouterLike {
  subscribe: (fn: (state: { location: { search: string } }) => void) => (() => void) | unknown;
}

/**
 * Starts referral tracking for the whole app, once, at startup: captures
 * `?ref=` from the landing URL (and on client-side navigations when given the
 * router), and claims it as soon as a signed-in session exists.
 */
export function startReferralTracking(router?: RouterLike): () => void {
  captureReferralFromUrl(window.location.search);
  const stopRouter = router?.subscribe((state) => captureReferralFromUrl(state.location.search));
  const { data: { subscription } } = supabase.auth.onAuthStateChange(onAuthSession);
  return () => {
    if (typeof stopRouter === 'function') stopRouter();
    subscription.unsubscribe();
  };
}
