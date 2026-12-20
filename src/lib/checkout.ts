// Centralised Stripe checkout helpers.
//
// Uses a Supabase Edge Function (create-checkout-session) to create a
// Stripe Checkout Session with a 3-day free trial, instead of direct
// payment links (which charge immediately and don't support trials).

import { supabase } from '@/integrations/supabase/client';
import { callEdge } from '@/lib/edge';
import { resolveTier } from '@/lib/subscriptionTiers';
import type { SubscriptionTier } from '@/hooks/useSubscription';

export type CheckoutTier = 'standard' | 'premium' | 'lifetime';

/** localStorage key holding the tier a logged-out user wanted to buy (+ timestamp). */
export const PENDING_CHECKOUT_KEY = 'pending_checkout_tier';

/** A pending checkout intent is only resumed within this window. */
export const PENDING_CHECKOUT_TTL_MS = 30 * 60 * 1000;

/**
 * 'has_subscription': already subscribed → change plan (stripe-portal) instead.
 * 'lifetime_owner': already owns lifetime → no checkout at all.
 */
export type CheckoutResult = 'redirected' | 'has_subscription' | 'lifetime_owner';

/** Current tier from the account (server-written). Throws if it can't be read. */
export async function fetchCurrentTier(userId: string): Promise<SubscriptionTier> {
  const { data, error } = await supabase
    .from('profiles')
    .select('subscription_tier')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message || 'profile lookup failed');
  return resolveTier(data as { subscription_tier?: string | null } | null);
}

/** localStorage key read by SubscriptionSuccess to confirm the tier after payment. */
export const PENDING_SUBSCRIPTION_KEY = 'pending_subscription_tier';

type CheckoutUser = { id: string; email?: string | null };

/**
 * Redirect to Stripe Checkout (subscriptions carry the server-side trial).
 * A user who already pays is never sent to a second checkout: subscribers get
 * 'has_subscription' (change plan via stripe-portal), lifetime owners get
 * 'lifetime_owner'. The server answers the same with a 409 { code }.
 */
export async function startCheckout(tier: CheckoutTier, user: CheckoutUser): Promise<CheckoutResult> {
  const current = await fetchCurrentTier(user.id);
  if (current === 'lifetime') return 'lifetime_owner';
  if (current !== 'free') return 'has_subscription';

  localStorage.setItem(PENDING_SUBSCRIPTION_KEY, tier);

  let reply;
  try {
    reply = await callEdge<{ url?: string; code?: string; error?: string }>('create-checkout-session', {
      tier,
      return_url: window.location.origin,
    });
  } catch {
    throw new Error('session_expired');
  }
  const { status, data } = reply;
  if (status === 409 && (data?.code === 'lifetime_owner' || data?.code === 'has_subscription')) {
    localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
    return data.code;
  }
  if (status >= 400 || !data?.url) {
    throw new Error(data?.error || 'checkout_failed');
  }

  window.location.href = data.url;
  return 'redirected';
}

/** Remember which tier a logged-out user wanted, so we can resume after auth. */
export function setPendingCheckout(tier: CheckoutTier): void {
  localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ tier, at: Date.now() }));
}

/**
 * Return (without clearing) a pending checkout tier set less than 30 minutes
 * ago. Expired or malformed entries are cleared.
 */
export function getPendingCheckout(): CheckoutTier | null {
  const raw = localStorage.getItem(PENDING_CHECKOUT_KEY);
  if (!raw) return null;
  try {
    const { tier, at } = JSON.parse(raw) as { tier?: string; at?: number };
    const valid = (tier === 'standard' || tier === 'premium' || tier === 'lifetime')
      && typeof at === 'number' && Date.now() - at <= PENDING_CHECKOUT_TTL_MS;
    if (valid) return tier as CheckoutTier;
  } catch { /* old or malformed entry */ }
  localStorage.removeItem(PENDING_CHECKOUT_KEY);
  return null;
}

export function clearPendingCheckout(): void {
  localStorage.removeItem(PENDING_CHECKOUT_KEY);
}
