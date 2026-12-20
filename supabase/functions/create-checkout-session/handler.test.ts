import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG, type SubscriptionLite } from './billing.ts';
import { createCheckout, type CheckoutDeps, type SessionParams } from './handler.ts';

interface W {
  profile: { stripe_customer_id: string | null; display_name: string | null; subscription_tier: string | null } | null;
  customersByUser: Record<string, string>;
  created: string[];
  saved: string[];
  subs: Record<string, SubscriptionLite[]>;
  sessions: SessionParams[];
}
const w0 = (p: Partial<W> = {}): W => ({
  profile: { stripe_customer_id: null, display_name: 'Ana', subscription_tier: 'free' },
  customersByUser: {}, created: [], saved: [], subs: {}, sessions: [], ...p,
});
const deps = (w: W): CheckoutDeps => ({
  config: CFG,
  getProfile: async () => w.profile,
  saveCustomerId: async (_u, c) => { w.saved.push(c); },
  findCustomerByUserId: async (u) => w.customersByUser[u] ?? null,
  createCustomer: async () => { const id = `cus_new${w.created.length}`; w.created.push(id); return id; },
  listSubscriptions: async (c) => w.subs[c] ?? [],
  priceIdFor: async (t) => ({ standard: 'price_std', premium: 'price_prem', lifetime: CFG.lifetimePriceId }[t]),
  createSession: async (p) => { w.sessions.push(p); return 'https://checkout.stripe.test/s'; },
});
const user = { id: 'u1', email: 'ana@ex.fr' };
const sub = (id: string, status: string): SubscriptionLite => ({ id, status, productId: CFG.standardProductId, created: 1 });

Deno.test('first subscription: new customer with metadata, 3-day trial, /success URL', async () => {
  const w = w0();
  const r = await createCheckout({ user, tier: 'premium', returnUrl: 'https://gocivique.fr/settings' }, deps(w));
  eq(r, { status: 200, body: { url: 'https://checkout.stripe.test/s' } });
  eq(w.created, ['cus_new0']);
  eq(w.saved, ['cus_new0']);
  const s = w.sessions[0];
  eq([s.mode, s.priceId, s.trialDays, s.customerId, s.userId], ['subscription', 'price_prem', 3, 'cus_new0', 'u1']);
  is(s.successUrl, 'https://gocivique.fr/success?session_id={CHECKOUT_SESSION_ID}');
  is(s.cancelUrl, 'https://gocivique.fr/settings');
});

Deno.test('trial is given once per customer ever', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'free' }, subs: { cus_1: [sub('old', 'canceled')] } });
  const r = await createCheckout({ user, tier: 'standard', returnUrl: 'https://gocivique.fr' }, deps(w));
  is(r.status, 200);
  is(w.sessions[0].trialDays, 0);
  eq(w.created, []);
});

Deno.test('an open subscription blocks a second subscription checkout (409 has_subscription)', async () => {
  for (const status of ['active', 'trialing', 'past_due']) {
    const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' }, subs: { cus_1: [sub('s', status)] } });
    const r = await createCheckout({ user, tier: 'premium', returnUrl: 'https://gocivique.fr' }, deps(w));
    eq(r, { status: 409, body: { error: 'Vous avez déjà un abonnement actif.', code: 'has_subscription' } }, status);
    eq(w.sessions, []);
  }
});

Deno.test('lifetime owners cannot start any checkout (409 lifetime_owner)', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'lifetime' } });
  for (const tier of ['standard', 'premium', 'lifetime']) {
    const r = await createCheckout({ user, tier, returnUrl: 'https://gocivique.fr' }, deps(w));
    is(r.status, 409, tier);
    is((r.body as { code: string }).code, 'lifetime_owner');
  }
});

Deno.test('lifetime purchase is a one-time payment and is allowed while subscribed', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' }, subs: { cus_1: [sub('s', 'active')] } });
  const r = await createCheckout({ user, tier: 'lifetime', returnUrl: 'https://gocivique.fr' }, deps(w));
  is(r.status, 200);
  eq([w.sessions[0].mode, w.sessions[0].priceId, w.sessions[0].trialDays], ['payment', CFG.lifetimePriceId, 0]);
});

Deno.test('existing Stripe customer is reused only by metadata match, never by email', async () => {
  const w = w0({ customersByUser: { u1: 'cus_meta' } });
  await createCheckout({ user, tier: 'standard', returnUrl: 'https://gocivique.fr' }, deps(w));
  eq([w.created, w.saved, w.sessions[0].customerId], [[], ['cus_meta'], 'cus_meta']);
});

Deno.test('invalid or retired tiers are rejected (yearly is not for sale)', async () => {
  for (const tier of ['yearly', 'free', '', 'admin']) {
    const r = await createCheckout({ user, tier, returnUrl: 'https://gocivique.fr' }, deps(w0()));
    eq(r.status, 400, tier);
  }
});

Deno.test('missing price configuration is a 500, not a wrong price', async () => {
  const w = w0();
  const d = deps(w);
  d.priceIdFor = async () => null;
  const r = await createCheckout({ user, tier: 'standard', returnUrl: 'https://gocivique.fr' }, d);
  is(r.status, 500);
  eq(w.sessions, []);
});
