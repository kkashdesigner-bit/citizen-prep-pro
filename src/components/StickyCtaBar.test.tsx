import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const DICT: Record<string, string> = {
  'landing.sticky.subtitle': 'Accès à vie à {price} — un seul paiement, toutes vos étapes couvertes.',
};
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => DICT[k] ?? k, language: 'fr' }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ isStandardOrAbove: false, loading: false }) }));

import StickyCtaBar from './StickyCtaBar';

describe('StickyCtaBar', () => {
  it('fills the lifetime price from SOLD (never typed into the copy)', () => {
    Object.defineProperty(window, 'scrollY', { value: 1000, configurable: true });
    render(<MemoryRouter><StickyCtaBar /></MemoryRouter>);
    expect(screen.getByText('Accès à vie à 69,99 € — un seul paiement, toutes vos étapes couvertes.')).toBeInTheDocument();
  });
});
