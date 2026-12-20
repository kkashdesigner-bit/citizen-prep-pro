import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr', setLanguage: vi.fn() }) }));
const USER = { id: 'u1', email: 'x@y.z' };
const AUTH = { user: USER, displayName: 'X', avatarUrl: null };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => AUTH }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null, loading: false }) }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ level: 'complet', isLifetime: false }) }));
vi.mock('@/hooks/useDashboardStats', () => ({ useDashboardStats: () => ({ domainMastery: [], successRate: 0 }) }));
vi.mock('@/components/notifications/NotificationBell', () => ({ default: () => null }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { signOut: vi.fn() } } }));

import LearnSidebar from './LearnSidebar';

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

describe('LearnSidebar', () => {
  it('"Paramètres" opens Settings on the subscription tab', () => {
    render(
      <MemoryRouter initialEntries={['/learn']}>
        <LearnSidebar />
        <Routes><Route path="*" element={<Where />} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Paramètres' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/settings?tab=billing');
  });

  it('"Paramètres" shows as active on /settings?tab=billing', () => {
    render(
      <MemoryRouter initialEntries={['/settings?tab=billing']}>
        <LearnSidebar />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Paramètres' }).className).toContain('text-[#0055A4]');
  });
});
