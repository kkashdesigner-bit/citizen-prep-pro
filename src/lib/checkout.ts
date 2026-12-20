// Centralised Stripe checkout helpers.
//
// Uses a Supabase Edge Function (create-checkout-session) to create a
// Stripe Checkout Session for a pricing-v2 selection { level, offer }.
// The server holds the real prices and decides what an account may buy
// (passes can be extended or upgraded); it answers with a 409 { code } when
// the purchase is not possible.

import { supabase } from '@/integrations/supabase/client';
import { callEdge } from '@/lib/edge';
import { track } from '@/lib/analytics';
import { resolveTier } from '@/lib/subscriptionTiers';
import type { Level } from '@/lib/pricing';

// Billing sync for exam-date changes lives with the exam-date save helper.
export { syncExamDate } from '@/lib/examDate';

export type CheckoutOffer = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime' | 'upgrade_pass';

/** What the user chose to buy. Lifetime is always Complet. */
export type CheckoutSelection = { level?: Level; offer: CheckoutOffer };

const OFFERS: readonly CheckoutOffer[] = ['monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'upgrade_pass'];
const LEVELS: readonly Level[] = ['essentiel', 'complet'];

/** localStorage key holding what a logged-out user wanted to buy (+ timestamp). */
export const PENDING_CHECKOUT_KEY = 'pending_checkout_tier';

/** A pending checkout intent is only resumed within this window. */
export const PENDING_CHECKOUT_TTL_MS = 30 * 60 * 1000;

/**
 * 'redirected': on the way to Stripe.
 * 'has_subscription': a monthly subscriber → change plan in billing instead.
 * The other values are the server's refusals (409 / 400 { code }).
 */
export type CheckoutResult =
  | 'redirected'
  | 'has_subscription'
  | 'lower_level'
  | 'has_pass'
  | 'already_lifetime'
  | 'nothing_to_upgrade'
  | 'invalid_offer';

const SERVER_CODES: ReadonlySet<string> = new Set([
  'has_subscription', 'lower_level', 'has_pass', 'already_lifetime', 'nothing_to_upgrade', 'invalid_offer',
]);

/** localStorage key read by SubscriptionSuccess to celebrate a purchase made from this browser. */
export const PENDING_SUBSCRIPTION_KEY = 'pending_subscription_tier';

type CheckoutUser = { id: string; email?: string | null };

export type CurrentAccess = { level: string; accessUntil: string | null; lifetime: boolean };

/**
 * The account's current access (server-written): level, end date, lifetime.
 * Reads get_my_access; on older backends, the legacy
 * profiles.subscription_tier (no end date). Throws if the access can't be read.
 */
export async function fetchAccess(userId: string): Promise<CurrentAccess> {
  const { data, error } = await supabase.rpc('get_my_access');
  if (!error) {
    const row = (Array.isArray(data) ? data[0] : data) as { level?: string; access_until?: string | null } | null | undefined;
    const level = row?.level ?? 'free';
    const accessUntil = row?.access_until ?? null;
    return { level, accessUntil, lifetime: level === 'complet' && accessUntil === null };
  }
  if (error.code !== 'PGRST202') throw new Error(error.message || 'access lookup failed');
  const fb = await supabase
    .from('profiles')
    .select('subscription_tier')
    .eq('id', userId)
    .maybeSingle();
  if (fb.error) throw new Error(fb.error.message || 'profile lookup failed');
  const tier = resolveTier(fb.data as { subscription_tier?: string | null } | null);
  const level = tier === 'standard' ? 'essentiel' : tier === 'free' ? 'free' : 'complet';
  return { level, accessUntil: null, lifetime: tier === 'lifetime' };
}

/** Whether the account already has lifetime access (see fetchAccess). */
export async function fetchIsLifetime(userId: string): Promise<boolean> {
  return (await fetchAccess(userId)).lifetime;
}

/**
 * What this browser just sent to Stripe (PENDING_SUBSCRIPTION_KEY), so the
 * success page can wait for that purchase. `before` is the access end date
 * at checkout time (undefined for the older string markers: unknown).
 */
export type PendingPurchase = { level: Level | null; offer: CheckoutOffer | null; before: string | null | undefined };

const LEGACY_MARKER: Record<string, Omit<PendingPurchase, 'before'>> = {
  standard: { level: 'essentiel', offer: null },
  premium: { level: 'complet', offer: null },
  lifetime: { level: 'complet', offer: 'lifetime' },
};

const asLevel = (v: unknown): Level | null => (LEVELS.includes(v as Level) ? (v as Level) : null);
const asOffer = (v: unknown): CheckoutOffer | null => (OFFERS.includes(v as CheckoutOffer) ? (v as CheckoutOffer) : null);

/**
 * Read the purchase marker (null when none). Accepts the JSON form
 * {level, offer, before} and the older "level:offer" / "offer" / tier strings.
 */
export function readPendingPurchase(): PendingPurchase | null {
  const raw = localStorage.getItem(PENDING_SUBSCRIPTION_KEY);
  if (!raw) return null;
  if (raw.startsWith('{')) {
    try {
      const p = JSON.parse(raw) as { level?: unknown; offer?: unknown; before?: unknown };
      const before = typeof p.before === 'string' ? p.before : p.before === null ? null : undefined;
      return { level: asLevel(p.level), offer: asOffer(p.offer), before };
    } catch {
      return { level: null, offer: null, before: undefined };
    }
  }
  if (LEGACY_MARKER[raw]) return { ...LEGACY_MARKER[raw], before: undefined };
  const [a, b] = raw.split(':');
  if (b !== undefined) return { level: asLevel(a), offer: asOffer(b), before: undefined };
  const offer = asOffer(a);
  return { level: offer === 'lifetime' ? 'complet' : null, offer, before: undefined };
}

/**
 * Redirect to Stripe Checkout for a selection. A lifetime owner is never sent
 * to a checkout ('already_lifetime'); everything else is decided by the server.
 */
export async function startCheckout(selection: CheckoutSelection, user: CheckoutUser): Promise<CheckoutResult> {
  const current = await fetchAccess(user.id);
  if (current.lifetime) return 'already_lifetime';

  const { level, offer } = selection;
  localStorage.setItem(PENDING_SUBSCRIPTION_KEY, JSON.stringify({ level: level ?? null, offer, before: current.accessUntil }));

  let reply;
  try {
    reply = await callEdge<{ url?: string; code?: string; error?: string }>('create-checkout-session', {
      ...(level ? { level } : {}),
      offer,
      return_url: window.location.origin,
    });
  } catch {
    localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
    throw new Error('session_expired');
  }
  const { status, data } = reply;
  if (status === 409 || status === 400) {
    // 'lifetime_owner' is the former name of 'already_lifetime'.
    const code = data?.code === 'lifetime_owner' ? 'already_lifetime' : data?.code;
    if (code && SERVER_CODES.has(code)) {
      localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
      return code as CheckoutResult;
    }
  }
  if (status >= 400 || !data?.url) {
    localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
    throw new Error(data?.error || 'checkout_failed');
  }

  track('checkout_started', { ...(level ? { level } : {}), offer });
  window.location.href = data.url;
  return 'redirected';
}

/** Remember what a logged-out user wanted, so we can resume after auth. */
export function setPendingCheckout(selection: CheckoutSelection): void {
  const { level, offer } = selection;
  localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ ...(level ? { level } : {}), offer, at: Date.now() }));
}

const LEGACY_SELECTION: CheckoutSelection = { level: 'complet', offer: 'monthly' };
const LEGACY_TIERS = new Set(['standard', 'premium', 'lifetime']);

/**
 * Return (without clearing) a pending checkout set less than 30 minutes ago.
 * The older { tier, at } format is read as Complet monthly while fresh. A
 * bare tier string has no time, so its age is unknown and it is dropped.
 * Expired or malformed entries are cleared.
 */
export function getPendingCheckout(): CheckoutSelection | null {
  const raw = localStorage.getItem(PENDING_CHECKOUT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { tier?: string; level?: string; offer?: string; at?: number };
    const fresh = typeof parsed.at === 'number' && Date.now() - parsed.at <= PENDING_CHECKOUT_TTL_MS;
    if (fresh && parsed.offer !== undefined) {
      const offerOk = OFFERS.includes(parsed.offer as CheckoutOffer);
      const levelOk = parsed.level === undefined || LEVELS.includes(parsed.level as Level);
      if (offerOk && levelOk) {
        return parsed.level
          ? { level: parsed.level as Level, offer: parsed.offer as CheckoutOffer }
          : { offer: parsed.offer as CheckoutOffer };
      }
    } else if (fresh && parsed.tier && LEGACY_TIERS.has(parsed.tier)) {
      return { ...LEGACY_SELECTION };
    }
  } catch { /* malformed entry */ }
  localStorage.removeItem(PENDING_CHECKOUT_KEY);
  return null;
}

export function clearPendingCheckout(): void {
  localStorage.removeItem(PENDING_CHECKOUT_KEY);
}
