// decide.ts — pure checkout decision for the v2 plans (essentiel < complet).
// No network, no Deno APIs: unit-tested by decide_test.ts. index.ts gathers the
// state (ledger + Stripe), calls decideCheckout, and only then talks to Stripe.
//
// Only SOLD_OFFERS are sold, and every one at level 'complet': monthly, pass_3m,
// extension, lifetime. The request level is ignored. pass_exam and upgrade_pass are
// refused (400 offer_not_sold); essentiel exists only for legacy holders (old
// Standard subscribers) and their existing grants.
//
// Money and date rules live in ../_shared/pricing.ts; this file only picks which
// one applies.

import {
  examCancelAt,
  type Level,
  lifetimeCreditCents,
  type Offer,
  type PassOffer,
  PRICE_CENTS,
  priceEnvVar,
  SOLD_OFFERS,
} from '../_shared/pricing.ts';

export type CheckoutOffer = Offer | 'upgrade_pass';
export type GrantSource = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime' | 'legacy' | 'referral';

export interface CheckoutState {
  userId: string;
  /** current_access().level */
  level: 'free' | Level;
  /** current_access().access_until (null = never ends, or free) */
  accessUntil: Date | null;
  /** current_access().source: 'lifetime' | 'subscription' | 'pass' | null */
  source: string | null;
  /**
   * profiles.subscription_tier === 'lifetime'. The c1 webhook only writes that
   * column, so a lifetime bought after the ledger backfill may have no grant.
   */
  legacyLifetime: boolean;
  /** Active grants (not revoked, started, not ended) of ANY level. */
  activeBySource: { source: GrantSource; level: Level }[];
  /** user_profile.exam_date, 'YYYY-MM-DD' */
  examDate: string | null;
  now: Date;
  /**
   * Non-revoked essentiel pass_3m / pass_exam / extension grants ending after now.
   * No longer read: upgrade_pass is not sold (kept for the ledger shape and tests).
   */
  grantsForUpgrade: { offer: PassOffer; startsAt: Date; endsAt: Date }[];
  /** amount_cents of the user's non-revoked grants created in the last 30 days. */
  paymentsLast30d: number[];
  /** The Stripe customer has had any subscription, any status. */
  trialUsed: boolean;
  /** The Stripe customer has an active/trialing/past_due/incomplete/unpaid/paused subscription. */
  hasOpenStripeSubscription: boolean;
  /**
   * Level of the user's latest-ending non-revoked monthly/legacy grant, ended or not
   * (open-ended rows ignored); null/absent when there is none. Used only to tell the
   * level of a subscription that Stripe reports open but no active grant covers.
   */
  lastSubscriptionLevel?: Level | null;
}

export interface CheckoutRequest {
  level?: unknown;
  offer: unknown;
}

export type Metadata = Record<string, string>;

export type ErrorCode =
  | 'invalid_offer'
  | 'offer_not_sold'
  | 'lower_level'
  | 'has_pass'
  | 'has_subscription'
  | 'already_lifetime'
  | 'nothing_to_upgrade';

export type Decision =
  | { kind: 'error'; status: 400 | 409; code: ErrorCode }
  | { kind: 'subscription'; priceEnv: string; trialDays: 0 | 3; cancelAt: number | null; metadata: Metadata }
  /** Exactly one of priceEnv / amountCents. amountCents → Stripe price_data. */
  | { kind: 'payment'; priceEnv?: string; amountCents?: number; metadata: Metadata };

export const TRIAL_DAYS = 3;

/** Every offer name checkout knows: the sold ones, plus the retired ones it refuses as offer_not_sold. */
const KNOWN_OFFERS = new Set<string>(['monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'upgrade_pass']);
const SOLD = new Set<string>(SOLD_OFFERS);
const PASS_SOURCES = new Set<string>(['pass_3m', 'pass_exam', 'extension']);
const SUBSCRIPTION_SOURCES = new Set<string>(['monthly', 'legacy']);
const RANK: Record<'free' | Level, number> = { free: 0, essentiel: 1, complet: 2 };
/** The level every sold offer is sold at. */
const SOLD_LEVEL: Level = 'complet';

const LEGACY_TIERS: Record<string, { level: Level; offer: Offer }> = {
  standard: { level: 'essentiel', offer: 'monthly' },
  premium: { level: 'complet', offer: 'monthly' },
  lifetime: { level: 'complet', offer: 'lifetime' },
};

/**
 * Request body → { level, offer }. A body with an `offer` is v2 (`tier` ignored).
 * A body without a string `offer` is a not-yet-updated client: { tier } is mapped
 * standard → essentiel monthly, premium → complet monthly, lifetime → complet
 * lifetime; any other tier maps to offer '' (→ 400 invalid_offer).
 */
export function requestFromBody(body: Record<string, unknown>): { level: string | null; offer: string } {
  const level = typeof body.level === 'string' ? body.level : null;
  // A non-string offer (missing, null, a number…) counts as absent → legacy mapping.
  if (typeof body.offer === 'string') return { level, offer: body.offer };
  const tier = typeof body.tier === 'string' ? body.tier : '';
  const legacy = Object.hasOwn(LEGACY_TIERS, tier) ? LEGACY_TIERS[tier] : null;
  return legacy ? { level: legacy.level, offer: legacy.offer } : { level: null, offer: '' };
}

const error = (status: 400 | 409, code: ErrorCode): Decision => ({ kind: 'error', status, code });

export function decideCheckout(state: CheckoutState, req: CheckoutRequest): Decision {
  // 1. Request shape. An unknown string (or a non-string) is invalid_offer; a known
  // but retired offer (pass_exam, upgrade_pass) is offer_not_sold. Both come before
  // any state check, so a lifetime owner sending them gets the 400 too.
  if (typeof req.offer !== 'string' || !KNOWN_OFFERS.has(req.offer)) return error(400, 'invalid_offer');
  if (!SOLD.has(req.offer)) return error(400, 'offer_not_sold');
  const offer = req.offer as (typeof SOLD_OFFERS)[number];
  // Every sold offer is complet: the request level (and a legacy { tier } mapping's
  // level) is ignored, so it is never validated either.
  const level = SOLD_LEVEL;

  // 2. Lifetime owner (ledger, or the c1 profile tier): nothing left to buy.
  if (state.legacyLifetime || (state.level === 'complet' && state.accessUntil === null && state.source === 'lifetime')) {
    return error(409, 'already_lifetime');
  }

  const meta = (extra: Metadata = {}): Metadata =>
    ({ supabase_user_id: state.userId, level, offer, ...extra });
  const active = state.activeBySource;
  const hasActive = (pred: (s: string) => boolean) => active.some((g) => pred(g.source));
  // An active subscription grant (v2 monthly or legacy subscription), any level.
  const hasSubscriptionGrant = hasActive((s) => SUBSCRIPTION_SOURCES.has(s));

  // 3. Never sell a lower level than the one the user already has. Every sold offer
  // is complet, the top level, so this can no longer trigger; kept as a guard in case
  // a lower level is ever sold again.
  if (offer !== 'lifetime' && offer !== 'extension' && RANK[level] < RANK[state.level]) return error(409, 'lower_level');

  switch (offer) {
    case 'monthly': {
      if (hasSubscriptionGrant || state.hasOpenStripeSubscription) return error(409, 'has_subscription');
      if (hasActive((s) => PASS_SOURCES.has(s))) return error(409, 'has_pass');
      return {
        kind: 'subscription',
        priceEnv: priceEnvVar(level, 'monthly'),
        trialDays: state.trialUsed ? 0 : TRIAL_DAYS,
        cancelAt: examCancelAt(state.examDate, state.now),
        metadata: meta(),
      };
    }

    case 'pass_3m': {
      // A pass replaces a running subscription: the webhook cancels it at period end.
      // Legacy subscriptions and subscriptions only Stripe knows about count too.
      const cancelMonthly = hasSubscriptionGrant || state.hasOpenStripeSubscription;
      const extra: Metadata = cancelMonthly ? { cancel_monthly_at_period_end: '1' } : {};
      // A running subscription of a LOWER level (a legacy essentiel monthly) does not
      // make the complet pass wait: starts_now tells the webhook to start it at once.
      // A same-level (complet) subscription keeps the stacking: the pass starts when
      // the paid period ends. Unknown level → no flag.
      if (cancelMonthly && RANK[runningSubscriptionLevel(state) ?? level] < RANK[level]) extra.starts_now = '1';
      return { kind: 'payment', priceEnv: priceEnvVar(level, 'pass_3m'), metadata: meta(extra) };
    }

    case 'extension': {
      // Extends the user's pass (of any level, legacy essentiel included) and is always
      // sold complet. The webhook stacks it after the user's complet time.
      if (!hasActive((s) => PASS_SOURCES.has(s))) return error(409, 'nothing_to_upgrade');
      return { kind: 'payment', priceEnv: priceEnvVar(level, 'extension'), metadata: meta() };
    }

    case 'lifetime': {
      // Allowed while a monthly is active: the webhook cancels the monthly.
      const credit = lifetimeCreditCents(state.paymentsLast30d);
      if (credit > 0) {
        return {
          kind: 'payment',
          amountCents: PRICE_CENTS.lifetime - credit,
          metadata: meta({ credit_cents: String(credit) }),
        };
      }
      return { kind: 'payment', priceEnv: priceEnvVar(null, 'lifetime'), metadata: meta({ credit_cents: '0' }) };
    }
  }
}

/**
 * Level of the subscription running now, from the ledger, or null if unknown:
 * - active monthly/legacy grants → complet if any is complet, else essentiel;
 * - none, but Stripe reports an open subscription → the level of the latest
 *   subscription grant in the ledger (lastSubscriptionLevel), if any.
 */
function runningSubscriptionLevel(state: CheckoutState): Level | null {
  const levels = state.activeBySource.filter((g) => SUBSCRIPTION_SOURCES.has(g.source)).map((g) => g.level);
  if (levels.length > 0) return levels.includes('complet') ? 'complet' : 'essentiel';
  if (state.hasOpenStripeSubscription) return state.lastSubscriptionLevel ?? null;
  return null;
}
