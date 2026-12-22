import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getCorrectAnswerText, type Question } from '@/lib/types';

/**
 * The bundled demo questions (public/demo_questions*) must have a correct
 * answer that resolves to one of the row's four options, and every language
 * must point at the same option as the French file, row by row.
 */
const PUBLIC = join(__dirname, '..', '..', 'public');
const FILES: Record<string, { file: string; sep: string }> = {
  fr: { file: 'demo_questions.csv', sep: ';' },
  en: { file: 'demo_questions en-US.tsv', sep: '\t' },
  ar: { file: 'demo_questions ar.tsv', sep: '\t' },
  es: { file: 'demo_questions es-ES.tsv', sep: '\t' },
  pt: { file: 'demo_questions pt-PT.tsv', sep: '\t' },
  tr: { file: 'demo_questions tr.tsv', sep: '\t' },
  zh: { file: 'demo_questions zh-Hans.tsv', sep: '\t' },
};

/** Same reading as useQuiz (trim, split lines, skip header, split columns, trim cells). */
function rows(lang: string): Question[] {
  const { file, sep } = FILES[lang];
  const text = readFileSync(join(PUBLIC, file), 'utf8');
  return text.trim().split('\n').slice(1).map((line, i) => {
    const c = line.split(sep);
    return {
      id: 9000 + i, question_text: c[0]?.trim() || '', option_a: c[1]?.trim() || '', option_b: c[2]?.trim() || '',
      option_c: c[3]?.trim() || '', option_d: c[4]?.trim() || '', correct_answer: c[5]?.trim() || '',
    } as unknown as Question;
  });
}

const key = (q: Question) => String(q.correct_answer).trim().toLowerCase();

describe('bundled demo questions', () => {
  const fr = rows('fr');

  it.each(Object.keys(FILES))('%s: every correct answer resolves to one of the four options', (lang) => {
    const bad = rows(lang)
      .map((q, i) => ({ i, q }))
      .filter(({ q }) => ![q.option_a, q.option_b, q.option_c, q.option_d].includes(getCorrectAnswerText(q)))
      .map(({ i, q }) => `row ${i + 2}: ${q.correct_answer}`);
    expect(bad).toEqual([]);
  });

  it.each(Object.keys(FILES).filter((l) => l !== 'fr'))('%s: same answer key as the French file on every row', (lang) => {
    const r = rows(lang);
    expect(r.length).toBe(fr.length);
    const diff = r.map((q, i) => (key(q) === key(fr[i]) ? null : `row ${i + 2}: ${key(q)} vs ${key(fr[i])}`)).filter(Boolean);
    expect(diff).toEqual([]);
  });
});
