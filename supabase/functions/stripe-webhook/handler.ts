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
// - a referred user's first paid charge of at least the complet monthly price gives
//   one complet month to them and to their referrer (rewardReferral); a refund or
//   dispute of that charge takes it back (revokeReferralReward).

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
  type NewGrant,
  laterOf,
  paidPeriodEnd,
  passStackEnd,
  paymentRef,
  type PriceMap,
  ENDS_WITH_PERIOD,
  MIN_REFERRAL_PAYMENT_CENTS,
  referralGrantRef,
  type ReferralLite,
  referralPushDecision,
  referralPushKey,
  CANCEL_AT_APPLIED,
  findPushMarker,
  isLegacyBackfill,
  liveGrants,
  isPushTrialInvoice,
  pushMarkerEntries,
  pushTombstoneValue,
  disputeBlocks,
  INQUIRY_STATUSES,
  pushMarkerValue,
  type ReferralRole,
  referralRewardPlan,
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
  /** Unix seconds: the next billing date (the subscription is in trial until then). */
  trial_end?: number;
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
    updateGrant(id: string, patch: { starts_at?: Date; ends_at?: Date; revoked_at?: Date | null }): Promise<void>;
    /** The referrals row whose referred_user_id is the user, or null. Throws on error. */
    getReferralForReferred(userId: string): Promise<ReferralLite | null>;
    /**
     * UPDATE referrals SET reward_ref = rewardRef WHERE id AND status = 'linked' AND
     * (reward_ref IS NULL OR reward_ref = rewardRef). true when the row is now claimed
     * by this charge. Throws on error.
     */
    claimReferralReward(id: string, rewardRef: string): Promise<boolean>;
    /**
     * UPDATE referrals SET status 'converted', converted_at WHERE id AND status = 'linked'
     * AND reward_ref = rewardRef. true when a row was updated. Throws on error.
     */
    markReferralConverted(id: string, rewardRef: string, at: Date): Promise<boolean>;
    /** The user's referral rows as referrer with status 'converted'. Throws on error. */
    listConvertedReferralsAsReferrer(referrerId: string): Promise<ReferralLite[]>;
    /** Sets <role>_push_sub / _from / _to on the referral (written before the Stripe call). Throws on error or when no row was updated. */
    recordReferralPush(id: string, role: ReferralRole, subscriptionId: string, from: Date, to: Date): Promise<void>;
    /** Clears <role>_push_sub / _from / _to. Throws on error. */
    clearReferralPush(id: string, role: ReferralRole): Promise<void>;
    /** A referrals row whose reward_ref is one of refs, or null. Throws on error. */
    findReferralByRewardRef(refs: string[]): Promise<ReferralLite | null>;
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
    /** The invoice's subscription and its subscription line's period start (unix seconds), or null. Throws on error. */
    getInvoiceSubscriptionPeriod(invoiceId: string): Promise<{ subscriptionId: string; periodStart: number } | null>;
    /**
     * The payment's charge as Stripe reports it now, looked up by payment_intent, else
     * (no payment_intent) by invoice: refunded = fully refunded (amount_refunded >= amount);
     * disputeStatus = the charge's dispute status ('unknown' when disputed but the status
     * cannot be read), null without a dispute. Throws on error.
     */
    chargeState(p: { paymentIntentId: string | null; invoiceId: string | null }): Promise<{ refunded: boolean; disputeStatus: string | null }>;
    /** Ids of the subscription's invoices (most recent first, up to 100). Throws on error. */
    listInvoiceIds(subscriptionId: string): Promise<string[]>;
  };
  /** Best effort: failures are logged, never fail the event. */
  sendEmail(type: string, data: { email: string; firstName: string; tier: string; details?: Record<string, unknown> }): Promise<void>;
  /** BILLING_ALERT_EMAIL: where alerts for unmatched refunds / disputes are emailed (unset = row only). */
  alertEmail?: string | null;
  log?: (msg: string) => void;
}

export type ClaimStatus = 'claimed' | 'processed' | 'in_progress';

export interface StripeEventLite {
  id: string;
  type: string;
  /** Unix seconds when Stripe created the event (absent in some tests). */
  created?: number;
  /** previous_attributes: the changed fields' old values (…updated events). */
  data: { object: Record<string, unknown>; previous_attributes?: Record<string, unknown> | null };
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
  eventId: string;
  /** The event's created time (unix seconds), null when unknown. */
  eventCreated: number | null;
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
  // Only an inquiry escalated into a real dispute is acted on (endpoint must send this type).
  'charge.dispute.updated',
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

  const ctx: Ctx = { deps, now: deps.now ? deps.now() : new Date(), eventId: event.id,
    eventCreated: typeof event.created === 'number' ? event.created : null, notes: [] };
  try {
    await dispatch(event, ctx);
  } catch (err) {
    if (err instanceof Alert) {
      log(`stripe-webhook alert ${err.kind} for ${event.type} ${event.id}`);
      await recordAlert(deps, event.id, { kind: err.kind, details: err.details });
    } else {
      log(`stripe-webhook error for ${event.type} ${event.id}: ${String(err)}`);
      // A refund / dispute that failed half-way may have changed part of the state: a
      // human is told at once (one row per event id: billing_alerts is unique on
      // (event_id, kind)), and the event is still released for Stripe's retry.
      const failedKind = event.type === 'charge.refunded' ? 'refund_handling_failed'
        : event.type.startsWith('charge.dispute.') ? 'dispute_handling_failed' : null;
      if (failedKind) {
        const o = event.data.object;
        await recordAlert(deps, event.id, { kind: failedKind, details: {
          error: err instanceof Error ? err.message : String(err),
          event_type: event.type,
          charge: event.type === 'charge.refunded' ? idOf(o.id) : idOf(o.charge),
          dispute: event.type === 'charge.refunded' ? null : idOf(o.id),
          payment_intent: idOf(o.payment_intent),
          customer: idOf(o.customer),
        } });
      }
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
    case 'charge.dispute.updated': {
      // Acted on only when an inquiry (warning_*) became a real dispute that blocks
      // (needs_response, under_review, lost): then it is handled as a new dispute.
      // Every other update (a dispute moving between real statuses, won, closed) is a no-op.
      const prev = str(event.data.previous_attributes?.status);
      const status = str(o.status);
      if (!prev || !prev.startsWith('warning_') || !status || INQUIRY_STATUSES.has(status) || !disputeBlocks(status)) return;
      return onDispute(o, ctx);
    }
    case 'charge.dispute.created':
      // awaited here so this frame stays in the error's stack trace
      return await onDispute(o, ctx);
  }
}

/** A dispute (charge.dispute.created, or an inquiry escalated by charge.dispute.updated). */
async function onDispute(o: Record<string, unknown>, ctx: Ctx): Promise<void> {
  // clover dispute: charge, payment_intent. The charge is retrieved through the
  // pinned API version (2023-10-16), whose charge still carries `invoice`.
  const chargeId = idOf(o.charge);
  // An inquiry (warning_*) is a question from the card issuer, not a dispute:
  // alert only, nothing is revoked or canceled.
  const status = str(o.status);
  if (status && INQUIRY_STATUSES.has(status)) {
    return raiseAlert('dispute_inquiry', {
      dispute: idOf(o.id), charge: chargeId, payment_intent: idOf(o.payment_intent), status,
    }, ctx);
  }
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
export { CANCEL_AT_APPLIED };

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
export { ENDS_WITH_PERIOD };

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

/**
 * Cancels the customer's open subscriptions now. With `createdBefore` (refund / dispute
 * paths: the event's created time), a subscription created after it is left alone and
 * an alert note is recorded instead: it was bought after the refund or dispute (e.g.
 * while the event was being retried) and is not part of it.
 */
async function cancelOpenSubscriptionsNow(customerId: string | null, ctx: Ctx, createdBefore: number | null = null): Promise<void> {
  if (!customerId) return;
  const subs = await ctx.deps.stripe.listSubscriptions(customerId);
  for (const s of subs) {
    if (!OPEN_STATUSES.has(s.status)) continue;
    if (createdBefore !== null && s.created > createdBefore) {
      ctx.notes.push({ kind: 'subscription_newer_than_event', details: { subscription: s.id, customer: customerId, event_created: createdBefore } });
      continue;
    }
    await ctx.deps.stripe.cancelSubscriptionNow(s.id);
  }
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
    const charge = await checkCharge(checkoutPayment(o, session), session.amount_total ?? 0, ctx);
    const live = await writeGrantForCharge(profile.id, {
      level: 'complet', source: 'lifetime', starts_at: new Date(now.getTime()), ends_at: null,
      amount_cents: session.amount_total && session.amount_total > 0 ? session.amount_total : 0,
      stripe_ref: paymentRef(session),
    }, charge, ctx);
    if (!live) {
      await resetProfileUnlessLifetime(profile.id, await deps.db.listGrants(profile.id), ctx);
      return;
    }
    await cancelOpenSubscriptionsNow(customerId, ctx);
    await rewardReferral(profile.id, paymentRef(session), session.amount_total ?? 0, charge, ctx);
    return;
  }

  // Checkout no longer sells upgrade_pass (400 offer_not_sold); this branch stays for
  // sessions created before that and still in flight.
  if (offer === 'upgrade_pass') {
    const ref = paymentRef(session);
    const amount = session.amount_total ?? 0;
    // Refunded or disputed before this event: convert nothing.
    const charge = await checkCharge(checkoutPayment(o, session), amount, ctx);
    if (charge.blocked) {
      ctx.notes.push({ kind: `upgrade_charge_${charge.blocked}`, details: { session: session.id, profile: profile.id, payment_intent: charge.paymentIntentId } });
      return;
    }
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
  const charge = await checkCharge(checkoutPayment(o, session), g.amount_cents, ctx);
  // Refunded or disputed before this event: the grant is written already revoked; no
  // subscription change, no referral reward; the profile is reset as for a matched one.
  if (!await writeGrantForCharge(profile.id, g, charge, ctx)) {
    await resetProfileUnlessLifetime(profile.id, await deps.db.listGrants(profile.id), ctx);
    return;
  }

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
  await rewardReferral(profile.id, g.stripe_ref, g.amount_cents, charge, ctx);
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
  // 0 € invoices that must not give access:
  // - billing_reason 'subscription_update': Stripe issues one at once for a trial_end
  //   change (a referral push or its revert); the access for those days comes from our
  //   own grants. (0 € 'subscription_create' trial invoices are unaffected.)
  // - the subscription is canceled;
  // - the invoice of a referral push (live marker or the tombstone of a revert) when its
  //   billing_reason is missing or another one, see isPushTrialInvoice. A 0 €
  //   'subscription_cycle' renewal (coupon, credit balance) always grants.
  if (g.amount_cents === 0) {
    const zero = (kind: string): void => {
      ctx.notes.push({ kind, details: { profile: profile.id, invoice: idOf(o.id), subscription: subId } });
    };
    const period = invoiceSubscriptionLine(invoice, deps.priceMap)?.line.period;
    if (str(o.billing_reason) === 'subscription_update') return zero('zero_invoice_subscription_update');
    if (s.status === 'canceled') return zero('zero_invoice_canceled_subscription');
    if (typeof period?.start === 'number' && typeof period?.end === 'number' && isPushTrialInvoice(s.metadata, {
      start: new Date(period.start * 1000), end: new Date(period.end * 1000),
      created: typeof o.created === 'number' ? o.created : null, billingReason: str(o.billing_reason),
    }, s.cancel_at)) {
      return zero('zero_invoice_in_referral_push');
    }
  }
  const paidAt = (o.status_transitions as { paid_at?: unknown } | undefined)?.paid_at;
  const charge = await checkCharge({
    paidAt: typeof paidAt === 'number' ? paidAt : null, paymentIntentId: idOf(o.payment_intent), invoiceId: invoice.id,
  }, g.amount_cents, ctx);
  // Refunded or disputed before this event: the grant is written already revoked, and,
  // as for a matched refund / dispute, the subscription is canceled now and the profile reset.
  if (!await writeGrantForCharge(profile.id, g, charge, ctx)) {
    if (g.source === 'legacy') {
      const backfill = grants.find((x) => x.stripe_ref === `legacy-sub-${profile.id}`);
      if (backfill) await revokeGrant(backfill, ctx);
    }
    if (OPEN_STATUSES.has(s.status)) await deps.stripe.cancelSubscriptionNow(s.id);
    await resetProfileUnlessLifetime(profile.id, await deps.db.listGrants(profile.id), ctx);
    return;
  }
  if (g.source === 'legacy') {
    const backfill = grants.find((x) => x.stripe_ref === `legacy-sub-${profile.id}`);
    if (backfill) await revokeGrant(backfill, ctx);
  }
  // amount_paid: what was charged after discounts (0 for a trial).
  await rewardReferral(profile.id, invoice.id, g.amount_cents, charge, ctx);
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
 * - Nothing matched at all (no grant for this payment, e.g. a charge from before the
 *   ledger): alert only. No grant is revoked, no subscription canceled and the profile
 *   is left as is; a billing_alerts row ('refund_no_matching_grant' /
 *   'dispute_no_matching_grant'), one structured log line, and an email to
 *   BILLING_ALERT_EMAIL when that is set (best effort). A human decides what to do.
 * - Matched: then open subscriptions are canceled now (the charge's customer, else the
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
  // A legacy subscription period written by legacy_sync carries
  // `legacy-period-<subscription>-<period start>`, not the invoice id: whenever the
  // invoice is known, also match it through the invoice's subscription and its
  // subscription-line period start (the invoice grant and that row can both exist).
  if (invoiceId) {
    const per = await deps.stripe.getInvoiceSubscriptionPeriod(invoiceId);
    if (per) plan = refundPlan(all, paymentIntentId, invoiceId, [`legacy-period-${per.subscriptionId}-${per.periodStart}`]);
  }
  const info = { ...details, profile: profile.id, payment_intent: paymentIntentId, invoice: invoiceId };
  const unmatchedKind = what === 'refund' ? 'refund_no_matching_grant' : 'dispute_no_matching_grant';
  if (plan.matched.length === 0) {
    await raiseAlert(unmatchedKind, info, ctx);
    return;
  }
  const revokedKind = what === 'refund' ? 'access_revoked_refund' : 'access_revoked_dispute';
  const revoke = plan.revoke;

  // The refunder's own grants first, then their subscriptions: whatever fails later
  // (the referral step talks to Stripe for two people), this payment's access is gone.
  for (const r of plan.restore) {
    await deps.db.updateGrant(r.id, r.unrevoke ? { revoked_at: null } : { ends_at: r.ends_at });
  }
  for (const id of revoke) await deps.db.updateGrant(id, { revoked_at: new Date(now.getTime()) });
  await cancelOpenSubscriptionsNow(customerId ?? profile.stripe_customer_id, ctx, ctx.eventCreated);
  // Reset now too, so a failure in the referral step below can't leave the profile on
  // its legacy tier; the final reset after it stays (the referral step revokes more).
  // A legacy-sub backfill deliberately survives a refund or dispute of an unrelated pass:
  // that legacy period was paid; legacy_sync or the next invoice.paid replaces it.
  await resetProfileUnlessLifetime(profile.id, await deps.db.listGrants(profile.id), ctx);

  // Then the referral reward this payment earned (if any), for both people. The
  // refunder's subscription is no longer open, so their side takes the plain revoke.
  const known = [paymentIntentId, invoiceId].filter((r): r is string => !!r);
  const rewarded = known.length > 0 ? await deps.db.findReferralByRewardRef(known) : null;
  const referralRevoked = rewarded ? await revokeReferralReward(rewarded, ctx) : [];

  await resetProfileUnlessLifetime(profile.id, await deps.db.listGrants(profile.id), ctx);
  ctx.notes.push({
    kind: revokedKind,
    details: {
      ...info, revoked: revoke, restored: plan.restore.map((r) => r.id), previous_tier: profile.subscription_tier,
      referral_revoked: referralRevoked,
    },
  });
}

// ── referral reward ─────────────────────────────────────────────
/** A paying event's charge: when it was paid (unix seconds, null = unknown), how to look it up, and its state. */
interface ChargeInfo {
  paidAt: number | null;
  paymentIntentId: string | null;
  invoiceId: string | null;
  /** Set by checkCharge: the charge was fully refunded or disputed before this event. */
  blocked?: 'refunded' | 'disputed' | null;
}

/**
 * Reads the charge's state from Stripe (amount > 0 only): a refund or dispute event
 * may be processed before the paying event, when no grant exists yet to revoke.
 * A partial refund does not block (it only alerts, as before).
 */
async function checkCharge(charge: ChargeInfo, amountCents: number, ctx: Ctx): Promise<ChargeInfo> {
  if (!(amountCents > 0) || (!charge.paymentIntentId && !charge.invoiceId)) return { ...charge, blocked: null };
  const st = await ctx.deps.stripe.chargeState({ paymentIntentId: charge.paymentIntentId, invoiceId: charge.invoiceId });
  return { ...charge, blocked: disputeBlocks(st.disputeStatus) ? 'disputed' : st.refunded ? 'refunded' : null };
}

/**
 * Writes the charge's grant; when the charge is already refunded or disputed, writes it
 * already revoked (same stripe_ref, so replays stay idempotent) and writes the alert row
 * at once (insertAlert; a failure there fails the event for retry).
 * Returns true when the grant was written live.
 */
async function writeGrantForCharge(userId: string, g: NewGrant, charge: ChargeInfo, ctx: Ctx): Promise<boolean> {
  if (!charge.blocked) {
    await writeGrant(userId, g, ctx);
    return true;
  }
  await ctx.deps.db.insertGrant({ user_id: userId, ...g, revoked_at: new Date(ctx.now.getTime()) });
  // Written now, not with the event's notes at the end: the caller then cancels the
  // subscription and resets the profile, and if that fails (500, retried) the row is
  // already there. billing_alerts is unique on (event_id, kind), so a retry adds none.
  await ctx.deps.db.insertAlert(ctx.eventId, `charge_${charge.blocked}_before_grant`, {
    profile: userId, stripe_ref: g.stripe_ref, payment_intent: charge.paymentIntentId, invoice: charge.invoiceId,
  });
  return false;
}

/** A payment checkout's charge: paid when the session was created (checkout.session.created). */
function checkoutPayment(o: Record<string, unknown>, session: CheckoutSessionLite): ChargeInfo {
  return { paidAt: typeof o.created === 'number' ? o.created : null, paymentIntentId: idOf(session.payment_intent), invoiceId: null };
}

/**
 * The referred user's first qualifying charge (rewardRef: the invoice id, or the
 * checkout's payment_intent; amountCents: what was charged after discounts) → one
 * complet month for them and for their referrer (referralRewardPlan: minimum amount,
 * cap, lifetime owners, users who paid before the link).
 * Called after the charge's own grant is written. A subscription checkout is rewarded
 * through its invoice.paid only. Nothing is given, and the link stays open for a
 * later qualifying charge, when:
 * - the charge is under MIN_REFERRAL_PAYMENT_CENTS;
 * - it was paid before the link was made (invoice status_transitions.paid_at, or the
 *   checkout session's created; unknown = not before);
 * - Stripe already reports it fully refunded or disputed (that event came first).
 *
 * Order (crash and refund safety):
 * 1. claim the link for this charge (reward_ref); a link claimed by another charge
 *    (still in flight or done) stops here;
 * 2. give each person their reward (giveReward: grant, or a push of their renewing
 *    complet monthly); every step is idempotent, so a crash-retry redoes nothing twice;
 * 3. mark the link 'converted' (only while 'linked' and claimed by this charge).
 * A refund or dispute of the charge finds the link by reward_ref from step 1 on and
 * closes it ('converted') before taking the reward back, so a later retry stops at
 * step 1. If the link was closed between steps 2 and 3, step 3 fails and this run
 * takes back what it gave.
 *
 * Revocation: a full refund or a dispute of the rewarding charge takes the reward
 * back and closes the link (see revokeReferralReward). Partial refunds are handled
 * by the partial_refund alert.
 */
async function rewardReferral(userId: string, rewardRef: string, amountCents: number, charge: ChargeInfo, ctx: Ctx): Promise<void> {
  const { deps, now } = ctx;
  if (!(amountCents >= MIN_REFERRAL_PAYMENT_CENTS)) return;
  const referral = await deps.db.getReferralForReferred(userId);
  if (!referral || referral.status !== 'linked') return;
  if (referral.reward_ref !== null && referral.reward_ref !== rewardRef) return;
  if (charge.paidAt !== null && charge.paidAt * 1000 < referral.created_at.getTime()) return;
  const referredGrants = await deps.db.listGrants(userId);
  const referred = await deps.db.getProfile(userId);
  const referrerGrants = await deps.db.listGrants(referral.referrer_user_id);
  const referrer = await deps.db.getProfile(referral.referrer_user_id);
  const plan = referralRewardPlan({
    referral,
    referredGrants,
    referrerGrants,
    referrerConverted: await deps.db.listConvertedReferralsAsReferrer(referral.referrer_user_id),
    referredLifetime: isLifetimeOwner(referred?.subscription_tier ?? null, referredGrants),
    referrerLifetime: isLifetimeOwner(referrer?.subscription_tier ?? null, referrerGrants),
    rewardRef,
    now,
  });
  if (plan.skip) return;
  if (charge.blocked) return; // refunded or disputed before this event (see checkCharge)
  if (!await deps.db.claimReferralReward(referral.id, rewardRef)) return;

  for (const row of plan.grants) {
    const role: ReferralRole = row.user_id === referral.referred_user_id ? 'referred' : 'referrer';
    await giveReward(referral, role, row, role === 'referred' ? referred : referrer, ctx);
  }
  if (!await deps.db.markReferralConverted(referral.id, rewardRef, new Date(now.getTime()))) {
    // The link was closed meanwhile (a refund or dispute of this charge): take back what was given.
    const current = await deps.db.getReferralForReferred(userId);
    if (current) await revokeReferralReward(current, ctx);
  }
}

/**
 * One person's reward (see referralPushDecision). Checked first, so a retry never
 * gives a second, different reward:
 * - this referral's push marker on one of their subscriptions (a push made by an
 *   earlier run) → finish it: record it on the row and write its pushed-month grant;
 * - otherwise their reward grant (referralGrantRef, live or revoked) already exists →
 *   nothing (even if they have started a monthly since).
 * Then:
 * - push: the push is recorded on the referral row first (intent: sub, from, to), then
 *   one Stripe update moves the next billing date one calendar month later (trial_end,
 *   no proration) and stores the marker pushMarkerValue(from, to, now). A grant covering
 *   the pushed month (from → to) keeps access computed from the ledger: Stripe bills
 *   nothing for that month.
 * - nothing: no eligible subscription and an exam-date cancel_at at or before the
 *   period end (no next payment).
 * - grant: the stacked grant from referralRewardPlan.
 */
async function giveReward(referral: ReferralLite, role: ReferralRole, row: GrantRow, profile: ProfileRow | null, ctx: Ctx): Promise<void> {
  const { deps, now } = ctx;
  const customerId = profile?.stripe_customer_id ?? null;
  const subs = customerId ? await deps.stripe.listSubscriptions(customerId) : [];
  const d = referralPushDecision(subs, deps.priceMap, referral.id);
  const pushedGrant = (from: number, to: number): GrantRow => ({ ...row, starts_at: new Date(from * 1000), ends_at: new Date(to * 1000) });
  if (d.kind === 'push' && d.already) {
    await deps.db.recordReferralPush(referral.id, role, d.subscriptionId, new Date(d.from * 1000), new Date(d.trialEnd * 1000));
    await deps.db.insertGrant(pushedGrant(d.from, d.trialEnd));
    return;
  }
  const grants = await deps.db.listGrants(row.user_id);
  if (grants.some((g) => g.stripe_ref === row.stripe_ref)) return;
  if (d.kind === 'nothing') return;
  if (d.kind === 'grant') {
    await deps.db.insertGrant(row);
    return;
  }
  await deps.db.recordReferralPush(referral.id, role, d.subscriptionId, new Date(d.from * 1000), new Date(d.trialEnd * 1000));
  await deps.stripe.updateSubscription(d.subscriptionId, {
    trial_end: d.trialEnd, proration_behavior: 'none',
    metadata: { [referralPushKey(referral.id)]: pushMarkerValue(d.from, d.trialEnd, Math.floor(now.getTime() / 1000)) },
  });
  await deps.db.insertGrant(pushedGrant(d.from, d.trialEnd));
}

/**
 * Takes back the reward of a referral whose charge was refunded or disputed (the
 * link was found by reward_ref, or this run's own conversion was refused):
 * - closes the link first ('converted', if still 'linked' and claimed by that charge),
 *   so a retry of the paying event gives nothing again;
 * - per person, looks for this referral's push marker on their subscriptions (their
 *   customer's list, plus the one recorded on the row); the marker, not the row,
 *   proves a push happened:
 *   - no marker (plain grant, or a push intent whose Stripe call never applied): their
 *     reward grant is revoked (never deleted);
 *   - marker, and the pushed month has not started and moving back stays in the
 *     future: the billing date moves back by exactly this push's length (to − from),
 *     relative to the subscription's current trial_end / period end, so later pushes
 *     stacked on top keep their month: their markers and grants move back by the same
 *     length. The marker is cleared, the reward grant revoked, and any 0 € monthly grant
 *     from the invoice Stripe issues for the trial_end change (created at or after the
 *     push, ending at or before `to` + 60 s; its period starts at the push time, not at
 *     `from`) is revoked too;
 *   - marker, and the pushed month has started (now at or after from), or moving back
 *     would land at or before now: the month is kept (grant and push untouched) and a
 *     'referral_push_consumed' note is recorded;
 *   - marker on a subscription no longer open: nothing to move back; the grant is revoked.
 * - the row's push columns are cleared, except for a kept (consumed) push. Columns of
 *   other referrals whose push was moved back are left as they were (the markers are
 *   the reference).
 * Returns the ids of the grants revoked here.
 */
async function revokeReferralReward(
  referral: ReferralLite,
  ctx: Ctx,
  known?: { userId: string; grants: ExistingGrant[] },
): Promise<string[]> {
  const { deps, now } = ctx;
  if (referral.status === 'linked' && referral.reward_ref) {
    await deps.db.markReferralConverted(referral.id, referral.reward_ref, new Date(now.getTime()));
  }
  const nowSec = now.getTime() / 1000;
  const revoked: string[] = [];
  const revoke = async (g: ExistingGrant) => {
    if (g.revoked_at !== null || revoked.includes(g.id)) return;
    await revokeGrant(g, ctx);
    revoked.push(g.id);
  };
  const people: [ReferralRole, string, string | null][] = [
    ['referred', referral.referred_user_id, referral.referred_push_sub],
    ['referrer', referral.referrer_user_id, referral.referrer_push_sub],
  ];
  for (const [role, userId, rowSub] of people) {
    const grants = known && userId === known.userId ? known.grants : await deps.db.listGrants(userId);
    const profile = await deps.db.getProfile(userId);
    const subs = profile?.stripe_customer_id ? await deps.stripe.listSubscriptions(profile.stripe_customer_id) : [];
    if (rowSub && !subs.some((s) => s.id === rowSub)) {
      const s = await deps.stripe.getSubscription(rowSub);
      if (s) subs.push(s);
    }
    const pushed = subs.find((s) => findPushMarker(s.metadata, referral.id) !== null);
    let kept = false;
    if (pushed) {
      const m = findPushMarker(pushed.metadata, referral.id)!;
      const open = OPEN_STATUSES.has(pushed.status);
      const len = m.to - m.from;
      const end = pushed.trial_end ?? pushed.current_period_end;
      const target = typeof end === 'number' ? end - len : null;
      if (open && (nowSec >= m.from || target === null || target <= nowSec)) {
        kept = true;
        ctx.notes.push({ kind: 'referral_push_consumed', details: {
          referral: referral.id, role, subscription: pushed.id, from: new Date(m.from * 1000).toISOString(),
        } });
      } else {
        // Open subscription: revert the push. Not open (e.g. canceled just now by this
        // refund): nothing to move in Stripe; the DB cleanup below still runs.
        // 0 € grant from the push's own invoice: an invoice of this subscription, created at
        // or after the push, starting no earlier than the push (−60 s), ending at `to` or at
        // the cancel_at Stripe cut the period to (±60 s). The invoice list is read BEFORE the
        // Stripe update, so a failure here leaves the marker live and a retry redoes it all.
        const zeroToRevoke: ExistingGrant[] = [];
        const zero = grants.filter((g) => g.source === 'monthly' && (g.amount_cents ?? 0) === 0 && g.revoked_at === null);
        if (zero.length > 0) {
          const ids = new Set(await deps.stripe.listInvoiceIds(pushed.id));
          const near = (t: number, ref: number) => Math.abs(t / 1000 - ref) <= 60;
          const cut = typeof pushed.cancel_at === 'number' && pushed.cancel_at < m.to ? pushed.cancel_at : null;
          for (const g of zero) {
            if (g.stripe_ref === null || !ids.has(g.stripe_ref) || !g.created_at || g.created_at.getTime() < m.at * 1000) continue;
            if (g.starts_at.getTime() < (m.at - 60) * 1000 || g.ends_at === null) continue;
            if (near(g.ends_at.getTime(), m.to) || (cut !== null && near(g.ends_at.getTime(), cut))) zeroToRevoke.push(g);
          }
        }
        // Retry-safe order: every DB step first, the Stripe update last. Until that update
        // the live markers are unchanged, so a rerun after any failure recomputes the same
        // absolute dates and every DB step is a no-op the second time.
        const stacked = open ? pushMarkerEntries(pushed.metadata).filter((o) => o.key !== m.key && o.from >= m.to) : [];
        for (const o of stacked) {
          const g = grants.find((x) => x.revoked_at === null && x.stripe_ref === referralGrantRef(o.referralId, userId));
          if (g) await deps.db.updateGrant(g.id, { starts_at: new Date((o.from - len) * 1000), ends_at: new Date((o.to - len) * 1000) });
        }
        for (const g of zeroToRevoke) await revoke(g);
        for (const g of grants) if (g.stripe_ref === referralGrantRef(referral.id, userId)) await revoke(g);
        if (open && target !== null) {
          // The marker becomes a tombstone (not removed), so the push's 0 € invoice is still
          // recognised if it arrives after this revert; the stacked markers move back by `len`.
          const metadata: Record<string, string> = { [m.key]: pushTombstoneValue(m.from, m.to, m.at) };
          for (const o of stacked) metadata[o.key] = pushMarkerValue(o.from - len, o.to - len, o.at);
          await deps.stripe.updateSubscription(pushed.id, { trial_end: target, proration_behavior: 'none', metadata });
        }
      }
    }
    if (!kept) {
      for (const g of grants) if (g.stripe_ref === referralGrantRef(referral.id, userId)) await revoke(g);
      if (rowSub) await deps.db.clearReferralPush(referral.id, role);
    }
  }
  return revoked;
}

/**
 * Resets the c1 profile columns (so the legacy lifetime guard in checkout can't block a
 * re-purchase) only when the user holds NO live grant (not revoked, not ended) among
 * `grants`: until then clients still gate on subscription_tier. A live lifetime grant
 * is a live grant, so lifetime owners are never reset.
 */
async function resetProfileUnlessLifetime(profileId: string, grants: ExistingGrant[], ctx: Ctx): Promise<void> {
  // The 35-day legacy-sub backfill is a placeholder, not paid access: it does not count.
  if (liveGrants(grants, ctx.now).some((g) => !isLegacyBackfill(g))) return;
  await ctx.deps.db.updateProfile(profileId, { subscription_tier: 'free', is_subscribed: false, stripe_subscription_id: null });
}

/**
 * A billing event a human must look at, nothing changed (a refund or dispute that
 * matches no grant, a dispute inquiry). The billing_alerts row is written with the
 * event's other notes once it succeeds; the log line carries ids only; the email
 * (BILLING_ALERT_EMAIL) never fails the event.
 */
async function raiseAlert(kind: string, info: Record<string, unknown>, ctx: Ctx): Promise<void> {
  const { deps } = ctx;
  ctx.notes.push({ kind, details: info });
  const ids = {
    profile: info.profile ?? null, charge: info.charge ?? null, dispute: info.dispute ?? undefined,
    payment_intent: info.payment_intent ?? null, invoice: info.invoice ?? null, status: info.status ?? undefined,
  };
  (deps.log ?? (() => {}))(JSON.stringify({ type: 'billing_alert', kind, event: ctx.eventId, ...ids }));
  if (deps.alertEmail) {
    try {
      await deps.sendEmail('billing_alert', { email: deps.alertEmail, firstName: '', tier: '', details: { kind, event: ctx.eventId, ...ids } });
    } catch (e) {
      (deps.log ?? (() => {}))(`billing_alert email failed: ${String(e)}`);
    }
  }
}

async function safeEmail(ctx: Ctx, type: string, p: ProfileRow, tier: string): Promise<void> {
  try {
    await ctx.deps.sendEmail(type, { email: p.email!, firstName: p.display_name ?? '', tier });
  } catch (e) {
    (ctx.deps.log ?? (() => {}))(`email ${type} failed: ${String(e)}`);
  }
}
