import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import type { ExistingGrant, GrantRow, PriceMap, SubscriptionDetail } from './grants.ts';
import { type LegacySyncDeps, parseDryRun, runLegacySync } from './legacy_sync.ts';

const NOW = new Date('2026-12-21T09:00:00Z');
const unix = (s: string) => Date.parse(s) / 1000;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

const MAP: PriceMap = {
  price_ess_m: { level: 'essentiel', source: 'monthly' },
  [CFG.standardProductId]: { level: 'essentiel', source: 'legacy' },
  [CFG.premiumProductId]: { level: 'complet', source: 'legacy' },
};

interface W {
  failInsertOnce?: string;
  profiles: { id: string; stripe_customer_id: string; subscription_tier: string | null }[];
  subs: Record<string, SubscriptionDetail[]>;
  grants: ExistingGrant[];
  writes: number;
  seq: number;
}

const sub = (id: string, status: string, productId: string | null, extra: Partial<SubscriptionDetail> = {}): SubscriptionDetail => ({
  id, status, productId, priceId: 'price_old', created: 1, customerId: 'cus_1', cancel_at: null, cancel_at_period_end: false,
  current_period_start: unix('2026-12-05T00:00:00Z'), current_period_end: unix('2027-01-05T00:00:00Z'), metadata: {}, ...extra,
});
const backfill = (userId: string, level = 'essentiel'): ExistingGrant => ({
  id: `bf_${userId}`, user_id: userId, level, source: 'legacy', starts_at: new Date('2026-12-21T00:00:00Z'),
  ends_at: new Date('2027-01-25T00:00:00Z'), revoked_at: null, stripe_ref: `legacy-sub-${userId}`,
});

function deps(w: W): LegacySyncDeps {
  return {
    now: () => new Date(NOW.getTime()),
    priceMap: MAP,
    listProfilesWithCustomer: async () => w.profiles.map((p) => ({ ...p })),
    listSubscriptions: async (c) => (w.subs[c] ?? []).map((s) => ({ ...s })),
    listGrants: async (u) => w.grants.filter((g) => g.user_id === u).map((g) => ({ ...g })),
    insertGrant: async (row: GrantRow) => {
      if (w.failInsertOnce && row.user_id === w.failInsertOnce) {
        w.failInsertOnce = undefined;
        throw new Error('db down');
      }
      w.writes++;
      if (w.grants.some((g) => g.stripe_ref === row.stripe_ref)) return false;
      w.grants.push({ id: `g${++w.seq}`, revoked_at: null, ...row });
      return true;
    },
    updateGrant: async (id, patch) => {
      w.writes++;
      const g = w.grants.find((x) => x.id === id)!;
      if (patch.revoked_at) g.revoked_at = patch.revoked_at;
    },
  };
}

const W0 = (partial: Partial<W>): W => ({ profiles: [], subs: {}, grants: [], writes: 0, seq: 0, ...partial });

Deno.test('active legacy standard sub → essentiel legacy grant for the period, backfill revoked', async () => {
  const w = W0({
    profiles: [{ id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' }],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] },
    grants: [backfill('u1')],
  });
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq([r.candidates, r.written, r.revoked, r.skipped], [1, 1, 1, 0]);
  const g = w.grants.find((x) => x.stripe_ref === `legacy-period-sub_1-${unix('2026-12-05T00:00:00Z')}`)!;
  eq([g.level, g.source, iso(g.starts_at), iso(g.ends_at)], ['essentiel', 'legacy', '2026-12-05T00:00:00.000Z', '2027-01-05T00:00:00.000Z']);
  eq(iso(w.grants.find((x) => x.id === 'bf_u1')!.revoked_at), iso(NOW));
});

Deno.test('premium → complet; period capped by cancel_at; past_due and trialing count', async () => {
  const w = W0({
    profiles: [{ id: 'u2', stripe_customer_id: 'cus_2', subscription_tier: 'premium' }],
    subs: { cus_2: [sub('sub_p', 'past_due', CFG.premiumProductId, { cancel_at: unix('2026-12-28T00:00:00Z') }),
      sub('sub_t', 'trialing', null, { priceId: 'price_x', productId: CFG.standardProductId })] },
  });
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq([r.candidates, r.written, r.revoked], [2, 2, 0]);
  eq(w.grants.map((g) => [g.level, iso(g.ends_at)]),
    [['complet', '2026-12-28T00:00:00.000Z'], ['essentiel', '2027-01-05T00:00:00.000Z']]);
});

Deno.test('canceled sub, v2 monthly price, unknown product and lifetime user → skipped', async () => {
  const w = W0({
    profiles: [
      { id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' },
      { id: 'u3', stripe_customer_id: 'cus_3', subscription_tier: 'lifetime' },
      { id: 'u4', stripe_customer_id: 'cus_4', subscription_tier: 'free' },
    ],
    subs: {
      cus_1: [sub('sub_c', 'canceled', CFG.standardProductId), sub('sub_v2', 'active', 'prod_v2', { priceId: 'price_ess_m' }),
        sub('sub_u', 'active', 'prod_mystery', { priceId: 'price_mystery' })],
      cus_3: [sub('sub_l', 'active', CFG.premiumProductId)],
      cus_4: [sub('sub_g', 'active', CFG.premiumProductId)],
    },
    grants: [backfill('u1'), { ...backfill('u4'), id: 'life_u4', level: 'complet', ends_at: null, stripe_ref: 'legacy-lifetime-u4' }],
  });
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq([r.candidates, r.written, r.revoked, r.skipped], [0, 0, 0, 5]);
  eq(r.reasons, {
    inactive: [{ profile: 'u1', subscription: 'sub_c' }],
    not_legacy: [{ profile: 'u1', subscription: 'sub_v2' }],
    unknown_price: [{ profile: 'u1', subscription: 'sub_u' }],
    lifetime: [{ profile: 'u3', subscription: 'sub_l' }, { profile: 'u4', subscription: 'sub_g' }],
  });
  is(w.writes, 0);
  is(w.grants.find((g) => g.id === 'bf_u1')!.revoked_at, null, 'backfill kept when no legacy period was written');
});

Deno.test('dry run writes nothing', async () => {
  const w = W0({
    profiles: [{ id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' }],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] },
    grants: [backfill('u1')],
  });
  const r = await runLegacySync(deps(w), { dryRun: true });
  eq([r.dry_run, r.candidates, r.written, r.revoked], [true, 1, 0, 0]);
  is(w.writes, 0);
  is(w.grants.length, 1);
});

Deno.test('a second run creates no duplicate and revokes nothing new', async () => {
  const w = W0({
    profiles: [{ id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' }],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)] },
    grants: [backfill('u1')],
  });
  await runLegacySync(deps(w), { dryRun: false });
  const r2 = await runLegacySync(deps(w), { dryRun: false });
  eq([r2.candidates, r2.written, r2.revoked], [1, 0, 0]);
  is(w.grants.filter((g) => g.stripe_ref?.startsWith('legacy-period-')).length, 1);
});

Deno.test('dry_run accepts 1 / true / yes', () => {
  eq(['1', 'true', 'TRUE', 'yes', ' Yes ', '0', 'false', '', null].map(parseDryRun),
    [true, true, true, true, true, false, false, false, false]);
});

Deno.test('a re-run after a failure part-way through completes without duplicates', async () => {
  const w = W0({
    profiles: [
      { id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' },
      { id: 'u2', stripe_customer_id: 'cus_2', subscription_tier: 'premium' },
    ],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId)], cus_2: [sub('sub_2', 'active', CFG.premiumProductId)] },
    grants: [backfill('u1'), backfill('u2', 'complet')],
    failInsertOnce: 'u2',
  });
  let failed = false;
  try { await runLegacySync(deps(w), { dryRun: false }); } catch { failed = true; }
  is(failed, true);
  eq(w.grants.filter((g) => g.revoked_at === null).map((g) => g.stripe_ref).sort(),
    [`legacy-period-sub_1-${unix('2026-12-05T00:00:00Z')}`, 'legacy-sub-u2']);
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq([r.candidates, r.written, r.revoked], [2, 1, 1]);
  eq(w.grants.filter((g) => g.revoked_at === null).map((g) => g.stripe_ref).sort(),
    [`legacy-period-sub_1-${unix('2026-12-05T00:00:00Z')}`, `legacy-period-sub_2-${unix('2026-12-05T00:00:00Z')}`]);
});

Deno.test('two legacy subscriptions on one profile → two period grants, the backfill revoked once', async () => {
  const w = W0({
    profiles: [{ id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'premium' }],
    subs: { cus_1: [sub('sub_a', 'active', CFG.standardProductId), sub('sub_b', 'active', CFG.premiumProductId,
      { current_period_start: unix('2026-12-10T00:00:00Z'), current_period_end: unix('2027-01-10T00:00:00Z') })] },
    grants: [backfill('u1')],
  });
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq([r.candidates, r.written, r.revoked], [2, 2, 1]);
  eq(w.grants.filter((g) => g.revoked_at === null).map((g) => [g.level, g.stripe_ref]), [
    ['essentiel', `legacy-period-sub_a-${unix('2026-12-05T00:00:00Z')}`],
    ['complet', `legacy-period-sub_b-${unix('2026-12-10T00:00:00Z')}`],
  ]);
});

Deno.test('a subscription whose current-period invoice grant already exists is skipped (no legacy-period row); the backfill is still revoked', async () => {
  const w = W0({
    profiles: [{ id: 'u1', stripe_customer_id: 'cus_1', subscription_tier: 'standard' }],
    subs: { cus_1: [sub('sub_1', 'active', CFG.standardProductId, { latestInvoiceId: 'in_cur' })] },
    grants: [backfill('u1'), {
      id: 'inv', user_id: 'u1', level: 'essentiel', source: 'legacy', starts_at: new Date('2026-12-05T00:00:00Z'),
      ends_at: new Date('2027-01-05T00:00:00Z'), revoked_at: null, stripe_ref: 'in_cur',
    }],
  });
  const r = await runLegacySync(deps(w), { dryRun: false });
  eq(w.grants.filter((g) => (g.stripe_ref ?? '').startsWith('legacy-period-')), []);
  eq([r.written, r.reasons.invoice_grant], [0, [{ profile: 'u1', subscription: 'sub_1' }]]);
  is(w.grants.find((g) => g.id === 'bf_u1')!.revoked_at !== null, true);
});
