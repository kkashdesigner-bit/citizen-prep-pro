import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const fromMock = vi.fn();
const NO_USER = { user: null, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => NO_USER }));
const LANG = { language: 'fr', t: (k: string) => k };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));
const PROFILE = { profile: null, loading: false };
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => PROFILE, GOAL_TO_LEVEL: {} }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (...a: any[]) => { fromMock(...a); throw new Error('no DB read expected while signed out'); }, rpc: vi.fn() },
}));

import { useQuiz } from './useQuiz';

const CSV = 'q;a;b;c;d;ans;exp;lang;cat\n' + Array.from({ length: 25 }, (_, i) => `Q${i};A;B;C;D;A;E;fr;Rights and duties`).join('\n');

describe('useQuiz while signed out', () => {
  beforeEach(() => {
    fromMock.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => CSV })));
  });

  it('a retake never reads questions from the database (bundled demo questions only)', async () => {
    const retakeIds = [9001, 9002, 42];
    const { result } = renderHook(() => useQuiz({ mode: 'demo', retakeIds }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fromMock).not.toHaveBeenCalledWith('questions');
    expect(result.current.questions.map(q => q.id).sort()).toEqual([9001, 9002]);
  });

  it('the demo reads only the bundled files', async () => {
    const { result } = renderHook(() => useQuiz({ mode: 'demo', isMiniQuiz: true }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fromMock).not.toHaveBeenCalled();
    expect(result.current.questions).toHaveLength(5);
  });
});
