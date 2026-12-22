import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const PARCOURS = { classes: [], progress: {} };
vi.mock('@/hooks/useParcours', () => ({ useParcours: () => PARCOURS }));
const LANG = { t: (k: string) => k, language: 'fr' };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));

import { useNextAction } from '@/hooks/useNextAction';
import type { DashboardStats } from '@/hooks/useDashboardStats';

const exam = (date: string, score: number) => ({ date, score, totalQuestions: 40, passed: score >= 32, mode: 'exam' });
const statsWith = (examHistory: any[]) =>
  ({ totalXP: 100, wrongQuestionsCount: 0, examHistory, weaknessAlerts: [] } as unknown as DashboardStats);

describe('useNextAction: last exam', () => {
  it('no retake suggestion when the newest exam was passed (history stored oldest first)', () => {
    const { result } = renderHook(() => useNextAction(statsWith([exam('2026-11-01T09:00:00Z', 20), exam('2026-12-20T09:00:00Z', 36)])));
    expect(result.current.id).not.toBe('revenge');
  });

  it('suggests a retake when the newest exam was failed', () => {
    const { result } = renderHook(() => useNextAction(statsWith([exam('2026-11-01T09:00:00Z', 36), exam('2026-12-20T09:00:00Z', 20)])));
    expect(result.current.id).toBe('revenge');
  });
});
