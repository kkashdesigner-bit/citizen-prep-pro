// handler.ts — checkout flow with injected I/O (unit-tested by handler.test.ts).
// index.ts does auth, rate limiting and request parsing, wires the deps to
// Supabase (service role) and Stripe, then calls createCheckout.
//
// Request body: { level?, offer: 'monthly'|'pass_3m'|'extension'|'lifetime', return_url }
//   Every sold offer is complet; `level` is ignored. Legacy { tier: 'standard'|'premium'|
//   'lifetime' } is still accepted (see requestFromBody): standard/premium → complet monthly.
//   A new purchase only ever reads STRIPE_COMPLET_MONTHLY_PRICE_ID, STRIPE_COMPLET_PASS3_PRICE_ID,
//   STRIPE_COMPLET_EXTENSION_PRICE_ID and STRIPE_LIFETIME_V2_PRICE_ID.
// Responses:
//   200 { url }                                     → redirect to Stripe Checkout
//   400 { error, code: 'invalid_offer' }            unknown offer
//   400 { error, code: 'offer_not_sold' }           pass_exam, upgrade_pass (retired)
//   409 { error, code: 'lower_level' (can no longer happen) | 'has_pass' | 'has_subscription' | 'already_lifetime' | 'nothing_to_upgrade' }
//   500 { error, code: 'price_not_configured' }
//
// Order of work, so that a refused checkout never touches Stripe:
//   1. ledger state (DB) → decideCheckout with no Stripe facts. Any error → return.
//   2. price env var present? Else 500, still no Stripe call.
//   3. Stripe reads: find the customer (profile id, else metadata search), list its
//      subscriptions → decideCheckout again with trialUsed / hasOpenStripeSubscription.
//      The Stripe facts can only add has_subscription, drop the trial or add the
//      cancel-monthly flag; they never turn a refusal into a sale.
//   4. Only then create the customer (if none) and the Checkout session.

import { hasOpenSubscription, type SubscriptionLite, successUrlFor } from './billing.ts';
import { type CheckoutState, decideCheckout, type Decision, type GrantSource, type Metadata, requestFromBody } from './decide.ts';
import type { Level, PassOffer } from '../_shared/pricing.ts';

export interface CurrentAccessRow {
  level: string;
  access_until: string | null;
  source: string | null;
}

/** One access_grants row (timestamps as returned by PostgREST). */
export interface GrantRow {
  level: string;
  source: string;
  starts_at: string;
  ends_at: string | null;
  amount_cents: number | string;
  revoked_at: string | null;
  created_at: string;
}

/**
 * A catalogue price, or an amount (credited lifetime). For an amount, productId reuses
 * the existing Stripe product; without it a product is created from `name` (fallback).
 */
export type SessionLine = { priceId: string } | { amountCents: number; name: string; productId?: string };

export interface SessionParams {
  mode: 'subscription' | 'payment';
  customerId: string;
  userId: string;
  line: SessionLine;
  trialDays: number;
  /** Unix seconds; subscription only. Sent as metadata, see stripeSessionBody. */
  cancelAt: number | null;
  metadata: Metadata;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutDeps {
  now(): Date;
  /** rpc current_access(p_user). Throws on a DB error. */
  getCurrentAccess(userId: string): Promise<CurrentAccessRow>;
  /** The user's non-revoked access_grants rows. Throws on a DB error. */
  listGrants(userId: string): Promise<GrantRow[]>;
  /** user_profile.exam_date ('YYYY-MM-DD') or null. Throws on a DB error. */
  getExamDate(userId: string): Promise<string | null>;
  getProfile(userId: string): Promise<
    { stripe_customer_id: string | null; display_name: string | null; subscription_tier: string | null } | null
  >;
  saveCustomerId(userId: string, customerId: string): Promise<void>;
  /** Stripe customer whose metadata.supabase_user_id equals userId, if any. */
  findCustomerByUserId(userId: string): Promise<string | null>;
  createCustomer(input: { email: string | null; name: string | null; userId: string }): Promise<string>;
  /** Every subscription of the customer, any status. */
  listSubscriptions(customerId: string): Promise<SubscriptionLite[]>;
  /** Value of the env var, or null when unset/blank. */
  priceId(envVar: string): string | null;
  createSession(params: SessionParams): Promise<string>;
  /** Optional one-line log (configuration warnings). */
  log?(msg: string): void;
}

export interface CheckoutResult {
  status: number;
  body: Record<string, unknown>;
}

const MESSAGES: Record<string, string> = {
  invalid_offer: 'Offre invalide',
  offer_not_sold: "Cette offre n'est plus proposée.",
  lower_level: 'Vous avez déjà accès à une formule supérieure.',
  has_pass: 'Vous avez déjà un pass en cours.',
  has_subscription: 'Vous avez déjà un abonnement actif.',
  already_lifetime: 'Vous avez déjà un accès à vie.',
  nothing_to_upgrade: 'Aucun accès à prolonger ou à mettre à niveau.',
  price_not_configured: 'Prix non configuré.',
};
const fail = (status: number, code: string): CheckoutResult => ({ status, body: { error: MESSAGES[code], code } });

const LEVELS = new Set(['essentiel', 'complet']);
const SOURCES = new Set(['monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'legacy', 'referral']);
const PASS_SOURCES = new Set(['pass_3m', 'pass_exam', 'extension']);
const SUBSCRIPTION_SOURCES = new Set(['monthly', 'legacy']);
const DAY_MS = 86_400_000;

function date(v: string, what: string): Date {
  const d = new Date(v);
  if (typeof v !== 'string' || Number.isNaN(d.getTime())) throw new Error(`ledgerState: invalid ${what}`);
  return d;
}

/** Ledger rows → the DB part of CheckoutState. Throws on anything unexpected (never guesses access). */
export function ledgerState(
  current: CurrentAccessRow,
  grants: GrantRow[],
  now: Date,
): Pick<
  CheckoutState,
  'level' | 'accessUntil' | 'source' | 'activeBySource' | 'grantsForUpgrade' | 'paymentsLast30d' | 'lastSubscriptionLevel'
> {
  if (current.level !== 'free' && !LEVELS.has(current.level)) throw new Error('ledgerState: unknown current level');
  const t = now.getTime();
  const activeBySource: CheckoutState['activeBySource'] = [];
  const grantsForUpgrade: CheckoutState['grantsForUpgrade'] = [];
  const paymentsLast30d: number[] = [];
  let lastSub: { level: Level; ends: number } | null = null;
  for (const g of grants) {
    if (!LEVELS.has(g.level)) throw new Error('ledgerState: unknown grant level');
    if (!SOURCES.has(g.source)) throw new Error('ledgerState: unknown grant source');
    const starts = date(g.starts_at, 'starts_at');
    const ends = g.ends_at === null ? null : date(g.ends_at, 'ends_at');
    const created = date(g.created_at, 'created_at');
    if (g.revoked_at !== null) continue;
    if (SUBSCRIPTION_SOURCES.has(g.source) && ends !== null && (lastSub === null || ends.getTime() > lastSub.ends)) {
      lastSub = { level: g.level as Level, ends: ends.getTime() };
    }
    if (starts.getTime() <= t && (ends === null || ends.getTime() > t)) {
      activeBySource.push({ source: g.source as GrantSource, level: g.level as Level });
    }
    if (g.level === 'essentiel' && PASS_SOURCES.has(g.source) && ends !== null && ends.getTime() > t) {
      grantsForUpgrade.push({ offer: g.source as PassOffer, startsAt: starts, endsAt: ends });
    }
    // PostgREST may hand integers back as strings; anything non-numeric is bad data.
    const amount = typeof g.amount_cents === 'string' && g.amount_cents.trim() !== ''
      ? Number(g.amount_cents)
      : g.amount_cents;
    if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new Error('ledgerState: invalid amount_cents');
    if (created.getTime() > t - 30 * DAY_MS) paymentsLast30d.push(amount);
  }
  return {
    level: current.level as CheckoutState['level'],
    accessUntil: current.access_until === null ? null : date(current.access_until, 'access_until'),
    source: current.source,
    activeBySource,
    grantsForUpgrade,
    paymentsLast30d,
    lastSubscriptionLevel: lastSub?.level ?? null,
  };
}

// Only a credited lifetime uses price_data now (upgrade_pass is no longer sold).
const PRODUCT_NAMES: Record<string, string> = {
  lifetime: 'GoCivique – Accès à vie Complet',
};
/** Env var holding the existing Stripe product id a price_data amount is attached to, per offer. */
const PRODUCT_ENV: Record<string, string> = {
  lifetime: 'STRIPE_LIFETIME_V2_PRODUCT_ID',
};

/**
 * Shown next to the required terms-of-service checkbox on every Checkout session:
 * the buyer asks for immediate access and waives the 14-day withdrawal right.
 */
export const CONSENT_MESSAGE =
  "Je demande l'accès immédiat à mon offre et je reconnais perdre mon droit de rétractation de 14 jours.";

/**
 * Stripe checkout.sessions.create params for a session. No payment_method_types:
 * the methods enabled in the Stripe dashboard (card, Apple Pay, Google Pay…) apply.
 */
export function stripeSessionBody(p: SessionParams): Record<string, unknown> {
  const line_items = 'priceId' in p.line
    ? [{ price: p.line.priceId, quantity: 1 }]
    // tax_behavior 'inclusive': the amount is the TTC price shown to the buyer (as on the catalogue prices).
    : [{
      price_data: {
        currency: 'eur', unit_amount: p.line.amountCents, tax_behavior: 'inclusive',
        // The existing product when known; otherwise Stripe creates one from the name.
        ...(p.line.productId ? { product: p.line.productId } : { product_data: { name: p.line.name } }),
      },
      quantity: 1,
    }];
  const common = {
    customer: p.customerId,
    client_reference_id: p.userId,
    line_items,
    success_url: p.successUrl,
    cancel_url: p.cancelUrl,
    // Promotion codes only on fixed catalogue prices: a price_data amount already
    // carries a credit (lifetime), coupons must not stack.
    allow_promotion_codes: 'priceId' in p.line,
    locale: 'fr',
    metadata: p.metadata,
    consent_collection: { terms_of_service: 'required' },
    custom_text: { terms_of_service_acceptance: { message: CONSENT_MESSAGE } },
  };
  if (p.mode === 'payment') {
    return { ...common, mode: 'payment', payment_intent_data: { metadata: p.metadata } };
  }
  return {
    ...common,
    mode: 'subscription',
    subscription_data: {
      ...(p.trialDays === 3 ? { trial_period_days: 3 } : {}),
      // Stripe Checkout's subscription_data does not accept cancel_at: never send it.
      // The stripe-webhook reads gocivique_cancel_at and applies it with
      // subscriptions.update once the subscription exists.
      metadata: p.cancelAt === null ? p.metadata : { ...p.metadata, gocivique_cancel_at: String(p.cancelAt) },
    },
  };
}

export async function createCheckout(
  input: { user: { id: string; email: string | null }; body: Record<string, unknown>; returnUrl: string },
  deps: CheckoutDeps,
): Promise<CheckoutResult> {
  const { user } = input;
  const req = requestFromBody(input.body);
  const now = deps.now();

  // 1. Ledger state (DB errors throw → generic 500 in index.ts).
  const [current, grants, examDate, profile] = await Promise.all([
    deps.getCurrentAccess(user.id),
    deps.listGrants(user.id),
    deps.getExamDate(user.id),
    deps.getProfile(user.id),
  ]);
  const dbState: CheckoutState = {
    userId: user.id,
    ...ledgerState(current, grants, now),
    legacyLifetime: profile?.subscription_tier === 'lifetime',
    examDate,
    now,
    trialUsed: false,
    hasOpenStripeSubscription: false,
  };
  const pre = decideCheckout(dbState, req);
  if (pre.kind === 'error') return fail(pre.status, pre.code);

  // 2. Price configured? (Stripe facts never change priceEnv.)
  if (pre.priceEnv !== undefined && !deps.priceId(pre.priceEnv)) return fail(500, 'price_not_configured');

  // 3. Stripe reads. Customer: the profile's own id, else one created for this
  // user (metadata match). Never adopt a customer found by email.
  const profileCustomer = profile?.stripe_customer_id ?? null;
  const customerId = profileCustomer ?? await deps.findCustomerByUserId(user.id);
  const subs = customerId ? await deps.listSubscriptions(customerId) : [];
  const decision: Decision = decideCheckout(
    { ...dbState, trialUsed: subs.length > 0, hasOpenStripeSubscription: hasOpenSubscription(subs) },
    req,
  );
  if (decision.kind === 'error') return fail(decision.status, decision.code);

  let line: SessionLine;
  if (decision.priceEnv !== undefined) {
    const priceId = deps.priceId(decision.priceEnv);
    if (!priceId) return fail(500, 'price_not_configured');
    line = { priceId };
  } else {
    const amountCents = decision.kind === 'payment' ? decision.amountCents : undefined;
    if (!Number.isInteger(amountCents) || (amountCents as number) < 100) throw new Error('checkout: invalid amount');
    const offer = decision.metadata.offer;
    line = { amountCents: amountCents as number, name: PRODUCT_NAMES[offer] ?? 'GoCivique' };
    const productEnv = PRODUCT_ENV[offer];
    const productId = productEnv ? deps.priceId(productEnv) : null; // read at request time
    if (productId) line.productId = productId;
    else (deps.log ?? console.error)(`checkout: ${productEnv ?? `no product env for ${offer}`} not set; price_data creates a new product`);
  }

  // 4. Writes: customer (if needed), then the session.
  const finalCustomer = customerId ??
    await deps.createCustomer({ email: user.email, name: profile?.display_name ?? null, userId: user.id });
  if (finalCustomer !== profileCustomer) await deps.saveCustomerId(user.id, finalCustomer);

  const url = await deps.createSession({
    mode: decision.kind,
    customerId: finalCustomer,
    userId: user.id,
    line,
    trialDays: decision.kind === 'subscription' ? decision.trialDays : 0,
    cancelAt: decision.kind === 'subscription' ? decision.cancelAt : null,
    metadata: decision.metadata,
    successUrl: successUrlFor(input.returnUrl),
    cancelUrl: input.returnUrl,
  });
  return { status: 200, body: { url } };
}
