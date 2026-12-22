import { describe, it, expect } from 'vitest';
import { levelForGoal, resolveExamLevel, parseExamLevel } from './examLevel';

describe('levelForGoal', () => {
  it.each([
    ['naturalisation', 'Naturalisation'],
    ['carte_resident', 'CR'],
    ['carte_resident_permanent', 'CR'],
    ['csp', 'CSP'],
    ['ofii', 'CSP'],
    ['unknown', 'CSP'],
    ['something-else', 'CSP'],
    ['', 'CSP'],
    [null, 'CSP'],
    [undefined, 'CSP'],
  ])('%s → %s', (goal, level) => {
    expect(levelForGoal(goal as any)).toBe(level);
  });
});

describe('parseExamLevel', () => {
  it('accepts the three exam levels only', () => {
    expect(parseExamLevel('CSP')).toBe('CSP');
    expect(parseExamLevel('CR')).toBe('CR');
    expect(parseExamLevel('Naturalisation')).toBe('Naturalisation');
    expect(parseExamLevel('naturalisation')).toBeUndefined();
    expect(parseExamLevel('')).toBeUndefined();
    expect(parseExamLevel(null)).toBeUndefined();
  });
});

describe('resolveExamLevel', () => {
  it('link level, then profile goal, then CSP', () => {
    expect(resolveExamLevel('CSP', 'naturalisation')).toBe('CSP');
    expect(resolveExamLevel(undefined, 'naturalisation')).toBe('Naturalisation');
    expect(resolveExamLevel(undefined, null)).toBe('CSP');
  });
});
