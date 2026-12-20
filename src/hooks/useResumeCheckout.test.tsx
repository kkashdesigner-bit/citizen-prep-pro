import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

let mockUser: any = { id: 'u1', email: 'a@b.c' };
const checkoutMock = vi.fn(async () => 'leaving');
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
vi.mock('@/hooks/useCheckout', () => ({ useCheckout: () => checkoutMock }));

import { useResumeCheckout } from './useResumeCheckout';
import { setPendingCheckout, PENDING_CHECKOUT_KEY } from '@/lib/checkout';

describe('useResumeCheckout', () => {
  beforeEach(() => { localStorage.clear(); checkoutMock.mockClear(); mockUser = { id: 'u1', email: 'a@b.c' }; });

  it('resumes a fresh pending checkout once, through the shared checkout rules', async () => {
    setPendingCheckout({ level: 'complet', offer: 'pass_exam' });
    const { rerender } = renderHook(() => useResumeCheckout());
    await waitFor(() => expect(checkoutMock).toHaveBeenCalledWith({ level: 'complet', offer: 'pass_exam' }, { id: 'u1', email: 'a@b.c' }));
    rerender();
    expect(checkoutMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(PENDING_CHECKOUT_KEY)).toBeNull();
  });

  it('does nothing for an expired or old-format intent', async () => {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ tier: 'standard', at: Date.now() - 31 * 60 * 1000 }));
    renderHook(() => useResumeCheckout());
    await new Promise(r => setTimeout(r, 10));
    expect(checkoutMock).not.toHaveBeenCalled();
  });
});
