import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

let result: string = 'redirected';
const startMock = vi.fn(async (..._a: any[]) => result);
const toastInfo = vi.fn();
const toastError = vi.fn();
vi.mock('@/lib/checkout', () => ({ startCheckout: (...a: any[]) => startMock(...a) }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k }) }));
vi.mock('sonner', () => ({ toast: { info: (...a: any[]) => toastInfo(...a), error: (...a: any[]) => toastError(...a) } }));

import { useCheckout } from './useCheckout';

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>;
function useBoth() { return { go: useCheckout(), loc: useLocation() }; }

async function run(selection: any) {
  const { result: r } = renderHook(useBoth, { wrapper });
  let out: any;
  await act(async () => { out = await r.current.go(selection, { id: 'u1' }); });
  return { out, path: r.current.loc.pathname + r.current.loc.search };
}

describe('useCheckout', () => {
  beforeEach(() => { toastInfo.mockClear(); toastError.mockClear(); startMock.mockClear(); });

  it('passes the selection through and leaves for Stripe', async () => {
    result = 'redirected';
    const { out } = await run({ level: 'complet', offer: 'pass_3m' });
    expect(out).toBe('leaving');
    expect(startMock).toHaveBeenCalledWith({ level: 'complet', offer: 'pass_3m' }, { id: 'u1' });
  });

  it('monthly subscriber choosing a monthly plan → billing with an explanation, never the change-plan dialog', async () => {
    result = 'has_subscription';
    const { out, path } = await run({ level: 'complet', offer: 'monthly' });
    expect(out).toBe('billing');
    expect(path).toBe('/settings?tab=billing');
    expect(path).not.toMatch(/change=/);
    expect(toastInfo).toHaveBeenCalledWith('pricing.err.has_subscription_monthly');
  });

  it('subscriber choosing the 3-month pass → the pass explanation', async () => {
    result = 'has_subscription';
    await run({ level: 'complet', offer: 'pass_3m' });
    expect(toastInfo).toHaveBeenCalledWith('pricing.err.has_subscription');
  });

  it('subscriber choosing a one-time offer → billing with an explanation', async () => {
    result = 'has_subscription';
    const { path } = await run({ level: 'complet', offer: 'lifetime' });
    expect(path).toBe('/settings?tab=billing');
    expect(toastInfo).toHaveBeenCalledWith('checkout.subscriberLifetime');
  });

  it('has_pass → explains how to extend and opens billing', async () => {
    result = 'has_pass';
    const { out, path } = await run({ level: 'complet', offer: 'pass_3m' });
    expect(out).toBe('billing');
    expect(path).toBe('/settings?tab=billing');
    expect(toastInfo).toHaveBeenCalledWith('pricing.err.has_pass');
  });

  it('lower_level → explanation, opens billing', async () => {
    result = 'lower_level';
    const { path } = await run({ level: 'essentiel', offer: 'monthly' });
    expect(toastInfo).toHaveBeenCalledWith('pricing.err.lower_level');
    expect(path).toBe('/settings?tab=billing');
  });

  it('already_lifetime → told it is all included, stays put', async () => {
    result = 'already_lifetime';
    const { out, path } = await run({ level: 'complet', offer: 'monthly' });
    expect(out).toBe('owned');
    expect(toastInfo).toHaveBeenCalledWith('pricing.err.already_lifetime');
    expect(path).toBe('/');
  });

  it.each(['nothing_to_upgrade', 'invalid_offer', 'offer_not_sold', 'plan_change_unavailable'])('%s → generic error toast', async (code) => {
    result = code;
    const { out, path } = await run({ level: 'complet', offer: 'pass_3m' });
    expect(path).toBe('/');
    expect(out).toBe('failed');
    expect(toastError).toHaveBeenCalledWith('pricing.err.generic');
  });

  it('a thrown error → checkout error toast', async () => {
    startMock.mockImplementationOnce(async () => { throw new Error('x'); });
    const { out } = await run({ level: 'complet', offer: 'monthly' });
    expect(out).toBe('failed');
    expect(toastError).toHaveBeenCalledWith('gate.checkoutError');
  });
});
