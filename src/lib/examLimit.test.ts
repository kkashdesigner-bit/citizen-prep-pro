import { describe, it, expect, vi, beforeEach } from 'vitest';

let reply: { data: any; error: any } = { data: true, error: null };
const rpcMock = vi.fn(async (..._a: any[]) => reply);
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: any[]) => rpcMock(...a) } }));

import { canStartExam, startExam } from './examLimit';

describe('exam limit RPCs', () => {
  beforeEach(() => rpcMock.mockClear());

  it.each([
    [{ data: true, error: null }, true],
    [{ data: false, error: null }, false],
    [{ data: { allowed: false }, error: null }, false],
    [{ data: { can_start: true }, error: null }, true],
    [{ data: [{ can_start_exam: false }], error: null }, false],
  ])('can_start_exam %o → %s', async (r, expected) => {
    reply = r;
    expect(await canStartExam()).toBe(expected);
    expect(rpcMock).toHaveBeenCalledWith('can_start_exam');
  });

  it('can_start_exam missing (PGRST202) or failing → null (use the client count)', async () => {
    reply = { data: null, error: { code: 'PGRST202' } };
    expect(await canStartExam()).toBeNull();
    reply = { data: null, error: { code: '500', message: 'x' } };
    expect(await canStartExam()).toBeNull();
  });

  it('start_exam: ok, daily limit, or unavailable', async () => {
    reply = { data: { ok: true }, error: null };
    expect(await startExam('exam')).toBe('ok');
    expect(rpcMock).toHaveBeenLastCalledWith('start_exam', { p_mode: 'exam' });
    reply = { data: null, error: { code: 'P0001', message: 'daily_exam_limit' } };
    expect(await startExam('exam')).toBe('limit');
    reply = { data: { error: 'daily_exam_limit' }, error: null };
    expect(await startExam('exam')).toBe('limit');
    reply = { data: null, error: { code: 'PGRST202' } };
    expect(await startExam('exam')).toBe('unavailable');
  });
});
