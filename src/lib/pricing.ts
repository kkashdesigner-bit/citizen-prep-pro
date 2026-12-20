/**
 * Displayed prices — single source of truth for every sales surface.
 * LIFETIME must match the live Stripe price (STRIPE_LIFETIME_PRICE_ID).
 * LIFETIME_OLD is the former price shown crossed out (owner: it was charged).
 */
export const PRICE = {
  standard: '6,99',
  premium: '10,99',
  lifetime: '30',
  lifetimeOld: '99',
} as const;

/** Free trial on subscriptions (Standard and Premium), once per customer. */
export const TRIAL_DAYS = 3;

/** Free tier: unique questions before the question-limit wall. */
export const FREE_QUESTION_LIMIT = 220;

/* ── Pricing v2: access levels and offers ─────────────────────────────── */

export type Level = 'essentiel' | 'complet';
export type Offer = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime';

/**
 * Displayed prices in euro cents (display only — Stripe holds the real ones).
 * Lifetime exists only on Complet.
 */
export const PRICES: {
  essentiel: Record<Exclude<Offer, 'lifetime'>, number>;
  complet: Record<Offer, number>;
} = {
  essentiel: { monthly: 799, pass_3m: 1999, pass_exam: 2999, extension: 999 },
  complet: { monthly: 1199, pass_3m: 2999, pass_exam: 4499, extension: 999, lifetime: 6999 },
};

const LOCALE_BY_LANG: Record<string, string> = {
  fr: 'fr-FR', en: 'en-GB', ar: 'ar', es: 'es-ES', pt: 'pt-PT', zh: 'zh-CN', tr: 'tr-TR',
};

/** Format cents as euros for a UI language, e.g. (2999, 'fr') → '29,99 €'. */
export function formatEur(cents: number, lang: string): string {
  const locale = LOCALE_BY_LANG[lang] ?? 'fr-FR';
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' })
    .format(cents / 100)
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(/[\u200E\u200F\u061C]/g, '');
}

/** Months a pass covers, for the "≈ x €/month" line. */
const PASS_MONTHS: Partial<Record<Offer, number>> = { pass_3m: 3, pass_exam: 6 };

/** Per-month equivalent in cents for passes; null for every other offer. */
export function perMonthCents(offer: Offer, level: Level): number | null {
  const months = PASS_MONTHS[offer];
  if (!months) return null;
  const price = (PRICES[level] as Partial<Record<Offer, number>>)[offer];
  return price == null ? null : Math.round(price / months);
}
