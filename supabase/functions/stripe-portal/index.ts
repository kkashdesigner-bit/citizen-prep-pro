import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import {
  preflight, json, tooMany, clientIp, serviceClient,
  getAuthedUser, rateLimit, readJson, isAllowedReturnUrl,
} from './shared.ts';
import { billingConfigFromEnv } from './billing.ts';
import { handlePortal, oneAccessRow, type PortalDeps, type PortalSub, requestFromBody } from './handler.ts';
import { portalPricesFromEnv } from './plans.ts';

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

    const body = await readJson<Record<string, unknown>>(req, 2_000);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(req, { error: 'Requête invalide' }, 400);
    // Only action / tier / level / return_url are read; a client exam_date is ignored
    // (sync_exam_date reads user_profile.exam_date itself).
    const { action, tier, level, return_url } = requestFromBody(body);
    const returnUrl = isAllowedReturnUrl(return_url) ? (return_url as string) : DEFAULT_RETURN_URL;

    const config = billingConfigFromEnv((n) => Deno.env.get(n));

    // Every DB read throws on error: the catch below answers a generic 500.
    const deps: PortalDeps = {
      config,
      prices: portalPricesFromEnv((n) => Deno.env.get(n), config),
      now: () => new Date(),
      async getProfile(userId) {
        const { data, error } = await supabase
          .from('profiles')
          .select('stripe_customer_id, subscription_tier, email, display_name')
          .eq('id', userId)
          .maybeSingle();
        if (error) throw new Error(`getProfile: ${JSON.stringify(error)}`);
        return data;
      },
      async getCurrentAccess(userId) {
        const { data, error } = await supabase.rpc('current_access', { p_user: userId });
        if (error) throw new Error(`current_access: ${JSON.stringify(error)}`);
        return oneAccessRow(data);
      },
      async getExamDate(userId) {
        const { data, error } = await supabase.from('user_profile').select('exam_date').eq('user_id', userId).maybeSingle();
        if (error) throw new Error(`getExamDate: ${JSON.stringify(error)}`);
        return data?.exam_date ?? null; // parsed (strictly) by the handler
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
            interval: item?.price?.recurring?.interval ?? null,
            cancelAt: s.cancel_at ?? null,
            cancelAtPeriodEnd: s.cancel_at_period_end,
            currentPeriodEnd: s.current_period_end ?? null,
            trialEnd: s.trial_end ?? null,
            metadata: (s.metadata ?? {}) as Record<string, string>,
          });
        }
        return out;
      },
      async createPortalSession(customerId, url) {
        const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: url });
        return session.url;
      },
      async updateSubscription(subscriptionId, params) {
        // sync_exam_date: { cancel_at: number | '' ('' clears it), proration_behavior: 'none',
        //   metadata: { gocivique_cancel_at_applied: '1' } }, or the marker alone { metadata };
        // cancel: { cancel_at_period_end: true, metadata: { gocivique_ends_with_period: '1' } }.
        await stripe.subscriptions.update(subscriptionId, params as Stripe.SubscriptionUpdateParams);
      },
      // Best effort, like stripe-webhook's sendEmail: the caller logs a failure.
      async sendEmail(type, data) {
        const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
          body: JSON.stringify({ type, data }),
        });
        if (!res.ok) throw new Error(`send-email ${res.status}`);
      },
      log: (m) => console.error(m),
    };

    const result = await handlePortal({ userId: user.id, action, returnUrl, tier, level }, deps);
    return json(req, result.body, result.status);
  } catch (err) {
    console.error('stripe-portal error:', err);
    return json(req, { error: 'Erreur interne' }, 500);
  }
});
