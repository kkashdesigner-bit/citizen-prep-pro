/** Questions in the anonymous demo exam (served from the bundled CSV/TSV). */
export const DEMO_QUESTIONS_PER_EXAM = 20;
/** The landing "mini test" (?mini=1). */
export const MINI_QUIZ_QUESTIONS = 5;

/** How many demo questions to serve: mini=1 → 5; ?limit=N honoured (≤ 20). */
export function demoQuestionCount(opts: { isMiniQuiz?: boolean; questionLimit?: number }): number {
  if (opts.isMiniQuiz) return MINI_QUIZ_QUESTIONS;
  const n = opts.questionLimit;
  if (typeof n === 'number' && Number.isFinite(n) && n > 0) return Math.min(Math.floor(n), DEMO_QUESTIONS_PER_EXAM);
  return DEMO_QUESTIONS_PER_EXAM;
}
