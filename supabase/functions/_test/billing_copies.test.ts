import { is } from './assert.ts';

// Each edge function is deployed standalone, so billing.ts is copied into each
// function directory. The copies must stay byte-identical to the canonical one.
const CANONICAL = 'stripe-webhook/billing.ts';
const COPIES = ['create-checkout-session/billing.ts', 'stripe-portal/billing.ts'];

Deno.test('billing.ts copies are identical to the canonical file', async () => {
  const base = new URL('../', import.meta.url);
  const canonical = await Deno.readTextFile(new URL(CANONICAL, base));
  for (const c of COPIES) is(await Deno.readTextFile(new URL(c, base)), canonical, c);
});

Deno.test('shared.ts copies are identical', async () => {
  const base = new URL('../', import.meta.url);
  const dirs = [...Deno.readDirSync(base)].filter((d) => d.isDirectory && !d.name.startsWith('_')).map((d) => d.name);
  let ref: string | null = null;
  for (const d of dirs) {
    let text: string;
    try { text = await Deno.readTextFile(new URL(`${d}/shared.ts`, base)); } catch { continue; }
    if (ref === null) ref = text; else is(text, ref, `${d}/shared.ts`);
  }
});
