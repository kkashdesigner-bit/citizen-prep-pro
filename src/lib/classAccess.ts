import type { SubscriptionTier } from '@/hooks/useSubscription';

/**
 * Single source of truth for "can this user open this Parcours class?".
 * Used by ParcoursPage, CoursesPage, ClassDetailPage and the Quiz gate
 * (/quiz?classId=…), so the UI lock and the quiz paywall can't drift apart.
 *
 * Rule (owner decision 2026-12-19):
 * - premium / lifetime: every class is open.
 * - free: classes 1–FREE_CLASS_LIMIT only, unlocked one by one — class 1 is
 *   open, each next class needs the previous one completed with a score of at
 *   least PASS_SCORE.
 * - standard: same sequential rule, no class limit.
 *
 * Decides what the UI shows; the server makes its own access decision.
 */

export const FREE_CLASS_LIMIT = 4;
export const PASS_SCORE = 60;

export interface ClassRef {
  id: string;
  class_number: number;
}

export interface ClassProgressRef {
  status: 'not_started' | 'in_progress' | 'completed' | string;
  score?: number | null;
}

export interface ClassAccessOptions {
  /**
   * Minimum score on the previous class for Standard users.
   * Defaults to PASS_SCORE. ClassDetailPage historically didn't check the
   * score for Standard; it passes 0 to keep that behaviour.
   */
  standardMinPrevScore?: number;
}

function isPreviousClassPassed(
  classNumber: number,
  classes: ClassRef[],
  progress: Record<string, ClassProgressRef | undefined>,
  minScore: number,
): boolean {
  const prev = classes.find(c => c.class_number === classNumber - 1);
  if (!prev) return false;
  const p = progress[prev.id];
  return p?.status === 'completed' && (p?.score ?? 0) >= minScore;
}

export function isClassUnlocked(
  tier: SubscriptionTier,
  clazz: Pick<ClassRef, 'class_number'>,
  classes: ClassRef[],
  progress: Record<string, ClassProgressRef | undefined>,
  options: ClassAccessOptions = {},
): boolean {
  if (tier === 'premium' || tier === 'lifetime') return true;

  const n = clazz.class_number;
  if (!Number.isInteger(n) || n < 1) return false;

  if (tier === 'free' && n > FREE_CLASS_LIMIT) return false;
  if (n === 1) return true;

  const minScore = tier === 'standard'
    ? (options.standardMinPrevScore ?? PASS_SCORE)
    : PASS_SCORE;
  return isPreviousClassPassed(n, classes, progress, minScore);
}

/**
 * Decide access for a class referenced only by id (e.g. /quiz?classId=…).
 * An id that isn't in the user's loaded class list (made-up, non-UUID, or from
 * another path) is denied for tiers that are gated.
 */
export function isClassIdUnlocked(
  tier: SubscriptionTier,
  classId: string,
  classes: ClassRef[],
  progress: Record<string, ClassProgressRef | undefined>,
  options: ClassAccessOptions = {},
): boolean {
  if (tier === 'premium' || tier === 'lifetime') return true;
  const clazz = classes.find(c => c.id === classId);
  if (!clazz) return false;
  return isClassUnlocked(tier, clazz, classes, progress, options);
}

export type ClassPageAccess =
  | { status: 'allowed' }
  | { status: 'denied'; reason: 'unknown' | 'beyond_free' | 'finish_previous'; classNumber?: number };

/**
 * Access to /parcours/classe/:id, decided from the user's Parcours list alone so
 * the lesson is never fetched or rendered before the decision.
 * Standard keeps this page's historical rule (previous class completed, no
 * minimum score).
 */
export function decideClassPageAccess(
  tier: SubscriptionTier,
  classId: string | undefined,
  classes: ClassRef[],
  progress: Record<string, ClassProgressRef | undefined>,
): ClassPageAccess {
  if (tier === 'premium' || tier === 'lifetime') return { status: 'allowed' };
  const clazz = classId ? classes.find(c => c.id === classId) : undefined;
  if (!clazz) return { status: 'denied', reason: 'unknown' };
  if (isClassUnlocked(tier, clazz, classes, progress, { standardMinPrevScore: 0 })) return { status: 'allowed' };
  const beyondFree = tier === 'free' && clazz.class_number > FREE_CLASS_LIMIT;
  return { status: 'denied', reason: beyondFree ? 'beyond_free' : 'finish_previous', classNumber: clazz.class_number };
}
