import { supabase } from '@/integrations/supabase/client';
import { calculateNextReview, getQualityFromResult, type SRSCard } from '@/lib/spaced-repetition';

/**
 * Updates the Elo ratings and the SM-2 review schedule after one answer.
 * The review schedule needs the time spent; without it only Elo moves.
 * Errors are logged, never thrown.
 */
export async function applyAnswerLearning(
  userId: string,
  questionId: number,
  isCorrect: boolean,
  timeSpentMs?: number,
): Promise<void> {
  try {
    // update_elo_rating is not in the generated types yet (called as a method: rpc uses `this`)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('update_elo_rating', { p_question_id: questionId, p_is_correct: isCorrect });
  } catch (eloErr) {
    console.error('Failed to update Elo ratings:', eloErr);
  }

  if (typeof timeSpentMs !== 'number') return;
  try {
    const quality = getQualityFromResult(isCorrect, timeSpentMs);

    // Fetch existing review card or create a new one
    // question_reviews is not in the generated types yet
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing } = await (supabase as any)
      .from('question_reviews')
      .select('*')
      .eq('user_id', userId)
      .eq('question_id', questionId)
      .maybeSingle();

    const card: SRSCard = existing ? {
      questionId: String(questionId),
      repetitions: existing.repetitions ?? 0,
      easeFactor: existing.ease_factor ?? 2.5,
      intervalDays: existing.interval_days ?? 0,
      nextReviewDate: new Date(existing.next_review_date ?? Date.now()),
    } : {
      questionId: String(questionId),
      repetitions: 0,
      easeFactor: 2.5,
      intervalDays: 0,
      nextReviewDate: new Date(),
    };

    const updated = calculateNextReview(card, quality);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).from('question_reviews').upsert({
      user_id: userId,
      question_id: questionId,
      repetitions: updated.repetitions,
      ease_factor: updated.easeFactor,
      interval_days: updated.intervalDays,
      next_review_date: updated.nextReviewDate.toISOString(),
      last_quality: quality,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,question_id' });
  } catch (e) {
    console.error('SM-2 update failed:', e);
  }
}
