import { eq, is } from '../_test/assert.ts';
import {
  billingConfigFromEnv,
  computeSubscriptionAccess,
  DEFAULT_BILLING_CONFIG as CFG,
  hasOpenSubscription,
  isCheckoutSettled,
  isLifetimePurchase,
  isTrialEligible,
  normaliseEmail,
  successUrlFor,
  tierForProduct,
} from './billing.ts';

const sub = (id: string, status: string, productId: string | null, created = 1) => ({ id, status, productId, created });

Deno.test('tierForProduct maps known products and never defaults an unknown one', () => {
  is(tierForProduct(CFG.standardProductId, CFG), 'standard');
  is(tierForProduct(CFG.premiumProductId, CFG), 'premium');
  is(tierForProduct('prod_unknown', CFG), null);
  is(tierForProduct(null, CFG), null);
  is(tierForProduct(CFG.lifetimeProductId, CFG), null);
});

Deno.test('billingConfigFromEnv uses env first, falls back to live ids', () => {
  const cfg = billingConfigFromEnv((n) => (n === 'STRIPE_PREMIUM_PRODUCT_ID' ? ' prod_env ' : undefined));
  is(cfg.premiumProductId, 'prod_env');
  is(cfg.standardProductId, CFG.standardProductId);
  is(billingConfigFromEnv(() => '').lifetimePriceId, CFG.lifetimePriceId);
});

Deno.test('isLifetimePurchase matches the lifetime price or product only', () => {
  is(isLifetimePurchase([{ priceId: CFG.lifetimePriceId, productId: 'prod_x' }], CFG), true);
  is(isLifetimePurchase([{ priceId: 'price_x', productId: CFG.lifetimeProductId }], CFG), true);
  is(isLifetimePurchase([{ priceId: 'price_x', productId: CFG.standardProductId }], CFG), false);
  is(isLifetimePurchase([], CFG), false);
});

Deno.test('computeSubscriptionAccess keeps access while past_due and picks the best tier', () => {
  eq(computeSubscriptionAccess([sub('s1', 'past_due', CFG.standardProductId)], CFG),
    { tier: 'standard', subscriptionId: 's1', unknownProducts: [] });
  eq(computeSubscriptionAccess([
    sub('s1', 'active', CFG.standardProductId),
    sub('s2', 'trialing', CFG.premiumProductId),
  ], CFG), { tier: 'premium', subscriptionId: 's2', unknownProducts: [] });
});

Deno.test('computeSubscriptionAccess cuts access on canceled / unpaid / incomplete_expired', () => {
  for (const status of ['canceled', 'unpaid', 'incomplete_expired', 'incomplete', 'paused']) {
    eq(computeSubscriptionAccess([sub('s1', status, CFG.premiumProductId)], CFG),
      { tier: 'free', subscriptionId: null, unknownProducts: [] }, status);
  }
});

Deno.test('computeSubscriptionAccess reports unknown products instead of granting standard', () => {
  eq(computeSubscriptionAccess([sub('s9', 'active', 'prod_mystery')], CFG),
    { tier: 'free', subscriptionId: null, unknownProducts: [{ subscriptionId: 's9', productId: 'prod_mystery' }] });
});

Deno.test('isCheckoutSettled requires paid, or no_payment_required for a subscription trial', () => {
  is(isCheckoutSettled('payment', 'paid'), true);
  is(isCheckoutSettled('payment', 'unpaid'), false);
  is(isCheckoutSettled('payment', 'no_payment_required'), false);
  is(isCheckoutSettled('subscription', 'paid'), true);
  is(isCheckoutSettled('subscription', 'no_payment_required'), true);
  is(isCheckoutSettled('subscription', 'unpaid'), false);
  is(isCheckoutSettled('setup', 'paid'), false);
});

Deno.test('trial is once per customer; open subscription detection', () => {
  is(isTrialEligible([]), true);
  is(isTrialEligible([sub('old', 'canceled', CFG.standardProductId)]), false);
  is(hasOpenSubscription([sub('old', 'canceled', CFG.standardProductId)]), false);
  is(hasOpenSubscription([sub('s', 'trialing', CFG.standardProductId)]), true);
  is(hasOpenSubscription([sub('s', 'past_due', CFG.standardProductId)]), true);
});

Deno.test('successUrlFor targets /success on the origin, whatever path was given', () => {
  is(successUrlFor('https://gocivique.fr'), 'https://gocivique.fr/success?session_id={CHECKOUT_SESSION_ID}');
  is(successUrlFor('https://www.gocivique.fr/settings'), 'https://www.gocivique.fr/success?session_id={CHECKOUT_SESSION_ID}');
});

Deno.test('normaliseEmail', () => {
  is(normaliseEmail('  Foo@Bar.FR '), 'foo@bar.fr');
  is(normaliseEmail(''), null);
  is(normaliseEmail(null), null);
});
