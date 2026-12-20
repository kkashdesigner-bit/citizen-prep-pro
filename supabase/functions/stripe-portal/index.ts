import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import {
  preflight, json, tooMany, clientIp, serviceClient,
  getAuthedUser, rateLimit, readJson, isAllowedReturnUrl,
} from './shared.ts';
import { billingConfigFromEnv } from './billing.ts';
import { handlePortal, type PortalDeps, type PortalSub } from './handler.ts';

const DEFAULT_RETURN_URL = 'https://gocivique.fr/settings';

const idOf = (p: unknown): string | null =>
  typeof p === 'string' ? p : (p && typeof p === 'object' && 'id' in p ? String((p as { id: string }).id) : null);

serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== 'POST') return json(req, { error: 'Méthode non autorisée' }, 405);

  try {
    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) return json(req, { error: 'Stripe non configuré' }, 500);
    const stripe = new Stripe(stripeKey, { apiVersion: '2023-10-16' });

    const supabase = serviceClient();
    const user = await getAuthedUser(req, supabase);
    if (!user) return json(req, { error: 'Non authentifié' }, 401);

    // Rate limit: 30 portal operations / 15 min per user, 60 per IP
    const userLimit = await rateLimit(supabase, `portal:user:${user.id}`, 30, 900);
    if (!userLimit.allowed) return tooMany(req, userLimit.retryAfter);
    const ipLimit = await rateLimit(supabase, `portal:ip:${clientIp(req)}`, 60, 900);
    if (!ipLimit.allowed) return tooMany(req, ipLimit.retryAfter);

    const body = await readJson<{ action?: unknown; return_url?: unknown; tier?: unknown }>(req, 2_000);
    if (!body) return json(req, { error: 'Requête invalide' }, 400);
    const action = typeof body.action === 'string' ? body.action : '';
    const tier = typeof body.tier === 'string' ? body.tier : undefined;
    const returnUrl = isAllowedReturnUrl(body.return_url) ? (body.return_url as string) : DEFAULT_RETURN_URL;

    const config = billingConfigFromEnv((n) => Deno.env.get(n));

    const deps: PortalDeps = {
      config,
      async getProfile(userId) {
        const { data, error } = await supabase
          .from('profiles')
          .select('stripe_customer_id, subscription_tier')
          .eq('id', userId)
          .maybeSingle();
        if (error) throw new Error(`getProfile: ${JSON.stringify(error)}`);
        return data;
      },
      async listSubscriptions(customerId) {
        const out: PortalSub[] = [];
        for await (const s of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
          const item = s.items.data[0];
          out.push({
            id: s.id,
            status: s.status,
            productId: idOf(item?.price?.product),
            created: s.created,
            itemId: item?.id ?? null,
            priceId: item?.price?.id ?? null,
            cancelAtPeriodEnd: s.cancel_at_period_end,
            currentPeriodEnd: s.current_period_end ?? null,
            trialEnd: s.trial_end ?? null,
          });
        }
        return out;
      },
      async createPortalSession(customerId, url) {
        const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: url });
        return session.url;
      },
      async setCancelAtPeriodEnd(subscriptionId) {
        await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
      },
      async priceIdFor(t) {
        const envPrice = Deno.env.get(t === 'premium' ? 'STRIPE_PREMIUM_PRICE_ID' : 'STRIPE_STANDARD_PRICE_ID');
        if (envPrice) return envPrice;
        const product = await stripe.products.retrieve(t === 'premium' ? config.premiumProductId : config.standardProductId);
        return idOf(product.default_price);
      },
      async changeSubscriptionPrice(subscriptionId, itemId, priceId) {
        const updated = await stripe.subscriptions.update(subscriptionId, {
          items: [{ id: itemId, price: priceId }],
          proration_behavior: 'create_prorations',
        });
        return updated.status;
      },
    };

    const result = await handlePortal({ userId: user.id, action, returnUrl, tier }, deps);
    return json(req, result.body, result.status);
  } catch (err) {
    console.error('stripe-portal error:', err);
    return json(req, { error: 'Erreur interne' }, 500);
  }
});
