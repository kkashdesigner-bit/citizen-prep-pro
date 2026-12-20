import { describe, it, expect } from 'vitest';
import { PRICES, formatEur, perMonthCents } from './pricing';

describe('pricing', () => {
  it('formats euros the French way', () => {
    expect(formatEur(2999, 'fr')).toBe('29,99 €');
  });

  it('falls back to fr-FR for an unknown language', () => {
    expect(formatEur(2999, 'xx')).toBe('29,99 €');
  });

  it('computes per-month equivalents for passes only', () => {
    expect(perMonthCents('pass_3m', 'complet')).toBe(1000);
    expect(perMonthCents('pass_exam', 'complet')).toBe(750);
    expect(perMonthCents('pass_exam', 'essentiel')).toBe(500);
    expect(perMonthCents('monthly', 'complet')).toBeNull();
    expect(perMonthCents('lifetime', 'complet')).toBeNull();
  });

  it('has the agreed price table', () => {
    expect(PRICES).toEqual({
      essentiel: { monthly: 799, pass_3m: 1999, pass_exam: 2999, extension: 699 },
      complet: { monthly: 1199, pass_3m: 2999, pass_exam: 4499, extension: 999, lifetime: 6999 },
    });
  });

  it('the one-month extension costs 6,99 € on Essentiel and 9,99 € on Complet', () => {
    expect(formatEur(PRICES.essentiel.extension, 'fr')).toBe('6,99 €');
    expect(formatEur(PRICES.complet.extension, 'fr')).toBe('9,99 €');
  });

  it('formatEur leaves no invisible direction marks (Arabic)', () => {
    expect(formatEur(2999, 'ar')).not.toMatch(/[\u200E\u200F\u061C\u202F\u00A0]/);
  });
});
