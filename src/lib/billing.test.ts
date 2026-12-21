import { describe, it, expect, vi, beforeEach } from 'vitest';

let reply: { status: number; body: any } = { status: 200, body: {} };
const fetchMock = vi.fn(async (_url: string, init: any) => ({
  status: reply.status, ok: reply.status < 400, json: async () => reply.body, _init: init,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

import * as billing from './billing';
import { openPortal, getBillingStatus, cancelSubscription, formatPeriodEnd, scheduledEnd, activeTrialEnd } from './billing';

describe('billing (stripe-portal)', () => {
  beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); });

  it('has no change_plan client (plan changes are disabled server-side)', () => {
    expect('changePlan' in billing).toBe(false);
  });

  it('portal: url, or no_customer for people who never paid', async () => {
    reply = { status: 200, body: { url: 'https://billing.stripe.test/x' } };
    expect(await openPortal('https://www.gocivique.fr/settings')).toEqual({ ok: true, url: 'https://billing.stripe.test/x' });
    reply = { status: 404, body: { code: 'no_customer' } };
    expect(await openPortal('x')).toEqual({ ok: false, code: 'no_customer' });
  });

  it('status reads the optional cancel_at (null when absent)', async () => {
    reply = { status: 200, body: { active: true, cancel_at_period_end: false, current_period_end: 1798761600, cancel_at: 1790000000 } };
    expect(await getBillingStatus()).toMatchObject({ cancel_at: 1790000000 });
    reply = { status: 200, body: { active: true, cancel_at_period_end: false, current_period_end: 1798761600 } };
    expect(await getBillingStatus()).toMatchObject({ cancel_at: null });
  });

  it('activeTrialEnd: a trial is shown only while its end date is still ahead', () => {
    const now = 1_790_000_000_000; // ms
    const base = { active: true, tier: null, cancel_at_period_end: false, current_period_end: 1798761600, cancel_at: null };
    expect(activeTrialEnd({ ...base, status: 'trialing', trial_end: 1_790_500_000 }, now)).toBe(1_790_500_000);
    // trialing status but no trial date, or a date already past: paid and active, no trial shown
    expect(activeTrialEnd({ ...base, status: 'trialing', trial_end: null }, now)).toBeNull();
    expect(activeTrialEnd({ ...base, status: 'trialing', trial_end: 1_789_000_000 }, now)).toBeNull();
    expect(activeTrialEnd({ ...base, status: 'active', trial_end: 1_790_500_000 }, now)).toBeNull();
    expect(activeTrialEnd(null, now)).toBeNull();
  });

  it('scheduledEnd: a set stop date ends the plan like a pending cancellation', () => {
    const base = { active: true, status: 'active', tier: null, trial_end: null, current_period_end: 1798761600 };
    expect(scheduledEnd({ ...base, cancel_at_period_end: false, cancel_at: null })).toEqual({ ending: false, date: 1798761600 });
    expect(scheduledEnd({ ...base, cancel_at_period_end: true, cancel_at: null })).toEqual({ ending: true, date: 1798761600 });
    expect(scheduledEnd({ ...base, cancel_at_period_end: false, cancel_at: 1790000000 })).toEqual({ ending: true, date: 1790000000 });
    expect(scheduledEnd(null)).toEqual({ ending: false, date: null });
  });

  it('status and cancel pass the server fields through', async () => {
    reply = { status: 200, body: { active: true, status: 'trialing', tier: 'standard', cancel_at_period_end: false, current_period_end: 1798761600, trial_end: 1798500000 } };
    expect(await getBillingStatus()).toMatchObject({ active: true, status: 'trialing', trial_end: 1798500000 });
    reply = { status: 200, body: { cancel_at_period_end: true, current_period_end: 1798761600 } };
    expect(await cancelSubscription()).toEqual({ ok: true, cancel_at_period_end: true, current_period_end: 1798761600 });
  });

  it('formatPeriodEnd takes Unix seconds or null', () => {
    expect(formatPeriodEnd(1798761600, 'fr')).toMatch(/2027/);
    expect(formatPeriodEnd(null, 'fr')).toBeNull();
  });
});
