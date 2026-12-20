import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';

const FR: Record<string, string> = {
  'pricing.monthly.note': "S'arrête automatiquement après votre examen",
  'pricing.badge.popular': 'Le plus choisi',
  'pricing.switch': 'Sans traduction ? Essentiel, moins cher',
  'pricing.lifetime.banner': 'Plusieurs étapes à passer ? Accès à vie – 69,99 €',
  'pricing.trial': 'Essai gratuit 3 jours',
  'pricing.perMonth': '≈ {price}/mois',
  'pricing.lifetime.active': 'Accès à vie actif',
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
    expect(trackMock).toHaveBeenCalledWith('plan_selected', { level: 'complet', offer: 'pass_3m' });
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
