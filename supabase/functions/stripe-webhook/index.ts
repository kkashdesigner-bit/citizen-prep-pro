import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import { billingConfigFromEnv, type SubscriptionLite } from './billing.ts';
import { handleStripeEvent, type ProfileRow, type WebhookDeps } from './handler.ts';

const PROFILE_COLUMNS =
  'id, email, display_name, subscription_tier, is_subscribed, stripe_customer_id, stripe_subscription_id';

const productIdOf = (p: unknown): string | null =>
  typeof p === 'string' ? p : (p && typeof p === 'object' && 'id' in p ? String((p as { id: string }).id) : null);

/** Escape LIKE wildcards so ilike() is an exact, case-insensitive comparison. */
const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

serve(async (req) => {
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!stripeKey || !webhookSecret) return new Response('Stripe not configured', { status: 500 });

  const stripe = new Stripe(stripeKey, { apiVersion: '2023-10-16' });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(supabaseUrl, serviceKey);

  const signature = req.headers.get('stripe-signature');
  if (!signature) return new Response('No signature', { status: 400 });
  const body = await req.text();

  let event: Stripe.Event;
  try {
    // constructEventAsync: Deno uses Web Crypto, not Node crypto.
    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret, undefined, cryptoProvider);
  } catch (err) {
    console.error('Webhook signature verification failed:', err);
    return new Response('Invalid signature', { status: 400 });
  }

  const must = <T>(res: { data: T; error: unknown }, what: string): T => {
    if (res.error) throw new Error(`${what}: ${JSON.stringify(res.error)}`);
    return res.data;
  };

  const deps: WebhookDeps = {
    config: billingConfigFromEnv((n) => Deno.env.get(n)),
    log: (m) => console.log(m),
    db: {
      async claimEvent(eventId, type) {
        const { error } = await supabase.from('stripe_events').insert({ event_id: eventId, type });
        if (!error) return true;
        if ((error as { code?: string }).code === '23505') return false;
        throw new Error(`claimEvent: ${JSON.stringify(error)}`);
      },
      async releaseEvent(eventId) {
        must(await supabase.from('stripe_events').delete().eq('event_id', eventId), 'releaseEvent');
      },
      async getProfile(id) {
        return must(await supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle(), 'getProfile') as ProfileRow | null;
      },
      async findProfilesByCustomer(customerId) {
        return must(await supabase.from('profiles').select(PROFILE_COLUMNS).eq('stripe_customer_id', customerId).limit(5), 'findProfilesByCustomer') as ProfileRow[];
      },
      async findProfilesByEmail(email) {
        const rows = must(await supabase.from('profiles').select(PROFILE_COLUMNS).ilike('email', likeExact(email)).limit(5), 'findProfilesByEmail') as ProfileRow[];
        return rows.filter((r) => (r.email ?? '').trim().toLowerCase() === email);
      },
      async updateProfile(id, patch) {
        const rows = must(await supabase.from('profiles').update(patch).eq('id', id).select('id'), 'updateProfile') as { id: string }[];
        if (!rows || rows.length !== 1) throw new Error(`updateProfile: ${rows?.length ?? 0} rows updated`);
      },
      async insertAlert(eventId, kind, details) {
        must(await supabase.from('billing_alerts').upsert(
          { event_id: eventId, kind, details },
          { onConflict: 'event_id,kind', ignoreDuplicates: true },
        ), 'insertAlert');
      },
    },
    stripe: {
      async listSubscriptions(customerId) {
        const out: SubscriptionLite[] = [];
        for await (const s of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
          out.push({ id: s.id, status: s.status, productId: productIdOf(s.items.data[0]?.price?.product), created: s.created });
        }
        return out;
      },
      async listCheckoutLineItems(sessionId) {
        const items = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
        return items.data.map((i) => ({ priceId: i.price?.id ?? null, productId: productIdOf(i.price?.product) }));
      },
      async getCustomer(customerId) {
        const c = await stripe.customers.retrieve(customerId);
        if (!c || (c as { deleted?: boolean }).deleted) return null;
        const cust = c as Stripe.Customer;
        return { email: cust.email ?? null, userId: cust.metadata?.supabase_user_id ?? null };
      },
      async getCharge(chargeId) {
        const ch = await stripe.charges.retrieve(chargeId);
        return { customerId: productIdOf(ch.customer), refunded: ch.refunded };
      },
      async cancelSubscriptionNow(subscriptionId) {
        await stripe.subscriptions.cancel(subscriptionId);
      },
    },
    async sendEmail(type, data) {
      const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({ type, data }),
      });
      if (!res.ok) throw new Error(`send-email ${res.status}`);
    },
  };

  try {
    const result = await handleStripeEvent(
      { id: event.id, type: event.type, data: { object: event.data.object as unknown as Record<string, unknown> } },
      deps,
    );
    return new Response(JSON.stringify({ received: result.status === 200, result: result.body }), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    // claimEvent itself failed (database unreachable): let Stripe retry.
    console.error('stripe-webhook error:', err);
    return new Response(JSON.stringify({ error: 'Internal error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
