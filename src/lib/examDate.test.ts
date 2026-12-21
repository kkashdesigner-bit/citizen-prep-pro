import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

import { saveExamDate } from './examDate';


describe('saveExamDate', () => {
  const fetchMock = vi.fn(async (..._a: any[]) => ({ ok: true, status: 200, json: async () => ({}) }));
  beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(['2027-03-15', null])('saving %s: saves exam_date and makes no billing call', async (date) => {
    const save = vi.fn(async (..._a: any[]) => true);
    await expect(saveExamDate(date, save)).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ exam_date: date });
    await new Promise((r) => setTimeout(r, 5));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['2027-03-15', null])('a failed save (%s) returns false, no billing call', async (date) => {
    const save = vi.fn(async (..._a: any[]) => false);
    await expect(saveExamDate(date, save)).resolves.toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

