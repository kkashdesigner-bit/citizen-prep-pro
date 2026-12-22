import type { ExamLevel } from '@/lib/types';

const EXAM_LEVELS: readonly ExamLevel[] = ['CSP', 'CR', 'Naturalisation'];

/** Exam level for a profile goal (user_profile.goal_type). Unknown or missing goals → CSP. */
const GOAL_LEVELS: Record<string, ExamLevel> = {
  naturalisation: 'Naturalisation',
  carte_resident: 'CR',
  carte_resident_permanent: 'CR',
  csp: 'CSP',
  ofii: 'CSP',
};

export function levelForGoal(goal: string | null | undefined): ExamLevel {
  return (goal && GOAL_LEVELS[goal]) || 'CSP';
}

/** A level given in a link (?level=…), or undefined when absent or not a known level. */
export function parseExamLevel(value: string | null | undefined): ExamLevel | undefined {
  return EXAM_LEVELS.includes(value as ExamLevel) ? (value as ExamLevel) : undefined;
}

/** Level used for a quiz: the link's level, then the profile goal, then CSP. */
export function resolveExamLevel(linkLevel: ExamLevel | undefined, goal: string | null | undefined): ExamLevel {
  return linkLevel ?? levelForGoal(goal);
}
