// handler.ts — Stripe event handling with injected I/O (unit-tested by handler.test.ts).
// index.ts verifies the signature and wires the real Stripe and Supabase clients.
//
// Rules:
// - every event id is processed once (stripe_events claim; released on failure);
// - any failure → 500 so Stripe retries (alerts are written for problems that
//   need a human: unknown product, lifetime mismatch, unresolved customer);
// - access is recomputed from all of the customer's subscriptions, never from
//   one event; past_due keeps access, canceled/unpaid ends it;
// - subscription events never touch a lifetime profile;
// - a full refund or a dispute cuts access at once (lifetime included).

import {
  type BillingConfig,
  computeSubscriptionAccess,
  isCheckoutSettled,
  isLifetimePurchase,
  type LineItemLite,
  normaliseEmail,
  OPEN_STATUSES,
  type SubscriptionLite,
} from './billing.ts';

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

export interface WebhookDeps {
  config: BillingConfig;
  db: {
    /** Insert the event id; false when it was already claimed (duplicate). */
    claimEvent(eventId: string, type: string): Promise<boolean>;
    /** Remove the claim so a retry of this event is processed again. */
    releaseEvent(eventId: string): Promise<void>;
    getProfile(id: string): Promise<ProfileRow | null>;
    findProfilesByCustomer(customerId: string): Promise<ProfileRow[]>;
    /** Email is already lower-cased; must compare lower(email). */
    findProfilesByEmail(email: string): Promise<ProfileRow[]>;
    /** Must throw on error or when no row was updated. */
    updateProfile(id: string, patch: ProfilePatch): Promise<void>;
    insertAlert(eventId: string, kind: string, details: Record<string, unknown>): Promise<void>;
  };
  stripe: {
    /** Every subscription of the customer, any status. */
    listSubscriptions(customerId: string): Promise<SubscriptionLite[]>;
    listCheckoutLineItems(sessionId: string): Promise<LineItemLite[]>;
    getCustomer(customerId: string): Promise<{ email: string | null; userId: string | null } | null>;
    getCharge(chargeId: string): Promise<{ customerId: string | null; refunded: boolean } | null>;
    cancelSubscriptionNow(subscriptionId: string): Promise<void>;
  };
  /** Best effort: failures are logged, never fail the event. */
  sendEmail(type: string, data: { email: string; firstName: string; tier: string }): Promise<void>;
  log?: (msg: string) => void;
}

export interface StripeEventLite {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface HandlerResult {
  status: number;
  body: string;
}

class Alert extends Error {
  constructor(readonly kind: string, readonly details: Record<string, unknown>) {
    super(kind);
  }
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

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const idOf = (v: unknown): string | null =>
  str(v) ?? (v && typeof v === 'object' ? str((v as Record<string, unknown>).id) : null);

export async function handleStripeEvent(event: StripeEventLite, deps: WebhookDeps): Promise<HandlerResult> {
  const log = deps.log ?? (() => {});
  if (!HANDLED.has(event.type)) return { status: 200, body: 'ignored' };

  const fresh = await deps.db.claimEvent(event.id, event.type);
  if (!fresh) return { status: 200, body: 'duplicate' };

  try {
    await dispatch(event, deps);
    return { status: 200, body: 'ok' };
  } catch (err) {
    if (err instanceof AlertAfterSuccess) {
      // The event was applied; record the alert for a human and acknowledge.
      try {
        await deps.db.insertAlert(event.id, err.kind, err.details);
      } catch (e) {
        log(`failed to record alert: ${String(e)}`);
      }
      return { status: 200, body: 'ok' };
    }
    if (err instanceof Alert) {
      log(`stripe-webhook alert ${err.kind} for ${event.type} ${event.id}`);
      try {
        await deps.db.insertAlert(event.id, err.kind, err.details);
      } catch (e) {
        log(`failed to record alert: ${String(e)}`);
      }
    } else {
      log(`stripe-webhook error for ${event.type} ${event.id}: ${String(err)}`);
    }
    await deps.db.releaseEvent(event.id).catch((e) => log(`failed to release event: ${String(e)}`));
    return { status: 500, body: 'error' };
  }
}

async function dispatch(event: StripeEventLite, deps: WebhookDeps): Promise<void> {
  const o = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
      return onCheckoutCompleted(o, deps);
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'invoice.paid':
      return syncCustomer(idOf(o.customer), deps, { notifyOnLoss: event.type === 'customer.subscription.deleted' });
    case 'invoice.payment_failed':
      return onPaymentFailed(idOf(o.customer), deps);
    case 'charge.refunded': {
      const customerId = idOf(o.customer);
      if (o.refunded !== true) {
        throw new AlertAfterSuccess('partial_refund', { charge: idOf(o.id), customer: customerId });
      }
      return revokeAccess(customerId, 'access_revoked_refund', { charge: idOf(o.id) }, deps);
    }
    case 'charge.dispute.created': {
      const chargeId = idOf(o.charge);
      const charge = chargeId ? await deps.stripe.getCharge(chargeId) : null;
      return revokeAccess(charge?.customerId ?? null, 'access_revoked_dispute', { dispute: idOf(o.id), charge: chargeId }, deps);
    }
  }
}

// An informational alert that must not fail the event.
class AlertAfterSuccess extends Error {
  constructor(readonly kind: string, readonly details: Record<string, unknown>) {
    super(kind);
  }
}

// ── user resolution ─────────────────────────────────────────────
async function resolveProfile(
  customerId: string | null,
  deps: WebhookDeps,
  clientReferenceId: string | null = null,
): Promise<ProfileRow> {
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
    if (p) return backfillCustomer(p, customerId, deps);
  }
  const email = normaliseEmail(customer?.email);
  if (email) {
    const byEmail = await deps.db.findProfilesByEmail(email);
    if (byEmail.length === 1) return backfillCustomer(byEmail[0], customerId, deps);
    throw new Alert('unresolved_customer', { customer: customerId, reason: `${byEmail.length} profiles match the email` });
  }
  throw new Alert('unresolved_customer', { customer: customerId, reason: 'no metadata or email match' });
}

async function backfillCustomer(p: ProfileRow, customerId: string, deps: WebhookDeps): Promise<ProfileRow> {
  if (p.stripe_customer_id !== customerId) {
    await deps.db.updateProfile(p.id, { stripe_customer_id: customerId });
    p.stripe_customer_id = customerId;
  }
  return p;
}

// ── handlers ────────────────────────────────────────────────────
async function onCheckoutCompleted(o: Record<string, unknown>, deps: WebhookDeps): Promise<void> {
  const mode = str(o.mode);
  if (!isCheckoutSettled(mode, str(o.payment_status))) return; // async payment not settled yet: nothing to grant

  const customerId = idOf(o.customer);
  const profile = await resolveProfile(customerId, deps, str(o.client_reference_id));

  if (mode === 'payment') {
    const items = await deps.stripe.listCheckoutLineItems(String(o.id));
    if (!isLifetimePurchase(items, deps.config)) {
      throw new Alert('lifetime_product_mismatch', { session: idOf(o.id), items });
    }
    if (customerId) {
      const subs = await deps.stripe.listSubscriptions(customerId);
      for (const s of subs) if (OPEN_STATUSES.has(s.status)) await deps.stripe.cancelSubscriptionNow(s.id);
    }
    await deps.db.updateProfile(profile.id, {
      subscription_tier: 'lifetime',
      is_subscribed: true,
      stripe_customer_id: customerId ?? profile.stripe_customer_id,
      stripe_subscription_id: null,
    });
    return;
  }

  if (profile.subscription_tier === 'lifetime') {
    // Checkout refuses lifetime owners; if one still subscribed, flag it for a refund.
    throw new AlertAfterSuccess('lifetime_owner_subscribed', { profile: profile.id, session: idOf(o.id) });
  }
  if (customerId && profile.stripe_customer_id !== customerId) {
    await deps.db.updateProfile(profile.id, { stripe_customer_id: customerId });
    profile.stripe_customer_id = customerId;
  }
  await applySubscriptionAccess(profile, deps, false);
}

async function syncCustomer(customerId: string | null, deps: WebhookDeps, opts: { notifyOnLoss: boolean }): Promise<void> {
  const profile = await resolveProfile(customerId, deps);
  if (profile.subscription_tier === 'lifetime') return;
  await applySubscriptionAccess(profile, deps, opts.notifyOnLoss);
}

async function applySubscriptionAccess(profile: ProfileRow, deps: WebhookDeps, notifyOnLoss: boolean): Promise<void> {
  if (!profile.stripe_customer_id) throw new Alert('unresolved_customer', { profile: profile.id, reason: 'no customer id' });
  const subs = await deps.stripe.listSubscriptions(profile.stripe_customer_id);
  const access = computeSubscriptionAccess(subs, deps.config);
  if (access.unknownProducts.length > 0 && access.tier === 'free') {
    throw new Alert('unknown_product', { profile: profile.id, subscriptions: access.unknownProducts });
  }
  const previousTier = profile.subscription_tier ?? 'free';
  await deps.db.updateProfile(profile.id, {
    subscription_tier: access.tier,
    is_subscribed: access.tier !== 'free',
    stripe_subscription_id: access.subscriptionId,
  });
  if (notifyOnLoss && access.tier === 'free' && previousTier !== 'free' && profile.email) {
    await safeEmail(deps, 'subscription_cancelled', profile, previousTier);
  }
  if (access.unknownProducts.length > 0) {
    throw new AlertAfterSuccess('unknown_product', { profile: profile.id, subscriptions: access.unknownProducts });
  }
}

async function onPaymentFailed(customerId: string | null, deps: WebhookDeps): Promise<void> {
  const profile = await resolveProfile(customerId, deps);
  if (profile.subscription_tier === 'lifetime') return;
  // Access is kept while Stripe retries; it ends on customer.subscription.deleted
  // or when the subscription becomes unpaid/canceled (customer.subscription.updated).
  if (profile.email) await safeEmail(deps, 'payment_failed', profile, profile.subscription_tier ?? 'standard');
}

async function revokeAccess(
  customerId: string | null,
  kind: string,
  details: Record<string, unknown>,
  deps: WebhookDeps,
): Promise<void> {
  const profile = await resolveProfile(customerId, deps);
  const subs = profile.stripe_customer_id ? await deps.stripe.listSubscriptions(profile.stripe_customer_id) : [];
  for (const s of subs) if (OPEN_STATUSES.has(s.status)) await deps.stripe.cancelSubscriptionNow(s.id);
  await deps.db.updateProfile(profile.id, { subscription_tier: 'free', is_subscribed: false, stripe_subscription_id: null });
  throw new AlertAfterSuccess(kind, { ...details, profile: profile.id, previous_tier: profile.subscription_tier });
}

async function safeEmail(deps: WebhookDeps, type: string, p: ProfileRow, tier: string): Promise<void> {
  try {
    await deps.sendEmail(type, { email: p.email!, firstName: p.display_name ?? '', tier });
  } catch (e) {
    (deps.log ?? (() => {}))(`email ${type} failed: ${String(e)}`);
  }
}
