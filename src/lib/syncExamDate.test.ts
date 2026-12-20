import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

import { syncExamDate } from './syncExamDate';

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('syncExamDate (stripe-portal sync_exam_date)', () => {
  const fetchMock = vi.fn(async (..._a: any[]) => reply(200, { cancel_at: 1800000000 }));
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => reply(200, { cancel_at: 1800000000 }));
    vi.stubGlobal('fetch', fetchMock);
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); errSpy.mockRestore(); });

  it('200 { cancel_at }: posts exactly { action: "sync_exam_date" } (never the date) and stays quiet', async () => {
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toMatch(/\/functions\/v1\/stripe-portal$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toStrictEqual({ action: 'sync_exam_date' });
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('404 no_subscription: silent', async () => {
    fetchMock.mockImplementation(async () => reply(404, { code: 'no_subscription' }));
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('409 lifetime: silent', async () => {
    fetchMock.mockImplementation(async () => reply(409, { code: 'lifetime' }));
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('500: logged, never throws', async () => {
    fetchMock.mockImplementation(async () => reply(500, { error: 'x' }));
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it('a network error is logged and does not throw', async () => {
    fetchMock.mockImplementation(async () => { throw new Error('network'); });
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledTimes(1);
  });
});
