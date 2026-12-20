import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import {
  preflight, json, tooMany, clientIp, serviceClient,
  getAuthedUser, rateLimit, readJson, isAllowedReturnUrl,
} from './shared.ts';
import type { SubscriptionLite } from './billing.ts';
import { createCheckout, type CheckoutDeps, type CurrentAccessRow, type GrantRow, stripeSessionBody } from './handler.ts';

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

    // { level?, offer, return_url } (or legacy { tier, return_url }): parsed by requestFromBody.
    const body = await readJson<Record<string, unknown>>(req, 2_000);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(req, { error: 'Requête invalide' }, 400);
    // Only redirect back to our own origins (prevents open-redirect via Stripe).
    const returnUrl = isAllowedReturnUrl(body.return_url) ? (body.return_url as string) : DEFAULT_RETURN_URL;

    // Every DB read throws on error: the catch below answers a generic 500,
    // never a default that would grant or sell something.
    const deps: CheckoutDeps = {
      now: () => new Date(),
      async getCurrentAccess(userId) {
        const { data, error } = await supabase.rpc('current_access', { p_user: userId });
        if (error) throw new Error(`current_access: ${JSON.stringify(error)}`);
        const rows = data as CurrentAccessRow[] | null;
        if (!Array.isArray(rows) || rows.length !== 1) throw new Error('current_access: expected one row');
        return rows[0];
      },
      async listGrants(userId) {
        const { data, error } = await supabase
          .from('access_grants')
          .select('level, source, starts_at, ends_at, amount_cents, revoked_at, created_at')
          .eq('user_id', userId)
          .is('revoked_at', null);
        if (error || !data) throw new Error(`listGrants: ${JSON.stringify(error)}`);
        return data as GrantRow[];
      },
      async getExamDate(userId) {
        const { data, error } = await supabase.from('user_profile').select('exam_date').eq('user_id', userId).maybeSingle();
        if (error) throw new Error(`getExamDate: ${JSON.stringify(error)}`);
        return typeof data?.exam_date === 'string' ? data.exam_date : null;
      },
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
      // Price ids come only from env (names from priceEnvVar in _shared/pricing.ts).
      priceId(envVar) {
        const v = Deno.env.get(envVar)?.trim();
        return v ? v : null;
      },
      async createSession(p) {
        // Built and tested in handler.ts (stripeSessionBody). No cancel_at here: the
        // webhook applies metadata.gocivique_cancel_at with subscriptions.update.
        // deno-lint-ignore no-explicit-any
        const session = await stripe.checkout.sessions.create(stripeSessionBody(p) as any);
        if (!session.url) throw new Error('Stripe returned no checkout URL');
        return session.url;
      },
    };

    const result = await createCheckout({ user: { id: user.id, email: user.email ?? null }, body, returnUrl }, deps);
    return json(req, result.body, result.status);
  } catch (err) {
    console.error('create-checkout-session error:', err);
    // Generic message: never leak internal error details to the client.
    return json(req, { error: 'Erreur lors de la création de la session de paiement.' }, 500);
  }
});
