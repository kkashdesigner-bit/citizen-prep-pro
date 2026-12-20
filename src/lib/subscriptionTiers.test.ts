import { describe, it, expect } from 'vitest';
import { resolveTier } from './subscriptionTiers';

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
