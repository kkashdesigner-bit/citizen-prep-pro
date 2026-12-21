import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import type { ExistingGrant, GrantRow, PriceMap, ReferralLite, SubscriptionDetail } from './grants.ts';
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
  /** Invoice → its subscription and subscription-line period start (pinned invoice shape). */
  invoicePeriods: Record<string, { subscriptionId: string; periodStart: number }>;
  canceled: string[];
  subUpdates: { id: string; params: Record<string, unknown> }[];
  profileWrites: { id: string; patch: Record<string, unknown> }[];
  failGrantInsert: boolean;
  seq: number;
  referrals: (ReferralLite & { converted_at: Date | null })[];
  /** Payment refs (payment_intent or invoice id) Stripe reports as fully refunded / disputed. */
  fullyRefunded: string[];
  disputed: string[];
  /** Dispute status per payment ref (default 'needs_response' for refs in `disputed`). */
  disputeStatus: Record<string, string>;
  /** Invoice ids per subscription (besides the emitted ones), as Stripe's invoice list returns them. */
  subInvoices: Record<string, string[]>;
  /** Invoices Stripe creates in reply to a trial_end update (delivered by the test when it wants). */
  emittedInvoices: Record<string, unknown>[];
}

function world(partial: Partial<World> = {}): World {
  return {
    profiles: [], grants: [], processed: new Set(), marked: [], alerts: [], emails: [], subs: {}, lineItems: {},
    customerMeta: {}, charges: {}, piInvoices: {}, canceled: [], subUpdates: [], profileWrites: [], failGrantInsert: false, seq: 0, referrals: [], fullyRefunded: [], disputed: [], disputeStatus: {}, subInvoices: {}, emittedInvoices: [], invoicePeriods: {},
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
      // billing_alerts is unique on (event_id, kind): the insert is ignored on a duplicate.
      insertAlert: async (eventId, kind, details) => {
        if (!w.alerts.some((a) => a.eventId === eventId && a.kind === kind)) w.alerts.push({ eventId, kind, details });
      },
      listGrants: async (userId) => w.grants.filter((g) => g.user_id === userId).map((g) => ({ ...g })),
      insertGrant: async (row: GrantRow) => {
        if (w.failGrantInsert) throw new Error('db down');
        if (!(row.ends_at === null || row.ends_at.getTime() > row.starts_at.getTime())) throw new Error('period check');
        if (w.grants.some((g) => g.stripe_ref === row.stripe_ref)) return false;
        w.grants.push({ id: `g${++w.seq}`, revoked_at: null, created_at: new Date(NOW.getTime()), ...row });
        return true;
      },
      updateGrant: async (id, patch) => {
        const g = w.grants.find((x) => x.id === id);
        if (!g) throw new Error('no grant updated');
        if (patch.starts_at) g.starts_at = patch.starts_at;
        if (patch.ends_at) g.ends_at = patch.ends_at;
        if ('revoked_at' in patch) g.revoked_at = patch.revoked_at ?? null;
      },
      getReferralForReferred: (userId) => {
        const r = w.referrals.find((x) => x.referred_user_id === userId);
        return Promise.resolve(r ? { ...r } : null);
      },
      claimReferralReward: (id, rewardRef) => {
        const r = w.referrals.find((x) => x.id === id && x.status === 'linked' && (x.reward_ref === null || x.reward_ref === rewardRef));
        if (r) r.reward_ref = rewardRef;
        return Promise.resolve(!!r);
      },
      markReferralConverted: (id, rewardRef, at) => {
        const r = w.referrals.find((x) => x.id === id && x.status === 'linked' && x.reward_ref === rewardRef);
        if (r) Object.assign(r, { status: 'converted', converted_at: at });
        return Promise.resolve(!!r);
      },
      listConvertedReferralsAsReferrer: (referrerId) =>
        Promise.resolve(w.referrals.filter((x) => x.referrer_user_id === referrerId && x.status === 'converted').map((x) => ({ ...x }))),
      recordReferralPush: (id, role, subscriptionId, from, to) => {
        const r = w.referrals.find((x) => x.id === id);
        if (!r) return Promise.reject(new Error('no referral'));
        Object.assign(r, { [`${role}_push_sub`]: subscriptionId, [`${role}_push_from`]: from, [`${role}_push_to`]: to });
        return Promise.resolve();
      },
      clearReferralPush: (id, role) => {
        const r = w.referrals.find((x) => x.id === id);
        if (r) Object.assign(r, { [`${role}_push_sub`]: null, [`${role}_push_from`]: null, [`${role}_push_to`]: null });
        return Promise.resolve();
      },
      findReferralByRewardRef: (refs) => {
        const r = w.referrals.find((x) => x.reward_ref !== null && refs.includes(x.reward_ref));
        return Promise.resolve(r ? { ...r } : null);
      },
    },
    stripe: {
      listSubscriptions: async (c) => (w.subs[c] ?? []).map((s) => ({ ...s, metadata: { ...s.metadata } })),
      getSubscription: async (id) => {
        const s = allSubs(w).find((x) => x.id === id);
        return s ? { ...s, metadata: { ...s.metadata } } : null;
      },
      updateSubscription: async (id, params) => {
        // Stripe rejects the whole request on an over-long metadata key or value.
        for (const [k, v] of Object.entries(params.metadata ?? {})) {
          if (k.length > 40) throw new Error('Metadata keys can have up to 40 characters');
          if (String(v).length > 500) throw new Error('Metadata values can have up to 500 characters');
        }
        w.subUpdates.push({ id, params: JSON.parse(JSON.stringify(params)) });
        const s = allSubs(w).find((x) => x.id === id)!;
        if (params.cancel_at !== undefined) {
          s.cancel_at = params.cancel_at;
          // Stripe: an in-period cancel_at shortens the current period to it at once.
          if (s.current_period_end !== null && params.cancel_at < s.current_period_end) s.current_period_end = params.cancel_at;
        }
        if (params.cancel_at_period_end !== undefined) s.cancel_at_period_end = params.cancel_at_period_end;
        if (params.trial_end !== undefined) {
          // Stripe: the subscription is in trial until trial_end, which ends the current period;
          // a trial_end after cancel_at is accepted, the period is cut to cancel_at.
          const end = s.cancel_at !== null && s.cancel_at < params.trial_end ? s.cancel_at : params.trial_end;
          s.status = 'trialing';
          s.trial_end = params.trial_end;
          s.current_period_end = end;
          // ... and a few seconds later issues a 0 € invoice for [now, end] (billing_reason subscription_update).
          const customer = Object.entries(w.subs).find(([, list]) => list.some((x) => x.id === id))?.[0] ?? 'cus_u1';
          w.emittedInvoices.push(clover.invoice(`in_upd_${w.emittedInvoices.length + 1}`, id, s.priceId ?? 'price_com_m', 'prod_v2',
            iso(NOW)!, new Date(end * 1000).toISOString(), 0,
            { customer, billing_reason: 'subscription_update', created: Math.floor(NOW.getTime() / 1000) + 3 }));
        }
        if (params.metadata) {
          s.metadata = { ...s.metadata, ...params.metadata };
          for (const [k, v] of Object.entries(params.metadata)) if (v === '') delete s.metadata[k]; // Stripe: '' removes a key
        }
      },
      listCheckoutLineItems: async (s) => w.lineItems[s] ?? [],
      getCustomer: async (c) => w.customerMeta[c] ?? null,
      getCharge: async (id) => w.charges[id] ?? null,
      getInvoiceIdForPaymentIntent: async (pi) => w.piInvoices[pi] ?? null,
      getInvoiceSubscriptionPeriod: (invoiceId) => Promise.resolve(w.invoicePeriods[invoiceId] ?? null),
      chargeState: (p) => {
        // Real lookup order: the payment_intent's charge; the invoice's only without a payment_intent.
        const ref = p.paymentIntentId ?? p.invoiceId;
        if (!ref) return Promise.resolve({ refunded: false, disputeStatus: null });
        const disputeStatus = w.disputeStatus[ref] ?? (w.disputed.includes(ref) ? 'needs_response' : null);
        return Promise.resolve({ refunded: w.fullyRefunded.includes(ref), disputeStatus });
      },
      listInvoiceIds: (subscriptionId) => Promise.resolve([
        ...(w.subInvoices[subscriptionId] ?? []),
        ...w.emittedInvoices.filter((i) => (i.parent as { subscription_details: { subscription: string } }).subscription_details.subscription === subscriptionId)
          .map((i) => String(i.id)),
      ]),
      cancelSubscriptionNow: async (id) => {
        w.canceled.push(id);
        for (const s of allSubs(w)) if (s.id === id) s.status = 'canceled';
      },
    },
    sendEmail: (type, data) => {
      if (type === 'billing_alert') {
        // send-email's billing_alert contract: recipient, and kind + event inside details.
        const d = data.details as Record<string, unknown> | undefined;
        if (typeof data.email !== 'string' || !d || typeof d.kind !== 'string' || typeof d.event !== 'string') {
          return Promise.reject(new Error(`bad billing_alert payload ${JSON.stringify(data)}`));
        }
      }
      w.emails.push({ type, email: data.email, tier: data.tier });
      return Promise.resolve();
    },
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

Deno.test('a sub that already has a cancel_at after its period end is cut back to the period end', async () => {
  const w = world({
    profiles: [profile('u1')],
    subs: { cus_u1: [sub('sub_a', 'active', 'price_ess_m', { cancel_at: unix('2027-03-01T00:00:00Z') }),
      sub('sub_b', 'active', 'price_ess_m', { cancel_at: unix('2027-01-05T00:00:00Z') })] },
  });
  is((await handleStripeEvent(evt('evt_5b', 'checkout.session.completed',
    clover.paySession('cs_5b', { level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' })), deps(w))).status, 200);
  eq(w.subUpdates, [
    { id: 'sub_a', params: { cancel_at: unix('2027-01-20T10:00:00Z'), proration_behavior: 'none', metadata: { gocivique_ends_with_period: '1' } } },
    // An in-period cancel_at stays, and gets the ends-with-period flag.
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

// ── subscriptions: no end date from the webhook; cancel_monthly_at_period_end ──
// A monthly renews until the customer cancels. Subscriptions made by an earlier
// checkout may still carry exam-date metadata: the webhook ignores it.
const EXAM_META = { gocivique_cancel_at: String(unix('2027-01-10T23:00:00Z')), gocivique_exam_date: '2027-01-10' };
const noCancelAtSent = (w: World) => w.subUpdates.every((u) => !('cancel_at' in u.params));

Deno.test('a user with an exam date: checkout.session.completed and subscription.created set no cancel_at', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'trialing', 'price_ess_m', { metadata: { ...EXAM_META } })] } });
  is((await handleStripeEvent(evt('evt_20', 'checkout.session.completed', clover.subSession('cs_20', 'sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_21', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, []);
  eq(kinds(w), []);
  is(w.subs.cus_u1[0].cancel_at, null);
  is(w.grants.length, 0, 'the grant comes from invoice.paid');
  eq(tierWrites(w), []);
});

Deno.test('a user with an exam date: invoice.paid sets no cancel_at and grants the full period', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { ...EXAM_META } })] } });
  is((await handleStripeEvent(evt('evt_22', 'invoice.paid',
    clover.invoice('in_22', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_23', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, []);
  eq(kinds(w), []);
  is(w.subs.cus_u1[0].cancel_at, null);
  eq(w.grants.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.stripe_ref]),
    [['essentiel', 'monthly', '2026-12-20T10:00:00.000Z', '2027-01-20T10:00:00.000Z', 'in_22']]);
});

Deno.test('a monthly invoice.paid after the exam date still writes a normal renewal grant', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', {
    metadata: { ...EXAM_META, gocivique_cancel_at_applied: '1' },
    current_period_start: unix('2027-01-20T10:00:00Z'), current_period_end: unix('2027-02-20T10:00:00Z') })] } });
  is((await handleStripeEvent(evt('evt_24r', 'invoice.paid',
    clover.invoice('in_24', 'sub_1', 'price_com_m', 'prod_v2', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 1199)), deps(w))).status, 200);
  eq(w.subUpdates, []);
  eq(kinds(w), []);
  eq(w.grants.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['complet', 'monthly', '2027-01-20T10:00:00.000Z', '2027-02-20T10:00:00.000Z', 1199, 'in_24']]);
});

Deno.test('a cancel_at Stripe already has is left as it is, and still caps the grant', async () => {
  const at = unix('2027-01-10T23:00:00Z');
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { cancel_at: at })] } });
  is((await handleStripeEvent(evt('evt_24c', 'invoice.paid',
    clover.invoice('in_24c', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_24d', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, []);
  is(w.subs.cus_u1[0].cancel_at, at);
  eq(iso(w.grants[0].ends_at), '2027-01-10T23:00:00.000Z');
});

Deno.test('cancel_monthly_at_period_end in subscription metadata applied on checkout and subscription.created, once', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { cancel_monthly_at_period_end: '1' } })] } });
  is((await handleStripeEvent(evt('evt_24', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_25', 'checkout.session.completed', clover.subSession('cs_25', 'sub_1')), deps(w))).status, 200);
  eq(w.subUpdates, [{ id: 'sub_1', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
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
Deno.test('out of order: invoice.paid before checkout.session.completed → one grant, no subscription update', async () => {
  const w = world({ profiles: [profile('u1')], subs: { cus_u1: [sub('sub_1', 'active', 'price_ess_m', { metadata: { ...EXAM_META } })] } });
  const inv = clover.invoice('in_1', 'sub_1', 'price_ess_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z');
  is((await handleStripeEvent(evt('evt_30', 'invoice.paid', inv), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_31', 'checkout.session.completed', clover.subSession('cs_31', 'sub_1', { payment_status: 'paid' })), deps(w))).status, 200);
  is((await handleStripeEvent(evt('evt_32', 'customer.subscription.created', clover.subscription('sub_1')), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['essentiel', 'monthly', '2026-12-20T10:00:00.000Z', '2027-01-20T10:00:00.000Z', 799, 'in_1']]);
  eq(w.subUpdates, []);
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
Deno.test('full refund of a pass revokes that grant only, cancels open subs; the tier is kept while another grant is live', async () => {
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
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['standard', true], 'other is still live');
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

Deno.test('unmatched refund: alert only — no revoke, no cancel, no profile change; one alert row and one structured log line', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('a', {}), grant('fut', { starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z') }),
      grant('old', { ends_at: T('2026-12-01T00:00:00Z') })],
    subs: { cus_u1: [sub('sub_open', 'active', 'price_com_m')] },
  });
  const d = deps(w);
  const logs: string[] = [];
  d.log = (m) => logs.push(m);
  is((await handleStripeEvent(evt('evt_62', 'charge.refunded', clover.charge('ch_3', 'pi_unknown')), d)).status, 200);
  eq(live(w).map((g) => g.id).sort(), ['a', 'fut', 'old']);
  eq([w.canceled, w.profileWrites, w.subUpdates], [[], [], []]);
  eq(kinds(w), ['refund_no_matching_grant']);
  eq(w.alerts[0].details.charge, 'ch_3');
  const lines = logs.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.type === 'billing_alert');
  eq(lines, [{ type: 'billing_alert', kind: 'refund_no_matching_grant', event: 'evt_62', profile: 'u1', charge: 'ch_3',
    payment_intent: 'pi_unknown', invoice: null }]);
  eq(w.emails, [], 'no BILLING_ALERT_EMAIL: row only');
});

Deno.test('a retry after cancelSubscriptionNow / updateProfile threw revokes nothing extra', async () => {
  for (const failing of ['cancel', 'profile'] as const) {
    // m has ended: no live grant is left after the refund, so the profile is reset (and may fail)
    const w = world({ profiles: [profile('u1')], grants: [grant('p', { stripe_ref: 'pi_p' }),
      grant('m', { source: 'monthly', stripe_ref: 'in_m', starts_at: T('2026-11-01T00:00:00Z'), ends_at: T('2026-12-01T00:00:00Z') })],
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

Deno.test('dispute revokes the disputed payment\'s grant; subs canceled on the charge\'s own customer; tier kept while q is live', async () => {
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
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['premium', true]);
  eq(kinds(w), ['access_revoked_dispute']);
});

Deno.test('unhandled event types are acknowledged', async () => {
  const r = await handleStripeEvent(evt('e9', 'customer.created', {}), deps(world()));
  is(r.status, 200);
});

// ── referral reward ─────────────────────────────────────────────
// u1 (customer cus_u1) was referred by r1 on 2026-12-15.
const LINK_AT = T('2026-12-15T00:00:00Z');
// Full uuids, so the push key's dash strip and restore run end to end.
const RF1 = 'aaaaaaaa-1111-4111-8111-000000000001';
const RF2 = 'aaaaaaaa-2222-4222-8222-000000000002';
const keyOf = (referralId: string) => `gc_rp_${referralId.replace(/-/g, '')}`;
const referral = (extra: Partial<World['referrals'][number]> = {}): World['referrals'][number] => ({
  id: RF1, referrer_user_id: 'r1', referred_user_id: 'u1', status: 'linked', created_at: LINK_AT,
  converted_at: null, reward_ref: null,
  referrer_push_sub: null, referrer_push_from: null, referrer_push_to: null,
  referred_push_sub: null, referred_push_from: null, referred_push_to: null, ...extra,
});
const refWorld = (partial: Partial<World> = {}) => world({
  profiles: [profile('u1'), profile('r1')],
  referrals: [referral()],
  // will not renew (cancel at period end): the reward is a grant
  subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })] },
  ...partial,
});
const rewards = (w: World) => w.grants.filter((g) => g.source === 'referral')
  .map((g) => [g.user_id, g.level, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref, g.revoked_at === null]);
const linkState = (w: World) => w.referrals.map((r) => [r.status, iso(r.converted_at), r.reward_ref]);
const comInvoice = (id: string, amount = 1199) =>
  clover.invoice(id, 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', amount);

Deno.test('referral: first paid invoice → one complet month each, stacked after each person\'s complet end; link converted', async () => {
  const w = refWorld({ grants: [grant('rp', { user_id: 'r1', level: 'complet', starts_at: T('2026-11-10T00:00:00Z'), ends_at: T('2027-02-10T00:00:00Z') })] });
  is((await handleStripeEvent(evt('e_r1', 'invoice.paid', comInvoice('in_r1')), deps(w))).status, 200);
  eq(rewards(w), [
    ['u1', 'complet', '2027-01-20T10:00:00.000Z', '2027-02-20T10:00:00.000Z', 0, `referral:${RF1}:u1`, true],
    ['r1', 'complet', '2027-02-10T00:00:00.000Z', '2027-03-10T00:00:00.000Z', 0, `referral:${RF1}:r1`, true],
  ]);
  eq(linkState(w), [['converted', iso(NOW), 'in_r1']]);
});

Deno.test('referral: one-time checkout payment → same reward, reward_ref = payment_intent', async () => {
  const w = refWorld({ subs: {} });
  const e = evt('e_r2', 'checkout.session.completed', clover.paySession('cs_r2', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(e, deps(w))).status, 200);
  eq(rewards(w), [
    ['u1', 'complet', '2027-03-20T10:00:00.000Z', '2027-04-20T10:00:00.000Z', 0, `referral:${RF1}:u1`, true],
    ['r1', 'complet', iso(NOW), '2027-01-20T10:00:00.000Z', 0, `referral:${RF1}:r1`, true],
  ]);
  eq(linkState(w), [['converted', iso(NOW), 'pi_cs_r2']]);
});

Deno.test('referral: subscription checkout + its invoice → rewarded once; a later renewal adds nothing', async () => {
  const w = refWorld();
  is((await handleStripeEvent(evt('e_r3a', 'checkout.session.completed', clover.subSession('cs_r3', 'sub_1', { amount_total: 1199 })), deps(w))).status, 200);
  eq(rewards(w), [], 'the subscription checkout itself rewards nothing');
  is((await handleStripeEvent(evt('e_r3b', 'invoice.paid', comInvoice('in_r3')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_r3c', 'invoice.paid',
    clover.invoice('in_r3n', 'sub_1', 'price_com_m', 'prod_v2', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 1199)), deps(w))).status, 200);
  eq(rewards(w).map((r) => r[0]), ['u1', 'r1']);
  eq(linkState(w), [['converted', iso(NOW), 'in_r3']]);
});

Deno.test('referral: a 0 € invoice (trial) rewards nothing; the first paid one does', async () => {
  const w = refWorld();
  is((await handleStripeEvent(evt('e_r4a', 'invoice.paid', comInvoice('in_trial', 0)), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  is((await handleStripeEvent(evt('e_r4b', 'invoice.paid',
    clover.invoice('in_paid', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-23T10:00:00Z', '2027-01-23T10:00:00Z', 1199)), deps(w))).status, 200);
  eq(rewards(w).map((r) => r[0]), ['u1', 'r1']);
  eq(linkState(w), [['converted', iso(NOW), 'in_paid']]);
});

Deno.test('referral: replays (same event, other event for the same invoice, crash before the link update) → no duplicate', async () => {
  const w = refWorld();
  const e = evt('e_r5', 'invoice.paid', comInvoice('in_r5'));
  is((await handleStripeEvent(e, deps(w))).status, 200);
  is((await handleStripeEvent(e, deps(w))).body, 'duplicate');
  is((await handleStripeEvent(evt('e_r5b', 'invoice.paid', comInvoice('in_r5')), deps(w))).status, 200);
  // grants written, link update lost: the retry writes nothing new and converts the link
  w.referrals[0].status = 'linked';
  is((await handleStripeEvent(evt('e_r5c', 'invoice.paid', comInvoice('in_r5')), deps(w))).status, 200);
  eq(rewards(w).map((r) => r[5]), [`referral:${RF1}:u1`, `referral:${RF1}:r1`]);
  eq(linkState(w), [['converted', iso(NOW), 'in_r5']]);
  eq(w.alerts, []);
});

Deno.test('referral: lifetime referrer gets no grant', async () => {
  const w = refWorld({ profiles: [profile('u1'), profile('r1', { subscription_tier: 'lifetime' })] });
  is((await handleStripeEvent(evt('e_r7', 'invoice.paid', comInvoice('in_r7')), deps(w))).status, 200);
  eq(rewards(w).map((r) => r[0]), ['u1']);
  const w2 = refWorld({ grants: [grant('lt', { user_id: 'r1', level: 'complet', source: 'lifetime', ends_at: null })] });
  is((await handleStripeEvent(evt('e_r7b', 'invoice.paid', comInvoice('in_r7b')), deps(w2))).status, 200);
  eq(rewards(w2).map((r) => r[0]), ['u1'], 'lifetime grant in the ledger');
});

Deno.test('referral: refund of the rewarding charge revokes both reward grants; the link stays converted', async () => {
  const w = refWorld({ piInvoices: { pi_r8: 'in_r8' } });
  is((await handleStripeEvent(evt('e_r8', 'invoice.paid', comInvoice('in_r8')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_r8r', 'charge.refunded', clover.charge('ch_r8', 'pi_r8')), deps(w))).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', false], ['r1', false]]);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_r8').map((g) => g.revoked_at !== null), [true], 'the paid grant is revoked as before');
  eq(linkState(w), [['converted', iso(NOW), 'in_r8']]);
  is(w.grants.length, 3, 'revoked, never deleted');
});

Deno.test('referral: dispute of the rewarding charge revokes both reward grants', async () => {
  const w = refWorld({
    subs: {},
    charges: { ch_r9: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_cs_r9', invoiceId: null } },
  });
  const pay = evt('e_r9', 'checkout.session.completed', clover.paySession('cs_r9', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_r9d', 'charge.dispute.created', clover.dispute('dp_r9', 'ch_r9', 'pi_cs_r9')), deps(w))).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', false], ['r1', false]]);
  eq(linkState(w), [['converted', iso(NOW), 'pi_cs_r9']]);
});

Deno.test('referral: refund of another charge leaves the reward grants alone', async () => {
  const w = refWorld({ subs: {}, grants: [grant('other', { stripe_ref: 'pi_other', starts_at: T('2026-12-16T00:00:00Z') })] });
  const pay = evt('e_r10', 'checkout.session.completed', clover.paySession('cs_r10', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_r10r', 'charge.refunded', clover.charge('ch_o', 'pi_other')), deps(w))).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', true], ['r1', true]]);
});

Deno.test('referral: no referral row → only the payment grant', async () => {
  const w = refWorld({ referrals: [] });
  is((await handleStripeEvent(evt('e_r11', 'invoice.paid', comInvoice('in_r11')), deps(w))).status, 200);
  eq([w.grants.length, rewards(w)], [1, []]);
});

Deno.test('referral: a user who was already paying before the link → nothing, link left linked', async () => {
  const w = refWorld({ grants: [grant('early', { level: 'complet', starts_at: T('2026-11-01T00:00:00Z'), ends_at: T('2026-12-01T00:00:00Z') })] });
  is((await handleStripeEvent(evt('e_r12', 'invoice.paid', comInvoice('in_r12')), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
});

Deno.test('referral: a failing reward write fails the event (500, released) so Stripe retries', async () => {
  const w = refWorld();
  const d = deps(w);
  const insert = d.db.insertGrant;
  d.db.insertGrant = (row) => (row.source === 'referral' ? Promise.reject(new Error('db down')) : insert(row));
  is((await handleStripeEvent(evt('e_r13', 'invoice.paid', comInvoice('in_r13')), d)).status, 500);
  eq(linkState(w), [['linked', null, 'in_r13']], 'claimed by this charge, converted only after the grants');
  is((await handleStripeEvent(evt('e_r13', 'invoice.paid', comInvoice('in_r13')), deps(w))).status, 200);
  eq(rewards(w).map((r) => r[0]), ['u1', 'r1']);
});

// ── referrer cap (referral rows, grants or pushes) ───────────────
// Converted referrals of r1 (other referred users), each rewarded with a live referrer grant.
const convertedOf = (n: number, push = false) => {
  const refs = Array.from({ length: n }, (_, i) => referral({
    id: `old${i}`, referred_user_id: `x${i}`, status: 'converted', converted_at: T('2026-11-01T00:00:00Z'), reward_ref: `in_old${i}`,
    referrer_push_sub: push ? 'sub_rp' : null, referrer_push_from: push ? T('2026-11-20T00:00:00Z') : null,
  }));
  const grants = push ? [] : refs.map((r) => grant(`gr_${r.id}`, {
    user_id: 'r1', level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: `referral:${r.id}:r1`,
    starts_at: T('2026-10-01T00:00:00Z'), ends_at: T('2026-11-01T00:00:00Z'),
  }));
  return { refs, grants };
};
const newRewards = (w: World) => rewards(w).filter((r) => String(r[5]).startsWith(`referral:${RF1}:`)).map((r) => r[0]);

Deno.test('referral cap: 5 converted referrals → the referrer still gets one; 6 → none, the referred user still gets theirs', async () => {
  const five = convertedOf(5);
  const w5 = refWorld({ referrals: [referral(), ...five.refs], grants: five.grants });
  is((await handleStripeEvent(evt('e_c5', 'invoice.paid', comInvoice('in_c5')), deps(w5))).status, 200);
  eq(newRewards(w5), ['u1', 'r1']);
  const six = convertedOf(6);
  const w6 = refWorld({ referrals: [referral(), ...six.refs], grants: six.grants });
  is((await handleStripeEvent(evt('e_c6', 'invoice.paid', comInvoice('in_c6')), deps(w6))).status, 200);
  eq(newRewards(w6), ['u1']);
  eq(w6.referrals[0].status, 'converted');
});

Deno.test('referral cap: pushes count toward the 6', async () => {
  const six = convertedOf(6, true);
  const w = refWorld({ referrals: [referral(), ...six.refs] });
  is((await handleStripeEvent(evt('e_c8', 'invoice.paid', comInvoice('in_c8')), deps(w))).status, 200);
  eq(newRewards(w), ['u1']);
});

Deno.test('referral cap: the referrer\'s own reward as a referred user does not count', async () => {
  const five = convertedOf(5);
  const own = referral({ id: 'mine', referrer_user_id: 'z9', referred_user_id: 'r1', status: 'converted', reward_ref: 'in_mine' });
  const ownGrant = grant('gr_mine', { user_id: 'r1', level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: 'referral:mine:r1',
    starts_at: T('2026-10-01T00:00:00Z'), ends_at: T('2026-11-01T00:00:00Z') });
  const w = refWorld({ referrals: [referral(), ...five.refs, own], grants: [...five.grants, ownGrant] });
  is((await handleStripeEvent(evt('e_c7', 'invoice.paid', comInvoice('in_c7')), deps(w))).status, 200);
  eq(newRewards(w), ['u1', 'r1']);
});

// ── "already paying" uses created_at, own charge excluded, legacy counts ──
Deno.test('referral: trial ended, first invoice failed, link, retry paid (period started before the link) → rewarded', async () => {
  const w = refWorld({
    referrals: [referral({ created_at: T('2026-12-10T00:00:00Z') })],
    grants: [grant('trial', { level: 'complet', source: 'monthly', amount_cents: 0, stripe_ref: 'in_trial',
      starts_at: T('2026-12-01T00:00:00Z'), ends_at: T('2026-12-08T00:00:00Z'), created_at: T('2026-12-01T00:00:00Z') })],
  });
  const retry = clover.invoice('in_retry', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-08T00:00:00Z', '2027-01-08T00:00:00Z', 1199);
  is((await handleStripeEvent(evt('e_a', 'invoice.paid', retry), deps(w))).status, 200);
  eq(newRewards(w), ['u1', 'r1']);
});

Deno.test('referral: pass bought before the link but stacked to start after it → a later extension is not rewarded', async () => {
  const w = refWorld({
    subs: {},
    grants: [grant('early', { level: 'complet', stripe_ref: 'pi_early', amount_cents: 2999,
      starts_at: T('2026-12-16T00:00:00Z'), ends_at: T('2027-03-16T00:00:00Z'), created_at: T('2026-12-01T00:00:00Z') })],
  });
  const ext = evt('e_b', 'checkout.session.completed',
    clover.paySession('cs_ext', { supabase_user_id: 'u1', level: 'complet', offer: 'extension' }, { amount_total: 1299 }));
  is((await handleStripeEvent(ext, deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
});

Deno.test('referral: a paid legacy-price renewal before the link → not rewarded', async () => {
  const w = refWorld({
    grants: [grant('leg', { level: 'complet', source: 'legacy', stripe_ref: 'in_leg', amount_cents: 1099,
      starts_at: T('2026-11-20T00:00:00Z'), ends_at: T('2026-12-20T00:00:00Z'), created_at: T('2026-11-20T00:00:00Z') })],
  });
  is((await handleStripeEvent(evt('e_c', 'invoice.paid', comInvoice('in_c')), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
});

// ── minimum rewarding payment (1199) ─────────────────────────────
Deno.test('referral minimum: 1198 → nothing, link stays linked; a later 1199 payment → rewarded', async () => {
  const w = refWorld();
  is((await handleStripeEvent(evt('e_n1', 'invoice.paid', comInvoice('in_n1', 1198)), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  is((await handleStripeEvent(evt('e_n2', 'invoice.paid',
    clover.invoice('in_n2', 'sub_1', 'price_com_m', 'prod_v2', '2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z', 1199)), deps(w))).status, 200);
  eq(newRewards(w), ['u1', 'r1']);
  eq(linkState(w), [['converted', iso(NOW), 'in_n2']]);
});

Deno.test('referral minimum: a discounted invoice (amount_paid below 1199) → nothing; a discounted checkout too', async () => {
  const w = refWorld();
  is((await handleStripeEvent(evt('e_n3', 'invoice.paid', comInvoice('in_n3', 599)), deps(w))).status, 200);
  const pay = evt('e_n4', 'checkout.session.completed',
    clover.paySession('cs_n4', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }, { amount_total: 999 }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
});

// ── claim reward_ref first, then grants, then 'converted' ────────
Deno.test('referral: another charge cannot claim a link claimed by a charge still in flight', async () => {
  const w = refWorld({ referrals: [referral({ reward_ref: 'in_first' })] });
  is((await handleStripeEvent(evt('e_m1', 'invoice.paid', comInvoice('in_second')), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, 'in_first']]]);
  is((await handleStripeEvent(evt('e_m2', 'invoice.paid', comInvoice('in_first')), deps(w))).status, 200);
  eq(newRewards(w), ['u1', 'r1']);
  eq(linkState(w), [['converted', iso(NOW), 'in_first']]);
});

Deno.test('referral: refund after the claim but before the grants → the link is closed; a replay writes no reward', async () => {
  const w = refWorld({
    referrals: [referral({ reward_ref: 'in_mid' })],
    grants: [grant('paid', { level: 'complet', source: 'monthly', stripe_ref: 'in_mid', amount_cents: 1199, starts_at: NOW, ends_at: T('2027-01-20T10:00:00Z') })],
  });
  is((await handleStripeEvent(evt('e_m3', 'charge.refunded', clover.charge('ch_mid', 'pi_mid', true, { invoice: 'in_mid' })), deps(w))).status, 200);
  eq(linkState(w), [['converted', iso(NOW), 'in_mid']]);
  is((await handleStripeEvent(evt('e_m4', 'invoice.paid', comInvoice('in_mid')), deps(w))).status, 200);
  eq(rewards(w), []);
});

Deno.test('referral: refund after the grants but before "converted" → both revoked; the retry leaves nothing live', async () => {
  const w = refWorld({ piInvoices: { pi_mid2: 'in_mid2' } });
  const d = deps(w);
  d.db.markReferralConverted = () => Promise.reject(new Error('lost'));
  is((await handleStripeEvent(evt('e_m5', 'invoice.paid', comInvoice('in_mid2')), d)).status, 500);
  eq(rewards(w).map((r) => r[6]), [true, true]);
  is((await handleStripeEvent(evt('e_m6', 'charge.refunded', clover.charge('ch_mid2', 'pi_mid2')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_m5', 'invoice.paid', comInvoice('in_mid2')), deps(w))).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', false], ['r1', false]]);
  eq(linkState(w), [['converted', iso(NOW), 'in_mid2']]);
});

Deno.test('referral: refund closes the link between the grant write and "converted" → that run revokes what it wrote', async () => {
  const w = refWorld();
  const d = deps(w);
  const insert = d.db.insertGrant;
  d.db.insertGrant = async (row) => {
    const r = await insert(row);
    if (row.stripe_ref === `referral:${RF1}:r1`) w.referrals[0].status = 'converted';
    return r;
  };
  is((await handleStripeEvent(evt('e_m7', 'invoice.paid', comInvoice('in_m7')), d)).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', false], ['r1', false]]);
});

Deno.test('referral: old-shape refund carrying charge.invoice revokes the reward', async () => {
  const w = refWorld();
  is((await handleStripeEvent(evt('e_o1', 'invoice.paid', comInvoice('in_o1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_o2', 'charge.refunded', clover.charge('ch_o1', 'pi_unknown', true, { invoice: 'in_o1' })), deps(w))).status, 200);
  eq(rewards(w).map((r) => [r[0], r[6]]), [['u1', false], ['r1', false]]);
});

// ── reward as a push of a renewing complet monthly ───────────────
const PUSH_KEY = keyOf(RF1);
/** Tombstone left by a revert: 'r:' + the marker. */
const tomb = (from: string, to: string, at = iso(NOW)!) => `r:${marker(from, to, at)}`;
/** Marker value: original period end, pushed trial_end, push time (unix seconds). */
const marker = (from: string, to: string, at = iso(NOW)!) => `${unix(from)}:${unix(to)}:${unix(at)}`;
const pushes = (w: World) => w.subUpdates.filter((u) => 'trial_end' in u.params);
const renewing = (id: string, extra: Partial<SubscriptionDetail> = {}) => sub(id, 'active', 'price_com_m', extra); // period end 2027-01-20T10:00Z

Deno.test('push: monthly referred user → trial_end + 1 calendar month, recorded; non-subscriber referrer gets a grant', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  is((await handleStripeEvent(evt('e_p1', 'invoice.paid', comInvoice('in_p1')), deps(w))).status, 200);
  eq(pushes(w), [{ id: 'sub_1', params: {
    trial_end: unix('2027-02-20T10:00:00Z'), proration_behavior: 'none', metadata: { [PUSH_KEY]: marker('2027-01-20T10:00:00Z', '2027-02-20T10:00:00Z') },
  } }]);
  eq([w.referrals[0].referred_push_sub, iso(w.referrals[0].referred_push_from), iso(w.referrals[0].referred_push_to)],
    ['sub_1', '2027-01-20T10:00:00.000Z', '2027-02-20T10:00:00.000Z']);
  eq([w.subs.cus_u1[0].status, w.subs.cus_u1[0].current_period_end], ['trialing', unix('2027-02-20T10:00:00Z')], 'fake models Stripe');
  // u1: no stacked grant; the access row covers exactly the pushed month (see report). r1: grant from now.
  eq(rewards(w), [
    ['u1', 'complet', '2027-01-20T10:00:00.000Z', '2027-02-20T10:00:00.000Z', 0, `referral:${RF1}:u1`, true],
    ['r1', 'complet', iso(NOW), '2027-01-20T10:00:00.000Z', 0, `referral:${RF1}:r1`, true],
  ]);
  eq(linkState(w), [['converted', iso(NOW), 'in_p1']]);
  is(noCancelAtSent(w), true, 'the push never sends cancel_at');
  is(w.subs.cus_u1[0].cancel_at, null);
});

Deno.test('push: monthly referrer → push on the referrer\'s subscription', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] } });
  is((await handleStripeEvent(evt('e_p2', 'invoice.paid', comInvoice('in_p2')), deps(w))).status, 200);
  eq(pushes(w).map((u) => [u.id, u.params.trial_end]), [['sub_r1', unix('2027-02-20T10:00:00Z')]]);
  eq([w.referrals[0].referrer_push_sub, w.referrals[0].referred_push_sub], ['sub_r1', null]);
});

Deno.test('push: replays (same event, crash before "converted") → no second update call', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  is((await handleStripeEvent(evt('e_p3', 'invoice.paid', comInvoice('in_p3')), deps(w))).status, 200);
  w.referrals[0].status = 'linked'; // the link update was lost
  is((await handleStripeEvent(evt('e_p3b', 'invoice.paid', comInvoice('in_p3')), deps(w))).status, 200);
  is(pushes(w).length, 1);
  is(rewards(w).length, 2);
});

Deno.test('push: a cancel_at already set at/before the period end → a plain grant for that person; after it → push', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1', { cancel_at: unix('2027-01-15T00:00:00Z') })] } });
  is((await handleStripeEvent(evt('e_p4', 'invoice.paid', comInvoice('in_p4')), deps(w))).status, 200);
  eq([pushes(w), newRewards(w)], [[], ['u1', 'r1']]);
  eq(w.subUpdates, []);
  const w2 = refWorld({ subs: { cus_u1: [renewing('sub_1', { cancel_at: unix('2027-03-15T00:00:00Z') })] } });
  is((await handleStripeEvent(evt('e_p5', 'invoice.paid', comInvoice('in_p5')), deps(w2))).status, 200);
  eq(pushes(w2).map((u) => u.id), ['sub_1']);
  is(noCancelAtSent(w2), true);
  is(w2.subs.cus_u1[0].cancel_at, unix('2027-03-15T00:00:00Z'), 'left as Stripe has it');
});

Deno.test('push: a subscription ending with its period (cancel_at_period_end) → grant instead', async () => {
  const w = refWorld(); // default: cancel_at_period_end
  is((await handleStripeEvent(evt('e_p6', 'invoice.paid', comInvoice('in_p6')), deps(w))).status, 200);
  eq([pushes(w), newRewards(w)], [[], ['u1', 'r1']]);
});

Deno.test('push: refund before the referrer\'s pushed month starts → trial_end moved back, tombstone, columns cleared', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] }, piInvoices: { pi_p7: 'in_p7' } });
  is((await handleStripeEvent(evt('e_p7', 'invoice.paid', comInvoice('in_p7')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_p7r', 'charge.refunded', clover.charge('ch_p7', 'pi_p7')), deps(w))).status, 200);
  eq(pushes(w).map((u) => [u.id, u.params.trial_end, u.params.metadata]), [
    ['sub_r1', unix(Q), { [PUSH_KEY]: marker(P, Q) }],
    ['sub_r1', unix(P), { [PUSH_KEY]: tomb(P, Q) }],
  ]);
  is(noCancelAtSent(w), true, 'neither the push nor the revert sends cancel_at');
  eq(w.referrals[0].referrer_push_sub, null);
  eq(rewards(w).map((r) => r[6]), [false, false]);
});

Deno.test('push on the refunder\'s own subscription: canceled by the refund first, so no revert call; reward grants revoked, no note', async () => {
  const w = refWorld({
    subs: { cus_u1: [renewing('sub_1', { status: 'trialing', trial_end: unix(Q), current_period_end: unix(Q), metadata: { [PUSH_KEY]: marker(P, Q) } })] },
    referrals: [referral({ status: 'converted', reward_ref: 'in_p8', converted_at: T('2026-12-16T00:00:00Z'),
      referred_push_sub: 'sub_1', referred_push_from: T(P), referred_push_to: T(Q) })],
    piInvoices: { pi_p8: 'in_p8' },
    grants: [grant('p8', { level: 'complet', source: 'monthly', stripe_ref: 'in_p8', amount_cents: 1199 }),
      grant('p8r', { level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: `referral:${RF1}:u1`, starts_at: T(P), ends_at: T(Q) })],
  });
  is((await handleStripeEvent(evt('e_p8r', 'charge.refunded', clover.charge('ch_p8', 'pi_p8')), deps(w))).status, 200);
  eq([pushes(w), w.canceled], [[], ['sub_1']]);
  eq([byId(w, 'p8').revoked_at !== null, byId(w, 'p8r').revoked_at !== null], [true, true]);
  is(kinds(w).includes('referral_push_consumed'), false);
  eq(w.referrals[0].referred_push_sub, null);
});

Deno.test('push: lifetime referrer → nothing for the referrer even with a renewing monthly', async () => {
  const w = refWorld({
    profiles: [profile('u1'), profile('r1', { subscription_tier: 'lifetime' })],
    subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] },
  });
  is((await handleStripeEvent(evt('e_p9', 'invoice.paid', comInvoice('in_p9')), deps(w))).status, 200);
  eq([pushes(w), newRewards(w)], [[], ['u1']]);
});

// ── second review: stacked pushes, write-ahead, consumed pushes, 0 € invoices ──
// r1 refers u1 (rf1) and u2 (rf2); r1 holds a renewing complet monthly sub_r1 (period end P).
const P = '2027-01-20T10:00:00Z', Q = '2027-02-20T10:00:00Z', R = '2027-03-20T10:00:00Z';
const PB = '2027-02-17T10:00:00Z'; // P + the length of the second push (Feb 20 → Mar 20: 28 days)
const twoReferrals = () => {
  const w = refWorld({
    profiles: [profile('u1'), profile('u2'), profile('r1')],
    referrals: [referral(), referral({ id: RF2, referred_user_id: 'u2' })],
    subs: {
      cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })],
      cus_u2: [sub('sub_2', 'active', 'price_com_m', { cancel_at_period_end: true })],
      cus_r1: [renewing('sub_r1')],
    },
    piInvoices: { pi_1: 'in_1', pi_2: 'in_2' },
  });
  return w;
};
const inv2 = () => clover.invoice('in_2', 'sub_2', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 1199, { customer: 'cus_u2' });
const subR1 = (w: World) => w.subs.cus_r1[0];
const r1Rewards = (w: World) => w.grants.filter((g) => g.user_id === 'r1' && g.source === 'referral')
  .map((g) => [g.stripe_ref, iso(g.starts_at), iso(g.ends_at), g.revoked_at === null]);
const stackTwo = async (w: World) => {
  is((await handleStripeEvent(evt('e_s1', 'invoice.paid', comInvoice('in_1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_s2', 'invoice.paid', inv2()), deps(w))).status, 200);
  eq([subR1(w).current_period_end, r1Rewards(w)], [unix(R), [
    [`referral:${RF1}:r1`, iso(T(P)), iso(T(Q)), true],
    [`referral:${RF2}:r1`, iso(T(Q)), iso(T(R)), true],
  ]], 'two stacked pushes');
};
const refundU1 = (w: World) => handleStripeEvent(evt('e_s1r', 'charge.refunded', clover.charge('ch_1', 'pi_1')), deps(w));
const refundU2 = (w: World) => handleStripeEvent(evt('e_s2r', 'charge.refunded', clover.charge('ch_2', 'pi_2', true, { customer: 'cus_u2' })), deps(w));

Deno.test('stacked pushes: refund the first, then the second → the second month stays, then all back to P', async () => {
  const w = twoReferrals();
  await stackTwo(w);
  is((await refundU1(w)).status, 200);
  eq(subR1(w).current_period_end, unix(PB), 'moved back by the first push\'s length only');
  eq(subR1(w).metadata, { [keyOf(RF2)]: marker(P, PB), [PUSH_KEY]: tomb(P, Q) }, 'the second push is now right after P; the first is a tombstone');
  eq(r1Rewards(w), [[`referral:${RF1}:r1`, iso(T(P)), iso(T(Q)), false], [`referral:${RF2}:r1`, iso(T(P)), iso(T(PB)), true]]);
  is((await refundU2(w)).status, 200);
  eq([subR1(w).current_period_end, subR1(w).metadata], [unix(P), { [PUSH_KEY]: tomb(P, Q), [keyOf(RF2)]: tomb(P, PB) }]);
  eq(r1Rewards(w).map((r) => r[3]), [false, false]);
  is(noCancelAtSent(w), true);
  is(subR1(w).cancel_at, null);
});

Deno.test('stacked pushes: refund the second, then the first → the first month stays, then all back to P', async () => {
  const w = twoReferrals();
  await stackTwo(w);
  is((await refundU2(w)).status, 200);
  eq(subR1(w).current_period_end, unix(Q));
  eq(subR1(w).metadata, { [PUSH_KEY]: marker(P, Q), [keyOf(RF2)]: tomb(Q, R) });
  eq(r1Rewards(w), [[`referral:${RF1}:r1`, iso(T(P)), iso(T(Q)), true], [`referral:${RF2}:r1`, iso(T(Q)), iso(T(R)), false]]);
  is((await refundU1(w)).status, 200);
  eq([subR1(w).current_period_end, subR1(w).metadata], [unix(P), { [PUSH_KEY]: tomb(P, Q), [keyOf(RF2)]: tomb(Q, R) }]);
  eq(r1Rewards(w).map((r) => r[3]), [false, false]);
  is(noCancelAtSent(w), true);
  is(subR1(w).cancel_at, null);
});

const C = '2027-02-10T00:00:00Z'; // an old cancel_at between P and Q

Deno.test('stacked case: a cancel_at C between P and Q cuts the first push; the second referral gives a grant, no second push', async () => {
  const w = twoReferrals();
  w.subs.cus_r1[0].cancel_at = unix(C);
  is((await handleStripeEvent(evt('e_sc1', 'invoice.paid', comInvoice('in_1')), deps(w))).status, 200);
  eq([subR1(w).current_period_end, pushes(w).map((u) => [u.id, u.params.trial_end])], [unix(C), [['sub_r1', unix(Q)]]], 'cut by Stripe');
  is((await handleStripeEvent(evt('e_sc2', 'invoice.paid', inv2()), deps(w))).status, 200);
  is(pushes(w).length, 1, 'no second push');
  eq(r1Rewards(w).map((r) => [r[0], r[3]]), [[`referral:${RF1}:r1`, true], [`referral:${RF2}:r1`, true]]);
  is(w.referrals[1].referrer_push_sub, null);
  is(noCancelAtSent(w), true);
  is(subR1(w).cancel_at, unix(C));
});

Deno.test('revert after a cut that Stripe reports as trial_end = C: the billing date goes back to P, not earlier', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })],
    cus_r1: [renewing('sub_r1', { cancel_at: unix(C) })] }, piInvoices: { pi_cut: 'in_cut' } });
  const d = deps(w);
  const update = d.stripe.updateSubscription;
  d.stripe.updateSubscription = async (id, params) => {
    await update(id, params);
    const s = w.subs.cus_r1[0];
    if (params.trial_end !== undefined && s.cancel_at !== null && s.cancel_at < params.trial_end) s.trial_end = s.cancel_at;
  };
  is((await handleStripeEvent(evt('e_cut', 'invoice.paid', comInvoice('in_cut')), d)).status, 200);
  eq([subR1(w).trial_end, subR1(w).current_period_end], [unix(C), unix(C)], 'Stripe reports the cut');
  is((await handleStripeEvent(evt('e_cutr', 'charge.refunded', clover.charge('ch_cut', 'pi_cut')), d)).status, 200);
  eq(pushes(w).map((u) => u.params.trial_end), [unix(Q), unix(P)]);
  is(noCancelAtSent(w), true);
});

Deno.test('write-ahead: the push intent is recorded before the Stripe call', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  const d = deps(w);
  d.stripe.updateSubscription = () => Promise.reject(new Error('stripe down'));
  is((await handleStripeEvent(evt('e_w1', 'invoice.paid', comInvoice('in_w1')), d)).status, 500);
  eq([w.referrals[0].referred_push_sub, iso(w.referrals[0].referred_push_to)], ['sub_1', '2027-02-20T10:00:00.000Z']);
  // a refund now finds no marker on the subscription: nothing to move back, the intent is cleared
  w.piInvoices.pi_w1 = 'in_w1';
  is((await handleStripeEvent(evt('e_w1r', 'charge.refunded', clover.charge('ch_w1', 'pi_w1')), deps(w))).status, 200);
  eq([pushes(w), w.referrals[0].referred_push_sub, w.referrals[0].referred_push_to], [[], null, null]);
});

Deno.test('crash after the Stripe push (row write lost), refund, then the original event retries → reverted, no reward', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] }, piInvoices: { pi_w2: 'in_w2' } });
  const d = deps(w);
  d.db.recordReferralPush = () => Promise.resolve(); // the row write is lost
  const insert = d.db.insertGrant;
  d.db.insertGrant = (row) => (row.stripe_ref === `referral:${RF1}:r1` ? Promise.reject(new Error('db down')) : insert(row));
  is((await handleStripeEvent(evt('e_w2', 'invoice.paid', comInvoice('in_w2')), d)).status, 500);
  eq(subR1(w).current_period_end, unix(Q), 'pushed in Stripe');
  is((await handleStripeEvent(evt('e_w2r', 'charge.refunded', clover.charge('ch_w2', 'pi_w2')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_w2', 'invoice.paid', comInvoice('in_w2')), deps(w))).status, 200);
  eq(pushes(w).map((u) => [u.id, u.params.trial_end, u.params.metadata]), [
    ['sub_r1', unix(Q), { [PUSH_KEY]: marker(P, Q) }],
    ['sub_r1', unix(P), { [PUSH_KEY]: tomb(P, Q) }],
  ]);
  eq(subR1(w).metadata[PUSH_KEY], tomb(P, Q), 'live marker replaced by a tombstone');
  eq(rewards(w).filter((r) => r[6]), []);
});

Deno.test('consumed push keeps its month: refund revokes the referred user\'s plain grant only; referrer keeps grant and push', async () => {
  const w = refWorld({
    subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })],
      cus_r1: [renewing('sub_r1', { status: 'trialing', current_period_end: unix('2027-01-10T00:00:00Z'),
        metadata: { [PUSH_KEY]: marker('2026-12-10T00:00:00Z', '2027-01-10T00:00:00Z', '2026-11-15T00:00:00Z') } })] },
    referrals: [referral({ status: 'converted', reward_ref: 'in_k', converted_at: T('2026-11-15T00:00:00Z'),
      referrer_push_sub: 'sub_r1', referrer_push_from: T('2026-12-10T00:00:00Z'), referrer_push_to: T('2027-01-10T00:00:00Z') })],
    piInvoices: { pi_k: 'in_k' },
    grants: [
      grant('k', { level: 'complet', source: 'monthly', stripe_ref: 'in_k', amount_cents: 1199 }),
      grant('ku', { level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: `referral:${RF1}:u1`, starts_at: T('2027-01-20T10:00:00Z'), ends_at: T('2027-02-20T10:00:00Z') }),
      grant('kr', { user_id: 'r1', level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: `referral:${RF1}:r1`, starts_at: T('2026-12-10T00:00:00Z'), ends_at: T('2027-01-10T00:00:00Z') }),
    ],
  });
  is((await handleStripeEvent(evt('e_k', 'charge.refunded', clover.charge('ch_k', 'pi_k')), deps(w))).status, 200);
  eq([byId(w, 'ku').revoked_at !== null, byId(w, 'kr').revoked_at === null], [true, true]);
  eq([pushes(w), PUSH_KEY in w.subs.cus_r1[0].metadata], [[], true]);
  is(kinds(w).includes('referral_push_consumed'), true);
});

Deno.test('the 0 € invoice Stripe issues for the push (period [push time, to]) writes no grant; a refund leaves nothing of it live', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] }, piInvoices: { pi_z: 'in_z' }, subInvoices: { sub_1: ['in_old_zero'] } });
  is((await handleStripeEvent(evt('e_z', 'invoice.paid', comInvoice('in_z')), deps(w))).status, 200);
  const emitted = w.emittedInvoices[0] as { id: string; billing_reason: string };
  eq([emitted.id, emitted.billing_reason], ['in_upd_1', 'subscription_update']);
  is((await handleStripeEvent(evt('e_z0', 'invoice.paid', emitted), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_upd_1'), [], 'the referral grant already covers that window');
  // the same 0 € grant written anyway (e.g. before this check existed) is revoked by the revert
  w.grants.push(grant('z0', { level: 'complet', source: 'monthly', amount_cents: 0, stripe_ref: 'in_old_zero',
    starts_at: new Date(NOW.getTime() + 3000), ends_at: T(Q), created_at: new Date(NOW.getTime() + 4000) }));
  is((await handleStripeEvent(evt('e_zr', 'charge.refunded', clover.charge('ch_z', 'pi_z')), deps(w))).status, 200);
  is(byId(w, 'z0').revoked_at !== null, true);
  eq(w.grants.filter((g) => g.user_id === 'u1' && g.revoked_at === null && g.ends_at !== null && g.ends_at.getTime() > T(P).getTime()), []);
});

Deno.test('a 0 € invoice outside any pushed window still writes its grant', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  is((await handleStripeEvent(evt('e_z1', 'invoice.paid', comInvoice('in_z1')), deps(w))).status, 200);
  const later = clover.invoice('in_later0', 'sub_1', 'price_com_m', 'prod_v2', Q, R, 0);
  is((await handleStripeEvent(evt('e_z2', 'invoice.paid', later), deps(w))).status, 200);
  is(w.grants.filter((g) => g.stripe_ref === 'in_later0').length, 1);
});

Deno.test('decision change between runs: a person already given a grant is not pushed on the retry', async () => {
  const w = refWorld();
  const d = deps(w);
  d.db.markReferralConverted = () => Promise.reject(new Error('lost'));
  is((await handleStripeEvent(evt('e_d1', 'invoice.paid', comInvoice('in_d1')), d)).status, 500);
  w.subs.cus_r1 = [renewing('sub_r1')]; // the referrer starts a monthly in between
  is((await handleStripeEvent(evt('e_d1', 'invoice.paid', comInvoice('in_d1')), deps(w))).status, 200);
  eq([pushes(w), newRewards(w)], [[], ['u1', 'r1']]);
  eq(linkState(w), [['converted', iso(NOW), 'in_d1']]);
});

Deno.test('crash after the push and before its grant: the retry finishes recording and writes the pushed-month grant', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  const d = deps(w);
  const insert = d.db.insertGrant;
  d.db.insertGrant = (row) => (row.source === 'referral' ? Promise.reject(new Error('db down')) : insert(row));
  is((await handleStripeEvent(evt('e_d2', 'invoice.paid', comInvoice('in_d2')), d)).status, 500);
  is((await handleStripeEvent(evt('e_d2', 'invoice.paid', comInvoice('in_d2')), deps(w))).status, 200);
  is(pushes(w).length, 1);
  eq(rewards(w).filter((r) => r[0] === 'u1').map((r) => [r[2], r[3]]), [[iso(T(P)), iso(T(Q))]]);
});

// ── charge time and refunded charges ─────────────────────────────
Deno.test('charge paid before the link (invoice paid_at, checkout created) → no reward', async () => {
  const w = refWorld();
  const early = clover.invoice('in_e', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 1199,
    { status_transitions: { paid_at: unix('2026-12-14T00:00:00Z') } });
  is((await handleStripeEvent(evt('e_e1', 'invoice.paid', early), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  const w2 = refWorld({ subs: {} });
  const pay = evt('e_e2', 'checkout.session.completed',
    clover.paySession('cs_e', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }, { created: unix('2026-12-14T00:00:00Z') }));
  is((await handleStripeEvent(pay, deps(w2))).status, 200);
  eq([rewards(w2), linkState(w2)], [[], [['linked', null, null]]]);
  // paid after the link → rewarded
  const w3 = refWorld();
  const ok = clover.invoice('in_ok', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 1199,
    { status_transitions: { paid_at: unix('2026-12-16T00:00:00Z') } });
  is((await handleStripeEvent(evt('e_e3', 'invoice.paid', ok), deps(w3))).status, 200);
  eq(newRewards(w3), ['u1', 'r1']);
});

Deno.test('a charge already fully refunded when its paid event arrives → no reward, link stays linked', async () => {
  const w = refWorld({ fullyRefunded: ['in_f'] });
  is((await handleStripeEvent(evt('e_f1', 'invoice.paid', comInvoice('in_f')), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  const w2 = refWorld({ subs: {}, fullyRefunded: ['pi_cs_f'] });
  const pay = evt('e_f2', 'checkout.session.completed', clover.paySession('cs_f', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w2))).status, 200);
  eq([rewards(w2), linkState(w2)], [[], [['linked', null, null]]]);
});

// ── a refund or dispute processed before the paying event ───────
Deno.test('dispute first, then checkout → the pass grant is written already revoked, an alert, no referral reward', async () => {
  const w = refWorld({ subs: {}, disputed: ['pi_cs_d'],
    charges: { ch_d: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_cs_d', invoiceId: null } } });
  is((await handleStripeEvent(evt('e_d0', 'charge.dispute.created', clover.dispute('dp_d', 'ch_d', 'pi_cs_d')), deps(w))).status, 200);
  is(kinds(w).includes('dispute_no_matching_grant'), true);
  const pay = evt('e_d1', 'checkout.session.completed', clover.paySession('cs_d', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq(w.grants.map((g) => [g.stripe_ref, g.revoked_at !== null]), [['pi_cs_d', true]]);
  is(kinds(w).includes('charge_disputed_before_grant'), true);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  // a replay stays idempotent
  is((await handleStripeEvent(evt('e_d2', 'checkout.session.completed', pay.data.object), deps(w))).status, 200);
  is(w.grants.length, 1);
});

Deno.test('refund first, then invoice.paid → the monthly grant is written already revoked, an alert, no referral reward', async () => {
  const w = refWorld({ fullyRefunded: ['in_rf'], piInvoices: { pi_rf: 'in_rf' } });
  is((await handleStripeEvent(evt('e_rf0', 'charge.refunded', clover.charge('ch_rf', 'pi_rf')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_rf1', 'invoice.paid', comInvoice('in_rf')), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.stripe_ref, g.revoked_at !== null]), [['in_rf', true]]);
  is(kinds(w).includes('charge_refunded_before_grant'), true);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
  // like a matched refund: the invoice's subscription is canceled and the profile reset
  eq(w.canceled, ['sub_1']);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
});

Deno.test('dispute first, then invoice.paid → grant written revoked, subscription canceled, profile reset', async () => {
  const w = refWorld({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true }), profile('r1')],
    disputed: ['in_dx'],
    charges: { ch_dx: { customerId: 'cus_u1', refunded: false, paymentIntentId: null, invoiceId: 'in_dx' } },
  });
  is((await handleStripeEvent(evt('e_dx0', 'charge.dispute.created', { object: 'dispute', id: 'dp_dx', charge: 'ch_dx', status: 'needs_response' }), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_dx1', 'invoice.paid', comInvoice('in_dx')), deps(w))).status, 200);
  eq(w.grants.map((g) => [g.stripe_ref, g.revoked_at !== null]), [['in_dx', true]]);
  eq(w.canceled, ['sub_1']);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
  is(kinds(w).includes('charge_disputed_before_grant'), true);
});

Deno.test('a disputed charge is never rewarded even when its grant was written live earlier', async () => {
  const w = refWorld({ disputed: ['in_dd'] });
  w.grants.push(grant('pre', { level: 'complet', source: 'monthly', stripe_ref: 'in_dd', amount_cents: 1199, starts_at: NOW, ends_at: T(P) }));
  is((await handleStripeEvent(evt('e_dd', 'invoice.paid', comInvoice('in_dd')), deps(w))).status, 200);
  eq([rewards(w), linkState(w)], [[], [['linked', null, null]]]);
});

// ── push tombstones, subscription_update invoices, revert scope, disputes ──
const deliverEmitted = async (w: World, tag: string) => {
  let i = 0;
  for (const inv of [...w.emittedInvoices]) {
    is((await handleStripeEvent(evt(`${tag}_${++i}`, 'invoice.paid', inv), deps(w))).status, 200);
  }
};
const liveZero = (w: World, userId = 'u1') => w.grants.filter((g) => g.user_id === userId && g.source === 'monthly' && g.amount_cents === 0 && g.revoked_at === null);

Deno.test('push invoice delivered AFTER a refund revert → no grant (tombstone + subscription_update rule)', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] }, piInvoices: { pi_t1: 'in_t1' } });
  is((await handleStripeEvent(evt('e_t1', 'invoice.paid', comInvoice('in_t1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_t1r', 'charge.refunded', clover.charge('ch_t1', 'pi_t1')), deps(w))).status, 200);
  eq(subR1(w).metadata[PUSH_KEY], tomb(P, Q));
  await deliverEmitted(w, 'e_t1i');
  is(w.emittedInvoices.length >= 1, true);
  eq(liveZero(w, 'r1'), []);
  is(kinds(w).includes('zero_invoice_subscription_update'), true);
});

Deno.test('push invoice delivered after the in-run revert (link closed before "converted") → no grant', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  const d = deps(w);
  const insert = d.db.insertGrant;
  d.db.insertGrant = async (row) => {
    const r = await insert(row);
    if (row.stripe_ref === `referral:${RF1}:r1`) w.referrals[0].status = 'converted';
    return r;
  };
  is((await handleStripeEvent(evt('e_t2', 'invoice.paid', comInvoice('in_t2')), d)).status, 200);
  eq(w.subs.cus_u1[0].metadata[PUSH_KEY], tomb(P, Q), 'reverted in the same run');
  await deliverEmitted(w, 'e_t2i');
  eq(liveZero(w), []);
  eq(rewards(w).filter((r) => r[6]), []);
});

Deno.test('a 0 € invoice whose subscription_update reason is unknown is still matched on a tombstone', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] }, piInvoices: { pi_t3: 'in_t3' } });
  is((await handleStripeEvent(evt('e_t3', 'invoice.paid', comInvoice('in_t3')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_t3r', 'charge.refunded', clover.charge('ch_t3', 'pi_t3')), deps(w))).status, 200);
  w.subs.cus_u1[0].status = 'active'; // not canceled, so only the tombstone can match
  const inv = { ...w.emittedInvoices[0], billing_reason: 'manual' };
  is((await handleStripeEvent(evt('e_t3i', 'invoice.paid', inv), deps(w))).status, 200);
  eq(liveZero(w), []);
});

Deno.test('a 0 € subscription_create trial invoice still writes its grant', async () => {
  const w = refWorld();
  const trial = clover.invoice('in_trial0', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2026-12-23T10:00:00Z', 0,
    { billing_reason: 'subscription_create', created: unix('2026-12-20T10:00:00Z') });
  is((await handleStripeEvent(evt('e_t4', 'invoice.paid', trial), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_trial0').map((g) => [g.amount_cents, g.revoked_at]), [[0, null]]);
});

Deno.test('a 0 € invoice on a canceled subscription writes no grant', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'canceled', 'price_com_m')] } });
  const inv = clover.invoice('in_c0', 'sub_1', 'price_com_m', 'prod_v2', '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 0);
  is((await handleStripeEvent(evt('e_t5', 'invoice.paid', inv), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_c0'), []);
});

Deno.test('a cancel_at already set between from and to: Stripe cuts the push invoice to cancel_at; still recognised, no grant', async () => {
  const cut = '2027-02-10T00:00:00Z';
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1', { cancel_at: unix(cut) })] } });
  is((await handleStripeEvent(evt('e_t6', 'invoice.paid', comInvoice('in_t6')), deps(w))).status, 200);
  eq([w.subs.cus_u1[0].current_period_end, pushes(w).map((u) => u.params.trial_end)], [unix(cut), [unix(Q)]]);
  const inv = { ...w.emittedInvoices[0], billing_reason: 'manual' }; // matched on the marker, not on the reason
  const line = ((inv as Record<string, unknown>).lines as { data: { period: { end: number } }[] }).data[0];
  is(line.period.end, unix(cut));
  is((await handleStripeEvent(evt('e_t6i', 'invoice.paid', inv), deps(w))).status, 200);
  eq(liveZero(w), []);
  is(noCancelAtSent(w), true);
  is(w.subs.cus_u1[0].cancel_at, unix(cut), 'left as it was');
});

Deno.test('revert: a 0 € grant from another subscription inside the window is not revoked', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] }, piInvoices: { pi_t7: 'in_t7' }, subInvoices: { sub_other: ['in_other0'] } });
  is((await handleStripeEvent(evt('e_t7', 'invoice.paid', comInvoice('in_t7')), deps(w))).status, 200);
  w.grants.push(grant('oz', { level: 'complet', source: 'monthly', amount_cents: 0, stripe_ref: 'in_other0',
    starts_at: new Date(NOW.getTime() + 3000), ends_at: T(Q), created_at: new Date(NOW.getTime() + 4000) }));
  is((await handleStripeEvent(evt('e_t7r', 'charge.refunded', clover.charge('ch_t7', 'pi_t7')), deps(w))).status, 200);
  is(byId(w, 'oz').revoked_at, null);
});

Deno.test('a won dispute no longer blocks: the late paying event writes a live grant', async () => {
  const w = refWorld({ subs: {}, disputeStatus: { pi_cs_won: 'won' } });
  const pay = evt('e_t8', 'checkout.session.completed', clover.paySession('cs_won', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'pi_cs_won').map((g) => g.revoked_at), [null]);
  const w2 = refWorld({ subs: {}, disputeStatus: { pi_cs_inq: 'warning_closed' } });
  const pay2 = evt('e_t8b', 'checkout.session.completed', clover.paySession('cs_inq', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay2, deps(w2))).status, 200);
  eq(w2.grants.filter((g) => g.stripe_ref === 'pi_cs_inq').map((g) => g.revoked_at), [null]);
  const w3 = refWorld({ subs: {}, disputeStatus: { pi_cs_lost: 'lost' } });
  const pay3 = evt('e_t8c', 'checkout.session.completed', clover.paySession('cs_lost', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay3, deps(w3))).status, 200);
  eq(w3.grants.filter((g) => g.stripe_ref === 'pi_cs_lost').map((g) => g.revoked_at !== null), [true]);
});

Deno.test('upgrade_pass on a refunded or disputed charge converts nothing and alerts', async () => {
  for (const [list, kind] of [['fullyRefunded', 'refunded'], ['disputed', 'disputed']] as const) {
    const w = world({ profiles: [profile('u1')], grants: [grant('started', {})], [list]: ['pi_cs_upx'] });
    const r = await handleStripeEvent(evt(`evt_upx_${kind}`, 'checkout.session.completed',
      clover.paySession('cs_upx', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700 })), deps(w));
    is(r.status, 200);
    eq([w.grants.length, byId(w, 'started').ends_at?.toISOString(), byId(w, 'started').revoked_at], [1, '2027-03-01T00:00:00.000Z', null], kind);
    is(kinds(w).includes(`upgrade_charge_${kind}`), true, kind);
  }
});

Deno.test('fake Stripe: over-long metadata keys or values are rejected', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] } });
  const d = deps(w);
  let msg = '';
  try { await d.stripe.updateSubscription('sub_1', { metadata: { ['k'.repeat(41)]: '1' } }); } catch (e) { msg = String(e); }
  is(msg.includes('Metadata keys can have up to 40 characters'), true);
  msg = '';
  try { await d.stripe.updateSubscription('sub_1', { metadata: { k: 'v'.repeat(501) } }); } catch (e) { msg = String(e); }
  is(msg.includes('Metadata values can have up to 500 characters'), true);
});

// ── refunds / disputes that match no grant: alert only ───────────
Deno.test('unmatched dispute: alert only — no revoke, no cancel, one alert row', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('a', {})],
    subs: { cus_u1: [sub('sub_open', 'active', 'price_com_m')] },
    charges: { ch_u: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_nomatch', invoiceId: null } },
  });
  is((await handleStripeEvent(evt('e_ud', 'charge.dispute.created', clover.dispute('dp_u', 'ch_u', 'pi_nomatch')), deps(w))).status, 200);
  eq([live(w).map((g) => g.id), w.canceled, w.profileWrites], [['a'], [], []]);
  eq(kinds(w), ['dispute_no_matching_grant']);
});

Deno.test('unmatched refund with BILLING_ALERT_EMAIL: the email is sent; a failed send still answers 200', async () => {
  const w = world({ profiles: [profile('u1')], grants: [grant('a', {})] });
  const d = { ...deps(w), alertEmail: 'alerts@example.test' };
  is((await handleStripeEvent(evt('e_ae', 'charge.refunded', clover.charge('ch_ae', 'pi_none')), d)).status, 200);
  eq(w.emails.map((e) => [e.type, e.email]), [['billing_alert', 'alerts@example.test']]);
  const w2 = world({ profiles: [profile('u1')], grants: [grant('a', {})] });
  const d2 = { ...deps(w2), alertEmail: 'alerts@example.test', sendEmail: () => Promise.reject(new Error('send-email 500')) };
  is((await handleStripeEvent(evt('e_ae2', 'charge.refunded', clover.charge('ch_ae2', 'pi_none')), d2)).status, 200);
  eq([kinds(w2), live(w2).map((g) => g.id)], [['refund_no_matching_grant'], ['a']]);
});

// ── renewals after a tombstone, legacy periods, revert read order ──
const cycleZero = (id: string, subId: string, start: string, end: string, customer: string) =>
  clover.invoice(id, subId, 'price_com_m', 'prod_v2', start, end, 0, { customer, billing_reason: 'subscription_cycle', created: unix(start) });

Deno.test('tombstone: a later 0 € subscription_cycle renewal for [from, to] still grants', async () => {
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1')] }, piInvoices: { pi_c1: 'in_c1' } });
  is((await handleStripeEvent(evt('e_c1', 'invoice.paid', comInvoice('in_c1')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_c1r', 'charge.refunded', clover.charge('ch_c1', 'pi_c1')), deps(w))).status, 200);
  w.subs.cus_u1[0].status = 'active'; // e.g. resubscribed: not canceled
  is((await handleStripeEvent(evt('e_c1n', 'invoice.paid', cycleZero('in_cyc1', 'sub_1', P, Q, 'cus_u1')), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_cyc1').map((g) => [iso(g.starts_at), iso(g.ends_at), g.revoked_at]), [[iso(T(P)), iso(T(Q)), null]]);
});

Deno.test('stacked tombstones: a later 0 € subscription_cycle renewal still grants', async () => {
  const w = twoReferrals();
  await stackTwo(w);
  is((await refundU1(w)).status, 200);
  is((await refundU2(w)).status, 200);
  is((await handleStripeEvent(evt('e_c2n', 'invoice.paid', cycleZero('in_cyc2', 'sub_r1', P, Q, 'cus_r1')), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_cyc2').map((g) => g.revoked_at), [null]);
});

Deno.test('tombstone with a cancel_at cut: a later 0 € subscription_cycle renewal still grants', async () => {
  const cut = '2027-02-10T00:00:00Z';
  const w = refWorld({ subs: { cus_u1: [renewing('sub_1', { cancel_at: unix(cut) })] }, piInvoices: { pi_c3: 'in_c3' } });
  is((await handleStripeEvent(evt('e_c3', 'invoice.paid', comInvoice('in_c3')), deps(w))).status, 200);
  is((await handleStripeEvent(evt('e_c3r', 'charge.refunded', clover.charge('ch_c3', 'pi_c3')), deps(w))).status, 200);
  w.subs.cus_u1[0].status = 'active';
  is((await handleStripeEvent(evt('e_c3n', 'invoice.paid', cycleZero('in_cyc3', 'sub_1', P, cut, 'cus_u1')), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_cyc3').map((g) => g.revoked_at), [null]);
  is(noCancelAtSent(w), true, 'the revert restores the billing date only');
  is(w.subs.cus_u1[0].cancel_at, unix(cut));
});

const LEGACY_START = unix('2026-06-01T00:00:00Z');
const legacyYearly = (extra: Partial<World> = {}) => world({
  profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
  grants: [grant('ly', { level: 'essentiel', source: 'legacy', amount_cents: 0, stripe_ref: `legacy-period-sub_y-${LEGACY_START}`,
    starts_at: T('2026-06-01T00:00:00Z'), ends_at: T('2027-06-01T00:00:00Z') })],
  subs: { cus_u1: [sub('sub_y', 'active', null, { productId: CFG.standardProductId })] },
  piInvoices: { pi_y: 'in_y' },
  invoicePeriods: { in_y: { subscriptionId: 'sub_y', periodStart: LEGACY_START } },
  ...extra,
});

Deno.test('legacy yearly refund matches its legacy-period grant: revoked, subscription canceled, profile reset', async () => {
  const w = legacyYearly();
  is((await handleStripeEvent(evt('e_ly', 'charge.refunded', clover.charge('ch_y', 'pi_y')), deps(w))).status, 200);
  is(byId(w, 'ly').revoked_at !== null, true);
  eq(w.canceled, ['sub_y']);
  eq([w.profiles[0].subscription_tier, kinds(w)], ['free', ['access_revoked_refund']]);
});

Deno.test('legacy yearly dispute on the same invoice: same as the refund', async () => {
  const w = legacyYearly({ charges: { ch_y: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_y', invoiceId: null } } });
  is((await handleStripeEvent(evt('e_lyd', 'charge.dispute.created', clover.dispute('dp_y', 'ch_y', 'pi_y')), deps(w))).status, 200);
  is(byId(w, 'ly').revoked_at !== null, true);
  eq(w.canceled, ['sub_y']);
  eq(kinds(w), ['access_revoked_dispute']);
});

Deno.test('a refund of a legacy-lifetime purchase stays alert-only', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'lifetime' })],
    grants: [grant('ll2', { level: 'complet', source: 'legacy', ends_at: null, stripe_ref: 'legacy-lifetime-u1' })],
    subs: { cus_u1: [sub('sub_z', 'active', 'price_com_m')] },
  });
  is((await handleStripeEvent(evt('e_ll2', 'charge.refunded', clover.charge('ch_ll2', 'pi_lifetime_old')), deps(w))).status, 200);
  eq([live(w).map((g) => g.id), w.canceled, kinds(w)], [['ll2'], [], ['refund_no_matching_grant']]);
});

Deno.test('revert: listInvoiceIds failing on the first attempt → the retry still does the 0 € cleanup', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] }, piInvoices: { pi_li: 'in_li' }, subInvoices: { sub_r1: ['in_zero_li'] } });
  is((await handleStripeEvent(evt('e_li', 'invoice.paid', comInvoice('in_li')), deps(w))).status, 200);
  w.grants.push(grant('zli', { user_id: 'r1', level: 'complet', source: 'monthly', amount_cents: 0, stripe_ref: 'in_zero_li',
    starts_at: new Date(NOW.getTime() + 3000), ends_at: T(Q), created_at: new Date(NOW.getTime() + 4000) }));
  const d = deps(w);
  d.stripe.listInvoiceIds = () => Promise.reject(new Error('stripe down'));
  const refund = evt('e_lir', 'charge.refunded', clover.charge('ch_li', 'pi_li'));
  is((await handleStripeEvent(refund, d)).status, 500);
  is((await handleStripeEvent(refund, deps(w))).status, 200);
  is(byId(w, 'zli').revoked_at !== null, true);
  eq(subR1(w).metadata[PUSH_KEY], tomb(P, Q));
});

// ── legacy-period refunds, revert retries, profile reset, inquiries ─────────────────────────────────────────────────────
Deno.test('legacy-period ref is always matched when the invoice is known: invoice grant and legacy-period row both revoked', async () => {
  const w = legacyYearly();
  w.grants.push(grant('liy', { level: 'essentiel', source: 'legacy', amount_cents: 7990, stripe_ref: 'in_y',
    starts_at: T('2026-06-01T00:00:00Z'), ends_at: T('2027-06-01T00:00:00Z') }));
  is((await handleStripeEvent(evt('e_ly2', 'charge.refunded', clover.charge('ch_y2', 'pi_y', true, { invoice: 'in_y' })), deps(w))).status, 200);
  eq([byId(w, 'ly').revoked_at !== null, byId(w, 'liy').revoked_at !== null], [true, true]);
});

// Revert retry safety: A (rf1, P→Q) and B (rf2, Q→R) stacked on sub_r1, plus A's 0 € grant.
const stackedWithZero = async () => {
  const w = twoReferrals();
  w.subInvoices = { sub_r1: ['in_zero_a'] };
  await stackTwo(w);
  w.grants.push(grant('za', { user_id: 'r1', level: 'complet', source: 'monthly', amount_cents: 0, stripe_ref: 'in_zero_a',
    starts_at: new Date(NOW.getTime() + 3000), ends_at: T(Q), created_at: new Date(NOW.getTime() + 4000) }));
  return w;
};
const expectFirstRevertDone = (w: World) => {
  eq([subR1(w).current_period_end, subR1(w).metadata], [unix(PB), { [keyOf(RF2)]: marker(P, PB), [PUSH_KEY]: tomb(P, Q) }]);
  eq(r1Rewards(w), [[`referral:${RF1}:r1`, iso(T(P)), iso(T(Q)), false], [`referral:${RF2}:r1`, iso(T(P)), iso(T(PB)), true]]);
  is(byId(w, 'za').revoked_at !== null, true);
};

Deno.test('revert retry: the Stripe update throws once → the retry completes, nothing shifted twice', async () => {
  const w = await stackedWithZero();
  const d = deps(w);
  let failed = false;
  const update = d.stripe.updateSubscription;
  d.stripe.updateSubscription = (id, params) => {
    if (id === 'sub_r1' && !failed) { failed = true; return Promise.reject(new Error('stripe down')); }
    return update(id, params);
  };
  const refund = evt('e_rr1', 'charge.refunded', clover.charge('ch_1', 'pi_1'));
  is((await handleStripeEvent(refund, d)).status, 500);
  is((await handleStripeEvent(refund, deps(w))).status, 200);
  expectFirstRevertDone(w);
});

Deno.test('revert retry: a DB step throws after a partial run → the retry completes correctly', async () => {
  const w = await stackedWithZero();
  const d = deps(w);
  const updateGrant = d.db.updateGrant;
  let failed = false;
  d.db.updateGrant = (id, patch) => {
    if (id === 'za' && patch.revoked_at && !failed) { failed = true; return Promise.reject(new Error('db down')); }
    return updateGrant(id, patch);
  };
  const refund = evt('e_rr2', 'charge.refunded', clover.charge('ch_1', 'pi_1'));
  is((await handleStripeEvent(refund, d)).status, 500);
  is((await handleStripeEvent(refund, deps(w))).status, 200);
  expectFirstRevertDone(w);
});

Deno.test('blocked pass charge: a legacy Standard subscriber with a live legacy-period grant keeps the profile tier', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('lp', { level: 'essentiel', source: 'legacy', amount_cents: 0, stripe_ref: 'legacy-period-sub_s-1',
      starts_at: T('2026-12-01T00:00:00Z'), ends_at: T('2027-01-01T00:00:00Z') })],
    disputed: ['pi_cs_bp'],
  });
  const pay = evt('e_bp', 'checkout.session.completed', clover.paySession('cs_bp', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'pi_cs_bp').map((g) => g.revoked_at !== null), [true]);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed, tierWrites(w)], ['standard', true, []]);
});

Deno.test('blocked charge: a user with no grant left is reset', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })], disputed: ['pi_cs_bn'] });
  const pay = evt('e_bn', 'checkout.session.completed', clover.paySession('cs_bn', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
});

const inquiry = (id: string, charge: string, pi: string, status = 'warning_needs_response') =>
  ({ object: 'dispute', id, charge, payment_intent: pi, status });

Deno.test('an inquiry dispute event: alert only — no revoke, no cancel', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('p', { stripe_ref: 'pi_inq' })],
    subs: { cus_u1: [sub('sub_i', 'active', 'price_com_m')] },
    charges: { ch_inq: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_inq', invoiceId: null } },
  });
  const d = deps(w);
  const logs: string[] = [];
  d.log = (m) => logs.push(m);
  is((await handleStripeEvent(evt('e_inq', 'charge.dispute.created', inquiry('dp_inq', 'ch_inq', 'pi_inq')), d)).status, 200);
  eq([live(w).map((g) => g.id), w.canceled, w.profileWrites, kinds(w)], [['p'], [], [], ['dispute_inquiry']]);
  is(logs.some((l) => l.includes('"type":"billing_alert"') && l.includes('"kind":"dispute_inquiry"')), true);
  const w2 = world({ profiles: [profile('u1')], grants: [grant('p', { stripe_ref: 'pi_inq2' })] });
  is((await handleStripeEvent(evt('e_inq2', 'charge.dispute.created', inquiry('dp_inq2', 'ch_x', 'pi_inq2', 'warning_under_review')), deps(w2))).status, 200);
  eq([live(w2).map((g) => g.id), kinds(w2)], [['p'], ['dispute_inquiry']]);
});

Deno.test('an inquiry first, then the paying event → live grant', async () => {
  const w = refWorld({ subs: {}, disputeStatus: { pi_cs_iq: 'warning_needs_response' } });
  is((await handleStripeEvent(evt('e_iq0', 'charge.dispute.created', inquiry('dp_iq', 'ch_iq', 'pi_cs_iq')), deps(w))).status, 200);
  const pay = evt('e_iq1', 'checkout.session.completed', clover.paySession('cs_iq', { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' }));
  is((await handleStripeEvent(pay, deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'pi_cs_iq').map((g) => g.revoked_at), [null]);
});

Deno.test('a real dispute (needs_response) keeps revoking and canceling', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('p', { stripe_ref: 'pi_real' })],
    subs: { cus_u1: [sub('sub_rd', 'active', 'price_com_m')] },
    charges: { ch_real: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_real', invoiceId: null } },
  });
  is((await handleStripeEvent(evt('e_real', 'charge.dispute.created', inquiry('dp_real', 'ch_real', 'pi_real', 'needs_response')), deps(w))).status, 200);
  eq([live(w).map((g) => g.id), w.canceled, kinds(w)], [[], ['sub_rd'], ['access_revoked_dispute']]);
});

// ── refund ordering, failure alerts, dispute updates ─────────────────────────────────────────────────────
Deno.test('refund: the referred user\'s Stripe revert throws → own grant revoked, subscription canceled, 500 for retry, alert row', async () => {
  // The push sits on a subscription under another customer, so it is still open after the cancel.
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_other: [renewing('sub_o')] },
    piInvoices: { pi_f1: 'in_f1' } });
  is((await handleStripeEvent(evt('e_f1', 'invoice.paid', comInvoice('in_f1')), deps(w))).status, 200);
  // record the push on the row as if made on sub_o
  const o = w.subs.cus_other[0];
  Object.assign(o, { metadata: { [PUSH_KEY]: marker(P, Q) }, status: 'trialing', trial_end: unix(Q), current_period_end: unix(Q) });
  Object.assign(w.referrals[0], { referred_push_sub: 'sub_o', referred_push_from: T(P), referred_push_to: T(Q) });
  const d = deps(w);
  d.stripe.updateSubscription = () => Promise.reject(new Error('stripe down'));
  is((await handleStripeEvent(evt('e_f1r', 'charge.refunded', clover.charge('ch_f1', 'pi_f1')), d)).status, 500);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_f1').map((g) => g.revoked_at !== null), [true]);
  eq(w.canceled, ['sub_1']);
  eq(w.alerts.map((a) => [a.eventId, a.kind]), [['e_f1r', 'refund_handling_failed']]);
  is(String(w.alerts[0].details.error).includes('stripe down'), true);
  eq([w.alerts[0].details.charge, w.alerts[0].details.payment_intent], ['ch_f1', 'pi_f1']);
});

Deno.test('refund: the referrer\'s revert throws → alert row written once, 500', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] },
    piInvoices: { pi_f2: 'in_f2' } });
  is((await handleStripeEvent(evt('e_f2', 'invoice.paid', comInvoice('in_f2')), deps(w))).status, 200);
  const d = deps(w);
  d.stripe.updateSubscription = () => Promise.reject(new Error('stripe down'));
  const refund = evt('e_f2r', 'charge.refunded', clover.charge('ch_f2', 'pi_f2'));
  is((await handleStripeEvent(refund, d)).status, 500);
  is((await handleStripeEvent(refund, d)).status, 500);
  eq(w.alerts.filter((a) => a.kind === 'refund_handling_failed').map((a) => a.eventId), ['e_f2r'], 'once per event id');
});

Deno.test('a failing alert write never masks the original error (still 500)', async () => {
  const w = refWorld({ subs: { cus_u1: [sub('sub_1', 'active', 'price_com_m', { cancel_at_period_end: true })], cus_r1: [renewing('sub_r1')] },
    piInvoices: { pi_f3: 'in_f3' } });
  is((await handleStripeEvent(evt('e_f3', 'invoice.paid', comInvoice('in_f3')), deps(w))).status, 200);
  const d = deps(w);
  d.stripe.updateSubscription = () => Promise.reject(new Error('stripe down'));
  d.db.insertAlert = () => Promise.reject(new Error('db down'));
  is((await handleStripeEvent(evt('e_f3r', 'charge.refunded', clover.charge('ch_f3', 'pi_f3')), d)).status, 500);
});

Deno.test('refund of a legacy premium user holding a referral grant → both revoked, profile reset (grants re-read)', async () => {
  const w = refWorld({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true }), profile('r1')],
    referrals: [referral({ status: 'converted', reward_ref: 'in_lp', converted_at: T('2026-12-16T00:00:00Z') })],
    piInvoices: { pi_lp: 'in_lp' },
    grants: [
      grant('lp', { level: 'complet', source: 'legacy', stripe_ref: 'in_lp', amount_cents: 1099 }),
      grant('lpr', { level: 'complet', source: 'referral', amount_cents: 0, stripe_ref: `referral:${RF1}:u1`, starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z') }),
    ],
  });
  is((await handleStripeEvent(evt('e_lp', 'charge.refunded', clover.charge('ch_lp', 'pi_lp')), deps(w))).status, 200);
  eq([byId(w, 'lp').revoked_at !== null, byId(w, 'lpr').revoked_at !== null], [true, true]);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
});

Deno.test('refund of an upgrade that un-revokes the essentiel pass → the profile is kept (grants re-read)', async () => {
  const w = world({ profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })], grants: [
    grant('next', { source: 'extension', starts_at: T('2027-03-01T00:00:00Z'), ends_at: T('2027-04-01T00:00:00Z'), stripe_ref: 'pi_next' }),
  ] });
  await handleStripeEvent(evt('e_up7', 'checkout.session.completed',
    clover.paySession('cs_up7', { level: 'complet', offer: 'upgrade_pass', credit_cents: '700' }, { amount_total: 700, payment_intent: 'pi_up7' })), deps(w));
  is(byId(w, 'next').revoked_at !== null, true);
  is((await handleStripeEvent(evt('e_up7r', 'charge.refunded', clover.charge('ch_up7', 'pi_up7')), deps(w))).status, 200);
  is(byId(w, 'next').revoked_at, null);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['standard', true]);
});

Deno.test('legacy renewal refunded before invoice.paid → grant revoked, backfill revoked, profile reset', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'standard', is_subscribed: true })],
    grants: [grant('bf', { source: 'legacy', amount_cents: 0, stripe_ref: 'legacy-sub-u1', starts_at: T('2026-12-01T00:00:00Z'), ends_at: T('2027-01-05T00:00:00Z') })],
    subs: { cus_u1: [sub('sub_leg', 'active', null, { productId: CFG.standardProductId })] },
    fullyRefunded: ['in_legr'],
  });
  const inv = clover.invoice('in_legr', 'sub_leg', 'price_old', CFG.standardProductId, '2026-12-20T10:00:00Z', '2027-01-20T10:00:00Z', 799);
  is((await handleStripeEvent(evt('e_legr', 'invoice.paid', inv), deps(w))).status, 200);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_legr').map((g) => g.revoked_at !== null), [true]);
  is(byId(w, 'bf').revoked_at !== null, true);
  eq([w.profiles[0].subscription_tier, w.canceled], ['free', ['sub_leg']]);
});

const disputeUpdated = (id: string, status: string, prev: string, charge = 'ch_du', pi = 'pi_du'): StripeEventLite => ({
  id, type: 'charge.dispute.updated',
  data: { object: { object: 'dispute', id: 'dp_du', charge, payment_intent: pi, status }, previous_attributes: { status: prev } },
});
const disputeWorld = () => world({
  profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
  grants: [grant('p', { stripe_ref: 'pi_du' })],
  subs: { cus_u1: [sub('sub_du', 'active', 'price_com_m')] },
  charges: { ch_du: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_du', invoiceId: null } },
});

Deno.test('charge.dispute.updated: an inquiry escalated to a dispute revokes, like a new dispute', async () => {
  const w = disputeWorld();
  is((await handleStripeEvent(disputeUpdated('e_du1', 'needs_response', 'warning_under_review'), deps(w))).status, 200);
  eq([live(w).map((g) => g.id), w.canceled, kinds(w)], [[], ['sub_du'], ['access_revoked_dispute']]);
});

Deno.test('charge.dispute.updated: needs_response → under_review, or → won, does nothing', async () => {
  for (const [status, prev] of [['under_review', 'needs_response'], ['won', 'under_review'], ['warning_closed', 'warning_needs_response']]) {
    const w = disputeWorld();
    is((await handleStripeEvent(disputeUpdated(`e_du_${status}`, status, prev), deps(w))).status, 200);
    eq([live(w).map((g) => g.id), w.canceled, w.alerts], [['p'], [], []], `${prev} → ${status}`);
  }
});

// ── profile reset timing, subscriptions newer than the event ─────────────────────────────────────────────────────
const EVENT_AT = unix('2026-12-20T09:00:00Z');
const at = (e: StripeEventLite, created = EVENT_AT): StripeEventLite => ({ ...e, created });

Deno.test('refund: revokeReferralReward failing every time → the profile is still reset, 500, alert row', async () => {
  const w = refWorld({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true }), profile('r1')],
    referrals: [referral({ status: 'converted', reward_ref: 'in_e1', converted_at: T('2026-12-16T00:00:00Z') })],
    piInvoices: { pi_e1: 'in_e1' },
    grants: [grant('e1', { level: 'complet', source: 'monthly', stripe_ref: 'in_e1', amount_cents: 1199 })],
  });
  const d = deps(w);
  const list = d.stripe.listSubscriptions;
  d.stripe.listSubscriptions = (c) => (c === 'cus_r1' ? Promise.reject(new Error('stripe down')) : list(c));
  const refund = evt('e_e1r', 'charge.refunded', clover.charge('ch_e1', 'pi_e1'));
  is((await handleStripeEvent(refund, d)).status, 500);
  is((await handleStripeEvent(refund, d)).status, 500);
  eq([w.profiles[0].subscription_tier, w.profiles[0].is_subscribed], ['free', false]);
  eq(w.canceled, ['sub_1']);
  eq(kinds(w), ['refund_handling_failed']);
});

Deno.test('refund retried after the user bought a new subscription: the old one is canceled on the first run, the new one never', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('p', { stripe_ref: 'pi_n' })],
    subs: { cus_u1: [sub('sub_old', 'active', 'price_com_m', { created: EVENT_AT - 86_400 })] },
  });
  const d = deps(w);
  let fail = true;
  const upd = d.db.updateProfile;
  d.db.updateProfile = (id, patch) => { if (fail) { fail = false; return Promise.reject(new Error('db 500')); } return upd(id, patch); };
  const refund = at(evt('e_n1', 'charge.refunded', clover.charge('ch_n', 'pi_n')));
  is((await handleStripeEvent(refund, d)).status, 500);
  eq(w.canceled, ['sub_old']);
  w.subs.cus_u1.push(sub('sub_new', 'active', 'price_com_m', { created: EVENT_AT + 3600 }));
  is((await handleStripeEvent(refund, d)).status, 200);
  eq(w.canceled, ['sub_old'], 'the new subscription is left alone');
  is(kinds(w).includes('subscription_newer_than_event'), true);
});

Deno.test('escalated inquiry, then a new charge.dispute.created: a subscription bought after the events is never canceled', async () => {
  const w = world({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true })],
    grants: [grant('p', { stripe_ref: 'pi_du' })],
    subs: { cus_u1: [sub('sub_old', 'active', 'price_com_m', { created: EVENT_AT - 86_400 }),
      sub('sub_new', 'active', 'price_com_m', { created: EVENT_AT + 3600 })] },
    charges: { ch_du: { customerId: 'cus_u1', refunded: false, paymentIntentId: 'pi_du', invoiceId: null } },
  });
  is((await handleStripeEvent(at(disputeUpdated('e_x1', 'needs_response', 'warning_under_review')), deps(w))).status, 200);
  is((await handleStripeEvent(at(evt('e_x2', 'charge.dispute.created', clover.dispute('dp_x2', 'ch_du', 'pi_du'))), deps(w))).status, 200);
  eq(w.canceled, ['sub_old']);
});

// ── alert before cancel on blocked charges ─────────────────────────────────────────────────────
Deno.test('blocked charge: the alert row is written before the cancel; a failing cancel → 500 with the row already there; a retry adds none', async () => {
  const w = refWorld({
    profiles: [profile('u1', { subscription_tier: 'premium', is_subscribed: true }), profile('r1')],
    disputed: ['in_n3'],
    charges: { ch_n3: { customerId: 'cus_u1', refunded: false, paymentIntentId: null, invoiceId: 'in_n3' } },
  });
  is((await handleStripeEvent(evt('e_n3d', 'charge.dispute.created', { object: 'dispute', id: 'dp_n3', charge: 'ch_n3', status: 'needs_response' }), deps(w))).status, 200);
  const d = deps(w);
  d.stripe.cancelSubscriptionNow = () => Promise.reject(new Error('stripe down'));
  const paid = evt('e_n3p', 'invoice.paid', comInvoice('in_n3'));
  is((await handleStripeEvent(paid, d)).status, 500);
  eq(w.alerts.filter((a) => a.kind === 'charge_disputed_before_grant').map((a) => a.eventId), ['e_n3p']);
  eq(w.grants.filter((g) => g.stripe_ref === 'in_n3').map((g) => g.revoked_at !== null), [true]);
  is((await handleStripeEvent(paid, deps(w))).status, 200);
  eq(w.alerts.filter((a) => a.kind === 'charge_disputed_before_grant').length, 1);
  eq(w.canceled, ['sub_1']);
});
