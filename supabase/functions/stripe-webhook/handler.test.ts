import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG, type SubscriptionLite } from './billing.ts';
import { handleStripeEvent, type WebhookDeps, type ProfileRow, type StripeEventLite } from './handler.ts';

// ── In-memory fakes ──────────────────────────────────────────────
interface World {
  profiles: ProfileRow[];
  processed: Set<string>;
  alerts: { eventId: string; kind: string }[];
  emails: { type: string; email: string }[];
  subs: Record<string, SubscriptionLite[]>;
  lineItems: Record<string, { priceId: string | null; productId: string | null }[]>;
  customerMeta: Record<string, { email: string | null; userId: string | null }>;
  charges: Record<string, { customerId: string | null; refunded: boolean }>;
  canceled: string[];
  failUpdate: boolean;
}

function world(partial: Partial<World> = {}): World {
  return {
    profiles: [], processed: new Set(), alerts: [], emails: [], subs: {}, lineItems: {},
    customerMeta: {}, charges: {}, canceled: [], failUpdate: false, ...partial,
  };
}

function deps(w: World): WebhookDeps {
  return {
    config: CFG,
    db: {
      claimEvent: async (id) => {
        if (w.processed.has(id)) return false;
        w.processed.add(id);
        return true;
      },
      releaseEvent: async (id) => { w.processed.delete(id); },
      getProfile: async (id) => w.profiles.find((p) => p.id === id) ?? null,
      findProfilesByCustomer: async (c) => w.profiles.filter((p) => p.stripe_customer_id === c),
      findProfilesByEmail: async (e) => w.profiles.filter((p) => (p.email ?? '').toLowerCase() === e),
      updateProfile: async (id, patch) => {
        if (w.failUpdate) throw new Error('db down');
        const p = w.profiles.find((x) => x.id === id);
        if (!p) throw new Error('no row updated');
        Object.assign(p, patch);
      },
      insertAlert: async (eventId, kind) => { w.alerts.push({ eventId, kind }); },
    },
    stripe: {
      listSubscriptions: async (c) => w.subs[c] ?? [],
      listCheckoutLineItems: async (s) => w.lineItems[s] ?? [],
      getCustomer: async (c) => w.customerMeta[c] ?? null,
      getCharge: async (id) => w.charges[id] ?? null,
      cancelSubscriptionNow: async (id) => {
        w.canceled.push(id);
        for (const list of Object.values(w.subs)) for (const s of list) if (s.id === id) s.status = 'canceled';
      },
    },
    sendEmail: async (type, data) => { w.emails.push({ type, email: data.email }); },
  };
}

const profile = (id: string, extra: Partial<ProfileRow> = {}): ProfileRow => ({
  id, email: `${id}@ex.fr`, display_name: id, subscription_tier: 'free', is_subscribed: false,
  stripe_customer_id: null, stripe_subscription_id: null, ...extra,
});
const evt = (id: string, type: string, object: Record<string, unknown>): StripeEventLite => ({ id, type, data: { object } });
const sub = (id: string, status: string, productId: string | null): SubscriptionLite => ({ id, status, productId, created: 1 });

// ── checkout.session.completed ───────────────────────────────────
Deno.test('subscription checkout with a trial grants the plan computed from Stripe', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_1: [sub('sub_1', 'trialing', CFG.premiumProductId)] } });
  const r = await handleStripeEvent(evt('evt_1', 'checkout.session.completed', {
    id: 'cs_1', mode: 'subscription', payment_status: 'no_payment_required', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 200);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed, w.profiles[0].stripe_customer_id, w.profiles[0].stripe_subscription_id],
    ['premium', true, 'cus_1', 'sub_1']);
});

Deno.test('unpaid checkout grants nothing and is not an error', async () => {
  const w = world({ profiles: [profile('u1')] });
  const r = await handleStripeEvent(evt('evt_2', 'checkout.session.completed', {
    id: 'cs_2', mode: 'payment', payment_status: 'unpaid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 200);
  is(w.profiles[0].subscription_tier, 'free');
});

Deno.test('lifetime purchase grants lifetime and cancels open subscriptions', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' })],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] },
    lineItems: { cs_3: [{ priceId: CFG.lifetimePriceId, productId: CFG.lifetimeProductId }] },
  });
  const r = await handleStripeEvent(evt('evt_3', 'checkout.session.completed', {
    id: 'cs_3', mode: 'payment', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 200);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed, w.profiles[0].stripe_subscription_id], ['lifetime', true, null]);
  eq(w.canceled, ['sub_1']);
});

Deno.test('one-time payment that is not the lifetime product → alert + 500, nothing granted', async () => {
  const w = world({ profiles: [profile('u1')], lineItems: { cs_4: [{ priceId: 'price_x', productId: 'prod_x' }] } });
  const r = await handleStripeEvent(evt('evt_4', 'checkout.session.completed', {
    id: 'cs_4', mode: 'payment', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 500);
  is(w.profiles[0].subscription_tier, 'free');
  eq(w.alerts.map((a) => a.kind), ['lifetime_product_mismatch']);
  is(w.processed.has('evt_4'), false, 'event released so Stripe retries');
});

Deno.test('unknown subscription product → no standard grant, alert + 500', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_1: [sub('sub_1', 'active', 'prod_mystery')] } });
  const r = await handleStripeEvent(evt('evt_5', 'checkout.session.completed', {
    id: 'cs_5', mode: 'subscription', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 500);
  is(w.profiles[0].subscription_tier, 'free');
  eq(w.alerts.map((a) => a.kind), ['unknown_product']);
});

Deno.test('a DB write failure returns 500 and releases the event for retry', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] }, failUpdate: true });
  const r = await handleStripeEvent(evt('evt_6', 'checkout.session.completed', {
    id: 'cs_6', mode: 'subscription', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 500);
  is(w.processed.has('evt_6'), false);
});

Deno.test('duplicate event ids are processed once', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] } });
  const e = evt('evt_7', 'checkout.session.completed', {
    id: 'cs_7', mode: 'subscription', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  });
  is((await handleStripeEvent(e, deps(w))).status, 200);
  w.profiles[0].subscription_tier = 'free'; // if reprocessed it would flip back to standard
  const again = await handleStripeEvent(e, deps(w));
  is(again.status, 200);
  is(again.body, 'duplicate');
  is(w.profiles[0].subscription_tier, 'free');
});

// ── user resolution ─────────────────────────────────────────────
Deno.test('email fallback is case-insensitive and backfills the customer id', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'Ana@Example.fr' })],
    customerMeta: { cus_9: { email: 'ANA@example.FR', userId: null } },
    subs: { cus_9: [sub('sub_9', 'active', CFG.standardProductId)] },
  });
  const r = await handleStripeEvent(evt('evt_8', 'customer.subscription.updated', { id: 'sub_9', customer: 'cus_9' }), deps(w));
  is(r.status, 200);
  eq([w.profiles[0].stripe_customer_id, w.profiles[0].subscription_tier], ['cus_9', 'standard']);
});

Deno.test('ambiguous email match → alert + 500, never a silent 200', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'x@ex.fr' }), profile('u2', { email: 'X@ex.fr' })],
    customerMeta: { cus_9: { email: 'x@ex.fr', userId: null } },
  });
  const r = await handleStripeEvent(evt('evt_9', 'customer.subscription.updated', { id: 'sub_9', customer: 'cus_9' }), deps(w));
  is(r.status, 500);
  eq(w.alerts.map((a) => a.kind), ['unresolved_customer']);
});

Deno.test('customer metadata supabase_user_id resolves the user before email', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'same@ex.fr' }), profile('u2', { email: 'same@ex.fr' })],
    customerMeta: { cus_2: { email: 'same@ex.fr', userId: 'u2' } },
    subs: { cus_2: [sub('sub_2', 'active', CFG.premiumProductId)] },
  });
  const r = await handleStripeEvent(evt('evt_10', 'customer.subscription.created', { id: 'sub_2', customer: 'cus_2' }), deps(w));
  is(r.status, 200);
  eq([w.profiles[0].subscription_tier, w.profiles[1].subscription_tier], ['free', 'premium']);
});

// ── subscription lifecycle ──────────────────────────────────────
Deno.test('past_due keeps access; deletion of the last subscription cuts it and emails', async () => {
  const p = profile('u1', { subscription_tier: 'standard', is_subscribed: true, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'past_due', CFG.standardProductId)] } });
  is((await handleStripeEvent(evt('e1', 'customer.subscription.updated', { id: 'sub_1', customer: 'cus_1' }), deps(w))).status, 200);
  is(p.subscription_tier, 'standard');
  is((await handleStripeEvent(evt('e2', 'invoice.payment_failed', { customer: 'cus_1' }), deps(w))).status, 200);
  is(p.subscription_tier, 'standard', 'failed payment does not cut access');
  eq(w.emails.map((m) => m.type), ['payment_failed']);
  w.subs.cus_1[0].status = 'canceled';
  is((await handleStripeEvent(evt('e3', 'customer.subscription.deleted', { id: 'sub_1', customer: 'cus_1' }), deps(w))).status, 200);
  eq([p.subscription_tier, p.is_subscribed, p.stripe_subscription_id], ['free', false, null]);
  eq(w.emails.map((m) => m.type), ['payment_failed', 'subscription_cancelled']);
});

Deno.test('deleting an old subscription does not downgrade a user who still has another', async () => {
  const p = profile('u1', { subscription_tier: 'premium', is_subscribed: true, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_new' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_old', 'canceled', CFG.standardProductId), sub('sub_new', 'active', CFG.premiumProductId)] } });
  is((await handleStripeEvent(evt('e4', 'customer.subscription.deleted', { id: 'sub_old', customer: 'cus_1' }), deps(w))).status, 200);
  eq([p.subscription_tier, p.stripe_subscription_id], ['premium', 'sub_new']);
  eq(w.emails, []);
});

Deno.test('subscription events never touch a lifetime profile', async () => {
  const p = profile('u1', { subscription_tier: 'lifetime', is_subscribed: true, stripe_customer_id: 'cus_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'canceled', CFG.standardProductId)] } });
  for (const type of ['customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed', 'invoice.paid']) {
    is((await handleStripeEvent(evt(`l-${type}`, type, { id: 'sub_1', customer: 'cus_1' }), deps(w))).status, 200, type);
  }
  is(p.subscription_tier, 'lifetime');
  eq(w.emails, []);
});

Deno.test('invoice.paid restores access after past_due', async () => {
  const p = profile('u1', { subscription_tier: 'free', stripe_customer_id: 'cus_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] } });
  is((await handleStripeEvent(evt('e5', 'invoice.paid', { customer: 'cus_1' }), deps(w))).status, 200);
  is(p.subscription_tier, 'standard');
});

// ── refunds and disputes ────────────────────────────────────────
Deno.test('full refund cuts access at once, lifetime included, and cancels open subs', async () => {
  const p = profile('u1', { subscription_tier: 'lifetime', is_subscribed: true, stripe_customer_id: 'cus_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] } });
  const r = await handleStripeEvent(evt('e6', 'charge.refunded', { id: 'ch_1', customer: 'cus_1', refunded: true }), deps(w));
  is(r.status, 200);
  eq([p.subscription_tier, p.is_subscribed, p.stripe_subscription_id], ['free', false, null]);
  eq(w.canceled, ['sub_1']);
  eq(w.alerts.map((a) => a.kind), ['access_revoked_refund']);
});

Deno.test('partial refund keeps access but raises an alert', async () => {
  const p = profile('u1', { subscription_tier: 'premium', is_subscribed: true, stripe_customer_id: 'cus_1' });
  const w = world({ profiles: [p] });
  is((await handleStripeEvent(evt('e7', 'charge.refunded', { id: 'ch_2', customer: 'cus_1', refunded: false }), deps(w))).status, 200);
  is(p.subscription_tier, 'premium');
  eq(w.alerts.map((a) => a.kind), ['partial_refund']);
});

Deno.test('dispute cuts access at once via the disputed charge', async () => {
  const p = profile('u1', { subscription_tier: 'premium', is_subscribed: true, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'active', CFG.premiumProductId)] }, charges: { ch_3: { customerId: 'cus_1', refunded: false } } });
  is((await handleStripeEvent(evt('e8', 'charge.dispute.created', { id: 'dp_1', charge: 'ch_3' }), deps(w))).status, 200);
  eq([p.subscription_tier, p.is_subscribed], ['free', false]);
  eq(w.canceled, ['sub_1']);
  eq(w.alerts.map((a) => a.kind), ['access_revoked_dispute']);
});

Deno.test('unhandled event types are acknowledged', async () => {
  const w = world();
  const r = await handleStripeEvent(evt('e9', 'customer.created', {}), deps(w));
  is(r.status, 200);
});

Deno.test('a subscription checkout never overwrites a lifetime profile', async () => {
  const p = profile('u1', { subscription_tier: 'lifetime', is_subscribed: true, stripe_customer_id: 'cus_1' });
  const w = world({ profiles: [p], subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] } });
  const r = await handleStripeEvent(evt('e10', 'checkout.session.completed', {
    id: 'cs_10', mode: 'subscription', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1',
  }), deps(w));
  is(r.status, 200);
  is(p.subscription_tier, 'lifetime');
  eq(w.alerts.map((a) => a.kind), ['lifetime_owner_subscribed']);
});
