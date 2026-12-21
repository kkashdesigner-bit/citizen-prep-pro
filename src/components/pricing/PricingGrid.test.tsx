import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// PricingGrid links to the CGV page, so it renders inside a router.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter });

// The monthly card line comes from the real French dictionary (first block).
const MONTHLY_LINE = readFileSync(join(__dirname, '../../contexts/LanguageContext.tsx'), 'utf8')
  .match(/'pricing\.monthly\.line':\s*"([^"]*)"/)![1];

const FR: Record<string, string> = {
  'pricing.badge.popular': 'Le plus choisi',
  'pricing.badge.recommended': 'Recommandé pour votre examen du {date}',
  'pricing.monthly.title': 'Mensuel',
  'pricing.monthly.line': MONTHLY_LINE,
  'pricing.pass3.title': 'Pass 3 mois',
  'pricing.pass3.line': 'Sans abonnement',
  'pricing.lifetime.title': 'À vie',
  'pricing.lifetime.line': 'Toutes les étapes : CSP, carte de résident, naturalisation',
  'pricing.allIncluded': 'Tout est inclus, avec la traduction dans votre langue',
  'pricing.period.month': '/mois',
  'pricing.choose': 'Choisir',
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

const OFFERS = ['monthly', 'pass_3m', 'lifetime'] as const;
const priceText = (offer: string) => within(screen.getByTestId(`plan-${offer}`)).getByTestId('price').textContent;
const cards = () => screen.getAllByTestId(/^plan-/);

describe('PricingGrid', () => {
  beforeEach(() => { sub = FREE; trackMock.mockClear(); });

  it('the Mensuel card renews until cancelled: no commitment, cancel anytime, 3-day trial', () => {
    const { container } = render(<PricingGrid onSelect={() => {}} />);
    expect(within(screen.getByTestId('plan-monthly')).getByText("Sans engagement · résiliable à tout moment · 3 jours d'essai")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/arrête|après votre examen/i);
  });

  it('renders nothing while access is loading (no offers flash for a lifetime owner)', () => {
    sub = { ...FREE, loading: true };
    const { container } = render(<PricingGrid onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('exactly three Complet cards: 11,99 €, 29,99 €, 69,99 €', () => {
    render(<PricingGrid onSelect={() => {}} />);
    expect(cards().map((c) => c.getAttribute('data-testid'))).toEqual(['plan-monthly', 'plan-pass_3m', 'plan-lifetime']);
    expect(priceText('monthly')).toBe('11,99 €');
    expect(priceText('pass_3m')).toBe('29,99 €');
    expect(priceText('lifetime')).toBe('69,99 €');
    expect(within(screen.getByTestId('plan-monthly')).getByText('Mensuel')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-monthly')).getByText("Sans engagement · résiliable à tout moment · 3 jours d'essai")).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Pass 3 mois')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Sans abonnement')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-lifetime')).getByText('À vie')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-lifetime')).getByText('Toutes les étapes : CSP, carte de résident, naturalisation')).toBeInTheDocument();
  });

  it('no old or Essentiel price anywhere', () => {
    render(<PricingGrid onSelect={() => {}} />);
    const text = document.body.textContent ?? '';
    for (const re of [/(^|[^\d,])7,99/, /(^|[^\d,])19,99/, /(^|[^\d,])44,99/, /(^|[^\d,])6,99/, /(^|[^\d,])30\s*€/, /(^|[^\d,])99\s*€/]) {
      expect(text).not.toMatch(re);
    }
  });

  it('no Essentiel switch, no level choice, no "/mois" equivalent under the passes', () => {
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Essentiel/);
    for (const offer of ['pass_3m', 'lifetime']) {
      expect(screen.getByTestId(`plan-${offer}`).textContent).not.toMatch(/\/mois|≈/);
    }
    expect(screen.getByTestId('plan-monthly').textContent).toContain('/mois');
  });

  it('one line above the cards: everything included, with translation', () => {
    render(<PricingGrid onSelect={() => {}} />);
    const line = screen.getByText('Tout est inclus, avec la traduction dans votre langue');
    expect(!!(line.compareDocumentPosition(screen.getByTestId('plan-monthly')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('has no crossed-out price anywhere', () => {
    const { container } = render(<PricingGrid onSelect={() => {}} />);
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(String((el as HTMLElement).className)).not.toMatch(/line-through/);
      expect((el as HTMLElement).style?.textDecoration ?? '').not.toMatch(/line-through/);
      expect(getComputedStyle(el).textDecoration).not.toMatch(/line-through/);
    }
  });

  it.each(OFFERS)('the %s card selects Complet and tracks it', (offer) => {
    const onSelect = vi.fn();
    render(<PricingGrid onSelect={onSelect} />);
    fireEvent.click(within(screen.getByTestId(`plan-${offer}`)).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith({ level: 'complet', offer });
    expect(trackMock).toHaveBeenCalledWith('plan_selected', { level: 'complet', offer, recommended: 'no' });
  });

  it('a legacy Essentiel user sees the same three Complet cards', () => {
    sub = { level: 'essentiel', isLifetime: false, isComplet: false, isEssentielOrAbove: true, loading: false };
    const onSelect = vi.fn();
    render(<PricingGrid onSelect={onSelect} />);
    expect(cards()).toHaveLength(3);
    for (const offer of OFFERS) fireEvent.click(within(screen.getByTestId(`plan-${offer}`)).getByRole('button'));
    expect(onSelect.mock.calls.map((c) => c[0].level)).toEqual(['complet', 'complet', 'complet']);
  });

  it('busyOffer: its button spins and every button is disabled', () => {
    render(<PricingGrid onSelect={() => {}} busyOffer="lifetime" />);
    for (const offer of OFFERS) expect(within(screen.getByTestId(`plan-${offer}`)).getByRole('button')).toBeDisabled();
    expect(within(screen.getByTestId('plan-lifetime')).queryByText('Choisir')).toBeNull();
  });

  it('a lifetime user only sees the active lifetime state', () => {
    sub = { level: 'complet', isLifetime: true, isComplet: true, isEssentielOrAbove: true, loading: false };
    render(<PricingGrid onSelect={() => {}} />);
    expect(screen.getByText('Accès à vie actif')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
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

  const highlighted = () => ['monthly', 'pass_3m', 'lifetime'].filter((o) =>
    screen.getByTestId(`plan-${o}`).getAttribute('data-highlighted') === 'true');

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

  it('120 days away → the 3-month card is recommended', () => {
    render(<PricingGrid onSelect={() => {}} examDate="2027-05-10" />);
    expect(within(screen.getByTestId('plan-pass_3m')).getByText('Recommandé pour votre examen du 10 mai 2027')).toBeInTheDocument();
    expect(highlighted()).toEqual(['pass_3m']);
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
    fireEvent.click(within(screen.getByTestId('plan-pass_3m')).getByRole('button'));
    expect(trackMock).toHaveBeenLastCalledWith('plan_selected', { level: 'complet', offer: 'pass_3m', recommended: 'no' });
    fireEvent.click(within(screen.getByTestId('plan-lifetime')).getByRole('button'));
    expect(trackMock).toHaveBeenLastCalledWith('plan_selected', { level: 'complet', offer: 'lifetime', recommended: 'no' });
  });
});

describe('PricingGrid: withdrawal-right consent', () => {
  beforeEach(() => { sub = FREE; });

  it('shows the consent once, above the three cards, with a CGV link', () => {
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
