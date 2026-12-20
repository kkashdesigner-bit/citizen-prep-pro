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
