import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import type { ExistingGrant, GrantRow, PriceMap, SubscriptionDetail } from './grants.ts';
import { handleStripeEvent, type ProfileRow, type StripeEventLite, type WebhookDeps } from './handler.ts';
import { type LegacySyncDeps, runLegacySync } from './legacy_sync.ts';

// ── In-memory fakes ──────────────────────────────────────────────
const NOW = new Date('2026-12-20T10:00:00Z');
const T = (s: string) => new Date(s);
const unix = (s: string) => Date.parse(s) / 1000;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

const MAP: PriceMap = {
  price_ess_m: { level: 'essentiel', source: 'monthly' },
  price_com_m: { level: 'complet', source: 'monthly' },
  [CFG.standardProductId]: { level: 'essentiel', source: 'legacy' },
  [CFG.premiumProductId]: { level: 'complet', source: 'legacy' },
};

type Grant = ExistingGrant & { amount_cents: number };

interface World {
  profiles: ProfileRow[];
  grants: Grant[];
  processed: Set<string>;
  marked: string[];
  alerts: { eventId: string; kind: string; details: Record<string, unknown> }[];
  emails: { type: string; email: string; tier: string }[];
  subs: Record<string, SubscriptionDetail[]>;
  lineItems: Record<string, { priceId: string | null; productId: string | null }[]>;
  customerMeta: Record<string, { email: string | null; userId: string | null }>;
  charges: Record<string, { customerId: string | null; refunded: boolean; paymentIntentId: string | null; invoiceId: string | null }>;
  piInvoices: Record<string, string>;
  canceled: string[];
  subUpdates: { id: string; params: Record<string, unknown> }[];
  profileWrites: { id: string; patch: Record<string, unknown> }[];
  failGrantInsert: boolean;
  seq: number;
}

function world(partial: Partial<World> = {}): World {
  return {
    profiles: [], grants: [], processed: new Set(), marked: [], alerts: [], emails: [], subs: {}, lineItems: {},
    customerMeta: {}, charges: {}, piInvoices: {}, canceled: [], subUpdates: [], profileWrites: [], failGrantInsert: false, seq: 0,
    ...partial,
  };
}

const allSubs = (w: World) => Object.values(w.subs).flat();

function deps(w: World): WebhookDeps {
  return {
    config: CFG,
    priceMap: MAP,
    now: () => new Date(NOW.getTime()),
    db: {
      // w.processed holds live claims (deleted on release); w.marked the processed ones.
      claimEvent: async (id) => {
        if (w.marked.includes(id)) return 'processed';
        if (w.processed.has(id)) return 'in_progress';
        w.processed.add(id);
        return 'claimed';
      },
      releaseEvent: async (id) => { w.processed.delete(id); },
      markEventProcessed: async (id) => { w.marked.push(id); },
      getProfile: async (id) => w.profiles.find((p) => p.id === id) ?? null,
      findProfilesByCustomer: async (c) => w.profiles.filter((p) => p.stripe_customer_id === c),
      findProfilesByEmail: async (e) => w.profiles.filter((p) => (p.email ?? '').toLowerCase() === e),
      updateProfile: async (id, patch) => {
        const p = w.profiles.find((x) => x.id === id);
        if (!p) throw new Error('no row updated');
        Object.assign(p, patch);
        w.profileWrites.push({ id, patch: { ...patch } });
      },
      insertAlert: async (eventId, kind, details) => { w.alerts.push({ eventId, kind, details }); },
      listGrants: async (userId) => w.grants.filter((g) => g.user_id === userId).map((g) => ({ ...g })),
      insertGrant: async (row: GrantRow) => {
        if (w.failGrantInsert) throw new Error('db down');
        if (!(row.ends_at === null || row.ends_at.getTime() > row.starts_at.getTime())) throw new Error('period check');
        if (w.grants.some((g) => g.stripe_ref === row.stripe_ref)) return false;
        w.grants.push({ id: `g${++w.seq}`, revoked_at: null, ...row });
        return true;
      },
      updateGrant: async (id, patch) => {
        const g = w.grants.find((x) => x.id === id);
        if (!g) throw new Error('no grant updated');
        if (patch.ends_at) g.ends_at = patch.ends_at;
        if ('revoked_at' in patch) g.revoked_at = patch.revoked_at ?? null;
      },
    },
    stripe: {
      listSubscriptions: async (c) => (w.subs[c] ?? []).map((s) => ({ ...s, metadata: { ...s.metadata } })),
      getSubscription: async (id) => {
        const s = allSubs(w).find((x) => x.id === id);
        return s ? { ...s, metadata: { ...s.metadata } } : null;
      },
      updateSubscription: async (id, params) => {
        w.subUpdates.push({ id, params: JSON.parse(JSON.stringify(params)) });
        const s = allSubs(w).find((x) => x.id === id)!;
        if (params.cancel_at !== undefined) s.cancel_at = params.cancel_at;
        if (params.cancel_at_period_end !== undefined) s.cancel_at_period_end = params.cancel_at_period_end;
        if (params.metadata) s.metadata = { ...s.metadata, ...params.metadata };
      },
      listCheckoutLineItems: async (s) => w.lineItems[s] ?? [],
      getCustomer: async (c) => w.customerMeta[c] ?? null,
      getCharge: async (id) => w.charges[id] ?? null,
      getInvoiceIdForPaymentIntent: async (pi) => w.piInvoices[pi] ?? null,
      cancelSubscriptionNow: async (id) => {
        w.canceled.push(id);
        for (const s of allSubs(w)) if (s.id === id) s.status = 'canceled';
      },
    },
    sendEmail: async (type, data) => { w.emails.push({ type, email: data.email, tier: data.tier }); },
  };
}

const profile = (id: string, extra: Partial<ProfileRow> = {}): ProfileRow => ({
  id, email: `${id}@ex.fr`, display_name: id, subscription_tier: 'free', is_subscribed: false,
  stripe_customer_id: `cus_${id}`, stripe_subscription_id: null, ...extra,
});
const evt = (id: string, type: string, object: Record<string, unknown>): StripeEventLite => ({ id, type, data: { object } });
// Subscriptions as subscriptions.retrieve/list return them: the pinned 2023-10-16 shape.
const sub = (id: string, status: string, priceId: string | null, extra: Partial<SubscriptionDetail> = {}): SubscriptionDetail => ({
  id, status, priceId, productId: 'prod_v2', created: 1, customerId: 'cus_u1', cancel_at: null, cancel_at_period_end: false,
  current_period_start: unix('2026-12-20T10:00:00Z'), current_period_end: unix('2027-01-20T10:00:00Z'), metadata: {}, ...extra,
});
const grant = (id: string, extra: Partial<Grant>): Grant => ({
  id, user_id: 'u1', level: 'essentiel', source: 'pass_3m', starts_at: T('2026-12-01T00:00:00Z'),
  ends_at: T('2027-03-01T00:00:00Z'), revoked_at: null, stripe_ref: `ref_${id}`, amount_cents: 1999, ...extra,
});
const live = (w: World) => w.grants.filter((g) => g.revoked_at === null);
const byId = (w: World, id: string) => w.grants.find((g) => g.id === id)!;
const tierWrites = (w: World) => w.profileWrites.filter((x) => 'subscription_tier' in x.patch || 'is_subscribed' in x.patch);
const kinds = (w: World) => w.alerts.map((a) => a.kind).sort();

// ── Event payloads in the endpoint's 2026-01-28.clover shape ─────
const clover = {
  /** checkout.session: unchanged between versions. */
  paySession: (id: string, meta: Record<string, string> | null, extra: Record<string, unknown> = {}) => ({
    object: 'checkout.session', id, mode: 'payment', payment_status: 'paid', status: 'complete', client_reference_id: 'u1',
    customer: 'cus_u1', amount_total: 2999, currency: 'eur', payment_intent: `pi_${id}`, subscription: null, metadata: meta, ...extra,
  }),
  subSession: (id: string, subId: string, extra: Record<string, unknown> = {}) => ({
    object: 'checkout.session', id, mode: 'subscription', payment_status: 'no_payment_required', status: 'complete',
    client_reference_id: 'u1', customer: 'cus_u1', amount_total: 0, payment_intent: null, subscription: subId, metadata: {}, ...extra,
  }),
  /** customer.subscription.*: periods live on the items in clover; the handler only reads id / customer. */
  subscription: (id: string, extra: Record<string, unknown> = {}) => ({
    object: 'subscription', id, customer: 'cus_u1', status: 'active', cancel_at: null, cancel_at_period_end: false, metadata: {},
    items: { data: [{ id: `si_${id}`, price: { id: 'price_ess_m', product: 'prod_v2' },
      current_period_start: unix('2026-12-20T10:00:00Z'), current_period_end: unix('2027-01-20T10:00:00Z') }] },
    ...extra,
  }),
  /** invoice: no top-level subscription / line.price / line.type in clover. */
  invoice: (id: string, subId: string, price: string, product: string, start: string, end: string, amount = 799, extra: Record<string, unknown> = {}) => ({
    object: 'invoice', id, customer: 'cus_u1', amount_paid: amount, status: 'paid', billing_reason: 'subscription_cycle',
    parent: { type: 'subscription_details', subscription_details: { subscription: subId, metadata: {} }, quote_details: null },
    lines: { data: [{
      object: 'line_item', id: `il_${id}`, amount, period: { start: unix(start), end: unix(end) },
      parent: { type: 'subscription_item_details', subscription_item_details: { subscription: subId, subscription_item: 'si_1', proration: false } },
      pricing: { type: 'price_details', price_details: { price, product }, unit_amount_decimal: String(amount) },
    }] },
    ...extra,
  }),
  /** charge: no `invoice` field in clover. */
  charge: (id: string, pi: string, refunded = true, extra: Record<string, unknown> = {}) => ({
    object: 'charge', id, customer: 'cus_u1', payment_intent: pi, refunded, amount: 2999, amount_refunded: refunded ? 2999 : 100, ...extra,
  }),
  dispute: (id: string, charge: string, pi: string) => ({ object: 'dispute', id, charge, payment_intent: pi, status: 'needs_response' }),
};

// The pre-2025 shape, still tolerated as a fallback.
const oldInvoice = (id: string, subId: string, price: { id: string; product: string }, start: string, end: string, amount = 799) => ({
  id, customer: 'cus_u1', subscription: subId, amount_paid: amount,
  lines: { data: [{ type: 'subscription', subscription: subId, price, period: { start: unix(start), end: unix(end) } }] },
});

// ── checkout.session.completed (payment) ─────────────────────────
Deno.test('pass checkout writes one grant; the same event delivered twice → exactly one grant; marked processed', async () => {
  const w = world({ profiles: [profile('u1')] });
  const e = evt('evt_1', 'checkout.session.completed', clover.paySession('cs_1', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(e, deps(w))).status, 200);
  const again = await handleStripeEvent(e, deps(w));
  eq([again.status, again.body], [200, 'duplicate']);
  eq(w.grants.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['complet', 'pass_3m', iso(NOW), '2027-03-20T10:00:00.000Z', 2999, 'pi_cs_1']]);
  eq(w.marked, ['evt_1']);
  eq(tierWrites(w), [], 'v2 purchases no longer write subscription_tier / is_subscribed');
});

Deno.test('a redelivery while the first run is still in progress → 409, no side effects', async () => {
  const w = world({ profiles: [profile('u1')] });
  w.processed.add('evt_ip'); // claimed by another run, not processed yet
  const r = await handleStripeEvent(evt('evt_ip', 'checkout.session.completed',
    clover.paySession('cs_ip', { level: 'complet', offer: 'pass_3m' })), deps(w));
  eq([r.status, r.body], [409, 'in_progress']);
  eq([w.grants.length, w.alerts.length, w.marked.length, w.profileWrites.length], [0, 0, 0, 0]);
  is(w.processed.has('evt_ip'), true, 'the other run\'s claim is left alone');
});

Deno.test('a retry after the first run failed and released its claim is processed normally', async () => {
  const w = world({ profiles: [profile('u1')], failGrantInsert: true });
  const e = evt('evt_rt', 'checkout.session.completed', clover.paySession('cs_rt', { level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(e, deps(w))).status, 500);
  is(w.processed.has('evt_rt'), false, 'released');
  w.failGrantInsert = false;
  const r = await handleStripeEvent(e, deps(w));
  eq([r.status, r.body], [200, 'ok']);
  eq([w.grants.length, w.marked], [1, ['evt_rt']]);
});

Deno.test('the same checkout under two event ids → one grant (unique stripe_ref)', async () => {
  const w = world({ profiles: [profile('u1')] });
  const o = clover.paySession('cs_2', { level: 'essentiel', offer: 'pass_exam' });
  is((await handleStripeEvent(evt('evt_2a', 'checkout.session.completed', o), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_2b', 'checkout.session.completed', o), deps(w))).status, 200);
  is(w.grants.length, 1);
});

Deno.test('a pass stacks after the user\'s same-level grants; other levels and revoked rows ignored', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [
      grant('a', { level: 'complet', ends_at: T('2027-01-10T10:00:00Z') }),
      grant('b', { level: 'essentiel', ends_at: T('2027-05-01T00:00:00Z') }),
      grant('c', { level: 'complet', ends_at: T('2027-09-01T00:00:00Z'), revoked_at: T('2026-12-02T00:00:00Z') }),
    ],
  });
  is((await handleStripeEvent(evt('evt_3', 'checkout.session.completed',
    clover.paySession('cs_3', { level: 'complet', offer: 'pass_3m' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_3')!;
  eq([iso(g.starts_at), iso(g.ends_at)], ['2027-01-10T10:00:00.000Z', '2027-04-10T10:00:00.000Z']);
});

Deno.test('pass with cancel_monthly_at_period_end=1 → cancel_at_period_end on active/trialing/past_due subs only', async () => {
  const w = world({
    profiles: [profile('u1')],
    subs: { cus_u1: [sub('sub_a', 'active', 'price_ess_m'), sub('sub_t', 'trialing', 'price_ess_m'),
      sub('sub_p', 'past_due', CFG.standardProductId), sub('sub_c', 'canceled', 'price_ess_m'),
      sub('sub_done', 'active', 'price_ess_m', { cancel_at_period_end: true })] },
  });
  is((await handleStripeEvent(evt('evt_4', 'checkout.session.completed',
    clover.paySession('cs_4', { level: 'essentiel', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  eq(w.subUpdates, [
    { id: 'sub_a', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } },
    { id: 'sub_t', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } },
    { id: 'sub_p', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } },
  ]);
  eq(w.canceled, []);
  is(w.grants.length, 1);
});

Deno.test('pass without the flag leaves subscriptions alone', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_a', 'active', 'price_ess_m')] } });
  is((await handleStripeEvent(evt('evt_5', 'checkout.session.completed',
    clover.paySession('cs_5', { level: 'complet', offer: 'pass_3m' })), deps(w))).status, 200);
  eq(w.subUpdates, []);
});

Deno.test('a sub that already ends at an exam date after its period end is cut back to the period end', async () => {
  const w = world({
    profiles: [profile('u1')],
    subs: { cus_u1: [sub('sub_a', 'active', 'price_ess_m', { cancel_at: unix('2027-03-01T00:00:00Z') }),
      sub('sub_b', 'active', 'price_ess_m', { cancel_at: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_5b', 'checkout.session.completed',
    clover.paySession('cs_5b', { level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  eq(w.subUpdates, [
    { id: 'sub_a', params: { cancel_at: unix('2027-01-20T10:00:00Z'), proration_behavior: 'none', metadata: { gocivique_ends_with_period: '1' } } },
    // An in-period exam cancel_at stays, but gets the durable flag so stripe-portal never moves it.
    { id: 'sub_b', params: { metadata: { gocivique_ends_with_period: '1' } } },
  ]);
});

Deno.test('a pass bought before legacy_sync waits for the Stripe paid period, not the legacy-sub backfill; sync leaves no gap', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('bf', { source: 'legacy', stripe_ref: 'legacy-sub-u1', starts_at: T('2026-12-19T00:00:00Z'), ends_at: T('2027-01-23T00:00:00Z'), amount_cents: 0 })],
    subs: { cus_u1: [sub('sub_L', 'active', null, { productId: CFG.standardProductId,
      current_period_start: unix('2026-11-28T00:00:00Z'), current_period_end: unix('2026-12-28T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_bf', 'checkout.session.completed',
    clover.paySession('cs_bf', { level: 'essentiel', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const pass = w.grants.find((g) => g.stripe_ref === 'pi_cs_bf')!;
  eq([iso(pass.starts_at), iso(pass.ends_at)], ['2026-12-28T00:00:00.000Z', '2027-03-28T00:00:00.000Z'],
    'starts at the subscription\'s current_period_end, not after the 35-day backfill');

  const d = deps(w);
  const sync: LegacySyncDeps = {
    now: () => NOW, priceMap: MAP,
    listProfilesWithCustomer: async () => w.profiles.map((p) => ({ id: p.id, stripe_customer_id: p.stripe_customer_id!, subscription_tier: p.subscription_tier })),
    listSubscriptions: d.stripe.listSubscriptions, listGrants: d.db.listGrants, insertGrant: d.db.insertGrant,
    updateGrant: (id, patch) => d.db.updateGrant(id, patch),
  };
  await runLegacySync(sync, { dryRun: false });
  const essentiel = live(w).filter((g) => g.level === 'essentiel').sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime());
  eq(essentiel.map((g) => [iso(g.starts_at), iso(g.ends_at)]), [
    ['2026-11-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'],
    ['2026-12-28T00:00:00.000Z', '2027-03-28T00:00:00.000Z'],
  ]);
  for (let i = 1; i < essentiel.length; i++) is(essentiel[i].starts_at <= essentiel[i - 1].ends_at!, true, 'no gap');
});

Deno.test('pass with starts_now over a legacy essentiel monthly → complet grant from now; the monthly ends with its period', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('L', { source: 'legacy', stripe_ref: 'in_L', starts_at: T('2026-12-05T00:00:00Z'), ends_at: T('2027-01-05T00:00:00Z'), amount_cents: 699 })],
    subs: { cus_u1: [sub('sub_L', 'active', null, { productId: CFG.standardProductId,
      current_period_start: unix('2026-12-05T00:00:00Z'), current_period_end: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_sn', 'checkout.session.completed', clover.paySession('cs_sn',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1', starts_now: '1' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_sn')!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at)], ['complet', 'pass_3m', iso(NOW), '2027-03-20T10:00:00.000Z']);
  eq(w.subUpdates, [{ id: 'sub_L', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
  eq(iso(byId(w, 'L').ends_at), '2027-01-05T00:00:00.000Z', 'the legacy grant is untouched');
});

Deno.test('pass without starts_now over a legacy essentiel monthly → starts at that monthly\'s period end', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('L', { source: 'legacy', stripe_ref: 'in_L', starts_at: T('2026-12-05T00:00:00Z'), ends_at: T('2027-01-05T00:00:00Z'), amount_cents: 699 })],
  });
  is((await handleStripeEvent(evt('evt_ns', 'checkout.session.completed', clover.paySession('cs_ns',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_ns')!;
  eq([g.level, iso(g.starts_at), iso(g.ends_at)], ['complet', '2027-01-05T00:00:00.000Z', '2027-04-05T00:00:00.000Z']);
});

Deno.test('complet monthly + pass (no starts_now) → starts at the monthly\'s end', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('M', { level: 'complet', source: 'monthly', stripe_ref: 'in_M', starts_at: T('2026-12-10T00:00:00Z'), ends_at: T('2027-01-10T00:00:00Z'), amount_cents: 1199 })],
  });
  is((await handleStripeEvent(evt('evt_cm', 'checkout.session.completed', clover.paySession('cs_cm',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_cm')!;
  eq([iso(g.starts_at), iso(g.ends_at)], ['2027-01-10T00:00:00.000Z', '2027-04-10T00:00:00.000Z']);
});

Deno.test('extension over a legacy essentiel pass adds time: complet from the pass end, one month', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('E', { level: 'essentiel', source: 'pass_3m', starts_at: T('2026-11-20T00:00:00Z'), ends_at: T('2027-02-20T00:00:00Z') })],
  });
  is((await handleStripeEvent(evt('evt_ext', 'checkout.session.completed', clover.paySession('cs_ext',
    { supabase_user_id: 'u1', level: 'complet', offer: 'extension' }, { amount_total: 999 })), deps(w))).status, 200);
  eq(live(w).map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at)]).sort(), [
    ['complet', 'extension', '2027-02-20T00:00:00.000Z', '2027-03-20T00:00:00.000Z'],
    ['essentiel', 'pass_3m', '2026-11-20T00:00:00.000Z', '2027-02-20T00:00:00.000Z'],
  ]);
  const accessEnd = Math.max(...live(w).map((g) => g.ends_at!.getTime()));
  is(new Date(accessEnd).toISOString(), '2027-03-20T00:00:00.000Z', 'access moves by one month');
});

Deno.test('extension stacks after the later of the live pass end (any level) and the complet chain', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [
      grant('E', { level: 'essentiel', source: 'pass_3m', starts_at: T('2026-11-20T00:00:00Z'), ends_at: T('2027-02-20T00:00:00Z') }),
      grant('C', { level: 'complet', source: 'pass_3m', starts_at: T('2027-02-20T00:00:00Z'), ends_at: T('2027-05-20T00:00:00Z') }),
      grant('R', { level: 'essentiel', source: 'pass_exam', ends_at: T('2027-09-01T00:00:00Z'), revoked_at: T('2026-12-01T00:00:00Z') }),
    ],
  });
  is((await handleStripeEvent(evt('evt_ext2', 'checkout.session.completed', clover.paySession('cs_ext2',
    { supabase_user_id: 'u1', level: 'complet', offer: 'extension' }, { amount_total: 999 })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_ext2')!;
  eq([iso(g.starts_at), iso(g.ends_at)], ['2027-05-20T00:00:00.000Z', '2027-06-20T00:00:00.000Z']);
});

Deno.test('premium legacy subscriber with only the backfill + pass_3m → the pass starts at the subscription current_period_end', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('bf', { level: 'complet', source: 'legacy', stripe_ref: 'legacy-sub-u1', starts_at: T('2026-12-19T00:00:00Z'), ends_at: T('2027-01-23T00:00:00Z'), amount_cents: 0 })],
    subs: { cus_u1: [sub('sub_P', 'active', null, { productId: CFG.premiumProductId,
      current_period_start: unix('2026-12-05T00:00:00Z'), current_period_end: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_pb', 'checkout.session.completed', clover.paySession('cs_pb',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_pb')!;
  eq([g.level, iso(g.starts_at), iso(g.ends_at)], ['complet', '2027-01-05T00:00:00.000Z', '2027-04-05T00:00:00.000Z']);
  eq(w.subUpdates, [{ id: 'sub_P', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
});

Deno.test('pass processed after the period rolled but before the renewal invoice.paid → starts at the new period end; the invoice grant does not overlap', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('M', { level: 'complet', source: 'monthly', stripe_ref: 'in_old', starts_at: T('2026-11-20T09:00:00Z'), ends_at: T('2026-12-20T09:00:00Z'), amount_cents: 1199 })],
    subs: { cus_u1: [sub('sub_c', 'active', 'price_com_m', {
      current_period_start: unix('2026-12-20T09:00:00Z'), current_period_end: unix('2027-01-20T09:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_race', 'checkout.session.completed', clover.paySession('cs_race',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const pass = w.grants.find((x) => x.stripe_ref === 'pi_cs_race')!;
  eq([iso(pass.starts_at), iso(pass.ends_at)], ['2027-01-20T09:00:00.000Z', '2027-04-20T09:00:00.000Z']);
  is((await handleStripeEvent(evt('evt_race_inv', 'invoice.paid', clover.invoice('in_new', 'sub_c', 'price_com_m', 'prod_v2',
    '2026-12-20T09:00:00Z', '2027-01-20T09:00:00Z', 1199)), deps(w))).status, 200);
  const inv = w.grants.find((x) => x.stripe_ref === 'in_new')!;
  eq([iso(inv.starts_at), iso(inv.ends_at)], ['2026-12-20T09:00:00.000Z', '2027-01-20T09:00:00.000Z']);
  is(inv.ends_at!.getTime() <= pass.starts_at.getTime(), true, 'no overlap');
  is(inv.ends_at!.getTime(), pass.starts_at.getTime(), 'no gap');
});

Deno.test('starts_now ignores the Stripe paid period too (the lower-level monthly is not waited for)', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('bf', { source: 'legacy', stripe_ref: 'legacy-sub-u1', starts_at: T('2026-12-19T00:00:00Z'), ends_at: T('2027-01-23T00:00:00Z'), amount_cents: 0 })],
    subs: { cus_u1: [sub('sub_L', 'active', null, { productId: CFG.standardProductId, current_period_end: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_sn2', 'checkout.session.completed', clover.paySession('cs_sn2',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1', starts_now: '1' })), deps(w))).status, 200);
  eq(iso(w.grants.find((x) => x.stripe_ref === 'pi_cs_sn2')!.starts_at), iso(NOW));
});

for (const status of ['unpaid', 'paused', 'incomplete']) {
  Deno.test(`pass with cancel_monthly_at_period_end: an open ${status} subscription is canceled now, not at period end`, async () => {
    const w = world({
      profiles: [profile('u1')],
      subs: { cus_u1: [sub('sub_x', status, 'price_ess_m'), sub('sub_a', 'active', 'price_com_m')] },
    });
    is((await handleStripeEvent(evt(`evt_st_${status}`, 'checkout.session.completed', clover.paySession(`cs_st_${status}`,
      { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
    eq(w.canceled, ['sub_x'], status);
    eq(w.subUpdates.map((u) => u.id), ['sub_a'], `${status}: only the running one is cut at period end`);
    // the non-running subscription gives no paid period to wait for: only the active one does
    eq(iso(w.grants.find((x) => x.stripe_ref === `pi_cs_st_${status}`)!.starts_at), '2027-01-20T10:00:00.000Z', status);
  });
}

Deno.test('a non-running subscription alone: canceled now, and the pass starts now', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_u', 'unpaid', 'price_ess_m')] } });
  is((await handleStripeEvent(evt('evt_un', 'checkout.session.completed', clover.paySession('cs_un',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  eq([w.canceled, w.subUpdates], [['sub_u'], []]);
  eq(iso(w.grants[0].starts_at), iso(NOW));
});

Deno.test('in-flight pre-deploy complet pass_3m session without starts_now from a legacy essentiel holder → starts at the period end, contiguous', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('L', { source: 'legacy', stripe_ref: 'in_L', starts_at: T('2026-12-05T00:00:00Z'), ends_at: T('2027-01-05T00:00:00Z'), amount_cents: 699 })],
    subs: { cus_u1: [sub('sub_L', 'active', null, { productId: CFG.standardProductId,
      current_period_start: unix('2026-12-05T00:00:00Z'), current_period_end: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_if', 'checkout.session.completed', clover.paySession('cs_if',
    { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  const g = w.grants.find((x) => x.stripe_ref === 'pi_cs_if')!;
  eq([g.level, iso(g.starts_at), iso(g.ends_at)], ['complet', '2027-01-05T00:00:00.000Z', '2027-04-05T00:00:00.000Z']);
  is(g.starts_at.getTime(), byId(w, 'L').ends_at!.getTime(), 'contiguous with the legacy period, nothing lost');
  eq(w.subUpdates.map((u) => u.id), ['sub_L']);
});

Deno.test('lifetime → complet open-ended grant, then open subscriptions canceled now', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    subs: { cus_u1: [sub('sub_1', 'active', CFG.standardProductId), sub('sub_old', 'canceled', 'price_ess_m')] },
  });
  is((await handleStripeEvent(evt('evt_6', 'checkout.session.completed',
    clover.paySession('cs_6', { level: 'complet', offer: 'lifetime', credit_cents: '0' }, { amount_total: 6999 })), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.level, g.source, g.ends_at, g.amount_cents, g.stripe_ref]), [['complet', 'lifetime', null, 6999, 'pi_cs_6']]);
  eq(w.canceled, ['sub_1']);
  eq(tierWrites(w), []);
});

Deno.test('a failed grant insert → 500, event released, subscriptions untouched', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] }, failGrantInsert: true });
  const r = await handleStripeEvent(evt('evt_7', 'checkout.session.completed',
    clover.paySession('cs_7', { level: 'complet', offer: 'lifetime' })), deps(w));
  is(r.status, 500);
  is(w.processed.has('evt_7'), false);
  eq(w.marked, []);
  eq(w.canceled, []);
});

Deno.test('100%-off promotion code: no_payment_required with amount 0 → grant (amount 0, ref cs:<id>) + alert', async () => {
  const w = world({ profiles: [profile('u1')] });
  const r = await handleStripeEvent(evt('evt_promo', 'checkout.session.completed', clover.paySession('cs_promo',
    { level: 'essentiel', offer: 'pass_3m' }, { payment_status: 'no_payment_required', amount_total: 0, payment_intent: null })), deps(w));
  is(r.status, 200);
  eq(w.grants.map((g) => [g.source, g.amount_cents, g.stripe_ref]), [['pass_3m', 0, 'cs:cs_promo']]);
  eq(kinds(w), ['zero_amount_checkout']);
});

Deno.test('upgrade_pass splits started rows, revokes and copies future rows', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [
      grant('started', {}),
      grant('future', { source: 'extension', starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z'), amount_cents: 999 }),
      grant('monthly', { source: 'monthly', ends_at: T('2027-01-01T00:00:00Z') }),
    ],
  });
  const r = await handleStripeEvent(evt('evt_8', 'checkout.session.completed',
    clover.paySession('cs_8', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700 })), deps(w));
  is(r.status, 200);
  eq([iso(byId(w, 'started').ends_at), byId(w, 'started').revoked_at], [iso(NOW), null]);
  eq(iso(byId(w, 'future').revoked_at), iso(NOW));
  eq(iso(byId(w, 'monthly').ends_at), '2027-01-01T00:00:00.000Z');
  eq(w.grants.filter((g) => g.level === 'complet').map((g) => [g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]), [
    ['pass_3m', iso(NOW), '2027-03-01T00:00:00.000Z', 700, 'pi_cs_8:started'],
    ['extension', '2027-03-01T00:00:00.000Z', '2027-04-01T00:00:00.000Z', 0, 'pi_cs_8:future'],
  ]);
  eq(w.alerts, []);
});

Deno.test('upgrade_pass with an amount that differs from credit_cents still applies, and alerts', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('started', {})] });
  const r = await handleStripeEvent(evt('evt_9', 'checkout.session.completed',
    clover.paySession('cs_9', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 650 })), deps(w));
  is(r.status, 200);
  is(w.grants.filter((g) => g.level === 'complet').length, 1);
  eq(kinds(w), ['upgrade_amount_mismatch']);
});

Deno.test('payment checkout with unknown offer → alert + 500, no grant', async () => {
  const w = world({ profiles: [profile('u1')] });
  const r = await handleStripeEvent(evt('evt_10', 'checkout.session.completed',
    clover.paySession('cs_10', { level: 'complet', offer: 'monthly' })), deps(w));
  is(r.status, 500);
  eq(kinds(w), ['invalid_checkout_metadata']);
  is(w.grants.length, 0);
});

Deno.test('an old v1 lifetime session with no offer metadata → lifetime grant (ref = payment_intent), subs canceled', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    subs: { cus_u1: [sub('sub_1', 'active', null, { productId: CFG.premiumProductId })] },
    lineItems: { cs_11: [{ priceId: CFG.lifetimePriceId, productId: CFG.lifetimeProductId }] },
  });
  const r = await handleStripeEvent(evt('evt_11', 'checkout.session.completed', clover.paySession('cs_11', null, { amount_total: 3000 })), deps(w));
  is(r.status, 200);
  eq(w.grants.map((g) => [g.level, g.source, g.ends_at, g.amount_cents, g.stripe_ref]), [['complet', 'lifetime', null, 3000, 'pi_cs_11']]);
  eq(w.canceled, ['sub_1']);
});

Deno.test('a v1 one-time payment that is not the lifetime product → alert + 500, nothing granted', async () => {
  const w = world({ profiles: [profile('u1')], lineItems: { cs_12: [{ priceId: 'price_x', productId: 'prod_x' }] } });
  const r = await handleStripeEvent(evt('evt_12', 'checkout.session.completed', clover.paySession('cs_12', {})), deps(w));
  is(r.status, 500);
  eq(kinds(w), ['lifetime_product_mismatch']);
  is(w.processed.has('evt_12'), false, 'event released so Stripe retries');
  is(w.grants.length, 0);
});

Deno.test('unpaid payment checkout grants nothing and is not an error', async () => {
  const w = world({ profiles: [profile('u1')] });
  const r = await handleStripeEvent(evt('evt_13', 'checkout.session.completed',
    clover.paySession('cs_13', { level: 'complet', offer: 'pass_3m' }, { payment_status: 'unpaid' })), deps(w));
  is(r.status, 200);
  is(w.grants.length, 0);
});

// ── subscriptions: gocivique_cancel_at / cancel_monthly_at_period_end ──
const EXAM = String(unix('2027-02-15T23:00:00Z'));
const APPLY = (at: number) => ({ cancel_at: at, proration_behavior: 'none', metadata: { gocivique_cancel_at_applied: '1' } });

Deno.test('gocivique_cancel_at applied on checkout.session.completed, then not again on subscription.created', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'trialing', 'price_ess_m', { metadata: { gocivique_cancel_at: EXAM } })] } });
  is((await handleStripeEvent(evt('evt_20', 'checkout.session.completed', clover.subSession('cs_20', 'sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_21', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, [{ id: 'sub_1', params: APPLY(Number(EXAM)) }]);
  is(w.grants.length, 0, 'the grant comes from invoice.paid');
  eq(tierWrites(w), []);
});

Deno.test('gocivique_cancel_at applied on customer.subscription.created, then not again on checkout', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { metadata: { gocivique_cancel_at: EXAM } })] } });
  is((await handleStripeEvent(evt('evt_22', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_23', 'checkout.session.completed', clover.subSession('cs_23', 'sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, [{ id: 'sub_1', params: APPLY(Number(EXAM)) }]);
});

Deno.test('customer.subscription.created after invoice.paid → exactly one subscriptions.update', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { gocivique_cancel_at: EXAM } })] } });
  is((await handleStripeEvent(evt('evt_23a', 'invoice.paid',
    clover.invoice('in_23', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_23b', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, [{ id: 'sub_1', params: APPLY(Number(EXAM)) }]);
});

Deno.test('gocivique_cancel_at is applied once ever: a resumed subscription (marker present) is not re-cut', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m',
    { metadata: { gocivique_cancel_at: EXAM, gocivique_cancel_at_applied: '1' } })] } });
  is((await handleStripeEvent(evt('evt_24r', 'invoice.paid',
    clover.invoice('in_24', 'sub_1', 'price_ess_m', 'prod_v2', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z')), deps(w))).status, 200);
  eq(w.subUpdates, []);
  eq(iso(w.grants[0].ends_at), '2027-02-20T10:00:00.000Z', 'full period: the user resumed');
});

Deno.test('cancel_at_period_end already true → gocivique_cancel_at not applied', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m',
    { cancel_at_period_end: true, metadata: { gocivique_cancel_at: EXAM } })] } });
  is((await handleStripeEvent(evt('evt_24p', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, []);
});

Deno.test('cancel_monthly_at_period_end in subscription metadata applied on checkout and subscription.created, once', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { cancel_monthly_at_period_end: '1' } })] } });
  is((await handleStripeEvent(evt('evt_24', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_25', 'checkout.session.completed', clover.subSession('cs_25', 'sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, [{ id: 'sub_1', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
});

Deno.test('a gocivique_cancel_at already in the past is not sent to Stripe; alert, event acknowledged', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { gocivique_cancel_at: '1700000000' } })] } });
  const r = await handleStripeEvent(evt('evt_26', 'customer.subscription.created', clover.subscription('sub_1')), deps(w));
  is(r.status, 200);
  eq(w.subUpdates, []);
  eq(kinds(w), ['invalid_cancel_at']);
});

Deno.test('a subscription checkout by a lifetime owner is flagged, never granted', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('life', { level: 'complet', source: 'lifetime', ends_at: null })],
    subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] },
  });
  const r = await handleStripeEvent(evt('evt_27', 'checkout.session.completed', clover.subSession('cs_27', 'sub_1')), deps(w));
  is(r.status, 200);
  eq(kinds(w), ['lifetime_owner_subscribed']);
  is(w.grants.length, 1);
});

// ── invoice.paid ────────────────────────────────────────────────
Deno.test('out of order: invoice.paid before checkout.session.completed → one grant, cancel_at applied once', async () => {
  const at = unix('2027-01-10T23:00:00Z');
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { gocivique_cancel_at: String(at) } })] } });
  const inv = clover.invoice('in_1', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z');
  is((await handleStripeEvent(evt('evt_30', 'invoice.paid', inv), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_31', 'checkout.session.completed', clover.subSession('cs_31', 'sub_1', { payment_status: 'paid' })), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_32', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['essentiel', 'monthly', '2026-12-20T10:00:00.000Z', '2027-01-10T23:00:00.000Z', 799, 'in_1']]);
  eq(w.subUpdates, [{ id: 'sub_1', params: APPLY(at) }]);
});

Deno.test('two event ids for the same invoice → one grant', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m')] } });
  const inv = clover.invoice('in_2', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 1199);
  is((await handleStripeEvent(evt('evt_33', 'invoice.paid', inv), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_34', 'invoice.paid', inv), deps(w))).status, 200);
  is(w.grants.length, 1);
});

Deno.test('legacy 6,99 € Standard subscriber without exam date: invoice.paid → essentiel legacy grant, backfill revoked, tier untouched', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true, stripe_subscription_id: 'sub_1' })],
    grants: [grant('backfill', { level: 'essentiel', source: 'legacy', starts_at: T('2026-12-21T00:00:00Z'),
      ends_at: T('2027-01-25T00:00:00Z'), stripe_ref: 'legacy-sub-u1', amount_cents: 0 })],
    subs: { cus_u1: [sub('sub_1', 'active', 'price_old_std', { productId: CFG.standardProductId })] },
  });
  const inv = clover.invoice('in_3', 'sub_1', 'price_old_std', CFG.standardProductId, '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 699);
  is((await handleStripeEvent(evt('evt_35', 'invoice.paid', inv), deps(w))).status, 200);
  eq(live(w).map((g) => [g.level, g.source, iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['essentiel', 'legacy', '2027-01-20T10:00:00.000Z', 699, 'in_3']]);
  eq(iso(w.grants.find((g) => g.stripe_ref === 'legacy-sub-u1')!.revoked_at), iso(NOW), 'backfill revoked, not deleted');
  eq(w.subUpdates, [], 'no cancel_at update');
  eq(w.profiles[0].subscription_tier, 'standard');
  eq(tierWrites(w), []);
});

Deno.test('invoice.paid in the old (2023-10-16) shape is still read', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m')] } });
  is((await handleStripeEvent(evt('evt_old', 'invoice.paid',
    oldInvoice('in_old', 'sub_1', { id: 'price_com_m', product: 'prod_v2' }, '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.level, g.stripe_ref]), [['complet', 'in_old']]);
});

Deno.test('invoice.paid with an unknown price on a subscription line → unknown_product alert + 500', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_mystery')] } });
  const r = await handleStripeEvent(evt('evt_36', 'invoice.paid',
    clover.invoice('in_4', 'sub_1', 'price_mystery', 'prod_mystery', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w));
  is(r.status, 500);
  eq(kinds(w), ['unknown_product']);
  is(w.grants.length, 0);
});

Deno.test('invoice with proration lines only → 200 + no_subscription_line alert', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] } });
  const inv = clover.invoice('in_pr', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z');
  (inv.lines.data[0] as Record<string, unknown>).parent = { type: 'invoice_item_details', invoice_item_details: { invoice_item: 'ii_1' } };
  const r = await handleStripeEvent(evt('evt_pr', 'invoice.paid', inv), deps(w));
  is(r.status, 200);
  eq(kinds(w), ['no_subscription_line']);
  is(w.grants.length, 0);
});

Deno.test('invoice.paid for a lifetime owner is skipped', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'lifetime', is_subscribed: true })], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] } });
  const r = await handleStripeEvent(evt('evt_37', 'invoice.paid',
    clover.invoice('in_5', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w));
  is(r.status, 200);
  is(w.grants.length, 0);
});

Deno.test('trial invoice (amount 0) → grant over the trial period', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'trialing', 'price_ess_m')] } });
  is((await handleStripeEvent(evt('evt_38', 'invoice.paid',
    clover.invoice('in_6', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2026-12-23T10:00:00Z', 0)), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.amount_cents, iso(g.ends_at)]), [[0, '2026-12-23T10:00:00.000Z']]);
});

// ── user resolution (c1) ─────────────────────────────────────────
Deno.test('email fallback is case-insensitive and backfills the customer id', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'Ana@Example.fr', stripe_customer_id: null })],
    customerMeta: { cus_9: { email: 'ANA@example.FR', userId: null } },
    subs: { cus_9: [sub('sub_9', 'active', 'price_ess_m', { customerId: 'cus_9' })] },
  });
  const inv = clover.invoice('in_9', 'sub_9', 'price_ess_m', 'p', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 799, { customer: 'cus_9' });
  is((await handleStripeEvent(evt('evt_40', 'invoice.paid', inv), deps(w))).status, 200);
  eq([w.profiles[0].stripe_customer_id, w.grants.length], ['cus_9', 1]);
});

Deno.test('ambiguous email match → alert + 500, never a silent 200', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'x@ex.fr', stripe_customer_id: null }), profile('u2', { email: 'X@ex.fr', stripe_customer_id: null })],
    customerMeta: { cus_9: { email: 'x@ex.fr', userId: null } },
  });
  const r = await handleStripeEvent(evt('evt_41', 'invoice.payment_failed',
    clover.invoice('in_f', 'sub_9', 'price_ess_m', 'p', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 0, { customer: 'cus_9', status: 'open' })), deps(w));
  is(r.status, 500);
  eq(kinds(w), ['unresolved_customer']);
});

Deno.test('customer metadata supabase_user_id resolves the user before email', async () => {
  const w = world({
    profiles: [profile('u1', { email: 'same@ex.fr', stripe_customer_id: null }), profile('u2', { email: 'same@ex.fr', stripe_customer_id: null })],
    customerMeta: { cus_2: { email: 'same@ex.fr', userId: 'u2' } },
    subs: { cus_2: [sub('sub_2', 'active', 'price_com_m', { customerId: 'cus_2' })] },
  });
  const inv = clover.invoice('in_10', 'sub_2', 'price_com_m', 'p', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 1199, { customer: 'cus_2' });
  is((await handleStripeEvent(evt('evt_42', 'invoice.paid', inv), deps(w))).status, 200);
  eq(w.grants.map((g) => g.user_id), ['u2']);
});

// ── subscription lifecycle ──────────────────────────────────────
Deno.test('payment_failed only emails; access continues on the existing grant', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('m', { level: 'complet', source: 'monthly', stripe_ref: 'in_x' })] });
  is((await handleStripeEvent(evt('evt_50', 'invoice.payment_failed',
    clover.invoice('in_y', 'sub_1', 'price_com_m', 'p', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 0, { status: 'open' })), deps(w))).status, 200);
  eq(w.emails.map((m) => [m.type, m.tier]), [['payment_failed', 'premium']]);
  eq(live(w).length, 1);
  eq(tierWrites(w), []);
});

Deno.test('subscription.updated / deleted change no grant; deletion with no active grant emails', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('m', { source: 'monthly', ends_at: T('2027-01-20T10:00:00Z') })] });
  is((await handleStripeEvent(evt('evt_51', 'customer.subscription.updated', clover.subscription('sub_1', { status: 'canceled' })), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_52', 'customer.subscription.deleted', clover.subscription('sub_1', { status: 'canceled' })), deps(w))).status, 200);
  eq(w.emails, [], 'paid period still running: no email');
  eq(iso(w.grants[0].ends_at), '2027-01-20T10:00:00.000Z');
  w.grants[0].ends_at = T('2026-12-20T09:00:00Z');
  is((await handleStripeEvent(evt('evt_53', 'customer.subscription.deleted', clover.subscription('sub_1', { status: 'canceled' })), deps(w))).status, 200);
  eq(w.emails.map((m) => [m.type, m.tier]), [['subscription_cancelled', 'standard']]);
  eq(tierWrites(w), []);
});

Deno.test('no subscription_cancelled email when the deletion follows a refund revocation', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('m', { level: 'complet', source: 'monthly', stripe_ref: 'in_m' })],
    subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m')] }, piInvoices: { pi_m: 'in_m' } });
  is((await handleStripeEvent(evt('evt_54', 'charge.refunded', clover.charge('ch_m', 'pi_m')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_55', 'customer.subscription.deleted', clover.subscription('sub_1', { status: 'canceled' })), deps(w))).status, 200);
  eq(w.emails, []);
});

Deno.test('emailTier ignores revoked rows and handles open-ended rows', async () => {
  const w = world({ profiles: [profile('u1')], grants: [
    grant('rev', { level: 'complet', source: 'monthly', ends_at: T('2027-05-01T00:00:00Z'), revoked_at: T('2026-11-01T00:00:00Z') }),
    grant('a', { level: 'essentiel', source: 'legacy', ends_at: null, stripe_ref: 'x' }),
    grant('b', { level: 'essentiel', source: 'legacy', ends_at: null, stripe_ref: 'y' }),
  ] });
  w.profiles[0].subscription_tier = 'free';
  is((await handleStripeEvent(evt('evt_56', 'invoice.payment_failed',
    clover.invoice('in_z', 'sub_1', 'price_ess_m', 'p', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 0)), deps(w))).status, 200);
  eq(w.emails.map((m) => m.tier), ['standard']);
});

Deno.test('subscription events never touch a lifetime owner', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'lifetime', is_subscribed: true })] });
  is((await handleStripeEvent(evt('l-upd', 'customer.subscription.updated', clover.subscription('sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('l-del', 'customer.subscription.deleted', clover.subscription('sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('l-fail', 'invoice.payment_failed',
    clover.invoice('in_l', 'sub_1', 'price_ess_m', 'p', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 0)), deps(w))).status, 200);
  is(w.profiles[0].subscription_tier, 'lifetime');
  eq(w.emails, []);
});

// ── refunds and disputes ────────────────────────────────────────
Deno.test('full refund of a pass revokes that grant only, cancels open subs, resets the profile tier', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('pass', { stripe_ref: 'pi_pass' }), grant('other', { level: 'complet', stripe_ref: 'pi_other' })],
    subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] },
  });
  const r = await handleStripeEvent(evt('evt_60', 'charge.refunded', clover.charge('ch_1', 'pi_pass')), deps(w));
  is(r.status, 200);
  eq(live(w).map((g) => g.id), ['other']);
  eq(iso(byId(w, 'pass').revoked_at), iso(NOW));
  eq(w.canceled, ['sub_1']);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
  eq(kinds(w), ['access_revoked_refund']);
});

Deno.test('refund of a monthly invoice (clover charge, no invoice field) finds the invoice via the PaymentIntent', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('m', { source: 'monthly', stripe_ref: 'in_7' }), grant('p', { stripe_ref: 'pi_p' })],
    piInvoices: { pi_for_invoice: 'in_7' } });
  is((await handleStripeEvent(evt('evt_61', 'charge.refunded', clover.charge('ch_2', 'pi_for_invoice')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['p']);
});

Deno.test('refund in the old charge shape (charge.invoice) still matches the invoice grant', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('m', { source: 'monthly', stripe_ref: 'in_8' }), grant('p', { stripe_ref: 'pi_p' })] });
  is((await handleStripeEvent(evt('evt_61o', 'charge.refunded', clover.charge('ch_2o', 'pi_x', true, { invoice: 'in_8' })), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['p']);
});

Deno.test('refund of an upgrade revokes complet and gives the essentiel pass back until its end', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('ess', { stripe_ref: 'pi_ess' })] });
  await handleStripeEvent(evt('e_up', 'checkout.session.completed',
    clover.paySession('cs_up', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700, payment_intent: 'pi_up' })), deps(w));
  eq(iso(byId(w, 'ess').ends_at), iso(NOW), 'cut at the upgrade');
  is((await handleStripeEvent(evt('e_rf', 'charge.refunded', clover.charge('ch_up', 'pi_up')), deps(w))).status, 200);
  eq(live(w).map((g) => [g.id, g.level, iso(g.starts_at), iso(g.ends_at)]),
    [['ess', 'essentiel', '2026-12-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z']]);
  eq(w.grants.filter((g) => g.level === 'complet').map((g) => iso(g.revoked_at)), [iso(NOW)]);
});

Deno.test('refund of an upgrade un-revokes a future-starting stacked essentiel pass', async () => {
  const w = world({ profiles: [profile('u1')], grants: [
    grant('ess', { stripe_ref: 'pi_ess' }),
    grant('next', { source: 'extension', starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z'), stripe_ref: 'pi_next' }),
  ] });
  await handleStripeEvent(evt('e_up2', 'checkout.session.completed',
    clover.paySession('cs_up2', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700, payment_intent: 'pi_up2' })), deps(w));
  eq(iso(byId(w, 'next').revoked_at), iso(NOW));
  is((await handleStripeEvent(evt('e_rf2', 'charge.refunded', clover.charge('ch_up2', 'pi_up2')), deps(w))).status, 200);
  eq(live(w).map((g) => [g.id, iso(g.ends_at)]), [['ess', '2027-03-01T00:00:00.000Z'], ['next', '2027-04-01T00:00:00.000Z']]);
  is(w.grants.filter((g) => g.level === 'complet' && g.revoked_at === null).length, 0);
});

Deno.test('refund of the original essentiel pass after an upgrade revokes it and its complet copy only', async () => {
  const w = world({ profiles: [profile('u1')], grants: [
    grant('ess', { stripe_ref: 'pi_ess' }),
    grant('m', { source: 'monthly', stripe_ref: 'in_x', starts_at: T('2026-12-01T00:00:00Z'), ends_at: T('2027-01-01T00:00:00Z') }),
  ] });
  await handleStripeEvent(evt('e_up3', 'checkout.session.completed',
    clover.paySession('cs_up3', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700, payment_intent: 'pi_up3' })), deps(w));
  is((await handleStripeEvent(evt('e_rf3', 'charge.refunded', clover.charge('ch_ess', 'pi_ess')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['m'], 'the separate essentiel monthly stays');
  eq(kinds(w), ['access_revoked_refund']);
});

Deno.test('a dispute after a full refund of the same charge revokes nothing else', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('p', { stripe_ref: 'pi_p' }), grant('q', { stripe_ref: 'pi_q', level: 'complet' })],
    charges: { ch_p: { customerId: 'cus_u1', refunded: true, paymentIntentId: 'pi_p', invoiceId: null } },
  });
  await handleStripeEvent(evt('e_r', 'charge.refunded', clover.charge('ch_p', 'pi_p')), deps(w));
  is((await handleStripeEvent(evt('e_d', 'charge.dispute.created', clover.dispute('dp_1', 'ch_p', 'pi_p')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['q']);
  eq(kinds(w), ['access_revoked_dispute', 'access_revoked_refund']);
});

Deno.test('a dispute on an expired pass revokes nothing else; lifetime survives and the tier is kept', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'lifetime', is_subscribed: true })], grants: [
    grant('old', { stripe_ref: 'pi_old', starts_at: T('2026-08-01T00:00:00Z'), ends_at: T('2026-11-01T00:00:00Z') }),
    grant('life', { level: 'complet', source: 'lifetime', ends_at: null, stripe_ref: 'pi_life' }),
  ], charges: { ch_old: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_old', invoiceId: null } } });
  is((await handleStripeEvent(evt('e_d2', 'charge.dispute.created', clover.dispute('dp_2', 'ch_old', 'pi_old')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['life']);
  is(iso(byId(w, 'old').revoked_at), iso(NOW));
  is(w.profiles[0].subscription_tier, 'lifetime');
});

Deno.test('refund for a lifetime owner of an old charge with no grant → alert only, lifetime kept', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'lifetime' })],
    grants: [grant('ll', { level: 'complet', source: 'legacy', ends_at: null, stripe_ref: 'legacy-lifetime-u1' })],
    subs: { cus_u1: [sub('sub_x', 'active', 'price_ess_m')] } });
  is((await handleStripeEvent(evt('e_ll', 'charge.refunded', clover.charge('ch_ll', 'pi_old_monthly')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['ll']);
  is(w.profiles[0].subscription_tier, 'lifetime');
  eq(w.canceled, []);
  eq(kinds(w), ['refund_no_matching_grant']);
});

Deno.test('refund with no matching grant at all revokes every live grant and alerts', async () => {
  const w = world({
    profiles: [profile('u1')],
    grants: [grant('a', {}), grant('fut', { starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z') }),
      grant('old', { ends_at: T('2026-12-01T00:00:00Z') })],
  });
  is((await handleStripeEvent(evt('evt_62', 'charge.refunded', clover.charge('ch_3', 'pi_unknown')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['old'], 'expired rows are left as they are');
  eq(kinds(w), ['access_revoked_refund', 'refund_no_matching_grant']);
});

Deno.test('a retry after cancelSubscriptionNow / updateProfile threw revokes nothing extra', async () => {
  for (const failing of ['cancel', 'profile'] as const) {
    const w = world({ profiles: [profile('u1')], grants: [grant('p', { stripe_ref: 'pi_p' }), grant('m', { source: 'monthly', stripe_ref: 'in_m' })],
      subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m')] } });
    const d = deps(w);
    let fail = true;
    if (failing === 'cancel') {
      const orig = d.stripe.cancelSubscriptionNow;
      d.stripe.cancelSubscriptionNow = async (id) => { if (fail) { fail = false; throw new Error('stripe 500'); } return await orig(id); };
    } else {
      const orig = d.db.updateProfile;
      d.db.updateProfile = async (id, patch) => { if (fail) { fail = false; throw new Error('db 500'); } return await orig(id, patch); };
    }
    const e = evt(`e_retry_${failing}`, 'charge.refunded', clover.charge('ch_p', 'pi_p'));
    is((await handleStripeEvent(e, d)).status, 500, failing);
    is((await handleStripeEvent(e, d)).status, 200, failing);
    eq(live(w).map((g) => g.id), ['m'], failing);
    eq(w.canceled, ['sub_1'], failing);
  }
});

Deno.test('partial refund only alerts', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('p', { stripe_ref: 'pi_p' })] });
  is((await handleStripeEvent(evt('evt_63', 'charge.refunded', clover.charge('ch_4', 'pi_p', false)), deps(w))).status, 200);
  eq(live(w).length, 1);
  eq(kinds(w), ['partial_refund']);
});

Deno.test('dispute revokes the disputed payment\'s grant; subs canceled on the charge\'s own customer', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true, stripe_customer_id: 'cus_profile' })],
    grants: [grant('p', { stripe_ref: 'pi_p' }), grant('q', { stripe_ref: 'pi_q' })],
    subs: { cus_charge: [sub('sub_c', 'active', 'price_com_m')], cus_profile: [sub('sub_p', 'active', 'price_com_m')] },
    customerMeta: { cus_charge: { email: null, userId: 'u1' } },
    charges: { ch_5: { customerId: 'cus_charge', refunded: false, paymentIntentId: 'pi_p', invoiceId: null } },
  });
  is((await handleStripeEvent(evt('evt_64', 'charge.dispute.created', clover.dispute('dp_1', 'ch_5', 'pi_p')), deps(w))).status, 200);
  eq(live(w).map((g) => g.id), ['q']);
  eq(w.canceled, ['sub_c']);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
  eq(kinds(w), ['access_revoked_dispute']);
});

Deno.test('unhandled event types are acknowledged', async () => {
  const r = await handleStripeEvent(evt('e9', 'customer.created', {}), deps(world()));
  is(r.status, 200);
});
