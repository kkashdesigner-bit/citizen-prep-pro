import { eq, is } from '../_test/assert.ts';
import type { SubscriptionLite } from './billing.ts';
import { type CheckoutState, decideCheckout } from './decide.ts';
import {
  type CheckoutDeps,
  createCheckout,
  type CurrentAccessRow,
  type GrantRow,
  ledgerState,
  type SessionParams,
  CONSENT_MESSAGE,
  stripeSessionBody,
} from './handler.ts';

const NOW = new Date('2026-12-20T10:00:00Z');
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString();

// Only the four price ids a new purchase may use. The five other v2 names
// (essentiel monthly / pass3 / passexam / extension, complet passexam) stay unset.
const ENV: Record<string, string> = {
  STRIPE_COMPLET_MONTHLY_PRICE_ID: 'price_comp_m',
  STRIPE_COMPLET_PASS3_PRICE_ID: 'price_comp_p3',
  STRIPE_COMPLET_EXTENSION_PRICE_ID: 'price_comp_ext',
  STRIPE_LIFETIME_V2_PRICE_ID: 'price_life',
};
const UNSOLD_ENV = [
  'STRIPE_ESSENTIEL_MONTHLY_PRICE_ID',
  'STRIPE_ESSENTIEL_PASS3_PRICE_ID',
  'STRIPE_ESSENTIEL_PASSEXAM_PRICE_ID',
  'STRIPE_ESSENTIEL_EXTENSION_PRICE_ID',
  'STRIPE_COMPLET_PASSEXAM_PRICE_ID',
];

interface W {
  profile: { stripe_customer_id: string | null; display_name: string | null; subscription_tier: string | null } | null;
  current: CurrentAccessRow;
  grants: GrantRow[];
  customersByUser: Record<string, string>;
  subs: Record<string, SubscriptionLite[]>;
  env: Record<string, string>;
  /** Every Stripe call, in order. */
  stripe: string[];
  created: string[];
  saved: string[];
  sessions: SessionParams[];
  /** Every env var name the handler asked for, in order. */
  envReads: string[];
}
const w0 = (p: Partial<W> = {}): W => ({
  profile: { stripe_customer_id: null, display_name: 'Ana', subscription_tier: 'free' },
  current: { level: 'free', access_until: null, source: null },
  grants: [], customersByUser: {}, subs: {}, env: { ...ENV },
  stripe: [], created: [], saved: [], sessions: [], envReads: [], ...p,
});
const ok = <T>(v: T) => Promise.resolve(v);
const deps = (w: W): CheckoutDeps => ({
  now: () => NOW,
  getCurrentAccess: () => ok(w.current),
  listGrants: () => ok(w.grants),
  getProfile: () => ok(w.profile),
  saveCustomerId: (_u, c) => { w.saved.push(c); return ok(undefined); },
  findCustomerByUserId: (u) => { w.stripe.push('customers.search'); return ok(w.customersByUser[u] ?? null); },
  createCustomer: () => {
    w.stripe.push('customers.create');
    const id = `cus_new${w.created.length}`;
    w.created.push(id);
    return ok(id);
  },
  listSubscriptions: (c) => { w.stripe.push('subscriptions.list'); return ok(w.subs[c] ?? []); },
  priceId: (name) => { w.envReads.push(name); return w.env[name] ?? null; },
  createSession: (p) => { w.stripe.push('checkout.sessions.create'); w.sessions.push(p); return ok('https://checkout.stripe.test/s'); },
});
const user = { id: 'u1', email: 'ana@ex.fr' };
const RET = 'https://gocivique.fr/settings';
const run = (w: W, body: Record<string, unknown>) => createCheckout({ user, body, returnUrl: RET }, deps(w));
const sub = (id: string, status: string): SubscriptionLite => ({ id, status, productId: 'prod_x', created: 1 });
const grant = (p: Partial<GrantRow>): GrantRow => ({
  level: 'essentiel', source: 'monthly', starts_at: iso(-10), ends_at: iso(20),
  amount_cents: 0, revoked_at: null, created_at: iso(-10), ...p,
});
type SessionLineExpect = SessionParams['line'];
const codeOf = (r: { status: number; body: Record<string, unknown> }) => [r.status, r.body.code];

// ---- c1 behaviours, ported to the v2 body -----------------------------------

Deno.test('first subscription: new customer with metadata, 3-day trial, /success URL', async () => {
  const w = w0();
  const r = await run(w, { level: 'complet', offer: 'monthly' });
  eq(r, { status: 200, body: { url: 'https://checkout.stripe.test/s' } });
  eq(w.created, ['cus_new0']);
  eq(w.saved, ['cus_new0']);
  const s = w.sessions[0];
  eq([s.mode, s.line, s.trialDays, s.customerId, s.userId], ['subscription', { priceId: 'price_comp_m' }, 3, 'cus_new0', 'u1']);
  eq(s.metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'monthly' });
  is(s.successUrl, 'https://gocivique.fr/success?session_id={CHECKOUT_SESSION_ID}');
  is(s.cancelUrl, RET);
});

Deno.test('legacy { tier } body still works: premium and standard → complet monthly', async () => {
  const a = w0();
  is((await run(a, { tier: 'premium' })).status, 200);
  eq([a.sessions[0].line, a.sessions[0].metadata.level, a.sessions[0].metadata.offer], [{ priceId: 'price_comp_m' }, 'complet', 'monthly']);
  const b = w0();
  is((await run(b, { tier: 'standard' })).status, 200);
  eq([b.sessions[0].line, b.sessions[0].metadata.level], [{ priceId: 'price_comp_m' }, 'complet']);
  const c = w0();
  is((await run(c, { tier: 'lifetime' })).status, 200);
  eq([c.sessions[0].mode, c.sessions[0].line, c.sessions[0].metadata.level], ['payment', { priceId: 'price_life' }, 'complet']);
});

Deno.test('trial is given once per customer ever', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: null }, subs: { cus_1: [sub('old', 'canceled')] } });
  const r = await run(w, { level: 'essentiel', offer: 'monthly' });
  is(r.status, 200);
  is(w.sessions[0].trialDays, 0);
  eq(w.created, []);
});

Deno.test('an open Stripe subscription blocks a monthly checkout (409 has_subscription), no customer or session', async () => {
  for (const status of ['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']) {
    const w = w0({ customersByUser: { u1: 'cus_meta' }, subs: { cus_meta: [sub('s', status)] } });
    const r = await run(w, { level: 'complet', offer: 'monthly' });
    eq(codeOf(r), [409, 'has_subscription'], status);
    eq([w.sessions, w.created, w.saved], [[], [], []], status);
  }
});

Deno.test('lifetime owners cannot start any checkout (409 already_lifetime, replaces c1 lifetime_owner)', async () => {
  for (const body of [{ tier: 'standard' }, { level: 'complet', offer: 'monthly' }, { offer: 'lifetime' }, { offer: 'pass_3m' }, { offer: 'extension' }]) {
    const w = w0({
      current: { level: 'complet', access_until: null, source: 'lifetime' },
      grants: [grant({ level: 'complet', source: 'legacy', ends_at: null })],
    });
    eq(codeOf(await run(w, body)), [409, 'already_lifetime'], JSON.stringify(body));
    eq(w.stripe, []);
  }
});

Deno.test('lifetime purchase is a one-time payment and is allowed while subscribed', async () => {
  const w = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: null },
    subs: { cus_1: [sub('s', 'active')] },
    current: { level: 'essentiel', access_until: iso(20), source: 'subscription' },
    grants: [grant({ source: 'monthly', amount_cents: 0, created_at: iso(-40) })],
  });
  const r = await run(w, { offer: 'lifetime' });
  is(r.status, 200);
  eq([w.sessions[0].mode, w.sessions[0].line, w.sessions[0].trialDays], ['payment', { priceId: 'price_life' }, 0]);
  eq(w.sessions[0].metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'lifetime', credit_cents: '0' });
});

Deno.test('existing Stripe customer is reused only by metadata match, never by email', async () => {
  const w = w0({ customersByUser: { u1: 'cus_meta' } });
  await run(w, { level: 'essentiel', offer: 'monthly' });
  eq([w.created, w.saved, w.sessions[0].customerId], [[], ['cus_meta'], 'cus_meta']);
});

Deno.test('profile customer id is used without a search and not re-saved', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_p', display_name: null, subscription_tier: null } });
  await run(w, { level: 'essentiel', offer: 'pass_3m' });
  eq([w.stripe, w.saved, w.sessions[0].customerId], [['subscriptions.list', 'checkout.sessions.create'], [], 'cus_p']);
});

Deno.test('invalid or retired offers are 400 invalid_offer (replaces c1 invalid_tier), before any Stripe call', async () => {
  const bodies = [{ tier: 'yearly' }, { tier: 'free' }, { tier: '' }, { tier: 'admin' }, {}, { offer: 'yearly' }, { offer: 'essentiel' }];
  for (const body of bodies) {
    const w = w0();
    eq(codeOf(await run(w, body)), [400, 'invalid_offer'], JSON.stringify(body));
    eq(w.stripe, []);
  }
});

Deno.test('pass_exam and upgrade_pass → 400 offer_not_sold with zero Stripe calls and no price lookup', async () => {
  const essPass = { current: { level: 'essentiel', access_until: iso(45), source: 'pass' },
    grants: [grant({ source: 'pass_3m', starts_at: iso(-45), ends_at: iso(45), amount_cents: 1999, created_at: iso(-45) })] };
  for (const body of [{ offer: 'pass_exam', level: 'complet' }, { offer: 'pass_exam', level: 'essentiel' }, { offer: 'upgrade_pass' }]) {
    for (const w of [w0(), w0(essPass), w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: null } })]) {
      eq(codeOf(await run(w, body)), [400, 'offer_not_sold'], JSON.stringify(body));
      eq([w.stripe, w.created, w.saved, w.sessions, w.envReads], [[], [], [], [], []], JSON.stringify(body));
    }
  }
});

Deno.test('a free user asking for essentiel monthly gets a complet monthly session', async () => {
  const w = w0();
  is((await run(w, { level: 'essentiel', offer: 'monthly' })).status, 200);
  const s = w.sessions[0];
  eq([s.mode, s.line, s.trialDays], ['subscription', { priceId: 'price_comp_m' }, 3]);
  eq(s.metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'monthly' });
});

Deno.test('env: with only the 4 sold price ids set, every sold offer succeeds and the 5 other names are never read', async () => {
  is(Object.keys(ENV).length, 4);
  for (const name of UNSOLD_ENV) is(name in ENV, false, name);
  const essPass = (p: Partial<W> = {}) => w0({
    current: { level: 'essentiel', access_until: iso(45), source: 'pass' },
    grants: [grant({ source: 'pass_3m', starts_at: iso(-45), ends_at: iso(45), amount_cents: 1999, created_at: iso(-45) })], ...p,
  });
  const legacyEss = () => w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' },
    subs: { cus_1: [sub('s', 'active')] },
    current: { level: 'essentiel', access_until: iso(20), source: 'subscription' },
    grants: [grant({ source: 'legacy' })],
  });
  const cases: [string, W, Record<string, unknown>, SessionLineExpect][] = [
    ['monthly', w0(), { offer: 'monthly' }, { priceId: 'price_comp_m' }],
    ['monthly (essentiel asked)', w0(), { level: 'essentiel', offer: 'monthly' }, { priceId: 'price_comp_m' }],
    ['legacy standard tier', w0(), { tier: 'standard' }, { priceId: 'price_comp_m' }],
    ['pass_3m', w0(), { offer: 'pass_3m' }, { priceId: 'price_comp_p3' }],
    ['pass_3m (essentiel asked)', w0(), { level: 'essentiel', offer: 'pass_3m' }, { priceId: 'price_comp_p3' }],
    ['pass_3m over a legacy essentiel monthly', legacyEss(), { offer: 'pass_3m' }, { priceId: 'price_comp_p3' }],
    ['extension (essentiel pass)', essPass(), { level: 'essentiel', offer: 'extension' }, { priceId: 'price_comp_ext' }],
    ['lifetime', w0(), { offer: 'lifetime' }, { priceId: 'price_life' }],
  ];
  for (const [name, w, body, line] of cases) {
    const r = await run(w, body);
    is(r.status, 200, name);
    eq(w.sessions[0].line, line, name);
    is(w.sessions[0].metadata.level, 'complet', name);
    for (const n of w.envReads) is(UNSOLD_ENV.includes(n), false, `${name} read ${n}`);
    is(w.envReads.length > 0, true, `${name} read its price id`);
    for (const n of w.envReads) is(n in ENV, true, `${name}: ${n}`);
  }
});

Deno.test('missing price configuration is 500 price_not_configured and Stripe is never called', async () => {
  const w = w0({ env: {} });
  const r = await run(w, { level: 'essentiel', offer: 'monthly' });
  eq(codeOf(r), [500, 'price_not_configured']);
  eq(w.stripe, []);
  const blank = w0({ env: { ...ENV, STRIPE_COMPLET_PASS3_PRICE_ID: '' } });
  eq(codeOf(await run(blank, { level: 'complet', offer: 'pass_3m' })), [500, 'price_not_configured']);
  eq(blank.stripe, []);
});

// ---- v2 ------------------------------------------------------------------

Deno.test('a complet pass holder asking for essentiel: pass_3m is sold complet (no lower_level), monthly is has_pass with no Stripe call', async () => {
  const pass = () => w0({
    current: { level: 'complet', access_until: iso(20), source: 'pass' },
    grants: [grant({ level: 'complet', source: 'pass_3m' })],
  });
  const m = pass();
  eq(codeOf(await run(m, { level: 'essentiel', offer: 'monthly' })), [409, 'has_pass']);
  eq([m.stripe, m.created, m.saved, m.sessions], [[], [], [], []]);
  const p = pass();
  is((await run(p, { level: 'essentiel', offer: 'pass_3m' })).status, 200);
  eq([p.sessions[0].line, p.sessions[0].metadata.level], [{ priceId: 'price_comp_p3' }, 'complet']);
});

Deno.test('ledger-only errors (has_pass, nothing_to_upgrade) make no Stripe call', async () => {
  const w = w0({
    current: { level: 'essentiel', access_until: iso(20), source: 'pass' },
    grants: [grant({ source: 'pass_3m' })],
  });
  eq(codeOf(await run(w, { level: 'complet', offer: 'monthly' })), [409, 'has_pass']);
  const f = w0();
  eq(codeOf(await run(f, { offer: 'extension' })), [409, 'nothing_to_upgrade']);
  eq([w.stripe, f.stripe], [[], []]);
});

Deno.test('a user with an exam date: checkout sets no cancel_at and adds no exam metadata; no customer is created before the decision', async () => {
  const w = w0();
  is((await run(w, { level: 'essentiel', offer: 'monthly', exam_date: '2027-02-04' })).status, 200);
  const body = stripeSessionBody(w.sessions[0]);
  const subData = body.subscription_data as Record<string, unknown>;
  is('cancel_at' in subData, false);
  is('cancel_at' in body, false);
  const metas = [body.metadata, subData.metadata] as Record<string, string>[];
  for (const m of metas) eq(Object.keys(m).filter((k) => k.includes('exam')), [], JSON.stringify(m));
  eq(subData.metadata, w.sessions[0].metadata);
  eq(w.stripe, ['customers.search', 'customers.create', 'checkout.sessions.create']);
});

Deno.test('lifetime with a recent payment: price_data with the credit deducted', async () => {
  const w = w0({
    current: { level: 'complet', access_until: iso(20), source: 'subscription' },
    grants: [grant({ level: 'complet', source: 'monthly', amount_cents: 1199, created_at: iso(-10) })],
  });
  is((await run(w, { offer: 'lifetime' })).status, 200);
  eq(w.sessions[0].line, { amountCents: 5800, name: 'GoCivique – Accès à vie Complet' });
  is(w.sessions[0].metadata.credit_cents, '1199');
});

Deno.test('pass bought over a legacy essentiel monthly: complet, cancels the monthly, starts now', async () => {
  for (const source of ['legacy', 'monthly']) {
    const w = w0({
      profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: source === 'legacy' ? 'standard' : null },
      subs: { cus_1: [sub('s', 'active')] },
      current: { level: 'essentiel', access_until: iso(20), source: 'subscription' },
      grants: [grant({ source })],
    });
    is((await run(w, { level: 'essentiel', offer: 'pass_3m' })).status, 200, source);
    eq(w.sessions[0].line, { priceId: 'price_comp_p3' }, source);
    eq(w.sessions[0].metadata,
      { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1', starts_now: '1' }, source);
  }
});

Deno.test('pass bought over a complet monthly: cancels the monthly, no starts_now', async () => {
  const w = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: null },
    subs: { cus_1: [sub('s', 'active')] },
    current: { level: 'complet', access_until: iso(20), source: 'subscription' },
    grants: [grant({ level: 'complet', source: 'monthly' })],
  });
  is((await run(w, { offer: 'pass_3m' })).status, 200);
  eq(w.sessions[0].metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' });
});

Deno.test('legacy essentiel monthly + monthly → 409 has_subscription, no Stripe call', async () => {
  const w = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' },
    subs: { cus_1: [sub('s', 'active')] },
    current: { level: 'essentiel', access_until: iso(20), source: 'subscription' },
    grants: [grant({ source: 'legacy' })],
  });
  eq(codeOf(await run(w, { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  eq([w.stripe, w.sessions], [[], []]);
});

Deno.test('Stripe-only open subscription past its last essentiel grant + pass_3m → starts_now from the ledger level', async () => {
  const w = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' },
    subs: { cus_1: [sub('s', 'past_due')] },
    grants: [grant({ source: 'legacy', starts_at: iso(-40), ends_at: iso(-10), created_at: iso(-40) })],
  });
  is((await run(w, { offer: 'pass_3m' })).status, 200);
  eq([w.sessions[0].metadata.cancel_monthly_at_period_end, w.sessions[0].metadata.starts_now], ['1', '1']);
});

Deno.test('a database error propagates (generic 500 in index.ts), it never defaults to free', async () => {
  const w = w0();
  const d = deps(w);
  d.getCurrentAccess = () => Promise.reject(new Error('db down'));
  let threw = false;
  try { await createCheckout({ user, body: { offer: 'lifetime' }, returnUrl: RET }, d); } catch { threw = true; }
  is(threw, true);
  eq(w.stripe, []);
});

// ---- ledgerState -----------------------------------------------------------

Deno.test('ledgerState: active grants, upgradeable essentiel passes, last-30-day payments', () => {
  const s = ledgerState(
    { level: 'essentiel', access_until: iso(40), source: 'pass' },
    [
      grant({ source: 'pass_3m', starts_at: iso(-50), ends_at: iso(40), amount_cents: 1999, created_at: iso(-50) }),
      grant({ source: 'extension', starts_at: iso(40), ends_at: iso(71), amount_cents: 999, created_at: iso(-5) }), // queued
      grant({ source: 'monthly', starts_at: iso(-60), ends_at: iso(-30), amount_cents: 799, created_at: iso(-29) }), // ended
      grant({ level: 'complet', source: 'pass_exam', starts_at: iso(-80), ends_at: iso(-1), amount_cents: 4499, created_at: iso(-80) }),
      grant({ source: 'pass_exam', revoked_at: iso(-1), amount_cents: 2999, created_at: iso(-2) }), // revoked
    ],
    NOW,
  );
  eq([s.level, s.accessUntil?.toISOString(), s.source], ['essentiel', iso(40), 'pass']);
  eq(s.activeBySource, [{ source: 'pass_3m', level: 'essentiel' }]);
  eq(s.grantsForUpgrade.map((g) => [g.offer, g.startsAt.toISOString(), g.endsAt.toISOString()]), [
    ['pass_3m', iso(-50), iso(40)],
    ['extension', iso(40), iso(71)],
  ]);
  eq(s.paymentsLast30d, [999, 799]);
  // the latest-ending subscription grant (ended or not) is essentiel monthly
  is(s.lastSubscriptionLevel, 'essentiel');
});

Deno.test('ledgerState.lastSubscriptionLevel: level of the latest-ending non-revoked monthly/legacy grant, else null', () => {
  const free = { level: 'free', access_until: null, source: null };
  is(ledgerState(free, [], NOW).lastSubscriptionLevel, null);
  is(ledgerState(free, [grant({ source: 'pass_3m' })], NOW).lastSubscriptionLevel, null, 'passes do not count');
  is(ledgerState(free, [
    grant({ level: 'complet', source: 'monthly', starts_at: iso(-70), ends_at: iso(-40) }),
    grant({ level: 'essentiel', source: 'legacy', starts_at: iso(-40), ends_at: iso(-10) }),
  ], NOW).lastSubscriptionLevel, 'essentiel');
  is(ledgerState(free, [
    grant({ level: 'essentiel', source: 'legacy', starts_at: iso(-40), ends_at: iso(-10) }),
    grant({ level: 'complet', source: 'monthly', starts_at: iso(-10), ends_at: iso(20), revoked_at: iso(-1) }),
  ], NOW).lastSubscriptionLevel, 'essentiel', 'revoked rows ignored');
  is(ledgerState(free, [grant({ level: 'complet', source: 'legacy', ends_at: null })], NOW).lastSubscriptionLevel, null, 'open-ended rows ignored');
});

Deno.test('ledgerState rejects unknown levels, sources and dates instead of guessing', () => {
  const bad: [CurrentAccessRow, GrantRow[]][] = [
    [{ level: 'gold', access_until: null, source: null }, []],
    [{ level: 'complet', access_until: 'not a date', source: 'pass' }, []],
    [{ level: 'free', access_until: null, source: null }, [grant({ source: 'gift' })]],
    [{ level: 'free', access_until: null, source: null }, [grant({ level: 'platinum' })]],
    [{ level: 'free', access_until: null, source: null }, [grant({ starts_at: 'x' })]],
  ];
  for (const [c, g] of bad) {
    let threw = false;
    try { ledgerState(c, g, NOW); } catch { threw = true; }
    is(threw, true, JSON.stringify([c, g[0]?.source, g[0]?.level]));
  }
});

// ---- stripeSessionBody -------------------------------------------------------

const base: Omit<SessionParams, 'mode' | 'line' | 'trialDays' | 'metadata'> = {
  customerId: 'cus_1', userId: 'u1',
  successUrl: 'https://gocivique.fr/success?session_id={CHECKOUT_SESSION_ID}', cancelUrl: RET,
};

Deno.test('stripeSessionBody (subscription): no cancel_at, the session metadata on the subscription, trial only when 3', () => {
  const md = { supabase_user_id: 'u1', level: 'essentiel', offer: 'monthly' };
  const b = stripeSessionBody({ ...base, mode: 'subscription', line: { priceId: 'price_ess_m' }, trialDays: 3, metadata: md });
  eq(b, {
    mode: 'subscription',
    customer: 'cus_1',
    client_reference_id: 'u1',
    line_items: [{ price: 'price_ess_m', quantity: 1 }],
    success_url: base.successUrl,
    cancel_url: RET,
    allow_promotion_codes: true,
    locale: 'fr',
    metadata: md,
    consent_collection: { terms_of_service: 'required' },
    custom_text: { terms_of_service_acceptance: { message: CONSENT_MESSAGE } },
    subscription_data: { trial_period_days: 3, metadata: md },
  });
  const noTrial = stripeSessionBody({ ...base, mode: 'subscription', line: { priceId: 'p' }, trialDays: 0, metadata: md });
  eq(noTrial.subscription_data, { metadata: md });
  is(JSON.stringify(b).includes('"cancel_at"'), false);
});

Deno.test('stripeSessionBody (payment): price or price_data, metadata on session and payment intent', () => {
  const md = { supabase_user_id: 'u1', level: 'complet', offer: 'lifetime', credit_cents: '1199' };
  const b = stripeSessionBody({ ...base, mode: 'payment', line: { amountCents: 5800, name: 'GoCivique – Accès à vie Complet' }, trialDays: 0, metadata: md });
  eq(b.line_items, [{ price_data: { currency: 'eur', unit_amount: 5800, tax_behavior: 'inclusive', product_data: { name: 'GoCivique – Accès à vie Complet' } }, quantity: 1 }]);
  eq([b.mode, b.metadata, b.payment_intent_data], ['payment', md, { metadata: md }]);
  is('subscription_data' in b, false);
  const p = stripeSessionBody({ ...base, mode: 'payment', line: { priceId: 'price_ess_p3' }, trialDays: 0, metadata: md });
  eq(p.line_items, [{ price: 'price_ess_p3', quantity: 1 }]);
  // promotion codes only on fixed prices, never on a credited / pro-rata price_data amount
  is(p.allow_promotion_codes, true);
  is(b.allow_promotion_codes, false);
});

Deno.test('stripeSessionBody: every session kind requires ToS consent with the withdrawal waiver text, and sends no payment_method_types', () => {
  const md = { supabase_user_id: 'u1', level: 'essentiel', offer: 'monthly' };
  const kinds: [string, Record<string, unknown>][] = [
    ['subscription + trial', stripeSessionBody({ ...base, mode: 'subscription', line: { priceId: 'p_m' }, trialDays: 3, metadata: md })],
    ['subscription, no trial', stripeSessionBody({ ...base, mode: 'subscription', line: { priceId: 'p_m' }, trialDays: 0, metadata: md })],
    ['payment, price id', stripeSessionBody({ ...base, mode: 'payment', line: { priceId: 'p_p3' }, trialDays: 0, metadata: md })],
    ['payment, price_data', stripeSessionBody({ ...base, mode: 'payment', line: { amountCents: 150, name: 'GoCivique – mise à niveau Complet' }, trialDays: 0, metadata: md })],
  ];
  for (const [name, b] of kinds) {
    eq(b.consent_collection, { terms_of_service: 'required' }, name);
    eq(b.custom_text, { terms_of_service_acceptance: { message: "Je demande l'accès immédiat à mon offre et je reconnais perdre mon droit de rétractation de 14 jours." } }, name);
    is('payment_method_types' in b, false, name);
    is(JSON.stringify(b).includes('payment_method_types'), false, name);
  }
});

// ---- review follow-ups ------------------------------------------------------

Deno.test('c1 profile lifetime with no ledger grant → 409 already_lifetime, zero Stripe calls', async () => {
  for (const body of [{ tier: 'premium' }, { offer: 'lifetime' }]) {
    const w = w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'lifetime' } });
    eq(codeOf(await run(w, body)), [409, 'already_lifetime'], JSON.stringify(body));
    eq([w.stripe, w.saved], [[], []]);
  }
});

Deno.test('backfilled legacy complet grant with a NULL end → already_lifetime', async () => {
  const w = w0({
    current: { level: 'complet', access_until: null, source: 'lifetime' },
    grants: [grant({ level: 'complet', source: 'legacy', ends_at: null, starts_at: iso(-3) })],
  });
  eq(codeOf(await run(w, { offer: 'lifetime' })), [409, 'already_lifetime']);
  eq(w.stripe, []);
});

Deno.test('Stripe open, no active grant: starts_now follows the LATER subscription grant (complet then essentiel, and the reverse)', async () => {
  const older = { starts_at: iso(-70), ends_at: iso(-40), created_at: iso(-70) };
  const later = { starts_at: iso(-40), ends_at: iso(-10), created_at: iso(-40) };
  const essLast = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'standard' },
    subs: { cus_1: [sub('s', 'past_due')] },
    grants: [grant({ level: 'complet', source: 'monthly', ...older }), grant({ level: 'essentiel', source: 'legacy', ...later })],
  });
  is((await run(essLast, { offer: 'pass_3m' })).status, 200);
  eq([essLast.sessions[0].metadata.cancel_monthly_at_period_end, essLast.sessions[0].metadata.starts_now], ['1', '1']);
  const compLast = w0({
    profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: null },
    subs: { cus_1: [sub('s', 'past_due')] },
    grants: [grant({ level: 'essentiel', source: 'legacy', ...older }), grant({ level: 'complet', source: 'monthly', ...later })],
  });
  is((await run(compLast, { offer: 'pass_3m' })).status, 200);
  eq([compLast.sessions[0].metadata.cancel_monthly_at_period_end, 'starts_now' in compLast.sessions[0].metadata], ['1', false]);
});

Deno.test('v2 body with a non-string offer (number, null) and no tier → 400 invalid_offer, no Stripe call', async () => {
  for (const body of [{ offer: 42, level: 'complet' }, { offer: null, level: 'complet' }, { offer: 0 }, { offer: null }]) {
    const w = w0();
    eq(codeOf(await run(w, body)), [400, 'invalid_offer'], JSON.stringify(body));
    eq([w.stripe, w.envReads], [[], []], JSON.stringify(body));
  }
});

Deno.test('{ tier: lifetime } from a lifetime owner → 409 already_lifetime, no Stripe call', async () => {
  for (const w of [
    w0({ current: { level: 'complet', access_until: null, source: 'lifetime' }, grants: [grant({ level: 'complet', source: 'lifetime', ends_at: null })] }),
    w0({ profile: { stripe_customer_id: 'cus_1', display_name: null, subscription_tier: 'lifetime' } }),
  ]) {
    eq(codeOf(await run(w, { tier: 'lifetime' })), [409, 'already_lifetime']);
    eq(w.stripe, []);
  }
});

Deno.test('Stripe-only open subscription (empty ledger) + pass_3m → payment flagged to cancel the monthly, no starts_now', async () => {
  const w = w0({ customersByUser: { u1: 'cus_meta' }, subs: { cus_meta: [sub('s', 'active')] } });
  is((await run(w, { level: 'essentiel', offer: 'pass_3m' })).status, 200);
  eq([w.sessions[0].mode, w.sessions[0].metadata.cancel_monthly_at_period_end], ['payment', '1']);
  is('starts_now' in w.sessions[0].metadata, false);
});

Deno.test('customer found by metadata + has_subscription refusal → customer id not saved', async () => {
  const w = w0({ customersByUser: { u1: 'cus_meta' }, subs: { cus_meta: [sub('s', 'trialing')] } });
  eq(codeOf(await run(w, { level: 'essentiel', offer: 'monthly' })), [409, 'has_subscription']);
  eq([w.saved, w.created, w.stripe], [[], [], ['customers.search', 'subscriptions.list']]);
});

Deno.test('lifetime price env unset: credited lifetime still works (price_data), uncredited is 500', async () => {
  const env = { ...ENV };
  delete env.STRIPE_LIFETIME_V2_PRICE_ID;
  const credited = w0({ env, grants: [grant({ source: 'monthly', amount_cents: 799, created_at: iso(-3) })],
    current: { level: 'essentiel', access_until: iso(20), source: 'subscription' } });
  is((await run(credited, { offer: 'lifetime' })).status, 200);
  eq(credited.sessions[0].line, { amountCents: 6200, name: 'GoCivique – Accès à vie Complet' });
  const plain = w0({ env: { ...env } });
  eq(codeOf(await run(plain, { offer: 'lifetime' })), [500, 'price_not_configured']);
  eq(plain.stripe, []);
});

Deno.test('legacy and mixed bodies at handler level', async () => {
  const life = w0();
  is((await run(life, { tier: 'lifetime' })).status, 200);
  eq([life.sessions[0].mode, life.sessions[0].metadata.offer], ['payment', 'lifetime']);
  eq(codeOf(await run(w0(), { tier: 'yearly' })), [400, 'invalid_offer']);
  const both = w0();
  is((await run(both, { tier: 'premium', offer: 'pass_3m', level: 'essentiel' })).status, 200);
  eq([both.sessions[0].mode, both.sessions[0].line, both.sessions[0].metadata.offer], ['payment', { priceId: 'price_comp_p3' }, 'pass_3m']);
  const nul = w0();
  is((await run(nul, { tier: 'standard', offer: null })).status, 200);
  eq(nul.sessions[0].line, { priceId: 'price_comp_m' });
});

Deno.test('ledgerState boundaries: ends_at == now, future start, 30-day edge, string amounts', () => {
  const now = iso(0);
  const s = ledgerState(
    { level: 'free', access_until: null, source: null },
    [
      grant({ source: 'pass_3m', starts_at: iso(-90), ends_at: now, created_at: iso(-90) }), // ended exactly now
      grant({ source: 'pass_exam', starts_at: iso(1), ends_at: iso(180), amount_cents: '2999', created_at: iso(-1) }), // queued
      grant({ source: 'monthly', amount_cents: 1199, created_at: iso(-30) }), // exactly 30 days ago
    ],
    NOW,
  );
  eq(s.activeBySource, [{ source: 'monthly', level: 'essentiel' }]);
  eq(s.grantsForUpgrade.map((g) => g.offer), ['pass_exam']);
  eq(s.paymentsLast30d, [2999]);
  for (const amount_cents of ['12a', '', 'NaN', null as unknown as string]) {
    let threw = false;
    try { ledgerState({ level: 'free', access_until: null, source: null }, [grant({ amount_cents })], NOW); } catch { threw = true; }
    is(threw, true, String(amount_cents));
  }
});

Deno.test('ledgerState accepts referral grants (a free complet month from a referral)', () => {
  const s = ledgerState(
    { level: 'complet', access_until: iso(20), source: 'pass' },
    [grant({ level: 'complet', source: 'referral', starts_at: iso(-10), ends_at: iso(20), amount_cents: 0 })],
    NOW,
  );
  eq(s.activeBySource, [{ source: 'referral', level: 'complet' }]);
  eq([s.grantsForUpgrade, s.paymentsLast30d, s.lastSubscriptionLevel], [[], [0], null]);
});

Deno.test('every price_data sets tax_behavior inclusive (prices are shown TTC)', () => {
  const b = stripeSessionBody({ ...base, mode: 'payment', line: { amountCents: 5800, name: 'x' }, trialDays: 0,
    metadata: { offer: 'lifetime' } });
  const items = b.line_items as { price_data?: Record<string, unknown> }[];
  for (const i of items) if (i.price_data) is(i.price_data.tax_behavior, 'inclusive');
  is(items.some((i) => i.price_data), true);
});

Deno.test('Stripe metadata limits: every key ≤ 40 characters and value ≤ 500 for every session the checkout builds', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const state = (p: Partial<CheckoutState> = {}): CheckoutState => ({
    userId: '00000000-0000-4000-8000-000000000000', level: 'free', accessUntil: null, source: null, legacyLifetime: false,
    activeBySource: [], now, grantsForUpgrade: [], paymentsLast30d: [], trialUsed: false,
    hasOpenStripeSubscription: false, ...p,
  });
  const cases: [CheckoutState, string][] = [
    [state(), 'monthly'],
    [state({ level: 'essentiel', accessUntil: new Date(now.getTime() + 86_400_000), source: 'subscription',
      activeBySource: [{ source: 'legacy', level: 'essentiel' }] }), 'pass_3m'],
    [state({ level: 'complet', accessUntil: new Date(now.getTime() + 86_400_000), source: 'pass',
      activeBySource: [{ source: 'pass_3m', level: 'complet' }] }), 'extension'],
    [state({ paymentsLast30d: [1199] }), 'lifetime'],
    [state(), 'lifetime'],
  ];
  let checked = 0;
  for (const [st, offer] of cases) {
    const d = decideCheckout(st, { level: 'complet', offer });
    if (d.kind === 'error') throw new Error(`${offer}: ${d.code}`);
    const line = d.kind === 'payment' && d.amountCents !== undefined ? { amountCents: d.amountCents, name: 'x' } : { priceId: 'price_x' };
    const b = stripeSessionBody({ ...base, mode: d.kind, line, trialDays: d.kind === 'subscription' ? d.trialDays : 0,
      metadata: d.metadata });
    const all = [b.metadata, (b.payment_intent_data as { metadata?: unknown } | undefined)?.metadata,
      (b.subscription_data as { metadata?: unknown } | undefined)?.metadata].filter(Boolean) as Record<string, string>[];
    for (const m of all) {
      for (const [k, v] of Object.entries(m)) {
        is(k.length <= 40, true, `key ${k}`);
        is(String(v).length <= 500, true, `value of ${k}`);
        checked++;
      }
    }
  }
  is(checked > 0, true);
});

// ---- credited lifetime: reuse the lifetime product ------------------------------
Deno.test('credited lifetime with STRIPE_LIFETIME_V2_PRODUCT_ID: price_data.product = that id, no product_data', async () => {
  const w = w0({
    env: { ...ENV, STRIPE_LIFETIME_V2_PRODUCT_ID: 'prod_life' },
    current: { level: 'complet', access_until: iso(20), source: 'subscription' },
    grants: [grant({ level: 'complet', source: 'monthly', amount_cents: 1199, created_at: iso(-10) })],
  });
  is((await run(w, { offer: 'lifetime' })).status, 200);
  eq(w.sessions[0].line, { amountCents: 5800, name: 'GoCivique – Accès à vie Complet', productId: 'prod_life' });
  const b = stripeSessionBody({ ...base, mode: 'payment', line: w.sessions[0].line, trialDays: 0, metadata: w.sessions[0].metadata });
  eq(b.line_items, [{ price_data: { currency: 'eur', unit_amount: 5800, tax_behavior: 'inclusive', product: 'prod_life' }, quantity: 1 }]);
});

Deno.test('credited lifetime without STRIPE_LIFETIME_V2_PRODUCT_ID: product_data fallback, one log line', async () => {
  const w = w0({
    current: { level: 'complet', access_until: iso(20), source: 'subscription' },
    grants: [grant({ level: 'complet', source: 'monthly', amount_cents: 1199, created_at: iso(-10) })],
  });
  const logs: string[] = [];
  const d = { ...deps(w), log: (m: string) => { logs.push(m); } };
  is((await createCheckout({ user, body: { offer: 'lifetime' }, returnUrl: RET }, d)).status, 200);
  eq(w.sessions[0].line, { amountCents: 5800, name: 'GoCivique – Accès à vie Complet' });
  is(w.envReads.includes('STRIPE_LIFETIME_V2_PRODUCT_ID'), true);
  is(logs.length, 1);
  is(logs[0].includes('STRIPE_LIFETIME_V2_PRODUCT_ID'), true);
  const b = stripeSessionBody({ ...base, mode: 'payment', line: w.sessions[0].line, trialDays: 0, metadata: {} });
  eq(b.line_items, [{ price_data: { currency: 'eur', unit_amount: 5800, tax_behavior: 'inclusive', product_data: { name: 'GoCivique – Accès à vie Complet' } }, quantity: 1 }]);
});

// ---- a monthly that carried an old cancel_at: subscribe again ---------------
const RETURNING = { stripe_customer_id: 'cus_1', display_name: 'Ana', subscription_tier: 'free' };

Deno.test('returning customer, old monthly ended (canceled, grant expired): a normal complet monthly session, no trial (trial already used)', async () => {
  const w = w0({
    profile: { ...RETURNING },
    grants: [grant({ level: 'complet', source: 'monthly', starts_at: iso(-40), ends_at: iso(-10), amount_cents: 1199, created_at: iso(-40) })],
    subs: { cus_1: [sub('sub_old', 'canceled')] },
  });
  eq(await run(w, { offer: 'monthly' }), { status: 200, body: { url: 'https://checkout.stripe.test/s' } });
  const s = w.sessions[0];
  eq([s.mode, s.line, s.trialDays, s.customerId], ['subscription', { priceId: 'price_comp_m' }, 0, 'cus_1']);
  eq(s.metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'monthly' });
  eq(w.created, [], 'the existing customer is reused');
  eq(w.stripe, ['subscriptions.list', 'checkout.sessions.create']);
});

Deno.test('old monthly still running (it carries a future cancel_at): monthly → 409 has_subscription, no session, no second subscription', async () => {
  // Checkout does not read cancel_at: a running subscription blocks a new monthly whatever its end date.
  // With the live ledger grant: refused before any Stripe call.
  const w = w0({
    profile: { ...RETURNING },
    current: { level: 'complet', access_until: iso(20), source: 'subscription' },
    grants: [grant({ level: 'complet', source: 'monthly', starts_at: iso(-10), ends_at: iso(20), amount_cents: 1199 })],
    subs: { cus_1: [sub('sub_live', 'active')] },
  });
  eq(codeOf(await run(w, { offer: 'monthly' })), [409, 'has_subscription']);
  eq([w.stripe, w.sessions, w.created], [[], [], []]);
  // Without a live grant (e.g. not yet written): Stripe's open subscription refuses it the same way.
  const s = w0({ profile: { ...RETURNING }, subs: { cus_1: [sub('sub_live', 'active')] } });
  eq(codeOf(await run(s, { offer: 'monthly' })), [409, 'has_subscription']);
  eq([s.stripe, s.sessions], [['subscriptions.list'], []]);
});
