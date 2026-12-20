import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Real French strings: LanguageContext is not mocked (no provider → French).
vi.mock('@/components/AccessChip', () => ({ default: () => <div data-testid="access-chip" /> }));

import PlanCard, { type PlanCardProps } from './PlanCard';

const onCancel = vi.fn();
const base: Omit<PlanCardProps, 'level' | 'kind'> = {
  cancelPending: false, periodEnd: '1 février 2027', billingLoading: false,
  onManage: vi.fn(), onCancel, onChangePlan: vi.fn(), onCheckout: vi.fn(),
};
const renderCard = (p: Partial<PlanCardProps> & Pick<PlanCardProps, 'level' | 'kind'>) =>
  render(<MemoryRouter><PlanCard {...base} {...p} /></MemoryRouter>);

describe('PlanCard: "Résilier mon abonnement"', () => {
  beforeEach(() => onCancel.mockClear());

  it('active monthly subscription: the button is there and opens the confirmation', () => {
    renderCard({ level: 'complet', kind: 'monthly' });
    fireEvent.click(screen.getByRole('button', { name: 'Résilier mon abonnement' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('trialing monthly subscription: the button is there too', () => {
    renderCard({ level: 'essentiel', kind: 'monthly', trialEnd: '23 décembre 2026' });
    expect(screen.getByRole('button', { name: 'Résilier mon abonnement' })).toBeInTheDocument();
  });

  it.each([
    ['pass', 'essentiel'],
    ['pass', 'complet'],
    ['lifetime', 'complet'],
  ] as const)('%s (%s): no cancel button', (kind, level) => {
    renderCard({ level, kind });
    expect(screen.queryByRole('button', { name: 'Résilier mon abonnement' })).toBeNull();
    expect(screen.queryByText(/Résilier/)).toBeNull();
  });
});
