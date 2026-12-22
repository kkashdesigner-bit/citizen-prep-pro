import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const LANG = { t: (k: string) => k, language: 'fr' };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));

import MockExamBanner from '@/components/learn/MockExamBanner';

const e = (date: string, score: number, extra: Record<string, unknown> = {}) =>
  ({ date, score, totalQuestions: 40, passed: score >= 32, mode: 'exam', ...extra });

describe('MockExamBanner', () => {
  it('shows the newest mock exam result', () => {
    render(<MockExamBanner examHistory={[e('2026-11-01T09:00:00Z', 20), e('2026-12-20T09:00:00Z', 36)] as any} onStart={() => {}} />);
    expect(screen.getByText(/dashboard\.mock\.last/).textContent).toContain('36/40');
  });

  it('ignores a newer theme, class, demo or training quiz', () => {
    render(<MockExamBanner examHistory={[
      e('2026-12-20T09:00:00Z', 36),
      e('2026-12-21T09:00:00Z', 5, { category: 'Rights and duties' }),
      e('2026-12-21T10:00:00Z', 6, { classId: 'c1' }),
      e('2026-12-21T11:00:00Z', 7, { mode: 'demo' }),
      e('2026-12-21T12:00:00Z', 8, { mode: 'training' }),
    ] as any} onStart={() => {}} />);
    expect(screen.getByText(/dashboard\.mock\.last/).textContent).toContain('36/40');
  });
});
