import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let profileTier: string | null = 'free';
let profileError: any = null;
const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'https://checkout.stripe.test/x' }) }));

vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: profileError ? null : { subscription_tier: profileTier }, error: profileError }),
  };
  return { supabase: { from: () => chain, auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } };
});

import {
  setPendingCheckout, getPendingCheckout, startCheckout, PENDING_CHECKOUT_KEY, PENDING_CHECKOUT_TTL_MS,
} from './checkout';

describe('pending checkout', () => {
  beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });
  afterEach(() => vi.useRealTimers());

  it('is kept for 30 minutes, then expires and is cleared', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    setPendingCheckout('premium');
    expect(getPendingCheckout()).toBe('premium');
    vi.setSystemTime(new Date(Date.now() + PENDING_CHECKOUT_TTL_MS + 1000));
    expect(getPendingCheckout()).toBeNull();
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });

  it('ignores the old bare-tier format (no timestamp)', () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, 'standard');
    expect(getPendingCheckout()).toBeNull();
  });
});

describe('startCheckout', () => {
  const realLocation = window.location;
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    profileError = null;
    delete (window as any).location;
    (window as any).location = { origin: 'https://www.gocivique.fr', href: '' };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    (window as any).location = realLocation;
  });

  it('free user → goes to Stripe', async () => {
    profileTier = 'free';
    expect(await startCheckout('standard', { id: 'u1' })).toBe('redirected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe('https://checkout.stripe.test/x');
  });

  it.each([['standard', 'has_subscription'], ['premium', 'has_subscription'], ['tier_1', 'has_subscription'], ['lifetime', 'lifetime_owner']])(
    'paying user (%s) → never a second checkout (%s)', async (tier, code) => {
    profileTier = tier;
    expect(await startCheckout('premium', { id: 'u1' })).toBe(code);
    expect(await startCheckout('lifetime', { id: 'u1' })).toBe(code);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['lifetime_owner', 'has_subscription'])('server 409 %s is passed through', async (code) => {
    profileTier = 'free';
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 409, json: async () => ({ code }) }) as any);
    expect(await startCheckout('standard', { id: 'u1' })).toBe(code);
  });

  it('tier lookup fails → error, no checkout', async () => {
    profileError = { message: 'down' };
    await expect(startCheckout('standard', { id: 'u1' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
