/**
 * Exam dates are stored as free text. This reads one into the canonical
 * 'yyyy-mm-dd' form, or null when it can't be read as a real calendar date.
 *
 * Accepted:
 * - year first: 2027-03-15, 2027-3-5, 2027/03/15, 2027.03.15
 * - an ISO timestamp: 2027-03-15T10:30:00Z (the date part is kept)
 * - day first (French order): 15/03/2027, 5/3/2027, 15-03-2027, 15.03.2027
 * Anything else (month names, month and year only, empty text, impossible
 * dates such as 31/02) is treated as no date.
 */
export function normalizeExamDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;

  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})T/.exec(value);
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value);
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (yearFirst) [y, m, d] = [Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3])];
  else if (dayFirst) [y, m, d] = [Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1])];
  else return null;

  if (y < 1900 || y > 2100) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
