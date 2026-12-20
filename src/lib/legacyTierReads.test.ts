import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Pricing v2: the Stripe webhook stops writing profiles.subscription_tier /
 * is_subscribed, so any read of them would show v2 buyers as free. The only
 * allowed read is the PGRST202 fallback inside useSubscription's readMyAccess.
 */
const SRC = join(__dirname, '..');
const ALLOWED = new Set(['hooks/useSubscription.ts', 'integrations/supabase/types.ts']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('legacy tier columns', () => {
  it('are read only by readMyAccess', () => {
    const offenders = files(SRC)
      .map((p) => relative(SRC, p).replace(/\\/g, '/'))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => /\.select\([^)]*\b(subscription_tier|is_subscribed)\b/.test(readFileSync(join(SRC, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
