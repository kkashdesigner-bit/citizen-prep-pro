import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

// PricingGrid links to the CGV page, so it renders inside a router.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter });

const FR: Record<string, string> = {
  'pricing.monthly.note': "S'arrête automatiquement après votre examen",
  'pricing.badge.popular': 'Le plus choisi',
  'pricing.badge.recommended': 'Recommandé pour votre examen du {date}',
  'pricing.switch': 'Sans traduction ? Essentiel, moins cher',
  'pricing.lifetime.banner': 'Plusieurs étapes à passer ? Accès à vie – 69,99 €',
  'pricing.trial': 'Essai gratuit 3 jours',
  'pricing.perMonth': '≈ {price}/mois',
  'pricing.lifetime.active': 'Accès à vie actif',
  'pricing.consent': "En achetant, vous demandez l'accès immédiat et renoncez à votre droit de rétractation de 14 jours.",
  'pricing.consent.terms': 'Voir les CGV',
  'pricing.ttc': 'Prix TTC',
  'pricing.payment.methods': 'Carte, Apple Pay, Google Pay',
};
const lang = { t: (k: string) => FR[k] ?? k, language: 'fr' };
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => lang }));

const FREE = { level: 'free', isLifetime: false, isComplet: false, isEssentielOrAbove: false, loading: false };
let sub: any = FREE;
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));

const trackMock = vi.fn();
vi.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => trackMock(...a) }));

import PricingGrid from './PricingGrid';

const priceText = (offer: string) => within(screen.getByTestId(`plan-${offer}`)).getByTestId('price').textContent;

describe('PricingGrid', () => {
  beforeEach(() => { sub = FREE; trackMock.mockClear(); });

  it('renders nothing while access is loading (no offers flash for a lifetime owner)', () => {
    sub = { ...FREE, loading: true };
    const { container } = render(<PricingGrid onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the three Complet cards by default', () => {
    render(<PricingGrid onSelect={() => {}} />);
    expect(priceText('monthly')).toBe('11,99 €');
    expect(priceText('pass_3m')).toBe('29,99 €');
    expect(priceText('pass_exam')).toBe('44,99 €');
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Le plus choisi')).toBeInTheDocument();
    const monthly = within(screen.getByTestId('plan-monthly'));
    expect(monthly.getByText("S'arrête automatiquement après votre examen")).toBeInTheDocument();
    expect(monthly.getByText('Essai gratuit 3 jours')).toBeInTheDocument();
    expect(screen.getAllByText('Essai gratuit 3 jours')).toHaveLength(1);
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('≈ 10,00 €/mois')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-pass_exam')).getByText('≈ 7,50 €/mois')).toBeInTheDocument();
  });

  it('the switch swaps to the Essentiel prices', () => {
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.getByText('Sans traduction ? Essentiel, moins cher')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch'));
    expect(priceText('monthly')).toBe('7,99 €');
    expect(priceText('pass_3m')).toBe('19,99 €');
    expect(priceText('pass_exam')).toBe('29,99 €');
    expect(screen.getByText('≈ 6,66 €/mois')).toBeInTheDocument();
    expect(screen.getByText('≈ 5,00 €/mois')).toBeInTheDocument();
  });

  it('the lifetime banner shows 69,99 € and selects Complet lifetime', () => {
    const onSelect = vi.fn();
    render(<PricingGrid onSelect={onSelect} />);
    const banner = screen.getByTestId('plan-lifetime');
    expect(banner.textContent).toContain('69,99 €');
    fireEvent.click(banner);
    expect(onSelect).toHaveBeenCalledWith({ level: 'complet', offer: 'lifetime' });
  });

  it('has no crossed-out price anywhere', () => {
    const { container } = render(<PricingGrid onSelect={() => {}} />);
    fireEvent.click(screen.getByRole('switch'));
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(String((el as HTMLElement).className)).not.toMatch(/line-through/);
      expect((el as HTMLElement).style?.textDecoration ?? '').not.toMatch(/line-through/);
      expect(getComputedStyle(el).textDecoration).not.toMatch(/line-through/);
    }
  });

  it('clicking the 3-month card selects Complet pass_3m and tracks it', () => {
    const onSelect = vi.fn();
    render(<PricingGrid onSelect={onSelect} />);
    fireEvent.click(within(screen.getByTestId('plan-pass_3m')).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith({ level: 'complet', offer: 'pass_3m' });
    expect(trackMock).toHaveBeenCalledWith('plan_selected', { level: 'complet', offer: 'pass_3m', recommended: 'no' });
  });

  it('after the switch, a card selects the Essentiel offer', () => {
    const onSelect = vi.fn();
    render(<PricingGrid onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(within(screen.getByTestId('plan-monthly')).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith({ level: 'essentiel', offer: 'monthly' });
  });

  it('requiredLevel complet: starts on Complet and hides the Essentiel switch', () => {
    render(<PricingGrid onSelect={() => {}} requiredLevel="complet" defaultLevel="essentiel" />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(priceText('monthly')).toBe('11,99 €');
  });

  it('a Complet user sees no Essentiel switch', () => {
    sub = { level: 'complet', isLifetime: false, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Sans traduction ? Essentiel, moins cher')).toBeNull();
  });

  it('a lifetime user only sees the active lifetime state', () => {
    sub = { level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.getByText('Accès à vie actif')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByTestId('plan-monthly')).toBeNull();
    expect(document.body.textContent).not.toMatch(/€/);
  });
});

describe('PricingGrid: plan recommended from the exam date', () => {
  // 2027-01-10, noon in Paris.
  beforeEach(() => {
    sub = FREE; trackMock.mockClear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T11:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  const highlighted = () => ['monthly', 'pass_3m', 'pass_exam'].filter((o) =>
    String(screen.getByTestId(`plan-${o}`).className).includes('border-2'));

  it('6 weeks away → the 3-month card is recommended, with the exam date', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2027-02-21" />);
    const card = within(screen.getByTestId('plan-pass_3m'));
    expect(card.getByText('Recommandé pour votre examen du 21 février 2027')).toBeInTheDocument();
    expect(screen.queryByText('Le plus choisi')).toBeNull();
    expect(highlighted()).toEqual(['pass_3m']);
  });

  it('20 days away → the monthly card is recommended', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2027-01-30" />);
    expect(within(screen.getByTestId('plan-monthly')).getByText('Recommandé pour votre examen du 30 janvier 2027')).toBeInTheDocument();
    expect(screen.queryByText('Le plus choisi')).toBeNull();
    expect(highlighted()).toEqual(['monthly']);
  });

  it('120 days away → the pass until the exam is recommended', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2027-05-10" />);
    expect(within(screen.getByTestId('plan-pass_exam')).getByText('Recommandé pour votre examen du 10 mai 2027')).toBeInTheDocument();
    expect(highlighted()).toEqual(['pass_exam']);
  });

  it('no date → "Le plus choisi" on the 3-month card, nothing recommended', () => {
    render(<PricingGrid onSelect={() => {}} examDate={null} />);
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Le plus choisi')).toBeInTheDocument();
    expect(screen.queryByText(/Recommandé pour/)).toBeNull();
    expect(highlighted()).toEqual(['pass_3m']);
  });

  it('past date → today\'s behaviour ("Le plus choisi" on the 3-month card)', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2026-12-01" />);
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Le plus choisi')).toBeInTheDocument();
    expect(screen.queryByText(/Recommandé pour/)).toBeNull();
  });

  it('tracks whether the chosen card is the recommended one', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2027-01-30" />);
    fireEvent.click(within(screen.getByTestId('plan-monthly')).getByRole('button'));
    expect(trackMock).toHaveBeenLastCalledWith('plan_selected', { level: 'complet', offer: 'monthly', recommended: 'yes' });
    fireEvent.click(within(screen.getByTestId('plan-pass_exam')).getByRole('button'));
    expect(trackMock).toHaveBeenLastCalledWith('plan_selected', { level: 'complet', offer: 'pass_exam', recommended: 'no' });
    fireEvent.click(screen.getByTestId('plan-lifetime'));
    expect(trackMock).toHaveBeenLastCalledWith('plan_selected', { level: 'complet', offer: 'lifetime', recommended: 'no' });
  });
});

describe('PricingGrid: withdrawal-right consent', () => {
  beforeEach(() => { sub = FREE; });

  it('shows the consent once, above the cards and the lifetime banner, with a CGV link', () => {
    render(<PricingGrid onSelect={() => {}} />);
    const consent = screen.getByText("En achetant, vous demandez l'accès immédiat et renoncez à votre droit de rétractation de 14 jours.");
    expect(screen.getAllByText(/renoncez à votre droit de rétractation/)).toHaveLength(1);
    const before = (other: HTMLElement) =>
      !!(consent.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(screen.getByTestId('plan-monthly'))).toBe(true);
    expect(before(screen.getByTestId('plan-lifetime'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it('a lifetime owner (nothing to buy) sees no consent', () => {
    sub = { level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.queryByText(/renoncez à votre droit de rétractation/)).toBeNull();
  });
});

describe('PricingGrid: footer under the offers', () => {
  beforeEach(() => { sub = FREE; });
  const after = (el: HTMLElement) =>
    !!(screen.getByTestId('plan-lifetime').compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('"Prix TTC" under the cards, small and muted', () => {
    render(<PricingGrid onSelect={() => {}} />);
    const ttc = screen.getByText('Prix TTC');
    expect(after(ttc)).toBe(true);
    expect(ttc.className).toMatch(/text-xs/);
    expect(ttc.className).toMatch(/text-slate-500/);
  });

  it('lifetime owner: no "Prix TTC"', () => {
    sub = { level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.queryByText('Prix TTC')).toBeNull();
  });
});

describe('PricingGrid: payment methods', () => {
  beforeEach(() => { sub = FREE; });

  it('"Carte, Apple Pay, Google Pay" under the buy buttons, text only (no brand logos)', () => {
    render(<PricingGrid onSelect={() => {}} />);
    const line = screen.getByText('Carte, Apple Pay, Google Pay');
    expect(!!(screen.getByTestId('plan-lifetime').compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(line.closest('[data-testid="payment-methods"]')?.querySelector('img')).toBeNull();
  });

  it('lifetime owner: no payment methods line', () => {
    sub = { level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.queryByText('Carte, Apple Pay, Google Pay')).toBeNull();
  });
});
