import { callEdge } from '@/lib/edge';

/** Billing actions served by the stripe-portal Edge Function. */

export type PlanTier = 'standard' | 'premium';

export type ChangePlanResult =
  | { ok: true; tier: string; status: string }
  | { ok: false; code: 'invalid_tier' | 'lifetime' | 'same_plan' | 'no_subscription' | 'error' };

const CHANGE_CODES = new Set(['invalid_tier', 'lifetime', 'same_plan', 'no_subscription']);

/** Switch an existing subscription to another plan (prorated by Stripe). */
export async function changePlan(tier: PlanTier): Promise<ChangePlanResult> {
  try {
    const { status, data } = await callEdge('stripe-portal', { action: 'change_plan', tier });
    if (status === 200 && data?.success) return { ok: true, tier: String(data.tier ?? tier), status: String(data.status ?? '') };
    const code = data?.code;
    return { ok: false, code: CHANGE_CODES.has(code) ? code : 'error' };
  } catch {
    return { ok: false, code: 'error' };
  }
}

export interface BillingStatus {
  active: boolean;
  status: string | null;
  tier: string | null;
  cancel_at_period_end: boolean;
  /** Unix seconds or null. */
  current_period_end: number | null;
  /** Unix seconds or null. */
  trial_end: number | null;
}

/** Current subscription state, or null if it can't be read. */
export async function getBillingStatus(): Promise<BillingStatus | null> {
  try {
    const { status, data } = await callEdge('stripe-portal', { action: 'status' });
    if (status !== 200 || !data) return null;
    return {
      active: !!data.active,
      status: data.status ?? null,
      tier: data.tier ?? null,
      cancel_at_period_end: !!data.cancel_at_period_end,
      current_period_end: typeof data.current_period_end === 'number' ? data.current_period_end : null,
      trial_end: typeof data.trial_end === 'number' ? data.trial_end : null,
    };
  } catch {
    return null;
  }
}

export type PortalResult = { ok: true; url: string } | { ok: false; code: 'no_customer' | 'error' };

/** Stripe billing portal URL; 'no_customer' for accounts that never paid. */
export async function openPortal(returnUrl: string): Promise<PortalResult> {
  try {
    const { status, data } = await callEdge('stripe-portal', { action: 'portal', return_url: returnUrl });
    if (status === 200 && data?.url) return { ok: true, url: String(data.url) };
    return { ok: false, code: data?.code === 'no_customer' ? 'no_customer' : 'error' };
  } catch {
    return { ok: false, code: 'error' };
  }
}

export type CancelResult =
  | { ok: true; cancel_at_period_end: boolean; current_period_end: number | null }
  | { ok: false };

/** Cancel at period end; access stays until current_period_end. */
export async function cancelSubscription(): Promise<CancelResult> {
  try {
    const { status, data } = await callEdge('stripe-portal', { action: 'cancel' });
    if (status !== 200 || !data) return { ok: false };
    return { ok: true, cancel_at_period_end: !!data.cancel_at_period_end, current_period_end: typeof data.current_period_end === 'number' ? data.current_period_end : null };
  } catch {
    return { ok: false };
  }
}

const LOCALE: Record<string, string> = { fr: 'fr-FR', en: 'en-GB', ar: 'ar', es: 'es-ES', pt: 'pt-PT', zh: 'zh-CN', tr: 'tr-TR' };

/** Format a Stripe date (Unix seconds) for display. */
export function formatPeriodEnd(value: number | null | undefined, language: string): string | null {
  if (typeof value !== 'number') return null;
  const d = new Date(value * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(LOCALE[language] ?? 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}
