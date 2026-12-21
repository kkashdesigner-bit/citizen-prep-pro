// sync.ts — pure rules for keeping a monthly subscription's cancel_at on the
// user's exam date (action sync_exam_date). No network, no Deno APIs:
// unit-tested by sync.test.ts.
//
// Which cancel_at is ours? We never store who set cancel_at, so a subscription
// is treated as "ending for another reason" — and never touched — when:
//   - cancel_at_period_end is true (Settings "cancel" and the Stripe portal set it), or
//   - metadata gocivique_ends_with_period is '1' (durable flag set by stripe-portal's
//     cancel and by stripe-webhook when a pass purchase ends the monthly), or
//   - a live referral push runs past the current period end (see pushedPastPeriodEnd).
// Every path that ends a subscription with its period sets one of these two.
// Every other cancel_at on a running monthly is an exam-date cancel_at
// (set at checkout via gocivique_cancel_at, or by this action) and may be
// moved or cleared.
//
// cancel_at == current_period_end is NOT a sign of "ends with its period": Stripe
// answers any cancel_at inside the current period by shortening current_period_end
// to cancel_at at once, so an in-period exam date always looks like that. Moving
// such a cancel_at later sets it beyond the shortened period end, which Stripe
// accepts; clearing it removes it. Either way Stripe does not lengthen the shortened
// period again: the next period (and its invoice) starts at the shortened end.

import { examCancelAt } from '../_shared/pricing.ts';

/** Same marker as stripe-webhook's CANCEL_AT_APPLIED: the webhook never re-applies gocivique_cancel_at. */
export const CANCEL_AT_APPLIED = 'gocivique_cancel_at_applied';
/** Same flag as stripe-webhook's ENDS_WITH_PERIOD. */
export const ENDS_WITH_PERIOD = 'gocivique_ends_with_period';

const RUNNING = new Set(['active', 'trialing', 'past_due']);

export interface SyncSub {
  status: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  current_period_end: number | null;
  metadata?: Record<string, string>;
}

/** True when the sync must leave this subscription alone, whatever the exam date. */
export function syncBlocked(sub: SyncSub, isLegacyYearly: boolean): boolean {
  if (!RUNNING.has(sub.status)) return true;
  if (isLegacyYearly) return true;
  if (sub.cancel_at_period_end) return true;
  if (sub.metadata?.[ENDS_WITH_PERIOD] === '1') return true;
  return pushedPastPeriodEnd(sub);
}

/**
 * True when a live referral push (stripe-webhook's `gc_rp_<referral>` marker,
 * '<from>:<to>:<at>'; a reverted push's 'r:…' tombstone does not count) runs past the
 * current period end: an exam cancel_at cut the free month. Moving or clearing cancel_at
 * then would start the next paid period inside that free month, so the sync leaves the
 * subscription alone (held while the exam-date model is reviewed).
 */
function pushedPastPeriodEnd(sub: SyncSub): boolean {
  if (sub.current_period_end === null) return false;
  for (const [k, v] of Object.entries(sub.metadata ?? {})) {
    if (!k.startsWith('gc_rp_')) continue;
    const m = /^(\d+):(\d+):(\d+)$/.exec(v);
    if (m && Number(m[2]) > sub.current_period_end) return true;
  }
  return false;
}

/**
 * The Stripe update that puts `sub` on the exam date, or null for no change.
 * examCancelAtValue: unix seconds to end on (see examSyncTarget), null = no future exam.
 * Returns { cancel_at: '' } to clear an existing cancel_at.
 */
export function examSyncUpdate(
  sub: SyncSub,
  examCancelAtValue: number | null,
  isLegacyYearly: boolean,
): { cancel_at: number | '' } | null {
  if (syncBlocked(sub, isLegacyYearly)) return null;
  if (examCancelAtValue !== null) return examCancelAtValue === sub.cancel_at ? null : { cancel_at: examCancelAtValue };
  return sub.cancel_at !== null ? { cancel_at: '' } : null;
}

/**
 * True when a checkout-time gocivique_cancel_at is still waiting for the webhook
 * (no applied marker): the sync then writes the marker even without a cancel_at
 * change, so the webhook can't apply that older date later.
 */
export function needsAppliedMarker(sub: SyncSub): boolean {
  return sub.metadata?.gocivique_cancel_at !== undefined && sub.metadata?.[CANCEL_AT_APPLIED] !== '1';
}

export type ParsedExamDate = { kind: 'none' } | { kind: 'date'; date: string } | { kind: 'invalid' };

/**
 * user_profile.exam_date as stored: null / '' / 'unknown' = no date;
 * a strict 'YYYY-MM-DD' real calendar date = a date; anything else = invalid.
 */
export function parseExamDate(raw: unknown): ParsedExamDate {
  if (raw === null || raw === undefined || raw === '' || raw === 'unknown') return { kind: 'none' };
  if (typeof raw !== 'string') return { kind: 'invalid' };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return { kind: 'invalid' };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return { kind: 'invalid' };
  return { kind: 'date', date: raw };
}

const TWO_DAYS_MS = 2 * 86_400_000;

/**
 * 00:00 Europe/Paris the day after examDate, while that instant is still ahead of now;
 * else null (no, invalid or past date). Unlike examCancelAt (which is for new
 * checkouts), an exam TODAY still yields tonight's midnight, so a sync on the
 * exam day keeps the subscription's end instead of clearing it.
 */
export function examSyncTarget(examDate: string | null, now: Date): number | null {
  const v = examCancelAt(examDate, now);
  if (v !== null) return v;
  // Evaluated two days earlier, "today" counts as future; keep the result only if still ahead.
  const w = examCancelAt(examDate, new Date(now.getTime() - TWO_DAYS_MS));
  return w !== null && w > now.getTime() / 1000 ? w : null;
}
