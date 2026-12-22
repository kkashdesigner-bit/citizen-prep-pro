import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getCorrectAnswerText } from '@/lib/types';

let lang = 'fr';
const AUTH = { user: null, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ language: lang, t: (k: string) => k }) }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null, loading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => { throw new Error('no db in demo'); }, rpc: vi.fn() } }));

import { useQuiz } from '@/hooks/useQuiz';

const PUBLIC = join(__dirname, '..', '..', 'public');

describe('demo mode loads answerable questions in every language (real app path)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const file = decodeURIComponent(String(url).replace(/^\//, ''));
      const text = readFileSync(join(PUBLIC, file), 'utf8');
      return { ok: true, status: 200, text: async () => text } as Response;
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['fr', 'en', 'ar', 'es', 'pt', 'tr', 'zh'])('%s', async (l) => {
    lang = l;
    const { result } = renderHook(() => useQuiz({ mode: 'demo' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const qs = result.current.questions;
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) {
      expect([q.option_a, q.option_b, q.option_c, q.option_d]).toContain(getCorrectAnswerText(q));
    }
  });
});
