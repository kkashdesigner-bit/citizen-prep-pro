import { PRICE } from '@/lib/pricing';
import { TIER_LABEL_KEY } from '@/lib/subscriptionTiers';

export type PlanKey = 'standard' | 'premium' | 'lifetime';

export interface PlanDef {
  nameKey: string;
  price: string;
  /** i18n key: "/mois" or "à vie" */
  periodKey: string;
  /** i18n key for the small line under the price (billing + trial). */
  periodLabelKey: string;
  ctaKey: string;
  color: string;
  /** i18n keys; only features that exist today. */
  featureKeys: string[];
}

/**
 * Plans offered on every paywall (SubscriptionGate, SubscriptionLimitWall).
 * Prices come from lib/pricing; text from i18n keys.
 */
export const PLANS: Record<PlanKey, PlanDef> = {
  standard: {
    nameKey: TIER_LABEL_KEY.standard,
    price: PRICE.standard,
    periodKey: 'plan.period.month',
    periodLabelKey: 'plan.periodLabel.subscription',
    ctaKey: 'plan.cta.trial',
    color: '#0055A4',
    featureKeys: ['pricing.feat.unlimited', 'settings.feat.fullPath', 'pricing.feat.training', 'pricing.feat.lessons', 'pricing.feat.progress'],
  },
  premium: {
    nameKey: TIER_LABEL_KEY.premium,
    price: PRICE.premium,
    periodKey: 'plan.period.month',
    periodLabelKey: 'plan.periodLabel.subscription',
    ctaKey: 'plan.cta.trial',
    color: '#D97706',
    featureKeys: ['settings.feat.allStandard', 'pricing.feat.catTraining', 'pricing.feat.translation', 'pricing.feat.jumpClasses'],
  },
  lifetime: {
    nameKey: TIER_LABEL_KEY.lifetime,
    price: PRICE.lifetime,
    periodKey: 'plan.period.lifetime',
    periodLabelKey: 'plan.periodLabel.lifetime',
    ctaKey: 'plan.cta.lifetime',
    color: '#7C3AED',
    featureKeys: ['settings.feat.allPremium', 'settings.feat.oneTime'],
  },
};
