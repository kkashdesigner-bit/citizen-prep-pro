import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// Stable user objects: a new object per render would refetch forever.
const USER_1 = { id: 'u1' };
const USER_1_REFRESHED = { id: 'u1' }; // same user, new object (token refresh)
const USER_2 = { id: 'u2' };

let mockAuth: { user: any; loading: boolean } = { user: null, loading: false };
type Res = { data: any; error: any };
let rpcResponses: Res[] = [];
let profileResponses: Res[] = [];
let rpcCalls = 0;
let profileCalls = 0;

const next = (list: Res[]) => (list.length > 1 ? list.shift()! : list[0]);

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => mockAuth }));
vi.mock('@/integrations/supabase/client', () => {
  // profiles read (only used as fallback when the RPC is missing)
  const profiles: any = {
    select: () => profiles,
    eq: () => profiles,
    maybeSingle: async () => { profileCalls++; return next(profileResponses); },
  };
  // user_answers query (free tier count) resolves to an empty list
  const answers: any = { select: () => answers, eq: async () => ({ data: [], error: null }) };
  return {
    supabase: {
      rpc: async (name: string) => {
        if (name !== 'get_my_access') throw new Error(`unexpected rpc ${name}`);
        rpcCalls++;
        return next(rpcResponses);
      },
      from: (table: string) => (table === 'profiles' ? profiles : answers),
    },
  };
});

import { useSubscription, SUBSCRIPTION_RETRY, readMyAccess } from './useSubscription';

const FUTURE = '2027-03-01T00:00:00.000Z';
const access = (level: string, access_until: string | null = null): Res =>
  ({ data: [{ level, access_until }], error: null });

describe('useSubscription', () => {
  beforeEach(() => {
    SUBSCRIPTION_RETRY.delayMs = 1;
    SUBSCRIPTION_RETRY.attempts = 3;
    rpcCalls = 0;
    profileCalls = 0;
    profileResponses = [{ data: null, error: null }];
    mockAuth = { user: USER_1, loading: false };
  });

  it('complet with no end date is lifetime', async () => {
    rpcResponses = [access('complet', null)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('complet');
    expect(result.current.isLifetime).toBe(true);
    expect(result.current.isComplet).toBe(true);
    expect(result.current.isPremium).toBe(true);
    expect(result.current.accessUntil).toBeNull();
    expect(result.current.tier).toBe('lifetime');
    expect(profileCalls).toBe(0);
  });

  it('complet with an end date is premium, not lifetime', async () => {
    rpcResponses = [access('complet', FUTURE)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isLifetime).toBe(false);
    expect(result.current.isPremium).toBe(true);
    expect(result.current.tier).toBe('premium');
  });

  it('essentiel with a future end date', async () => {
    rpcResponses = [access('essentiel', FUTURE)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('essentiel');
    expect(result.current.isStandardOrAbove).toBe(true);
    expect(result.current.isEssentielOrAbove).toBe(true);
    expect(result.current.isTier1OrAbove).toBe(true);
    expect(result.current.isPremium).toBe(false);
    expect(result.current.isComplet).toBe(false);
    expect(result.current.isLifetime).toBe(false);
    expect(result.current.accessUntil).toEqual(new Date(FUTURE));
    expect(result.current.tier).toBe('standard');
  });

  it('free has no paid flags', async () => {
    rpcResponses = [access('free', null)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const s = result.current;
    expect(s.level).toBe('free');
    expect(s.tier).toBe('free');
    expect([s.isEssentielOrAbove, s.isComplet, s.isLifetime, s.isStandardOrAbove, s.isPremium, s.isTier2])
      .toEqual([false, false, false, false, false, false]);
  });

  it('an empty RPC result is free', async () => {
    rpcResponses = [{ data: [], error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('free');
    expect(result.current.isLifetime).toBe(false);
  });

  it('an RPC error is free and stops loading', async () => {
    rpcResponses = [{ data: null, error: { message: 'boom' } }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('free');
    expect(result.current.isEssentielOrAbove).toBe(false);
    expect(rpcCalls).toBe(SUBSCRIPTION_RETRY.attempts);
  });

  it('falls back to profiles.subscription_tier when the RPC is missing (PGRST202)', async () => {
    rpcResponses = [{ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }];
    profileResponses = [{ data: { subscription_tier: 'premium' }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isPremium).toBe(true);
    expect(result.current.isLifetime).toBe(false);
    expect(result.current.level).toBe('complet');
    expect(result.current.tier).toBe('premium');
    expect(rpcCalls).toBe(1);
  });

  it('PGRST202 fallback maps lifetime and standard', async () => {
    rpcResponses = [{ data: null, error: { code: 'PGRST202', message: 'missing' } }];
    profileResponses = [{ data: { subscription_tier: 'lifetime' }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isLifetime).toBe(true);
    expect(result.current.tier).toBe('lifetime');
  });

  it('a failed read is retried; it never silently drops a payer to free', async () => {
    rpcResponses = [
      { data: null, error: { message: 'network' } },
      access('complet', FUTURE),
    ];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isPremium).toBe(true);
    expect(rpcCalls).toBe(2);
  });

  it('keeps the last known access when every retry fails', async () => {
    rpcResponses = [access('essentiel', FUTURE)];
    const { result, rerender } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.level).toBe('essentiel'));
    // same user, refetch fails (e.g. token refresh re-renders auth with a new object)
    rpcResponses = [{ data: null, error: { message: 'down' } }];
    mockAuth = { user: USER_1_REFRESHED, loading: false };
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('essentiel');
    expect(result.current.tier).toBe('standard');
  });

  it('switching user resets to loading and does not show the previous access', async () => {
    rpcResponses = [access('complet', FUTURE)];
    const { result, rerender } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.isPremium).toBe(true));
    rpcResponses = [access('free', null)];
    mockAuth = { user: USER_2, loading: false };
    rerender();
    expect(result.current.loading).toBe(true);
    expect(result.current.isPremium).toBe(false);
    expect(result.current.level).not.toBe('complet');
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.level).toBe('free');
  });

  it.each(['subscription', 'pass', 'lifetime'] as const)('exposes get_my_access source %s as accessSource', async (source) => {
    rpcResponses = [{ data: [{ level: 'complet', access_until: source === 'lifetime' ? null : FUTURE, source }], error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.accessSource).toBe(source);
  });

  it('accessSource is undefined when the RPC has no source column yet, null when free', async () => {
    rpcResponses = [access('essentiel', FUTURE)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.accessSource).toBeUndefined();
    rpcResponses = [{ data: [{ level: 'free', access_until: null, source: null }], error: null }];
    await act(async () => { await result.current.refresh(); });
    await waitFor(() => expect(result.current.level).toBe('free'));
    expect(result.current.accessSource).toBeNull();
  });

  it('PGRST202 fallback has no accessSource', async () => {
    rpcResponses = [{ data: null, error: { code: 'PGRST202', message: 'missing' } }];
    profileResponses = [{ data: { subscription_tier: 'premium' }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.accessSource).toBeUndefined();
  });

  it('refresh() re-reads the access (after a plan change)', async () => {
    rpcResponses = [access('essentiel', FUTURE)];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.level).toBe('essentiel'));
    rpcResponses = [access('complet', null)];
    await act(async () => { await result.current.refresh(); });
    await waitFor(() => expect(result.current.isLifetime).toBe(true));
    expect(result.current.loading).toBe(false);
  });
});

describe('readMyAccess (the one place that reads the access)', () => {
  beforeEach(() => { rpcCalls = 0; profileCalls = 0; });

  it('reads get_my_access', async () => {
    rpcResponses = [{ data: [{ level: 'essentiel', access_until: FUTURE, source: 'pass' }], error: null }];
    const a = await readMyAccess('u1');
    expect(a).toEqual({ level: 'essentiel', accessUntil: new Date(FUTURE), lifetime: false, source: 'pass' });
    expect(profileCalls).toBe(0);
  });

  it('falls back to the legacy tier only when the RPC is missing (PGRST202)', async () => {
    rpcResponses = [{ data: null, error: { code: 'PGRST202', message: 'missing' } }];
    profileResponses = [{ data: { subscription_tier: 'lifetime' }, error: null }];
    const a = await readMyAccess('u1');
    expect(a).toMatchObject({ level: 'complet', lifetime: true, accessUntil: null });
    expect(profileCalls).toBe(1);
  });

  it('throws on any other error, without the legacy read', async () => {
    rpcResponses = [{ data: null, error: { code: '500', message: 'boom' } }];
    await expect(readMyAccess('u1')).rejects.toThrow();
    expect(profileCalls).toBe(0);
  });
});
