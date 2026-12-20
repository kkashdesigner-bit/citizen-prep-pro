import type { SubscriptionTier } from '@/hooks/useSubscription';
import type { GateContext } from '@/components/SubscriptionGate';
import { isClassIdUnlocked, type ClassRef, type ClassProgressRef } from '@/lib/classAccess';

/**
 * Single access decision for /quiz. Pure: the caller resolves tier, the daily
 * exam count and Parcours data first, and must not load any question until
 * this returns 'allowed'.
 *
 * Rules (owner rulings 2026-12-19 / 2026-12-20):
 * - premium / lifetime: everything.
 * - Premium-only: study mode, category, subcategory, hard, adaptive,
 *   revision by category.
 * - free: demo always; 1 full exam per day; Parcours classes 1–4 by the shared
 *   class rule; no training / revision otherwise.
 * - standard: everything except Premium-only features; a classId must be a
 *   real class of the user's path.
 * Logged-out visitors are treated as 'free' (they only reach demo).
 */

export type QuizMode = 'exam' | 'study' | 'training' | 'demo' | 'revision';

export interface QuizAccessInput {
  tier: SubscriptionTier;
  mode: QuizMode;
  category?: string | null;
  subcategory?: string | null;
  hard?: boolean;
  adaptive?: boolean;
  classId?: string | null;
  examsTakenToday: number;
  classes: ClassRef[];
  progress: Record<string, ClassProgressRef | undefined>;
}

export type QuizAccess =
  | { status: 'allowed' }
  | { status: 'denied'; requiredTier: 'standard' | 'premium'; context: GateContext };

const ALLOWED: QuizAccess = { status: 'allowed' };
const deny = (requiredTier: 'standard' | 'premium', context: GateContext): QuizAccess =>
  ({ status: 'denied', requiredTier, context });

export const isPaidPremium = (tier: SubscriptionTier) => tier === 'premium' || tier === 'lifetime';

export function usesPremiumFeature(i: Pick<QuizAccessInput, 'mode' | 'category' | 'subcategory' | 'hard' | 'adaptive'>): boolean {
  if (i.mode === 'demo') return false;
  return i.mode === 'study' || !!i.category || !!i.subcategory || !!i.hard || !!i.adaptive;
}

export function decideQuizAccess(i: QuizAccessInput): QuizAccess {
  if (isPaidPremium(i.tier)) return ALLOWED;

  if (i.classId) {
    const known = i.classes.some(c => c.id === i.classId);
    // Standard: any real class of their path (quiz order not enforced, unchanged).
    // Free: the shared class rule (classes 1–4, one by one).
    const open = i.tier === 'standard'
      ? known
      : isClassIdUnlocked(i.tier, i.classId, i.classes, i.progress);
    // A Standard user is offered Premium: the Standard paywall hides itself
    // for users who already have Standard.
    if (!open) return deny(i.tier === 'standard' ? 'premium' : 'standard', 'classes');
    if (i.tier === 'free' && i.mode === 'exam' && i.examsTakenToday >= 1) return deny('standard', 'exam_limit');
    return ALLOWED;
  }

  if (i.mode === 'demo') return ALLOWED;

  if (usesPremiumFeature(i)) {
    return i.tier === 'standard' ? deny('premium', 'category_training') : deny('standard', 'category_training');
  }

  if (i.tier === 'standard') return ALLOWED;

  // free
  if (i.mode === 'exam') return i.examsTakenToday >= 1 ? deny('standard', 'exam_limit') : ALLOWED;
  if (i.mode === 'revision') return deny('standard', 'revision');
  return deny('standard', 'exam_limit');
}
