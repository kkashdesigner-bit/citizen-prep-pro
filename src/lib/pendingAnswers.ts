import { supabase } from '@/integrations/supabase/client';
import { applyAnswerLearning } from '@/lib/answerLearning';

/**
 * Answers of a finished quiz are kept on this device until they are saved to
 * user_answers, like exam results (see examHistory.ts). Each answer has its own
 * id, so saving the same answers again never adds a second row. Elo ratings and
 * review schedules move only for answers that were saved, once.
 */

/** One answer waiting to be saved, as written to user_answers (plus the time spent). */
export interface PendingAnswer {
  id: string;
  question_id: number;
  selected_answer: string;
  is_correct: boolean;
  category: string | null;
  /** When the user answered (ISO), so a later save keeps the right day. */
  answered_at: string;
  /** Time spent on the question, for the review schedule. */
  time_spent_ms?: number;
}

export interface PendingAnswerBatch {
  id: string;
  userId: string;
  answers: PendingAnswer[];
}

export interface NewAnswer {
  questionId: number;
  selectedAnswer: string;
  isCorrect: boolean;
  category?: string | null;
  timeSpentMs?: number;
  /** When the user answered (ISO); defaults to now. */
  answeredAt?: string;
}

/** Waits between attempts to save: the first try, then one retry after each delay. */
const RETRY_DELAYS_MS = [1000, 3000];

/** localStorage key holding the answers of `userId` that are not saved yet. */
export function pendingAnswersKey(userId: string): string {
  return `gocivique_pending_answers:${userId}`;
}

/** A random (version 4) uuid. */
export function newUuid(): string {
  const c: Crypto | undefined = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Copy kept in memory for when localStorage cannot be used (private mode, quota).
const memory = new Map<string, PendingAnswerBatch[]>();
let storageFailed = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validAnswer(a: unknown): PendingAnswer | null {
  if (!a || typeof a !== 'object') return null;
  const x = a as Record<string, unknown>;
  if (typeof x.id !== 'string' || !UUID.test(x.id)) return null;
  if (typeof x.question_id !== 'number' || !Number.isInteger(x.question_id)) return null;
  if (typeof x.selected_answer !== 'string') return null;
  if (typeof x.is_correct !== 'boolean') return null;
  if (x.category !== null && typeof x.category !== 'string') return null;
  if (typeof x.answered_at !== 'string' || Number.isNaN(Date.parse(x.answered_at))) return null;
  if (x.time_spent_ms !== undefined && (typeof x.time_spent_ms !== 'number' || !Number.isFinite(x.time_spent_ms))) return null;
  const out: PendingAnswer = {
    id: x.id, question_id: x.question_id, selected_answer: x.selected_answer, is_correct: x.is_correct,
    category: x.category as string | null, answered_at: x.answered_at,
  };
  if (x.time_spent_ms !== undefined) out.time_spent_ms = x.time_spent_ms as number;
  return out;
}

/** Valid batches of `userId` only: anything malformed or kept for another account is ignored. */
function validBatches(list: unknown, userId: string): PendingAnswerBatch[] {
  if (!Array.isArray(list)) return [];
  const out: PendingAnswerBatch[] = [];
  for (const b of list) {
    if (!b || typeof b !== 'object') continue;
    const x = b as Record<string, unknown>;
    if (typeof x.id !== 'string' || x.userId !== userId || !Array.isArray(x.answers)) continue;
    const answers = x.answers.map(validAnswer).filter((a): a is PendingAnswer => a !== null);
    if (answers.length > 0) out.push({ id: x.id, userId, answers });
  }
  return out;
}

export function readPendingAnswers(userId: string): PendingAnswerBatch[] {
  if (storageFailed) return memory.get(userId) ?? [];
  try {
    const raw = localStorage.getItem(pendingAnswersKey(userId));
    if (!raw) return [];
    return validBatches(JSON.parse(raw), userId);
  } catch (e) {
    if (e instanceof SyntaxError) return [];
    return memory.get(userId) ?? [];
  }
}

/** Writes the list to memory and localStorage. False when localStorage refused it. */
function writePendingAnswers(userId: string, list: PendingAnswerBatch[]): boolean {
  if (list.length === 0) memory.delete(userId);
  else memory.set(userId, list);
  try {
    if (list.length === 0) localStorage.removeItem(pendingAnswersKey(userId));
    else localStorage.setItem(pendingAnswersKey(userId), JSON.stringify(list));
    return true;
  } catch {
    storageFailed = true;
    return false;
  }
}

/** Whether localStorage still holds one of these answers of `userId`. */
function storedStill(userId: string, ids: Set<string>): boolean {
  try {
    const raw = localStorage.getItem(pendingAnswersKey(userId));
    if (!raw) return false;
    return validBatches(JSON.parse(raw), userId).some((b) => b.answers.some((a) => ids.has(a.id)));
  } catch {
    return false;
  }
}

type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };

/** Runs `fn` while holding a lock shared by this site's tabs, when the browser has one. */
function withTabLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined'
    ? (navigator as unknown as { locks?: LockManagerLike }).locks
    : undefined;
  if (locks && typeof locks.request === 'function') {
    let started = false;
    // Without the lock (request refused), run anyway; never run `fn` a second time
    return locks.request(name, () => { started = true; return fn(); })
      .catch((e) => { if (started) throw e; return fn(); });
  }
  return fn();
}

/**
 * Changes the kept answers of `userId` (read, change, write) while holding a lock
 * shared by the tabs, so that two tabs never overwrite each other's change. The
 * lock is held only for the change itself, never while waiting for the network.
 * Within one tab the change runs in one go, so it needs no queue of its own.
 */
function updatePendingAnswers<T>(userId: string, change: (list: PendingAnswerBatch[]) => T): Promise<T> {
  return withTabLock(`${pendingAnswersKey(userId)}:storage`, async () => change(readPendingAnswers(userId)));
}

/**
 * Removes the given answers of a batch from the device and returns those that were
 * still there (another tab may have saved them meanwhile). Called right after they
 * are saved and before Elo / reviews are updated: if the app closes in between,
 * the update is skipped rather than done twice. Returns null, and keeps them, when
 * the device could not be updated: they are saved again (without a new row) and
 * learned from once the device can be updated.
 */
function takeAnswers(userId: string, batchId: string, answerIds: string[]): Promise<PendingAnswer[] | null> {
  return updatePendingAnswers(userId, (list) => takeFrom(userId, list, batchId, answerIds));
}

function takeFrom(
  userId: string, list: PendingAnswerBatch[], batchId: string, answerIds: string[],
): PendingAnswer[] | null {
  const ids = new Set(answerIds);
  const taken: PendingAnswer[] = [];
  const next: PendingAnswerBatch[] = [];
  for (const b of list) {
    if (b.id !== batchId) { next.push(b); continue; }
    const rest = b.answers.filter((a) => {
      if (!ids.has(a.id)) return true;
      taken.push(a);
      return false;
    });
    if (rest.length > 0) next.push({ ...b, answers: rest });
  }
  if (taken.length === 0) return taken;
  if (!writePendingAnswers(userId, next) && storedStill(userId, new Set(taken.map((a) => a.id)))) {
    // localStorage still has them (e.g. full): learning now would be repeated on the
    // next load, so keep them in this tab too and try again later
    memory.set(userId, list);
    return null;
  }
  return taken;
}

/** The session now belongs to another account (or to none): nothing is sent for `userId`. */
class AccountChangedError extends Error {
  constructor() {
    super('The signed-in account changed; answers kept for their account');
    this.name = 'AccountChangedError';
  }
}

/** The kept answers could not be updated on this device after a save. */
class DeviceNotUpdatedError extends Error {
  constructor() {
    super('Saved answers could not be removed from this device yet');
    this.name = 'DeviceNotUpdatedError';
  }
}

/** Whether the current session (read locally, no network) is the one of `userId`. */
async function sessionIs(userId: string): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id === userId;
  } catch {
    return false;
  }
}

interface WriteResult { ok: boolean; permanent: boolean; error: unknown }

/**
 * Whether a refused write will be refused again: invalid data or a missing
 * question (Postgres classes 22 and 23) or another client error. Network
 * failures, server errors, 408 and 429 are worth retrying, and so are refusals
 * tied to the session (401, 403, 42501: expired session, or another account
 * signed in meanwhile), which say nothing about the answers themselves.
 */
function isPermanent(error: { code?: unknown } | null, status: unknown): boolean {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === '42501') return false;
  if (/^2[23][0-9A-Z]{3}$/.test(code)) return true;
  return typeof status === 'number' && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
}

async function writeRows(userId: string, answers: PendingAnswer[]): Promise<WriteResult> {
  if (!(await sessionIs(userId))) return { ok: false, permanent: false, error: new AccountChangedError() };
  const rows = answers.map((a) => ({
    id: a.id,
    user_id: userId,
    question_id: a.question_id,
    selected_answer: a.selected_answer,
    is_correct: a.is_correct,
    category: a.category,
    answered_at: a.answered_at,
  }));
  try {
    // ON CONFLICT (id) DO NOTHING: rows already saved by an earlier attempt are left as they are
    const { error, status } = await supabase
      .from('user_answers')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    if (!error) return { ok: true, permanent: false, error: null };
    return { ok: false, permanent: isPermanent(error, status), error };
  } catch (e) {
    return { ok: false, permanent: false, error: e };
  }
}

async function learn(userId: string, answers: PendingAnswer[]) {
  for (const a of answers) {
    await applyAnswerLearning(userId, a.question_id, a.is_correct, a.time_spent_ms);
  }
}

/** One pass over the kept batches. Throws on the first error worth retrying. */
async function saveOnce(userId: string): Promise<void> {
  for (const batch of readPendingAnswers(userId)) {
    const all = await writeRows(userId, batch.answers);
    if (all.ok) {
      const taken = await takeAnswers(userId, batch.id, batch.answers.map((a) => a.id));
      if (!taken) throw new DeviceNotUpdatedError();
      await learn(userId, taken);
      continue;
    }
    if (!all.permanent) throw all.error;

    // Some answer was refused for good (e.g. its question was deleted):
    // save them one by one and drop the refused ones.
    for (const a of batch.answers) {
      const one = await writeRows(userId, [a]);
      if (!one.ok && !one.permanent) throw one.error;
      const taken = await takeAnswers(userId, batch.id, [a.id]);
      if (!taken) throw new DeviceNotUpdatedError();
      if (one.ok) await learn(userId, taken);
      else console.error('Answer refused by the server, not kept:', one.error);
    }
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function saveWithRetries(userId: string): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await saveOnce(userId);
      return true;
    } catch (e) {
      // Another account is signed in, or none: wait for this account to come back
      if (e instanceof AccountChangedError) return false;
      if (attempt >= RETRY_DELAYS_MS.length) {
        console.error('Answers not saved yet, kept on this device:', e);
        return false;
      }
      await wait(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// Saves for one account run one after another (and across tabs, where locks
// exist), so the same answers are never saved, or learned from, twice at once.
const queues = new Map<string, Promise<boolean>>();

function enqueue(userId: string): Promise<boolean> {
  const previous = queues.get(userId) ?? Promise.resolve(true);
  const next = previous
    .catch(() => false)
    .then(() => withTabLock(pendingAnswersKey(userId), () => saveWithRetries(userId)));
  queues.set(userId, next);
  next.finally(() => { if (queues.get(userId) === next) queues.delete(userId); });
  return next;
}

/**
 * Saves the answers of a finished quiz, then updates Elo ratings and review
 * schedules for the saved ones. The answers are first kept on this device and
 * saved together with any earlier answers that could not be saved. Resolves to
 * false when something is still kept for a later call.
 */
export async function saveAnswerBatch(userId: string, answers: NewAnswer[]): Promise<boolean> {
  if (answers.length > 0) {
    const now = new Date().toISOString();
    const batch: PendingAnswerBatch = {
      id: newUuid(),
      userId,
      answers: answers.map((a) => {
        const p: PendingAnswer = {
          id: newUuid(),
          question_id: a.questionId,
          selected_answer: a.selectedAnswer,
          is_correct: a.isCorrect,
          category: a.category ?? null,
          answered_at: a.answeredAt && !Number.isNaN(Date.parse(a.answeredAt)) ? a.answeredAt : now,
        };
        if (typeof a.timeSpentMs === 'number' && Number.isFinite(a.timeSpentMs)) p.time_spent_ms = a.timeSpentMs;
        return p;
      }),
    };
    await updatePendingAnswers(userId, (list) => { writePendingAnswers(userId, [...list, batch]); });
  }
  return flushPendingAnswers(userId);
}

/** Saves the answers kept on this device after an earlier failed save. */
export function flushPendingAnswers(userId: string): Promise<boolean> {
  if (readPendingAnswers(userId).length === 0) return Promise.resolve(true);
  return enqueue(userId);
}
