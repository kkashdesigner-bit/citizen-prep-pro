import { eq, is } from '../_test/assert.ts';
import { DEFAULT_BILLING_CONFIG as CFG } from './billing.ts';
import { handlePortal, type PortalDeps, type PortalSub } from './handler.ts';

interface W {
  profile: { stripe_customer_id: string | null; subscription_tier: string | null } | null;
  subs: PortalSub[];
  calls: string[];
}
const psub = (id: string, status: string, productId: string, extra: Partial<PortalSub> = {}): PortalSub => ({
  id, status, productId, created: 1, itemId: `si_${id}`, priceId: productId === CFG.premiumProductId ? 'price_prem' : 'price_std',
  cancelAtPeriodEnd: false, currentPeriodEnd: 1_800_000_000, trialEnd: null, ...extra,
});
const deps = (w: W): PortalDeps => ({
  config: CFG,
  getProfile: async () => w.profile,
  listSubscriptions: async () => w.subs,
  createPortalSession: async (c, r) => { w.calls.push(`portal:${c}:${r}`); return 'https://billing.stripe.test/p'; },
  setCancelAtPeriodEnd: async (id) => { w.calls.push(`cancel:${id}`); },
  priceIdFor: async (t) => (t === 'premium' ? 'price_prem' : 'price_std'),
  changeSubscriptionPrice: async (id, item, price) => { w.calls.push(`change:${id}:${item}:${price}`); return 'active'; },
});
const w0 = (p: Partial<W> = {}): W => ({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'standard' }, subs: [], calls: [], ...p });
const RET = 'https://gocivique.fr/settings';

Deno.test('status never creates a Stripe customer', async () => {
  const w = w0({ profile: { stripe_customer_id: null, subscription_tier: 'free' } });
  const r = await handlePortal({ userId: 'u1', action: 'status', returnUrl: RET }, deps(w));
  eq(r, { status: 200, body: { active: false, cancel_at_period_end: false } });
  eq(w.calls, []);
});

Deno.test('status reports a trialing subscription as active', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', CFG.standardProductId, { trialEnd: 1_700_000_000 })] });
  const r = await handlePortal({ userId: 'u1', action: 'status', returnUrl: RET }, deps(w));
  eq(r.body, { active: true, status: 'trialing', tier: 'standard', cancel_at_period_end: false, current_period_end: 1_800_000_000, trial_end: 1_700_000_000 });
});

Deno.test('cancel works for trialing subscriptions (at period end)', async () => {
  const w = w0({ subs: [psub('s1', 'trialing', CFG.standardProductId)] });
  const r = await handlePortal({ userId: 'u1', action: 'cancel', returnUrl: RET }, deps(w));
  eq(r, { status: 200, body: { success: true, cancel_at_period_end: true, current_period_end: 1_800_000_000 } });
  eq(w.calls, ['cancel:s1']);
});

Deno.test('cancel is refused for lifetime and when there is nothing to cancel', async () => {
  const lt = w0({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'lifetime' }, subs: [psub('s1', 'active', CFG.standardProductId)] });
  eq((await handlePortal({ userId: 'u1', action: 'cancel', returnUrl: RET }, deps(lt))).body, { error: 'Votre accès à vie ne se résilie pas.', code: 'lifetime' });
  eq(lt.calls, []);
  const none = w0({ subs: [psub('s1', 'canceled', CFG.standardProductId)] });
  is((await handlePortal({ userId: 'u1', action: 'cancel', returnUrl: RET }, deps(none))).status, 404);
});

Deno.test('change_plan swaps the price with proration on the open subscription', async () => {
  const w = w0({ subs: [psub('old', 'canceled', CFG.standardProductId), psub('s1', 'active', CFG.standardProductId)] });
  const r = await handlePortal({ userId: 'u1', action: 'change_plan', tier: 'premium', returnUrl: RET }, deps(w));
  eq(r, { status: 200, body: { success: true, tier: 'premium', status: 'active' } });
  eq(w.calls, ['change:s1:si_s1:price_prem']);
});

Deno.test('change_plan guards: same plan, lifetime, bad tier, no subscription', async () => {
  const same = w0({ subs: [psub('s1', 'active', CFG.premiumProductId)] });
  eq((await handlePortal({ userId: 'u1', action: 'change_plan', tier: 'premium', returnUrl: RET }, deps(same))).body,
    { error: 'Vous êtes déjà sur cette offre.', code: 'same_plan' });
  const lt = w0({ profile: { stripe_customer_id: 'cus_1', subscription_tier: 'lifetime' } });
  is((await handlePortal({ userId: 'u1', action: 'change_plan', tier: 'premium', returnUrl: RET }, deps(lt))).status, 409);
  is((await handlePortal({ userId: 'u1', action: 'change_plan', tier: 'lifetime', returnUrl: RET }, deps(w0()))).status, 400);
  is((await handlePortal({ userId: 'u1', action: 'change_plan', tier: 'premium', returnUrl: RET }, deps(w0()))).status, 404);
});

Deno.test('portal needs an existing customer and never creates one', async () => {
  const none = w0({ profile: { stripe_customer_id: null, subscription_tier: 'free' } });
  eq((await handlePortal({ userId: 'u1', action: 'portal', returnUrl: RET }, deps(none))).status, 404);
  const w = w0();
  eq(await handlePortal({ userId: 'u1', action: 'portal', returnUrl: RET }, deps(w)), { status: 200, body: { url: 'https://billing.stripe.test/p' } });
  eq(w.calls, [`portal:cus_1:${RET}`]);
});

Deno.test('unknown action → 400', async () => {
  is((await handlePortal({ userId: 'u1', action: 'refund', returnUrl: RET }, deps(w0()))).status, 400);
});
