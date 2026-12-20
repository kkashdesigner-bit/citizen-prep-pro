// handler.ts — checkout rules with injected I/O (unit-tested by handler.test.ts).
// index.ts does auth, rate limiting and request parsing, then calls createCheckout.
//
// Responses:
//   200 { url }                                  → redirect to Stripe Checkout
//   400 { error, code: 'invalid_tier' }
//   409 { error, code: 'lifetime_owner' }        → user already has lifetime access
//   409 { error, code: 'has_subscription' }      → use stripe-portal 'change_plan' instead
//   500 { error, code: 'price_not_configured' }

import {
  type BillingConfig,
  hasOpenSubscription,
  isTrialEligible,
  type SubscriptionLite,
  successUrlFor,
} from './billing.ts';

export const TRIAL_DAYS = 3;
export type CheckoutTier = 'standard' | 'premium' | 'lifetime';
const TIERS = new Set<string>(['standard', 'premium', 'lifetime']);

export interface SessionParams {
  mode: 'subscription' | 'payment';
  customerId: string;
  userId: string;
  priceId: string;
  trialDays: number;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutDeps {
  config: BillingConfig;
  getProfile(userId: string): Promise<{
    stripe_customer_id: string | null;
    display_name: string | null;
    subscription_tier: string | null;
  } | null>;
  saveCustomerId(userId: string, customerId: string): Promise<void>;
  /** Stripe customer whose metadata.supabase_user_id equals userId, if any. */
  findCustomerByUserId(userId: string): Promise<string | null>;
  createCustomer(input: { email: string | null; name: string | null; userId: string }): Promise<string>;
  /** Every subscription of the customer, any status. */
  listSubscriptions(customerId: string): Promise<SubscriptionLite[]>;
  priceIdFor(tier: CheckoutTier): Promise<string | null>;
  createSession(params: SessionParams): Promise<string>;
}

export interface CheckoutResult {
  status: number;
  body: Record<string, unknown>;
}

export async function createCheckout(
  input: { user: { id: string; email: string | null }; tier: string; returnUrl: string },
  deps: CheckoutDeps,
): Promise<CheckoutResult> {
  if (!TIERS.has(input.tier)) return { status: 400, body: { error: 'Offre invalide', code: 'invalid_tier' } };
  const tier = input.tier as CheckoutTier;
  const { user } = input;

  const profile = await deps.getProfile(user.id);
  if (profile?.subscription_tier === 'lifetime') {
    return { status: 409, body: { error: 'Vous avez déjà un accès à vie.', code: 'lifetime_owner' } };
  }

  // Customer: the profile's own id, else one created for this user (metadata
  // match). Never adopt a customer found by email.
  let customerId = profile?.stripe_customer_id ?? null;
  if (!customerId) {
    customerId = await deps.findCustomerByUserId(user.id) ??
      await deps.createCustomer({ email: user.email, name: profile?.display_name ?? null, userId: user.id });
    await deps.saveCustomerId(user.id, customerId);
  }

  const subs = await deps.listSubscriptions(customerId);
  if (tier !== 'lifetime' && hasOpenSubscription(subs)) {
    return { status: 409, body: { error: 'Vous avez déjà un abonnement actif.', code: 'has_subscription' } };
  }

  const priceId = await deps.priceIdFor(tier);
  if (!priceId) return { status: 500, body: { error: 'Prix non configuré.', code: 'price_not_configured' } };

  const url = await deps.createSession({
    mode: tier === 'lifetime' ? 'payment' : 'subscription',
    customerId,
    userId: user.id,
    priceId,
    trialDays: tier !== 'lifetime' && isTrialEligible(subs) ? TRIAL_DAYS : 0,
    successUrl: successUrlFor(input.returnUrl),
    cancelUrl: input.returnUrl,
  });
  return { status: 200, body: { url } };
}
