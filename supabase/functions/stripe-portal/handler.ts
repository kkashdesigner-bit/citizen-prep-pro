// handler.ts — billing self-service with injected I/O (unit-tested by handler.test.ts).
// index.ts does auth, rate limiting and request parsing (requestFromBody below).
//
// POST body { action, return_url? } → responses:
//   status          200 { active:false, cancel_at_period_end:false }
//                   200 { active:true, status, tier, level, cancel_at, cancel_at_period_end,
//                         current_period_end, trial_end }
//                   Reports the subscription the other actions act on: the newest open one on a
//                   known plan (monthly before legacy yearly), else the newest open one.
//                   (open = active | trialing | past_due; tier is the legacy name or null for v2
//                   prices, level is 'essentiel' | 'complet' | null for an unknown price)
//   portal          200 { url } | 404 { code:'no_customer' }
//   cancel          at period end; also sets metadata gocivique_ends_with_period '1'.
//                   200 { success:true, cancel_at_period_end:true, current_period_end }
//                   409 { code:'lifetime' } | 404 { code:'no_subscription' }
//   change_plan     DISABLED: 409 { code:'plan_change_unavailable' }, no DB or Stripe call.
//                   (A prorated price swap would charge without granting access: grants come
//                   only from invoice.paid. A level change goes through a new offer instead.)
//   sync_exam_date  no body fields: the exam date is read from user_profile server-side.
//                   200 { cancel_at: number | null } (the subscription's cancel_at afterwards)
//                   409 { code:'lifetime' } | 404 { code:'no_subscription' } (no open monthly/legacy sub)
// Lifetime = current_access() says complet with access_until NULL, or the legacy profile tier 'lifetime'.
// profiles.subscription_tier and access_grants are written by stripe-webhook only
// (grants from checkout / invoice.paid); this function never writes them.

import { levelFromLegacyTier, type Level } from '../_shared/pricing.ts';
import { ACCESS_STATUSES, type BillingConfig, type SubscriptionLite, tierForProduct } from './billing.ts';
import { classifySub, type PlanInfo, type PortalPrices } from './plans.ts';
import {
  CANCEL_AT_APPLIED, ENDS_WITH_PERIOD, examSyncTarget, examSyncUpdate, needsAppliedMarker, parseExamDate, syncBlocked,
} from './sync.ts';

export { CANCEL_AT_APPLIED, ENDS_WITH_PERIOD };

export interface PortalSub extends SubscriptionLite {
  itemId: string | null;
  priceId: string | null;
  /** price.recurring.interval ('month' | 'year' | …), null when unknown. */
  interval: string | null;
  cancelAt: number | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  trialEnd: number | null;
  metadata: Record<string, string>;
}

/** One row of rpc current_access(p_user). */
export interface CurrentAccess {
  level: string;
  access_until: string | null;
  source: string | null;
}

/** rpc current_access returns a one-row table; anything else is an error. */
export function oneAccessRow(data: unknown): CurrentAccess {
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error(`current_access: expected one row, got ${Array.isArray(data) ? data.length : typeof data}`);
  }
  return data[0] as CurrentAccess;
}

export type SubscriptionUpdateParams =
  | { cancel_at: number | ''; proration_behavior: 'none'; metadata: Record<string, string> }
  | { metadata: Record<string, string> }
  | { cancel_at_period_end: true; metadata: Record<string, string> };

export interface PortalProfile {
  stripe_customer_id: string | null;
  subscription_tier: string | null;
  email?: string | null;
  display_name?: string | null;
}

export interface PortalDeps {
  config: BillingConfig;
  prices: PortalPrices;
  now(): Date;
  getProfile(userId: string): Promise<PortalProfile | null>;
  /** rpc current_access(p_user), service role. Throws on a DB error or a row count other than 1. */
  getCurrentAccess(userId: string): Promise<CurrentAccess>;
  /** user_profile.exam_date as stored (normally 'YYYY-MM-DD' or null). Throws on a DB error. */
  getExamDate(userId: string): Promise<unknown>;
  listSubscriptions(customerId: string): Promise<PortalSub[]>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  /** stripe.subscriptions.update(id, params). */
  updateSubscription(subscriptionId: string, params: SubscriptionUpdateParams): Promise<void>;
  /** POST send-email { type, data } with the service role key; throws when not sent. */
  sendEmail(type: string, data: Record<string, unknown>): Promise<void>;
  log?(msg: string): void;
}

export interface PortalResult {
  status: number;
  body: Record<string, unknown>;
}

export interface PortalRequest {
  action: string;
  tier?: string;
  level?: string;
  return_url?: unknown;
}

/** The only body fields the portal reads. Anything else (exam_date, cancel_at…) is dropped; '' counts as missing. */
export function requestFromBody(body: Record<string, unknown>): PortalRequest {
  const s = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
  return { action: s(body.action) ?? '', tier: s(body.tier), level: s(body.level), return_url: body.return_url };
}

/**
 * Target level of a plan-change request: level when it is a non-empty string,
 * else the legacy tier ('standard' | 'premium'). Unused while change_plan is
 * disabled; kept so the request contract stays defined.
 */
export function targetLevel(input: { level?: unknown; tier?: unknown }): Level | null {
  if (typeof input.level === 'string' && input.level !== '') {
    return input.level === 'essentiel' || input.level === 'complet' ? input.level : null;
  }
  if (input.tier === 'standard' || input.tier === 'premium') return levelFromLegacyTier(input.tier);
  return null;
}

const ACTIONS = new Set(['portal', 'cancel', 'status', 'change_plan', 'sync_exam_date']);

const ERR = {
  lifetime: { status: 409, body: { error: 'Votre accès à vie ne se résilie pas.', code: 'lifetime' } },
  noSub: { status: 404, body: { error: 'Aucun abonnement actif trouvé', code: 'no_subscription' } },
  noMonthly: { status: 404, body: { error: 'Aucun abonnement mensuel actif trouvé', code: 'no_subscription' } },
  planChange: { status: 409, body: { error: 'Le changement de formule se fait via une nouvelle offre.', code: 'plan_change_unavailable' } },
} satisfies Record<string, PortalResult>;

const newestFirst = (a: PortalSub, b: PortalSub) => b.created - a.created;

function openSubscription(subs: PortalSub[]): PortalSub | null {
  return subs.filter((s) => ACCESS_STATUSES.has(s.status)).sort(newestFirst)[0] ?? null;
}

/** Newest open subscription on a known plan; monthly ones (v2 or legacy) before a legacy yearly. */
function openPlanSubscription(subs: PortalSub[], prices: PortalPrices): { sub: PortalSub; plan: PlanInfo } | null {
  const open = subs
    .filter((s) => ACCESS_STATUSES.has(s.status))
    .map((sub) => ({ sub, plan: classifySub(sub, prices) }))
    .filter((x): x is { sub: PortalSub; plan: PlanInfo } => x.plan !== null)
    .sort((a, b) => Number(a.plan.yearly) - Number(b.plan.yearly) || newestFirst(a.sub, b.sub));
  return open[0] ?? null;
}

async function isLifetime(userId: string, profileTier: string | null | undefined, deps: PortalDeps): Promise<boolean> {
  if (profileTier === 'lifetime') return true; // legacy guard
  const a = await deps.getCurrentAccess(userId);
  return a.level === 'complet' && a.access_until === null;
}

export async function handlePortal(
  input: { userId: string; action: string; returnUrl: string; tier?: string; level?: string },
  deps: PortalDeps,
): Promise<PortalResult> {
  if (!ACTIONS.has(input.action)) return { status: 400, body: { error: 'Action inconnue', code: 'invalid_action' } };
  // Disabled before any read: no proration is ever charged from here.
  if (input.action === 'change_plan') return ERR.planChange;

  const profile = await deps.getProfile(input.userId);
  const customerId = profile?.stripe_customer_id ?? null;

  if (input.action === 'status') {
    if (!customerId) return { status: 200, body: { active: false, cancel_at_period_end: false } };
    const subs = await deps.listSubscriptions(customerId);
    const sub = openPlanSubscription(subs, deps.prices)?.sub ?? openSubscription(subs);
    if (!sub) return { status: 200, body: { active: false, cancel_at_period_end: false } };
    return {
      status: 200,
      body: {
        active: true,
        status: sub.status,
        tier: tierForProduct(sub.productId, deps.config),
        level: classifySub(sub, deps.prices)?.level ?? null,
        cancel_at: sub.cancelAt,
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

  if (await isLifetime(input.userId, profile?.subscription_tier, deps)) return ERR.lifetime;

  if (input.action === 'sync_exam_date') return await syncExamDate(input.userId, profile, deps);

  // cancel (at period end; for a trial this is the end of the trial)
  const sub = customerId ? openSubscription(await deps.listSubscriptions(customerId)) : null;
  if (!sub) return ERR.noSub;
  // The durable flag tells sync_exam_date never to move this subscription's end again.
  await deps.updateSubscription(sub.id, { cancel_at_period_end: true, metadata: { [ENDS_WITH_PERIOD]: '1' } });
  return { status: 200, body: { success: true, cancel_at_period_end: true, current_period_end: sub.currentPeriodEnd } };
}

/**
 * Puts the open monthly subscription's cancel_at on the user's exam date
 * (00:00 Paris the day after), or clears it when there is no date.
 * This only touches the Stripe subscription: it never writes access_grants,
 * so a pass (or any paid period already granted) is never shortened.
 */
async function syncExamDate(userId: string, profile: PortalProfile | null, deps: PortalDeps): Promise<PortalResult> {
  const log = deps.log ?? console.error;
  const customerId = profile?.stripe_customer_id ?? null;
  const found = customerId ? openPlanSubscription(await deps.listSubscriptions(customerId), deps.prices) : null;
  if (!found) return ERR.noMonthly;
  const { sub, plan } = found;
  const previousCancelAt = sub.cancelAt;
  const unchanged: PortalResult = { status: 200, body: { cancel_at: sub.cancelAt } };

  const raw = await deps.getExamDate(userId);
  const parsed = parseExamDate(raw);
  if (parsed.kind === 'invalid') {
    log(`sync_exam_date: unreadable exam_date ${JSON.stringify(raw)} for ${userId}; subscription ${sub.id} left as is`);
    return unchanged;
  }

  const s = {
    status: sub.status, cancel_at: sub.cancelAt, cancel_at_period_end: sub.cancelAtPeriodEnd,
    current_period_end: sub.currentPeriodEnd, metadata: sub.metadata,
  };
  if (syncBlocked(s, plan.yearly)) return unchanged;

  const target = parsed.kind === 'date' ? examSyncTarget(parsed.date, deps.now()) : null;
  const update = examSyncUpdate(s, target, plan.yearly);
  if (!update) {
    // Same cancel_at, but a checkout-time gocivique_cancel_at is still pending:
    // write only the marker (metadata-only update) so the webhook never applies it later.
    if (needsAppliedMarker(s)) await deps.updateSubscription(sub.id, { metadata: { [CANCEL_AT_APPLIED]: '1' } });
    return unchanged;
  }

  // The marker stops stripe-webhook from re-applying an older gocivique_cancel_at.
  await deps.updateSubscription(sub.id, {
    cancel_at: update.cancel_at,
    proration_behavior: 'none',
    metadata: { [CANCEL_AT_APPLIED]: '1' },
  });
  if (update.cancel_at !== '') return { status: 200, body: { cancel_at: update.cancel_at } };

  // Cleared: the subscription now renews every month. Best effort: the Stripe change stands.
  // The send-email template 'monthly_renews_no_date' ships with the pricing emails (held task 9);
  // until then send-email rejects the type and this is a logged no-op.
  if (!profile?.email) {
    log(`monthly_renews_no_date not sent for ${userId}: no email on the profile`);
  } else {
    try {
      await deps.sendEmail('monthly_renews_no_date', {
        email: profile.email, firstName: profile.display_name ?? '', previous_cancel_at: previousCancelAt,
      });
    } catch (e) {
      log(`monthly_renews_no_date failed for ${userId} (${sub.id}): ${String(e)}`);
    }
  }
  return { status: 200, body: { cancel_at: null } };
}
