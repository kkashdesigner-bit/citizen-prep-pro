import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The monthly plan renews every month until the customer cancels: no text,
 * in any of the 7 languages, may say it stops with the exam. These patterns
 * are the earlier wordings of pricing.monthly.line in each language, plus the
 * French phrasing used in the SEO offer descriptions.
 */
const STOPS_AT_EXAM: Record<string, RegExp> = {
  fr: /(s'arr[êe]te|arr[êe]t[ée]?) apr[èe]s (votre|l')\s?examen/i,
  en: /stops? after (your|the) exam/i,
  ar: /يتوقف بعد امتحانك/,
  es: /se detiene despu[ée]s de tu examen/i,
  pt: /termina ap[óo]s o seu exame/i,
  zh: /考试后自动停止/,
  tr: /sınavınızdan sonra durur/i,
};

const SRC = join(__dirname, '..');
const LANGS = ['fr', 'en', 'ar', 'es', 'pt', 'zh', 'tr'];
const dict = readFileSync(join(SRC, 'contexts/LanguageContext.tsx'), 'utf8');

/** The text of each language block, keyed by language. */
function blocks(): Record<string, string> {
  const starts = LANGS.map((l) => ({ l, i: dict.indexOf(`\n  ${l}: {`) })).sort((a, b) => a.i - b.i);
  const out: Record<string, string> = {};
  starts.forEach(({ l, i }, n) => { out[l] = dict.slice(i, n + 1 < starts.length ? starts[n + 1].i : undefined); });
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.endsWith('LanguageContext.tsx') ? [p] : [];
  });
}

describe('monthly plan copy: renews until cancelled', () => {
  it('finds all 7 language blocks', () => {
    const b = blocks();
    for (const l of LANGS) expect(b[l]?.length ?? 0).toBeGreaterThan(1000);
  });

  it('no translation value in any language says the monthly plan stops after the exam', () => {
    const hits: string[] = [];
    for (const [l, text] of Object.entries(blocks())) {
      for (const line of text.split(/\r?\n/)) {
        for (const re of Object.values(STOPS_AT_EXAM)) if (re.test(line)) hits.push(`${l}: ${line.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('no source file (e.g. SEO offer descriptions) says it either', () => {
    const hits: string[] = [];
    for (const f of sourceFiles(SRC)) {
      const code = readFileSync(f, 'utf8');
      for (const re of Object.values(STOPS_AT_EXAM)) if (re.test(code)) hits.push(f.slice(SRC.length + 1));
    }
    expect(hits).toEqual([]);
  });

  it('pricing.monthly.line in French says no commitment, cancel anytime, 3-day trial', () => {
    const fr = blocks().fr;
    const m = fr.match(/'pricing\.monthly\.line':\s*"([^"]*)"/);
    expect(m?.[1]).toBe("Sans engagement · résiliable à tout moment · 3 jours d'essai");
  });
});
