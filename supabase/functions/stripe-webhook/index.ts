import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import { billingConfigFromEnv } from './billing.ts';
import { disputeStatusOf, type ExistingGrant, type GrantRow, priceMapFromEnv, type ReferralLite, type SubscriptionDetail } from './grants.ts';
import { handleStripeEvent, type ProfileRow, type WebhookDeps } from './handler.ts';
import { type LegacySyncDeps, parseDryRun, runLegacySync } from './legacy_sync.ts';
import { isServiceRoleRequest } from './shared.ts';

const PROFILE_COLUMNS =
  'id, email, display_name, subscription_tier, is_subscribed, stripe_customer_id, stripe_subscription_id';

const productIdOf = (p: unknown): string | null =>
  typeof p === 'string' ? p : (p && typeof p === 'object' && 'id' in p ? String((p as { id: string }).id) : null);

const GRANT_COLUMNS = 'id, user_id, level, source, starts_at, ends_at, revoked_at, stripe_ref, amount_cents, created_at';

const toDate = (v: string, what: string): Date => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid ${what}`);
  return d;
};

type GrantDbRow = {
  id: string; user_id: string; level: string; source: string; starts_at: string; ends_at: string | null;
  revoked_at: string | null; stripe_ref: string | null; amount_cents: number | string | null; created_at: string;
};
const grantFromDb = (r: GrantDbRow): ExistingGrant => ({
  id: r.id,
  user_id: r.user_id,
  level: r.level,
  source: r.source,
  starts_at: toDate(r.starts_at, 'starts_at'),
  ends_at: r.ends_at === null ? null : toDate(r.ends_at, 'ends_at'),
  revoked_at: r.revoked_at === null ? null : toDate(r.revoked_at, 'revoked_at'),
  stripe_ref: r.stripe_ref,
  amount_cents: Number(r.amount_cents ?? 0),
  created_at: toDate(r.created_at, 'created_at'),
});

const REFERRAL_COLUMNS = 'id, referrer_user_id, referred_user_id, status, created_at, reward_ref, ' +
  'referrer_push_sub, referrer_push_from, referrer_push_to, referred_push_sub, referred_push_from, referred_push_to';
type PushDate = 'referrer_push_from' | 'referrer_push_to' | 'referred_push_from' | 'referred_push_to';
type ReferralDbRow = Omit<ReferralLite, 'created_at' | PushDate> & { created_at: string } & Record<PushDate, string | null>;
const optDate = (v: string | null, what: string): Date | null => (v === null ? null : toDate(v, what));
const referralFromDb = (r: ReferralDbRow): ReferralLite => ({
  ...r,
  created_at: toDate(r.created_at, 'created_at'),
  referrer_push_from: optDate(r.referrer_push_from, 'referrer_push_from'),
  referrer_push_to: optDate(r.referrer_push_to, 'referrer_push_to'),
  referred_push_from: optDate(r.referred_push_from, 'referred_push_from'),
  referred_push_to: optDate(r.referred_push_to, 'referred_push_to'),
});

const grantToDb = (g: GrantRow) => ({
  user_id: g.user_id,
  level: g.level,
  source: g.source,
  starts_at: g.starts_at.toISOString(),
  ends_at: g.ends_at === null ? null : g.ends_at.toISOString(),
  amount_cents: g.amount_cents,
  stripe_ref: g.stripe_ref,
  // Only set for a grant written already revoked (its charge was refunded or disputed first).
  ...(g.revoked_at ? { revoked_at: g.revoked_at.toISOString() } : {}),
});

// Period fields: top-level in the pinned 2023-10-16 shape; on the subscription item in
// the 2026-01-28.clover shape.
type ItemPeriod = { current_period_start?: number | null; current_period_end?: number | null };
const itemPeriod = (s: Stripe.Subscription): ItemPeriod => (s.items?.data?.[0] ?? {}) as unknown as ItemPeriod;
const subscriptionDetail = (s: Stripe.Subscription): SubscriptionDetail => ({
  id: s.id,
  status: s.status,
  productId: productIdOf(s.items.data[0]?.price?.product),
  priceId: s.items.data[0]?.price?.id ?? null,
  created: s.created,
  customerId: productIdOf(s.customer),
  cancel_at: s.cancel_at ?? null,
  cancel_at_period_end: s.cancel_at_period_end === true,
  current_period_start: s.current_period_start ?? itemPeriod(s).current_period_start ?? null,
  current_period_end: s.current_period_end ?? itemPeriod(s).current_period_end ?? null,
  trial_end: s.trial_end ?? null,
  latestInvoiceId: productIdOf(s.latest_invoice ?? null),
  metadata: (s.metadata ?? {}) as Record<string, string>,
});

/** A value quoted for a PostgREST or() filter (Stripe ids are plain, quoting keeps it exact anyway). */
const pgrstValue = (v: string) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`;

/** Escape LIKE wildcards so ilike() is an exact, case-insensitive comparison. */
const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

serve(async (req) => {
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!stripeKey || !webhookSecret) return new Response('Stripe not configured', { status: 500 });

  // API calls WE make (subscriptions.retrieve/list, charges.retrieve, paymentIntents.retrieve…)
  // return the pinned 2023-10-16 shape. Webhook EVENT payloads follow the endpoint's own
  // API version (live: 2026-01-28.clover); handler.ts / grants.ts read those defensively.
  // Deploy runbook: check the endpoint API version in Stripe Dashboard → Developers → Webhooks.
  const stripe = new Stripe(stripeKey, { apiVersion: '2023-10-16' });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(supabaseUrl, serviceKey);

  const must = <T>(res: { data: T; error: unknown }, what: string): T => {
    if (res.error) throw new Error(`${what}: ${JSON.stringify(res.error)}`);
    return res.data;
  };

  const listGrants = async (userId: string): Promise<ExistingGrant[]> =>
    (must(await supabase.from('access_grants').select(GRANT_COLUMNS).eq('user_id', userId), 'listGrants') as GrantDbRow[]).map(grantFromDb);
  const insertGrant = async (row: GrantRow): Promise<boolean> => {
    // INSERT ... ON CONFLICT (stripe_ref) DO NOTHING: an existing ref returns no row.
    const rows = must(await supabase.from('access_grants')
      .upsert(grantToDb(row), { onConflict: 'stripe_ref', ignoreDuplicates: true })
      .select('id'), 'insertGrant') as { id: string }[] | null;
    return (rows?.length ?? 0) > 0;
  };
  const updateGrant = async (id: string, patch: { starts_at?: Date; ends_at?: Date; revoked_at?: Date | null }): Promise<void> => {
    const body: Record<string, string | null> = {};
    if (patch.starts_at) body.starts_at = patch.starts_at.toISOString();
    if (patch.ends_at) body.ends_at = patch.ends_at.toISOString();
    if (patch.revoked_at !== undefined) body.revoked_at = patch.revoked_at === null ? null : patch.revoked_at.toISOString();
    const rows = must(await supabase.from('access_grants').update(body).eq('id', id).select('id'), 'updateGrant') as { id: string }[];
    if (!rows || rows.length !== 1) throw new Error(`updateGrant: ${rows?.length ?? 0} rows updated`);
  };
  const listSubscriptions = async (customerId: string): Promise<SubscriptionDetail[]> => {
    const out: SubscriptionDetail[] = [];
    for await (const s of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) out.push(subscriptionDetail(s));
    return out;
  };
  const config = billingConfigFromEnv((n) => Deno.env.get(n));
  const priceMap = priceMapFromEnv((n) => Deno.env.get(n), config);

  // One-off legacy sync (admin script, service role only; never a user JWT):
  //   POST /functions/v1/stripe-webhook?action=legacy_sync[&dry_run=true]
  const url = new URL(req.url);
  if (url.searchParams.has('action')) {
    if (url.searchParams.get('action') !== 'legacy_sync') return new Response('Unknown action', { status: 400 });
    if (req.method !== 'POST' || !isServiceRoleRequest(req)) return new Response('Forbidden', { status: 403 });
    const syncDeps: LegacySyncDeps = {
      now: () => new Date(),
      priceMap,
      async listProfilesWithCustomer() {
        const out: { id: string; stripe_customer_id: string; subscription_tier: string | null }[] = [];
        for (let from = 0; ; from += 1000) {
          const rows = must(await supabase.from('profiles').select('id, stripe_customer_id, subscription_tier')
            .not('stripe_customer_id', 'is', null).order('id').range(from, from + 999), 'listProfilesWithCustomer') as typeof out;
          out.push(...rows);
          if (rows.length < 1000) return out;
        }
      },
      listSubscriptions,
      listGrants,
      insertGrant,
      updateGrant,
    };
    try {
      const result = await runLegacySync(syncDeps, { dryRun: parseDryRun(url.searchParams.get('dry_run')) });
      return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (err) {
      console.error('legacy_sync error:', err);
      return new Response(JSON.stringify({ error: 'legacy_sync failed (re-runnable)' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  }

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

  const deps: WebhookDeps = {
    config,
    priceMap,
    log: (m) => console.log(m),
    // Optional: unmatched refunds / disputes are also emailed here (best effort).
    alertEmail: Deno.env.get('BILLING_ALERT_EMAIL')?.trim() || null,
    db: {
      async claimEvent(eventId, type) {
        // New claim, or take-over of an unprocessed claim older than 10 minutes
        // (the function died mid-event). See 20261221000002_stripe_events_lease.sql.
        const status = must(await supabase.rpc('claim_stripe_event', { p_id: eventId, p_type: type }), 'claimEvent');
        if (status === 'claimed' || status === 'processed' || status === 'in_progress') return status;
        throw new Error(`claimEvent: unexpected status ${JSON.stringify(status)}`);
      },
      async markEventProcessed(eventId) {
        const rows = must(await supabase.from('stripe_events').update({ processed_at: new Date().toISOString() })
          .eq('event_id', eventId).select('event_id'), 'markEventProcessed') as { event_id: string }[];
        if (!rows || rows.length !== 1) throw new Error(`markEventProcessed: ${rows?.length ?? 0} rows updated`);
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
      listGrants,
      insertGrant,
      updateGrant,
      async getReferralForReferred(userId) {
        const row = must(await supabase.from('referrals').select(REFERRAL_COLUMNS)
          .eq('referred_user_id', userId).maybeSingle(), 'getReferralForReferred') as ReferralDbRow | null;
        return row ? referralFromDb(row) : null;
      },
      async claimReferralReward(id, rewardRef) {
        const rows = must(await supabase.from('referrals').update({ reward_ref: rewardRef })
          .eq('id', id).eq('status', 'linked').or(`reward_ref.is.null,reward_ref.eq.${pgrstValue(rewardRef)}`)
          .select('id'), 'claimReferralReward') as { id: string }[];
        return (rows?.length ?? 0) === 1;
      },
      async markReferralConverted(id, rewardRef, at) {
        const rows = must(await supabase.from('referrals').update({ status: 'converted', converted_at: at.toISOString() })
          .eq('id', id).eq('status', 'linked').eq('reward_ref', rewardRef).select('id'), 'markReferralConverted') as { id: string }[];
        return (rows?.length ?? 0) === 1;
      },
      async listConvertedReferralsAsReferrer(referrerId) {
        return (must(await supabase.from('referrals').select(REFERRAL_COLUMNS)
          .eq('referrer_user_id', referrerId).eq('status', 'converted'), 'listConvertedReferralsAsReferrer') as ReferralDbRow[])
          .map(referralFromDb);
      },
      async recordReferralPush(id, role, subscriptionId, from, to) {
        const rows = must(await supabase.from('referrals')
          .update({ [`${role}_push_sub`]: subscriptionId, [`${role}_push_from`]: from.toISOString(), [`${role}_push_to`]: to.toISOString() })
          .eq('id', id).select('id'), 'recordReferralPush') as { id: string }[];
        if (!rows || rows.length !== 1) throw new Error(`recordReferralPush: ${rows?.length ?? 0} rows updated`);
      },
      async clearReferralPush(id, role) {
        must(await supabase.from('referrals').update({ [`${role}_push_sub`]: null, [`${role}_push_from`]: null, [`${role}_push_to`]: null })
          .eq('id', id), 'clearReferralPush');
      },
      async findReferralByRewardRef(refs) {
        const rows = must(await supabase.from('referrals').select(REFERRAL_COLUMNS)
          .in('reward_ref', refs).limit(1), 'findReferralByRewardRef') as ReferralDbRow[];
        return rows && rows.length > 0 ? referralFromDb(rows[0]) : null;
      },
    },
    stripe: {
      listSubscriptions,
      async getSubscription(subscriptionId) {
        try {
          return subscriptionDetail(await stripe.subscriptions.retrieve(subscriptionId));
        } catch (err) {
          if ((err as { code?: string }).code === 'resource_missing') return null;
          throw err;
        }
      },
      async updateSubscription(subscriptionId, params) {
        await stripe.subscriptions.update(subscriptionId, params);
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
        return {
          customerId: productIdOf(ch.customer),
          refunded: ch.refunded,
          paymentIntentId: productIdOf(ch.payment_intent),
          invoiceId: productIdOf(ch.invoice),
        };
      },
      async getInvoiceIdForPaymentIntent(paymentIntentId) {
        // Pinned 2023-10-16 PaymentIntent still carries `invoice`.
        const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
        return productIdOf((pi as unknown as { invoice?: unknown }).invoice ?? null);
      },
      async getInvoiceSubscriptionPeriod(invoiceId) {
        // Pinned 2023-10-16 invoice: top-level subscription; lines of type 'subscription'.
        const inv = await stripe.invoices.retrieve(invoiceId);
        const subscriptionId = productIdOf((inv as unknown as { subscription?: unknown }).subscription ?? null);
        if (!subscriptionId) return null;
        const line = inv.lines.data.find((l) => l.type === 'subscription');
        const periodStart = line?.period?.start;
        return typeof periodStart === 'number' ? { subscriptionId, periodStart } : null;
      },
      async chargeState({ paymentIntentId, invoiceId }) {
        // Pinned 2023-10-16 shapes: PaymentIntent.latest_charge, Invoice.charge.
        let chargeId: string | null = null;
        if (paymentIntentId) {
          const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
          chargeId = productIdOf((pi as unknown as { latest_charge?: unknown }).latest_charge ?? null);
        } else if (invoiceId) {
          const inv = await stripe.invoices.retrieve(invoiceId);
          chargeId = productIdOf((inv as unknown as { charge?: unknown }).charge ?? null);
        }
        if (!chargeId) return { refunded: false, disputeStatus: null };
        const ch = await stripe.charges.retrieve(chargeId);
        // All the charge's disputes (an inquiry can be followed by a real dispute), newest
        // first; the status rule is disputeStatusOf (any blocking one wins, none → 'unknown').
        let statuses: string[] = [];
        if (ch.disputed === true) {
          const list = await stripe.disputes.list({ charge: chargeId, limit: 10 });
          statuses = list.data.map((d) => d.status);
        }
        return { refunded: ch.amount > 0 && ch.amount_refunded >= ch.amount, disputeStatus: disputeStatusOf(statuses, ch.disputed === true) };
      },
      async listInvoiceIds(subscriptionId) {
        const list = await stripe.invoices.list({ subscription: subscriptionId, limit: 100 });
        return list.data.map((i) => i.id);
      },
      async cancelSubscriptionNow(subscriptionId) {
        // Immediate cancel; prorate defaults to false, so no proration credit or refund.
        await stripe.subscriptions.cancel(subscriptionId);
      },
    },
    async sendEmail(type, data) {
      // 5 s timeout: a slow send-email is a failed (non-fatal) send, never a stuck webhook.
      const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({ type, data }),
      });
      await res.body?.cancel(); // release the connection; the body is not used
      if (!res.ok) throw new Error(`send-email ${res.status}`);
    },
  };

  try {
    const result = await handleStripeEvent(
      {
        id: event.id,
        type: event.type,
        created: event.created,
        data: {
          object: event.data.object as unknown as Record<string, unknown>,
          previous_attributes: (event.data.previous_attributes ?? null) as Record<string, unknown> | null,
        },
      },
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
