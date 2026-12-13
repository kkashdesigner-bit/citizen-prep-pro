import { describe, test, expect } from 'vitest';
import { selectQuestionsByDistribution } from './quizDistribution';
import type { Question } from './types';

/** Build a minimal Question fixture; only the fields the selector reads matter. */
function makeQuestion(id: number, category: string): Question {
  return {
    id,
    category,
    subcategory: null,
    level: null,
    question_text: `Q${id}`,
    option_a: 'a',
    option_b: 'b',
    option_c: 'c',
    option_d: 'd',
    correct_answer: 'a',
    explanation: null,
    language: 'fr',
    question_translated: null,
    option_a_translated: null,
    option_b_translated: null,
    option_c_translated: null,
    option_d_translated: null,
  };
}

/** 100 questions, alternating between two categories. */
const pool: Question[] = Array.from({ length: 100 }, (_, i) =>
  makeQuestion(i + 1, i % 2 === 0 ? 'histoire' : 'valeurs'),
);

describe('selectQuestionsByDistribution', () => {
  test('defaults to 40 questions', () => {
    const result = selectQuestionsByDistribution(pool);
    expect(result).toHaveLength(40);
  });

  test('respects a custom count', () => {
    const result = selectQuestionsByDistribution(pool, [], { count: 10 });
    expect(result).toHaveLength(10);
  });

  test('never returns an excluded question', () => {
    const excludeIds = pool.map((q) => q.id).slice(0, 80); // exclude 80, leaving 20
    const result = selectQuestionsByDistribution(pool, excludeIds, { count: 40 });
    const resultIds = result.map((q) => q.id);
    expect(result).toHaveLength(20); // only 20 remain after exclusion
    for (const id of excludeIds) {
      expect(resultIds).not.toContain(id);
    }
  });

  test('filters by category', () => {
    const result = selectQuestionsByDistribution(pool, [], { category: 'valeurs', count: 100 });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((q) => q.category === 'valeurs')).toBe(true);
  });

  test('returns no duplicate questions', () => {
    const result = selectQuestionsByDistribution(pool, [], { count: 40 });
    const ids = result.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Edge case: requesting more than the pool holds returns the whole (filtered) pool, not padding.
  test('caps at pool size when count exceeds available questions', () => {
    const small = pool.slice(0, 5);
    const result = selectQuestionsByDistribution(small, [], { count: 40 });
    expect(result).toHaveLength(5);
    expect(new Set(result.map((q) => q.id)).size).toBe(5);
  });
});
