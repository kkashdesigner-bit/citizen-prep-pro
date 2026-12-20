import { describe, it, expect } from 'vitest';
import { demoQuestionCount, DEMO_QUESTIONS_PER_EXAM } from './demoQuestions';

describe('demoQuestionCount', () => {
  it('full demo: 20', () => expect(demoQuestionCount({})).toBe(DEMO_QUESTIONS_PER_EXAM));
  it('mini test (?mini=1): 5', () => expect(demoQuestionCount({ isMiniQuiz: true })).toBe(5));
  it('?limit= is honoured, capped at the full demo size', () => {
    expect(demoQuestionCount({ questionLimit: 10 })).toBe(10);
    expect(demoQuestionCount({ questionLimit: 500 })).toBe(DEMO_QUESTIONS_PER_EXAM);
  });
  it('mini wins over limit', () => expect(demoQuestionCount({ isMiniQuiz: true, questionLimit: 10 })).toBe(5));
});
