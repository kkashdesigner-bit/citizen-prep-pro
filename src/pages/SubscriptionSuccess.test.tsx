import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let mockUser: any = null;
let tierSequence: string[] = [];
/** Rows returned by get_my_access, one per poll (last one repeats); 'missing' = PGRST202. */
let accessSequence: any[] = [];
const invokeMock = vi.fn(async (..._args: any[]) => ({ data: {}, error: null }));
const toastSuccess = vi.fn((..._args: any[]) => undefined);
const rpcMock = vi.fn(async (..._a: any[]) => {
  const next = accessSequence.length > 1 ? accessSequence.shift() : accessSequence[0];
  if (next === 'missing') return { data: null, error: { code: 'PGRST202', message: 'not found' } };
  return { data: next ? [next] : [], error: null };
});
const fromMock = vi.fn((..._a: any[]) => chain);
const refreshMock = vi.fn();
const trackMock = vi.fn((..._a: any[]) => undefined);
const chain: any = {
  select: () => chain,
  eq: () => chain,
  maybeSingle: async () => ({ data: { subscription_tier: tierSequence.length > 1 ? tierSequence.shift() : tierSequence[0], display_name: 'Test' }, error: null }),
};

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
// Keep the real readMyAccess (it reads through the mocked supabase client).
vi.mock('@/hooks/useSubscription', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useSubscription')>()),
  useSubscription: () => ({ refresh: refreshMock }),
}));
vi.mock('@/lib/analytics', () => ({ track: (...a: any[]) => trackMock(...a) }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
vi.mock('sonner', () => ({ toast: { success: (...a: any[]) => toastSuccess(...a), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (...a: any[]) => fromMock(...a),
    rpc: (...a: any[]) => rpcMock(...a),
    functions: { invoke: (...a: any[]) => invokeMock(...a) },
  },
}));

import SubscriptionSuccess, { CONFIRM_POLL } from './SubscriptionSuccess';

const USER = { id: 'u1', email: 'a@b.c' };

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
    rpcMock.mockClear();
    fromMock.mockClear();
    refreshMock.mockClear();
    trackMock.mockClear();
    localStorage.clear();
    mockUser = null;
    tierSequence = ['free'];
    accessSequence = [{ level: 'free', access_until: null }];
  });

  it('logged out: no "full access" claim, button goes to /auth', async () => {
    renderPage();
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
    fireEvent.click(screen.getByText('subsuccess.loginCta'));
    expect(await screen.findByText('AUTH PAGE')).toBeInTheDocument();
  });

  it('access stays free: neutral "being confirmed" state, no toast, email or tracking', async () => {
    mockUser = USER;
    localStorage.setItem('pending_subscription_tier', 'complet:pass_3m');
    renderPage();
    expect(await screen.findByText('subsuccess.pendingCta')).toBeInTheDocument();
    expect(screen.getByText('subsuccess.pendingTitle')).toBeInTheDocument();
    expect(rpcMock).toHaveBeenCalledTimes(3);
    expect(rpcMock).toHaveBeenCalledWith('get_my_access');
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('access becomes paid via get_my_access: welcome with level, tracked once, refresh, one email', async () => {
    mockUser = USER;
    localStorage.setItem('pending_subscription_tier', 'essentiel:pass_3m');
    accessSequence = [{ level: 'free', access_until: null }, { level: 'essentiel', access_until: '2027-06-01T00:00:00Z' }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(screen.getByText('subsuccess.levelActive')).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'essentiel', offer: 'pass_3m' });
    expect(refreshMock).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('pending_subscription_tier')).toBeNull();
  });

  it('an old pass_exam marker still celebrates the purchase (offer unknown, not tracked)', async () => {
    mockUser = USER;
    localStorage.setItem('pending_subscription_tier', 'complet:pass_exam');
    accessSequence = [{ level: 'free', access_until: null }, { level: 'complet', access_until: '2027-06-01T00:00:00Z' }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'complet' });
  });

  it('never writes anything to the database', async () => {
    mockUser = USER;
    accessSequence = [{ level: 'complet', access_until: null }];
    renderPage();
    await screen.findByText('subsuccess.welcomeAboard');
    for (const call of rpcMock.mock.calls) expect(call[0]).toBe('get_my_access');
    expect(chain.update).toBeUndefined();
    expect(chain.insert).toBeUndefined();
  });

  it('paid but no pending purchase on this browser: welcome, no email or toast', async () => {
    mockUser = USER;
    accessSequence = [{ level: 'complet', access_until: null }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('get_my_access missing (PGRST202): falls back to profiles.subscription_tier', async () => {
    mockUser = USER;
    localStorage.setItem('pending_subscription_tier', 'premium');
    accessSequence = ['missing'];
    tierSequence = ['free', 'premium'];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'complet' });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
  });

  it('fallback stays free: "being confirmed" state', async () => {
    mockUser = USER;
    accessSequence = ['missing'];
    tierSequence = ['free'];
    renderPage();
    expect(await screen.findByText('subsuccess.pendingCta')).toBeInTheDocument();
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
  });

  it('no fake receipt button and no third-party avatar', async () => {
    mockUser = USER;
    accessSequence = [{ level: 'essentiel', access_until: '2027-06-01T00:00:00Z' }];
    const { container } = renderPage();
    await screen.findByText('subsuccess.welcomeAboard');
    expect(screen.queryByText('subsuccess.viewReceipt')).toBeNull();
    expect(container.innerHTML).not.toMatch(/dicebear/);
    expect(container.innerHTML).not.toMatch(/a@b\.c/);
  });

  const marker = (m: any) => localStorage.setItem('pending_subscription_tier', JSON.stringify(m));
  const OLD = '2027-02-01T00:00:00Z';
  const NEW = '2027-05-01T00:00:00Z';

  it('Essentiel → Complet upgrade: not confirmed while the RPC still says essentiel', async () => {
    mockUser = USER;
    marker({ level: 'complet', offer: 'pass_3m', before: OLD });
    accessSequence = [{ level: 'essentiel', access_until: OLD }];
    renderPage();
    expect(await screen.findByText('subsuccess.pendingCta')).toBeInTheDocument();
    expect(screen.queryByText('subsuccess.welcomeAboard')).toBeNull();
    expect(trackMock).not.toHaveBeenCalled();
    expect(localStorage.getItem('pending_subscription_tier')).not.toBeNull();
  });

  it('Essentiel → Complet upgrade: confirmed and tracked once the RPC says complet', async () => {
    mockUser = USER;
    marker({ level: 'complet', offer: 'pass_3m', before: OLD });
    accessSequence = [{ level: 'essentiel', access_until: OLD }, { level: 'complet', access_until: NEW }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'complet', offer: 'pass_3m' });
    expect(localStorage.getItem('pending_subscription_tier')).toBeNull();
  });

  it('upgrade_pass: confirmed as soon as the level is complet', async () => {
    mockUser = USER;
    marker({ level: 'complet', offer: 'upgrade_pass', before: OLD });
    accessSequence = [{ level: 'essentiel', access_until: OLD }, { level: 'complet', access_until: OLD }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'complet', offer: 'upgrade_pass' });
  });

  it('revisit with no marker: shows the access, never tracks', async () => {
    mockUser = USER;
    accessSequence = [{ level: 'essentiel', access_until: NEW }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('lifetime waits for access_until null', async () => {
    mockUser = USER;
    marker({ level: 'complet', offer: 'lifetime', before: OLD });
    accessSequence = [{ level: 'complet', access_until: OLD }];
    const { unmount } = renderPage();
    expect(await screen.findByText('subsuccess.pendingCta')).toBeInTheDocument();
    expect(trackMock).not.toHaveBeenCalled();
    unmount();

    accessSequence = [{ level: 'complet', access_until: OLD }, { level: 'complet', access_until: null }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'complet', offer: 'lifetime' });
  });

  it('extension waits for a later access_until', async () => {
    mockUser = USER;
    marker({ level: 'essentiel', offer: 'extension', before: OLD });
    accessSequence = [{ level: 'essentiel', access_until: OLD }, { level: 'essentiel', access_until: OLD }, { level: 'essentiel', access_until: NEW }];
    renderPage();
    expect(await screen.findByText('subsuccess.welcomeAboard')).toBeInTheDocument();
    expect(rpcMock).toHaveBeenCalledTimes(3);
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith('purchase_completed', { level: 'essentiel', offer: 'extension' });
  });

  it('a reload after confirmation does not track again', async () => {
    mockUser = USER;
    marker({ level: 'essentiel', offer: 'pass_3m', before: null });
    accessSequence = [{ level: 'essentiel', access_until: NEW }];
    const { unmount } = renderPage();
    await screen.findByText('subsuccess.welcomeAboard');
    unmount();
    renderPage();
    await screen.findByText('subsuccess.welcomeAboard');
    expect(trackMock).toHaveBeenCalledTimes(1);
  });

  it('clears the poll timer on unmount', async () => {
    mockUser = USER;
    CONFIRM_POLL.intervalMs = 60_000;
    marker({ level: 'complet', offer: 'pass_3m', before: null });
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { unmount } = renderPage();
    await waitFor(() => expect(setSpy.mock.calls.some((c) => c[1] === 60_000)).toBe(true));
    const idx = setSpy.mock.calls.findIndex((c) => c[1] === 60_000);
    const id = setSpy.mock.results[idx].value;
    unmount();
    expect(clearSpy).toHaveBeenCalledWith(id);
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});
