import { describe, it, expect } from 'vitest';
import { normalizeExamDate } from './examDateParse';

describe('normalizeExamDate', () => {
  it.each([
    ['2027-03-15', '2027-03-15'],
    ['2027-3-5', '2027-03-05'],
    ['2027/03/15', '2027-03-15'],
    ['2027-03-15T00:00:00Z', '2027-03-15'],
    ['2027-03-15T10:30:00+01:00', '2027-03-15'],
    ['15/03/2027', '2027-03-15'],
    ['5/3/2027', '2027-03-05'],
    ['15-03-2027', '2027-03-15'],
    ['15.03.2027', '2027-03-15'],
    ['  2027-03-15  ', '2027-03-15'],
  ])('reads %j as %s', (raw, iso) => {
    expect(normalizeExamDate(raw)).toBe(iso);
  });

  it.each([
    [''], ['   '], ['mars 2027'], ['March 15, 2027'], ['15 mars 2027'], ['2027'], ['03/2027'],
    ['2027-02-31'], ['31/02/2027'], ['2027-13-01'], ['00/01/2027'], ['1850-01-01'], ['abc'],
    [null], [undefined], [42], [{}],
  ])('treats %j as no date', (raw) => {
    expect(normalizeExamDate(raw as unknown)).toBeNull();
  });
});
