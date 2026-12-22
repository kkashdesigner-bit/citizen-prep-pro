import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Outcome = 'network' | 'lost' | '5xx' | '401' | '403' | null;

const H = vi.hoisted(() => ({
  // Server-side user_answers, by id (ON CONFLICT (id) DO NOTHING)
  rows: new Map<string, any>(),
  // Outcome of the next user_answers writes: 'network' = not written, 'lost' = written but the reply is lost
  answerOutcomes: [] as Outcome[],
  // Questions that no longer exist: a write containing one fails with 23503 and writes nothing
  deletedQuestions: new Set<number>(),
  answerWrites: [] as { rows: any[]; options: any }[],
  rpcs: [] as any[],
  reviewUpserts: [] as any[],
  // User of the session shared by this site's tabs (null = signed out)
  sessionUser: 'u1' as string | null,
}));

vi.mock('@/integrations/supabase/client', () => {
  const mk = (table: string) => {
    const calls: [string, any[]][] = [];
    const b: any = {};
    ['select', 'eq', 'maybeSingle', 'insert', 'upsert'].forEach((m) => {
      b[m] = (...args: any[]) => { calls.push([m, args]); return b; };
    });
    b.then = (res: any, rej: any) => {
      let out: any = { data: null, error: null, status: 200 };
      const insert = calls.find((c) => c[0] === 'insert');
      const upsert = calls.find((c) => c[0] === 'upsert');
      if (table === 'user_answers' && insert) {
        out = { error: { message: 'insert is not expected here' }, status: 400 };
      } else if (table === 'user_answers' && upsert) {
        const [rows, options] = upsert[1];
        H.answerWrites.push({ rows, options });
        const outcome = H.answerOutcomes.shift() ?? null;
        if (outcome === 'network') {
          out = { error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }, status: 0 };
        } else if (outcome === '5xx') {
          out = { error: { message: 'Bad gateway', code: '' }, status: 502 };
        } else if (outcome === '401') {
          out = { error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 };
        } else if (outcome === '403' || rows.some((r: any) => r.user_id !== H.sessionUser)) {
          // Row-level policy: rows of another user than the session's are refused
          out = { error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 };
        } else if (rows.some((r: any) => H.deletedQuestions.has(r.question_id))) {
          out = { error: { message: 'violates foreign key constraint', code: '23503' }, status: 409 };
        } else {
          for (const r of rows) {
            if (!r.id) throw new Error('row without id');
            if (!H.rows.has(r.id)) H.rows.set(r.id, r);
          }
          out = outcome === 'lost'
            ? { error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }
            : { error: null, status: 201 };
        }
      } else if (table === 'question_reviews' && upsert) {
        H.reviewUpserts.push(upsert[1][0]);
      }
      return Promise.resolve(out).then(res, rej);
    };
    return b;
  };
  return {
    supabase: {
      from: (t: string) => mk(t),
      auth: {
        getSession: () => Promise.resolve({
          data: { session: H.sessionUser ? { user: { id: H.sessionUser } } : null }, error: null,
        }),
      },
      rpc: (...a: any[]) => { H.rpcs.push(a); return Promise.resolve({ error: null }); },
    },
  };
});

import {
  saveAnswerBatch, flushPendingAnswers, readPendingAnswers, pendingAnswersKey, newUuid,
} from '@/lib/pendingAnswers';

const answers = (...ids: number[]) => ids.map((id) => ({
  questionId: id, selectedAnswer: `A${id}`, isCorrect: id % 2 === 0, category: 'Rights and duties', timeSpentMs: 5000,
}));
const run = async <T,>(p: Promise<T>) => { await vi.runAllTimersAsync(); return p; };
const elo = () => H.rpcs.filter((r) => r[0] === 'update_elo_rating').map((r) => r[1].p_question_id);
const reviews = () => H.reviewUpserts.map((r) => r.question_id);
const serverQuestionIds = () => [...H.rows.values()].map((r) => r.question_id).sort((a, b) => a - b);
const failAll = (o: Outcome = 'network') => { H.answerOutcomes = [o, o, o]; };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  H.rows = new Map(); H.answerOutcomes = []; H.answerWrites = []; H.rpcs = []; H.reviewUpserts = [];
  H.deletedQuestions = new Set(); H.sessionUser = 'u1';
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('newUuid', () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  it('returns a v4 uuid, also without crypto.randomUUID', () => {
    expect(newUuid()).toMatch(V4);
    const original = crypto.randomUUID;
    try {
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
      const ids = Array.from({ length: 50 }, () => newUuid());
      ids.forEach((id) => expect(id).toMatch(V4));
      expect(new Set(ids).size).toBe(50);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});

describe('saving the answers of a finished quiz', () => {
  it('writes every answer once with its own id, without updating existing rows, then updates Elo and reviews', async () => {
    expect(await run(saveAnswerBatch('u1', answers(1, 2)))).toBe(true);
    expect(H.answerWrites).toHaveLength(1);
    expect(H.answerWrites[0].options).toEqual({ onConflict: 'id', ignoreDuplicates: true });
    const rows = H.answerWrites[0].rows;
    expect(rows.map((r) => r.question_id)).toEqual([1, 2]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(rows[0]).toMatchObject({
      user_id: 'u1', selected_answer: 'A1', is_correct: false, category: 'Rights and duties',
      answered_at: '2026-12-01T10:00:00.000Z',
    });
    expect(rows[0]).not.toHaveProperty('time_spent_ms');
    expect(elo()).toEqual([1, 2]);
    expect(reviews()).toEqual([1, 2]);
    expect(readPendingAnswers('u1')).toEqual([]);
    expect(localStorage.getItem(pendingAnswersKey('u1'))).toBeNull();
  });

  it('retries a failed write (after 1 s, then 3 s)', async () => {
    H.answerOutcomes = ['network', '5xx'];
    const p = saveAnswerBatch('u1', answers(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(H.answerWrites).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(H.answerWrites).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(H.answerWrites).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2999);
    expect(H.answerWrites).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(H.answerWrites).toHaveLength(3);
    expect(await run(p)).toBe(true);
    expect(serverQuestionIds()).toEqual([1]);
    expect(elo()).toEqual([1]);
  });

  it('keeps the answers on the device and leaves Elo and reviews alone when every attempt fails', async () => {
    failAll();
    expect(await run(saveAnswerBatch('u1', answers(1, 2)))).toBe(false);
    expect(H.answerWrites).toHaveLength(3);
    expect(H.rows.size).toBe(0);
    expect(elo()).toEqual([]);
    expect(reviews()).toEqual([]);
    const [batch] = readPendingAnswers('u1');
    expect(batch.answers.map((a) => a.question_id)).toEqual([1, 2]);
    expect(batch.answers.map((a) => a.time_spent_ms)).toEqual([5000, 5000]);
    // Every attempt sends the same ids
    const ids = H.answerWrites.map((w) => w.rows.map((r) => r.id).join());
    expect(new Set(ids).size).toBe(1);
    expect(batch.answers.map((a) => a.id).join()).toBe(ids[0]);
  });

  it('keeps the answers after server errors and an expired session too', async () => {
    failAll('5xx');
    expect(await run(saveAnswerBatch('u1', answers(1)))).toBe(false);
    failAll('401');
    expect(await run(flushPendingAnswers('u1'))).toBe(false);
    expect(readPendingAnswers('u1')[0].answers).toHaveLength(1);
    expect(elo()).toEqual([]);
  });

  it('does not create duplicate rows when a write succeeded but its reply was lost', async () => {
    H.answerOutcomes = ['lost'];
    expect(await run(saveAnswerBatch('u1', answers(1, 2)))).toBe(true);
    expect(H.answerWrites).toHaveLength(2);
    expect(H.rows.size).toBe(2);
    expect(serverQuestionIds()).toEqual([1, 2]);
    expect(elo()).toEqual([1, 2]);
    expect(reviews()).toEqual([1, 2]);
  });

  it('saves kept answers on the next load once, with their original time, and updates Elo and reviews once', async () => {
    H.answerOutcomes = ['lost', 'network', 'network'];
    expect(await run(saveAnswerBatch('u1', [
      { ...answers(1)[0], answeredAt: '2026-12-01T09:58:00.000Z' },
      answers(2)[0],
    ]))).toBe(false);
    expect(elo()).toEqual([]);

    // Next day
    vi.setSystemTime(new Date('2026-12-02T08:00:00.000Z'));
    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(H.rows.size).toBe(2);
    const byQuestion = Object.fromEntries([...H.rows.values()].map((r) => [r.question_id, r.answered_at]));
    expect(byQuestion).toEqual({ 1: '2026-12-01T09:58:00.000Z', 2: '2026-12-01T10:00:00.000Z' });
    expect(H.answerWrites[3].rows.map((r: any) => r.answered_at))
      .toEqual(['2026-12-01T09:58:00.000Z', '2026-12-01T10:00:00.000Z']);
    expect(elo()).toEqual([1, 2]);
    expect(reviews()).toEqual([1, 2]);
    expect(readPendingAnswers('u1')).toEqual([]);

    // A second load has nothing left to do
    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(H.answerWrites).toHaveLength(4);
    expect(H.rows.size).toBe(2);
    expect(elo()).toEqual([1, 2]);
  });

  it('saves the valid answers and drops one whose question was deleted', async () => {
    H.deletedQuestions = new Set([2]);
    expect(await run(saveAnswerBatch('u1', answers(1, 2, 3)))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 3]);
    expect(readPendingAnswers('u1')).toEqual([]);
    expect(localStorage.getItem(pendingAnswersKey('u1'))).toBeNull();
    expect(elo()).toEqual([1, 3]);
    expect(reviews()).toEqual([1, 3]);
    // No retry of the rejected batch: one batch write, then one write per row
    expect(H.answerWrites.map((w) => w.rows.length)).toEqual([3, 1, 1, 1]);
    // A later save does not try the dropped answer again
    expect(await run(saveAnswerBatch('u1', answers(4)))).toBe(true);
    expect(H.answerWrites.slice(4).flatMap((w) => w.rows.map((r: any) => r.question_id))).toEqual([4]);
  });

  it('keeps what is left when the network fails while answers are saved one by one', async () => {
    H.deletedQuestions = new Set([2]);
    // batch write rejected (23503), row 1 saved, then the network drops
    H.answerOutcomes = [null, null, 'network', 'network', 'network'];
    expect(await run(saveAnswerBatch('u1', answers(1, 2, 3)))).toBe(false);
    expect(serverQuestionIds()).toEqual([1]);
    expect(elo()).toEqual([1]);
    expect(readPendingAnswers('u1')[0].answers.map((a) => a.question_id)).toEqual([2, 3]);

    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 3]);
    expect(elo()).toEqual([1, 3]);
    expect(readPendingAnswers('u1')).toEqual([]);
  });

  it('two overlapping saves in one tab write and learn once', async () => {
    failAll();
    await run(saveAnswerBatch('u1', answers(1)));
    const a = flushPendingAnswers('u1');
    const b = flushPendingAnswers('u1');
    expect(await run(Promise.all([a, b]))).toEqual([true, true]);
    expect(H.rows.size).toBe(1);
    expect(elo()).toEqual([1]);
  });

  it('saves kept answers together with the next finished quiz', async () => {
    failAll();
    await run(saveAnswerBatch('u1', answers(1, 2)));
    expect(await run(saveAnswerBatch('u1', answers(3)))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 2, 3]);
    expect(elo()).toEqual([1, 2, 3]);
    expect(readPendingAnswers('u1')).toEqual([]);
  });

  it('never sends one account\'s kept answers for another account', async () => {
    failAll();
    await run(saveAnswerBatch('u1', answers(1, 2)));
    // u1's batch copied under u2's key (e.g. mixed-up storage)
    localStorage.setItem(pendingAnswersKey('u2'), localStorage.getItem(pendingAnswersKey('u1'))!);

    H.sessionUser = 'u2';
    expect(await run(flushPendingAnswers('u2'))).toBe(true);
    expect(H.answerWrites).toHaveLength(3);
    expect(await run(saveAnswerBatch('u2', answers(7)))).toBe(true);
    const sent = H.answerWrites.slice(3).flatMap((w) => w.rows);
    expect(sent.map((r) => r.question_id)).toEqual([7]);
    expect(sent.every((r) => r.user_id === 'u2')).toBe(true);
    expect(elo()).toEqual([7]);
    // u1's answers are still waiting for u1
    expect(readPendingAnswers('u1')[0].answers.map((a) => a.question_id)).toEqual([1, 2]);
  });

  it('ignores unreadable or malformed local data', async () => {
    localStorage.setItem(pendingAnswersKey('u1'), '{not json');
    expect(readPendingAnswers('u1')).toEqual([]);
    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(H.answerWrites).toHaveLength(0);

    const good = { id: newUuid(), question_id: 5, selected_answer: 'A5', is_correct: true, category: null, answered_at: '2026-11-30T10:00:00.000Z' };
    localStorage.setItem(pendingAnswersKey('u1'), JSON.stringify([
      null, 42, 'x', { id: 'b0' }, { id: 'b1', userId: 'u1', answers: 'nope' },
      { id: 'b2', userId: 'u1', answers: [
        { ...good, id: 'not-a-uuid' },
        { ...good, id: newUuid(), question_id: '5' },
        { ...good, id: newUuid(), is_correct: 'yes' },
        { ...good, id: newUuid(), selected_answer: 5 },
        { ...good, id: newUuid(), time_spent_ms: 'slow' },
        { ...good, id: newUuid(), answered_at: 'yesterday' },
        null,
        good,
      ] },
    ]));
    const pending = readPendingAnswers('u1');
    expect(pending).toHaveLength(1);
    expect(pending[0].answers).toEqual([good]);

    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(H.answerWrites).toHaveLength(1);
    expect(H.answerWrites[0].rows).toEqual([{ ...good, user_id: 'u1' }]);
    expect(elo()).toEqual([5]);
    // No time recorded: Elo only, no review update (as before for answers without a time)
    expect(reviews()).toEqual([]);
  });

  it('marks saved answers done before updating Elo and reviews, so they never run twice', async () => {
    const seen: unknown[] = [];
    const push = H.rpcs.push.bind(H.rpcs);
    H.rpcs.push = (...a: any[]) => { seen.push(readPendingAnswers('u1')); return push(...a); };
    expect(await run(saveAnswerBatch('u1', answers(1)))).toBe(true);
    expect(seen).toEqual([[]]);
  });
});

describe('when the account changes', () => {
  it('keeps the answers for their account when another account signs in during the retries', async () => {
    H.answerOutcomes = ['network'];
    const p = saveAnswerBatch('u1', answers(1, 2, 3));
    await vi.advanceTimersByTimeAsync(0);
    expect(H.answerWrites).toHaveLength(1);
    // Another account signs in (the session is shared by the tabs) before the retry
    H.sessionUser = 'u2';
    expect(await run(p)).toBe(false);
    // Nothing sent for u1 under u2's session, nothing dropped, nothing learned
    expect(H.answerWrites).toHaveLength(1);
    expect(H.rows.size).toBe(0);
    expect(elo()).toEqual([]);
    expect(reviews()).toEqual([]);
    expect(readPendingAnswers('u1')[0].answers.map((a) => a.question_id)).toEqual([1, 2, 3]);

    // Signed out: nothing sent either
    H.sessionUser = null;
    expect(await run(flushPendingAnswers('u1'))).toBe(false);
    expect(H.answerWrites).toHaveLength(1);

    // u1 is back: saved once, learned once
    H.sessionUser = 'u1';
    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 2, 3]);
    expect([...H.rows.values()].every((r) => r.user_id === 'u1')).toBe(true);
    expect(elo()).toEqual([1, 2, 3]);
    expect(reviews()).toEqual([1, 2, 3]);
    expect(readPendingAnswers('u1')).toEqual([]);
    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(elo()).toEqual([1, 2, 3]);
  });

  it('keeps the answers when the server refuses them for the session (403 / 42501)', async () => {
    failAll('403');
    expect(await run(saveAnswerBatch('u1', answers(1, 2)))).toBe(false);
    // Retried as a whole, not dropped one by one
    expect(H.answerWrites.map((w) => w.rows.length)).toEqual([2, 2, 2]);
    expect(readPendingAnswers('u1')[0].answers.map((a) => a.question_id)).toEqual([1, 2]);
    expect(elo()).toEqual([]);

    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 2]);
    expect(elo()).toEqual([1, 2]);
  });
});

describe('several tabs', () => {
  type Locks = { request: (name: string, cb: () => Promise<unknown>) => Promise<unknown> };
  // navigator.locks shared by the tabs: one holder per name, the others wait their turn
  const installLocks = () => {
    const tails = new Map<string, Promise<unknown>>();
    const locks: Locks = {
      request: (name, cb) => {
        const result = (tails.get(name) ?? Promise.resolve()).then(() => cb());
        tails.set(name, result.catch(() => undefined));
        return result;
      },
    };
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  };
  // Another tab: the same code with its own memory, sharing localStorage and the locks
  const openTab = async (): Promise<typeof import('@/lib/pendingAnswers')> => {
    vi.resetModules();
    return import('@/lib/pendingAnswers');
  };

  afterEach(() => {
    vi.restoreAllMocks();
    delete (navigator as unknown as { locks?: Locks }).locks;
  });

  it('does not lose a quiz finished in one tab while another tab removes its saved answers', async () => {
    installLocks();
    failAll();
    await run(saveAnswerBatch('u1', answers(1)));
    const tabB = await openTab();
    const key = pendingAnswersKey('u1');

    // Once tab A's write succeeds, tab B finishes a quiz right when tab A reads the
    // kept answers to remove the saved ones (between its read and its write)
    let armed = false;
    let tabBSave: Promise<boolean> | null = null;
    const push = H.answerWrites.push.bind(H.answerWrites);
    H.answerWrites.push = (...w: any[]) => { armed = true; return push(...w); };
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
      const v = getItem.call(this, k);
      if (k === key && armed && !tabBSave) {
        armed = false;
        tabBSave = tabB.saveAnswerBatch('u1', answers(9));
      }
      return v;
    });

    expect(await run(flushPendingAnswers('u1'))).toBe(true);
    expect(tabBSave).not.toBeNull();
    expect(await run(tabBSave!)).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 9]);
    expect(elo()).toEqual([1, 9]);
    expect(readPendingAnswers('u1')).toEqual([]);
  });

  it('learns once when the device cannot rewrite the kept answers after a save', async () => {
    failAll();
    await run(saveAnswerBatch('u1', answers(1)));
    failAll();
    await run(saveAnswerBatch('u1', answers(2)));
    expect(readPendingAnswers('u1').map((b) => b.answers[0].question_id)).toEqual([1, 2]);

    // Storage full: the kept answers cannot be rewritten; the first write succeeds, the network then drops
    const key = pendingAnswersKey('u1');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === key) throw new DOMException('quota', 'QuotaExceededError');
      return setItem.call(this, k, v);
    });
    H.answerOutcomes = [null, 'network', 'network', 'network'];
    expect(await run(flushPendingAnswers('u1'))).toBe(false);
    vi.restoreAllMocks();

    // Next load of the app
    H.answerOutcomes = [];
    const reloaded = await openTab();
    expect(await run(reloaded.flushPendingAnswers('u1'))).toBe(true);
    expect(serverQuestionIds()).toEqual([1, 2]);
    expect(elo()).toEqual([1, 2]);
    expect(reloaded.readPendingAnswers('u1')).toEqual([]);
  });
});
