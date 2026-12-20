// handler.ts — billing self-service with injected I/O (unit-tested by handler.test.ts).
// index.ts does auth, rate limiting and request parsing.
//
// POST body { action, return_url?, tier? } → responses:
//   status       200 { active:false, cancel_at_period_end:false }
//                200 { active:true, status, tier, cancel_at_period_end, current_period_end, trial_end }
//   portal       200 { url } | 404 { code:'no_customer' }
//   cancel       200 { success:true, cancel_at_period_end:true, current_period_end }
//                409 { code:'lifetime' } | 404 { code:'no_subscription' }
//   change_plan  body tier: 'standard' | 'premium' (prorated, Stripe proration_behavior create_prorations)
//                200 { success:true, tier, status }
//                400 { code:'invalid_tier' } | 409 { code:'lifetime' } | 409 { code:'same_plan' }
//                404 { code:'no_subscription' }
// The profile tier itself is updated by stripe-webhook (customer.subscription.updated).

import { ACCESS_STATUSES, type BillingConfig, type PaidTier, type SubscriptionLite, tierForProduct } from './billing.ts';

export interface PortalSub extends SubscriptionLite {
  itemId: string | null;
  priceId: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  trialEnd: number | null;
}

export interface PortalDeps {
  config: BillingConfig;
  getProfile(userId: string): Promise<{ stripe_customer_id: string | null; subscription_tier: string | null } | null>;
  listSubscriptions(customerId: string): Promise<PortalSub[]>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  setCancelAtPeriodEnd(subscriptionId: string): Promise<void>;
  priceIdFor(tier: PaidTier): Promise<string | null>;
  /** subscriptions.update with the new price and proration; returns the new status. */
  changeSubscriptionPrice(subscriptionId: string, itemId: string, priceId: string): Promise<string>;
}

export interface PortalResult {
  status: number;
  body: Record<string, unknown>;
}

const ACTIONS = new Set(['portal', 'cancel', 'status', 'change_plan']);

function openSubscription(subs: PortalSub[]): PortalSub | null {
  const open = subs.filter((s) => ACCESS_STATUSES.has(s.status)).sort((a, b) => b.created - a.created);
  return open[0] ?? null;
}

export async function handlePortal(
  input: { userId: string; action: string; returnUrl: string; tier?: string },
  deps: PortalDeps,
): Promise<PortalResult> {
  if (!ACTIONS.has(input.action)) return { status: 400, body: { error: 'Action inconnue', code: 'invalid_action' } };

  const profile = await deps.getProfile(input.userId);
  const customerId = profile?.stripe_customer_id ?? null;
  const isLifetime = profile?.subscription_tier === 'lifetime';

  if (input.action === 'status') {
    if (!customerId) return { status: 200, body: { active: false, cancel_at_period_end: false } };
    const sub = openSubscription(await deps.listSubscriptions(customerId));
    if (!sub) return { status: 200, body: { active: false, cancel_at_period_end: false } };
    return {
      status: 200,
      body: {
        active: true,
        status: sub.status,
        tier: tierForProduct(sub.productId, deps.config),
        cancel_at_period_end: sub.cancelAtPeriodEnd,
        current_period_end: sub.currentPeriodEnd,
        trial_end: sub.trialEnd,
      },
    };
  }

  if (input.action === 'portal') {
    if (!customerId) return { status: 404, body: { error: 'Aucun compte de facturation.', code: 'no_customer' } };
    return { status: 200, body: { url: await deps.createPortalSession(customerId, input.returnUrl) } };
  }

  if (isLifetime) return { status: 409, body: { error: 'Votre accès à vie ne se résilie pas.', code: 'lifetime' } };

  if (input.action === 'change_plan') {
    const tier = input.tier;
    if (tier !== 'standard' && tier !== 'premium') {
      return { status: 400, body: { error: 'Offre invalide', code: 'invalid_tier' } };
    }
    const sub = customerId ? openSubscription(await deps.listSubscriptions(customerId)) : null;
    if (!sub || !sub.itemId) return { status: 404, body: { error: 'Aucun abonnement actif trouvé', code: 'no_subscription' } };
    if (tierForProduct(sub.productId, deps.config) === tier) {
      return { status: 409, body: { error: 'Vous êtes déjà sur cette offre.', code: 'same_plan' } };
    }
    const priceId = await deps.priceIdFor(tier);
    if (!priceId) return { status: 500, body: { error: 'Prix non configuré.', code: 'price_not_configured' } };
    const status = await deps.changeSubscriptionPrice(sub.id, sub.itemId, priceId);
    return { status: 200, body: { success: true, tier, status } };
  }

  // cancel (at period end; for a trial this is the end of the trial)
  const sub = customerId ? openSubscription(await deps.listSubscriptions(customerId)) : null;
  if (!sub) return { status: 404, body: { error: 'Aucun abonnement actif trouvé', code: 'no_subscription' } };
  await deps.setCancelAtPeriodEnd(sub.id);
  return { status: 200, body: { success: true, cancel_at_period_end: true, current_period_end: sub.currentPeriodEnd } };
}
