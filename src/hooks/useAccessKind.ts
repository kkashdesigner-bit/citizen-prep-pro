import { useEffect, useState } from 'react';
import { useSubscription } from '@/hooks/useSubscription';
import { getBillingStatus, type BillingStatus } from '@/lib/billing';

/**
 * How the user pays for their access:
 * - 'monthly': a Stripe subscription (change plan, manage billing, cancel);
 * - 'pass': a one-time pass with an end date (upgrade, extend, lifetime);
 * - 'lifetime': one-time lifetime purchase (nothing to manage);
 * - 'free': no paid access;
 * - 'unknown': paid, but we can't tell yet (or at all) → no plan actions.
 */
export type AccessKind = 'free' | 'monthly' | 'pass' | 'lifetime' | 'unknown';

/** A Stripe subscription that still grants access. */
export function hasSubscription(st: BillingStatus): boolean {
  return st.active || st.status === 'trialing' || st.status === 'past_due';
}

interface Options {
  /**
   * Also read the stripe-portal status for a monthly subscriber (cancel,
   * manage billing, trial / renewal dates). Used by Settings and the
   * dashboard; free, pass and lifetime users never trigger the call when
   * get_my_access says where the access comes from.
   */
  billing?: boolean;
}

/**
 * The single place that decides "monthly vs pass".
 * 1. get_my_access `source` (subscription / pass / lifetime) when present.
 * 2. Fallback while the RPC has no `source`: the stripe-portal status —
 *    a live subscription (active, trialing, past_due) → monthly; otherwise an
 *    end date → pass; otherwise unknown. Unreadable status → end date decides
 *    (pass if set, else unknown).
 * Free and lifetime users never trigger the stripe-portal call.
 */
export function useAccessKind({ billing: withBilling = false }: Options = {}) {
  const { level, accessUntil, isLifetime, accessSource, loading } = useSubscription();

  const sourceKind: AccessKind | null =
    loading ? 'unknown'
    : level === 'free' ? 'free'
    : isLifetime || accessSource === 'lifetime' ? 'lifetime'
    : accessSource === 'subscription' ? 'monthly'
    : accessSource === 'pass' ? 'pass'
    : null;

  const needStatus = sourceKind === null || (withBilling && sourceKind === 'monthly');

  const [state, setState] = useState<{ done: boolean; billing: BillingStatus | null }>({ done: false, billing: null });

  useEffect(() => {
    if (!needStatus) return;
    let cancelled = false;
    setState({ done: false, billing: null });
    getBillingStatus().then((st) => {
      if (!cancelled) setState({ done: true, billing: st });
    });
    return () => { cancelled = true; };
  }, [needStatus]);

  const billing = needStatus && state.done ? state.billing : null;

  let kind: AccessKind;
  if (sourceKind !== null) kind = sourceKind;
  else if (!state.done) kind = 'unknown';
  else if (!billing) kind = accessUntil ? 'pass' : 'unknown';
  else if (hasSubscription(billing)) kind = 'monthly';
  else kind = accessUntil ? 'pass' : 'unknown';

  return { kind, billing, billingLoading: needStatus && !state.done };
}
