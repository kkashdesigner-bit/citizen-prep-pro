import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

// The dashboard chip shows the consent line, which links to the CGV page.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter });

const DICT: Record<string, string> = {
  'access.chip.lifetime': 'Accès à vie',
  'access.chip.until': "Accès jusqu'au {date}",
  'access.chip.renews': 'Renouvellement le {date}',
  'access.chip.activeUntil': "Actif jusqu'au {date}",
  'access.chip.cancel': 'Résilier',
  'access.chip.endsBeforeExam': 'Votre pass se termine avant votre examen',
  'access.chip.extend': 'Prolonger',
  'access.chip.extendMonth': "Prolonger d'un mois – {price}",
  'pricing.consent': "En achetant, vous demandez l'accès immédiat et renoncez à votre droit de rétractation de 14 jours.",
  'pricing.consent.terms': 'Voir les CGV',
};
const CONSENT = /renoncez à votre droit de rétractation/;

let lang = 'fr';
let sub: any;
const chooseMock = vi.fn(async (..._a: any[]) => undefined);
const trackMock = vi.fn((..._a: any[]) => undefined);

vi.mock('@/contexts/LanguageContext', () => ({
  useLanguage: () => ({ t: (k: string) => DICT[k] ?? k, language: lang }),
}));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => sub }));
let ownBusy: string | null = null;
vi.mock('@/hooks/usePlanCheckout', () => ({ usePlanCheckout: () => ({ busyOffer: ownBusy, choose: (...a: any[]) => chooseMock(...a) }) }));
vi.mock('@/lib/analytics', () => ({ track: (...a: any[]) => trackMock(...a) }));

import AccessChip from './AccessChip';

const paid = (level: 'essentiel' | 'complet', until: string | null, extra: any = {}) => ({
  level, accessUntil: until ? new Date(until) : null, isLifetime: false, loading: false, ...extra,
});

describe('AccessChip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    lang = 'fr';
    ownBusy = null;
    chooseMock.mockClear();
    trackMock.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('lifetime: "Accès à vie"', () => {
    sub = { level: 'complet', accessUntil: null, isLifetime: true, loading: false };
    render(<AccessChip kind="lifetime" examDate="2027-06-01" />);
    expect(screen.getByText('Accès à vie')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('free: renders nothing', () => {
    sub = { level: 'free', accessUntil: null, isLifetime: false, loading: false };
    const { container } = render(<AccessChip kind="free" examDate="2027-06-01" />);
    expect(container.innerHTML).toBe('');
  });

  it('loading: renders nothing', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z', { loading: true });
    const { container } = render(<AccessChip kind="pass" />);
    expect(container.innerHTML).toBe('');
  });

  it('access until on/after the exam: "Accès jusqu\'au <date>" in French, no button', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-03-01" />);
    expect(screen.getByText("Accès jusqu'au 15 mars 2027")).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['mars 2027', '', '31/02/2027'])('unreadable exam date %j: plain "until" state, no warning', (raw) => {
    sub = paid('essentiel', '2027-03-15T12:00:00Z');
    const { container } = render(<AccessChip kind="pass" examDate={raw} />);
    expect(screen.getByText("Accès jusqu'au 15 mars 2027")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/NaN|Invalid/);
  });

  it('day-first exam date after the pass end: still warns', () => {
    sub = paid('essentiel', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="20/05/2027" />);
    expect(screen.getByText(/access.chip.endsBeforeExam|se termine avant votre examen/)).toBeInTheDocument();
  });

  it('no exam date: plain "until" state', () => {
    sub = paid('essentiel', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate={null} />);
    expect(screen.getByText("Accès jusqu'au 15 mars 2027")).toBeInTheDocument();
  });

  it('formats the date in English', () => {
    lang = 'en';
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" />);
    expect(screen.getByText(/15 March 2027/)).toBeInTheDocument();
  });

  it('pass ends before the exam: warning + "Prolonger" starts the extension checkout', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getByText('Votre pass se termine avant votre examen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Prolonger' }));
    expect(chooseMock).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
    expect(trackMock).toHaveBeenCalledWith('pass_extended', { level: 'complet' });
  });

  it('essentiel pass ending in 5 days: "Prolonger d\'un mois – 9,99 €", checkout Complet extension', () => {
    sub = paid('essentiel', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" />);
    expect(screen.queryByText(/6,99/)).toBeNull();
    const btn = screen.getByRole('button', { name: "Prolonger d'un mois – 9,99 €" });
    fireEvent.click(btn);
    expect(chooseMock).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
    expect(trackMock).toHaveBeenCalledWith('pass_extended', { level: 'essentiel' });
    expect(screen.getByText("Accès jusqu'au 15 janvier 2027")).toBeInTheDocument();
  });

  it('more than 7 days left and no exam conflict: no extension button', () => {
    sub = paid('essentiel', '2027-01-25T12:00:00Z');
    render(<AccessChip kind="pass" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('monthly: "Renouvellement le {date}" from accessUntil, no exam warning, no button', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" examDate="2027-01-12" />);
    expect(screen.getByText('Renouvellement le 15 janvier 2027')).toBeInTheDocument();
    expect(screen.queryByText(/jusqu'au/)).toBeNull();
    expect(screen.queryByText('Votre pass se termine avant votre examen')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('monthly on the dashboard: a "Résilier" link to the cancel confirmation in Settings', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" examDate="2027-05-20" />);
    expect(screen.getByRole('link', { name: 'Résilier' })).toHaveAttribute('href', '/settings?tab=subscription&cancel=1');
  });

  it('monthly with showCancelLink={false}: renewal date, no link', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" showCancelLink={false} />);
    expect(screen.getByText('Renouvellement le 15 janvier 2027')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('monthly: the billing period end wins over accessUntil for the renewal date', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" periodEnd={new Date('2027-02-03T12:00:00Z')} />);
    expect(screen.getByText('Renouvellement le 3 février 2027')).toBeInTheDocument();
  });

  it('monthly with a pending cancellation: "Actif jusqu\'au {date}", no cancel link', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" cancelPending periodEnd={new Date('2027-02-03T12:00:00Z')} />);
    expect(screen.getByText("Actif jusqu'au 3 février 2027")).toBeInTheDocument();
    expect(screen.queryByText(/Renouvellement/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('monthly with a pending cancellation and no billing date: falls back to accessUntil', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="monthly" cancelPending />);
    expect(screen.getByText("Actif jusqu'au 15 janvier 2027")).toBeInTheDocument();
  });

  it('pass: no cancel link and no renewal wording', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-03-01" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(/Renouvellement/)).toBeNull();
  });

  it('unknown kind: plain "until" date, no pass messaging', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="unknown" examDate="2027-05-20" />);
    expect(screen.getByText("Accès jusqu'au 15 janvier 2027")).toBeInTheDocument();
    expect(screen.queryByText('Votre pass se termine avant votre examen')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('pass ends before the exam: the end date stays visible next to the warning', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getByText("Accès jusqu'au 15 mars 2027")).toBeInTheDocument();
  });

  it('expired pass: date only, no ending-soon button', () => {
    sub = paid('essentiel', '2027-01-09T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getByText("Accès jusqu'au 9 janvier 2027")).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('ending soon AND before the exam: warning, date and one "Prolonger d\'un mois" button', () => {
    sub = paid('essentiel', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getByText('Votre pass se termine avant votre examen')).toBeInTheDocument();
    expect(screen.getByText("Accès jusqu'au 15 janvier 2027")).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: "Prolonger d'un mois – 9,99 €" })).toBeInTheDocument();
  });

  it('7 days or less left on Complet: "Prolonger d\'un mois – 9,99 €" button', () => {
    sub = paid('complet', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" />);
    fireEvent.click(screen.getByRole('button', { name: "Prolonger d'un mois – 9,99 €" }));
    expect(chooseMock).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
  });

  it('the extension price is the sold one, SOLD.extension (English formatting)', () => {
    lang = 'en';
    sub = paid('essentiel', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" />);
    expect(screen.getByRole('button', { name: /9\.99/ })).toBeInTheDocument();
  });

  it('pass ends before the exam on Essentiel: "Prolonger" buys the Complet extension', () => {
    sub = paid('essentiel', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    fireEvent.click(screen.getByRole('button', { name: 'Prolonger' }));
    expect(chooseMock).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
  });

  it('shared checkout (Settings): onExtend is used and busy from elsewhere disables the button', () => {
    const onExtend = vi.fn();
    sub = paid('complet', '2027-03-15T12:00:00Z');
    const { rerender } = render(<AccessChip kind="pass" examDate="2027-05-20" onExtend={onExtend} busyOffer={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Prolonger' }));
    expect(onExtend).toHaveBeenCalledWith({ level: 'complet', offer: 'extension' });
    expect(chooseMock).not.toHaveBeenCalled();
    rerender(<AccessChip kind="pass" examDate="2027-05-20" onExtend={onExtend} busyOffer="lifetime" />);
    expect(screen.getByRole('button', { name: 'Prolonger' })).toBeDisabled();
  });

  it('self-contained (dashboard): its own busy state disables the button', () => {
    ownBusy = 'extension';
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getByRole('button')).toBeDisabled();
  });
});

describe('AccessChip: withdrawal-right consent next to the Prolonger button', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    lang = 'fr';
    ownBusy = null;
  });
  afterEach(() => { vi.useRealTimers(); });

  it('dashboard chip: the consent line and CGV link sit with the Prolonger button', () => {
    sub = paid('essentiel', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Voir les CGV' })).toHaveAttribute('href', '/terms');
  });

  it('dashboard chip, pass ending before the exam: consent shown too', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-05-20" />);
    expect(screen.getAllByText(CONSENT)).toHaveLength(1);
  });

  it('nothing to buy (no Prolonger button): no consent', () => {
    sub = paid('complet', '2027-03-15T12:00:00Z');
    render(<AccessChip kind="pass" examDate="2027-03-01" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(CONSENT)).toBeNull();
  });

  it('showConsent={false} (Settings card shows it once already): no consent in the chip', () => {
    sub = paid('essentiel', '2027-01-15T12:00:00Z');
    render(<AccessChip kind="pass" onExtend={vi.fn()} showConsent={false} />);
    expect(screen.getByRole('button')).toBeInTheDocument();
    expect(screen.queryByText(CONSENT)).toBeNull();
  });
});
