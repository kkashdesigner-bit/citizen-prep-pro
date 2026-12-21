import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

let sub: any;
let status: any;
const statusMock = vi.fn(async () => status);

vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));
vi.mock('@/lib/billing', () => ({ getBillingStatus: () => statusMock() }));

import { useAccessKind } from './useAccessKind';

const UNTIL = new Date('2027-03-01T00:00:00Z');
const paid = (extra: any = {}) => ({
  level: 'complet', accessUntil: UNTIL, isLifetime: false, accessSource: undefined, loading: false, ...extra,
});
const st = (extra: any = {}) => ({
  active: false, status: null, tier: null, cancel_at_period_end: false, current_period_end: null, trial_end: null, ...extra,
});

describe('useAccessKind', () => {
  beforeEach(() => { statusMock.mockClear(); status = null; });

  describe('from get_my_access source', () => {
    it.each([
      ['subscription', 'monthly'],
      ['pass', 'pass'],
      ['lifetime', 'lifetime'],
    ] as const)('source %s → %s, no stripe-portal call without billing', async (source, kind) => {
      sub = paid({ accessSource: source, isLifetime: source === 'lifetime', accessUntil: source === 'lifetime' ? null : UNTIL });
      const { result } = renderHook(() => useAccessKind());
      expect(result.current.kind).toBe(kind);
      await new Promise((r) => setTimeout(r, 5));
      expect(statusMock).not.toHaveBeenCalled();
    });

    it('complet with a null end date is lifetime whatever the source', () => {
      sub = paid({ accessSource: 'pass', isLifetime: true, accessUntil: null });
      expect(renderHook(() => useAccessKind()).result.current.kind).toBe('lifetime');
    });

    it('source wins over the stripe-portal status (pass even if a subscription is active)', async () => {
      sub = paid({ accessSource: 'pass' });
      status = st({ active: true });
      const { result } = renderHook(() => useAccessKind({ billing: true }));
      await new Promise((r) => setTimeout(r, 5));
      expect(result.current.kind).toBe('pass');
      expect(statusMock).not.toHaveBeenCalled();
    });

    it('monthly + billing: reads stripe-portal for the billing details', async () => {
      sub = paid({ accessSource: 'subscription' });
      status = st({ active: true, cancel_at_period_end: true, current_period_end: 1800000000 });
      const { result } = renderHook(() => useAccessKind({ billing: true }));
      await waitFor(() => expect(result.current.billing).not.toBeNull());
      expect(result.current.kind).toBe('monthly');
      expect(result.current.billing?.cancel_at_period_end).toBe(true);
      expect(statusMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('fallback (no source yet): stripe-portal status', () => {
    beforeEach(() => { sub = paid(); });

    it('loading → unknown', () => {
      statusMock.mockImplementationOnce(() => new Promise(() => {}));
      const { result } = renderHook(() => useAccessKind());
      expect(result.current.kind).toBe('unknown');
    });

    it.each([
      ['active', st({ active: true, status: 'active' })],
      ['trialing', st({ active: false, status: 'trialing' })],
      ['past_due', st({ active: false, status: 'past_due' })],
    ])('%s → monthly', async (_n, s) => {
      status = s;
      const { result } = renderHook(() => useAccessKind());
      await waitFor(() => expect(result.current.kind).toBe('monthly'));
    });

    it('none + accessUntil → pass', async () => {
      status = st({ status: 'canceled' });
      const { result } = renderHook(() => useAccessKind());
      await waitFor(() => expect(result.current.kind).toBe('pass'));
    });

    it('none + no accessUntil → unknown', async () => {
      sub = paid({ accessUntil: null });
      status = st();
      const { result } = renderHook(() => useAccessKind());
      await waitFor(() => expect(statusMock).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 5));
      expect(result.current.kind).toBe('unknown');
    });

    it('unreadable status + accessUntil → pass', async () => {
      status = null;
      const { result } = renderHook(() => useAccessKind());
      await waitFor(() => expect(result.current.kind).toBe('pass'));
    });

    it('unreadable status + no accessUntil → unknown', async () => {
      sub = paid({ accessUntil: null });
      status = null;
      const { result } = renderHook(() => useAccessKind());
      await waitFor(() => expect(statusMock).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 5));
      expect(result.current.kind).toBe('unknown');
    });
  });

  it.each([
    ['free', { level: 'free', accessUntil: null, isLifetime: false, accessSource: null, loading: false }],
    ['pass', paid({ accessSource: 'pass' })],
    ['lifetime', paid({ accessSource: 'lifetime', isLifetime: true, accessUntil: null })],
  ])('billing: true for a %s user (dashboard): no stripe-portal call', async (_n, s) => {
    sub = s;
    status = st({ active: true });
    const { result } = renderHook(() => useAccessKind({ billing: true }));
    await new Promise((r) => setTimeout(r, 5));
    expect(result.current.billing).toBeNull();
    expect(statusMock).not.toHaveBeenCalled();
  });

  it('free → free, no edge call', async () => {
    sub = { level: 'free', accessUntil: null, isLifetime: false, accessSource: null, loading: false };
    const { result } = renderHook(() => useAccessKind({ billing: true }));
    expect(result.current.kind).toBe('free');
    await new Promise((r) => setTimeout(r, 5));
    expect(statusMock).not.toHaveBeenCalled();
  });

  it('lifetime (no source) → lifetime, no edge call', async () => {
    sub = paid({ accessUntil: null, isLifetime: true });
    const { result } = renderHook(() => useAccessKind({ billing: true }));
    expect(result.current.kind).toBe('lifetime');
    await new Promise((r) => setTimeout(r, 5));
    expect(statusMock).not.toHaveBeenCalled();
  });

  it('subscription still loading → unknown, no edge call', async () => {
    sub = paid({ loading: true });
    const { result } = renderHook(() => useAccessKind());
    expect(result.current.kind).toBe('unknown');
    await new Promise((r) => setTimeout(r, 5));
    expect(statusMock).not.toHaveBeenCalled();
  });
});
