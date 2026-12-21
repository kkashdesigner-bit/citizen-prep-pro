import { eq, is } from '../_test/assert.ts';
import {
  levelFromLegacyTier,
  lifetimeCreditCents,
  passEnd,
  passStart,
  passUpgradeCents,
  PRICE_CENTS,
  UPGRADE_GAP_CENTS,
  priceEnvVar,
  SOLD_OFFERS,
} from './pricing.ts';

const DAY = 86_400_000;
const d = (iso: string) => new Date(iso);

Deno.test('price ladder: each longer option beats repeated monthly, lifetime is the top price', () => {
  const { essentiel: e, complet: c, lifetime } = PRICE_CENTS;
  eq([e.monthly, e.pass_3m, e.pass_exam, e.extension], [799, 1999, 2999, 699]);
  eq([c.monthly, c.pass_3m, c.pass_exam, c.extension], [1199, 2999, 4499, 999]);
  is(lifetime, 6999);
  is(3 * 799 > 1999, true);
  is(3 * 1199 > 2999, true);
  is(6 * 799 > 2999, true);
  is(6 * 1199 > 4499, true);
  for (const level of [e, c]) for (const p of Object.values(level)) is(lifetime > p, true, `lifetime > ${p}`);
});

Deno.test('SOLD_OFFERS: only the four complet offers are sold', () => {
  eq([...SOLD_OFFERS], ['monthly', 'pass_3m', 'extension', 'lifetime']);
  is(Object.isFrozen(SOLD_OFFERS), true, 'frozen');
});

Deno.test('sold ladder (complet): 3 monthly > pass_3m, lifetime > pass_3m', () => {
  const c = PRICE_CENTS.complet;
  eq([c.monthly, c.pass_3m, c.extension, PRICE_CENTS.lifetime], [1199, 2999, 999, 6999]);
  is(3 * c.monthly > c.pass_3m, true, '3×1199 > 2999');
  is(PRICE_CENTS.lifetime > c.pass_3m, true, '6999 > 2999');
});

Deno.test('price ladder: at each level the extension costs less than the monthly', () => {
  is(PRICE_CENTS.essentiel.extension < PRICE_CENTS.essentiel.monthly, true, '699 < 799');
  is(PRICE_CENTS.complet.extension < PRICE_CENTS.complet.monthly, true, '999 < 1199');
});

Deno.test('upgrade gaps are complet − essentiel for each pass offer', () => {
  for (const o of ['pass_3m', 'pass_exam', 'extension'] as const) {
    is(UPGRADE_GAP_CENTS[o], PRICE_CENTS.complet[o] - PRICE_CENTS.essentiel[o], o);
  }
  eq(UPGRADE_GAP_CENTS, { pass_3m: 1000, pass_exam: 1500, extension: 300 });
});

Deno.test('passUpgradeCents: extension-only row with half its time left → 150', () => {
  const now = d('2027-01-01T00:00:00Z');
  const row = { offer: 'extension' as const, startsAt: new Date(now.getTime() - 15 * DAY), endsAt: new Date(now.getTime() + 15 * DAY) };
  is(passUpgradeCents([row], now), 150);
});

Deno.test('passEnd adds calendar months in UTC and clamps to month end', () => {
  is(passEnd(d('2027-01-31T10:15:00Z'), 'pass_3m').toISOString(), '2027-04-30T10:15:00.000Z');
  is(passEnd(d('2026-12-20T08:00:00Z'), 'pass_exam').toISOString(), '2027-06-20T08:00:00.000Z');
  is(passEnd(d('2028-01-31T00:00:00Z'), 'extension').toISOString(), '2028-02-29T00:00:00.000Z', 'leap year');
  is(passEnd(d('2027-01-31T00:00:00Z'), 'extension').toISOString(), '2027-02-28T00:00:00.000Z', 'non-leap');
  is(passEnd(d('2027-08-31T12:00:00Z'), 'pass_exam').toISOString(), '2028-02-29T12:00:00.000Z', 'leap via +6');
});

Deno.test('passStart stacks after existing same-level access', () => {
  const now = d('2026-12-20T12:00:00Z');
  const later = d('2027-02-01T00:00:00Z');
  is(passStart(now, later).getTime(), later.getTime());
  is(passStart(now, null).getTime(), now.getTime());
  is(passStart(now, d('2026-11-01T00:00:00Z')).getTime(), now.getTime());
});

Deno.test('passUpgradeCents prorates the price gap by remaining days, minimum 100', () => {
  const now = d('2027-01-01T00:00:00Z');
  const row = (offer: 'pass_3m' | 'pass_exam' | 'extension', total: number, left: number) => ({
    offer,
    startsAt: new Date(now.getTime() - (total - left) * DAY),
    endsAt: new Date(now.getTime() + left * DAY),
  });
  is(passUpgradeCents([row('pass_3m', 90, 45)], now), 500);
  is(passUpgradeCents([row('pass_exam', 180, 1)], now), 100, 'minimum');
  is(passUpgradeCents([row('pass_3m', 90, 45), row('extension', 30, 30)], now), 800, 'full extension adds its 300 gap');
  // A queued pass that has not started yet counts in full.
  const future = { offer: 'pass_exam' as const, startsAt: new Date(now.getTime() + 10 * DAY), endsAt: new Date(now.getTime() + 190 * DAY) };
  is(passUpgradeCents([future, row('pass_3m', 90, 45)], now), 2000);
  // An expired pass counts nothing.
  const expired = { offer: 'pass_3m' as const, startsAt: new Date(now.getTime() - 100 * DAY), endsAt: new Date(now.getTime() - 10 * DAY) };
  is(passUpgradeCents([expired, row('pass_exam', 180, 90)], now), 750);
});

Deno.test('lifetimeCreditCents sums recent payments, capped so lifetime costs at least 100', () => {
  is(lifetimeCreditCents([1199]), 1199);
  is(lifetimeCreditCents([4499, 2999]), 6899);
  is(lifetimeCreditCents([]), 0);
});

Deno.test('levelFromLegacyTier maps old tiers onto the two new levels', () => {
  is(levelFromLegacyTier('tier_1'), 'essentiel');
  is(levelFromLegacyTier('standard'), 'essentiel');
  is(levelFromLegacyTier('yearly'), 'essentiel');
  is(levelFromLegacyTier('premium'), 'complet');
  is(levelFromLegacyTier('tier_2'), 'complet');
  is(levelFromLegacyTier('lifetime'), 'complet');
  is(levelFromLegacyTier('free'), null);
  is(levelFromLegacyTier(null), null);
  is(levelFromLegacyTier(''), null);
});

Deno.test('priceEnvVar names the Stripe price id env var for each level and offer', () => {
  is(priceEnvVar('essentiel', 'monthly'), 'STRIPE_ESSENTIEL_MONTHLY_PRICE_ID');
  is(priceEnvVar('complet', 'monthly'), 'STRIPE_COMPLET_MONTHLY_PRICE_ID');
  is(priceEnvVar('essentiel', 'pass_3m'), 'STRIPE_ESSENTIEL_PASS3_PRICE_ID');
  is(priceEnvVar('complet', 'pass_3m'), 'STRIPE_COMPLET_PASS3_PRICE_ID');
  is(priceEnvVar('essentiel', 'pass_exam'), 'STRIPE_ESSENTIEL_PASSEXAM_PRICE_ID');
  is(priceEnvVar('complet', 'pass_exam'), 'STRIPE_COMPLET_PASSEXAM_PRICE_ID');
  is(priceEnvVar('essentiel', 'extension'), 'STRIPE_ESSENTIEL_EXTENSION_PRICE_ID');
  is(priceEnvVar('complet', 'extension'), 'STRIPE_COMPLET_EXTENSION_PRICE_ID');
  is(priceEnvVar(null, 'lifetime'), 'STRIPE_LIFETIME_V2_PRICE_ID');
  is(priceEnvVar('essentiel', 'lifetime'), 'STRIPE_LIFETIME_V2_PRICE_ID');
  is(priceEnvVar('complet', 'lifetime'), 'STRIPE_LIFETIME_V2_PRICE_ID');
  let threw = false;
  try { priceEnvVar(null, 'monthly'); } catch { threw = true; }
  is(threw, true, 'null level + monthly throws');
});

Deno.test('passStart(now, now) returns an equal but new Date', () => {
  const now = d('2026-12-20T12:00:00Z');
  const s = passStart(now, new Date(now.getTime()));
  is(s.getTime(), now.getTime());
  is(s === now, false);
});

Deno.test('passUpgradeCents rounds to nearest cent and rejects bad rows', () => {
  const now = d('2027-01-01T00:00:00Z');
  // 1000 × 2/3 = 666.67 → 667 (floor would give 666)
  is(passUpgradeCents([{ offer: 'pass_3m', startsAt: new Date(now.getTime() - DAY), endsAt: new Date(now.getTime() + 2 * DAY) }], now), 667);
  // endsAt <= startsAt adds 0
  is(passUpgradeCents([
    { offer: 'pass_3m', startsAt: now, endsAt: now },
    { offer: 'pass_exam', startsAt: new Date(now.getTime() - 90 * DAY), endsAt: new Date(now.getTime() + 90 * DAY) },
  ], now), 750);
  let threw = false;
  try { passUpgradeCents([{ offer: 'pass_3m', startsAt: new Date('nope'), endsAt: now }], now); } catch { threw = true; }
  is(threw, true, 'invalid date throws');
  threw = false;
  try {
    // deno-lint-ignore no-explicit-any
    passUpgradeCents([{ offer: 'monthly' as any, startsAt: now, endsAt: new Date(now.getTime() + DAY) }], now);
  } catch { threw = true; }
  is(threw, true, 'bogus offer throws');
});

Deno.test('lifetimeCreditCents: cap boundaries and ignored bad entries', () => {
  is(lifetimeCreditCents([6899]), 6899);
  is(lifetimeCreditCents([7000]), 6899);
  is(lifetimeCreditCents([1199, -2000, NaN]), 1199);
  is(lifetimeCreditCents([1199, Infinity, 0]), 1199);
});

Deno.test('priceEnvVar and levelFromLegacyTier reject unknown input', () => {
  let threw = false;
  // deno-lint-ignore no-explicit-any
  try { priceEnvVar('complet', 'weekly' as any); } catch { threw = true; }
  is(threw, true, 'bogus offer throws');
  threw = false;
  // deno-lint-ignore no-explicit-any
  try { priceEnvVar('gold' as any, 'monthly'); } catch { threw = true; }
  is(threw, true, 'bogus level throws');
  is(levelFromLegacyTier('Premium'), null, 'exact match only');
});
