import { describe, it, expect } from 'vitest';
import { recommendedOffer, daysUntilExam } from './recommend';

// Noon in Paris on 2027-01-10 (UTC+1 in winter).
const TODAY = new Date('2027-01-10T11:00:00Z');
const plus = (days: number) => {
  const d = new Date(Date.UTC(2027, 0, 10 + days));
  return d.toISOString().slice(0, 10);
};

describe('recommendedOffer', () => {
  it('34 days → monthly', () => {
    expect(recommendedOffer(plus(34), TODAY)).toBe('monthly');
  });
  it('35 days → pass_3m', () => {
    expect(recommendedOffer(plus(35), TODAY)).toBe('pass_3m');
  });
  it('200 days → pass_3m', () => {
    expect(recommendedOffer(plus(200), TODAY)).toBe('pass_3m');
  });
  it('today itself (0 days) → monthly', () => {
    expect(recommendedOffer(plus(0), TODAY)).toBe('monthly');
  });
  it('no date → pass_3m', () => {
    expect(recommendedOffer(null, TODAY)).toBe('pass_3m');
  });
  it('unparseable date → pass_3m', () => {
    expect(recommendedOffer('not-a-date', TODAY)).toBe('pass_3m');
    expect(recommendedOffer('2027-02-31', TODAY)).toBe('pass_3m');
  });
  it('past date (yesterday) → pass_3m', () => {
    expect(recommendedOffer(plus(-1), TODAY)).toBe('pass_3m');
  });
  it('Paris midnight: a UTC instant already on the next day in Paris counts from that day', () => {
    // 2027-01-10 23:30 UTC = 2027-01-11 00:30 in Paris.
    const lateUtc = new Date('2027-01-10T23:30:00Z');
    // 2027-02-15 is 35 days after 2027-01-11 but 36 after 2027-01-10 (UTC day).
    expect(daysUntilExam('2027-02-15', lateUtc)).toBe(35);
    // 2027-02-14 is 34 days from the Paris day → monthly (UTC day would say 35 → pass_3m).
    expect(recommendedOffer('2027-02-14', lateUtc)).toBe('monthly');
  });
  it('Paris midnight in summer (UTC+2)', () => {
    // 2027-07-01 22:30 UTC = 2027-07-02 00:30 in Paris.
    expect(daysUntilExam('2027-07-02', new Date('2027-07-01T22:30:00Z'))).toBe(0);
  });
});

describe('recommendedOffer: stored dates in other formats', () => {
  const today = new Date('2027-01-10T11:00:00Z');
  it('day-first and short forms are read', () => {
    expect(recommendedOffer('30/01/2027', today)).toBe('monthly');
    expect(recommendedOffer('2027-1-30', today)).toBe('monthly');
    expect(daysUntilExam('30/01/2027', today)).toBe(20);
  });
  it('unreadable values count as no date', () => {
    for (const raw of ['mars 2027', '', '2027-02-31']) {
      expect(daysUntilExam(raw, today)).toBeNull();
      expect(recommendedOffer(raw, today)).toBe('pass_3m');
    }
  });
});
