import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const tables: Record<string, any> = {};
function qb(table: string) {
  const p: any = new Proxy(function () {}, {
    get(_t, k) {
      if (k === 'then') {
        const r = tables[table];
        return (res: any, rej: any) => Promise.resolve(r ?? { data: null, error: null }).then(res, rej);
      }
      return () => p;
    },
  });
  return p;
}
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (t: string) => qb(t), rpc: () => Promise.resolve({ data: null, error: null }) },
}));
const AUTH = { user: { id: 'u1' }, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));

import { useDashboardStats } from '@/hooks/useDashboardStats';

const entry = (date: string, extra: Record<string, unknown> = {}) =>
  ({ date, score: 30, totalQuestions: 40, passed: false, mode: 'exam', ...extra });

async function stats(history: any[]) {
  tables.profiles = { data: { exam_history: history } };
  tables.user_answers = { data: [] };
  const { result } = renderHook(() => useDashboardStats());
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result.current;
}

beforeEach(() => { for (const k of Object.keys(tables)) delete tables[k]; });
afterEach(() => { vi.useRealTimers(); });

describe('useDashboardStats: free daily mock exam', () => {
  it('counts only the mock exams taken today', async () => {
    const now = new Date().toISOString();
    const s = await stats([
      entry(now, { category: 'Rights and duties' }),
      entry(now, { classId: 'c1' }),
      entry(now, { mode: 'demo' }),
      entry(now, { mode: 'training' }),
    ]);
    expect(s.examsToday).toBe(0);
    expect(s.canTakeExamFree).toBe(true);
  });

  it('a mock exam taken today uses up the free mock exam', async () => {
    const s = await stats([entry(new Date().toISOString())]);
    expect(s.examsToday).toBe(1);
    expect(s.canTakeExamFree).toBe(false);
  });
});

describe('useDashboardStats: streak', () => {
  const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

  it('exam just after midnight and the day before → 2', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(local(2026, 12, 22, 11));
    const s = await stats([entry(local(2026, 12, 21, 9).toISOString()), entry(local(2026, 12, 22, 0, 30).toISOString())]);
    expect(s.streak).toBe(2);
  });

  it('nothing yet today keeps the streak that ended yesterday', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(local(2026, 12, 22, 11));
    const s = await stats([19, 20, 21].map((d) => entry(local(2026, 12, d, 18).toISOString())));
    expect(s.streak).toBe(3);
  });
});

describe('useDashboardStats: recent activity', () => {
  it('lists the newest exams first whatever the stored order', async () => {
    const older = Array.from({ length: 10 }, (_, i) => entry(`2026-11-${String(10 + i).padStart(2, '0')}T09:00:00Z`, { score: i }));
    const s = await stats([entry('2026-12-20T09:00:00Z', { score: 36 }), ...older, entry('2026-12-10T09:00:00Z', { score: 28 })]);
    const exams = s.recentActivity.filter((a) => a.type === 'exam');
    expect(exams.slice(0, 3).map((a) => a.detail.split('/')[0])).toEqual(['36', '28', '9']);
  });
});
