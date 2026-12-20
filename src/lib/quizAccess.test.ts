import { describe, it, expect } from 'vitest';
import { decideQuizAccess, type QuizAccessInput } from './quizAccess';

const C1 = '11111111-1111-1111-1111-111111111111';
const C2 = '22222222-2222-2222-2222-222222222222';
const classes = [
  { id: C1, class_number: 1 },
  { id: C2, class_number: 2 },
];

const base = (over: Partial<QuizAccessInput>): QuizAccessInput => ({
  tier: 'free',
  mode: 'exam',
  examsTakenToday: 0,
  classes,
  progress: {},
  ...over,
});

const allowed = (i: Partial<QuizAccessInput>) => decideQuizAccess(base(i)).status === 'allowed';
const denial = (i: Partial<QuizAccessInput>) => {
  const d = decideQuizAccess(base(i));
  return d.status === 'denied' ? { tier: d.requiredTier, context: d.context } : null;
};

describe('decideQuizAccess — premium-only features', () => {
  const premiumOnly: Partial<QuizAccessInput>[] = [
    { mode: 'study' },
    { mode: 'training', category: 'Rights and duties' },
    { mode: 'exam', category: 'Rights and duties' },
    { mode: 'training', subcategory: 'DDHC' },
    { mode: 'training', hard: true },
    { mode: 'training', adaptive: true },
    { mode: 'revision', category: 'Rights and duties' },
  ];

  it.each(premiumOnly)('standard is sent to the premium gate for %o', (i) => {
    expect(denial({ tier: 'standard', ...i })).toEqual({ tier: 'premium', context: 'category_training' });
  });

  it.each(premiumOnly)('free is denied for %o', (i) => {
    expect(allowed({ tier: 'free', ...i })).toBe(false);
  });

  it.each(premiumOnly)('premium and lifetime are allowed for %o', (i) => {
    expect(allowed({ tier: 'premium', ...i })).toBe(true);
    expect(allowed({ tier: 'lifetime', ...i })).toBe(true);
  });
});

describe('decideQuizAccess — free tier', () => {
  it('one full exam per day', () => {
    expect(allowed({ mode: 'exam', examsTakenToday: 0 })).toBe(true);
    expect(denial({ mode: 'exam', examsTakenToday: 1 })).toEqual({ tier: 'standard', context: 'exam_limit' });
  });

  it('demo is always open (including logged-out visitors, who count as free)', () => {
    expect(allowed({ mode: 'demo', examsTakenToday: 5 })).toBe(true);
  });

  it('training and plain revision need Standard', () => {
    expect(denial({ mode: 'training' })).toEqual({ tier: 'standard', context: 'exam_limit' });
    expect(denial({ mode: 'revision' })).toEqual({ tier: 'standard', context: 'revision' });
  });

  it('Parcours classes follow the class rule, whatever the mode', () => {
    expect(allowed({ mode: 'training', classId: C1 })).toBe(true);
    expect(denial({ mode: 'training', classId: C2 })).toEqual({ tier: 'standard', context: 'classes' });
    expect(denial({ mode: 'demo', classId: C2 })).toEqual({ tier: 'standard', context: 'classes' });
    expect(allowed({ mode: 'training', classId: C2, progress: { [C1]: { status: 'completed', score: 80 } } })).toBe(true);
  });

  it('a class exam still counts toward the daily exam', () => {
    expect(denial({ mode: 'exam', classId: C1, examsTakenToday: 1 })).toEqual({ tier: 'standard', context: 'exam_limit' });
  });
});

describe('decideQuizAccess — standard tier', () => {
  it('exam, training and plain revision are open', () => {
    expect(allowed({ tier: 'standard', mode: 'exam', examsTakenToday: 9 })).toBe(true);
    expect(allowed({ tier: 'standard', mode: 'training' })).toBe(true);
    expect(allowed({ tier: 'standard', mode: 'revision' })).toBe(true);
  });

  it('a class that does not exist is denied (Premium gate: the Standard one hides for Standard users)', () => {
    expect(denial({ tier: 'standard', mode: 'training', classId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' })).toEqual({ tier: 'premium', context: 'classes' });
    expect(allowed({ tier: 'standard', mode: 'training', classId: '480' })).toBe(false);
  });

  it('a known class is open (quiz order not enforced for Standard, unchanged)', () => {
    expect(allowed({ tier: 'standard', mode: 'training', classId: C2 })).toBe(true);
  });
});
