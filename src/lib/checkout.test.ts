import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let access: { level: string; access_until: string | null } | null = { level: 'free', access_until: null };
let rpcError: any = null;
let profileTier: string | null = 'free';
const fetchMock = vi.fn(async (..._a: any[]) => ({ ok: true, status: 200, json: async () => ({ url: 'https://checkout.stripe.test/x' }) }));
const trackMock = vi.fn();

vi.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => trackMock(...a) }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { subscription_tier: profileTier }, error: null }),
  };
  return {
    supabase: {
      from: () => chain,
      rpc: async () => ({ data: rpcError ? null : (access ? [access] : []), error: rpcError }),
      auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) },
    },
  };
});

import {
  setPendingCheckout, getPendingCheckout, startCheckout, PENDING_CHECKOUT_KEY, PENDING_CHECKOUT_TTL_MS,
  PENDING_SUBSCRIPTION_KEY, readPendingPurchase, fetchAccess,
} from './checkout';

describe('pending checkout: Essentiel is no longer sold', () => {
  beforeEach(() => localStorage.clear());
  it('drops a fresh pending Essentiel choice instead of resuming it', () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ level: 'essentiel', offer: 'monthly', at: Date.now() }));
    expect(getPendingCheckout()).toBeNull();
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });
});

describe('pending checkout', () => {
  beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });
  afterEach(() => vi.useRealTimers());

  it('keeps the selection for 30 minutes, then expires and is cleared', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    setPendingCheckout({ level: 'complet', offer: 'pass_3m' });
    expect(JSON.parse(localStorage.getItem(PENDING_CHECKOUT_KEY)!)).toMatchObject({ level: 'complet', offer: 'pass_3m' });
    expect(getPendingCheckout()).toEqual({ level: 'complet', offer: 'pass_3m' });
    vi.setSystemTime(new Date(Date.now() + PENDING_CHECKOUT_TTL_MS + 1000));
    expect(getPendingCheckout()).toBeNull();
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });

  it('keeps a selection without a level (lifetime)', () => {
    setPendingCheckout({ offer: 'lifetime' });
    expect(getPendingCheckout()).toEqual({ offer: 'lifetime' });
  });

  it('drops an old bare-tier value: it has no timestamp, so its age is unknown', () => {
    for (const old of ['standard', 'premium', 'lifetime']) {
      localStorage.setItem(PENDING_CHECKOUT_KEY, old);
      expect(getPendingCheckout()).toBeNull();
      expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
    }
  });

  it('reads an old {tier, at} value as Complet monthly while it is fresh', () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ tier: 'standard', at: Date.now() - 60_000 }));
    expect(getPendingCheckout()).toEqual({ level: 'complet', offer: 'monthly' });
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ tier: 'premium', at: Date.now() - 31 * 60_000 }));
    expect(getPendingCheckout()).toBeNull();
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });

  it('drops malformed entries', () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ level: 'complet', offer: 'nope', at: Date.now() }));
    expect(getPendingCheckout()).toBeNull();
    localStorage.setItem(PENDING_CHECKOUT_KEY, '{bad');
    expect(getPendingCheckout()).toBeNull();
  });

  it('drops a stored pass_exam intent (no longer sold) instead of resuming it', () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ level: 'complet', offer: 'pass_exam', at: Date.now() }));
    expect(getPendingCheckout()).toBeNull();
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });
});

describe('startCheckout', () => {
  const realLocation = window.location;
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockClear();
    trackMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    access = { level: 'free', access_until: null };
    rpcError = null;
    profileTier = 'free';
    delete (window as any).location;
    (window as any).location = { origin: 'https://www.gocivique.fr', href: '' };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    (window as any).location = realLocation;
  });

  const sentBody = () => JSON.parse((fetchMock.mock.calls[0][1] as any).body);

  it('posts {level, offer, return_url}, tracks, then goes to Stripe', async () => {
    expect(await startCheckout({ level: 'complet', offer: 'pass_3m' }, { id: 'u1' })).toBe('redirected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody()).toEqual({ level: 'complet', offer: 'pass_3m', return_url: 'https://www.gocivique.fr' });
    expect(trackMock).toHaveBeenCalledWith('checkout_started', { level: 'complet', offer: 'pass_3m' });
    expect(window.location.href).toBe('https://checkout.stripe.test/x');
  });

  it('omits level when the selection has none', async () => {
    await startCheckout({ offer: 'extension' }, { id: 'u1' });
    expect(sentBody()).toEqual({ offer: 'extension', return_url: 'https://www.gocivique.fr' });
  });

  it('a pass or subscription holder is left to the server (passes can be extended)', async () => {
    access = { level: 'essentiel', access_until: '2027-03-01T00:00:00Z' };
    expect(await startCheckout({ level: 'complet', offer: 'pass_3m' }, { id: 'u1' })).toBe('redirected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a lifetime owner never reaches the server', async () => {
    access = { level: 'complet', access_until: null };
    expect(await startCheckout({ level: 'complet', offer: 'pass_3m' }, { id: 'u1' })).toBe('already_lifetime');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('older backend → compatibility read', async () => {
    rpcError = { code: 'PGRST202', message: 'missing' };
    profileTier = 'lifetime';
    expect(await startCheckout({ level: 'complet', offer: 'monthly' }, { id: 'u1' })).toBe('already_lifetime');
    profileTier = 'premium';
    expect(await startCheckout({ level: 'complet', offer: 'monthly' }, { id: 'u1' })).toBe('redirected');
  });

  it('access lookup fails → error, no checkout', async () => {
    rpcError = { code: 'XX000', message: 'down' };
    await expect(startCheckout({ level: 'complet', offer: 'monthly' }, { id: 'u1' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [409, 'lower_level', 'lower_level'],
    [409, 'has_pass', 'has_pass'],
    [409, 'already_lifetime', 'already_lifetime'],
    [409, 'nothing_to_upgrade', 'nothing_to_upgrade'],
    [409, 'has_subscription', 'has_subscription'],
    [409, 'lifetime_owner', 'already_lifetime'],
    [400, 'invalid_offer', 'invalid_offer'],
    [400, 'offer_not_sold', 'offer_not_sold'],
    [409, 'plan_change_unavailable', 'plan_change_unavailable'],
  ])('server %s %s → %s, no redirect', async (status, code, expected) => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status, json: async () => ({ code }) }) as any);
    expect(await startCheckout({ level: 'essentiel', offer: 'monthly' }, { id: 'u1' })).toBe(expected);
    expect(window.location.href).toBe('');
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('stores the purchase marker as JSON {level, offer, before} with the current access end', async () => {
    access = { level: 'essentiel', access_until: '2027-03-01T00:00:00Z' };
    await startCheckout({ level: 'essentiel', offer: 'extension' }, { id: 'u1' });
    expect(JSON.parse(localStorage.getItem(PENDING_SUBSCRIPTION_KEY)!)).toEqual({
      level: 'essentiel', offer: 'extension', before: '2027-03-01T00:00:00.000Z',
    });
  });

  it('marker for a free account has before = null', async () => {
    await startCheckout({ level: 'complet', offer: 'pass_3m' }, { id: 'u1' });
    expect(JSON.parse(localStorage.getItem(PENDING_SUBSCRIPTION_KEY)!)).toEqual({ level: 'complet', offer: 'pass_3m', before: null });
  });

  it('fetchAccess returns level, end date and lifetime', async () => {
    access = { level: 'complet', access_until: '2027-03-01T00:00:00Z' };
    expect(await fetchAccess('u1')).toEqual({ level: 'complet', accessUntil: '2027-03-01T00:00:00.000Z', lifetime: false });
    access = { level: 'complet', access_until: null };
    expect(await fetchAccess('u1')).toEqual({ level: 'complet', accessUntil: null, lifetime: true });
  });

  it('other server errors throw', async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ error: 'x' }) }) as any);
    await expect(startCheckout({ level: 'complet', offer: 'monthly' }, { id: 'u1' })).rejects.toThrow();
  });
});

describe('readPendingPurchase', () => {
  beforeEach(() => localStorage.clear());

  it('none → null', () => { expect(readPendingPurchase()).toBeNull(); });

  it('JSON form', () => {
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, JSON.stringify({ level: 'complet', offer: 'upgrade_pass', before: '2027-03-01T00:00:00Z' }));
    expect(readPendingPurchase()).toEqual({ level: 'complet', offer: 'upgrade_pass', before: '2027-03-01T00:00:00Z' });
  });

  it('older "level:offer" and bare forms (before unknown)', () => {
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'essentiel:pass_3m');
    expect(readPendingPurchase()).toEqual({ level: 'essentiel', offer: 'pass_3m', before: undefined });
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'lifetime');
    expect(readPendingPurchase()).toEqual({ level: 'complet', offer: 'lifetime', before: undefined });
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'premium');
    expect(readPendingPurchase()).toEqual({ level: 'complet', offer: null, before: undefined });
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'standard');
    expect(readPendingPurchase()).toEqual({ level: 'essentiel', offer: null, before: undefined });
  });

  it('an old pass_exam marker does not crash: level kept, offer unknown', () => {
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'essentiel:pass_exam');
    expect(readPendingPurchase()).toEqual({ level: 'essentiel', offer: null, before: undefined });
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, 'pass_exam');
    expect(readPendingPurchase()).toEqual({ level: null, offer: null, before: undefined });
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, JSON.stringify({ level: 'complet', offer: 'pass_exam', before: null }));
    expect(readPendingPurchase()).toEqual({ level: 'complet', offer: null, before: null });
  });

  it('garbage is still a marker, with nothing known', () => {
    localStorage.setItem(PENDING_SUBSCRIPTION_KEY, '{bad');
    expect(readPendingPurchase()).toEqual({ level: null, offer: null, before: undefined });
  });
});
