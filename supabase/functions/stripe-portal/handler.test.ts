import { eq, is } from '../_test/assert.ts';
import { examCancelAt } from '../_shared/pricing.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import {
  type CurrentAccess, handlePortal, oneAccessRow, type PortalDeps, type PortalProfile, type PortalSub, requestFromBody,
  targetLevel,
} from './handler.ts';
import { portalPricesFromEnv } from './plans.ts';

const NOW = new Date('2026-12-20T10:00:00Z');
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
  examDate: unknown;
  /** Every dependency call, reads included, in order. */
  calls: string[];
  updates: { id: string; params: Record<string, unknown> }[];
  emails: { type: string; data: Record<string, unknown> }[];
  logs: string[];
  updateError?: Error;
}

const psub = (id: string, status: string, kind: Kind, extra: Partial<PortalSub> = {}): PortalSub => ({
  id, status, created: 1, itemId: `si_${id}`, ...KIND[kind],
  cancelAt: null, cancelAtPeriodEnd: false, currentPeriodEnd: 1_800_000_000, trialEnd: null, metadata: {}, ...extra,
});

const deps = (w: W): PortalDeps => ({
  config: CFG,
  prices: portalPricesFromEnv((n) => ENV[n], CFG),
  now: () => new Date(NOW.getTime()),
  getProfile: () => { w.calls.push('db:getProfile'); return Promise.resolve(w.profile); },
  getCurrentAccess: (u) => {
    w.calls.push(`db:currentAccess:${u}`);
    return w.access instanceof Error ? Promise.reject(w.access) : Promise.resolve(w.access);
  },
  getExamDate: (u) => { w.calls.push(`db:examDate:${u}`); return Promise.resolve(w.examDate); },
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
  sendEmail: (type, data) => {
    w.calls.push(`email:${type}`);
    w.emails.push({ type, data });
    return Promise.resolve();
  },
  log: (m) => { w.logs.push(m); },
});

const w0 = (p: Partial<W> = {}): W => ({
  profile: { stripe_customer_id: 'cus_1', subscription_tier: 'standard', email: 'a@example.test', display_name: 'Ana' },
  subs: [], access: FREE, examDate: null, calls: [], updates: [], emails: [], logs: [], ...p,
});
const RET = 'https://gocivique.fr/settings';
const run = (w: W, action: string, extra: { tier?: string; level?: string } = {}) =>
  handlePortal({ userId: 'u1', action, returnUrl: RET, ...extra }, deps(w));
const writes = (w: W) => w.calls.filter((c) => c.startsWith('stripe:update') || c.startsWith('email:'));
const stripeCalls = (w: W) => w.calls.filter((c) => c.startsWith('stripe:'));
const EXAM_DATE = '2027-03-15';
const EXAM = examCancelAt(EXAM_DATE, NOW)!;
const LATER = examCancelAt('2027-05-10', NOW)!;
const LIFETIME_LEDGER: CurrentAccess = { level: 'complet', access_until: null, source: 'lifetime' };
const SET = (at: number | '') => ({ cancel_at: at, proration_behavior: 'none', metadata: { gocivique_cancel_at_applied: '1' } });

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
  const w = w0({ subs: [psub('s1', 'past_due', 'comp_v2', { cancelAt: EXAM })] });
  eq((await run(w, 'status')).body, {
    active: true, status: 'past_due', tier: null, level: 'complet', cancel_at: EXAM,
    cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: null,
  });
});

Deno.test('status: canceled only → active false', async () => {
  const w = w0({ subs: [psub('s1', 'canceled', 'std'), psub('s2', 'incomplete_expired', 'ess_v2')] });
  eq(await run(w, 'status'), { status: 200, body: { active: false, cancel_at_period_end: false } });
});

Deno.test('status reports the known monthly over a newer open sub on an unknown product', async () => {
  const w = w0({ subs: [psub('u9', 'active', 'unknown', { created: 9 }), psub('m1', 'active', 'ess_v2', { created: 2, cancelAt: EXAM })] });
  const b = (await run(w, 'status')).body;
  is(b.level, 'essentiel');
  is(b.cancel_at, EXAM);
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

Deno.test('lifetime from the ledger (complet, access_until NULL) blocks cancel and sync_exam_date', async () => {
  for (const action of ['cancel', 'sync_exam_date']) {
    const w = w0({ access: LIFETIME_LEDGER, subs: [psub('s1', 'active', 'ess_v2')], examDate: EXAM_DATE });
    eq(await run(w, action), { status: 409, body: { error: 'Votre accès à vie ne se résilie pas.', code: 'lifetime' } }, action);
    eq(stripeCalls(w), [], action);
    eq(writes(w), [], action);
  }
});

Deno.test('lifetime from the legacy profile tier blocks too', async () => {
  for (const action of ['cancel', 'sync_exam_date']) {
    const w = w0({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'lifetime' }, subs: [psub('s1', 'active', 'std')] });
    is((await run(w, action)).status, 409, action);
    eq(writes(w), [], action);
  }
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

Deno.test('a portal cancel sets the flag; a later sync is a no-op', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })], examDate: '2027-05-10' });
  is((await run(w, 'cancel')).status, 200);
  eq(w.updates, [{ id: 's1', params: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } } }]);
  eq(w.subs[0].metadata, { gocivique_ends_with_period: '1' });
  w.subs[0].cancelAtPeriodEnd = false; // even if the period-end flag were lifted, the durable flag holds
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  w.examDate = null;
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  is(w.updates.length, 1);
  eq(w.emails, []);
});

// ── sync_exam_date ──────────────────────────────────────────────

Deno.test('sync_exam_date: the date comes from the DB; Stripe update has proration none and the marker', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2')], examDate: EXAM_DATE });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  is(w.calls.includes('db:examDate:u1'), true);
  eq(w.updates, [{ id: 's1', params: SET(EXAM) }]);
  eq(w.emails, []);
});

Deno.test('sync_exam_date: a client exam_date never reaches the handler', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2')], examDate: EXAM_DATE });
  const req = requestFromBody({ action: 'sync_exam_date', exam_date: '2030-01-01' });
  const r = await handlePortal({ userId: 'u1', returnUrl: RET, ...req } as Parameters<typeof handlePortal>[0], deps(w));
  eq(r.body, { cancel_at: EXAM });
});

Deno.test('sync_exam_date: legacy monthly gets the date too', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'prem')], examDate: EXAM_DATE });
  eq((await run(w, 'sync_exam_date')).body, { cancel_at: EXAM });
  is(w.updates.length, 1);
});

Deno.test('sync_exam_date: same date → no update, 200 with the current cancel_at', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })], examDate: EXAM_DATE });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  eq(writes(w), []);
});

Deno.test('sync_exam_date: no date and no cancel_at → 200 null, nothing written', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2')] });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: null } });
  eq(writes(w), []);
});

Deno.test('sync_exam_date: null, "" and "unknown" clear cancel_at and send the email once', async () => {
  for (const examDate of [null, '', 'unknown']) {
    const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })], examDate });
    eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: null } }, String(examDate));
    eq(w.updates, [{ id: 's1', params: SET('') }], String(examDate));
    eq(w.emails, [{ type: 'monthly_renews_no_date', data: { email: 'a@example.test', firstName: 'Ana', previous_cancel_at: EXAM } }]);

    // A second sync sees the cleared subscription: no update, no second email.
    w.subs = [psub('s1', 'active', 'ess_v2', { cancelAt: null, metadata: { gocivique_cancel_at_applied: '1' } })];
    eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: null } });
    is(w.updates.length, 1);
    is(w.emails.length, 1);
  }
});

Deno.test('sync_exam_date: a malformed exam_date is a logged no-op', async () => {
  for (const examDate of ['2027-1-5', '2027-02-30', '2027-03-15T00:00:00', 42]) {
    const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })], examDate });
    eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } }, String(examDate));
    eq(writes(w), [], String(examDate));
    is(w.logs.length, 1, String(examDate));
  }
});

Deno.test('sync_exam_date: a failing send-email does not fail the sync', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })] });
  const d = deps(w);
  d.sendEmail = () => Promise.reject(new Error('send-email 400'));
  eq(await handlePortal({ userId: 'u1', action: 'sync_exam_date', returnUrl: RET }, d), { status: 200, body: { cancel_at: null } });
  is(w.updates.length, 1);
  is(w.logs.length, 1);
});

Deno.test('sync_exam_date: no profile email → no send, logged', async () => {
  const w = w0({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'standard', email: null }, subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })] });
  eq((await run(w, 'sync_exam_date')).body, { cancel_at: null });
  eq(w.emails, []);
  is(w.logs.length, 1);
});

Deno.test('sync_exam_date: a Stripe update error propagates and no email is sent', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })], updateError: new Error('stripe 500') });
  let threw = false;
  try { await run(w, 'sync_exam_date'); } catch { threw = true; }
  is(threw, true);
  eq(w.emails, []);
});

Deno.test('sync_exam_date: a pending gocivique_cancel_at gets the marker even when cancel_at is unchanged', async () => {
  const pending = { gocivique_cancel_at: String(EXAM) };
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM, metadata: pending })], examDate: EXAM_DATE });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  eq(w.updates, [{ id: 's1', params: { metadata: { gocivique_cancel_at_applied: '1' } } }]);
  // Before the webhook applied it (cancel_at still null) and no date now: marker only, no email.
  const early = w0({ subs: [psub('s1', 'active', 'ess_v2', { metadata: pending })], examDate: null });
  eq(await run(early, 'sync_exam_date'), { status: 200, body: { cancel_at: null } });
  eq(early.updates, [{ id: 's1', params: { metadata: { gocivique_cancel_at_applied: '1' } } }]);
  eq(early.emails, []);
  // Already marked → nothing.
  const done = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM, metadata: { ...pending, gocivique_cancel_at_applied: '1' } })], examDate: EXAM_DATE });
  await run(done, 'sync_exam_date');
  eq(done.updates, []);
});

Deno.test('sync_exam_date: an in-period exam cancel_at flagged by a pass purchase never moves', async () => {
  // stripe-webhook (pass with cancel_monthly_at_period_end) leaves an in-period cancel_at but adds the flag.
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM, metadata: { gocivique_ends_with_period: '1', gocivique_cancel_at_applied: '1' } })] });
  w.examDate = '2027-05-10';
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  w.examDate = null;
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: EXAM } });
  eq(writes(w), []);
  is(LATER > EXAM, true);
});

Deno.test('sync_exam_date: legacy yearly is left alone', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'yearly')], examDate: EXAM_DATE });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: null } });
  eq(writes(w), []);
});

Deno.test('sync_exam_date: a monthly is preferred over a legacy yearly', async () => {
  const w = w0({ subs: [psub('y1', 'active', 'yearly', { created: 5 }), psub('m1', 'active', 'ess_v2', { created: 2 })], examDate: EXAM_DATE });
  eq((await run(w, 'sync_exam_date')).body, { cancel_at: EXAM });
  eq(w.updates.map((u) => u.id), ['m1']);
});

Deno.test('sync_exam_date: a user cancel (cancel_at_period_end) is left alone', async () => {
  const w = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAtPeriodEnd: true, cancelAt: 1_800_000_000 })], examDate: EXAM_DATE });
  eq(await run(w, 'sync_exam_date'), { status: 200, body: { cancel_at: 1_800_000_000 } });
  eq(writes(w), []);
});

Deno.test('sync_exam_date: no open monthly → 404 no_subscription', async () => {
  const cases: W[] = [
    w0({ profile: { stripe_customer_id: null, subscription_tier: 'free' } }),
    w0({ subs: [] }),
    w0({ subs: [psub('s1', 'canceled', 'ess_v2', { cancelAt: EXAM })] }),
    w0({ subs: [psub('s1', 'active', 'unknown')] }),
  ];
  for (const w of cases) {
    w.examDate = EXAM_DATE;
    eq(await run(w, 'sync_exam_date'), { status: 404, body: { error: 'Aucun abonnement mensuel actif trouvé', code: 'no_subscription' } });
    eq(writes(w), []);
  }
});

Deno.test('sync_exam_date never writes the DB (no grants, no notifications): reads only', async () => {
  // PortalDeps has no DB writer at all; check the calls of a set and of a clear.
  const set = w0({ subs: [psub('s1', 'active', 'ess_v2')], examDate: EXAM_DATE });
  await run(set, 'sync_exam_date');
  eq(set.calls.filter((c) => c.startsWith('db:')), ['db:getProfile', 'db:currentAccess:u1', 'db:examDate:u1']);
  const clear = w0({ subs: [psub('s1', 'active', 'ess_v2', { cancelAt: EXAM })] });
  await run(clear, 'sync_exam_date');
  eq(clear.calls.filter((c) => c.startsWith('db:')), ['db:getProfile', 'db:currentAccess:u1', 'db:examDate:u1']);
  eq(clear.calls.filter((c) => c.startsWith('email:')), ['email:monthly_renews_no_date']);
});
