// decide.ts — pure checkout decision for the v2 plans (essentiel < complet).
// No network, no Deno APIs: unit-tested by decide_test.ts. index.ts gathers the
// state (ledger + Stripe), calls decideCheckout, and only then talks to Stripe.
//
// Money and date rules live in ../_shared/pricing.ts; this file only picks which
// one applies.

import {
  examCancelAt,
  type Level,
  lifetimeCreditCents,
  type Offer,
  passUpgradeCents,
  type PassOffer,
  PRICE_CENTS,
  priceEnvVar,
  UPGRADE_GAP_CENTS,
} from '../_shared/pricing.ts';

export type CheckoutOffer = Offer | 'upgrade_pass';
export type GrantSource = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime' | 'legacy';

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
  /** Non-revoked essentiel pass_3m / pass_exam / extension grants ending after now. */
  grantsForUpgrade: { offer: PassOffer; startsAt: Date; endsAt: Date }[];
  /** amount_cents of the user's non-revoked grants created in the last 30 days. */
  paymentsLast30d: number[];
  /** The Stripe customer has had any subscription, any status. */
  trialUsed: boolean;
  /** The Stripe customer has an active/trialing/past_due/incomplete/unpaid/paused subscription. */
  hasOpenStripeSubscription: boolean;
}

export interface CheckoutRequest {
  level?: unknown;
  offer: unknown;
}

export type Metadata = Record<string, string>;

export type ErrorCode =
  | 'invalid_offer'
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

const OFFERS = new Set<string>(['monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'upgrade_pass']);
const PASS_SOURCES = new Set<string>(['pass_3m', 'pass_exam', 'extension']);
const SUBSCRIPTION_SOURCES = new Set<string>(['monthly', 'legacy']);
const RANK: Record<'free' | Level, number> = { free: 0, essentiel: 1, complet: 2 };

const isLevel = (v: unknown): v is Level => v === 'essentiel' || v === 'complet';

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
  // 1. Request shape.
  const offer = typeof req.offer === 'string' && OFFERS.has(req.offer) ? (req.offer as CheckoutOffer) : null;
  if (!offer) return error(400, 'invalid_offer');
  const needsLevel = offer === 'monthly' || offer === 'pass_3m' || offer === 'pass_exam';
  if (needsLevel && !isLevel(req.level)) return error(400, 'invalid_offer');

  // 2. Lifetime owner (ledger, or the c1 profile tier): nothing left to buy.
  if (state.legacyLifetime || (state.level === 'complet' && state.accessUntil === null && state.source === 'lifetime')) {
    return error(409, 'already_lifetime');
  }

  const meta = (level: Level, extra: Metadata = {}): Metadata =>
    ({ supabase_user_id: state.userId, level, offer, ...extra });
  const active = state.activeBySource;
  const hasActive = (pred: (s: string) => boolean) => active.some((g) => pred(g.source));
  // An active subscription grant (v2 monthly or legacy subscription), any level.
  const hasSubscriptionGrant = hasActive((s) => SUBSCRIPTION_SOURCES.has(s));

  // 3. Never sell a lower level than the one the user already has.
  if (needsLevel && RANK[req.level as Level] < RANK[state.level]) return error(409, 'lower_level');

  switch (offer) {
    case 'monthly': {
      const level = req.level as Level;
      if (hasSubscriptionGrant || state.hasOpenStripeSubscription) return error(409, 'has_subscription');
      if (hasActive((s) => PASS_SOURCES.has(s))) return error(409, 'has_pass');
      return {
        kind: 'subscription',
        priceEnv: priceEnvVar(level, 'monthly'),
        trialDays: state.trialUsed ? 0 : TRIAL_DAYS,
        cancelAt: examCancelAt(state.examDate, state.now),
        metadata: meta(level),
      };
    }

    case 'pass_3m':
    case 'pass_exam': {
      const level = req.level as Level;
      // A pass replaces a running subscription: the webhook cancels it at period end.
      // Legacy subscriptions and subscriptions only Stripe knows about count too.
      const cancelMonthly = hasSubscriptionGrant || state.hasOpenStripeSubscription;
      return {
        kind: 'payment',
        priceEnv: priceEnvVar(level, offer),
        metadata: meta(level, cancelMonthly ? { cancel_monthly_at_period_end: '1' } : {}),
      };
    }

    case 'extension': {
      // Extends the user's pass: the level is the highest level among active passes
      // (the effective level when a pass of that level is active). Sent level ignored.
      const passLevels = active.filter((g) => PASS_SOURCES.has(g.source)).map((g) => g.level);
      if (passLevels.length === 0) return error(409, 'nothing_to_upgrade');
      const level: Level = passLevels.includes('complet') ? 'complet' : 'essentiel';
      return { kind: 'payment', priceEnv: priceEnvVar(level, 'extension'), metadata: meta(level) };
    }

    case 'upgrade_pass': {
      // Checked before passUpgradeCents, which never returns less than 100: there must
      // be at least one remaining essentiel row whose price gap (complet − essentiel,
      // from PRICE_CENTS) is positive, so nobody pays the 1 € minimum for nothing.
      // pass_3m, pass_exam and extension rows all qualify today (1000 / 1500 / 300).
      const hasGap = state.grantsForUpgrade.some((g) =>
        Object.hasOwn(UPGRADE_GAP_CENTS, g.offer) && UPGRADE_GAP_CENTS[g.offer] > 0 &&
        g.endsAt.getTime() > state.now.getTime()
      );
      if (state.level !== 'essentiel' || !hasGap) {
        return error(409, 'nothing_to_upgrade');
      }
      const amountCents = passUpgradeCents(state.grantsForUpgrade, state.now);
      // credit_cents = the amount charged for the upgrade, so the webhook can check
      // the paid amount against what was quoted before converting the grants.
      return { kind: 'payment', amountCents, metadata: meta('complet', { credit_cents: String(amountCents) }) };
    }

    case 'lifetime': {
      // Always complet, whatever level was sent. Allowed while a monthly is active:
      // the webhook cancels the monthly.
      const credit = lifetimeCreditCents(state.paymentsLast30d);
      if (credit > 0) {
        return {
          kind: 'payment',
          amountCents: PRICE_CENTS.lifetime - credit,
          metadata: meta('complet', { credit_cents: String(credit) }),
        };
      }
      return { kind: 'payment', priceEnv: priceEnvVar(null, 'lifetime'), metadata: meta('complet', { credit_cents: '0' }) };
    }
  }
}
