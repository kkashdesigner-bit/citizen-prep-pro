// Centralised Stripe checkout helpers.
//
// Uses a Supabase Edge Function (create-checkout-session) to create a
// Stripe Checkout Session with a 3-day free trial, instead of direct
// payment links (which charge immediately and don't support trials).

import { supabase } from '@/integrations/supabase/client';
import { resolveTier } from '@/lib/subscriptionTiers';
import type { SubscriptionTier } from '@/hooks/useSubscription';

export type CheckoutTier = 'standard' | 'premium' | 'lifetime';

/** localStorage key holding the tier a logged-out user wanted to buy (+ timestamp). */
export const PENDING_CHECKOUT_KEY = 'pending_checkout_tier';

/** A pending checkout intent is only resumed within this window. */
export const PENDING_CHECKOUT_TTL_MS = 30 * 60 * 1000;

export type CheckoutResult = 'redirected' | 'already_paying';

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

// Public Supabase values (env-first, with safe public fallback — see client.ts).
const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://jblhxpzqbbarpqstcbvq.supabase.co';
const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpibGh4cHpxYmJhcnBxc3RjYnZxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA1NzMxMDIsImV4cCI6MjA4NjE0OTEwMn0.vrHjiLjI67zsTGzSooqkREEVrzUAC353iuI0nA-zrH8';

type CheckoutUser = { id: string; email?: string | null };

/**
 * Redirect to Stripe Checkout (subscriptions carry the server-side trial).
 * A user who already pays (any paid tier, lifetime included) is never sent to
 * a second checkout: the caller sends them to billing settings instead
 * ('already_paying'). Changing plan is a server action (stripe-portal).
 */
export async function startCheckout(tier: CheckoutTier, user: CheckoutUser): Promise<CheckoutResult> {
  const current = await fetchCurrentTier(user.id);
  if (current !== 'free') return 'already_paying';

  localStorage.setItem(PENDING_SUBSCRIPTION_KEY, tier);

  // Get the live access token from the current Supabase session
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (!accessToken) {
    throw new Error('Session expirée — veuillez vous reconnecter.');
  }

  const returnUrl = window.location.origin;

  const res = await fetch(`${SUPABASE_URL}/functions/v1/create-checkout-session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ tier, return_url: returnUrl }),
  });

  const data = await res.json();

  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Erreur lors de la création de la session de paiement.');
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
