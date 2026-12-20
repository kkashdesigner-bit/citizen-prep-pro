// handler.ts — Stripe event handling with injected I/O (unit-tested by handler.test.ts).
// index.ts verifies the signature and wires the real Stripe and Supabase clients.
//
// Pricing v2: access lives in public.access_grants (one row per paid period),
// written here with INSERT ... ON CONFLICT (stripe_ref) DO NOTHING. Grant rows
// come from grants.ts.
//
// Rules:
// - every event id is processed once (stripe_events claim; released on failure);
// - any failure → 500 so Stripe retries (alerts are written for problems that
//   need a human: unknown product, bad metadata, unresolved customer);
// - each Stripe payment maps to one grant with a stable stripe_ref, so duplicate,
//   retried or out-of-order events never create a second grant;
// - paid periods stay paid: subscription updates/deletions and failed payments
//   change no grant;
// - subscription events never touch a lifetime owner;
// - a full refund or a dispute revokes the matching grant (or every live grant
//   when none matches) and cancels open subscriptions; a partial refund alerts.
// - grants are revoked (revoked_at), never deleted.
// - v2 purchases no longer write profiles.subscription_tier / is_subscribed;
//   refunds and disputes still reset them to free (legacy lifetime guard).

import {
  type BillingConfig,
  isCheckoutSettled,
  isLifetimePurchase,
  type LineItemLite,
  normaliseEmail,
  OPEN_STATUSES,
} from './billing.ts';
import {
  activeGrants,
  type CheckoutSessionLite,
  type ExistingGrant,
  grantFromCheckoutPayment,
  grantFromInvoice,
  type GrantRow,
  type InvoiceLite,
  invoiceSubscriptionId,
  invoiceSubscriptionLine,
  isLifetimeOwner,
  liveGrants,
  type NewGrant,
  laterOf,
  paidPeriodEnd,
  passStackEnd,
  paymentRef,
  type PriceMap,
  refundPlan,
  type SubscriptionDetail,
  subscriptionLines,
  upgradeRows,
} from './grants.ts';

export interface ProfileRow {
  id: string;
  email: string | null;
  display_name: string | null;
  subscription_tier: string | null;
  is_subscribed: boolean;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

export type ProfilePatch = Partial<Pick<ProfileRow,
  'subscription_tier' | 'is_subscribed' | 'stripe_customer_id' | 'stripe_subscription_id'>>;

export interface SubscriptionUpdate {
  cancel_at?: number;
  cancel_at_period_end?: boolean;
  proration_behavior?: 'none';
  /** Merged into the subscription's metadata by Stripe. */
  metadata?: Record<string, string>;
}

export interface WebhookDeps {
  config: BillingConfig;
  priceMap: PriceMap;
  now?: () => Date;
  db: {
    /**
     * Claim the event id (claim_stripe_event): 'claimed' = ours to process (new, or a
     * stale unprocessed claim taken over); 'processed' = already applied;
     * 'in_progress' = another run claimed it less than 10 minutes ago.
     */
    claimEvent(eventId: string, type: string): Promise<ClaimStatus>;
    /** Remove the claim so a retry of this event is processed again. */
    releaseEvent(eventId: string): Promise<void>;
    /** Mark the claimed event as done (stripe_events.processed_at), ending its lease. */
    markEventProcessed(eventId: string): Promise<void>;
    getProfile(id: string): Promise<ProfileRow | null>;
    findProfilesByCustomer(customerId: string): Promise<ProfileRow[]>;
    /** Email is already lower-cased; must compare lower(email). */
    findProfilesByEmail(email: string): Promise<ProfileRow[]>;
    /** Must throw on error or when no row was updated. */
    updateProfile(id: string, patch: ProfilePatch): Promise<void>;
    insertAlert(eventId: string, kind: string, details: Record<string, unknown>): Promise<void>;
    /** Every access_grants row of the user, revoked ones included. Throws on error. */
    listGrants(userId: string): Promise<ExistingGrant[]>;
    /** INSERT ... ON CONFLICT (stripe_ref) DO NOTHING. true when a row was written. Throws on error. */
    insertGrant(row: GrantRow): Promise<boolean>;
    /** Must throw on error or when no row was updated. */
    /** revoked_at: null un-revokes (only to give back time when an upgrade is refunded). */
    updateGrant(id: string, patch: { ends_at?: Date; revoked_at?: Date | null }): Promise<void>;
  };
  stripe: {
    /** Every subscription of the customer, any status. */
    listSubscriptions(customerId: string): Promise<SubscriptionDetail[]>;
    getSubscription(subscriptionId: string): Promise<SubscriptionDetail | null>;
    updateSubscription(subscriptionId: string, params: SubscriptionUpdate): Promise<void>;
    listCheckoutLineItems(sessionId: string): Promise<LineItemLite[]>;
    getCustomer(customerId: string): Promise<{ email: string | null; userId: string | null } | null>;
    getCharge(chargeId: string): Promise<{
      customerId: string | null;
      refunded: boolean;
      paymentIntentId: string | null;
      invoiceId: string | null;
    } | null>;
    /** Cancels at once, no proration refund. */
    cancelSubscriptionNow(subscriptionId: string): Promise<void>;
    /** The invoice paid by this PaymentIntent, if any (read through the pinned API version). */
    getInvoiceIdForPaymentIntent(paymentIntentId: string): Promise<string | null>;
  };
  /** Best effort: failures are logged, never fail the event. */
  sendEmail(type: string, data: { email: string; firstName: string; tier: string }): Promise<void>;
  log?: (msg: string) => void;
}

export type ClaimStatus = 'claimed' | 'processed' | 'in_progress';

export interface StripeEventLite {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface HandlerResult {
  status: number;
  body: string;
}

/** A problem that fails the event (500, released) and is recorded for a human. */
class Alert extends Error {
  constructor(readonly kind: string, readonly details: Record<string, unknown>) {
    super(kind);
  }
}

type Note = { kind: string; details: Record<string, unknown> };

interface Ctx {
  deps: WebhookDeps;
  now: Date;
  /** Informational alerts recorded once the event has been applied. */
  notes: Note[];
}

const HANDLED = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
]);

// Subscriptions that a pass purchase cancels at period end.
const RUNNING_STATUSES = new Set(['active', 'trialing', 'past_due']);

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const idOf = (v: unknown): string | null =>
  str(v) ?? (v && typeof v === 'object' ? str((v as Record<string, unknown>).id) : null);

export async function handleStripeEvent(event: StripeEventLite, deps: WebhookDeps): Promise<HandlerResult> {
  const log = deps.log ?? (() => {});
  if (!HANDLED.has(event.type)) return { status: 200, body: 'ignored' };

  const claim = await deps.db.claimEvent(event.id, event.type);
  if (claim === 'processed') return { status: 200, body: 'duplicate' };
  // Another run holds the event: answer non-2xx so Stripe redelivers later, when
  // that run has either finished (→ duplicate) or released / let its lease expire.
  if (claim === 'in_progress') return { status: 409, body: 'in_progress' };
  if (claim !== 'claimed') throw new Error(`claimEvent: unexpected status ${String(claim)}`);

  const ctx: Ctx = { deps, now: deps.now ? deps.now() : new Date(), notes: [] };
  try {
    await dispatch(event, ctx);
  } catch (err) {
    if (err instanceof Alert) {
      log(`stripe-webhook alert ${err.kind} for ${event.type} ${event.id}`);
      await recordAlert(deps, event.id, { kind: err.kind, details: err.details });
    } else {
      log(`stripe-webhook error for ${event.type} ${event.id}: ${String(err)}`);
    }
    await deps.db.releaseEvent(event.id).catch((e) => log(`failed to release event: ${String(e)}`));
    return { status: 500, body: 'error' };
  }
  // The event was applied; informational alerts and the processed mark never fail it.
  // (An unmarked event keeps a lease: it is only taken over after 10 minutes, and
  // re-processing is idempotent.)
  await deps.db.markEventProcessed(event.id).catch((e) => log(`failed to mark event processed: ${String(e)}`));
  for (const n of ctx.notes) await recordAlert(deps, event.id, n);
  return { status: 200, body: 'ok' };
}

async function recordAlert(deps: WebhookDeps, eventId: string, n: Note): Promise<void> {
  try {
    await deps.db.insertAlert(eventId, n.kind, n.details);
  } catch (e) {
    (deps.log ?? (() => {}))(`failed to record alert: ${String(e)}`);
  }
}

async function dispatch(event: StripeEventLite, ctx: Ctx): Promise<void> {
  const o = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
      return onCheckoutCompleted(o, ctx);
    case 'customer.subscription.created':
      return onSubscriptionCreated(o, ctx);
    case 'customer.subscription.updated':
      return; // paid periods stay paid; nothing to change
    case 'customer.subscription.deleted':
      return onSubscriptionDeleted(idOf(o.customer), ctx);
    case 'invoice.paid':
      return onInvoicePaid(o, ctx);
    case 'invoice.payment_failed':
      return onPaymentFailed(idOf(o.customer), ctx);
    case 'charge.refunded': {
      const customerId = idOf(o.customer);
      if (o.refunded !== true) {
        ctx.notes.push({ kind: 'partial_refund', details: { charge: idOf(o.id), customer: customerId } });
        return;
      }
      // clover charge: customer, payment_intent; no `invoice` field (old shape had one).
      return revokeForPayment(customerId, idOf(o.payment_intent), idOf(o.invoice), 'refund', { charge: idOf(o.id) }, ctx);
    }
    case 'charge.dispute.created': {
      // clover dispute: charge, payment_intent. The charge is retrieved through the
      // pinned API version (2023-10-16), whose charge still carries `invoice`.
      const chargeId = idOf(o.charge);
      const charge = chargeId ? await ctx.deps.stripe.getCharge(chargeId) : null;
      return revokeForPayment(
        charge?.customerId ?? null,
        idOf(o.payment_intent) ?? charge?.paymentIntentId ?? null,
        charge?.invoiceId ?? null,
        'dispute',
        { dispute: idOf(o.id), charge: chargeId },
        ctx,
      );
    }
  }
}

// ── user resolution ─────────────────────────────────────────────
async function resolveProfile(customerId: string | null, ctx: Ctx, clientReferenceId: string | null = null): Promise<ProfileRow> {
  const { deps } = ctx;
  if (clientReferenceId) {
    const p = await deps.db.getProfile(clientReferenceId);
    if (p) return p;
  }
  if (!customerId) throw new Alert('unresolved_customer', { reason: 'no customer id' });

  const byCustomer = await deps.db.findProfilesByCustomer(customerId);
  if (byCustomer.length === 1) return byCustomer[0];
  if (byCustomer.length > 1) throw new Alert('unresolved_customer', { customer: customerId, reason: 'several profiles share the customer id' });

  const customer = await deps.stripe.getCustomer(customerId);
  if (customer?.userId) {
    const p = await deps.db.getProfile(customer.userId);
    if (p) return backfillCustomer(p, customerId, ctx);
  }
  const email = normaliseEmail(customer?.email);
  if (email) {
    const byEmail = await deps.db.findProfilesByEmail(email);
    if (byEmail.length === 1) return backfillCustomer(byEmail[0], customerId, ctx);
    throw new Alert('unresolved_customer', { customer: customerId, reason: `${byEmail.length} profiles match the email` });
  }
  throw new Alert('unresolved_customer', { customer: customerId, reason: 'no metadata or email match' });
}

async function backfillCustomer(p: ProfileRow, customerId: string, ctx: Ctx): Promise<ProfileRow> {
  if (p.stripe_customer_id !== customerId) {
    await ctx.deps.db.updateProfile(p.id, { stripe_customer_id: customerId });
    p.stripe_customer_id = customerId;
  }
  return p;
}

// ── grants ──────────────────────────────────────────────────────
async function writeGrant(userId: string, g: NewGrant, ctx: Ctx): Promise<void> {
  await ctx.deps.db.insertGrant({ user_id: userId, ...g });
}

async function revokeGrant(g: ExistingGrant, ctx: Ctx): Promise<void> {
  if (g.revoked_at !== null) return;
  await ctx.deps.db.updateGrant(g.id, { revoked_at: new Date(ctx.now.getTime()) });
}

// ── subscription schedule (gocivique_cancel_at, cancel at period end) ──
export const CANCEL_AT_APPLIED = 'gocivique_cancel_at_applied';

/**
 * Applies the subscription's own metadata (s comes from subscriptions.retrieve /
 * list, i.e. the pinned 2023-10-16 shape):
 * - gocivique_cancel_at (unix seconds) → cancel_at, ONCE ever: the same update sets
 *   metadata gocivique_cancel_at_applied '1'. Skipped when that marker is present
 *   (the user may have resumed since), when cancel_at_period_end is true, or when
 *   cancel_at is already set;
 * - cancel_monthly_at_period_end '1' → cancel at the end of the current period.
 * Returns the subscription's effective cancel_at.
 */
async function applySubscriptionMetadata(s: SubscriptionDetail, ctx: Ctx): Promise<number | null> {
  if (!RUNNING_STATUSES.has(s.status)) return s.cancel_at;
  const raw = s.metadata?.gocivique_cancel_at;
  if (raw !== undefined && s.metadata?.[CANCEL_AT_APPLIED] !== '1' && !s.cancel_at_period_end && s.cancel_at === null) {
    const at = Number(raw);
    if (Number.isInteger(at) && at > ctx.now.getTime() / 1000) {
      await ctx.deps.stripe.updateSubscription(s.id, {
        cancel_at: at, proration_behavior: 'none', metadata: { [CANCEL_AT_APPLIED]: '1' },
      });
      s.cancel_at = at;
      s.metadata = { ...s.metadata, [CANCEL_AT_APPLIED]: '1' };
    } else {
      ctx.notes.push({ kind: 'invalid_cancel_at', details: { subscription: s.id, gocivique_cancel_at: raw } });
    }
  }
  if (s.metadata?.cancel_monthly_at_period_end === '1') await cancelAtPeriodEnd(s, ctx);
  return s.cancel_at;
}

/** Durable "this subscription ends with its current period" flag; stripe-portal's sync_exam_date never moves such a subscription. */
export const ENDS_WITH_PERIOD = 'gocivique_ends_with_period';

/**
 * Ends the subscription at its current period end. Already ending by then → no call
 * (except to add the ENDS_WITH_PERIOD flag when an in-period cancel_at lacks it).
 * A cancel_at after the period end (an exam date) is moved to the period end
 * instead of combining cancel_at with cancel_at_period_end.
 * Every update here also sets metadata ENDS_WITH_PERIOD '1'.
 */
async function cancelAtPeriodEnd(s: SubscriptionDetail, ctx: Ctx): Promise<void> {
  if (s.cancel_at_period_end) return;
  const flag = { [ENDS_WITH_PERIOD]: '1' };
  if (s.cancel_at !== null) {
    if (s.current_period_end === null || s.cancel_at <= s.current_period_end) {
      if (s.metadata?.[ENDS_WITH_PERIOD] !== '1') {
        await ctx.deps.stripe.updateSubscription(s.id, { metadata: flag });
        s.metadata = { ...s.metadata, ...flag };
      }
      return;
    }
    await ctx.deps.stripe.updateSubscription(s.id, { cancel_at: s.current_period_end, proration_behavior: 'none', metadata: flag });
    s.cancel_at = s.current_period_end;
    s.metadata = { ...s.metadata, ...flag };
    return;
  }
  await ctx.deps.stripe.updateSubscription(s.id, { cancel_at_period_end: true, metadata: flag });
  s.cancel_at_period_end = true;
  s.metadata = { ...s.metadata, ...flag };
}

async function cancelOpenSubscriptionsNow(customerId: string | null, ctx: Ctx): Promise<void> {
  if (!customerId) return;
  const subs = await ctx.deps.stripe.listSubscriptions(customerId);
  for (const s of subs) if (OPEN_STATUSES.has(s.status)) await ctx.deps.stripe.cancelSubscriptionNow(s.id);
}

// ── handlers ────────────────────────────────────────────────────
// checkout.session (same fields in clover and the old shape): id, mode, payment_status,
// client_reference_id, customer, amount_total, payment_intent, metadata, subscription.
async function onCheckoutCompleted(o: Record<string, unknown>, ctx: Ctx): Promise<void> {
  const mode = str(o.mode);
  // A 100%-off promotion code: payment mode with nothing to pay. Settled (amount 0, ref 'cs:<id>').
  const zeroAmount = mode === 'payment' && str(o.payment_status) === 'no_payment_required' && o.amount_total === 0;
  if (!zeroAmount && !isCheckoutSettled(mode, str(o.payment_status))) return; // async payment not settled yet
  if (zeroAmount) ctx.notes.push({ kind: 'zero_amount_checkout', details: { session: idOf(o.id), metadata: o.metadata ?? null } });

  const customerId = idOf(o.customer);
  const profile = await resolveProfile(customerId, ctx, str(o.client_reference_id));
  if (customerId && profile.stripe_customer_id !== customerId) {
    await ctx.deps.db.updateProfile(profile.id, { stripe_customer_id: customerId });
    profile.stripe_customer_id = customerId;
  }

  if (mode === 'payment') return onPaymentCheckout(o, profile, customerId, ctx);

  // Subscription: the grant comes from invoice.paid; here only the schedule.
  const subId = idOf(o.subscription);
  if (subId) {
    const s = await ctx.deps.stripe.getSubscription(subId);
    if (!s) throw new Error(`subscription ${subId} not found`);
    await applySubscriptionMetadata(s, ctx);
  }
  const grants = await ctx.deps.db.listGrants(profile.id);
  if (isLifetimeOwner(profile.subscription_tier, grants)) {
    // Checkout refuses lifetime owners; if one still subscribed, flag it for a refund.
    ctx.notes.push({ kind: 'lifetime_owner_subscribed', details: { profile: profile.id, session: idOf(o.id) } });
  }
}

async function onPaymentCheckout(o: Record<string, unknown>, profile: ProfileRow, customerId: string | null, ctx: Ctx): Promise<void> {
  const { deps, now } = ctx;
  const session: CheckoutSessionLite = {
    id: String(o.id),
    amount_total: typeof o.amount_total === 'number' ? o.amount_total : null,
    payment_intent: o.payment_intent,
    metadata: (o.metadata && typeof o.metadata === 'object' ? o.metadata : null) as Record<string, string> | null,
  };
  const meta = session.metadata ?? {};
  const offer = str(meta.offer);

  if (!offer) {
    // A v1 session still in flight: only the old lifetime product is a valid one-time payment.
    const items = await deps.stripe.listCheckoutLineItems(session.id);
    if (!isLifetimePurchase(items, deps.config)) {
      throw new Alert('lifetime_product_mismatch', { session: session.id, items });
    }
    await writeGrant(profile.id, {
      level: 'complet', source: 'lifetime', starts_at: new Date(now.getTime()), ends_at: null,
      amount_cents: session.amount_total && session.amount_total > 0 ? session.amount_total : 0,
      stripe_ref: paymentRef(session),
    }, ctx);
    await cancelOpenSubscriptionsNow(customerId, ctx);
    return;
  }

  // Checkout no longer sells upgrade_pass (400 offer_not_sold); this branch stays for
  // sessions created before that and still in flight.
  if (offer === 'upgrade_pass') {
    const ref = paymentRef(session);
    const amount = session.amount_total ?? 0;
    const plan = upgradeRows(await deps.db.listGrants(profile.id), now, ref, amount);
    // Inserts first: if an update fails, the retry still finds the rows to convert.
    for (const row of plan.inserts) await deps.db.insertGrant(row);
    for (const u of plan.updates) await deps.db.updateGrant(u.id, u.ends_at ? { ends_at: u.ends_at } : { revoked_at: u.revoked_at });
    if (amount !== Number(meta.credit_cents)) {
      ctx.notes.push({ kind: 'upgrade_amount_mismatch', details: { session: session.id, amount_total: amount, credit_cents: meta.credit_cents ?? null } });
    }
    if (plan.inserts.length === 0) {
      ctx.notes.push({ kind: 'upgrade_nothing_to_convert', details: { session: session.id, profile: profile.id } });
    }
    return;
  }

  // Pass / extension start, from the ledger: see passStackEnd (same-level chain, the
  // running monthly's period, starts_now, extension after the live pass end).
  const level = meta.level;
  let latest = level === 'essentiel' || level === 'complet'
    ? passStackEnd(await deps.db.listGrants(profile.id), meta, now)
    : null;

  // Subscriptions the pass replaces (read before the grant is written; changed after).
  const cancelMonthly = offer !== 'lifetime' && meta.cancel_monthly_at_period_end === '1' && !!customerId;
  const subs = cancelMonthly ? await deps.stripe.listSubscriptions(customerId!) : [];
  const running = subs.filter((s) => RUNNING_STATUSES.has(s.status));
  // A pass without starts_now also waits for the paid period Stripe reports for the
  // running subscriptions it is about to flag (the later of that and the ledger end).
  // In-flight sessions created before starts_now existed (a legacy essentiel holder's
  // complet pass) take this path too: they start at the period end, contiguous, no loss.
  if ((offer === 'pass_3m' || offer === 'pass_exam') && meta.starts_now !== '1') {
    latest = laterOf(latest, paidPeriodEnd(running, now));
  }

  const g = grantFromCheckoutPayment(session, latest, now);
  if (!g) throw new Alert('invalid_checkout_metadata', { session: session.id, metadata: meta });
  await writeGrant(profile.id, g, ctx);

  if (g.source === 'lifetime') {
    await cancelOpenSubscriptionsNow(customerId, ctx);
  } else if (cancelMonthly) {
    for (const s of running) await cancelAtPeriodEnd(s, ctx);
    // Open but not running (unpaid, paused, incomplete): no access and no paid period
    // to wait for, but they could resume and bill while the pass runs → cancel now.
    for (const s of subs) {
      if (OPEN_STATUSES.has(s.status) && !RUNNING_STATUSES.has(s.status)) await deps.stripe.cancelSubscriptionNow(s.id);
    }
  }
}

async function onSubscriptionCreated(o: Record<string, unknown>, ctx: Ctx): Promise<void> {
  const subId = idOf(o.id);
  if (!subId) return;
  // Read it fresh: the event payload may predate an update made by another event.
  const s = await ctx.deps.stripe.getSubscription(subId);
  if (!s) throw new Error(`subscription ${subId} not found`);
  await applySubscriptionMetadata(s, ctx);
}

// invoice (clover primary, old fallback; see grants.ts): id, customer, amount_paid,
// parent.subscription_details.subscription | subscription, lines.data[].
async function onInvoicePaid(o: Record<string, unknown>, ctx: Ctx): Promise<void> {
  const { deps } = ctx;
  const invoice = o as unknown as InvoiceLite;
  const subId = invoiceSubscriptionId(invoice);
  if (!subId) return; // not a subscription invoice: no grant from invoices
  const profile = await resolveProfile(idOf(o.customer), ctx);
  const grants = await deps.db.listGrants(profile.id);
  if (isLifetimeOwner(profile.subscription_tier, grants)) return;

  const s = await deps.stripe.getSubscription(subId);
  if (!s) throw new Error(`subscription ${subId} not found`);
  // invoice.paid may arrive before checkout.session.completed / subscription.created.
  const cancelAt = await applySubscriptionMetadata(s, ctx);

  if (subscriptionLines(invoice).length === 0) {
    // Proration / one-off lines only: nothing to grant; a 500 would retry for days.
    ctx.notes.push({ kind: 'no_subscription_line', details: { profile: profile.id, invoice: idOf(o.id), subscription: subId } });
    return;
  }
  if (!invoiceSubscriptionLine(invoice, deps.priceMap)) {
    throw new Alert('unknown_product', { profile: profile.id, invoice: idOf(o.id), subscription: subId });
  }
  const g = grantFromInvoice(invoice, { id: s.id, cancel_at: cancelAt }, deps.priceMap);
  if (!g) {
    ctx.notes.push({ kind: 'empty_invoice_period', details: { profile: profile.id, invoice: idOf(o.id), cancel_at: cancelAt } });
    return;
  }
  await writeGrant(profile.id, g, ctx);
  if (g.source === 'legacy') {
    const backfill = grants.find((x) => x.stripe_ref === `legacy-sub-${profile.id}`);
    if (backfill) await revokeGrant(backfill, ctx);
  }
}

async function onSubscriptionDeleted(customerId: string | null, ctx: Ctx): Promise<void> {
  const profile = await resolveProfile(customerId, ctx);
  const grants = await ctx.deps.db.listGrants(profile.id);
  if (isLifetimeOwner(profile.subscription_tier, grants)) return;
  // No email when a refund / dispute just revoked the access (any grant revoked in
  // the last hour): that deletion is ours, not the user's cancellation.
  const hourAgo = ctx.now.getTime() - 3_600_000;
  const justRevoked = grants.some((g) => g.revoked_at !== null && g.revoked_at.getTime() > hourAgo);
  if (activeGrants(grants, ctx.now).length === 0 && !justRevoked && profile.email) {
    await safeEmail(ctx, 'subscription_cancelled', profile, emailTier(profile, grants));
  }
}

async function onPaymentFailed(customerId: string | null, ctx: Ctx): Promise<void> {
  const profile = await resolveProfile(customerId, ctx);
  const grants = await ctx.deps.db.listGrants(profile.id);
  if (isLifetimeOwner(profile.subscription_tier, grants)) return;
  // Access continues on the existing grant until its end.
  if (profile.email) await safeEmail(ctx, 'payment_failed', profile, emailTier(profile, grants));
}

/** send-email tier label: the level of the latest subscription grant, else the legacy tier. */
function emailTier(profile: ProfileRow, grants: ExistingGrant[]): string {
  const end = (g: ExistingGrant) => g.ends_at?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const subs = grants
    .filter((g) => g.revoked_at === null && (g.source === 'monthly' || g.source === 'legacy'))
    .sort((a, b) => end(b) - end(a) || a.id.localeCompare(b.id));
  if (subs.length > 0) return subs[0].level === 'complet' ? 'premium' : 'standard';
  const t = profile.subscription_tier;
  return t && t !== 'free' ? t : 'standard';
}

/**
 * Full refund or dispute of one payment.
 * - The payment is matched against ALL the user's grants (revoked and ended ones
 *   included), see refundPlan. payment_intent is the primary key; the invoice id
 *   is secondary (clover charges have none: it is looked up from the PaymentIntent
 *   through the pinned API version, only when the PaymentIntent matches nothing).
 * - Anything matched: give back upgraded essentiel time (restore), then revoke the
 *   matched rows not yet revoked. Never a fallback, so a retry or a dispute after a
 *   refund revokes nothing new.
 * - Nothing matched at all: alert; revoke every live grant, except for a lifetime
 *   owner, whose access is kept (alert only, no other change).
 * - Then open subscriptions are canceled now (the charge's customer, else the
 *   profile's), and subscription_tier / is_subscribed are reset to free unless the
 *   user still holds a live open-ended complet grant.
 */
async function revokeForPayment(
  customerId: string | null,
  paymentIntentId: string | null,
  invoiceIdIn: string | null,
  what: 'refund' | 'dispute',
  details: Record<string, unknown>,
  ctx: Ctx,
): Promise<void> {
  const { deps, now } = ctx;
  const profile = await resolveProfile(customerId, ctx);
  const all = await deps.db.listGrants(profile.id);
  let invoiceId = invoiceIdIn;
  let plan = refundPlan(all, paymentIntentId, invoiceId);
  if (plan.matched.length === 0 && !invoiceId && paymentIntentId) {
    invoiceId = await deps.stripe.getInvoiceIdForPaymentIntent(paymentIntentId);
    if (invoiceId) plan = refundPlan(all, paymentIntentId, invoiceId);
  }
  const info = { ...details, profile: profile.id, payment_intent: paymentIntentId, invoice: invoiceId };
  const revokedKind = what === 'refund' ? 'access_revoked_refund' : 'access_revoked_dispute';
  const unmatchedKind = what === 'refund' ? 'refund_no_matching_grant' : 'dispute_no_matching_grant';

  let revoke = plan.revoke;
  if (plan.matched.length === 0) {
    if (isLifetimeOwner(profile.subscription_tier, all)) {
      ctx.notes.push({ kind: unmatchedKind, details: { ...info, lifetime_kept: true } });
      return;
    }
    revoke = liveGrants(all, now).map((g) => g.id);
    ctx.notes.push({ kind: unmatchedKind, details: { ...info, revoked: revoke } });
  }

  for (const r of plan.restore) {
    await deps.db.updateGrant(r.id, r.unrevoke ? { revoked_at: null } : { ends_at: r.ends_at });
  }
  for (const id of revoke) await deps.db.updateGrant(id, { revoked_at: new Date(now.getTime()) });

  await cancelOpenSubscriptionsNow(customerId ?? profile.stripe_customer_id, ctx);
  const gone = new Set(revoke);
  const remaining = all.filter((g) => !gone.has(g.id) && (g.ends_at === null || g.ends_at.getTime() > now.getTime()));
  if (!isLifetimeOwner(null, remaining)) {
    // Reset the c1 columns so the legacy lifetime guard in checkout can't block a re-purchase.
    await deps.db.updateProfile(profile.id, { subscription_tier: 'free', is_subscribed: false, stripe_subscription_id: null });
  }
  ctx.notes.push({
    kind: revokedKind,
    details: { ...info, revoked: revoke, restored: plan.restore.map((r) => r.id), previous_tier: profile.subscription_tier },
  });
}

async function safeEmail(ctx: Ctx, type: string, p: ProfileRow, tier: string): Promise<void> {
  try {
    await ctx.deps.sendEmail(type, { email: p.email!, firstName: p.display_name ?? '', tier });
  } catch (e) {
    (ctx.deps.log ?? (() => {}))(`email ${type} failed: ${String(e)}`);
  }
}
