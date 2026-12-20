import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let mockUser: any = null;
let tierSequence: string[] = [];
const invokeMock = vi.fn(async (..._args: any[]) => ({ data: {}, error: null }));
const toastSuccess = vi.fn((..._args: any[]) => undefined);

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
vi.mock('sonner', () => ({ toast: { success: (...a: any[]) => toastSuccess(...a), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { subscription_tier: tierSequence.length > 1 ? tierSequence.shift() : tierSequence[0], display_name: 'Test' }, error: null }),
  };
  return { supabase: { from: () => chain, functions: { invoke: (...a: any[]) => invokeMock(...a) } } };
});

import SubscriptionSuccess, { CONFIRM_POLL } from './SubscriptionSuccess';

const renderPage = () => render(
  <MemoryRouter initialEntries={['/success']}>
    <Routes>
      <Route path="/success" element={<SubscriptionSuccess />} />
      <Route path="/auth" element={<div>AUTH PAGE</div>} />
    </Routes>
  </MemoryRouter>,
);

describe('SubscriptionSuccess', () => {
  beforeEach(() => {
    CONFIRM_POLL.intervalMs = 1;
    CONFIRM_POLL.attempts = 3;
    invokeMock.mockClear();
    toastSuccess.mockClear();
    localStorage.clear();
    mockUser = null;
    tierSequence = ['free'];
  });

  it('logged out: no "full access" claim, button goes to /auth', async () => {
    renderPage();
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
    expect(screen.queryByText('subsuccess.journey')).toBeNull();
    fireEvent.click(screen.getByText('subsuccess.loginCta'));
    expect(await screen.findByText('AUTH PAGE')).toBeInTheDocument();
  });

  it('tier not paid yet: neutral confirmation text, no toast, no email', async () => {
    mockUser = { id: 'u1', email: 'a@b.c' };
    localStorage.setItem('pending_subscription_tier', 'standard');
    tierSequence = ['free'];
    renderPage();
    expect(await screen.findByText('subsuccess.pendingTitle')).toBeInTheDocument();
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('tier becomes paid: welcome, one toast, one welcome email', async () => {
    mockUser = { id: 'u1', email: 'a@b.c' };
    localStorage.setItem('pending_subscription_tier', 'premium');
    tierSequence = ['free', 'premium'];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('pending_subscription_tier')).toBeNull();
  });

  it('paid but no pending purchase on this browser: welcome, no email or toast', async () => {
    mockUser = { id: 'u1', email: 'a@b.c' };
    tierSequence = ['standard'];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('no fake receipt button and no third-party avatar', async () => {
    mockUser = { id: 'u1', email: 'a@b.c' };
    tierSequence = ['standard'];
    const { container } = renderPage();
    await screen.findByText('subsuccess.welcomeAboard');
    expect(screen.queryByText('subsuccess.viewReceipt')).toBeNull();
    expect(container.innerHTML).not.toMatch(/dicebear/);
    expect(container.innerHTML).not.toMatch(/a@b\.c/);
  });
});
