import { describe, it, expect } from 'vitest';
import { isClassUnlocked, isClassIdUnlocked, FREE_CLASS_LIMIT, PASS_SCORE } from './classAccess';

const classes = Array.from({ length: 10 }, (_, i) => ({
  id: `00000000-0000-0000-0000-00000000000${i}`,
  class_number: i + 1,
}));
const byNum = (n: number) => classes[n - 1];
const done = (score: number) => ({ status: 'completed', score });

describe('isClassUnlocked', () => {
  it('opens every class for premium and lifetime', () => {
    expect(isClassUnlocked('premium', byNum(10), classes, {})).toBe(true);
    expect(isClassUnlocked('lifetime', byNum(7), classes, {})).toBe(true);
  });

  it('free: class 1 is always open', () => {
    expect(isClassUnlocked('free', byNum(1), classes, {})).toBe(true);
  });

  it('free: next class needs previous completed with a passing score', () => {
    expect(isClassUnlocked('free', byNum(2), classes, {})).toBe(false);
    expect(isClassUnlocked('free', byNum(2), classes, { [byNum(1).id]: done(PASS_SCORE - 1) })).toBe(false);
    expect(isClassUnlocked('free', byNum(2), classes, { [byNum(1).id]: { status: 'in_progress', score: 90 } })).toBe(false);
    expect(isClassUnlocked('free', byNum(2), classes, { [byNum(1).id]: done(PASS_SCORE) })).toBe(true);
  });

  it(`free: nothing above class ${FREE_CLASS_LIMIT}, even when the previous is passed`, () => {
    const allPassed = Object.fromEntries(classes.map(c => [c.id, done(100)]));
    expect(isClassUnlocked('free', byNum(FREE_CLASS_LIMIT), classes, allPassed)).toBe(true);
    expect(isClassUnlocked('free', byNum(FREE_CLASS_LIMIT + 1), classes, allPassed)).toBe(false);
  });

  it('standard: sequential with no class limit; score threshold overridable', () => {
    const p = { [byNum(7).id]: done(40) };
    expect(isClassUnlocked('standard', byNum(8), classes, p)).toBe(false);
    expect(isClassUnlocked('standard', byNum(8), classes, p, { standardMinPrevScore: 0 })).toBe(true);
    expect(isClassUnlocked('standard', byNum(8), classes, { [byNum(7).id]: done(80) })).toBe(true);
  });
});

describe('isClassIdUnlocked (quiz ?classId= gate)', () => {
  it('free + first class id → allowed', () => {
    expect(isClassIdUnlocked('free', byNum(1).id, classes, {})).toBe(true);
  });

  it('free + any other class id → denied (locked, beyond limit, unknown, non-UUID)', () => {
    expect(isClassIdUnlocked('free', byNum(2).id, classes, {})).toBe(false);
    expect(isClassIdUnlocked('free', byNum(9).id, classes, {})).toBe(false);
    expect(isClassIdUnlocked('free', 'ffffffff-ffff-ffff-ffff-ffffffffffff', classes, {})).toBe(false);
    expect(isClassIdUnlocked('free', '480', classes, {})).toBe(false);
    expect(isClassIdUnlocked('free', '', classes, {})).toBe(false);
  });

  it('premium/lifetime unchanged: any id allowed', () => {
    expect(isClassIdUnlocked('premium', 'anything', classes, {})).toBe(true);
    expect(isClassIdUnlocked('lifetime', byNum(9).id, classes, {})).toBe(true);
  });
});

describe('decideClassPageAccess (class detail page)', () => {
  it('premium/lifetime: any id, even unknown', async () => {
    const { decideClassPageAccess } = await import('./classAccess');
    expect(decideClassPageAccess('premium', 'nope', classes, {}).status).toBe('allowed');
    expect(decideClassPageAccess('lifetime', byNum(9).id, classes, {}).status).toBe('allowed');
  });

  it('free: class 1 open; class 2 needs class 1 passed; class 5+ never', async () => {
    const { decideClassPageAccess } = await import('./classAccess');
    expect(decideClassPageAccess('free', byNum(1).id, classes, {}).status).toBe('allowed');
    expect(decideClassPageAccess('free', byNum(2).id, classes, {})).toMatchObject({ status: 'denied', reason: 'finish_previous' });
    const allPassed = Object.fromEntries(classes.map(c => [c.id, done(100)]));
    expect(decideClassPageAccess('free', byNum(5).id, classes, allPassed)).toMatchObject({ status: 'denied', reason: 'beyond_free' });
  });

  it('standard: previous class completed, no minimum score (page rule kept)', async () => {
    const { decideClassPageAccess } = await import('./classAccess');
    expect(decideClassPageAccess('standard', byNum(8).id, classes, {})).toMatchObject({ status: 'denied', reason: 'finish_previous' });
    expect(decideClassPageAccess('standard', byNum(8).id, classes, { [byNum(7).id]: done(10) }).status).toBe('allowed');
  });

  it('free/standard: an id outside the user path is denied', async () => {
    const { decideClassPageAccess } = await import('./classAccess');
    expect(decideClassPageAccess('free', 'ffffffff-ffff-ffff-ffff-ffffffffffff', classes, {})).toMatchObject({ status: 'denied', reason: 'unknown' });
    expect(decideClassPageAccess('standard', '480', classes, {})).toMatchObject({ status: 'denied', reason: 'unknown' });
  });
});
