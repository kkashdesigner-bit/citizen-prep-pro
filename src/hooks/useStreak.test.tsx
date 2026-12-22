import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const T = vi.hoisted(() => ({ answers: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const b: any = {};
  ['select', 'eq', 'gte', 'order'].forEach((m) => { b[m] = () => b; });
  b.then = (res: any, rej: any) => Promise.resolve({ data: T.answers, error: null }).then(res, rej);
  return { supabase: { from: () => b } };
});
const AUTH = { user: { id: 'u1' }, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));

import { useStreak } from '@/hooks/useStreak';

const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
afterEach(() => { vi.useRealTimers(); });

describe('useStreak', () => {
  it('counts answers by local day: just after midnight and the day before → 2', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(local(2026, 12, 22, 11));
    T.answers = [{ answered_at: local(2026, 12, 22, 0, 30).toISOString() }, { answered_at: local(2026, 12, 21, 9).toISOString() }];
    const { result } = renderHook(() => useStreak());
    await waitFor(() => expect(result.current).not.toBe(0));
    expect(result.current).toBe(2);
  });
});
