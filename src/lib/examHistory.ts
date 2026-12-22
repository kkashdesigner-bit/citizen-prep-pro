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
