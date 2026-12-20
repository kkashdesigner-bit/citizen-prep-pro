import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import { classifySub, portalPricesFromEnv } from './plans.ts';

const ENV: Record<string, string> = {
  STRIPE_ESSENTIEL_MONTHLY_PRICE_ID: 'price_ess_m',
  STRIPE_COMPLET_MONTHLY_PRICE_ID: ' price_comp_m ',
  STRIPE_YEARLY_PRICE_ID: 'price_std_year',
};
const P = portalPricesFromEnv((n) => ENV[n], CFG);

Deno.test('classifySub: v2 monthly, legacy monthly, legacy yearly, unknown', () => {
  eq(classifySub({ priceId: 'price_ess_m', productId: 'prod_x', interval: 'month' }, P), { level: 'essentiel', source: 'monthly', yearly: false });
  eq(classifySub({ priceId: 'price_comp_m', productId: 'prod_y', interval: 'month' }, P), { level: 'complet', source: 'monthly', yearly: false });
  eq(classifySub({ priceId: 'price_any', productId: CFG.standardProductId, interval: 'month' }, P), { level: 'essentiel', source: 'legacy', yearly: false });
  eq(classifySub({ priceId: 'price_any', productId: CFG.premiumProductId, interval: 'month' }, P), { level: 'complet', source: 'legacy', yearly: false });
  eq(classifySub({ priceId: 'price_std_year', productId: 'prod_z', interval: null }, P), { level: 'essentiel', source: 'legacy', yearly: true }, 'yearly by price id');
  eq(classifySub({ priceId: 'price_annual', productId: CFG.standardProductId, interval: 'year' }, P), { level: 'essentiel', source: 'legacy', yearly: true }, 'yearly by interval');
  is(classifySub({ priceId: 'price_unknown', productId: 'prod_unknown', interval: 'month' }, P), null);
  is(classifySub({ priceId: null, productId: null, interval: null }, P), null);
});

Deno.test('portalPricesFromEnv: unset env vars are absent', () => {
  const p = portalPricesFromEnv(() => undefined, CFG);
  is(classifySub({ priceId: 'price_ess_m', productId: null, interval: 'month' }, p), null);
  is(p.yearlyIds.size, 0);
});
