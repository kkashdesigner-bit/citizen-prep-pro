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
  'settings.plan.addTranslation': 'Ajouter la traduction',
  'settings.plan.buyLifetime': 'Accès à vie – {price}',
  'settings.plan.price.oneTime': '{price} · paiement unique',
  'settings.plan.renewsOn': 'Renouvellement le {date}',
  'pricing.consent': "En achetant, vous demandez l'accès immédiat et renoncez à votre droit de rétractation de 14 jours.",
  'pricing.consent.terms': 'Voir les CGV',
};

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => DICT[k] ?? k, language: 'fr' }) }));
// No path from this card may reach the disabled change_plan action.
const changePlanMock = vi.fn();
vi.mock('@/lib/billing', () => ({ changePlan: (...a: unknown[]) => changePlanMock(...a) }));
let chipProps: any = null;
vi.mock('@/components/AccessChip', () => ({ default: (p: any) => { chipProps = p; return <div data-testid="access-chip">{p.examDate ?? ''}</div>; } }));

import PlanCard, { type PlanCardProps } from './PlanCard';

const handlers = { onManage: vi.fn(), onCancel: vi.fn(), onCheckout: vi.fn() };
const base: Omit<PlanCardProps, 'level' | 'kind'> = { cancelPending: false, periodEnd: null, billingLoading: false, ...handlers };

describe('PlanCard', () => {
  beforeEach(() => { chipProps = null; changePlanMock.mockClear(); Object.values(handlers).forEach((h) => h.mockClear()); });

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

  it('legacy Essentiel monthly: "Ajouter la traduction" buys the Complet 3-month pass, plus lifetime', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la traduction' }));
    expect(handlers.onCheckout).toHaveBeenLastCalledWith({ level: 'complet', offer: 'pass_3m' });
    fireEvent.click(screen.getByRole('button', { name: 'Accès à vie – 69,99 €' }));
    expect(handlers.onCheckout).toHaveBeenLastCalledWith({ level: 'complet', offer: 'lifetime' });
    expect(screen.getByText('settings.plan.lifetimeStopsMonthly')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.cancel')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.queryByText(/Passer à/)).toBeNull();
  });

  it('Complet monthly: lifetime, cancel and manage; no translation add-on, no plan change', () => {
    render(<PlanCard {...base} level="complet" kind="monthly" />);
    expect(screen.getByRole('button', { name: 'Accès à vie – 69,99 €' })).toBeInTheDocument();
    expect(screen.getByText('settings.plan.cancel')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.queryByText('Ajouter la traduction')).toBeNull();
    expect(screen.queryByText(/Passer à/)).toBeNull();
  });

  it.each([
    ['essentiel', 'monthly'], ['complet', 'monthly'], ['essentiel', 'pass'], ['complet', 'pass'],
    ['complet', 'lifetime'], ['free', 'free'], ['complet', 'unknown'],
  ] as const)('%s %s: no button reaches changePlan, no "Passer à"', (level, kind) => {
    render(<PlanCard {...base} level={level} kind={kind} />);
    for (const btn of screen.queryAllByRole('button')) fireEvent.click(btn);
    expect(changePlanMock).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/Passer à/);
    for (const [sel] of handlers.onCheckout.mock.calls) expect(sel.level).toBe('complet');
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

  it('pass: the access chip shares the card checkout (kind, handler, busy state) and leaves the consent to the card', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" busyOffer="pass_3m" />);
    expect(chipProps.kind).toBe('pass');
    expect(chipProps.busyOffer).toBe('pass_3m');
    expect(chipProps.showConsent).toBe(false);
    chipProps.onExtend({ level: 'complet', offer: 'extension' });
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
  });

  it('monthly with cancellation pending: manage only, "active until"', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" cancelPending periodEnd="1 janvier 2027" />);
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.status.activeUntil')).toBeInTheDocument();
    // Purchases stay available, like lifetime: translation is added with the Complet pass.
    expect(screen.getByText('Ajouter la traduction')).toBeInTheDocument();
  });

  it('no Stripe customer: "manage billing" is hidden', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" noCustomer />);
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
  });

  it('trial: shows the trial end date', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" trialEnd="23 décembre 2026" />);
    expect(screen.getByText('settings.plan.trialUntil')).toBeInTheDocument();
  });

  it('pass on Essentiel: access chip, "Ajouter la traduction" (Complet 3-month pass) + lifetime, never cancel', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" examDate="2027-05-01" />);
    expect(screen.getByText('Essentiel')).toBeInTheDocument();
    expect(screen.getByTestId('access-chip')).toHaveTextContent('2027-05-01');
    fireEvent.click(screen.getByText('Ajouter la traduction'));
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'pass_3m' });
    fireEvent.click(screen.getByText('Accès à vie – 69,99 €'));
    expect(handlers.onCheckout).toHaveBeenCalledWith({ level: 'complet', offer: 'lifetime' });
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
    expect(screen.queryByText('settings.plan.upgradePass')).toBeNull();
  });

  it('pass on Complet: no translation add-on, lifetime still offered', () => {
    render(<PlanCard {...base} level="complet" kind="pass" />);
    expect(screen.queryByText('Ajouter la traduction')).toBeNull();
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

  it('legacy Essentiel monthly: once, above the translation add-on and the lifetime purchase', () => {
    render(<PlanCard {...base} level="essentiel" kind="monthly" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    expect(isBefore(screen.getByText(CONSENT), screen.getByText('Ajouter la traduction'))).toBe(true);
  });

  it('monthly: once, above the lifetime purchase, with the CGV link', () => {
    render(<PlanCard {...base} level="complet" kind="monthly" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    expect(isBefore(screen.getByText(CONSENT), screen.getByText('Accès à vie – 69,99 €'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it('pass: once, above the extension chip, the translation add-on and the lifetime purchase', () => {
    render(<PlanCard {...base} level="essentiel" kind="pass" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    const consent = screen.getByText(CONSENT);
    expect(isBefore(consent, screen.getByTestId('access-chip'))).toBe(true);
    expect(isBefore(consent, screen.getByText('Ajouter la traduction'))).toBe(true);
    expect(isBefore(consent, screen.getByText('Accès à vie – 69,99 €'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it.each(['lifetime', 'free', 'unknown'] as const)('%s: nothing to buy here, no consent', (kind) => {
    render(<PlanCard {...base} level={kind === 'free' ? 'free' : 'complet'} kind={kind} />);
    expect(screen.queryByText(CONSENT)).toBeNull();
  });
});
