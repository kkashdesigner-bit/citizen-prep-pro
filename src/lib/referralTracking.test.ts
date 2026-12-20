import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type AuthCb = (event: string, session: unknown) => void;
const { claim, capture, auth } = vi.hoisted(() => {
  const state: { cb: AuthCb | null; unsubscribe: ReturnType<typeof vi.fn> } = { cb: null, unsubscribe: vi.fn() };
  return {
    claim: vi.fn(() => Promise.resolve()),
    capture: vi.fn(),
    auth: Object.assign(state, {
      onAuthStateChange: vi.fn((cb: AuthCb) => {
        state.cb = cb;
        return { data: { subscription: { unsubscribe: state.unsubscribe } } };
      }),
    }),
  };
});
vi.mock('@/utils/referral', () => ({ claimStoredReferral: claim, captureReferralFromUrl: capture }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth } }));

import { startReferralTracking, onAuthSession } from './referralTracking';

const session = { user: { id: 'u1' } };

describe('onAuthSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    claim.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it.each(['SIGNED_IN', 'INITIAL_SESSION'])('claims (deferred, fire and forget) on %s with a session', (event) => {
    onAuthSession(event, session as never);
    expect(claim).not.toHaveBeenCalled(); // deferred out of the auth callback
    vi.runAllTimers();
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it.each(['INITIAL_SESSION', 'SIGNED_OUT'])('does nothing on %s without a session', (event) => {
    onAuthSession(event, null);
    vi.runAllTimers();
    expect(claim).not.toHaveBeenCalled();
  });
});

describe('startReferralTracking', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    claim.mockClear();
    capture.mockClear();
    auth.onAuthStateChange.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('captures the current URL at startup', () => {
    window.history.replaceState(null, '', '/quiz?ref=ab12cd34');
    startReferralTracking();
    expect(capture).toHaveBeenCalledWith('?ref=ab12cd34');
  });

  it('auth state becoming signed-in triggers claimStoredReferral, never before', () => {
    startReferralTracking();
    expect(auth.onAuthStateChange).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(claim).not.toHaveBeenCalled();
    auth.cb!('INITIAL_SESSION', null);
    vi.runAllTimers();
    expect(claim).not.toHaveBeenCalled();
    auth.cb!('SIGNED_IN', session);
    vi.runAllTimers();
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('captures on client-side navigation when given a router', () => {
    let listener: ((s: { location: { search: string } }) => void) | null = null;
    const router = { subscribe: vi.fn((fn: typeof listener) => { listener = fn; return () => {}; }) };
    startReferralTracking(router);
    capture.mockClear();
    listener!({ location: { search: '?ref=CD34EF56' } });
    expect(capture).toHaveBeenCalledWith('?ref=CD34EF56');
  });

  it('the cleanup also stops listening to the router', () => {
    const stopRouter = vi.fn();
    const router = { subscribe: vi.fn(() => stopRouter) };
    const stop = startReferralTracking(router);
    stop();
    expect(stopRouter).toHaveBeenCalledTimes(1);
  });

  it('returns a cleanup that unsubscribes from auth', () => {
    const stop = startReferralTracking();
    stop();
    expect(auth.unsubscribe).toHaveBeenCalled();
  });
});

describe('app entry wiring', () => {
  it('main.tsx starts referral tracking once at startup, with the router', () => {
    const main = readFileSync(join(__dirname, '..', 'main.tsx'), 'utf8');
    expect(main).toMatch(/import \{ startReferralTracking \} from ["']\.\/lib\/referralTracking["']/);
    expect(main.match(/startReferralTracking\(/g)).toHaveLength(1);
    expect(main).toMatch(/startReferralTracking\(router\)/);
  });
});
