import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

let result = 'redirected';
const toastInfo = vi.fn();
vi.mock('@/lib/checkout', () => ({ startCheckout: async () => result }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k }) }));
vi.mock('sonner', () => ({ toast: { info: (...a: any[]) => toastInfo(...a), error: vi.fn() } }));

import { useCheckout } from './useCheckout';

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>;
function useBoth() { return { go: useCheckout(), loc: useLocation() }; }

describe('useCheckout', () => {
  beforeEach(() => toastInfo.mockClear());

  it('free user → leaving for Stripe', async () => {
    result = 'redirected';
    const { result: r } = renderHook(useBoth, { wrapper });
    let out; await act(async () => { out = await r.current.go('standard', { id: 'u1' }); });
    expect(out).toBe('leaving');
  });

  it('subscriber choosing the other plan → billing with the change-plan confirmation', async () => {
    result = 'has_subscription';
    const { result: r } = renderHook(useBoth, { wrapper });
    let out; await act(async () => { out = await r.current.go('premium', { id: 'u1' }); });
    expect(out).toBe('billing');
    expect(r.current.loc.pathname + r.current.loc.search).toBe('/settings?tab=billing&change=premium');
  });

  it('subscriber choosing lifetime → billing with an explanation (no checkout)', async () => {
    result = 'has_subscription';
    const { result: r } = renderHook(useBoth, { wrapper });
    await act(async () => { await r.current.go('lifetime', { id: 'u1' }); });
    expect(r.current.loc.search).toBe('?tab=billing');
    expect(toastInfo).toHaveBeenCalledWith('checkout.subscriberLifetime');
  });

  it('lifetime owner → told it is all included, stays put', async () => {
    result = 'lifetime_owner';
    const { result: r } = renderHook(useBoth, { wrapper });
    let out; await act(async () => { out = await r.current.go('premium', { id: 'u1' }); });
    expect(out).toBe('owned');
    expect(toastInfo).toHaveBeenCalledWith('checkout.lifetimeOwner');
    expect(r.current.loc.pathname).toBe('/');
  });
});
