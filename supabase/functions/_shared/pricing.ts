// Pricing v2: every money and date rule for the "essentiel" < "complet" plans.
// Pure module: no network, no Deno APIs. Amounts are euro cents; dates are UTC
// except examCancelAt, which works in Europe/Paris calendar days.

export type Level = 'essentiel' | 'complet';
export type Offer = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime';
export type PassOffer = 'pass_3m' | 'pass_exam' | 'extension';

export const PRICE_CENTS = {
  essentiel: { monthly: 799, pass_3m: 1999, pass_exam: 2999, extension: 699 },
  complet: { monthly: 1199, pass_3m: 2999, pass_exam: 4499, extension: 999 },
  lifetime: 6999, // complet only
} as const;

/**
 * The offers sold to new buyers, all at level 'complet' (monthly 1199, pass_3m 2999,
 * extension 999, lifetime 6999). pass_exam, upgrade_pass and every essentiel price
 * are no longer sold; PRICE_CENTS and the rest stay for legacy holders and old rows.
 */
export const SOLD_OFFERS: ReadonlyArray<'monthly' | 'pass_3m' | 'extension' | 'lifetime'> =
  Object.freeze(['monthly', 'pass_3m', 'extension', 'lifetime'] as const);

const ENV_OFFER: Record<Exclude<Offer, 'lifetime'>, string> = {
  monthly: 'MONTHLY',
  pass_3m: 'PASS3',
  pass_exam: 'PASSEXAM',
  extension: 'EXTENSION',
};

/** Name of the env var holding the Stripe price id for this level and offer. */
export function priceEnvVar(level: Level | null, offer: Offer): string {
  if (offer === 'lifetime') return 'STRIPE_LIFETIME_V2_PRICE_ID';
  if (!Object.hasOwn(ENV_OFFER, offer)) throw new Error(`priceEnvVar: unknown offer '${offer}'`);
  if (!level) throw new Error(`priceEnvVar: offer '${offer}' needs a level`);
  if (level !== 'essentiel' && level !== 'complet') throw new Error(`priceEnvVar: unknown level '${level}'`);
  return `STRIPE_${level.toUpperCase()}_${ENV_OFFER[offer]}_PRICE_ID`;
}

const PASS_MONTHS: Record<PassOffer, number> = { pass_3m: 3, pass_exam: 6, extension: 1 };

/** startsAt + the pass length in calendar months (UTC), clamped to the target month's last day. */
export function passEnd(startsAt: Date, offer: PassOffer): Date {
  const y = startsAt.getUTCFullYear();
  const m = startsAt.getUTCMonth() + PASS_MONTHS[offer];
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const end = new Date(startsAt.getTime());
  end.setUTCFullYear(y, m, Math.min(startsAt.getUTCDate(), lastDay));
  return end;
}

/** A new pass starts now, or when the user's existing same-level access ends if that is later. */
export function passStart(now: Date, sameLevelLatestEnd: Date | null): Date {
  return sameLevelLatestEnd && sameLevelLatestEnd.getTime() > now.getTime()
    ? new Date(sameLevelLatestEnd.getTime())
    : new Date(now.getTime());
}

const PARIS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Paris wall-clock fields at instant t. */
function parisParts(t: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, number> = {};
  for (const { type, value } of PARIS.formatToParts(new Date(t))) p[type] = Number(value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** Paris offset from UTC in ms at instant t (+1h winter, +2h summer). */
function parisOffsetMs(t: number): number {
  const p = parisParts(t);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/**
 * Unix seconds of 00:00 Europe/Paris on the day after examDate ('YYYY-MM-DD'),
 * or null if the date is missing/invalid or is today or earlier in Paris at `now`.
 */
export function examCancelAt(examDate: string | null, now: Date): number | null {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(examDate ?? '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const asUtc = new Date(Date.UTC(y, mo - 1, d));
  if (asUtc.getUTCFullYear() !== y || asUtc.getUTCMonth() !== mo - 1 || asUtc.getUTCDate() !== d) return null;

  const today = parisParts(now.getTime());
  if (Date.UTC(y, mo - 1, d) <= Date.UTC(today.y, today.mo - 1, today.d)) return null;

  // Midnight Paris on the next day: take the wall time as if UTC, then subtract the
  // Paris offset; re-check the offset at the result in case a DST switch lies between.
  const wall = Date.UTC(y, mo - 1, d + 1);
  let t = wall - parisOffsetMs(wall);
  t = wall - parisOffsetMs(t);
  return t / 1000;
}

/** Upgrade price gap per pass offer, derived from PRICE_CENTS: complet − essentiel (pass_3m 1000, pass_exam 1500, extension 300). */
export const UPGRADE_GAP_CENTS: Readonly<Record<PassOffer, number>> = Object.freeze({
  pass_3m: PRICE_CENTS.complet.pass_3m - PRICE_CENTS.essentiel.pass_3m,
  pass_exam: PRICE_CENTS.complet.pass_exam - PRICE_CENTS.essentiel.pass_exam,
  extension: PRICE_CENTS.complet.extension - PRICE_CENTS.essentiel.extension,
});

const DAY_MS = 86_400_000;

/**
 * Price to upgrade remaining essentiel pass time to complet:
 * Σ gap × daysLeft / totalDays, rounded to the cent, minimum 100.
 * Days are fractional (ms / 86 400 000), so the fraction equals the time ratio exactly.
 * Throws on an invalid date or unknown offer; rows with endsAt <= startsAt add 0.
 * Minimum applies always: checkout returns 409 nothing_to_upgrade before calling this when there is nothing to upgrade.
 */
export function passUpgradeCents(
  remaining: { offer: PassOffer; startsAt: Date; endsAt: Date }[],
  now: Date,
): number {
  let sum = 0;
  for (const r of remaining) {
    if (!Object.hasOwn(UPGRADE_GAP_CENTS, r.offer)) throw new Error(`passUpgradeCents: unknown offer '${r.offer}'`);
    const start = r.startsAt?.getTime?.(), end = r.endsAt?.getTime?.();
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('passUpgradeCents: invalid date');
    const totalDays = (end - start) / DAY_MS;
    if (totalDays <= 0) continue;
    const daysLeft = (end - Math.max(now.getTime(), start)) / DAY_MS;
    const fraction = Math.min(1, Math.max(0, daysLeft / totalDays));
    sum += UPGRADE_GAP_CENTS[r.offer] * fraction;
  }
  return Math.max(100, Math.round(sum));
}

/**
 * Credit toward lifetime from the last 30 days of payments, capped so lifetime costs at least 100.
 * Non-finite and non-positive entries (refunds, bad data) are ignored, so the result is always 0..6899.
 */
export function lifetimeCreditCents(paymentsLast30d: number[]): number {
  const total = paymentsLast30d.filter((a) => Number.isFinite(a) && a > 0).reduce((a, b) => a + b, 0);
  return Math.min(total, PRICE_CENTS.lifetime - 100);
}

/** Map a legacy subscription_tier onto the new levels; free/unknown → null. */
export function levelFromLegacyTier(t: string | null): Level | null {
  switch (t) {
    case 'standard': case 'yearly': case 'tier_1': return 'essentiel';
    case 'premium': case 'tier_2': case 'lifetime': return 'complet';
    default: return null;
  }
}
