import { describe, it, expect } from 'vitest';
import { resolveTier, levelLabel } from './subscriptionTiers';

describe('resolveTier', () => {
  it('maps current and legacy tier names', () => {
    expect(resolveTier({ subscription_tier: 'lifetime' })).toBe('lifetime');
    expect(resolveTier({ subscription_tier: 'premium' })).toBe('premium');
    expect(resolveTier({ subscription_tier: 'standard' })).toBe('standard');
    expect(resolveTier({ subscription_tier: 'tier_2' })).toBe('premium');
    expect(resolveTier({ subscription_tier: 'tier_1' })).toBe('standard');
  });

  it('is_subscribed alone does not grant Standard', () => {
    expect(resolveTier({ subscription_tier: null, is_subscribed: true })).toBe('free');
    expect(resolveTier({ subscription_tier: 'free', is_subscribed: true })).toBe('free');
  });

  it('missing row → free', () => {
    expect(resolveTier(null)).toBe('free');
  });
});

describe('levelLabel', () => {
  const t = (k: string) => k;
  it('labels each access level, lifetime only for Complet', () => {
    expect(levelLabel(t, 'free')).toBe('plan.free');
    expect(levelLabel(t, 'essentiel')).toBe('plan.essentiel');
    expect(levelLabel(t, 'complet')).toBe('plan.complet');
    expect(levelLabel(t, 'complet', true)).toBe('plan.lifetime');
    expect(levelLabel(t, 'essentiel', true)).toBe('plan.essentiel');
    expect(levelLabel(t, null)).toBe('plan.free');
  });
});
