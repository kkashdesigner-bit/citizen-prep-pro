import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Pricing v2, logged-in surfaces: the retired plan names Standard / Premium
 * never reach a signed-in user. Old subscribers keep "Essentiel" access, but
 * every upsell points to Complet (or "Ajouter la traduction"), never Essentiel.
 * `referral.reward` is left to the owner and allowed on purpose.
 */
const SRC = join(__dirname, '..');
const LOGGED_IN_FILES = [
  'components/TierInfoPopup.tsx', 'components/learn/DashboardHero.tsx', 'components/MarketingHeader.tsx',
  'components/learn/ThemesGrid.tsx', 'components/learn/DashboardRightSidebar.tsx', 'components/TierMismatchPopup.tsx',
  'components/TranslateButton.tsx', 'components/learn/GuidedTour.tsx', 'pages/ExamsPage.tsx',
  'pages/MasteryPage.tsx', 'pages/RevisionPage.tsx', 'pages/LearningDashboard.tsx', 'lib/subscriptionTiers.ts',
];
/** Retired plan names, as written in the 7 language blocks. */
const OLD_NAME = /\b(Standard|Standart|Premium)\b|ستاندرد|بريميوم|标准版|高级版/;
const ALLOWED_KEYS = new Set(['referral.reward']);
/** Keys whose value is an upsell call to action ("passer à / débloquer / upgrade"). */
const UPSELL_KEYS = [
  'tierinfo.upgrade.complet', 'dashboard.right.upgradeTitle', 'dashboard.right.upgradeBtn',
  'translate.upgradeCta', 'translate.completFeatures',
];
const LANGS = ['fr', 'en', 'ar', 'es', 'pt', 'zh', 'tr'];

const lang = readFileSync(join(SRC, 'contexts/LanguageContext.tsx'), 'utf8');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ENTRY = /^ {4}'([^']+)':\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'),?\r?$/gm;
const ALL_KEYS = new Set([...lang.matchAll(ENTRY)].map((m) => m[1]));

/** value of `key` in every language block */
function values(key: string): string[] {
  const re = new RegExp(`^ {4}'${esc(key)}':\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')`, 'gm');
  return [...lang.matchAll(re)].map((m) => m[1] ?? m[2]);
}

/** Source without comments (comments are not user-visible). */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Every i18n key a file can reach: literal keys, and `prefix.${x}` templates. */
function keysOf(code: string): Set<string> {
  const keys = new Set<string>();
  for (const m of code.matchAll(/['"`]([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+)['"`]/g)) if (ALL_KEYS.has(m[1])) keys.add(m[1]);
  for (const m of code.matchAll(/`([a-zA-Z0-9_.]*\$\{[^`]*)`/g)) {
    const re = new RegExp('^' + m[1].split(/\$\{[^}]*\}/).map(esc).join('[^.]+') + '$');
    for (const k of ALL_KEYS) if (re.test(k)) keys.add(k);
  }
  return keys;
}

describe('logged-in surfaces use the pricing-v2 plan names', () => {
  it('no key used by a logged-in surface says Standard or Premium, in any language', () => {
    const hits: string[] = [];
    for (const f of LOGGED_IN_FILES) {
      const code = readFileSync(join(SRC, f), 'utf8');
      for (const k of keysOf(code)) {
        if (ALLOWED_KEYS.has(k)) continue;
        for (const v of values(k)) if (OLD_NAME.test(v)) hits.push(`${f} ${k}: ${v}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('no hard-coded Standard / Premium text in those files (JSX text or string literals)', () => {
    const hits: string[] = [];
    for (const f of LOGGED_IN_FILES) {
      const code = stripComments(readFileSync(join(SRC, f), 'utf8'));
      for (const m of code.matchAll(/>([^<>{}]*)</g)) if (OLD_NAME.test(m[1])) hits.push(`${f} jsx: ${m[1].trim()}`);
      for (const m of code.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) if (OLD_NAME.test(m[2])) hits.push(`${f} string: ${m[2]}`);
    }
    expect(hits).toEqual([]);
  });

  it('every upsell exists in all 7 languages, names Complet and never Essentiel', () => {
    for (const k of UPSELL_KEYS) {
      const vs = values(k);
      expect(vs, k).toHaveLength(LANGS.length);
      for (const v of vs) {
        expect(v, `${k}: ${v}`).toMatch(/Complet/);
        expect(v, `${k}: ${v}`).not.toMatch(/Essentiel/);
        expect(v, `${k}: ${v}`).not.toMatch(OLD_NAME);
      }
    }
  });

  it('the French block mentions Standard / Premium only in referral.reward', () => {
    const fr = lang.slice(lang.indexOf('\n  fr: {'), lang.indexOf('\n  en: {'));
    const hits = [...fr.matchAll(ENTRY)].filter((m) => OLD_NAME.test(m[2] ?? m[3] ?? '')).map((m) => m[1]);
    expect(hits).toEqual(['referral.reward']);
  });
});
