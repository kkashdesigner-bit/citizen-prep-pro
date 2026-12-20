import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

let mockAuth: { user: any; loading: boolean } = { user: null, loading: false };
let responses: Array<{ data: any; error: any }> = [];
let calls = 0;

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => mockAuth }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => { calls++; return responses.length > 1 ? responses.shift()! : responses[0]; },
    then: undefined,
  };
  // user_answers query (free tier count) resolves to an empty list
  const answers: any = { select: () => answers, eq: async () => ({ data: [], error: null }) };
  return { supabase: { from: (table: string) => (table === 'profiles' ? chain : answers) } };
});

import { useSubscription, SUBSCRIPTION_RETRY } from './useSubscription';

describe('useSubscription', () => {
  beforeEach(() => {
    SUBSCRIPTION_RETRY.delayMs = 1;
    SUBSCRIPTION_RETRY.attempts = 3;
    calls = 0;
    mockAuth = { user: { id: 'u1' }, loading: false };
  });

  it('reads the tier from the account', async () => {
    responses = [{ data: { subscription_tier: 'lifetime' }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tier).toBe('lifetime');
    expect(result.current.isPremium).toBe(true);
  });

  it('is_subscribed alone is not Standard', async () => {
    responses = [{ data: { subscription_tier: null, is_subscribed: true }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tier).toBe('free');
  });

  it('a failed read is retried; it never silently drops a payer to free', async () => {
    responses = [
      { data: null, error: { message: 'network' } },
      { data: { subscription_tier: 'premium' }, error: null },
    ];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tier).toBe('premium');
    expect(calls).toBe(2);
  });

  it('keeps the last known tier when every retry fails', async () => {
    responses = [{ data: { subscription_tier: 'standard' }, error: null }];
    const { result, rerender } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.tier).toBe('standard'));
    // same user, refetch fails (e.g. token refresh re-renders auth with a new object)
    responses = [{ data: null, error: { message: 'down' } }];
    mockAuth = { user: { id: 'u1' }, loading: false };
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tier).toBe('standard');
  });

  it('switching user resets to loading and does not show the previous tier', async () => {
    responses = [{ data: { subscription_tier: 'premium' }, error: null }];
    const { result, rerender } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.tier).toBe('premium'));
    responses = [{ data: { subscription_tier: 'free' }, error: null }];
    mockAuth = { user: { id: 'u2' }, loading: false };
    rerender();
    expect(result.current.loading).toBe(true);
    expect(result.current.tier).not.toBe('premium');
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tier).toBe('free');
  });

  it('refresh() re-reads the tier (after a plan change)', async () => {
    responses = [{ data: { subscription_tier: 'standard' }, error: null }];
    const { result } = renderHook(() => useSubscription());
    await waitFor(() => expect(result.current.tier).toBe('standard'));
    responses = [{ data: { subscription_tier: 'premium' }, error: null }];
    await act(async () => { await result.current.refresh(); });
    await waitFor(() => expect(result.current.tier).toBe('premium'));
  });
});
