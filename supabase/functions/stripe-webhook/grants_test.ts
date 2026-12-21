import { eq, is } from '../_test/assert.ts';
import {
  type ExistingGrant,
  grantFromCheckoutPayment,
  grantFromInvoice,
  type InvoiceLite,
  invoiceSubscriptionLine,
  invoiceSubscriptionId,
  passStackEnd,
  type PriceMap,
  REFERRAL_REFERRER_CAP,
  MIN_REFERRAL_PAYMENT_CENTS,
  paidBefore,
  referralPushDecision,
  referralPushKey,
  isPushTrialInvoice,
  disputeBlocks,
  disputeStatusOf,
  findPushMarker,
  pushTombstoneValue,
  pushMarkers,
  CANCEL_AT_APPLIED,
  ENDS_WITH_PERIOD,
  parsePushMarker,
  pushMarkerValue,
  referralGrantRef,
  referralRewardPlan,
  type ReferralLite,
  paidPeriodEnd,
  priceMapFromEnv,
  refundPlan,
  runningSubscriptionEnd,
  sameLevelLatestEnd,
  upgradeRows,
} from './grants.ts';

const D = (s: string) => new Date(s);
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const unix = (s: string) => Date.parse(s) / 1000;

const NOW = D('2026-12-20T10:00:00Z');

const session = (meta: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  id: 'cs_1', amount_total: 2999, payment_intent: 'pi_1', metadata: meta, ...extra,
});

// ── grantFromCheckoutPayment ─────────────────────────────────────
Deno.test('complet pass_3m with no existing access → now .. now + 3 months, ref = payment_intent', () => {
  const g = grantFromCheckoutPayment(session({ level: 'complet', offer: 'pass_3m' }), null, NOW)!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref],
    ['complet', 'pass_3m', '2026-12-20T10:00:00.000Z', '2027-03-20T10:00:00.000Z', 2999, 'pi_1']);
});

Deno.test('pass stacks after an existing same-level end', () => {
  const g = grantFromCheckoutPayment(session({ level: 'complet', offer: 'pass_3m' }), D('2027-01-10T10:00:00Z'), NOW)!;
  eq([iso(g.starts_at), iso(g.ends_at)], ['2027-01-10T10:00:00.000Z', '2027-04-10T10:00:00.000Z']);
});

Deno.test('an existing end in the past does not delay the pass', () => {
  const g = grantFromCheckoutPayment(session({ level: 'essentiel', offer: 'pass_exam' }), D('2026-12-01T00:00:00Z'), NOW)!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at)],
    ['essentiel', 'pass_exam', '2026-12-20T10:00:00.000Z', '2027-06-20T10:00:00.000Z']);
});

Deno.test('lifetime → complet, starts now, never ends (level metadata ignored)', () => {
  const g = grantFromCheckoutPayment(session({ level: 'essentiel', offer: 'lifetime' }, { amount_total: 6999 }), null, NOW)!;
  eq([g.level, g.source, iso(g.starts_at), g.ends_at, g.amount_cents], ['complet', 'lifetime', iso(NOW), null, 6999]);
});

Deno.test('extension stacks after an existing end, one month', () => {
  const g = grantFromCheckoutPayment(
    session({ level: 'essentiel', offer: 'extension' }, { amount_total: 999 }), D('2027-02-15T08:00:00Z'), NOW)!;
  eq([g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents],
    ['extension', '2027-02-15T08:00:00.000Z', '2027-03-15T08:00:00.000Z', 999]);
});

Deno.test('stripe_ref: payment_intent object id, else cs:<session id>', () => {
  is(grantFromCheckoutPayment(session({ level: 'complet', offer: 'pass_3m' }, { payment_intent: { id: 'pi_obj' } }), null, NOW)!.stripe_ref, 'pi_obj');
  is(grantFromCheckoutPayment(session({ level: 'complet', offer: 'pass_3m' }, { payment_intent: null }), null, NOW)!.stripe_ref, 'cs:cs_1');
});

Deno.test('unknown, missing, monthly or upgrade_pass offer → null; pass without a valid level → null', () => {
  for (const meta of [{ level: 'complet', offer: 'bogus' }, { level: 'complet' }, { level: 'complet', offer: 'monthly' },
    { level: 'complet', offer: 'upgrade_pass' }, { offer: 'pass_3m' }, { level: 'gold', offer: 'pass_exam' }, { level: 'premium', offer: 'extension' }]) {
    is(grantFromCheckoutPayment(session(meta as Record<string, string>), null, NOW), null, JSON.stringify(meta));
  }
  is(grantFromCheckoutPayment({ id: 'cs_x', amount_total: 100, payment_intent: 'pi', metadata: null }, null, NOW), null, 'no metadata');
});

Deno.test('a missing amount_total is recorded as 0, never negative', () => {
  is(grantFromCheckoutPayment(session({ level: 'complet', offer: 'pass_3m' }, { amount_total: null }), null, NOW)!.amount_cents, 0);
});

// ── grantFromInvoice ─────────────────────────────────────────────
const MAP: PriceMap = {
  price_ess_monthly: { level: 'essentiel', source: 'monthly' },
  price_com_monthly: { level: 'complet', source: 'monthly' },
  prod_standard: { level: 'essentiel', source: 'legacy' },
  prod_premium: { level: 'complet', source: 'legacy' },
};

// Old (2023-10-16) invoice shape: the fallback path.
const invoice = (price: { id: string; product: string }, start: string, end: string, extra: Partial<InvoiceLite> = {}): InvoiceLite => ({
  id: 'in_1', amount_paid: 799, subscription: 'sub_1',
  lines: { data: [{ type: 'subscription', subscription: 'sub_1', price, period: { start: unix(start), end: unix(end) } }] },
  ...extra,
});

Deno.test('invoice period capped by subscription.cancel_at', () => {
  const g = grantFromInvoice(invoice({ id: 'price_ess_monthly', product: 'prod_v2' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    { id: 'sub_1', cancel_at: unix('2027-01-20T00:00:00Z') }, MAP)!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref],
    ['essentiel', 'monthly', '2027-01-01T00:00:00.000Z', '2027-01-20T00:00:00.000Z', 799, 'in_1']);
});

Deno.test('invoice without cancel_at → the full period', () => {
  const g = grantFromInvoice(invoice({ id: 'price_com_monthly', product: 'prod_v2' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    { id: 'sub_1', cancel_at: null }, MAP)!;
  eq([g.level, iso(g.ends_at)], ['complet', '2027-02-01T00:00:00.000Z']);
});

Deno.test('old STANDARD product (any price id) → essentiel legacy; old PREMIUM → complet legacy', () => {
  const s = grantFromInvoice(invoice({ id: 'price_old_std', product: 'prod_standard' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z',
    { amount_paid: 699 }), { id: 'sub_1', cancel_at: null }, MAP)!;
  eq([s.level, s.source, s.amount_cents], ['essentiel', 'legacy', 699]);
  const p = grantFromInvoice(invoice({ id: 'price_old_pre', product: 'prod_premium' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    { id: 'sub_1', cancel_at: null }, MAP)!;
  eq([p.level, p.source], ['complet', 'legacy']);
});

Deno.test('trialing invoice with amount_paid 0 → grant with amount 0 over the trial period', () => {
  const g = grantFromInvoice(invoice({ id: 'price_ess_monthly', product: 'prod_v2' }, '2026-12-20T10:00:00Z', '2026-12-23T10:00:00Z',
    { amount_paid: 0 }), { id: 'sub_1', cancel_at: null }, MAP)!;
  eq([g.amount_cents, iso(g.starts_at), iso(g.ends_at)], [0, '2026-12-20T10:00:00.000Z', '2026-12-23T10:00:00.000Z']);
});

Deno.test('unknown price → null; cancel_at at or before the period start → null', () => {
  is(grantFromInvoice(invoice({ id: 'price_x', product: 'prod_x' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    { id: 'sub_1', cancel_at: null }, MAP), null);
  is(invoiceSubscriptionLine(invoice({ id: 'price_x', product: 'prod_x' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'), MAP), null);
  is(grantFromInvoice(invoice({ id: 'price_ess_monthly', product: 'p' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    { id: 'sub_1', cancel_at: unix('2027-01-01T00:00:00Z') }, MAP), null);
});

Deno.test('proration / one-off lines are ignored; the subscription line is used', () => {
  const inv: InvoiceLite = {
    id: 'in_2', amount_paid: 1199, subscription: 'sub_1',
    lines: { data: [
      { type: 'invoiceitem', price: { id: 'price_com_monthly', product: 'p' }, period: { start: 1, end: 2 } },
      { type: 'subscription', subscription: 'sub_1', price: { id: 'price_com_monthly', product: 'p' },
        period: { start: unix('2027-03-01T00:00:00Z'), end: unix('2027-04-01T00:00:00Z') } },
    ] },
  };
  eq(iso(grantFromInvoice(inv, { id: 'sub_1', cancel_at: null }, MAP)!.starts_at), '2027-03-01T00:00:00.000Z');
});

Deno.test('priceMapFromEnv: v2 monthly prices + old STANDARD/PREMIUM products and optional legacy price ids', () => {
  const env: Record<string, string> = {
    STRIPE_ESSENTIEL_MONTHLY_PRICE_ID: 'price_e', STRIPE_COMPLET_MONTHLY_PRICE_ID: 'price_c',
    STRIPE_STANDARD_PRICE_ID: 'price_std', STRIPE_YEARLY_PRICE_ID: 'price_y',
  };
  const m = priceMapFromEnv((n) => env[n], { standardProductId: 'prod_s', premiumProductId: 'prod_p' });
  eq(m, {
    price_e: { level: 'essentiel', source: 'monthly' },
    price_c: { level: 'complet', source: 'monthly' },
    prod_s: { level: 'essentiel', source: 'legacy' },
    prod_p: { level: 'complet', source: 'legacy' },
    price_std: { level: 'essentiel', source: 'legacy' },
    price_y: { level: 'essentiel', source: 'legacy' },
  });
});

// ── upgradeRows ─────────────────────────────────────────────────
const row = (id: string, extra: Partial<ExistingGrant>): ExistingGrant => ({
  id, user_id: 'u1', level: 'essentiel', source: 'pass_3m', starts_at: D('2026-12-01T00:00:00Z'),
  ends_at: D('2027-03-01T00:00:00Z'), revoked_at: null, stripe_ref: `ref_${id}`, ...extra,
});

Deno.test('upgradeRows touches only essentiel pass/extension rows ending after now', () => {
  const r = upgradeRows([
    row('complet', { level: 'complet' }),
    row('monthly', { source: 'monthly' }),
    row('legacy', { source: 'legacy' }),
    row('revoked', { revoked_at: D('2026-12-10T00:00:00Z') }),
    row('expired', { starts_at: D('2026-09-01T00:00:00Z'), ends_at: D('2026-12-01T00:00:00Z') }),
    row('lifetime', { level: 'complet', source: 'lifetime', ends_at: null }),
  ], NOW, 'pi_up', 1000);
  eq(r, { updates: [], inserts: [] });
});

Deno.test('upgradeRows: a started row is split, a future row is revoked and copied; first insert carries the amount', () => {
  const r = upgradeRows([
    row('future', { source: 'extension', starts_at: D('2027-03-01T00:00:00Z'), ends_at: D('2027-04-01T00:00:00Z') }),
    row('started', {}),
  ], NOW, 'pi_up', 1234);
  eq(r.updates.map((u) => ({ id: u.id, ends_at: iso(u.ends_at ?? null), revoked_at: iso(u.revoked_at ?? null) })), [
    { id: 'started', ends_at: iso(NOW), revoked_at: null },
    { id: 'future', ends_at: null, revoked_at: iso(NOW) },
  ]);
  eq(r.inserts.map((g) => [g.user_id, g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]), [
    ['u1', 'complet', 'pass_3m', iso(NOW), '2027-03-01T00:00:00.000Z', 1234, 'pi_up:started'],
    ['u1', 'complet', 'extension', '2027-03-01T00:00:00.000Z', '2027-04-01T00:00:00.000Z', 0, 'pi_up:future'],
  ]);
});

Deno.test('upgradeRows: a row starting exactly now is treated as future (no zero-length row)', () => {
  const r = upgradeRows([row('edge', { starts_at: NOW })], NOW, 'pi_up', 500);
  eq(r.updates.map((u) => [u.id, iso(u.revoked_at ?? null)]), [['edge', iso(NOW)]]);
  eq(r.inserts.map((g) => [iso(g.starts_at), g.amount_cents]), [[iso(NOW), 500]]);
});

// ── clover (2026-01-28) invoice shape: the primary path ──────────
const cloverInvoice = (price: string, product: string, start: string, end: string, extra: Record<string, unknown> = {}): InvoiceLite => ({
  id: 'in_c', amount_paid: 799,
  parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_c' } },
  lines: { data: [
    { parent: { type: 'invoice_item_details', subscription_item_details: null }, pricing: { price_details: { price: 'price_x', product: 'prod_x' } },
      period: { start: 1, end: 2 } },
    { parent: { type: 'subscription_item_details', subscription_item_details: { subscription: 'sub_c' } },
      pricing: { type: 'price_details', price_details: { price, product } }, period: { start: unix(start), end: unix(end) } },
  ] },
  ...extra,
} as InvoiceLite);

Deno.test('clover invoice: subscription from parent.subscription_details, price from pricing.price_details', () => {
  const inv = cloverInvoice('price_com_monthly', 'prod_v2', '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z');
  is(invoiceSubscriptionId(inv), 'sub_c');
  const g = grantFromInvoice(inv, { id: 'sub_c', cancel_at: null }, MAP)!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.stripe_ref], ['complet', 'monthly', '2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z', 'in_c']);
  const legacy = grantFromInvoice(cloverInvoice('price_old', 'prod_standard', '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'), { id: 'sub_c', cancel_at: null }, MAP)!;
  eq([legacy.level, legacy.source], ['essentiel', 'legacy']);
  is(invoiceSubscriptionId(invoice({ id: 'p', product: 'q' }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z')), 'sub_1', 'old shape fallback');
});

// ── sameLevelLatestEnd ──────────────────────────────────────────
Deno.test('sameLevelLatestEnd ignores the legacy-sub backfill, revoked and other-level rows', () => {
  const end = sameLevelLatestEnd([
    row('bf', { source: 'legacy', stripe_ref: 'legacy-sub-u1', ends_at: D('2027-01-25T00:00:00Z') }),
    row('rev', { ends_at: D('2027-06-01T00:00:00Z'), revoked_at: D('2026-12-10T00:00:00Z') }),
    row('com', { level: 'complet', ends_at: D('2027-07-01T00:00:00Z') }),
    row('p', { ends_at: D('2027-01-10T00:00:00Z') }),
  ], 'essentiel', NOW);
  is(iso(end), '2027-01-10T00:00:00.000Z');
});

// ── refundPlan ──────────────────────────────────────────────────
Deno.test('refundPlan: upgrade refund restores a cut original and un-revokes a future one', () => {
  const grants: ExistingGrant[] = [
    row('started', { ends_at: NOW, stripe_ref: 'pi_a' }),
    row('future', { starts_at: D('2027-03-01T00:00:00Z'), ends_at: D('2027-04-01T00:00:00Z'), revoked_at: NOW, stripe_ref: 'pi_b' }),
    row('c1', { level: 'complet', starts_at: NOW, ends_at: D('2027-03-01T00:00:00Z'), stripe_ref: 'pi_up:started' }),
    row('c2', { level: 'complet', starts_at: D('2027-03-01T00:00:00Z'), ends_at: D('2027-04-01T00:00:00Z'), stripe_ref: 'pi_up:future' }),
  ];
  const p = refundPlan(grants, 'pi_up', null);
  eq(p.revoke, ['c1', 'c2']);
  eq(p.restore.map((r) => [r.id, iso(r.ends_at ?? null), r.unrevoke ?? false]),
    [['started', '2027-03-01T00:00:00.000Z', false], ['future', null, true]]);
  // Copies already revoked (retry, dispute after refund): nothing to do.
  const again = refundPlan(grants.map((g) => g.id.startsWith('c') ? { ...g, revoked_at: NOW } : g), 'pi_up', null);
  eq([again.matched.length, again.revoke, again.restore], [2, [], []]);
});

Deno.test('refundPlan: refund of an original pass covers its upgrade copies; invoice ref matches; nothing else', () => {
  const grants: ExistingGrant[] = [
    row('ess', { ends_at: NOW, stripe_ref: 'pi_ess' }),
    row('cp', { level: 'complet', starts_at: NOW, stripe_ref: 'pi_up:ess' }),
    row('m', { source: 'monthly', stripe_ref: 'in_1' }),
  ];
  eq(refundPlan(grants, 'pi_ess', null).revoke, ['ess', 'cp']);
  eq(refundPlan(grants, 'pi_x', 'in_1').revoke, ['m']);
  eq(refundPlan(grants, 'pi_none', null).matched, []);
});

// ── pass start: starts_now and the running monthly ──────────────
// A legacy essentiel monthly written by invoice.paid (not the legacy-sub backfill).
const legacyEss = (extra: Partial<ExistingGrant> = {}) =>
  row('L', { source: 'legacy', stripe_ref: 'in_L', starts_at: D('2026-12-05T00:00:00Z'), ends_at: D('2027-01-05T00:00:00Z'), ...extra });
/** What the webhook does for a pass payment: anchor from the ledger, then the grant. */
const passGrant = (meta: Record<string, string>, grants: ExistingGrant[]) =>
  grantFromCheckoutPayment(session(meta), passStackEnd(grants, meta, NOW), NOW)!;

Deno.test('pass with starts_now while a legacy essentiel monthly runs → complet grant starting at the payment time', () => {
  const g = passGrant({ level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1', starts_now: '1' }, [legacyEss()]);
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at)], ['complet', 'pass_3m', iso(NOW), '2027-03-20T10:00:00.000Z']);
});

Deno.test('the same pass without starts_now starts at the running monthly\'s period end (any level)', () => {
  const g = passGrant({ level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' }, [legacyEss()]);
  eq([g.level, iso(g.starts_at), iso(g.ends_at)], ['complet', '2027-01-05T00:00:00.000Z', '2027-04-05T00:00:00.000Z']);
  // a v2 essentiel monthly row too
  const m = passGrant({ level: 'complet', offer: 'pass_3m' }, [legacyEss({ source: 'monthly' })]);
  is(iso(m.starts_at), '2027-01-05T00:00:00.000Z');
});

Deno.test('complet monthly + pass without starts_now → starts at the monthly\'s end (same-level rule)', () => {
  const g = passGrant({ level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' },
    [row('M', { level: 'complet', source: 'monthly', stripe_ref: 'in_M', starts_at: D('2026-12-10T00:00:00Z'), ends_at: D('2027-01-10T00:00:00Z') })]);
  eq([iso(g.starts_at), iso(g.ends_at)], ['2027-01-10T00:00:00.000Z', '2027-04-10T00:00:00.000Z']);
});

Deno.test('pass start = the later of the same-level end and the running monthly end', () => {
  const later = row('P', { level: 'complet', source: 'pass_3m', starts_at: D('2026-12-01T00:00:00Z'), ends_at: D('2027-02-01T00:00:00Z') });
  const meta = { level: 'complet', offer: 'pass_3m' };
  is(iso(passStackEnd([legacyEss(), later], meta, NOW)), '2027-02-01T00:00:00.000Z', 'complet pass ends later');
  const earlier = { ...later, ends_at: D('2026-12-28T00:00:00Z') };
  is(iso(passStackEnd([legacyEss(), earlier], meta, NOW)), '2027-01-05T00:00:00.000Z', 'monthly ends later');
});

Deno.test('starts_now ignores the running monthly but never overlaps complet time already bought', () => {
  const queued = row('Q', { level: 'complet', source: 'pass_3m', starts_at: D('2027-01-05T00:00:00Z'), ends_at: D('2027-04-05T00:00:00Z') });
  const meta = { level: 'complet', offer: 'pass_3m', starts_now: '1' };
  is(passStackEnd([legacyEss()], meta, NOW), null);
  is(iso(passStackEnd([legacyEss(), queued], meta, NOW)), '2027-04-05T00:00:00.000Z');
});

Deno.test('runningSubscriptionEnd: active monthly/legacy rows of any level; backfill, revoked, ended, future and passes ignored', () => {
  is(runningSubscriptionEnd([], NOW), null);
  const end = runningSubscriptionEnd([
    row('bf', { source: 'legacy', stripe_ref: 'legacy-sub-u1', ends_at: D('2027-01-25T00:00:00Z') }),
    row('rev', { source: 'monthly', ends_at: D('2027-06-01T00:00:00Z'), revoked_at: D('2026-12-10T00:00:00Z') }),
    row('old', { source: 'monthly', starts_at: D('2026-11-01T00:00:00Z'), ends_at: D('2026-12-01T00:00:00Z') }),
    row('fut', { source: 'monthly', starts_at: D('2027-01-20T00:00:00Z'), ends_at: D('2027-02-20T00:00:00Z') }),
    row('pass', { source: 'pass_3m', ends_at: D('2027-05-01T00:00:00Z') }),
    row('life', { level: 'complet', source: 'legacy', stripe_ref: 'in_life', ends_at: null }),
    legacyEss(),
    row('cm', { level: 'complet', source: 'monthly', stripe_ref: 'in_cm', ends_at: D('2026-12-31T00:00:00Z') }),
  ], NOW);
  is(iso(end), '2027-01-05T00:00:00.000Z');
});

Deno.test('the legacy-sub backfill still never delays a pass', () => {
  const bf = row('bf', { source: 'legacy', stripe_ref: 'legacy-sub-u1', starts_at: D('2026-12-19T00:00:00Z'), ends_at: D('2027-01-23T00:00:00Z') });
  is(passStackEnd([bf], { level: 'complet', offer: 'pass_3m', cancel_monthly_at_period_end: '1' }, NOW), null);
  is(passStackEnd([bf], { level: 'essentiel', offer: 'pass_3m' }, NOW), null);
});

Deno.test('extension stacks after the same-level end only (a running other-level monthly does not delay it)', () => {
  const pass = row('P', { level: 'complet', source: 'pass_3m', starts_at: D('2026-12-01T00:00:00Z'), ends_at: D('2026-12-30T00:00:00Z') });
  const g = passGrant({ level: 'complet', offer: 'extension' }, [legacyEss(), pass]);
  eq([g.source, iso(g.starts_at), iso(g.ends_at)], ['extension', '2026-12-30T00:00:00.000Z', '2027-01-30T00:00:00.000Z']);
  const now = passGrant({ level: 'complet', offer: 'extension', starts_now: '1' }, [pass]);
  is(iso(now.starts_at), '2026-12-30T00:00:00.000Z', 'starts_now does not overlap same-level time');
});

Deno.test('passStackEnd: no valid level or no pass offer → null (grantFromCheckoutPayment rejects those)', () => {
  for (const meta of [{ offer: 'pass_3m' }, { level: 'gold', offer: 'pass_3m' }, { level: 'complet', offer: 'lifetime' },
    { level: 'complet', offer: 'upgrade_pass' }, { level: 'complet' }]) {
    is(passStackEnd([legacyEss({ level: 'complet' })], meta as Record<string, string>, NOW), null, JSON.stringify(meta));
  }
});

Deno.test('an in-flight upgrade_pass session (no longer created by checkout) is still converted by upgradeRows, not granted as a pass', () => {
  const meta = { supabase_user_id: 'u1', level: 'complet', offer: 'upgrade_pass', credit_cents: '500' };
  is(grantFromCheckoutPayment(session(meta, { amount_total: 500 }), null, NOW), null);
  const r = upgradeRows([row('ess', { starts_at: D('2026-11-20T10:00:00Z'), ends_at: D('2027-01-20T10:00:00Z') })], NOW, 'pi_1', 500);
  eq(r.inserts.map((g) => [g.level, g.source, iso(g.starts_at), iso(g.ends_at), g.amount_cents, g.stripe_ref]),
    [['complet', 'pass_3m', iso(NOW), '2027-01-20T10:00:00.000Z', 500, 'pi_1:ess']]);
  eq(r.updates.map((u) => [u.id, iso(u.ends_at ?? null)]), [['ess', iso(NOW)]]);
});

Deno.test('extension stacks after the latest live pass end of any level', () => {
  const ess = row('E', { source: 'pass_3m', starts_at: D('2026-11-20T00:00:00Z'), ends_at: D('2027-02-20T00:00:00Z') });
  const g = passGrant({ level: 'complet', offer: 'extension' }, [ess]);
  eq([g.level, iso(g.starts_at), iso(g.ends_at)], ['complet', '2027-02-20T00:00:00.000Z', '2027-03-20T00:00:00.000Z']);
  // revoked / ended passes and subscriptions do not count
  const none = passStackEnd([
    row('rev', { ends_at: D('2027-06-01T00:00:00Z'), revoked_at: D('2026-12-01T00:00:00Z') }),
    row('old', { starts_at: D('2026-09-01T00:00:00Z'), ends_at: D('2026-12-01T00:00:00Z') }),
    legacyEss(),
  ], { level: 'complet', offer: 'extension' }, NOW);
  is(none, null);
});

Deno.test('paidPeriodEnd: latest effective period end of the given subscriptions, after now', () => {
  const s = (end: string | null, cancelAt: string | null = null) => ({
    id: 's', status: 'active', productId: 'p', created: 1, customerId: 'c', priceId: null, cancel_at: cancelAt ? unix(cancelAt) : null,
    cancel_at_period_end: false, current_period_start: null, current_period_end: end ? unix(end) : null, metadata: {},
  });
  is(paidPeriodEnd([], NOW), null);
  is(iso(paidPeriodEnd([s('2027-01-05T00:00:00Z'), s('2027-01-20T00:00:00Z')], NOW)), '2027-01-20T00:00:00.000Z');
  is(iso(paidPeriodEnd([s('2027-01-20T00:00:00Z', '2027-01-10T00:00:00Z')], NOW)), '2027-01-10T00:00:00.000Z', 'in-period cancel_at ends it earlier');
  is(iso(paidPeriodEnd([s('2027-01-20T00:00:00Z', '2027-03-01T00:00:00Z')], NOW)), '2027-01-20T00:00:00.000Z', 'later cancel_at is cut to the period end');
  is(paidPeriodEnd([s('2026-12-01T00:00:00Z')], NOW), null, 'past end');
  is(paidPeriodEnd([s(null)], NOW), null, 'no period');
});

// ── referralRewardPlan ───────────────────────────────────────────
const REF: ReferralLite = {
  id: 'ref1', referrer_user_id: 'rr', referred_user_id: 'uu', status: 'linked',
  created_at: D('2026-12-15T00:00:00Z'), reward_ref: null,
  referrer_push_sub: null, referrer_push_from: null, referrer_push_to: null,
  referred_push_sub: null, referred_push_from: null, referred_push_to: null,
};
const g = (id: string, user: string, extra: Partial<ExistingGrant>): ExistingGrant => ({
  id, user_id: user, level: 'complet', source: 'pass_3m', starts_at: D('2026-12-16T00:00:00Z'),
  ends_at: D('2027-03-16T00:00:00Z'), revoked_at: null, stripe_ref: `ref_${id}`, amount_cents: 2999, ...extra,
});
const plan = (over: Partial<Parameters<typeof referralRewardPlan>[0]> = {}) => referralRewardPlan({
  referral: REF, referredGrants: [], referrerGrants: [], referrerConverted: [], referredLifetime: false, referrerLifetime: false,
  rewardRef: 'in_x', now: NOW, ...over,
});
const rows = (p: ReturnType<typeof referralRewardPlan>) =>
  p.grants.map((r) => [r.user_id, r.level, r.source, iso(r.starts_at), iso(r.ends_at), r.amount_cents, r.stripe_ref]);

Deno.test('referral reward: one complet month each, from now, amount 0, ref referral:<id>:<user>', () => {
  is(REFERRAL_REFERRER_CAP, 6);
  is(referralGrantRef('ref1', 'uu'), 'referral:ref1:uu');
  const p = plan();
  is(p.skip, null);
  eq(rows(p), [
    ['uu', 'complet', 'referral', iso(NOW), '2027-01-20T10:00:00.000Z', 0, 'referral:ref1:uu'],
    ['rr', 'complet', 'referral', iso(NOW), '2027-01-20T10:00:00.000Z', 0, 'referral:ref1:rr'],
  ]);
});

Deno.test('referral reward stacks after each person\'s latest live complet end (calendar month, clamped)', () => {
  const p = plan({
    referredGrants: [g('m', 'uu', { source: 'monthly', starts_at: NOW, ends_at: D('2027-01-31T10:00:00Z'), amount_cents: 1199 })],
    referrerGrants: [
      g('p', 'rr', { starts_at: D('2026-11-01T00:00:00Z'), ends_at: D('2027-02-10T00:00:00Z') }),
      g('e', 'rr', { level: 'essentiel', ends_at: D('2027-09-01T00:00:00Z') }), // other level: ignored
      g('x', 'rr', { ends_at: D('2027-08-01T00:00:00Z'), revoked_at: D('2026-12-01T00:00:00Z') }), // revoked: ignored
    ],
  });
  eq(rows(p).map((r) => [r[0], r[3], r[4]]), [
    ['uu', '2027-01-31T10:00:00.000Z', '2027-02-28T10:00:00.000Z'],
    ['rr', '2027-02-10T00:00:00.000Z', '2027-03-10T00:00:00.000Z'],
  ]);
});

Deno.test('referral reward: a replay computes the same rows (the reward grants themselves are not stacked on)', () => {
  const first = plan();
  const p = plan({
    referredGrants: first.grants.filter((r) => r.user_id === 'uu').map((r, i) => g(`r${i}`, 'uu', { ...r, amount_cents: 0 })),
    referrerGrants: first.grants.filter((r) => r.user_id === 'rr').map((r, i) => g(`s${i}`, 'rr', { ...r, amount_cents: 0 })),
  });
  eq(rows(p), rows(first));
});

Deno.test('referral reward: nothing unless the link is still linked', () => {
  const p = plan({ referral: { ...REF, status: 'converted' } });
  eq([p.skip, p.grants.length], ['not_linked', 0]);
});

Deno.test('referral reward: nothing for a user whose paid grant was recorded before the link', () => {
  const before = D('2026-12-01T00:00:00Z');
  const p = plan({ referredGrants: [g('old', 'uu', { created_at: before, starts_at: before, ends_at: D('2026-12-10T00:00:00Z'), revoked_at: before })] });
  eq([p.skip, p.grants.length], ['already_paying', 0]);
  const ok = plan({ referredGrants: [
    g('trial', 'uu', { source: 'monthly', created_at: before, starts_at: before, amount_cents: 0 }),
    g('leg0', 'uu', { source: 'legacy', created_at: before, starts_at: before, amount_cents: 0, stripe_ref: 'legacy-sub-uu' }),
    g('new', 'uu', { created_at: D('2026-12-16T00:00:00Z'), starts_at: D('2026-12-16T00:00:00Z') }),
  ] });
  eq([ok.skip, ok.grants.length], [null, 2]);
});

Deno.test('paidBefore: compares created_at (when the payment was recorded), not starts_at', () => {
  const link = D('2026-12-10T00:00:00Z');
  // period started before the link, payment recorded after it
  is(paidBefore([g('a', 'uu', { starts_at: D('2026-12-08T00:00:00Z'), created_at: D('2026-12-12T00:00:00Z') })], link, 'in_x'), false);
  // bought before the link, stacked to start after it
  is(paidBefore([g('b', 'uu', { starts_at: D('2026-12-20T00:00:00Z'), created_at: D('2026-12-01T00:00:00Z') })], link, 'in_x'), true);
  // a paid legacy-price renewal counts (only amount 0 rows are ignored)
  is(paidBefore([g('c', 'uu', { source: 'legacy', amount_cents: 1099, created_at: D('2026-12-01T00:00:00Z') })], link, 'in_x'), true);
  // the current charge's own grant(s) never count (a retry recorded it earlier)
  is(paidBefore([
    g('d', 'uu', { stripe_ref: 'pi_1', created_at: D('2026-12-01T00:00:00Z') }),
    g('e', 'uu', { stripe_ref: 'pi_1:abc', created_at: D('2026-12-01T00:00:00Z') }),
  ], link, 'pi_1'), false);
  is(paidBefore([g('f', 'uu', { stripe_ref: 'pi_10', created_at: D('2026-12-01T00:00:00Z') })], link, 'pi_1'), true, 'prefix without ":" is another charge');
  // without created_at (not read), starts_at is used
  is(paidBefore([g('h', 'uu', { starts_at: D('2026-12-01T00:00:00Z') })], link, 'in_x'), true);
});

Deno.test('referral reward: referrer cap counts converted referral rows rewarded with a live grant or a push', () => {
  const conv = (ids: string[], push = false) => ids.map((id) => ({ ...REF, id, referred_user_id: `x_${id}`, status: 'converted',
    referrer_push_sub: push ? 'sub_r' : null, referrer_push_from: push ? D('2027-01-01T00:00:00Z') : null }));
  const others = (n: number, p = 'o') => Array.from({ length: n }, (_, i) => `${p}${i}`);
  const grantsFor = (ids: string[]) => ids.map((id) => g(`f_${id}`, 'rr', { source: 'referral', amount_cents: 0, stripe_ref: referralGrantRef(id, 'rr') }));
  const who = (p: ReturnType<typeof referralRewardPlan>) => p.grants.map((r) => r.user_id);
  eq(who(plan({ referrerConverted: conv(others(5)), referrerGrants: grantsFor(others(5)) })), ['uu', 'rr'], 'at 5');
  eq(who(plan({ referrerConverted: conv(others(6)), referrerGrants: grantsFor(others(6)) })), ['uu'], 'at 6');
  eq(who(plan({ referrerConverted: [...conv(others(3)), ...conv(others(3, 'p'), true)], referrerGrants: grantsFor(others(3)) })), ['uu'],
    'pushes count toward the cap');
  const six = grantsFor(others(6)).map((x, i) => (i === 0 ? { ...x, revoked_at: D('2026-12-01T00:00:00Z') } : x));
  eq(who(plan({ referrerConverted: conv(others(6)), referrerGrants: six })), ['uu', 'rr'], 'revoked grant, no push: not counted');
  eq(who(plan({ referrerConverted: conv(others(6)), referrerGrants: grantsFor(others(5)) })), ['uu', 'rr'], 'converted with no reward (capped)');
  // the referrer's own reward as a referred user is not a referral row of theirs
  const ownReward = g('own', 'rr', { source: 'referral', amount_cents: 0, stripe_ref: referralGrantRef('mine', 'rr') });
  eq(who(plan({ referrerConverted: conv(others(5)), referrerGrants: [...grantsFor(others(5)), ownReward] })), ['uu', 'rr'], 'own reward');
  eq(who(plan({ referrerConverted: conv([...others(5), 'ref1']), referrerGrants: grantsFor([...others(5), 'ref1']) })), ['uu', 'rr'], 'this referral');
});

Deno.test('MIN_REFERRAL_PAYMENT_CENTS is the complet monthly price', () => {
  is(MIN_REFERRAL_PAYMENT_CENTS, 1199);
});

// ── referralPushDecision ─────────────────────────────────────────
const PMAP: PriceMap = { price_com_m: { level: 'complet', source: 'monthly' }, price_ess_m: { level: 'essentiel', source: 'monthly' },
  prod_premium: { level: 'complet', source: 'legacy' } };
const rsub = (extra: Record<string, unknown> = {}) => ({
  id: 'sub_1', status: 'active', productId: 'prod_v2', priceId: 'price_com_m', created: 1, customerId: 'c', cancel_at: null,
  cancel_at_period_end: false, current_period_start: unix('2026-12-20T10:00:00Z'), current_period_end: unix('2027-01-31T10:00:00Z'),
  metadata: {} as Record<string, string>, ...extra,
});

Deno.test('push: a running complet monthly that will renew → trial_end = period end + 1 calendar month (clamped)', () => {
  is(referralPushKey('ref1'), 'gc_rp_ref1');
  eq(referralPushDecision([rsub()], PMAP, 'ref1'),
    { kind: 'push', subscriptionId: 'sub_1', from: unix('2027-01-31T10:00:00Z'), trialEnd: unix('2027-02-28T10:00:00Z'), already: false });
  eq(referralPushDecision([rsub({ status: 'trialing' })], PMAP, 'ref1').kind, 'push');
  eq(referralPushDecision([rsub({ priceId: null, productId: 'prod_premium' })], PMAP, 'ref1').kind, 'push', 'legacy complet monthly');
});

Deno.test('push: already pushed for this referral → same push, marked already (from the metadata)', () => {
  const s = rsub({ current_period_end: unix('2027-02-28T10:00:00Z'), metadata: {
    gc_rp_ref1: pushMarkerValue(unix('2027-01-31T10:00:00Z'), unix('2027-02-28T10:00:00Z'), unix('2026-12-20T10:00:00Z')) } });
  eq(referralPushDecision([s], PMAP, 'ref1'),
    { kind: 'push', subscriptionId: 'sub_1', from: unix('2027-01-31T10:00:00Z'), trialEnd: unix('2027-02-28T10:00:00Z'), already: true });
});

Deno.test('push: exam-date cancel_at at/before the period end → nothing; after it → push', () => {
  eq(referralPushDecision([rsub({ cancel_at: unix('2027-01-31T10:00:00Z') })], PMAP, 'ref1').kind, 'nothing');
  eq(referralPushDecision([rsub({ cancel_at: unix('2027-01-10T00:00:00Z') })], PMAP, 'ref1').kind, 'nothing');
  eq(referralPushDecision([rsub({ cancel_at: unix('2027-03-10T00:00:00Z') })], PMAP, 'ref1').kind, 'push');
});

Deno.test('push: no running complet monthly that renews → grant', () => {
  const k = (subs: ReturnType<typeof rsub>[]) => referralPushDecision(subs, PMAP, 'ref1').kind;
  is(k([]), 'grant');
  is(k([rsub({ cancel_at_period_end: true })]), 'grant');
  is(k([rsub({ metadata: { gocivique_ends_with_period: '1' } })]), 'grant');
  is(k([rsub({ status: 'past_due' })]), 'grant');
  is(k([rsub({ status: 'canceled' })]), 'grant');
  is(k([rsub({ priceId: 'price_ess_m' })]), 'grant', 'essentiel');
  is(k([rsub({ current_period_end: null })]), 'grant');
});

Deno.test('referral reward: no grant for a lifetime owner (referrer or referred)', () => {
  eq(plan({ referrerLifetime: true }).grants.map((r) => r.user_id), ['uu']);
  eq(plan({ referredLifetime: true }).grants.map((r) => r.user_id), ['rr']);
});

Deno.test('push marker: value from:to:at, parsed back; malformed → null', () => {
  is(pushMarkerValue(10, 20, 5), '10:20:5');
  eq(parsePushMarker('10:20:5'), { from: 10, to: 20, at: 5 });
  for (const bad of ['', '10', '10:20', 'a:b:c', '20:10:5', '10:20:5:6']) is(parsePushMarker(bad), null, bad);
});

Deno.test('isPushTrialInvoice: a 0 € invoice ending at a push\'s trial_end (±60 s), created at or after the push', () => {
  const at = unix('2026-12-20T10:00:00Z'), to = unix('2027-02-20T10:00:00Z');
  const meta = { [referralPushKey('a')]: pushMarkerValue(unix('2027-01-20T10:00:00Z'), to, at), other: 'x' };
  // Stripe's invoice for the trial_end change: period [push time, to]
  is(isPushTrialInvoice(meta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:00Z'), created: at, billingReason: 'subscription_update' }), true);
  is(isPushTrialInvoice(meta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:59Z'), created: at + 5, billingReason: 'subscription_update' }), true, 'within 60 s');
  is(isPushTrialInvoice(meta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:01:01Z'), created: at, billingReason: 'subscription_update' }), false, 'end too far');
  is(isPushTrialInvoice(meta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:00Z'), created: at - 1, billingReason: 'subscription_update' }), false, 'created before the push');
  is(isPushTrialInvoice(meta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:00Z'), created: null, billingReason: 'subscription_update' }), false, 'unknown creation time');
  is(isPushTrialInvoice({}, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:00Z'), created: at, billingReason: 'subscription_update' }), false);
});

Deno.test('push: two subscriptions — an in-period cancel_at on one does not block an eligible one', () => {
  const ending = rsub({ id: 'sub_a', cancel_at: unix('2027-01-10T00:00:00Z') });
  const ok = rsub({ id: 'sub_b', current_period_end: unix('2027-01-05T00:00:00Z') });
  const d = referralPushDecision([ending, ok], PMAP, 'ref1');
  eq([d.kind, d.kind === 'push' ? d.subscriptionId : null], ['push', 'sub_b']);
  eq(referralPushDecision([ending, rsub({ id: 'sub_c', cancel_at_period_end: true })], PMAP, 'ref1').kind, 'nothing');
});

Deno.test('push: two eligible subscriptions → the one with the latest current_period_end', () => {
  const a = rsub({ id: 'sub_a', current_period_end: unix('2027-01-05T00:00:00Z') });
  const b = rsub({ id: 'sub_b', current_period_end: unix('2027-01-25T00:00:00Z') });
  for (const order of [[a, b], [b, a]]) {
    const d = referralPushDecision(order, PMAP, 'ref1');
    eq([d.kind, d.kind === 'push' ? d.subscriptionId : null], ['push', 'sub_b']);
  }
});

Deno.test('push: this referral\'s marker is found on any subscription before choosing one', () => {
  const pushed = rsub({ id: 'sub_old', status: 'trialing', current_period_end: unix('2027-02-28T10:00:00Z'),
    metadata: { gc_rp_ref1: pushMarkerValue(unix('2027-01-31T10:00:00Z'), unix('2027-02-28T10:00:00Z'), 1) } });
  const other = rsub({ id: 'sub_new', current_period_end: unix('2027-06-01T00:00:00Z') });
  const d = referralPushDecision([other, pushed], PMAP, 'ref1');
  eq([d.kind, d.kind === 'push' ? [d.subscriptionId, d.already] : null], ['push', ['sub_old', true]]);
});

// ── Stripe metadata limits (keys ≤ 40 characters, values ≤ 500) ──
const UUIDS = ['00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-4fff-bfff-ffffffffffff', crypto.randomUUID(), crypto.randomUUID()];

Deno.test('referral push key: ≤ 40 characters for any uuid, gc_rp_ + the uuid without dashes', () => {
  for (const id of UUIDS) {
    const k = referralPushKey(id);
    is(k.length <= 40, true, k);
    is(k, `gc_rp_${id.replace(/-/g, '')}`);
  }
});

Deno.test('referral push marker: key and value round-trip (dashes restored); the old long key form is not read', () => {
  const id = 'a1b2c3d4-0000-4000-8000-00000000abcd';
  const v = pushMarkerValue(1_800_000_000, 1_802_678_400, 1_799_999_000);
  is(v.length <= 500, true);
  eq(pushMarkers({ [referralPushKey(id)]: v, other: 'x' }), [{ referralId: id, from: 1_800_000_000, to: 1_802_678_400, at: 1_799_999_000 }]);
  eq(pushMarkers({ [`gocivique_referral_push_${id}`]: v }), [], 'old long form ignored (Stripe never stored it)');
});

Deno.test('tombstone: r:<marker>, within the value limit; ignored as a live push everywhere', () => {
  const id = 'a1b2c3d4-0000-4000-8000-00000000abcd';
  const t = pushTombstoneValue(1_800_000_000, 1_802_678_400, 1_799_999_000);
  is(t, 'r:1800000000:1802678400:1799999000');
  is(t.length <= 500, true);
  const meta = { [referralPushKey(id)]: t };
  eq([pushMarkers(meta), findPushMarker(meta, id)], [[], null]);
  is(parsePushMarker(t), null);
  const d = referralPushDecision([rsub({ metadata: meta })], PMAP, id);
  eq([d.kind, d.kind === 'push' ? d.already : null], ['push', false], 'decided afresh (giveReward then skips it on its revoked grant)');
});

Deno.test('isPushTrialInvoice matches tombstones too, and an end equal to an in-window cancel_at', () => {
  const at = unix('2026-12-20T10:00:00Z'), to = unix('2027-02-20T10:00:00Z'), from = unix('2027-01-20T10:00:00Z');
  const tombMeta = { [referralPushKey('a')]: pushTombstoneValue(from, to, at) };
  is(isPushTrialInvoice(tombMeta, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-20T10:00:00Z'), created: at + 3, billingReason: 'subscription_update' }, null), true, 'tombstone');
  const live = { [referralPushKey('a')]: pushMarkerValue(from, to, at) };
  const cut = unix('2027-02-10T00:00:00Z');
  is(isPushTrialInvoice(live, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-10T00:00:00Z'), created: at + 3, billingReason: 'subscription_update' }, cut), true, 'cut to cancel_at');
  is(isPushTrialInvoice(live, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-10T00:00:00Z'), created: at + 3, billingReason: 'subscription_update' }, null), false, 'no cancel_at: end must be `to`');
  is(isPushTrialInvoice(live, { start: D('2026-12-20T10:00:00Z'), end: D('2027-02-10T00:00:00Z'), created: at + 3, billingReason: 'subscription_update' }, to + 100), false, 'cancel_at after `to` is no cut');
});

Deno.test('disputeBlocks: real disputes (open, under review, lost, unknown) block; won and every inquiry status do not', () => {
  for (const st of [null, 'won', 'warning_closed', 'warning_needs_response', 'warning_under_review']) is(disputeBlocks(st), false, String(st));
  for (const st of ['needs_response', 'under_review', 'lost', 'unknown']) is(disputeBlocks(st), true, st);
});

Deno.test('every subscription metadata key the webhook writes is ≤ 40 characters', () => {
  for (const k of [CANCEL_AT_APPLIED, ENDS_WITH_PERIOD, ...UUIDS.map(referralPushKey)]) is(k.length <= 40, true, k);
});

Deno.test('isPushTrialInvoice: never a subscription_cycle / subscription_create invoice; the line must start at the push time (±60 s)', () => {
  const at = unix('2026-12-20T10:00:00Z'), to = unix('2027-02-20T10:00:00Z'), from = unix('2027-01-20T10:00:00Z');
  for (const meta of [{ [referralPushKey('a')]: pushMarkerValue(from, to, at) }, { [referralPushKey('a')]: pushTombstoneValue(from, to, at) }]) {
    const inv = (start: string, reason: string | null) => ({ start: D(start), end: D('2027-02-20T10:00:00Z'), created: at + 3, billingReason: reason });
    is(isPushTrialInvoice(meta, inv('2026-12-20T10:00:00Z', 'subscription_update')), true);
    is(isPushTrialInvoice(meta, inv('2026-12-20T10:00:00Z', null)), true, 'unknown reason');
    is(isPushTrialInvoice(meta, inv('2026-12-20T10:00:00Z', 'subscription_cycle')), false, 'cycle');
    is(isPushTrialInvoice(meta, inv('2026-12-20T10:00:00Z', 'subscription_create')), false, 'create');
    is(isPushTrialInvoice(meta, inv('2027-01-20T10:00:00Z', 'manual')), false, 'a [from, to] period is a renewal, not the push invoice');
    is(isPushTrialInvoice(meta, inv('2026-12-20T10:01:30Z', 'manual')), false, 'start 90 s after the push');
  }
});

Deno.test('disputeStatusOf (all disputes of a charge): any blocking one wins; none while disputed → unknown; else the latest', () => {
  is(disputeStatusOf(['warning_closed', 'needs_response'], true), 'needs_response', 'inquiry + escalated dispute');
  is(disputeBlocks(disputeStatusOf(['warning_closed', 'needs_response'], true)), true);
  is(disputeStatusOf(['won'], true), 'won');
  is(disputeBlocks(disputeStatusOf(['won'], true)), false, 'won only');
  is(disputeStatusOf([], true), 'unknown');
  is(disputeStatusOf([], false), null);
  is(disputeStatusOf(['warning_under_review', 'warning_closed'], true), 'warning_under_review', 'latest first');
});
