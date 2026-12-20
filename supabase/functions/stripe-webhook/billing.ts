// billing.ts — pure billing rules shared by stripe-webhook, create-checkout-session
// and stripe-portal. No network, no Deno APIs: unit-tested by billing.test.ts.
// Canonical copy: supabase/functions/stripe-webhook/billing.ts. The other
// function directories carry identical copies (checked by billing_copies.test.ts),
// because each edge function is deployed standalone.

export type PaidTier = 'standard' | 'premium';
export type Tier = 'free' | PaidTier | 'lifetime';

export interface BillingConfig {
  standardProductId: string;
  premiumProductId: string;
  lifetimeProductId: string;
  lifetimePriceId: string;
}

// Live Stripe ids used when the matching env var is not set.
export const DEFAULT_BILLING_CONFIG: BillingConfig = {
  standardProductId: 'prod_U5buOHEYCg9BRp',
  premiumProductId: 'prod_U5buC3rswQEzSA',
  lifetimeProductId: 'prod_UduU86dMSn1zKH',
  lifetimePriceId: 'price_1TecfyP5T0wCun4w2LA3Tk8g',
};

export function billingConfigFromEnv(get: (name: string) => string | undefined): BillingConfig {
  const pick = (name: string, fallback: string) => {
    const v = get(name);
    return v && v.trim() ? v.trim() : fallback;
  };
  return {
    standardProductId: pick('STRIPE_STANDARD_PRODUCT_ID', DEFAULT_BILLING_CONFIG.standardProductId),
    premiumProductId: pick('STRIPE_PREMIUM_PRODUCT_ID', DEFAULT_BILLING_CONFIG.premiumProductId),
    lifetimeProductId: pick('STRIPE_LIFETIME_PRODUCT_ID', DEFAULT_BILLING_CONFIG.lifetimeProductId),
    lifetimePriceId: pick('STRIPE_LIFETIME_PRICE_ID', DEFAULT_BILLING_CONFIG.lifetimePriceId),
  };
}

/** Subscription product → tier. Unknown products return null (never a default tier). */
export function tierForProduct(productId: string | null | undefined, cfg: BillingConfig): PaidTier | null {
  if (!productId) return null;
  if (productId === cfg.premiumProductId) return 'premium';
  if (productId === cfg.standardProductId) return 'standard';
  return null;
}

export interface LineItemLite {
  priceId: string | null;
  productId: string | null;
}

/** True only when a purchased line item is the lifetime price or product. */
export function isLifetimePurchase(items: LineItemLite[], cfg: BillingConfig): boolean {
  return items.some((i) => i.priceId === cfg.lifetimePriceId || i.productId === cfg.lifetimeProductId);
}

export interface SubscriptionLite {
  id: string;
  status: string;
  productId: string | null;
  created: number;
}

// Statuses that keep access. past_due keeps access while Stripe retries the
// payment; access ends on canceled / unpaid / incomplete_expired.
export const ACCESS_STATUSES = new Set(['active', 'trialing', 'past_due']);
// Statuses that count as an open subscription (blocks a second checkout).
export const OPEN_STATUSES = new Set(['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']);

export interface AccessResult {
  tier: 'free' | PaidTier;
  subscriptionId: string | null;
  /** Subscriptions with access whose product is not mapped to a tier. */
  unknownProducts: { subscriptionId: string; productId: string | null }[];
}

const RANK: Record<'free' | PaidTier, number> = { free: 0, standard: 1, premium: 2 };

/** Recompute access from every subscription of a customer (not from one event). */
export function computeSubscriptionAccess(subs: SubscriptionLite[], cfg: BillingConfig): AccessResult {
  let best: AccessResult = { tier: 'free', subscriptionId: null, unknownProducts: [] };
  const unknown: AccessResult['unknownProducts'] = [];
  for (const s of subs) {
    if (!ACCESS_STATUSES.has(s.status)) continue;
    const tier = tierForProduct(s.productId, cfg);
    if (!tier) {
      unknown.push({ subscriptionId: s.id, productId: s.productId });
      continue;
    }
    if (RANK[tier] > RANK[best.tier]) best = { tier, subscriptionId: s.id, unknownProducts: [] };
  }
  return { ...best, unknownProducts: unknown };
}

/** checkout.session.completed is only a grant when the money (or a trial) is settled. */
export function isCheckoutSettled(mode: string | null, paymentStatus: string | null): boolean {
  if (mode === 'payment') return paymentStatus === 'paid';
  if (mode === 'subscription') return paymentStatus === 'paid' || paymentStatus === 'no_payment_required';
  return false;
}

/** The trial is offered once per Stripe customer, on every plan. */
export function isTrialEligible(allSubscriptionsEver: SubscriptionLite[]): boolean {
  return allSubscriptionsEver.length === 0;
}

export function hasOpenSubscription(subs: SubscriptionLite[]): boolean {
  return subs.some((s) => OPEN_STATUSES.has(s.status));
}

/** Success page URL on the caller's origin. The app route is /success. */
export function successUrlFor(returnUrl: string): string {
  const origin = new URL(returnUrl).origin;
  return `${origin}/success?session_id={CHECKOUT_SESSION_ID}`;
}

export function normaliseEmail(email: string | null | undefined): string | null {
  const e = (email ?? '').trim().toLowerCase();
  return e ? e : null;
}
