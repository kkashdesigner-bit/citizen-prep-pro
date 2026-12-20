import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const C = '11111111-1111-1111-1111-111111111111';
let rpcReply: { data: any; error: any } = { data: '# Leçon', error: null };
const rpcMock = vi.fn(async (..._a: any[]) => rpcReply);
const selects: string[] = [];

const AUTH = { user: { id: 'u1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));
vi.mock('@/integrations/supabase/client', () => {
  const make = (table: string) => {
    const q: any = {
      select: (cols: string) => { selects.push(`${table}:${cols}`); return q; },
      eq: () => q, in: () => q, not: () => q, limit: () => q,
      maybeSingle: async () => ({ data: table === 'classes' ? { id: C, class_number: 2, title: 'T', description: 'D', estimated_minutes: 5, content: '# Ancien' } : null, error: null }),
      then: (res: any) => Promise.resolve({ data: [], error: null }).then(res),
    };
    return q;
  };
  return { supabase: { from: make, rpc: (...a: any[]) => rpcMock(...a) } };
});

import { useClassDetail } from './useClassDetail';

describe('useClassDetail', () => {
  beforeEach(() => { rpcMock.mockClear(); selects.length = 0; });

  it('reads class metadata by explicit columns and the lesson through get_class_content', async () => {
    rpcReply = { data: '# Leçon', error: null };
    const { result } = renderHook(() => useClassDetail(C));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(selects).toContain('classes:id, path_id, class_number, title, description, estimated_minutes, created_at');
    expect(selects.some(s => s.startsWith('classes:') && s.includes('*'))).toBe(false);
    expect(rpcMock).toHaveBeenCalledWith('get_class_content', { p_class_id: C });
    expect(result.current.data?.content_markdown).toBe('# Leçon');
    expect(result.current.data?.locked).toBe(false);
  });

  it('NULL content → locked, no question pool fetched', async () => {
    rpcReply = { data: null, error: null };
    const { result } = renderHook(() => useClassDetail(C));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.locked).toBe(true);
    expect(result.current.data?.questions).toEqual([]);
    expect(selects.some(s => s.startsWith('class_questions:') || s.startsWith('questions:'))).toBe(false);
  });

  it('older backend without get_class_content → compatibility path', async () => {
    rpcReply = { data: null, error: { code: 'PGRST202', message: 'not found' } };
    const { result } = renderHook(() => useClassDetail(C));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.content_markdown).toBe('# Ancien');
    expect(result.current.data?.locked).toBe(false);
  });

  it('accepts a row or object result shape', async () => {
    rpcReply = { data: [{ content: '# Row' }], error: null };
    const { result } = renderHook(() => useClassDetail(C));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.content_markdown).toBe('# Row');
  });
});
