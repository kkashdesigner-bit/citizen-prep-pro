import { describe, it, expect, vi, beforeEach } from 'vitest';

let reply: { status: number; body: any } = { status: 200, body: {} };
const fetchMock = vi.fn(async (_url: string, init: any) => ({
  status: reply.status, ok: reply.status < 400, json: async () => reply.body, _init: init,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

import * as billing from './billing';
import { openPortal, getBillingStatus, cancelSubscription, formatPeriodEnd } from './billing';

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
