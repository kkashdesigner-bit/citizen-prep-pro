import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import { ENDS_WITH_PERIOD as WEBHOOK_ENDS_WITH_PERIOD } from '../stripe-webhook/grants.ts';
import {
  type CurrentAccess, ENDS_WITH_PERIOD, handlePortal, oneAccessRow, type PortalDeps, type PortalProfile, type PortalSub, requestFromBody,
  targetLevel,
} from './handler.ts';
import { portalPricesFromEnv } from './plans.ts';

const ENV: Record<string, string> = {
  STRIPE_ESSENTIEL_MONTHLY_PRICE_ID: 'price_ess_m',
  STRIPE_COMPLET_MONTHLY_PRICE_ID: 'price_comp_m',
  STRIPE_YEARLY_PRICE_ID: 'price_std_year',
};
const FREE: CurrentAccess = { level: 'free', access_until: null, source: null };

type Kind = 'ess_v2' | 'comp_v2' | 'std' | 'prem' | 'yearly' | 'unknown';
const KIND: Record<Kind, { priceId: string; productId: string; interval: string }> = {
  ess_v2: { priceId: 'price_ess_m', productId: 'prod_ess_v2', interval: 'month' },
  comp_v2: { priceId: 'price_comp_m', productId: 'prod_comp_v2', interval: 'month' },
  std: { priceId: 'price_std', productId: CFG.standardProductId, interval: 'month' },
  prem: { priceId: 'price_prem', productId: CFG.premiumProductId, interval: 'month' },
  yearly: { priceId: 'price_std_year', productId: CFG.standardProductId, interval: 'year' },
  unknown: { priceId: 'price_x', productId: 'prod_x', interval: 'month' },
};

interface W {
  profile: PortalProfile | null;
  subs: PortalSub[];
  access: CurrentAccess | Error;
  /** Every dependency call, reads included, in order. */
  calls: string[];
  updates: { id: string; params: Record<string, unknown> }[];
  updateError?: Error;
}

const psub = (id: string, status: string, kind: Kind, extra: Partial<PortalSub> = {}): PortalSub => ({
  id, status, created: 1, itemId: `si_${id}`, ...KIND[kind],
  cancelAt: null, cancelAtPeriodEnd: false, currentPeriodEnd: 1_800_000_000, trialEnd: null, metadata: {}, ...extra,
});

const deps = (w: W): PortalDeps => ({
  config: CFG,
  prices: portalPricesFromEnv((n) => ENV[n], CFG),
  getProfile: () => { w.calls.push('db:getProfile'); return Promise.resolve(w.profile); },
  getCurrentAccess: (u) => {
    w.calls.push(`db:currentAccess:${u}`);
    return w.access instanceof Error ? Promise.reject(w.access) : Promise.resolve(w.access);
  },
  listSubscriptions: (c) => { w.calls.push(`stripe:list:${c}`); return Promise.resolve(w.subs); },
  createPortalSession: (c, r) => { w.calls.push(`stripe:portal:${c}:${r}`); return Promise.resolve('https://billing.stripe.test/p'); },
  updateSubscription: (id, params) => {
    w.calls.push(`stripe:update:${id}`);
    if (w.updateError) return Promise.reject(w.updateError);
    w.updates.push({ id, params: params as Record<string, unknown> });
    const s = w.subs.find((x) => x.id === id);
    const p = params as { cancel_at?: number | ''; cancel_at_period_end?: boolean; metadata?: Record<string, string> };
    if (s && p.cancel_at !== undefined) s.cancelAt = p.cancel_at === '' ? null : p.cancel_at;
    if (s && p.cancel_at_period_end !== undefined) s.cancelAtPeriodEnd = p.cancel_at_period_end;
    if (s && p.metadata) s.metadata = { ...s.metadata, ...p.metadata };
    return Promise.resolve();
  },
});

const w0 = (p: Partial<W> = {}): W => ({
  profile: { stripe_customer_id: 'cus_1', subscription_tier: 'standard' },
  subs: [], access: FREE, calls: [], updates: [], ...p,
});
const RET = 'https://gocivique.fr/settings';
const run = (w: W, action: string, extra: { tier?: string; level?: string } = {}) =>
  handlePortal({ userId: 'u1', action, returnUrl: RET, ...extra }, deps(w));
const writes = (w: W) => w.calls.filter((c) => c.startsWith('stripe:update'));
const stripeCalls = (w: W) => w.calls.filter((c) => c.startsWith('stripe:'));
/** A cancel_at Stripe already has (unix seconds). */
const CUT = 1_801_090_800;
const LIFETIME_LEDGER: CurrentAccess = { level: 'complet', access_until: null, source: 'lifetime' };

// ── request parsing ─────────────────────────────────────────────

Deno.test('requestFromBody keeps only action, tier, level and return_url (a client exam_date is dropped)', () => {
  eq(requestFromBody({ action: 'sync_exam_date', exam_date: '2030-01-01', cancel_at: 1 }), { action: 'sync_exam_date', tier: undefined, level: undefined, return_url: undefined });
  eq(requestFromBody({ action: 'change_plan', level: 'complet', tier: 'premium', return_url: RET }), { action: 'change_plan', tier: 'premium', level: 'complet', return_url: RET });
  eq(requestFromBody({ action: 5, tier: {}, level: [] }), { action: '', tier: undefined, level: undefined, return_url: undefined });
  eq(requestFromBody({ action: 'change_plan', level: '', tier: 'premium' }), { action: 'change_plan', tier: 'premium', level: undefined, return_url: undefined });
});

Deno.test('targetLevel: level wins; empty or non-string level falls back to the legacy tier', () => {
  is(targetLevel({ level: 'complet', tier: 'standard' }), 'complet');
  is(targetLevel({ level: '', tier: 'premium' }), 'complet');
  is(targetLevel({ level: 3, tier: 'standard' }), 'essentiel');
  is(targetLevel({ level: 'gold', tier: 'premium' }), null);
  is(targetLevel({ tier: 'lifetime' }), null);
  is(targetLevel({}), null);
});

Deno.test('oneAccessRow: exactly one row, else throws', () => {
  eq(oneAccessRow([FREE]), FREE);
  for (const bad of [[], [FREE, FREE], null, {}]) {
    let threw = false;
    try { oneAccessRow(bad); } catch { threw = true; }
    is(threw, true, JSON.stringify(bad));
  }
});

// ── status ──────────────────────────────────────────────────────

Deno.test('status never creates a Stripe customer', async () => {
  const w = w0({ profile: { stripe_customer_id: null, subscription_tier: 'free' } });
  eq(await run(w, 'status'), { status: 200, body: { active: false, cancel_at_period_end: false } });
  eq(stripeCalls(w), []);
});

Deno.test('status: trialing → active with trial_end', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', 'std', { trialEnd: 1_700_000_000 })] });
  eq((await run(w, 'status')).body, {
    active: true, status: 'trialing', tier: 'standard', level: 'essentiel', cancel_at: null,
    cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: 1_700_000_000,
  });
});

Deno.test('status: past_due → active; v2 price reports its level and cancel_at', async () => {
  const w = w0({ subs: [psub('s1', 'past_due', 'comp_v2', { cancelAt: CUT })] });
  eq((await run(w, 'status')).body, {
    active: true, status: 'past_due', tier: null, level: 'complet', cancel_at: CUT,
    cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: null,
  });
});

Deno.test('status: cancel_at is the subscription\'s own value (unix seconds) or null', async () => {
  const withCut = w0({ subs: [psub('s1', 'active', 'comp_v2', { cancelAt: CUT })] });
  const b = (await run(withCut, 'status')).body;
  eq([b.cancel_at, b.cancel_at_period_end, b.current_period_end], [CUT, false, 1_800_000_000]);
  const without = w0({ subs: [psub('s1', 'active', 'comp_v2')] });
  is((await run(without, 'status')).body.cancel_at, null);
  is('cancel_at' in (await run(without, 'status')).body, true);
  eq(writes(withCut), []);
});

// A referral push (or its revert) leaves a paying subscription trialing: not a free trial.
const MARKER_KEY = 'gc_rp_0123456789abcdef0123456789abcdef';
Deno.test('status: a genuine first trial (no gc_rp_ key) returns trial_end', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', 'comp_v2', { trialEnd: 1_800_000_000, metadata: { other: '1' } })] });
  eq((await run(w, 'status')).body, {
    active: true, status: 'trialing', tier: null, level: 'complet', cancel_at: null,
    cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: 1_800_000_000,
  });
});

Deno.test('status: a live referral push marker → trial_end null, everything else unchanged', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', 'comp_v2', { trialEnd: 1_800_000_000,
    metadata: { [MARKER_KEY]: '1799000000:1800000000:1798000000' } })] });
  eq((await run(w, 'status')).body, {
    active: true, status: 'trialing', tier: null, level: 'complet', cancel_at: null,
    cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: null,
  });
  eq(stripeCalls(w), ['stripe:list:cus_1']);
});

Deno.test('status: a tombstone only (reverted push) → trial_end null', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', 'comp_v2', { trialEnd: 1_799_000_000,
    metadata: { [MARKER_KEY]: 'r:1799000000:1800000000:1798000000' } })] });
  const b = (await run(w, 'status')).body;
  eq([b.status, b.trial_end, b.current_period_end], ['trialing', null, 1_800_000_000]);
});

Deno.test('status: canceled only → active false', async () => {
  const w = w0({ subs: [psub('s1', 'canceled', 'std'), psub('s2', 'incomplete_expired', 'ess_v2')] });
  eq(await run(w, 'status'), { status: 200, body: { active: false, cancel_at_period_end: false } });
});

Deno.test('status reports the known monthly over a newer open sub on an unknown product', async () => {
  const w = w0({ subs: [psub('u9', 'active', 'unknown', { created: 9 }), psub('m1', 'active', 'ess_v2', { created: 2, cancelAt: CUT })] });
  const b = (await run(w, 'status')).body;
  is(b.level, 'essentiel');
  is(b.cancel_at, CUT);
  // Only the unknown one → still reported (fallback).
  const only = w0({ subs: [psub('u9', 'active', 'unknown')] });
  eq((await run(only, 'status')).body.active, true);
  is((await run(only, 'status')).body.level, null);
});

// ── portal / unknown ────────────────────────────────────────────

Deno.test('portal needs an existing customer and never creates one', async () => {
  const none = w0({ profile: { stripe_customer_id: null, subscription_tier: 'free' } });
  is((await run(none, 'portal')).status, 404);
  const w = w0();
  eq(await run(w, 'portal'), { status: 200, body: { url: 'https://billing.stripe.test/p' } });
  eq(stripeCalls(w), [`stripe:portal:cus_1:${RET}`]);
});

Deno.test('unknown action → 400', async () => {
  is((await run(w0(), 'refund')).status, 400);
});

// ── change_plan (disabled) ──────────────────────────────────────

Deno.test('change_plan is disabled: 409 plan_change_unavailable, no DB or Stripe call', async () => {
  const bodies: { tier?: string; level?: string }[] = [{ level: 'complet' }, { tier: 'premium' }, { level: 'essentiel' }, {}];
  for (const extra of bodies) {
    const w = w0({ subs: [psub('s1', 'active', 'ess_v2')] });
    eq(await run(w, 'change_plan', extra), {
      status: 409, body: { error: 'Le changement de formule se fait via une nouvelle offre.', code: 'plan_change_unavailable' },
    });
    eq(w.calls, [], JSON.stringify(extra));
  }
});

// ── lifetime detection (ledger + legacy profile guard) ──────────

Deno.test('lifetime from the ledger (complet, access_until NULL) blocks cancel', async () => {
  const w = w0({ access: LIFETIME_LEDGER, subs: [psub('s1', 'active', 'ess_v2')] });
  eq(await run(w, 'cancel'), { status: 409, body: { error: 'Votre accès à vie ne se résilie pas.', code: 'lifetime' } });
  eq(stripeCalls(w), []);
  eq(writes(w), []);
});

Deno.test('lifetime from the legacy profile tier blocks too', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'lifetime' }, subs: [psub('s1', 'active', 'std')] });
  is((await run(w, 'cancel')).status, 409);
  eq(writes(w), []);
});

Deno.test('a complet pass with an end date is not lifetime', async () => {
  const w = w0({ access: { level: 'complet', access_until: '2027-06-01T00:00:00Z', source: 'pass' }, subs: [psub('s1', 'active', 'std')] });
  is((await run(w, 'cancel')).status, 200);
  eq(writes(w), ['stripe:update:s1']);
});

Deno.test('a current_access DB error throws (no Stripe write)', async () => {
  const w = w0({ access: new Error('db down'), subs: [psub('s1', 'active', 'std')] });
  let threw = false;
  try { await run(w, 'cancel'); } catch { threw = true; }
  is(threw, true);
  eq(writes(w), []);
});

// ── cancel ──────────────────────────────────────────────────────

Deno.test('cancel works for trialing subscriptions (at period end)', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', 'std')] });
  eq(await run(w, 'cancel'), { status: 200, body: { success: true, cancel_at_period_end: true, current_period_end: 1_800_000_000 } });
  eq(w.updates, [{ id: 's1', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
});

Deno.test('cancel with nothing to cancel → 404', async () => {
  const none = w0({ subs: [psub('s1', 'canceled', 'std')] });
  is((await run(none, 'cancel')).status, 404);
});

Deno.test('cancel keeps a cancel_at Stripe already has and sends none: at period end, no proration, the flag', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: CUT })] });
  is((await run(w, 'cancel')).status, 200);
  eq(w.updates, [{ id: 's1', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
  eq([w.subs[0].cancelAt, w.subs[0].metadata], [CUT, { gocivique_ends_with_period: '1' }]);
});

// ── sync_exam_date (kept for older clients) ─────────────────────

Deno.test('sync_exam_date answers 200 { ok: true } and makes no Stripe or DB call', async () => {
  const cases: W[] = [
    w0({ subs: [psub('s1', 'active', 'ess_v2')] }),
    w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: CUT, metadata: { gocivique_cancel_at: String(CUT) } })] }),
    w0({ access: LIFETIME_LEDGER, subs: [psub('s1', 'active', 'comp_v2')] }),
    w0({ profile: null }),
  ];
  for (const w of cases) {
    eq(await run(w, 'sync_exam_date'), { status: 200, body: { ok: true } });
    eq(w.calls, []);
    eq(w.updates, []);
  }
});

Deno.test('sync_exam_date: a client exam_date or cancel_at in the body changes nothing', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2')] });
  const req = requestFromBody({ action: 'sync_exam_date', exam_date: '2027-03-15', cancel_at: 1 });
  eq(await handlePortal({ userId: 'u1', action: req.action, returnUrl: RET }, deps(w)), { status: 200, body: { ok: true } });
  eq(w.calls, []);
});

Deno.test('ENDS_WITH_PERIOD: same key as stripe-webhook, ≤ 40 characters', () => {
  is(ENDS_WITH_PERIOD, WEBHOOK_ENDS_WITH_PERIOD);
  is(ENDS_WITH_PERIOD.length <= 40, true);
});
