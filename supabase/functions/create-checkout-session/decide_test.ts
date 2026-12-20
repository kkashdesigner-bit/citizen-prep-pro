import { eq, is } from '../_test/assert.ts';
import { examCancelAt } from '../_shared/pricing.ts';
import { type CheckoutState, decideCheckout, type Decision, requestFromBody } from './decide.ts';

const NOW = new Date('2026-12-20T10:00:00Z');
const DAY = 86_400_000;

const st = (p: Partial<CheckoutState> = {}): CheckoutState => ({
  userId: 'u1',
  level: 'free',
  accessUntil: null,
  source: null,
  legacyLifetime: false,
  activeBySource: [],
  examDate: null,
  now: NOW,
  grantsForUpgrade: [],
  paymentsLast30d: [],
  trialUsed: false,
  hasOpenStripeSubscription: false,
  ...p,
});
const until = new Date(NOW.getTime() + 20 * DAY);
const essMonthly = (p: Partial<CheckoutState> = {}) =>
  st({ level: 'essentiel', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'monthly', level: 'essentiel' }], ...p });
const compMonthly = (p: Partial<CheckoutState> = {}) =>
  st({ level: 'complet', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'monthly', level: 'complet' }], ...p });
const lifetimeOwner = () =>
  st({ level: 'complet', accessUntil: null, source: 'lifetime', activeBySource: [{ source: 'lifetime', level: 'complet' }] });

const err = (d: Decision) => (d.kind === 'error' ? [d.status, d.code] : ['not an error', d.kind]);

Deno.test('free + complet monthly, no exam date → subscription, 3-day trial, no cancelAt', () => {
  const d = decideCheckout(st(), { level: 'complet', offer: 'monthly' });
  eq(d, {
    kind: 'subscription',
    priceEnv: 'STRIPE_COMPLET_MONTHLY_PRICE_ID',
    trialDays: 3,
    cancelAt: null,
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'monthly' },
  });
});

Deno.test('essentiel monthly with an exam date → cancelAt = examCancelAt(date, now)', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const d = decideCheckout(st({ examDate: '2027-02-04', now }), { level: 'essentiel', offer: 'monthly' });
  if (d.kind !== 'subscription') throw new Error(`expected subscription, got ${d.kind}`);
  const expected = examCancelAt('2027-02-04', now);
  is(typeof expected, 'number');
  is(d.cancelAt, expected);
  is(d.priceEnv, 'STRIPE_ESSENTIEL_MONTHLY_PRICE_ID');
});

Deno.test('exam date today or yesterday → cancelAt null', () => {
  for (const examDate of ['2026-12-20', '2026-12-19']) {
    const d = decideCheckout(st({ examDate }), { level: 'essentiel', offer: 'monthly' });
    if (d.kind !== 'subscription') throw new Error(`expected subscription, got ${d.kind}`);
    is(d.cancelAt, null, examDate);
  }
});

Deno.test('trial already used → trialDays 0', () => {
  const d = decideCheckout(st({ trialUsed: true }), { level: 'complet', offer: 'monthly' });
  if (d.kind !== 'subscription') throw new Error(`expected subscription, got ${d.kind}`);
  is(d.trialDays, 0);
});

Deno.test('complet active + essentiel pass_3m or monthly → 409 lower_level', () => {
  const complet = st({ level: 'complet', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'complet' }] });
  eq(err(decideCheckout(complet, { level: 'essentiel', offer: 'pass_3m' })), [409, 'lower_level']);
  eq(err(decideCheckout(complet, { level: 'essentiel', offer: 'monthly' })), [409, 'lower_level']);
  eq(err(decideCheckout(complet, { level: 'essentiel', offer: 'pass_exam' })), [409, 'lower_level']);
  // lower_level wins over has_subscription
  eq(err(decideCheckout(compMonthly(), { level: 'essentiel', offer: 'monthly' })), [409, 'lower_level']);
});

Deno.test('an active subscription (any level, legacy, or open in Stripe) blocks monthly → 409 has_subscription', () => {
  eq(err(decideCheckout(essMonthly(), { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  eq(err(decideCheckout(compMonthly(), { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  const legacy = st({ level: 'essentiel', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'legacy', level: 'essentiel' }] });
  eq(err(decideCheckout(legacy, { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  eq(err(decideCheckout(st({ hasOpenStripeSubscription: true }), { level: 'essentiel', offer: 'monthly' })), [409, 'has_subscription']);
});

Deno.test('essentiel pass active + essentiel monthly → 409 has_pass', () => {
  const pass = st({ level: 'essentiel', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'essentiel' }] });
  eq(err(decideCheckout(pass, { level: 'essentiel', offer: 'monthly' })), [409, 'has_pass']);
  eq(err(decideCheckout(pass, { level: 'complet', offer: 'monthly' })), [409, 'has_pass']);
});

Deno.test('essentiel monthly active + essentiel pass_3m → payment that cancels the monthly at period end', () => {
  const d = decideCheckout(essMonthly(), { level: 'essentiel', offer: 'pass_3m' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_ESSENTIEL_PASS3_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'essentiel', offer: 'pass_3m', cancel_monthly_at_period_end: '1' },
  });
});

Deno.test('pass without a monthly: no cancel flag; pass_exam uses its own price', () => {
  const d = decideCheckout(st(), { level: 'complet', offer: 'pass_exam' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_PASSEXAM_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'pass_exam' },
  });
});

Deno.test('lifetime owner + any offer → 409 already_lifetime', () => {
  const reqs = [
    { level: 'complet', offer: 'monthly' },
    { level: 'complet', offer: 'pass_3m' },
    { level: 'essentiel', offer: 'pass_exam' },
    { offer: 'extension' },
    { offer: 'upgrade_pass' },
    { offer: 'lifetime' },
  ];
  for (const r of reqs) eq(err(decideCheckout(lifetimeOwner(), r)), [409, 'already_lifetime'], r.offer);
});

Deno.test('upgrade_pass: essentiel pass_3m with 45 of 90 days left → pay 500', () => {
  const start = new Date(NOW.getTime() - 45 * DAY), end = new Date(NOW.getTime() + 45 * DAY);
  const s = st({
    level: 'essentiel', accessUntil: end, source: 'pass',
    activeBySource: [{ source: 'pass_3m', level: 'essentiel' }],
    grantsForUpgrade: [{ offer: 'pass_3m', startsAt: start, endsAt: end }],
  });
  const d = decideCheckout(s, { level: 'essentiel', offer: 'upgrade_pass' });
  eq(d, {
    kind: 'payment',
    amountCents: 500,
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'upgrade_pass', credit_cents: '500' },
  });
});

Deno.test('upgrade_pass with nothing to upgrade → 409 nothing_to_upgrade', () => {
  eq(err(decideCheckout(st(), { offer: 'upgrade_pass' })), [409, 'nothing_to_upgrade']);
  const complet = st({
    level: 'complet', accessUntil: until, source: 'pass',
    activeBySource: [{ source: 'pass_3m', level: 'complet' }],
    // even with essentiel grants left, a complet user has nothing to upgrade
    grantsForUpgrade: [{ offer: 'pass_3m', startsAt: NOW, endsAt: until }],
  });
  eq(err(decideCheckout(complet, { offer: 'upgrade_pass' })), [409, 'nothing_to_upgrade']);
  // essentiel via monthly only: no pass time to upgrade
  eq(err(decideCheckout(essMonthly(), { offer: 'upgrade_pass' })), [409, 'nothing_to_upgrade']);
});

Deno.test('lifetime: last-30-day payments are credited; none → fixed lifetime price', () => {
  const credited = decideCheckout(essMonthly({ paymentsLast30d: [1199] }), { offer: 'lifetime' });
  eq(credited, {
    kind: 'payment',
    amountCents: 5800,
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'lifetime', credit_cents: '1199' },
  });
  const plain = decideCheckout(st(), { offer: 'lifetime' });
  eq(plain, {
    kind: 'payment',
    priceEnv: 'STRIPE_LIFETIME_V2_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'lifetime', credit_cents: '0' },
  });
});

Deno.test('lifetime requested with level essentiel is treated as complet (and never lower_level)', () => {
  const d = decideCheckout(compMonthly(), { level: 'essentiel', offer: 'lifetime' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  is(d.metadata.level, 'complet');
  is(d.priceEnv, 'STRIPE_LIFETIME_V2_PRICE_ID');
});

Deno.test('extension: needs an active pass; level comes from the pass, not the request', () => {
  eq(err(decideCheckout(st(), { offer: 'extension' })), [409, 'nothing_to_upgrade']);
  eq(err(decideCheckout(compMonthly(), { offer: 'extension' })), [409, 'nothing_to_upgrade']);
  const compPass = st({ level: 'complet', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'complet' }] });
  const d = decideCheckout(compPass, { level: 'essentiel', offer: 'extension' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_EXTENSION_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'extension' },
  });
  // complet monthly + essentiel pass: the extension extends the essentiel pass
  const mixed = compMonthly({ activeBySource: [{ source: 'monthly', level: 'complet' }, { source: 'pass_exam', level: 'essentiel' }] });
  const m = decideCheckout(mixed, { offer: 'extension' });
  if (m.kind !== 'payment') throw new Error(`expected payment, got ${m.kind}`);
  is(m.priceEnv, 'STRIPE_ESSENTIEL_EXTENSION_PRICE_ID');
});

Deno.test('unknown offer, or monthly / pass without a valid level → 400 invalid_offer', () => {
  for (const r of [{ offer: 'yearly' }, { offer: '' }, { offer: 'toString' }, { offer: 42 }, {}]) {
    eq(err(decideCheckout(st(), r as never)), [400, 'invalid_offer'], JSON.stringify(r));
  }
  for (const offer of ['monthly', 'pass_3m', 'pass_exam']) {
    eq(err(decideCheckout(st(), { offer })), [400, 'invalid_offer'], offer);
    eq(err(decideCheckout(st(), { offer, level: 'premium' })), [400, 'invalid_offer'], offer);
  }
  // invalid request wins over already_lifetime
  eq(err(decideCheckout(lifetimeOwner(), { offer: 'nope' })), [400, 'invalid_offer']);
});

Deno.test('every success result carries supabase_user_id, level and offer as strings', () => {
  const start = new Date(NOW.getTime() - DAY), end = new Date(NOW.getTime() + 30 * DAY);
  const essPass = st({
    level: 'essentiel', accessUntil: end, source: 'pass',
    activeBySource: [{ source: 'pass_3m', level: 'essentiel' }],
    grantsForUpgrade: [{ offer: 'pass_3m', startsAt: start, endsAt: end }],
  });
  const cases: [CheckoutState, { level?: string; offer: string }][] = [
    [st(), { level: 'essentiel', offer: 'monthly' }],
    [st(), { level: 'complet', offer: 'pass_3m' }],
    [st(), { level: 'essentiel', offer: 'pass_exam' }],
    [essPass, { offer: 'extension' }],
    [essPass, { offer: 'upgrade_pass' }],
    [st(), { offer: 'lifetime' }],
    [st({ paymentsLast30d: [799] }), { offer: 'lifetime' }],
  ];
  for (const [s, r] of cases) {
    const d = decideCheckout(s, r);
    if (d.kind === 'error') throw new Error(`${r.offer}: unexpected ${d.code}`);
    for (const k of ['supabase_user_id', 'level', 'offer']) {
      is(typeof d.metadata[k], 'string', `${r.offer}.${k}`);
    }
    is(d.metadata.supabase_user_id, 'u1');
    if (d.kind === 'payment') is((d.priceEnv === undefined) !== (d.amountCents === undefined), true, `${r.offer} price xor amount`);
  }
});

Deno.test('requestFromBody: legacy { tier } maps to (level, offer); offer wins when both are sent', () => {
  eq(requestFromBody({ tier: 'premium' }), { level: 'complet', offer: 'monthly' });
  eq(requestFromBody({ tier: 'standard' }), { level: 'essentiel', offer: 'monthly' });
  eq(requestFromBody({ tier: 'lifetime' }), { level: 'complet', offer: 'lifetime' });
  eq(requestFromBody({ tier: 'yearly' }), { level: null, offer: '' });
  eq(requestFromBody({ offer: 'pass_3m', level: 'essentiel', tier: 'premium' }), { level: 'essentiel', offer: 'pass_3m' });
  eq(requestFromBody({ offer: 'lifetime' }), { level: null, offer: 'lifetime' });
  eq(requestFromBody({ offer: 7, level: [] }), { level: null, offer: '' });
  // a null / non-string offer counts as missing → legacy mapping
  eq(requestFromBody({ offer: null, tier: 'standard' }), { level: 'essentiel', offer: 'monthly' });
  eq(requestFromBody({ offer: 3, tier: 'premium' }), { level: 'complet', offer: 'monthly' });
  // a mapped legacy body decides like the new one
  const d = decideCheckout(st(), requestFromBody({ tier: 'premium' }));
  if (d.kind !== 'subscription') throw new Error(`expected subscription, got ${d.kind}`);
  eq([d.priceEnv, d.metadata.level, d.metadata.offer], ['STRIPE_COMPLET_MONTHLY_PRICE_ID', 'complet', 'monthly']);
});

Deno.test('legacy profile lifetime (no ledger grant) → 409 already_lifetime for every offer', () => {
  for (const r of [requestFromBody({ tier: 'premium' }), { offer: 'lifetime' }, { level: 'complet', offer: 'pass_3m' }]) {
    eq(err(decideCheckout(st({ legacyLifetime: true }), r)), [409, 'already_lifetime'], String(r.offer));
  }
});

Deno.test('backfilled legacy complet grant with no end → already_lifetime', () => {
  const s = st({ level: 'complet', accessUntil: null, source: 'lifetime', activeBySource: [{ source: 'legacy', level: 'complet' }] });
  eq(err(decideCheckout(s, { offer: 'lifetime' })), [409, 'already_lifetime']);
  eq(err(decideCheckout(s, { level: 'complet', offer: 'monthly' })), [409, 'already_lifetime']);
});

Deno.test('upgrade_pass: extension-only essentiel time is upgradable (gap 300), half left → pay 150', () => {
  const end = new Date(NOW.getTime() + 10 * DAY);
  const s = st({
    level: 'essentiel', accessUntil: end, source: 'pass',
    activeBySource: [{ source: 'extension', level: 'essentiel' }],
    grantsForUpgrade: [{ offer: 'extension', startsAt: new Date(NOW.getTime() - 10 * DAY), endsAt: end }],
  });
  eq(decideCheckout(s, { offer: 'upgrade_pass' }), {
    kind: 'payment',
    amountCents: 150,
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'upgrade_pass', credit_cents: '150' },
  });
});

Deno.test('upgrade_pass: no remaining row (only already-ended ones) → nothing_to_upgrade', () => {
  const s = st({
    level: 'essentiel', accessUntil: until, source: 'subscription',
    activeBySource: [{ source: 'monthly', level: 'essentiel' }],
    grantsForUpgrade: [{ offer: 'extension', startsAt: new Date(NOW.getTime() - 40 * DAY), endsAt: new Date(NOW.getTime() - 10 * DAY) }],
  });
  eq(err(decideCheckout(s, { offer: 'upgrade_pass' })), [409, 'nothing_to_upgrade']);
});

Deno.test('upgrade_pass: a queued (future-start) essentiel pass_3m is charged the full gap, plus the current extension pro rata', () => {
  const curEnd = new Date(NOW.getTime() + 10 * DAY);
  const s = st({
    level: 'essentiel', accessUntil: new Date(NOW.getTime() + 100 * DAY), source: 'pass',
    activeBySource: [{ source: 'pass_exam', level: 'essentiel' }],
    grantsForUpgrade: [
      { offer: 'extension', startsAt: new Date(NOW.getTime() - 20 * DAY), endsAt: curEnd },
      { offer: 'pass_3m', startsAt: curEnd, endsAt: new Date(curEnd.getTime() + 90 * DAY) },
    ],
  });
  const d = decideCheckout(s, { offer: 'upgrade_pass' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  eq([d.amountCents, d.metadata.credit_cents], [1100, '1100']);
});

Deno.test('Stripe-only open subscription (empty ledger) + pass_3m → cancel_monthly_at_period_end', () => {
  const d = decideCheckout(st({ hasOpenStripeSubscription: true }), { level: 'complet', offer: 'pass_3m' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  is(d.metadata.cancel_monthly_at_period_end, '1');
});

Deno.test('has_subscription is checked before has_pass (active pass + open Stripe subscription)', () => {
  const s = st({
    level: 'essentiel', accessUntil: until, source: 'pass',
    activeBySource: [{ source: 'pass_3m', level: 'essentiel' }],
    hasOpenStripeSubscription: true,
  });
  eq(err(decideCheckout(s, { level: 'essentiel', offer: 'monthly' })), [409, 'has_subscription']);
  eq(err(decideCheckout(essMonthly(), { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
});

Deno.test('lifetime credit is capped so lifetime costs at least 100', () => {
  const d = decideCheckout(st({ paymentsLast30d: [4499, 2999] }), { offer: 'lifetime' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  eq([d.amountCents, d.priceEnv, d.metadata.credit_cents], [100, undefined, '6899']);
});
