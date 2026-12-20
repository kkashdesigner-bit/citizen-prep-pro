import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));

import PlanCard from './PlanCard';

const handlers = { onManage: vi.fn(), onCancel: vi.fn(), onUpgrade: vi.fn() };

describe('PlanCard', () => {
  it('lifetime: its own plan, no subscription actions', () => {
    render(<PlanCard tier="lifetime" cancelPending={false} periodEnd={null} billingLoading={false} {...handlers} />);
    expect(screen.getByText('tier.name.lifetime')).toBeInTheDocument();
    expect(screen.queryByText('tier.name.free')).toBeNull();
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.queryByText('settings.plan.manageBilling')).toBeNull();
    expect(screen.getByText('settings.plan.lifetimeNote')).toBeInTheDocument();
  });

  it.each(['standard', 'premium'] as const)('%s: manage + cancel', (tier) => {
    render(<PlanCard tier={tier} cancelPending={false} periodEnd={null} billingLoading={false} {...handlers} />);
    expect(screen.getByText(`tier.name.${tier}`)).toBeInTheDocument();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.cancel')).toBeInTheDocument();
  });

  it('standard with cancellation pending: manage only', () => {
    render(<PlanCard tier="standard" cancelPending periodEnd="1 janvier 2027" billingLoading={false} {...handlers} />);
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
    expect(screen.getByText('settings.plan.manageBilling')).toBeInTheDocument();
  });

  it('free: upgrade only', () => {
    render(<PlanCard tier="free" cancelPending={false} periodEnd={null} billingLoading={false} {...handlers} />);
    expect(screen.getByText('tier.name.free')).toBeInTheDocument();
    expect(screen.getByText('settings.plan.upgrade')).toBeInTheDocument();
    expect(screen.queryByText('settings.plan.cancel')).toBeNull();
  });
});
