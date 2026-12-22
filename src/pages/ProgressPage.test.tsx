import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const H = vi.hoisted(() => ({ history: [] as any[] }));

vi.mock('@/integrations/supabase/client', () => {
  const mk = (table: string) => {
    const b: any = {};
    ['select', 'eq', 'maybeSingle'].forEach((m) => { b[m] = () => b; });
    b.then = (res: any, rej: any) => Promise.resolve(
      table === 'profiles' ? { data: { exam_history: H.history }, error: null }
        : table === 'lessons' ? { data: null, count: 0, error: null }
          : { data: [], error: null },
    ).then(res, rej);
    return b;
  };
  return { supabase: { from: (t: string) => mk(t) } };
});
const AUTH = { user: { id: 'u1' }, loading: false };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));
const SUB = { tier: 'premium', isPremium: true, loading: false };
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => SUB }));
const LANG = { t: (k: string) => k, language: 'fr', setLanguage: () => {} };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => LANG }));
vi.mock('@/components/learn/LearnSidebar', () => ({ default: () => null }));
vi.mock('@/components/SubscriptionGate', () => ({ default: () => null }));
// Charts need a real layout engine; their data is covered by the summary tests
vi.mock('recharts', () => {
  const Box = ({ children }: any) => <div>{children}</div>;
  return { BarChart: Box, Bar: Box, XAxis: () => null, YAxis: () => null, Tooltip: () => null, ResponsiveContainer: Box, CartesianGrid: () => null, Cell: () => null };
});

import ProgressPage from '@/pages/ProgressPage';

const stat = (label: string) => screen.getByText(label).previousElementSibling!.textContent;

describe('progress page', () => {
  it('shows time and themes from new entries and copes with older ones', async () => {
    H.history = [
      { date: '2026-01-01', score: 30, totalQuestions: 40, passed: false },
      { date: '2026-01-02', score: 0, totalQuestions: 0, passed: false },
      { id: 'n1', date: '2026-12-01', score: 32, totalQuestions: 40, passed: true, timeSpent: 1500,
        categoryBreakdown: { 'Rights and duties': { correct: 7, total: 8 } } },
    ];
    render(<MemoryRouter><ProgressPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('Votre progression')).toBeTruthy());
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    expect(stat('Temps d\'étude')).toBe('25m');
    expect(stat('Préparation')).toBe('78%');
    expect(stat('Précision Max')).toBe('80%');
    expect(screen.getByText('7/8 (88%)')).toBeTruthy();
  });
});
