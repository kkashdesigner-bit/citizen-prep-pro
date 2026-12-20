import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));
const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

import { saveExamDate } from './examDate';

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('saveExamDate', () => {
  it('saving a date: saves it, then syncs once', async () => {
    const save = vi.fn(async (..._a: any[]) => true);
    const sync = vi.fn(async () => {});
    await expect(saveExamDate('2027-03-15', save, sync)).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({ exam_date: '2027-03-15' });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('clearing the date: saves exam_date null through the same path, then syncs once', async () => {
    const save = vi.fn(async (..._a: any[]) => true);
    const sync = vi.fn(async () => {});
    await expect(saveExamDate(null, save, sync)).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({ exam_date: null });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it.each(['2027-03-15', null])('a failed save (%s) never syncs', async (date) => {
    const save = vi.fn(async (..._a: any[]) => false);
    const sync = vi.fn(async () => {});
    await expect(saveExamDate(date, save, sync)).resolves.toBe(false);
    expect(sync).toHaveBeenCalledTimes(0);
  });

  it('does not wait for the sync (fire-and-forget)', async () => {
    const save = vi.fn(async (..._a: any[]) => true);
    const sync = vi.fn(() => new Promise<void>(() => {})); // never settles
    await expect(saveExamDate('2027-03-15', save, sync)).resolves.toBe(true);
  });

  describe('with the real sync', () => {
    const fetchMock = vi.fn(async (..._a: any[]) => reply(404, { code: 'no_subscription' }));
    let errSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      fetchMock.mockClear();
      vi.stubGlobal('fetch', fetchMock);
      errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      Object.values(toastMock).forEach((m) => m.mockClear());
    });
    afterEach(() => { vi.unstubAllGlobals(); errSpy.mockRestore(); });

    it.each(['2027-03-15', null])('404 no_subscription after saving %s: no error, no toast', async (date) => {
      const save = vi.fn(async (..._a: any[]) => true);
      await expect(saveExamDate(date, save)).resolves.toBe(true);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 0));
      expect(JSON.parse((fetchMock.mock.calls[0] as any[])[1].body)).toStrictEqual({ action: 'sync_exam_date' });
      expect(errSpy).not.toHaveBeenCalled();
      expect(toastMock.error).not.toHaveBeenCalled();
      expect(toastMock.success).not.toHaveBeenCalled();
      expect(toastMock.info).not.toHaveBeenCalled();
    });
  });
});
