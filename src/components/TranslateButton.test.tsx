import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const USER = { id: 'u1', email: null };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER, loading: false }) }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }));
let sub: any = {};
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));
const checkoutMock = vi.fn(async (..._a: any[]) => 'failed');
vi.mock('@/hooks/useCheckout', () => ({ useCheckout: () => checkoutMock }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() }, from: vi.fn() } }));

import TranslateButton from './TranslateButton';

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname + l.search}</div>; }
const renderBtn = () => render(
  <MemoryRouter initialEntries={['/quiz']}>
    <Routes><Route path="*" element={<><TranslateButton questionId={1} onTranslated={() => {}} /><Where /></>} /></Routes>
  </MemoryRouter>,
);

describe('TranslateButton upsell', () => {
  beforeEach(() => checkoutMock.mockClear());

  it('a free user is sent to the Complet monthly checkout', async () => {
    sub = { isPremium: false, isEssentielOrAbove: false, level: 'free' };
    renderBtn();
    fireEvent.click(screen.getByText('Traduire'));
    fireEvent.click(screen.getByText('translate.upgradeCta'));
    await waitFor(() => expect(checkoutMock).toHaveBeenCalledWith({ level: 'complet', offer: 'monthly' }, { id: 'u1', email: null }));
  });

  it('a legacy Essentiel user is sent to Settings to add translation, never to a second checkout', () => {
    sub = { isPremium: false, isEssentielOrAbove: true, level: 'essentiel' };
    renderBtn();
    fireEvent.click(screen.getByText('Traduire'));
    fireEvent.click(screen.getByText('translate.upgradeCta'));
    expect(checkoutMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/settings?tab=billing');
  });
});
