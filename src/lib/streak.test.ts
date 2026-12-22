import { describe, it, expect } from 'vitest';
import { dailyStreak, localDayKey } from './streak';

// Local wall-clock time in the test's time zone (run with TZ=Europe/Paris and TZ=UTC).
const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
const iso = (y: number, m: number, d: number, h = 12, min = 0) => local(y, m, d, h, min).toISOString();
const isParis = Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Paris';

describe('test time zone', () => {
  // Local-day tests only tell local days from UTC days away from UTC, so the suite
  // runs in Europe/Paris unless a TZ is given (e.g. TZ=UTC npx vitest run).
  it('runs in the given TZ, or Europe/Paris by default', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(process.env.TZ || 'Europe/Paris');
  });
});

describe('localDayKey', () => {
  it('uses the local calendar day', () => {
    expect(localDayKey(local(2026, 12, 22, 0, 30))).toBe('2026-12-22');
    expect(localDayKey(local(2026, 12, 21, 23, 59))).toBe('2026-12-21');
  });
});

describe('dailyStreak', () => {
  const now = local(2026, 12, 22, 11);

  it('today and yesterday → 2', () => {
    expect(dailyStreak([iso(2026, 12, 22, 9), iso(2026, 12, 21, 9)], now)).toBe(2);
  });

  it('activity at 00:30 counts for that local day', () => {
    expect(dailyStreak([iso(2026, 12, 22, 0, 30), iso(2026, 12, 21, 0, 30)], now)).toBe(2);
  });

  it('activity at 23:30 counts for that local day, not the next one', () => {
    expect(dailyStreak([iso(2026, 12, 21, 23, 30)], local(2026, 12, 22, 0, 10))).toBe(1);
    expect(dailyStreak([iso(2026, 12, 20, 23, 30), iso(2026, 12, 22, 0, 5)], local(2026, 12, 22, 0, 10))).toBe(1);
  });

  it('nothing yet today keeps the streak that ended yesterday', () => {
    expect(dailyStreak([iso(2026, 12, 21), iso(2026, 12, 20), iso(2026, 12, 19)], now)).toBe(3);
  });

  it('a missed day ends the streak', () => {
    expect(dailyStreak([iso(2026, 12, 22), iso(2026, 12, 20)], now)).toBe(1);
    expect(dailyStreak([iso(2026, 12, 20)], now)).toBe(0);
    expect(dailyStreak([], now)).toBe(0);
  });

  it('several entries on one day count once; order and bad values do not matter', () => {
    expect(dailyStreak([iso(2026, 12, 21, 8), null, iso(2026, 12, 22, 7), 'garbage', iso(2026, 12, 22, 9), undefined], now)).toBe(2);
  });

  it('a date without a time is that calendar day', () => {
    expect(dailyStreak(['2026-12-22', '2026-12-21'], now)).toBe(2);
  });

  it('the autumn clock change does not break a streak', () => {
    // Sunday 25 October 2026: clocks go back in France
    const days = [iso(2026, 10, 23, 23, 30), iso(2026, 10, 24, 0, 30), iso(2026, 10, 25, 0, 30), iso(2026, 10, 25, 23, 30), iso(2026, 10, 26, 8)];
    expect(dailyStreak(days, local(2026, 10, 26, 10))).toBe(4);
    expect(dailyStreak(days.slice(0, 4), local(2026, 10, 26, 10))).toBe(3);
  });

  it('the spring clock change does not break a streak', () => {
    // Sunday 29 March 2026: clocks go forward in France
    const days = [iso(2026, 3, 28, 0, 30), iso(2026, 3, 29, 3, 30), iso(2026, 3, 30, 0, 30)];
    expect(dailyStreak(days, local(2026, 3, 30, 22))).toBe(3);
  });

  it.runIf(isParis)('Paris: 23:30 UTC on the 21st is 00:30 on the 22nd', () => {
    const at = new Date('2026-12-22T10:00:00Z');
    expect(dailyStreak(['2026-12-21T23:30:00.000Z', '2026-12-21T09:00:00+00:00'], at)).toBe(2);
    expect(dailyStreak(['2026-12-21T23:30:00.000Z'], new Date('2026-12-21T23:45:00Z'))).toBe(1);
  });
});
