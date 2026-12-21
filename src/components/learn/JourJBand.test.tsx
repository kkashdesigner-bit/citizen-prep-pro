import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Real French strings: LanguageContext is not mocked (no provider → French).
const chipProps = vi.fn((_p: any) => null);
vi.mock('@/components/AccessChip', () => ({ default: (p: any) => chipProps(p) }));
let access: any = { kind: 'monthly', billing: null };
const accessKindMock = vi.fn((_o?: any) => access);
vi.mock('@/hooks/useAccessKind', () => ({ useAccessKind: (o?: any) => accessKindMock(o) }));

import JourJBand from './JourJBand';

const future = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().split('T')[0];
})();

describe('JourJBand: clearing the exam date', () => {
  const onSaveDate = vi.fn(async (_d: string | null) => {});
  beforeEach(() => onSaveDate.mockClear());

  it('with a date set, "Effacer la date" saves null once', async () => {
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Effacer la date' }));
    await waitFor(() => expect(onSaveDate).toHaveBeenCalledTimes(1));
    expect(onSaveDate).toHaveBeenCalledWith(null);
  });

  it('without a date, there is nothing to clear (the picker shows instead)', () => {
    render(<JourJBand examDate={null} readiness={null} onSaveDate={onSaveDate} />);
    expect(screen.queryByRole('button', { name: 'Effacer la date' })).toBeNull();
    expect(screen.getByLabelText(/date/i)).toBeInTheDocument();
  });

  it('saving a picked date still passes the ISO date', async () => {
    render(<JourJBand examDate={null} readiness={null} onSaveDate={onSaveDate} />);
    fireEvent.change(screen.getByLabelText(/date/i), { target: { value: future } });
    fireEvent.click(screen.getByRole('button', { name: /enregistrer/i }));
    await waitFor(() => expect(onSaveDate).toHaveBeenCalledWith(future));
  });
});

describe('JourJBand: the access chip', () => {
  const onSaveDate = vi.fn(async (_d: string | null) => {});
  beforeEach(() => { chipProps.mockClear(); accessKindMock.mockClear(); });

  it('asks useAccessKind for billing details (fetched for monthly subscribers only)', () => {
    access = { kind: 'monthly', billing: null };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    expect(accessKindMock).toHaveBeenCalledWith({ billing: true });
  });

  it('monthly with billing: passes the period end and the pending cancellation to the chip', () => {
    access = { kind: 'monthly', billing: { cancel_at_period_end: true, current_period_end: 1800000000 } };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    const p = chipProps.mock.calls.at(-1)![0];
    expect(p.kind).toBe('monthly');
    expect(p.cancelPending).toBe(true);
    expect(p.periodEnd).toEqual(new Date(1800000000 * 1000));
  });

  it('monthly without billing yet: no pending cancellation, no period end', () => {
    access = { kind: 'monthly', billing: null };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    const p = chipProps.mock.calls.at(-1)![0];
    expect(p.cancelPending).toBe(false);
    expect(p.periodEnd).toBeNull();
  });

  it('monthly with a scheduled stop date (cancel_at): ends on that date, like a pending cancellation', () => {
    access = { kind: 'monthly', billing: { cancel_at_period_end: false, current_period_end: 1800000000, cancel_at: 1790000000 }, billingLoading: false };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    const p = chipProps.mock.calls.at(-1)![0];
    expect(p.cancelPending).toBe(true);
    expect(p.periodEnd).toEqual(new Date(1790000000 * 1000));
  });

  it('monthly: the cancel link waits for the billing status (loading or unreadable → hidden)', () => {
    access = { kind: 'monthly', billing: null, billingLoading: true };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    expect(chipProps.mock.calls.at(-1)![0].showCancelLink).toBe(false);
    access = { kind: 'monthly', billing: null, billingLoading: false };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    expect(chipProps.mock.calls.at(-1)![0].showCancelLink).toBe(false);
    access = { kind: 'monthly', billing: { cancel_at_period_end: false, current_period_end: 1800000000 }, billingLoading: false };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    expect(chipProps.mock.calls.at(-1)![0].showCancelLink).toBe(true);
  });

  it('pass: chip gets the kind and exam date, no billing data', () => {
    access = { kind: 'pass', billing: null };
    render(<JourJBand examDate={future} readiness={null} onSaveDate={onSaveDate} />);
    const p = chipProps.mock.calls.at(-1)![0];
    expect(p.kind).toBe('pass');
    expect(p.examDate).toBe(future);
    expect(p.cancelPending).toBe(false);
  });
});

describe('JourJBand: stored dates in other formats', () => {
  const onSaveDate = vi.fn(async (_d: string | null) => {});
  it.each(['mars 2027', '', 'abc'])('unreadable %j: no NaN, behaves as no date', (raw) => {
    const { container } = render(<JourJBand examDate={raw} readiness={null} onSaveDate={onSaveDate} />);
    expect(container.textContent).not.toMatch(/NaN|Invalid Date/);
  });
  it('a day-first date still shows the countdown', () => {
    const d = new Date(); d.setDate(d.getDate() + 40);
    const raw = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const { container } = render(<JourJBand examDate={raw} readiness={null} onSaveDate={onSaveDate} />);
    expect(container.textContent).toMatch(/J[−-]40/);
    expect(container.textContent).not.toMatch(/NaN/);
  });
});
