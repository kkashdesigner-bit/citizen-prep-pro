import { eq, is } from '../_test/assert.ts';
import { examCancelAt } from '../_shared/pricing.ts';
import { CANCEL_AT_APPLIED, ENDS_WITH_PERIOD, examSyncTarget, examSyncUpdate, needsAppliedMarker, parseExamDate, type SyncSub } from './sync.ts';

const NOW = new Date('2026-12-20T10:00:00Z');
const EXAM = examCancelAt('2027-03-15', NOW)!; // 00:00 Paris on 2027-03-16
const OTHER = examCancelAt('2027-02-01', NOW)!;
const sub = (p: Partial<SyncSub> = {}): SyncSub => ({
  status: 'active', cancel_at: null, cancel_at_period_end: false, current_period_end: 1_800_000_000, ...p,
});

Deno.test('examSyncUpdate: a new exam date sets cancel_at', () => {
  eq(examSyncUpdate(sub(), EXAM, false), { cancel_at: EXAM });
  eq(examSyncUpdate(sub({ cancel_at: OTHER }), EXAM, false), { cancel_at: EXAM }, 'moved date');
  eq(examSyncUpdate(sub({ status: 'trialing' }), EXAM, false), { cancel_at: EXAM }, 'trialing');
  eq(examSyncUpdate(sub({ status: 'past_due' }), EXAM, false), { cancel_at: EXAM }, 'past_due');
});

Deno.test('examSyncUpdate: the same date → null', () => {
  is(examSyncUpdate(sub({ cancel_at: EXAM }), EXAM, false), null);
});

Deno.test('examSyncUpdate: a removed date clears a set cancel_at', () => {
  eq(examSyncUpdate(sub({ cancel_at: EXAM }), null, false), { cancel_at: '' });
});

Deno.test('examSyncUpdate: a past date clears a set cancel_at', () => {
  const past = examSyncTarget('2026-11-02', NOW);
  is(past, null);
  eq(examSyncUpdate(sub({ cancel_at: EXAM }), past, false), { cancel_at: '' });
});

Deno.test('examSyncUpdate: no date and no current cancel_at → null', () => {
  is(examSyncUpdate(sub(), null, false), null);
});

Deno.test('examSyncUpdate: legacy yearly → null', () => {
  is(examSyncUpdate(sub(), EXAM, true), null);
  is(examSyncUpdate(sub({ cancel_at: EXAM }), null, true), null);
});

Deno.test('examSyncUpdate: a subscription without access → null', () => {
  for (const status of ['canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused']) {
    is(examSyncUpdate(sub({ status }), EXAM, false), null, status);
    is(examSyncUpdate(sub({ status, cancel_at: EXAM }), null, false), null, status);
  }
});

Deno.test('examSyncUpdate: a user cancel (cancel_at_period_end) is never touched', () => {
  is(examSyncUpdate(sub({ cancel_at_period_end: true, cancel_at: 1_800_000_000 }), EXAM, false), null);
  is(examSyncUpdate(sub({ cancel_at_period_end: true, cancel_at: 1_800_000_000 }), null, false), null);
});

Deno.test('examSyncUpdate: after an in-period exam date (Stripe shortened the period to it), postponing and clearing both work', () => {
  // Stripe answers an in-period cancel_at by setting current_period_end = cancel_at at once.
  const inPeriod = sub({ cancel_at: OTHER, current_period_end: OTHER });
  // postponing: the new cancel_at lies beyond the shortened period end; Stripe accepts it
  eq(examSyncUpdate(inPeriod, EXAM, false), { cancel_at: EXAM });
  // clearing the date
  eq(examSyncUpdate(inPeriod, null, false), { cancel_at: '' });
  // the same date again → no change
  is(examSyncUpdate(inPeriod, OTHER, false), null);
});

Deno.test('examSyncUpdate: ending with the period is recognised only by cancel_at_period_end or the flag', () => {
  is(examSyncUpdate(sub({ cancel_at: OTHER, current_period_end: OTHER, metadata: { gocivique_ends_with_period: '1' } }), EXAM, false), null);
  is(examSyncUpdate(sub({ cancel_at: OTHER, current_period_end: OTHER, cancel_at_period_end: true }), null, false), null);
});

Deno.test('metadata keys written by stripe-portal are ≤ 40 characters', () => {
  for (const k of [CANCEL_AT_APPLIED, ENDS_WITH_PERIOD]) is(k.length <= 40, true, k);
});

Deno.test('examSyncTarget: future date = examCancelAt; exam today keeps tonight\'s midnight; past/none → null', () => {
  is(examSyncTarget('2027-03-15', NOW), EXAM);
  is(examSyncTarget(null, NOW), null);
  is(examSyncTarget('not-a-date', NOW), null);
  is(examSyncTarget('2026-12-19', NOW), null, 'yesterday');
  // Exam today (Paris): examCancelAt says null, but 00:00 Paris tomorrow is still ahead.
  const today = examSyncTarget('2026-12-20', NOW);
  is(today, Date.UTC(2026, 11, 20, 23, 0, 0) / 1000);
  // 00:30 Paris on the exam day and 23:30 Paris on the exam day still point at the next midnight.
  is(examSyncTarget('2026-12-20', new Date('2026-12-19T23:30:00Z')), Date.UTC(2026, 11, 20, 23) / 1000);
  is(examSyncTarget('2026-12-20', new Date('2026-12-20T22:30:00Z')), Date.UTC(2026, 11, 20, 23) / 1000);
  // Right after that midnight the exam is past.
  is(examSyncTarget('2026-12-20', new Date('2026-12-20T23:00:01Z')), null);
});

Deno.test('examSyncUpdate: the durable gocivique_ends_with_period flag blocks any change', () => {
  const flagged = { metadata: { gocivique_ends_with_period: '1' } };
  is(examSyncUpdate(sub({ cancel_at: EXAM, ...flagged }), OTHER, false), null);
  is(examSyncUpdate(sub({ cancel_at: EXAM, ...flagged }), null, false), null);
  is(examSyncUpdate(sub(flagged), EXAM, false), null);
});

Deno.test('examSyncTarget: Paris-midnight boundary, late evening on the exam day, far future', () => {
  // Winter: 00:00 Paris on 2026-12-21 = 2026-12-20T23:00:00Z.
  const midnight = Date.UTC(2026, 11, 20, 23) / 1000;
  is(examSyncTarget('2026-12-20', new Date('2026-12-20T22:59:59Z')), midnight, '23:59:59 Paris on the exam day');
  is(examSyncTarget('2026-12-20', new Date('2026-12-20T23:00:00Z')), null, 'exactly midnight: no longer ahead');
  is(examSyncTarget('2026-12-21', new Date('2026-12-20T23:00:00Z')), Date.UTC(2026, 11, 21, 23) / 1000, 'just after midnight, the new day is "today"');
  // Summer (CEST, +2h): 00:00 Paris on 2027-07-02 = 2027-07-01T22:00:00Z.
  is(examSyncTarget('2027-07-01', new Date('2027-07-01T21:30:00Z')), Date.UTC(2027, 6, 1, 22) / 1000, 'late evening in summer');
  is(examSyncTarget('2099-12-31', NOW), Date.UTC(2099, 11, 31, 23) / 1000, 'far future');
});

Deno.test('parseExamDate: none / strict date / invalid', () => {
  for (const v of [null, undefined, '', 'unknown']) eq(parseExamDate(v), { kind: 'none' }, String(v));
  eq(parseExamDate('2027-03-15'), { kind: 'date', date: '2027-03-15' });
  eq(parseExamDate('2028-02-29'), { kind: 'date', date: '2028-02-29' });
  for (const v of ['2027-1-5', '2027-02-30', '2027-03-15T00:00:00', ' 2027-03-15', 'tomorrow', 20270315, {}]) {
    eq(parseExamDate(v), { kind: 'invalid' }, JSON.stringify(v));
  }
});

Deno.test('needsAppliedMarker: a pending gocivique_cancel_at without the applied marker', () => {
  is(needsAppliedMarker(sub({ metadata: { gocivique_cancel_at: String(EXAM) } })), true);
  is(needsAppliedMarker(sub({ metadata: { gocivique_cancel_at: String(EXAM), gocivique_cancel_at_applied: '1' } })), false);
  is(needsAppliedMarker(sub({ metadata: {} })), false);
  is(needsAppliedMarker(sub()), false);
});

Deno.test('examSyncUpdate: a live referral push whose month runs past the period end blocks any change', () => {
  // A push cut by an exam cancel_at: trial_end (`to`) is later than the shortened period end.
  const to = 1_802_678_400;
  const pushed = sub({ cancel_at: OTHER, current_period_end: OTHER, metadata: { gc_rp_aaaaaaaa11114111811100000000000: `${OTHER - 100}:${to}:${OTHER - 200}` } });
  is(examSyncUpdate(pushed, EXAM, false), null, 'postpone refused');
  is(examSyncUpdate(pushed, null, false), null, 'clear refused');
  // a push that ends at or before the period end does not block
  const inside = sub({ cancel_at: EXAM, current_period_end: 1_800_000_000, metadata: { gc_rp_x: `1700000000:1800000000:1699999000` } });
  eq(examSyncUpdate(inside, OTHER, false), { cancel_at: OTHER });
});

Deno.test('examSyncUpdate: a tombstone (reverted push) does not block', () => {
  const tomb = sub({ cancel_at: OTHER, current_period_end: OTHER, metadata: { gc_rp_x: `r:${OTHER - 100}:1802678400:${OTHER - 200}` } });
  eq(examSyncUpdate(tomb, EXAM, false), { cancel_at: EXAM });
});
