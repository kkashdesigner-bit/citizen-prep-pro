import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

import { syncExamDate, saveExamDate } from './examDate';

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('syncExamDate', () => {
  const fetchMock = vi.fn(async (..._a: any[]) => reply(200, { cancel_at: 1800000000 }));
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => reply(200, { cancel_at: 1800000000 }));
    vi.stubGlobal('fetch', fetchMock);
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); errSpy.mockRestore(); });

  it('asks stripe-portal to sync the exam date', async () => {
    await syncExamDate();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toMatch(/\/functions\/v1\/stripe-portal$/);
    expect(JSON.parse(init.body)).toEqual({ action: 'sync_exam_date' });
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('is quiet when there is no subscription (404)', async () => {
    fetchMock.mockImplementation(async () => reply(404, { code: 'no_subscription' }));
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('logs other failures and never throws', async () => {
    fetchMock.mockImplementation(async () => reply(500, { error: 'x' }));
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementation(async () => { throw new Error('network'); });
    await expect(syncExamDate()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledTimes(2);
  });
});

describe('saveExamDate', () => {
  it('syncs after a successful save', async () => {
    const save = vi.fn(async (..._a: any[]) => true);
    const sync = vi.fn(async () => {});
    await expect(saveExamDate('2027-03-15', save, sync)).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({ exam_date: '2027-03-15' });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('does not sync after a failed save', async () => {
    const save = vi.fn(async (..._a: any[]) => false);
    const sync = vi.fn(async () => {});
    await expect(saveExamDate('2027-03-15', save, sync)).resolves.toBe(false);
    expect(sync).not.toHaveBeenCalled();
  });

  it('does not wait for the sync (fire-and-forget)', async () => {
    const save = vi.fn(async (..._a: any[]) => true);
    const sync = vi.fn(() => new Promise<void>(() => {})); // never settles
    await expect(saveExamDate('2027-03-15', save, sync)).resolves.toBe(true);
  });
});
