import { describe, it, expect, vi, beforeEach } from 'vitest';

let reply: { data: any; error: any } = { data: true, error: null };
const rpcMock = vi.fn(async (..._a: any[]) => reply);
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: any[]) => rpcMock(...a) } }));

import { canStartExam, startExam } from './examLimit';

describe('exam limit RPCs', () => {
  beforeEach(() => rpcMock.mockClear());

  it.each([[true, true], [false, false]])('can_start_exam %s → %s', async (data, expected) => {
    reply = { data, error: null };
    expect(await canStartExam()).toBe(expected);
    expect(rpcMock).toHaveBeenCalledWith('can_start_exam');
  });

  it('can_start_exam with an unexpected shape → null (fallback)', async () => {
    reply = { data: { allowed: false }, error: null };
    expect(await canStartExam()).toBeNull();
  });

  it('can_start_exam missing (PGRST202) or failing → null (use the client count)', async () => {
    reply = { data: null, error: { code: 'PGRST202' } };
    expect(await canStartExam()).toBeNull();
    reply = { data: null, error: { code: '500', message: 'x' } };
    expect(await canStartExam()).toBeNull();
  });

  it('start_exam: uuid → ok; P0001 daily_exam_limit → limit; other errors → unavailable', async () => {
    reply = { data: '6f1c2b8e-0000-4000-8000-000000000000', error: null };
    expect(await startExam('exam')).toBe('ok');
    expect(rpcMock).toHaveBeenLastCalledWith('start_exam', { p_mode: 'exam' });
    reply = { data: null, error: { code: 'P0001', message: 'daily_exam_limit' } };
    expect(await startExam('exam')).toBe('limit');
    reply = { data: null, error: { code: 'P0001', message: 'something_else' } };
    expect(await startExam('exam')).toBe('unavailable');
    reply = { data: null, error: { code: '28000', message: 'not signed in' } };
    expect(await startExam('exam')).toBe('unavailable');
    reply = { data: null, error: { code: 'PGRST202' } };
    expect(await startExam('exam')).toBe('unavailable');
  });
});
