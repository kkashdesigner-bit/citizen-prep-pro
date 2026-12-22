import type { Question } from '@/lib/types';

/** Length of a timed exam, in seconds. */
export const EXAM_DURATION_S = 45 * 60;

/** sessionStorage key holding the timed exam in progress in this tab. */
export const EXAM_SESSION_KEY = 'examInProgress';

/**
 * Snapshot of a timed exam, kept in sessionStorage so a reload of the same tab
 * resumes the same questions with the same deadline.
 */
export interface StoredExamSession {
  v: 1;
  /** Quiz URL parameters the exam was started with. */
  identity: string;
  /** Account the exam belongs to (null for a visitor). */
  userId: string | null;
  questions: Question[];
  answers: Record<number, string>;
  flagged: number[];
  index: number;
  /** Epoch milliseconds at which the exam ends. */
  deadline: number;
}

export function readExamSession(identity: string): StoredExamSession | null {
  try {
    const raw = sessionStorage.getItem(EXAM_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredExamSession;
    if (
      s?.v !== 1 ||
      s.identity !== identity ||
      !Array.isArray(s.questions) ||
      s.questions.length === 0 ||
      typeof s.deadline !== 'number' ||
      !Number.isFinite(s.deadline) ||
      typeof s.answers !== 'object' ||
      s.answers === null ||
      !Array.isArray(s.flagged)
    ) {
      return null;
    }
    const index = Number.isInteger(s.index) && s.index >= 0 && s.index < s.questions.length ? s.index : 0;
    return { ...s, index };
  } catch {
    return null;
  }
}

export function writeExamSession(session: StoredExamSession) {
  try {
    sessionStorage.setItem(EXAM_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage full or unavailable: the exam still runs, it just cannot be resumed.
  }
}

export function clearExamSession() {
  try {
    sessionStorage.removeItem(EXAM_SESSION_KEY);
  } catch {
    // ignore
  }
}

/** Whole seconds left before `deadline`, between 0 and the exam duration. */
export function secondsLeft(deadline: number, now: number) {
  return Math.min(EXAM_DURATION_S, Math.max(0, Math.ceil((deadline - now) / 1000)));
}
