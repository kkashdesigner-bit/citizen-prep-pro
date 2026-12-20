import type { SubscriptionTier } from '@/hooks/useSubscription';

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

/** Order used to compare tiers (e.g. "already has this or better"). */
export const TIER_RANK: Record<SubscriptionTier, number> = { free: 0, standard: 1, premium: 2, lifetime: 3 };
