import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';

/** One finished exam as stored in profiles.exam_history (oldest first). */
export interface ExamHistoryEntry {
  /** Stable id of the result; older entries may not have one. */
  id?: string;
  date: string;
  score: number;
  totalQuestions: number;
  passed: boolean;
  timeSpent?: number;
  categoryBreakdown?: Record<string, { correct: number; total: number }>;
  category?: string;
  mode?: string;
  classId?: string;
}

/** Waits between attempts to save: the first try, then one retry after each delay. */
const RETRY_DELAYS_MS = [1000, 3000];

/** localStorage key holding the results of `userId` that are not saved yet. */
export function pendingResultsKey(userId: string): string {
  return `gocivique_pending_exam_results:${userId}`;
}

// Copy kept in memory for when localStorage cannot be used (private mode, quota).
const memory = new Map<string, ExamHistoryEntry[]>();
let storageFailed = false;

const isEntry = (e: unknown): e is ExamHistoryEntry & { id: string } =>
  !!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string';

export function readPendingResults(userId: string): ExamHistoryEntry[] {
  if (storageFailed) return memory.get(userId) ?? [];
  try {
    const raw = localStorage.getItem(pendingResultsKey(userId));
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isEntry) : [];
  } catch (e) {
    if (e instanceof SyntaxError) return [];
    return memory.get(userId) ?? [];
  }
}

function writePendingResults(userId: string, list: ExamHistoryEntry[]) {
  if (list.length === 0) memory.delete(userId);
  else memory.set(userId, list);
  try {
    if (list.length === 0) localStorage.removeItem(pendingResultsKey(userId));
    else localStorage.setItem(pendingResultsKey(userId), JSON.stringify(list));
  } catch {
    storageFailed = true;
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One read-then-append of the pending results. Throws when the read or the write fails. */
async function appendPending(userId: string): Promise<void> {
  const pending = readPendingResults(userId);
  if (pending.length === 0) return;

  const { data, error } = await supabase.from('profiles').select('exam_history').eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message || 'read failed');
  if (!data) throw new Error('profile not found');
  const existing: ExamHistoryEntry[] = Array.isArray(data.exam_history)
    ? (data.exam_history as unknown as ExamHistoryEntry[])
    : [];

  const savedIds = new Set(existing.map((e) => e?.id).filter(Boolean));
  const toAdd = pending.filter((e) => !savedIds.has(e.id));
  if (toAdd.length > 0) {
    const { error: writeError } = await supabase
      .from('profiles')
      .update({ exam_history: [...existing, ...toAdd] as unknown as Json })
      .eq('id', userId);
    if (writeError) throw new Error(writeError.message || 'write failed');
  }

  const done = new Set(pending.map((e) => e.id));
  writePendingResults(userId, readPendingResults(userId).filter((e) => !done.has(e.id)));
}

async function saveWithRetries(userId: string): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await appendPending(userId);
      return true;
    } catch (e) {
      if (attempt >= RETRY_DELAYS_MS.length) {
        console.error('Exam result not saved yet, kept on this device:', e);
        return false;
      }
      await wait(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// Saves for one account run one after another, so two saves in this tab never
// read the same history and both append to it.
const queues = new Map<string, Promise<boolean>>();

function enqueue(userId: string): Promise<boolean> {
  const previous = queues.get(userId) ?? Promise.resolve(true);
  const next = previous.catch(() => false).then(() => saveWithRetries(userId));
  queues.set(userId, next);
  next.finally(() => { if (queues.get(userId) === next) queues.delete(userId); });
  return next;
}

/**
 * Adds a finished exam to the user's history. The result is first kept on this
 * device, then saved together with any earlier results that could not be saved.
 * Resolves to false when it could not be saved; it stays on the device and is
 * saved by a later call.
 */
export function saveExamResult(userId: string, entry: ExamHistoryEntry & { id: string }): Promise<boolean> {
  const pending = readPendingResults(userId);
  if (!pending.some((e) => e.id === entry.id)) writePendingResults(userId, [...pending, entry]);
  return enqueue(userId);
}

/** Saves the results kept on this device after an earlier failed save. */
export function flushPendingExamResults(userId: string): Promise<boolean> {
  if (readPendingResults(userId).length === 0) return Promise.resolve(true);
  return enqueue(userId);
}

export interface ExamHistorySummary {
  /** Number of stored exams. */
  totalExams: number;
  /** Average score in percent over the exams that have questions. */
  overallAccuracy: number;
  /** Best score in percent. */
  bestAccuracy: number;
  /** Share of passed exams in percent. */
  passRate: number;
  passedCount: number;
  /** Total time spent, in seconds, over the exams that recorded it. */
  studySeconds: number;
  /** Correct / total answers per theme. */
  categoryStats: Record<string, { correct: number; total: number }>;
  /** Score in percent of the last 10 exams that have questions, oldest first. */
  recentScores: { score: number; passed: boolean }[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Totals for the progress page. Older entries were saved without timeSpent and
 * categoryBreakdown: they count for scores only, and an older theme training
 * (with `category`) counts its whole score for that theme.
 */
export function summarizeExamHistory(history: ExamHistoryEntry[] | null | undefined): ExamHistorySummary {
  const entries = sortOldestFirst(history).filter(
    (e): e is ExamHistoryEntry => !!e && typeof e === 'object',
  );

  const scored = entries
    .map((e) => {
      const score = num(e.score);
      const total = num(e.totalQuestions);
      return score !== null && total !== null && total > 0
        ? { pct: Math.min(100, Math.max(0, (score / total) * 100)), passed: e.passed === true }
        : null;
    })
    .filter((s): s is { pct: number; passed: boolean } => s !== null);

  const passedCount = entries.filter((e) => e.passed === true).length;
  const studySeconds = entries.reduce((sum, e) => {
    const t = num(e.timeSpent);
    return t !== null && t > 0 ? sum + t : sum;
  }, 0);

  const categoryStats: Record<string, { correct: number; total: number }> = {};
  const add = (cat: string, correct: number, total: number) => {
    if (!categoryStats[cat]) categoryStats[cat] = { correct: 0, total: 0 };
    categoryStats[cat].correct += correct;
    categoryStats[cat].total += total;
  };
  for (const e of entries) {
    const breakdown = e.categoryBreakdown;
    if (breakdown && typeof breakdown === 'object') {
      for (const [cat, data] of Object.entries(breakdown)) {
        const correct = num(data?.correct);
        const total = num(data?.total);
        if (correct !== null && total !== null && total > 0) add(cat, Math.min(correct, total), total);
      }
    } else if (typeof e.category === 'string' && e.category) {
      const correct = num(e.score);
      const total = num(e.totalQuestions);
      if (correct !== null && total !== null && total > 0) add(e.category, Math.min(correct, total), total);
    }
  }

  return {
    totalExams: entries.length,
    overallAccuracy: scored.length ? Math.round(scored.reduce((s, x) => s + x.pct, 0) / scored.length) : 0,
    bestAccuracy: scored.length ? Math.round(Math.max(...scored.map((x) => x.pct))) : 0,
    passRate: entries.length ? Math.round((passedCount / entries.length) * 100) : 0,
    passedCount,
    studySeconds,
    categoryStats,
    recentScores: scored.slice(-10).map((x) => ({ score: Math.round(x.pct), passed: x.passed })),
  };
}

type HistoryLike = Pick<ExamHistoryEntry, 'date' | 'mode' | 'category' | 'classId'>;

/**
 * Whether a history entry is a full mock exam (the one free users get per day):
 * exam mode, no theme, no Parcours class. Entries saved before the mode was stored
 * have no `mode`; they count as mock exams unless they carry a theme or a class.
 */
export function isMockExamEntry(e: Partial<HistoryLike> | null | undefined): boolean {
  if (!e || typeof e !== 'object') return false;
  if ((e.mode ?? 'exam') !== 'exam') return false;
  return !e.category && !e.classId;
}

/** Day of the daily allowance for a date (YYYY-MM-DD, UTC as the allowance has always used). */
export function allowanceDay(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

const onDay = (e: Partial<HistoryLike> | null | undefined, day: string) =>
  !!e && typeof e === 'object' && typeof e.date === 'string' && e.date.startsWith(day);

/** Number of mock exams in the history taken on `day` (see allowanceDay). */
export function countMockExamsOn(history: Partial<HistoryLike>[] | null | undefined, day: string = allowanceDay()): number {
  return (Array.isArray(history) ? history : []).filter((e) => onDay(e, day) && isMockExamEntry(e)).length;
}

/** Number of history entries of any kind taken on `day` (see allowanceDay). */
export function countEntriesOn(history: Partial<HistoryLike>[] | null | undefined, day: string = allowanceDay()): number {
  return (Array.isArray(history) ? history : []).filter((e) => onDay(e, day)).length;
}

const timeOf = (e: unknown): number | null => {
  const date = e && typeof e === 'object' ? (e as { date?: unknown }).date : undefined;
  if (typeof date !== 'string' || !date) return null;
  const t = new Date(date).getTime();
  return Number.isNaN(t) ? null : t;
};

/**
 * History entries ordered by date, oldest first. Entries without a usable date
 * come first, in their stored order; equal dates keep their stored order.
 * Does not change the given array.
 */
export function sortOldestFirst<T>(history: readonly T[] | null | undefined): T[] {
  return (Array.isArray(history) ? history : [])
    .map((entry, index) => ({ entry, index, time: timeOf(entry) }))
    .sort((a, b) => {
      if (a.time === null || b.time === null) {
        if (a.time !== b.time) return a.time === null ? -1 : 1;
        return a.index - b.index;
      }
      return a.time - b.time || a.index - b.index;
    })
    .map((x) => x.entry);
}

/** The newest entry by date (optionally among those matching `filter`), or null. */
export function latestEntry<T>(history: readonly T[] | null | undefined, filter?: (e: T) => boolean): T | null {
  const sorted = sortOldestFirst(history).filter((e) => !!e && (!filter || filter(e)));
  return sorted.length > 0 ? sorted[sorted.length - 1] : null;
}

/** The full mock exams in the history (see isMockExamEntry), newest first, at most `limit`. */
export function recentMockExams<T extends Partial<HistoryLike>>(history: readonly T[] | null | undefined, limit?: number): T[] {
  const mocks = sortOldestFirst(history).filter((e) => isMockExamEntry(e)).reverse();
  return limit === undefined ? mocks : mocks.slice(0, limit);
}

/**
 * Readiness in percent: the average score of the last `count` mock exams, or null
 * when there is none.
 */
export function mockExamReadiness(
  history: readonly (Partial<HistoryLike> & Pick<ExamHistoryEntry, 'score' | 'totalQuestions'>)[] | null | undefined,
  count = 3,
): number | null {
  const last = recentMockExams(history, count);
  if (last.length === 0) return null;
  return Math.round((last.reduce((sum, e) => sum + e.score / (e.totalQuestions || 40), 0) / last.length) * 100);
}
