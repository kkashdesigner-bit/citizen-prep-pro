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
const legacyEssMonthly = (p: Partial<CheckoutState> = {}) =>
  st({ level: 'essentiel', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'legacy', level: 'essentiel' }], ...p });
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

Deno.test('monthly with an exam date → cancelAt = examCancelAt(date, now)', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const d = decideCheckout(st({ examDate: '2027-02-04', now }), { level: 'complet', offer: 'monthly' });
  if (d.kind !== 'subscription') throw new Error(`expected subscription, got ${d.kind}`);
  const expected = examCancelAt('2027-02-04', now);
  is(typeof expected, 'number');
  is(d.cancelAt, expected);
  is(d.priceEnv, 'STRIPE_COMPLET_MONTHLY_PRICE_ID');
});

Deno.test('free user asking for essentiel monthly is sold complet monthly (the request level is ignored)', () => {
  const d = decideCheckout(st(), { level: 'essentiel', offer: 'monthly' });
  eq(d, {
    kind: 'subscription',
    priceEnv: 'STRIPE_COMPLET_MONTHLY_PRICE_ID',
    trialDays: 3,
    cancelAt: null,
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'monthly' },
  });
  // no level, or a bogus one, is ignored too
  for (const r of [{ offer: 'monthly' }, { offer: 'monthly', level: 'premium' }, { offer: 'monthly', level: 7 }]) {
    const x = decideCheckout(st(), r);
    if (x.kind !== 'subscription') throw new Error(`${JSON.stringify(r)}: expected subscription, got ${x.kind}`);
    eq([x.priceEnv, x.metadata.level], ['STRIPE_COMPLET_MONTHLY_PRICE_ID', 'complet'], JSON.stringify(r));
  }
});

Deno.test('pass_exam and upgrade_pass are no longer sold → 400 offer_not_sold', () => {
  for (const r of [{ offer: 'pass_exam', level: 'complet' }, { offer: 'pass_exam', level: 'essentiel' }, { offer: 'pass_exam' }, { offer: 'upgrade_pass' }]) {
    eq(err(decideCheckout(st(), r)), [400, 'offer_not_sold'], JSON.stringify(r));
  }
  // even for an essentiel pass holder who could have upgraded before
  const start = new Date(NOW.getTime() - 45 * DAY), end = new Date(NOW.getTime() + 45 * DAY);
  const essPass = st({
    level: 'essentiel', accessUntil: end, source: 'pass',
    activeBySource: [{ source: 'pass_3m', level: 'essentiel' }],
    grantsForUpgrade: [{ offer: 'pass_3m', startsAt: start, endsAt: end }],
  });
  eq(err(decideCheckout(essPass, { offer: 'upgrade_pass' })), [400, 'offer_not_sold']);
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

Deno.test('lower_level can no longer happen: an essentiel request from a complet user is sold complet', () => {
  const complet = st({ level: 'complet', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'complet' }] });
  const d = decideCheckout(complet, { level: 'essentiel', offer: 'pass_3m' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_PASS3_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' },
  });
  eq(err(decideCheckout(complet, { level: 'essentiel', offer: 'monthly' })), [409, 'has_pass']);
  eq(err(decideCheckout(compMonthly(), { level: 'essentiel', offer: 'monthly' })), [409, 'has_subscription']);
});

Deno.test('an active subscription (any level, legacy, or open in Stripe) blocks monthly → 409 has_subscription', () => {
  eq(err(decideCheckout(essMonthly(), { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  eq(err(decideCheckout(compMonthly(), { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  const legacy = st({ level: 'essentiel', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'legacy', level: 'essentiel' }] });
  eq(err(decideCheckout(legacy, { level: 'complet', offer: 'monthly' })), [409, 'has_subscription']);
  eq(err(decideCheckout(st({ hasOpenStripeSubscription: true }), { level: 'essentiel', offer: 'monthly' })), [409, 'has_subscription']);
});

Deno.test('legacy essentiel monthly + monthly → 409 has_subscription (whatever level is asked)', () => {
  for (const r of [{ offer: 'monthly' }, { level: 'essentiel', offer: 'monthly' }, { level: 'complet', offer: 'monthly' }]) {
    eq(err(decideCheckout(legacyEssMonthly(), r)), [409, 'has_subscription'], JSON.stringify(r));
  }
});

Deno.test('essentiel pass active + essentiel monthly → 409 has_pass', () => {
  const pass = st({ level: 'essentiel', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'essentiel' }] });
  eq(err(decideCheckout(pass, { level: 'essentiel', offer: 'monthly' })), [409, 'has_pass']);
  eq(err(decideCheckout(pass, { level: 'complet', offer: 'monthly' })), [409, 'has_pass']);
});

Deno.test('legacy essentiel monthly + pass_3m → complet payment that cancels the monthly and starts now', () => {
  const d = decideCheckout(legacyEssMonthly(), { offer: 'pass_3m' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_PASS3_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1', starts_now: '1' },
  });
  // a v2 essentiel monthly (if any exists) is just as lower
  const v2 = decideCheckout(essMonthly(), { level: 'essentiel', offer: 'pass_3m' });
  if (v2.kind !== 'payment') throw new Error(`expected payment, got ${v2.kind}`);
  eq([v2.priceEnv, v2.metadata.level, v2.metadata.cancel_monthly_at_period_end, v2.metadata.starts_now],
    ['STRIPE_COMPLET_PASS3_PRICE_ID', 'complet', '1', '1']);
});

Deno.test('complet monthly + pass_3m → cancels the monthly, NO starts_now (same level waits)', () => {
  const d = decideCheckout(compMonthly(), { level: 'complet', offer: 'pass_3m' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_PASS3_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' },
  });
  // complet legacy (old Premium) too
  const prem = decideCheckout(st({ level: 'complet', accessUntil: until, source: 'subscription', activeBySource: [{ source: 'legacy', level: 'complet' }] }), { offer: 'pass_3m' });
  if (prem.kind !== 'payment') throw new Error(`expected payment, got ${prem.kind}`);
  eq([prem.metadata.cancel_monthly_at_period_end, 'starts_now' in prem.metadata], ['1', false]);
});

Deno.test('pass_3m without a monthly: no cancel flag, no starts_now', () => {
  const d = decideCheckout(st(), { level: 'essentiel', offer: 'pass_3m' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_PASS3_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' },
  });
});

Deno.test('lifetime owner + any offer → 409 already_lifetime', () => {
  const reqs = [
    { level: 'complet', offer: 'monthly' },
    { level: 'complet', offer: 'pass_3m' },
    { offer: 'extension' },
    { offer: 'lifetime' },
  ];
  for (const r of reqs) eq(err(decideCheckout(lifetimeOwner(), r)), [409, 'already_lifetime'], r.offer);
  // an offer that is not sold is refused first, as a bad request
  for (const offer of ['pass_exam', 'upgrade_pass']) eq(err(decideCheckout(lifetimeOwner(), { offer })), [400, 'offer_not_sold'], offer);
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

Deno.test('extension: needs an active pass (any level); always complet', () => {
  eq(err(decideCheckout(st(), { offer: 'extension' })), [409, 'nothing_to_upgrade']);
  eq(err(decideCheckout(compMonthly(), { offer: 'extension' })), [409, 'nothing_to_upgrade']);
  const compPass = st({ level: 'complet', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_3m', level: 'complet' }] });
  const d = decideCheckout(compPass, { level: 'essentiel', offer: 'extension' });
  eq(d, {
    kind: 'payment',
    priceEnv: 'STRIPE_COMPLET_EXTENSION_PRICE_ID',
    metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'extension' },
  });
  // an essentiel pass holder (legacy) is sold the complet extension too
  for (const s of [
    st({ level: 'essentiel', accessUntil: until, source: 'pass', activeBySource: [{ source: 'pass_exam', level: 'essentiel' }] }),
    compMonthly({ activeBySource: [{ source: 'monthly', level: 'complet' }, { source: 'pass_exam', level: 'essentiel' }] }),
  ]) {
    eq(decideCheckout(s, { level: 'essentiel', offer: 'extension' }), {
      kind: 'payment',
      priceEnv: 'STRIPE_COMPLET_EXTENSION_PRICE_ID',
      metadata: { supabase_user_id: 'u1', level: 'complet', offer: 'extension' },
    });
  }
});

Deno.test('unknown offer string → 400 invalid_offer (not offer_not_sold); level is never checked', () => {
  for (const r of [{ offer: 'yearly' }, { offer: '' }, { offer: 'toString' }, { offer: 'hasOwnProperty' }, { offer: 'PASS_3M' }, { offer: 42 }, {}]) {
    eq(err(decideCheckout(st(), r as never)), [400, 'invalid_offer'], JSON.stringify(r));
  }
  for (const offer of ['monthly', 'pass_3m']) {
    for (const level of [undefined, 'premium', 'essentiel']) {
      const d = decideCheckout(st(), { offer, level });
      if (d.kind === 'error') throw new Error(`${offer}/${level}: unexpected ${d.code}`);
      is(d.metadata.level, 'complet', `${offer}/${level}`);
    }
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
    [legacyEssMonthly(), { offer: 'pass_3m' }],
    [essPass, { offer: 'extension' }],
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
    is(d.metadata.level, 'complet', `${r.offer} is complet`);
    for (const [k, v] of Object.entries(d.metadata)) is(typeof v, 'string', `${r.offer}.${k}`);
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
  // legacy standard (was essentiel monthly) is now sold complet monthly
  const std = decideCheckout(st(), requestFromBody({ tier: 'standard' }));
  if (std.kind !== 'subscription') throw new Error(`expected subscription, got ${std.kind}`);
  eq([std.priceEnv, std.metadata.level, std.metadata.offer], ['STRIPE_COMPLET_MONTHLY_PRICE_ID', 'complet', 'monthly']);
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

Deno.test('Stripe-only open subscription (empty ledger) + pass_3m → cancel_monthly_at_period_end, no starts_now (level unknown)', () => {
  const d = decideCheckout(st({ hasOpenStripeSubscription: true }), { level: 'complet', offer: 'pass_3m' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  is(d.metadata.cancel_monthly_at_period_end, '1');
  is('starts_now' in d.metadata, false);
});

Deno.test('Stripe-only open subscription whose last ledger subscription grant is essentiel → starts_now', () => {
  const ess = decideCheckout(st({ hasOpenStripeSubscription: true, lastSubscriptionLevel: 'essentiel' }), { offer: 'pass_3m' });
  if (ess.kind !== 'payment') throw new Error(`expected payment, got ${ess.kind}`);
  eq([ess.metadata.cancel_monthly_at_period_end, ess.metadata.starts_now], ['1', '1']);
  const comp = decideCheckout(st({ hasOpenStripeSubscription: true, lastSubscriptionLevel: 'complet' }), { offer: 'pass_3m' });
  if (comp.kind !== 'payment') throw new Error(`expected payment, got ${comp.kind}`);
  eq([comp.metadata.cancel_monthly_at_period_end, 'starts_now' in comp.metadata], ['1', false]);
  // the ledger level alone (no running subscription anywhere) sets nothing
  const none = decideCheckout(st({ lastSubscriptionLevel: 'essentiel' }), { offer: 'pass_3m' });
  if (none.kind !== 'payment') throw new Error(`expected payment, got ${none.kind}`);
  eq(none.metadata, { supabase_user_id: 'u1', level: 'complet', offer: 'pass_3m' });
});

Deno.test('a running complet subscription next to a legacy essentiel one → no starts_now (the complet one is the same level)', () => {
  const s = st({ level: 'complet', accessUntil: until, source: 'subscription',
    activeBySource: [{ source: 'legacy', level: 'essentiel' }, { source: 'monthly', level: 'complet' }] });
  const d = decideCheckout(s, { offer: 'pass_3m' });
  if (d.kind !== 'payment') throw new Error(`expected payment, got ${d.kind}`);
  eq([d.metadata.cancel_monthly_at_period_end, 'starts_now' in d.metadata], ['1', false]);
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

Deno.test('a referral month alone is neither a subscription nor a pass: monthly and pass_3m are sold, extension is not', () => {
  const ref = () => st({ level: 'complet', accessUntil: until, source: 'pass', activeBySource: [{ source: 'referral', level: 'complet' }] });
  is(decideCheckout(ref(), { level: 'complet', offer: 'monthly' }).kind, 'subscription');
  const pass = decideCheckout(ref(), { level: 'complet', offer: 'pass_3m' });
  eq([pass.kind, pass.kind === 'payment' ? pass.metadata.cancel_monthly_at_period_end ?? null : 'x'], ['payment', null]);
  eq(err(decideCheckout(ref(), { level: 'complet', offer: 'extension' })), [409, 'nothing_to_upgrade']);
});
