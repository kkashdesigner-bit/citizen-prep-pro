import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const authUser = { id: 'u1' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));

let existing: any = { id: 'p1' };
let writeError: any = null;
const saved = { id: 'p1', user_id: 'u1', exam_date: '2027-03-15' };
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    update: () => chain,
    insert: () => chain,
    maybeSingle: async () => ({ data: existing, error: null }),
    single: async () => (writeError ? { data: null, error: writeError } : { data: saved, error: null }),
  };
  return { supabase: { from: () => chain } };
});

import { useUserProfile } from './useUserProfile';

describe('useUserProfile.saveProfile', () => {
  beforeEach(() => { existing = { id: 'p1' }; writeError = null; });

  it('returns true and keeps the saved row on success', async () => {
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.loading).toBe(false));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.saveProfile({ exam_date: '2027-03-15' }); });
    expect(ok).toBe(true);
    expect(result.current.profile?.exam_date).toBe('2027-03-15');
  });

  it('returns false and keeps the previous profile when the write fails', async () => {
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const before = result.current.profile;
    writeError = { message: 'denied' };
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.saveProfile({ exam_date: '2027-03-15' }); });
    expect(ok).toBe(false);
    expect(result.current.profile).toBe(before);
  });

  it('returns false for a new profile whose insert fails', async () => {
    existing = null;
    writeError = { message: 'denied' };
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.loading).toBe(false));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.saveProfile({ exam_date: '2027-03-15' }); });
    expect(ok).toBe(false);
  });

  it('reads the stored exam date into yyyy-mm-dd, or null when unreadable', async () => {
    for (const [raw, want] of [['15/03/2027', '2027-03-15'], ['2027-3-5', '2027-03-05'], ['mars 2027', null], ['', null]] as const) {
      existing = { id: 'p1', exam_date: raw };
      const { result } = renderHook(() => useUserProfile());
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.profile?.exam_date ?? null).toBe(want);
    }
  });
});
