import type { AccessLevel, SubscriptionTier } from '@/hooks/useSubscription';

/** One tier label map for every screen (header, sidebar, settings, popups). */
export const TIER_LABEL_KEY: Record<SubscriptionTier, string> = {
  free: 'tier.name.free',
  standard: 'tier.name.standard',
  premium: 'tier.name.premium',
  lifetime: 'tier.name.lifetime',
};

export function tierLabel(t: (key: string) => string, tier: SubscriptionTier | string | null | undefined): string {
  return t(TIER_LABEL_KEY[(tier as SubscriptionTier)] ?? TIER_LABEL_KEY.free);
}

/** Label keys for the pricing-v2 access levels (plus lifetime, a kind of Complet). */
export const LEVEL_LABEL_KEY: Record<AccessLevel | 'lifetime', string> = {
  free: 'plan.free',
  essentiel: 'plan.essentiel',
  complet: 'plan.complet',
  lifetime: 'plan.lifetime',
};

/** Display name of the user's access: "Gratuit", "Essentiel", "Complet" or "Accès à vie". */
export function levelLabel(
  t: (key: string) => string,
  level: AccessLevel | string | null | undefined,
  isLifetime = false,
): string {
  if (isLifetime && level === 'complet') return t(LEVEL_LABEL_KEY.lifetime);
  return t(LEVEL_LABEL_KEY[(level as AccessLevel)] ?? LEVEL_LABEL_KEY.free);
}

/** Order used to compare tiers (e.g. "already has this or better"). */
export const TIER_RANK: Record<SubscriptionTier, number> = { free: 0, standard: 1, premium: 2, lifetime: 3 };

/**
 * Tier from a profiles row. subscription_tier is written server-side only
 * (Stripe webhook). The legacy is_subscribed flag alone does NOT grant a tier.
 */
export function resolveTier(row: { subscription_tier?: string | null; is_subscribed?: boolean | null } | null | undefined): SubscriptionTier {
  switch (row?.subscription_tier) {
    case 'lifetime': return 'lifetime';
    case 'premium':
    case 'tier_2': return 'premium';
    case 'standard':
    case 'tier_1': return 'standard';
    default: return 'free';
  }
}
