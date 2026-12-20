import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Pricing v2: a logged-out visitor must never meet the old offer on the
 * landing page or the pages it leads to (mini demo results, sign-in).
 * Old offer = 30 €/99 € lifetime, 6,99/10,99 monthly, -70 %, and the old
 * plan names Standard / Premium ("Lifetime access" is plain English, not a plan name).
 */
const SRC = join(__dirname, '..');
const VISITOR_FILES = [
  'pages/Index.tsx', 'components/MarketingHeader.tsx', 'components/HeroSection.tsx',
  'components/landing/StatsBar.tsx', 'components/landing/ExamDecoder.tsx', 'components/landing/HowItWorks.tsx',
  'components/landing/ThemesShowcase.tsx', 'components/landing/FeaturesShowcase.tsx', 'components/landing/SocialProof.tsx',
  'components/landing/FAQSection.tsx', 'components/landing/FinalCTA.tsx', 'components/PricingSection.tsx',
  'components/pricing/PricingGrid.tsx', 'components/pricing/ConsentNotice.tsx', 'components/Footer.tsx',
  'components/StickyCtaBar.tsx', 'components/PostQuizNudge.tsx', 'pages/Results.tsx', 'pages/Auth.tsx',
];
const OLD_OFFER = /(^|[^\d,.])(30|99)\s?€|€\s?(30|99)(?![\d,.])|6[,.]99|10[,.]99|[−-]\s?70\s?%|\b(Standard|Premium)\b/;

const lang = readFileSync(join(SRC, 'contexts/LanguageContext.tsx'), 'utf8');
/** value of `key` in every language block */
function values(key: string): string[] {
  const re = new RegExp(`'${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}':\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')`, 'g');
  return [...lang.matchAll(re)].map((m) => m[1] ?? m[2]);
}

describe('landing page shows only the current offer', () => {
  it('no visitor-facing text or code mentions the old prices or plan names', () => {
    const hits: string[] = [];
    for (const f of VISITOR_FILES) {
      const code = readFileSync(join(SRC, f), 'utf8');
      const keys = new Set([...code.matchAll(/t\(['"`]([a-zA-Z0-9_.]+)['"`]/g)].map((m) => m[1]));
      for (const k of keys) for (const v of values(k)) if (OLD_OFFER.test(v)) hits.push(`${f} ${k}: ${v}`);
      // literal strings in JSX (not identifiers like isPremium)
      for (const m of code.matchAll(/>([^<>{}]*)</g)) if (OLD_OFFER.test(m[1])) hits.push(`${f} literal: ${m[1].trim()}`);
    }
    expect(hits).toEqual([]);
  });

  it('the landing page renders the pricing section with the three-card grid', () => {
    expect(readFileSync(join(SRC, 'pages/Index.tsx'), 'utf8')).toMatch(/<PricingSection\s*\/>/);
    expect(readFileSync(join(SRC, 'components/PricingSection.tsx'), 'utf8')).toMatch(/<PricingGrid\b/);
  });
});
