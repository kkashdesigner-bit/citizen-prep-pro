import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Real French strings: LanguageContext is not mocked (no provider → French).
vi.mock('@/components/AccessChip', () => ({ default: () => null }));
vi.mock('@/hooks/useAccessKind', () => ({ useAccessKind: () => ({ kind: 'monthly', billing: null }) }));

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
