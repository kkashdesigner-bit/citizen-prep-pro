import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import {
  preflight, json, tooMany, clientIp, serviceClient,
  getAuthedUser, rateLimit, readJson, isAllowedReturnUrl,
} from './shared.ts';
import { billingConfigFromEnv, type SubscriptionLite } from './billing.ts';
import { createCheckout, type CheckoutDeps, type CheckoutTier } from './handler.ts';

const DEFAULT_RETURN_URL = 'https://gocivique.fr';

const productIdOf = (p: unknown): string | null =>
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

    // Rate limit: 10 checkout sessions / 15 min per user, 20 per IP. Fails closed.
    const userLimit = await rateLimit(supabase, `checkout:user:${user.id}`, 10, 900, { failClosed: true });
    if (!userLimit.allowed) return tooMany(req, userLimit.retryAfter);
    const ipLimit = await rateLimit(supabase, `checkout:ip:${clientIp(req)}`, 20, 900, { failClosed: true });
    if (!ipLimit.allowed) return tooMany(req, ipLimit.retryAfter);

    const body = await readJson<{ tier?: unknown; return_url?: unknown }>(req, 2_000);
    if (!body) return json(req, { error: 'Requête invalide' }, 400);
    const tier = typeof body.tier === 'string' ? body.tier : '';
    // Only redirect back to our own origins (prevents open-redirect via Stripe).
    const returnUrl = isAllowedReturnUrl(body.return_url) ? (body.return_url as string) : DEFAULT_RETURN_URL;

    const config = billingConfigFromEnv((n) => Deno.env.get(n));

    const deps: CheckoutDeps = {
      config,
      async getProfile(userId) {
        const { data, error } = await supabase
          .from('profiles')
          .select('stripe_customer_id, display_name, subscription_tier')
          .eq('id', userId)
          .maybeSingle();
        if (error) throw new Error(`getProfile: ${JSON.stringify(error)}`);
        return data;
      },
      async saveCustomerId(userId, customerId) {
        const { error } = await supabase.from('profiles').update({ stripe_customer_id: customerId }).eq('id', userId);
        if (error) throw new Error(`saveCustomerId: ${JSON.stringify(error)}`);
      },
      async findCustomerByUserId(userId) {
        const res = await stripe.customers.search({ query: `metadata['supabase_user_id']:'${userId}'`, limit: 1 });
        return res.data[0]?.id ?? null;
      },
      async createCustomer({ email, name, userId }) {
        const c = await stripe.customers.create({
          email: email ?? undefined,
          name: name ?? undefined,
          metadata: { supabase_user_id: userId },
        });
        return c.id;
      },
      async listSubscriptions(customerId) {
        const out: SubscriptionLite[] = [];
        for await (const s of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
          out.push({ id: s.id, status: s.status, productId: productIdOf(s.items.data[0]?.price?.product), created: s.created });
        }
        return out;
      },
      async priceIdFor(t: CheckoutTier) {
        if (t === 'lifetime') return config.lifetimePriceId;
        const envPrice = Deno.env.get(t === 'premium' ? 'STRIPE_PREMIUM_PRICE_ID' : 'STRIPE_STANDARD_PRICE_ID');
        if (envPrice) return envPrice;
        const product = await stripe.products.retrieve(t === 'premium' ? config.premiumProductId : config.standardProductId);
        return productIdOf(product.default_price);
      },
      async createSession(p) {
        const common = {
          customer: p.customerId,
          client_reference_id: p.userId,
          line_items: [{ price: p.priceId, quantity: 1 }],
          success_url: p.successUrl,
          cancel_url: p.cancelUrl,
          allow_promotion_codes: true,
          locale: 'fr' as const,
          metadata: { supabase_user_id: p.userId },
        };
        const session = p.mode === 'payment'
          ? await stripe.checkout.sessions.create({
            ...common,
            payment_method_types: ['card'],
            mode: 'payment',
            payment_intent_data: { metadata: { supabase_user_id: p.userId, tier: 'lifetime' } },
          })
          : await stripe.checkout.sessions.create({
            ...common,
            payment_method_types: ['card'],
            mode: 'subscription',
            subscription_data: {
              ...(p.trialDays > 0 ? { trial_period_days: p.trialDays } : {}),
              metadata: { supabase_user_id: p.userId },
            },
          });
        if (!session.url) throw new Error('Stripe returned no checkout URL');
        return session.url;
      },
    };

    const result = await createCheckout({ user: { id: user.id, email: user.email ?? null }, tier, returnUrl }, deps);
    return json(req, result.body, result.status);
  } catch (err) {
    console.error('create-checkout-session error:', err);
    // Generic message: never leak internal error details to the client.
    return json(req, { error: 'Erreur lors de la création de la session de paiement.' }, 500);
  }
});
