import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

// PlanCard links to the CGV page, so it renders inside a router.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter });

const DICT: Record<string, string> = {
  'plan.free': 'Gratuit',
  'plan.essentiel': 'Essentiel',
  'plan.complet': 'Complet',
  'plan.lifetime': 'Accès à vie',
  'settings.plan.perMonth': '{price}/mois',
  'settings.plan.changeTo': 'Passer à {plan} – {price}/mois',
  'settings.plan.buyLifetime': 'Accès à vie – {price}',
  'settings.plan.price.oneTime': '{price} · paiement unique',
  'settings.plan.renewsOn': 'Renouvellement le {date}',
  'pricing.consent': "En achetant, vous demandez l'accès immédiat et renoncez à votre droit de rétractation de 14 jours.",
  'pricing.consent.terms': 'Voir les CGV',
};

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => DICT[k] ?? k, language: 'fr' }) }));
let chipProps: any = null;
vi.mock('@/components/AccessChip', () => ({ default: (p: any) => { chipProps = p; return <div data-testid="access-chip">{p.examDate ?? ''}</div>; } }));

import PlanCard, { type PlanCardProps } from './PlanCard';

const handlers = { onManage: vi.fn(), onCancel: vi.fn(), onChangePlan: vi.fn(), onCheckout: vi.fn() };
const base: Omit<PlanCardProps, 'level' | 'kind'> = { cancelPending: false, periodEnd: null, billingLoading: false, ...handlers };

describe('PlanCard', () => {
  beforeEach(() => { chipProps = null; Object.values(handlers).forEach((h) => h.mockClear()); });

  it('lifetime: "Accès à vie", no subscription actions, nothing to buy', () => {
    const { container } = render(<PlanCard {...base} level="complet" kind="lifetime" />);
    expect(screen.getAllByText('Accès à vie').length).toBeGreaterThan(0);
    expect(screen.getByText('69,99 € · paiement unique')).toBeInTheDocument();
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
    expect(screen.queryByText(/Accès à vie – /)).toBeNull();
    expect(screen.getByText('settings.plan.lifetimeNote')).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(/Standard|Premium|30 €|6,99|10,99/);
  });

  it.each([
    ['essentiel', 'Essentiel', '7,99 €/mois'],
    ['complet', 'Complet', '11,99 €/mois'],
  ] as const)('monthly %s: level, price, manage + cancel', (level, label, price) => {
    render(<PlanCard {...base} level={level} kind="monthly" periodEnd="1 février 2027" />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(price)).toBeInTheDocument();
    expect(screen.getByText('Renouvellement le 1 février 2027')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.cancel')).toBeInTheDocument();
  });

  it('monthly Essentiel: change to Complet goes through change_plan', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" />);
    fireEvent.click(screen.getByText('Passer à Complet – 11,99 €/mois'));
    expect(handlers.onChangePlan).toHaveBeenCalledWith('complet');
    expect(handlers.onCheckout).not.toHaveBeenCalled();
  });

  it('monthly Complet: offers the change to Essentiel', () => {
    render(<PlanCard {...base} level="complet" kind="monthly" />);
    fireEvent.click(screen.getByText('Passer à Essentiel – 7,99 €/mois'));
    expect(handlers.onChangePlan).toHaveBeenCalledWith('essentiel');
  });

  it('monthly: lifetime offered through checkout, with the "monthly plan stops" line', () => {
    render(<PlanCard {...base} level="complet" kind="monthly" />);
    expect(screen.getByText('settings.plan.lifetimeStopsMonthly')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Accès à vie – 69,99 €'));
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'lifetime' });
  });

  it('pass: lifetime button without the "monthly plan stops" line', () => {
    render(<PlanCard {...base} level="complet" kind="pass" />);
    expect(screen.getByText('Accès à vie – 69,99 €')).toBeInTheDocument();
    expect(screen.queryByText('settings.plan.lifetimeStopsMonthly')).toBeNull();
  });

  it('pass: the access chip shares the card checkout (kind, handler, busy state)', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" busyOffer="upgrade_pass" />);
    expect(chipProps.kind).toBe('pass');
    expect(chipProps.busyOffer).toBe('upgrade_pass');
    chipProps.onExtend({ level: 'essentiel', offer: 'extension' });
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'essentiel', offer: 'extension' });
  });

  it('monthly with cancellation pending: manage only, "active until"', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" cancelPending periodEnd="1 janvier 2027" />);
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText(/Passer à Complet/)).toBeNull();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.status.activeUntil')).toBeInTheDocument();
  });

  it('no Stripe customer: "manage billing" is hidden', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" noCustomer />);
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
  });

  it('trial: shows the trial end date', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" trialEnd="23 décembre 2026" />);
    expect(screen.getByText('settings.plan.trialUntil')).toBeInTheDocument();
  });

  it('pass on Essentiel: access chip, upgrade to Complet + lifetime via checkout, never cancel', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" examDate="2027-05-01" />);
    expect(screen.getByText('Essentiel')).toBeInTheDocument();
    expect(screen.getByTestId('access-chip')).toHaveTextContent('2027-05-01');
    fireEvent.click(screen.getByText('settings.plan.upgradePass'));
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'upgrade_pass' });
    fireEvent.click(screen.getByText('Accès à vie – 69,99 €'));
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'lifetime' });
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
    expect(screen.queryByText(/Passer à Complet –/)).toBeNull();
  });

  it('pass on Complet: no upgrade_pass, lifetime still offered', () => {
    render(<PlanCard {...base} level="complet" kind="pass" />);
    expect(screen.queryByText('settings.plan.upgradePass')).toBeNull();
    expect(screen.getByText('Accès à vie – 69,99 €')).toBeInTheDocument();
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
  });

  it('free: "Gratuit", no subscription actions', () => {
    render(<PlanCard {...base} level="free" kind="free" />);
    expect(screen.getAllByText('Gratuit').length).toBeGreaterThan(0);
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
  });

  it('unknown (billing status loading): level only, no actions', () => {
    render(<PlanCard {...base} level="complet" kind="unknown" />);
    expect(screen.getByText('Complet')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('PlanCard: withdrawal-right consent above the purchase buttons', () => {
  const CONSENT = /renoncez à votre droit de rétractation/;
  const isBefore = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('monthly: once, above the lifetime purchase, with the CGV link', () => {
    render(<PlanCard {...base} level="complet" kind="monthly" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    expect(isBefore(screen.getByText(CONSENT), screen.getByText('Accès à vie – 69,99 €'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it('pass: once, above the extension chip, the upgrade and the lifetime purchase', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    const consent = screen.getByText(CONSENT);
    expect(isBefore(consent, screen.getByTestId('access-chip'))).toBe(true);
    expect(isBefore(consent, screen.getByText('settings.plan.upgradePass'))).toBe(true);
    expect(isBefore(consent, screen.getByText('Accès à vie – 69,99 €'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it.each(['lifetime', 'free', 'unknown'] as const)('%s: nothing to buy here, no consent', (kind) => {
    render(<PlanCard {...base} level={kind === 'free' ? 'free' : 'complet'} kind={kind} />);
    expect(screen.queryByText(CONSENT)).toBeNull();
  });
});
