// plans.ts — which plan a subscription's price is on (pricing v2 + legacy).
// Pure: no network, no Deno APIs (unit-tested by plans.test.ts).
// Mirrors priceMapFromEnv in stripe-webhook/grants.ts (each edge function is
// deployed standalone, so it cannot import from another function's folder):
// - v2 monthly price ids (STRIPE_ESSENTIEL_MONTHLY_PRICE_ID, STRIPE_COMPLET_MONTHLY_PRICE_ID) → monthly;
// - old STANDARD product (+ STRIPE_STANDARD_PRICE_ID, STRIPE_YEARLY_PRICE_ID / _PRODUCT_ID) → essentiel legacy;
// - old PREMIUM product (+ STRIPE_PREMIUM_PRICE_ID) → complet legacy.
// A legacy YEARLY subscription is one whose price/product is STRIPE_YEARLY_PRICE_ID /
// STRIPE_YEARLY_PRODUCT_ID, or whose price recurs every year (the old annual
// price can live on the STANDARD product).

import type { Level } from '../_shared/pricing.ts';

export interface PlanEntry { level: Level; source: 'monthly' | 'legacy' }
export interface PortalPrices {
  map: Record<string, PlanEntry>;
  yearlyIds: Set<string>;
}
export interface PlanInfo extends PlanEntry { yearly: boolean }

export function portalPricesFromEnv(
  get: (name: string) => string | undefined,
  legacy: { standardProductId: string; premiumProductId: string },
): PortalPrices {
  const map: Record<string, PlanEntry> = {};
  const yearlyIds = new Set<string>();
  const put = (id: string | undefined, level: Level, source: 'monthly' | 'legacy', yearly = false) => {
    const v = id?.trim();
    if (!v) return;
    map[v] = { level, source };
    if (yearly) yearlyIds.add(v);
  };
  put(get('STRIPE_ESSENTIEL_MONTHLY_PRICE_ID'), 'essentiel', 'monthly');
  put(get('STRIPE_COMPLET_MONTHLY_PRICE_ID'), 'complet', 'monthly');
  put(legacy.standardProductId, 'essentiel', 'legacy');
  put(legacy.premiumProductId, 'complet', 'legacy');
  put(get('STRIPE_STANDARD_PRICE_ID'), 'essentiel', 'legacy');
  put(get('STRIPE_PREMIUM_PRICE_ID'), 'complet', 'legacy');
  put(get('STRIPE_YEARLY_PRICE_ID'), 'essentiel', 'legacy', true);
  put(get('STRIPE_YEARLY_PRODUCT_ID'), 'essentiel', 'legacy', true);
  return { map, yearlyIds };
}

/** Plan of a subscription (price id first, then product id), or null when unknown. */
export function classifySub(
  s: { priceId: string | null; productId: string | null; interval: string | null },
  p: PortalPrices,
): PlanInfo | null {
  const hit = s.priceId && Object.hasOwn(p.map, s.priceId)
    ? p.map[s.priceId]
    : s.productId && Object.hasOwn(p.map, s.productId) ? p.map[s.productId] : null;
  if (!hit) return null;
  const yearly = s.interval === 'year' ||
    (!!s.priceId && p.yearlyIds.has(s.priceId)) || (!!s.productId && p.yearlyIds.has(s.productId));
  return { level: hit.level, source: hit.source, yearly };
}
