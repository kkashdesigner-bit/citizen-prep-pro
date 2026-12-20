/** Offers a card can recommend (the three cards of PricingGrid). */
export type RecommendedOffer = 'monthly' | 'pass_3m' | 'pass_exam';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Fewer days than this: the monthly plan is enough. */
const MONTHLY_UNDER_DAYS = 35;
/** Up to this many days: the 3-month pass covers it. */
const PASS_3M_UP_TO_DAYS = 84;

const parisDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Today's calendar day in Paris, as a UTC-midnight timestamp. */
function parisTodayUtc(today: Date): number {
  const parts = Object.fromEntries(parisDay.formatToParts(today).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
}

/** 'yyyy-mm-dd' as a UTC-midnight timestamp, or null when it is not a real date. */
function parseDay(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const ts = Date.UTC(y, mo, d);
  const back = new Date(ts);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== d) return null;
  return ts;
}

/**
 * Whole calendar days from today to the exam, both read as Europe/Paris
 * days. Null when the date is missing or not a real 'yyyy-mm-dd' date.
 */
export function daysUntilExam(examDate: string | null, today: Date): number | null {
  if (!examDate) return null;
  const exam = parseDay(examDate);
  if (exam === null) return null;
  return Math.round((exam - parisTodayUtc(today)) / DAY_MS);
}

/**
 * The offer that fits the time left before the exam:
 * under 35 days → monthly, 35–84 days → 3-month pass, more → pass until the
 * exam. No date, a bad one or a past one → the 3-month pass.
 */
export function recommendedOffer(examDate: string | null, today: Date): RecommendedOffer {
  const days = daysUntilExam(examDate, today);
  if (days === null || days < 0) return 'pass_3m';
  if (days < MONTHLY_UNDER_DAYS) return 'monthly';
  if (days <= PASS_3M_UP_TO_DAYS) return 'pass_3m';
  return 'pass_exam';
}
