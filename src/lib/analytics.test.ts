import { describe, it, expect, vi, afterEach } from 'vitest';
import { track } from './analytics';

describe('track', () => {
  afterEach(() => { delete (window as any).clarity; });

  it('sends the event name to Clarity when it is loaded', () => {
    const clarity = vi.fn();
    (window as any).clarity = clarity;
    track('plan_selected', { level: 'complet', offer: 'pass_3m' });
    expect(clarity).toHaveBeenCalledWith('event', 'plan_selected');
  });

  it('is a no-op without Clarity', () => {
    expect(() => track('paywall_seen')).not.toThrow();
  });

  it('never throws, even if Clarity does', () => {
    (window as any).clarity = () => { throw new Error('boom'); };
    expect(() => track('checkout_started', { offer: 'monthly' })).not.toThrow();
  });
});
