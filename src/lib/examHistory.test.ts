import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const H = vi.hoisted(() => ({
  history: [] as any[] | null,
  // Responses for the next reads / writes; when empty, reads return `history` and writes succeed.
  readErrors: [] as (string | null)[],
  writeErrors: [] as (string | null)[],
  writes: [] as any[][],
  reads: 0,
}));

vi.mock('@/integrations/supabase/client', () => {
  const mk = () => {
    const calls: [string, any[]][] = [];
    const b: any = {};
    ['select', 'eq', 'update', 'maybeSingle'].forEach((m) => {
      b[m] = (...args: any[]) => { calls.push([m, args]); return b; };
    });
    b.then = (res: any, rej: any) => {
      const upd = calls.find((c) => c[0] === 'update');
      let out: any;
      if (upd) {
        const err = H.writeErrors.shift() ?? null;
        if (err) out = { error: { message: err } };
        else {
          H.writes.push(upd[1][0].exam_history);
          H.history = upd[1][0].exam_history;
          out = { error: null };
        }
      } else {
        H.reads++;
        const err = H.readErrors.shift() ?? null;
        out = err ? { data: null, error: { message: err } } : { data: { exam_history: H.history }, error: null };
      }
      return Promise.resolve(out).then(res, rej);
    };
    return b;
  };
  return { supabase: { from: () => mk() } };
});

import {
  saveExamResult, flushPendingExamResults, readPendingResults, pendingResultsKey, summarizeExamHistory,
  isMockExamEntry, countMockExamsOn, sortOldestFirst, latestEntry, recentMockExams, mockExamReadiness,
} from '@/lib/examHistory';

const entry = (id: string, score = 30) => ({ id, date: '2026-12-01T10:00:00.000Z', score, totalQuestions: 40, passed: false });
const old = [
  { date: '2026-11-01T10:00:00.000Z', score: 20, totalQuestions: 40, passed: false },
  { date: '2026-11-02T10:00:00.000Z', score: 33, totalQuestions: 40, passed: true },
];
const run = async <T,>(p: Promise<T>) => { await vi.runAllTimersAsync(); return p; };

beforeEach(() => {
  vi.useFakeTimers();
  H.history = [...old]; H.readErrors = []; H.writeErrors = []; H.writes = []; H.reads = 0;
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('saving an exam result to the history', () => {
  it('appends the result to the existing history', async () => {
    expect(await run(saveExamResult('u1', entry('e1')))).toBe(true);
    expect(H.writes).toHaveLength(1);
    expect(H.writes[0]).toEqual([...old, entry('e1')]);
    expect(readPendingResults('u1')).toEqual([]);
  });

  it('never writes after a failed read, and keeps the result for later', async () => {
    H.readErrors = ['Failed to fetch', 'Failed to fetch', 'Failed to fetch', 'Failed to fetch'];
    expect(await run(saveExamResult('u1', entry('e1')))).toBe(false);
    expect(H.writes).toHaveLength(0);
    expect(H.history).toEqual(old);
    expect(readPendingResults('u1')).toEqual([entry('e1')]);
    expect(localStorage.getItem(pendingResultsKey('u1'))).not.toBeNull();
    expect(readPendingResults('u2')).toEqual([]);
  });

  it('retries a failed read and saves on a later attempt', async () => {
    H.readErrors = ['Failed to fetch'];
    expect(await run(saveExamResult('u1', entry('e1')))).toBe(true);
    expect(H.reads).toBe(2);
    expect(H.writes).toEqual([[...old, entry('e1')]]);
  });

  it('retries a failed write and does not report success until it is saved', async () => {
    H.writeErrors = ['timeout', 'timeout'];
    expect(await run(saveExamResult('u1', entry('e1')))).toBe(true);
    expect(H.writes).toEqual([[...old, entry('e1')]]);
    expect(readPendingResults('u1')).toEqual([]);
  });

  it('waits longer between each attempt', async () => {
    H.readErrors = ['x', 'x', 'x'];
    const p = saveExamResult('u1', entry('e1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(H.reads).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(H.reads).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(H.reads).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(H.reads).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(H.reads).toBe(3);
    expect(await run(p)).toBe(false);
  });

  it('saves a kept result on the next load, once', async () => {
    H.readErrors = ['x', 'x', 'x'];
    await run(saveExamResult('u1', entry('e1')));
    expect(readPendingResults('u1')).toHaveLength(1);

    expect(await run(flushPendingExamResults('u1'))).toBe(true);
    expect(H.writes).toEqual([[...old, entry('e1')]]);
    expect(readPendingResults('u1')).toEqual([]);
    // Nothing left to do: no further write
    await run(flushPendingExamResults('u1'));
    expect(H.writes).toHaveLength(1);
  });

  it('saves a kept result together with the next one, in order', async () => {
    H.readErrors = ['x', 'x', 'x'];
    await run(saveExamResult('u1', entry('e1')));
    expect(await run(saveExamResult('u1', entry('e2', 35)))).toBe(true);
    expect(H.writes).toEqual([[...old, entry('e1'), entry('e2', 35)]]);
  });

  it('does not add a result whose id is already in the history', async () => {
    // Saved on the server, but the tab closed before the local copy was cleared
    H.history = [...old, entry('e1')];
    localStorage.setItem(pendingResultsKey('u1'), JSON.stringify([entry('e1')]));
    expect(await run(flushPendingExamResults('u1'))).toBe(true);
    expect(H.writes).toHaveLength(0);
    expect(H.history).toEqual([...old, entry('e1')]);
    expect(readPendingResults('u1')).toEqual([]);
  });

  it('does not save the same result twice when two saves overlap in one tab', async () => {
    H.readErrors = ['x', 'x', 'x'];
    await run(saveExamResult('u1', entry('e1')));
    const a = flushPendingExamResults('u1');
    const b = flushPendingExamResults('u1');
    await run(Promise.all([a, b]));
    expect(H.history).toEqual([...old, entry('e1')]);
  });

  it('ignores an unreadable local copy', async () => {
    localStorage.setItem(pendingResultsKey('u1'), '{not json');
    expect(readPendingResults('u1')).toEqual([]);
    expect(await run(saveExamResult('u1', entry('e1')))).toBe(true);
    expect(H.writes).toEqual([[...old, entry('e1')]]);
  });
});

describe('summarizing the exam history', () => {
  const R = 'Rights and duties';
  const P = 'Principles and values of the Republic';

  it('uses the time and the per-theme results of each exam', () => {
    const s = summarizeExamHistory([
      { id: 'a', date: '2026-12-01', score: 32, totalQuestions: 40, passed: true, timeSpent: 1200,
        categoryBreakdown: { [R]: { correct: 7, total: 8 }, [P]: { correct: 5, total: 8 } } },
      { id: 'b', date: '2026-12-02', score: 20, totalQuestions: 40, passed: false, timeSpent: 600,
        categoryBreakdown: { [R]: { correct: 3, total: 8 } } },
    ]);
    expect(s.totalExams).toBe(2);
    expect(s.overallAccuracy).toBe(65);
    expect(s.bestAccuracy).toBe(80);
    expect(s.passRate).toBe(50);
    expect(s.passedCount).toBe(1);
    expect(s.studySeconds).toBe(1800);
    expect(s.categoryStats).toEqual({ [R]: { correct: 10, total: 16 }, [P]: { correct: 5, total: 8 } });
    expect(s.recentScores).toEqual([{ score: 80, passed: true }, { score: 50, passed: false }]);
  });

  it('copes with older entries saved without time or per-theme results', () => {
    const s = summarizeExamHistory([
      // Older full exam: no timeSpent, no categoryBreakdown
      { date: '2026-01-01', score: 30, totalQuestions: 40, passed: false },
      // Older theme training: the whole score belongs to its theme
      { date: '2026-01-02', score: 8, totalQuestions: 10, passed: true, category: R, mode: 'training' },
      // Damaged entries
      { date: '2026-01-03', score: 0, totalQuestions: 0, passed: false },
      { date: '2026-01-04', score: 5, totalQuestions: 10, passed: false, timeSpent: Number.NaN,
        categoryBreakdown: { [P]: { correct: undefined, total: 'x' } } as any },
      null as any,
    ]);
    const values = JSON.stringify(s);
    expect(values).not.toMatch(/NaN|null|Infinity/);
    expect(s.totalExams).toBe(4);
    expect(s.studySeconds).toBe(0);
    expect(s.overallAccuracy).toBe(68); // (75 + 80 + 50) / 3, entries without questions left out
    expect(s.bestAccuracy).toBe(80);
    expect(s.categoryStats).toEqual({ [R]: { correct: 8, total: 10 } });
    expect(s.recentScores).toHaveLength(3);
  });

  it('returns zeros for an empty or missing history', () => {
    for (const h of [[], null, undefined, 'x']) {
      const s = summarizeExamHistory(h as any);
      expect(s).toMatchObject({ totalExams: 0, overallAccuracy: 0, bestAccuracy: 0, passRate: 0, studySeconds: 0 });
      expect(s.categoryStats).toEqual({});
    }
  });
});

describe('daily mock exam count', () => {
  const today = '2026-12-22';
  const at = (day: string, extra: Record<string, unknown> = {}) =>
    ({ date: `${day}T10:00:00.000Z`, score: 30, totalQuestions: 40, passed: false, ...extra });

  it('classifies entries: only full mock exams count', () => {
    expect(isMockExamEntry(at(today, { mode: 'exam' }))).toBe(true);
    expect(isMockExamEntry(at(today, { mode: 'exam', category: 'Rights and duties' }))).toBe(false);
    expect(isMockExamEntry(at(today, { mode: 'exam', classId: 'c1' }))).toBe(false);
    expect(isMockExamEntry(at(today, { mode: 'demo' }))).toBe(false);
    expect(isMockExamEntry(at(today, { mode: 'training' }))).toBe(false);
    expect(isMockExamEntry(at(today, { mode: 'revision' }))).toBe(false);
    expect(isMockExamEntry(at(today, { mode: 'study' }))).toBe(false);
  });

  it('older entries without a mode count as a mock exam unless they have a theme or a class', () => {
    expect(isMockExamEntry(at(today))).toBe(true);
    expect(isMockExamEntry(at(today, { category: 'Rights and duties' }))).toBe(false);
    expect(isMockExamEntry(at(today, { classId: 'c1' }))).toBe(false);
  });

  it('counts the mock exams of the given day only', () => {
    const history = [
      at('2026-12-21', { mode: 'exam' }),
      at(today, { mode: 'exam', category: 'Rights and duties' }),
      at(today, { mode: 'demo' }),
      at(today, { mode: 'exam', classId: 'c1' }),
      at(today, { mode: 'training' }),
      null,
      { date: null },
    ];
    expect(countMockExamsOn(history as any, today)).toBe(0);
    expect(countMockExamsOn([...history, at(today, { mode: 'exam' })] as any, today)).toBe(1);
    expect(countMockExamsOn(null, today)).toBe(0);
  });
});

describe('history order', () => {
  const e = (date: any, score: number, extra: Record<string, unknown> = {}) =>
    ({ date, score, totalQuestions: 40, passed: score >= 32, ...extra });

  it('sorts by date, oldest first, whatever the stored order', () => {
    const h = [e('2026-12-20T09:00:00Z', 36), e('2026-11-01T09:00:00Z', 20), e('2026-12-01T09:00:00Z', 28)];
    expect(sortOldestFirst(h).map((x) => x.score)).toEqual([20, 28, 36]);
    expect(h.map((x) => x.score)).toEqual([36, 20, 28]); // input left as is
  });

  it('entries without a usable date keep their stored order, before the dated ones', () => {
    const h = [e(undefined, 1), e('2026-12-01T09:00:00Z', 10), e('x', 2), e('2026-11-01T09:00:00Z', 5)];
    expect(sortOldestFirst(h).map((x) => x.score)).toEqual([1, 2, 5, 10]);
    expect(latestEntry([e(undefined, 1), e(undefined, 2)])!.score).toBe(2);
  });

  it('latestEntry returns the newest entry, optionally among matching ones', () => {
    const h = [e('2026-12-20T09:00:00Z', 36), e('2026-12-21T09:00:00Z', 8, { mode: 'training' }), e('2026-11-01T09:00:00Z', 20)];
    expect(latestEntry(h)!.score).toBe(8);
    expect(latestEntry(h, isMockExamEntry)!.score).toBe(36);
    expect(latestEntry([])).toBeNull();
    expect(latestEntry(null)).toBeNull();
  });

  it('the progress chart lists the recent scores by date', () => {
    const s = summarizeExamHistory([e('2026-12-20T09:00:00Z', 36), e('2026-11-01T09:00:00Z', 20)] as any);
    expect(s.recentScores.map((x) => x.score)).toEqual([50, 90]);
  });
});

describe('last mock exams', () => {
  const e = (date: string, score: number, extra: Record<string, unknown> = {}) =>
    ({ date, score, totalQuestions: 40, passed: score >= 32, ...extra });
  const history = [
    e('2026-12-01T09:00:00Z', 20), // older entry saved without a mode: a mock exam
    e('2026-12-05T09:00:00Z', 24, { mode: 'exam' }),
    e('2026-12-10T09:00:00Z', 40, { mode: 'exam', category: 'Rights and duties' }), // theme quiz in exam mode
    e('2026-12-11T09:00:00Z', 40, { mode: 'exam', classId: 'c1' }), // Parcours class quiz in exam mode
    e('2026-12-12T09:00:00Z', 40, { mode: 'training' }),
    e('2026-12-13T09:00:00Z', 40, { mode: 'demo' }),
    e('2026-12-08T09:00:00Z', 28, { mode: 'exam' }),
  ];

  it('lists only full mock exams, newest first', () => {
    expect(recentMockExams(history).map((x) => x.score)).toEqual([28, 24, 20]);
    expect(recentMockExams(history, 2).map((x) => x.score)).toEqual([28, 24]);
    expect(recentMockExams(null)).toEqual([]);
  });

  it('readiness is the average of the last 3 mock exams only', () => {
    // (28 + 24 + 20) / 120 = 60 %
    expect(mockExamReadiness(history)).toBe(60);
    expect(mockExamReadiness([e('2026-12-10T09:00:00Z', 40, { mode: 'exam', category: 'Rights and duties' })])).toBeNull();
    expect(mockExamReadiness([])).toBeNull();
  });
});
