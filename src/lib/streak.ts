/** Calendar day (YYYY-MM-DD) of a date in the user's local time zone. */
export function localDayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Local calendar day of a stored timestamp; a bare YYYY-MM-DD is taken as that day. */
function dayOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : localDayKey(d);
}

/**
 * Number of consecutive local calendar days with activity, ending today, or
 * yesterday when there is no activity yet today.
 */
export function dailyStreak(timestamps: readonly unknown[], now: Date = new Date()): number {
  const days = new Set(timestamps.map(dayOf).filter((d): d is string => d !== null));
  if (days.size === 0) return 0;

  // Step back one calendar day at a time from local noon, which stays on the
  // right day across clock changes.
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!days.has(localDayKey(cursor))) cursor.setDate(cursor.getDate() - 1);

  let streak = 0;
  while (days.has(localDayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
