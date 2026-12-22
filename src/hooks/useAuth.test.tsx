import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const A = vi.hoisted(() => ({
  cb: null as null | ((event: string, session: any) => void),
  initial: null as any,
}));

vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {};
  ['update', 'eq'].forEach((m) => { chain[m] = () => chain; });
  chain.then = (res: any) => Promise.resolve({ error: null }).then(res);
  return {
    supabase: {
      from: () => chain,
      auth: {
        onAuthStateChange: (cb: any) => {
          A.cb = cb;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        getSession: () => Promise.resolve({ data: { session: A.initial } }),
      },
    },
  };
});

import { useAuth } from '@/hooks/useAuth';

function mkSession(user: any, token = 't1') {
  return { access_token: token, user };
}
function mkUser(extra: Record<string, unknown> = {}) {
  return { id: 'u1', email: 'a@example.com', user_metadata: { full_name: 'A' }, app_metadata: { provider: 'email' }, ...extra };
}

beforeEach(() => {
  A.cb = null;
  A.initial = mkSession(mkUser());
});

describe('useAuth user identity', () => {
  it('keeps the same user object when an auth event carries the same user', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const first = result.current.user;
    expect(first?.id).toBe('u1');

    // Tab refocus (SIGNED_IN) and hourly TOKEN_REFRESHED deliver a fresh copy of the same user
    act(() => { A.cb!('SIGNED_IN', mkSession(mkUser(), 't2')); });
    expect(result.current.user).toBe(first);
    act(() => { A.cb!('TOKEN_REFRESHED', mkSession(mkUser(), 't3')); });
    expect(result.current.user).toBe(first);
    // Session (tokens) still follows the latest event
    expect(result.current.session?.access_token).toBe('t3');
  });

  it('publishes a new user object when the metadata changes', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const first = result.current.user;

    act(() => { A.cb!('USER_UPDATED', mkSession(mkUser({ user_metadata: { full_name: 'B' } }))); });
    expect(result.current.user).not.toBe(first);
    expect(result.current.user?.user_metadata).toEqual({ full_name: 'B' });
    expect(result.current.displayName).toBe('B');

    const second = result.current.user;
    act(() => { A.cb!('USER_UPDATED', mkSession(mkUser({ user_metadata: { full_name: 'B' }, email: 'b@example.com' }))); });
    expect(result.current.user).not.toBe(second);
    expect(result.current.user?.email).toBe('b@example.com');
  });

  it('clears the user on sign-out', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user).not.toBeNull();

    act(() => { A.cb!('SIGNED_OUT', null); });
    expect(result.current.user).toBeNull();
    expect(result.current.session).toBeNull();
  });

  it('switches to a different user when the id changes', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => { A.cb!('SIGNED_IN', mkSession(mkUser({ id: 'u2' }))); });
    expect(result.current.user?.id).toBe('u2');
  });
});
