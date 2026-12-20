// grants.ts — pure mapping from Stripe objects to access_grants rows (pricing v2).
// No network, no Deno APIs: unit-tested by grants_test.ts. handler.ts writes the
// rows with INSERT ... ON CONFLICT (stripe_ref) DO NOTHING, so every stripe_ref
// built here must be stable across retries of the same Stripe object.

import { type Level, passEnd, passStart, type PassOffer } from '../_shared/pricing.ts';
import type { SubscriptionLite } from './billing.ts';

/** A Stripe subscription, reduced to what the webhook and the legacy sync read. */
export interface SubscriptionDetail extends SubscriptionLite {
  customerId: string | null;
  priceId: string | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  current_period_start: number | null;
  current_period_end: number | null;
  metadata: Record<string, string>;
}

export type GrantSource = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime' | 'legacy';

export interface GrantRow {
  user_id: string;
  level: Level;
  source: GrantSource;
  starts_at: Date;
  ends_at: Date | null;
  amount_cents: number;
  stripe_ref: string;
}

export type NewGrant = Omit<GrantRow, 'user_id'>;

/** An access_grants row as read back from the DB (dates parsed). */
export interface ExistingGrant {
  id: string;
  user_id: string;
  level: string;
  source: string;
  starts_at: Date;
  ends_at: Date | null;
  revoked_at: Date | null;
  stripe_ref: string | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const idOf = (v: unknown): string | null =>
  str(v) ?? (v && typeof v === 'object' ? str((v as Record<string, unknown>).id) : null);
const isLevel = (v: unknown): v is Level => v === 'essentiel' || v === 'complet';
const PASS_OFFERS = new Set<string>(['pass_3m', 'pass_exam', 'extension']);
const cents = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

export interface CheckoutSessionLite {
  id: string;
  amount_total?: number | null;
  payment_intent?: unknown;
  metadata?: Record<string, string> | null;
}

/** The grant's stripe_ref for a payment-mode session: the payment_intent id, else 'cs:<session id>'. */
export function paymentRef(session: CheckoutSessionLite): string {
  return idOf(session.payment_intent) ?? `cs:${session.id}`;
}

/**
 * A settled payment-mode checkout → its grant (without user_id), or null when
 * the metadata names no grantable offer (monthly / upgrade_pass / unknown / missing)
 * or a pass has no valid level.
 */
export function grantFromCheckoutPayment(
  session: CheckoutSessionLite,
  sameLevelLatestEnd: Date | null,
  now: Date,
): NewGrant | null {
  const meta = session.metadata ?? {};
  const offer = str(meta.offer);
  const base = { amount_cents: cents(session.amount_total), stripe_ref: paymentRef(session) };
  if (offer === 'lifetime') {
    return { level: 'complet', source: 'lifetime', starts_at: new Date(now.getTime()), ends_at: null, ...base };
  }
  if (!offer || !PASS_OFFERS.has(offer)) return null;
  if (!isLevel(meta.level)) return null;
  const starts = passStart(now, sameLevelLatestEnd);
  return { level: meta.level, source: offer as PassOffer, starts_at: starts, ends_at: passEnd(starts, offer as PassOffer), ...base };
}

// ── invoices ────────────────────────────────────────────────────
export type PriceMap = Record<string, { level: Level; source: 'monthly' | 'legacy' }>;

/**
 * Price/product ids → level + source.
 * - v2 monthly price ids (STRIPE_ESSENTIEL_MONTHLY_PRICE_ID, STRIPE_COMPLET_MONTHLY_PRICE_ID) → monthly;
 * - old STANDARD product (+ STRIPE_STANDARD_PRICE_ID, and STRIPE_YEARLY_PRICE_ID /
 *   STRIPE_YEARLY_PRODUCT_ID if one ever appears) → essentiel legacy;
 * - old PREMIUM product (+ STRIPE_PREMIUM_PRICE_ID) → complet legacy.
 * Unset env vars are simply absent from the map.
 * STRIPE_ESSENTIEL_MONTHLY_PRICE_ID is no longer sold by checkout; it is still read here
 * only to recognise legacy or in-flight invoices on that price. Leaving it unset is
 * harmless: no such subscription exists, so no invoice can carry it.
 */
export function priceMapFromEnv(
  get: (name: string) => string | undefined,
  legacy: { standardProductId: string; premiumProductId: string },
): PriceMap {
  const m: PriceMap = {};
  const put = (id: string | undefined, level: Level, source: 'monthly' | 'legacy') => {
    const v = id?.trim();
    if (v) m[v] = { level, source };
  };
  put(get('STRIPE_ESSENTIEL_MONTHLY_PRICE_ID'), 'essentiel', 'monthly');
  put(get('STRIPE_COMPLET_MONTHLY_PRICE_ID'), 'complet', 'monthly');
  put(legacy.standardProductId, 'essentiel', 'legacy');
  put(legacy.premiumProductId, 'complet', 'legacy');
  put(get('STRIPE_STANDARD_PRICE_ID'), 'essentiel', 'legacy');
  put(get('STRIPE_PREMIUM_PRICE_ID'), 'complet', 'legacy');
  put(get('STRIPE_YEARLY_PRICE_ID'), 'essentiel', 'legacy');
  put(get('STRIPE_YEARLY_PRODUCT_ID'), 'essentiel', 'legacy');
  return m;
}

/** Look a price up by price id first, then by product id. */
export function lookupPrice(priceId: string | null, productId: string | null, map: PriceMap) {
  if (priceId && Object.hasOwn(map, priceId)) return map[priceId];
  if (productId && Object.hasOwn(map, productId)) return map[productId];
  return null;
}

// Event payloads follow the WEBHOOK ENDPOINT's API version, not the SDK pin.
// The live endpoint is on 2026-01-28.clover (deploy runbook: check it in Stripe
// Dashboard → Developers → Webhooks → endpoint → API version before deploying).
// Primary path = clover shape; the pre-2025 shape (2023-10-16) is a fallback.
//
// clover invoice:      invoice.parent.subscription_details.subscription
// clover invoice line: line.parent.subscription_item_details.subscription (line.parent.type
//                      'subscription_item_details'), line.pricing.price_details.{price, product}
// old invoice:         invoice.subscription; line.type 'subscription', line.price.{id, product}
// both:                line.period.{start, end}, invoice.amount_paid, invoice.id
export interface InvoiceLineLite {
  // old shape
  type?: string | null;
  subscription?: unknown;
  price?: { id?: string | null; product?: unknown } | null;
  // clover shape
  parent?: { type?: string | null; subscription_item_details?: { subscription?: unknown } | null } | null;
  pricing?: { price_details?: { price?: unknown; product?: unknown } | null } | null;
  period?: { start?: number | null; end?: number | null } | null;
}

export interface InvoiceLite {
  id: string;
  amount_paid?: number | null;
  /** old shape */
  subscription?: unknown;
  /** clover shape */
  parent?: { subscription_details?: { subscription?: unknown } | null } | null;
  lines?: { data?: InvoiceLineLite[] | null } | null;
}

export interface SubscriptionScheduleLite {
  id: string;
  cancel_at: number | null;
}

/** The invoice's subscription id: clover parent.subscription_details, else the old field. */
export function invoiceSubscriptionId(invoice: InvoiceLite): string | null {
  return idOf(invoice.parent?.subscription_details?.subscription) ?? idOf(invoice.subscription);
}

/** A line that bills a subscription item (clover parent, else old type). */
export function isSubscriptionLine(l: InvoiceLineLite): boolean {
  if (l.parent) return l.parent.type === 'subscription_item_details' || !!l.parent.subscription_item_details;
  return l.type === 'subscription';
}

/** Price and product ids of a line: clover pricing.price_details, else the old price object. */
export function linePrice(l: InvoiceLineLite): { priceId: string | null; productId: string | null } {
  const d = l.pricing?.price_details;
  return {
    priceId: idOf(d?.price) ?? str(l.price?.id),
    productId: idOf(d?.product) ?? idOf(l.price?.product),
  };
}

export function subscriptionLines(invoice: InvoiceLite): InvoiceLineLite[] {
  return (invoice.lines?.data ?? []).filter(isSubscriptionLine);
}

/** The invoice's subscription line with a known price (+ its mapping), or null. */
export function invoiceSubscriptionLine(invoice: InvoiceLite, map: PriceMap) {
  for (const l of subscriptionLines(invoice)) {
    const { priceId, productId } = linePrice(l);
    const hit = lookupPrice(priceId, productId, map);
    if (hit) return { line: l, ...hit };
  }
  return null;
}

/**
 * A paid invoice → its grant (period of the subscription line, capped by the
 * subscription's cancel_at), or null for an unknown price or an empty period.
 */
export function grantFromInvoice(
  invoice: InvoiceLite,
  subscription: SubscriptionScheduleLite,
  map: PriceMap,
): NewGrant | null {
  const hit = invoiceSubscriptionLine(invoice, map);
  if (!hit) return null;
  const start = hit.line.period?.start, end = hit.line.period?.end;
  if (typeof start !== 'number' || typeof end !== 'number') return null;
  let endSec = end;
  if (typeof subscription.cancel_at === 'number' && subscription.cancel_at < endSec) endSec = subscription.cancel_at;
  if (endSec <= start) return null;
  return {
    level: hit.level,
    source: hit.source,
    starts_at: new Date(start * 1000),
    ends_at: new Date(endSec * 1000),
    amount_cents: cents(invoice.amount_paid),
    stripe_ref: invoice.id,
  };
}

// ── upgrade_pass ────────────────────────────────────────────────
export interface UpgradePlan {
  updates: { id: string; ends_at?: Date; revoked_at?: Date }[];
  inserts: GrantRow[];
}

/**
 * Remaining essentiel pass/extension time → complet.
 * Only non-revoked essentiel pass_3m / pass_exam / extension rows ending after now.
 * A started row (starts_at < now) is cut at now and continued as complet; a row
 * starting now or later is revoked and copied as complet over the same period.
 * Copies use stripe_ref `${ref}:${originalId}` (retry-safe); the first one carries
 * amountCents, the others 0. Rows are processed in starts_at order.
 * Callers must write the inserts before the updates, so a retry after a partial
 * failure still finds the rows to convert.
 */
export function upgradeRows(grants: ExistingGrant[], now: Date, ref: string, amountCents = 0): UpgradePlan {
  const t = now.getTime();
  const rows = grants
    .filter((g) => g.revoked_at === null && g.level === 'essentiel' && PASS_OFFERS.has(g.source) &&
      g.ends_at !== null && g.ends_at.getTime() > t)
    .sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime() || a.id.localeCompare(b.id));
  const plan: UpgradePlan = { updates: [], inserts: [] };
  for (const g of rows) {
    const started = g.starts_at.getTime() < t;
    plan.updates.push(started ? { id: g.id, ends_at: new Date(t) } : { id: g.id, revoked_at: new Date(t) });
    plan.inserts.push({
      user_id: g.user_id,
      level: 'complet',
      source: g.source as PassOffer,
      starts_at: new Date(started ? t : g.starts_at.getTime()),
      ends_at: new Date(g.ends_at!.getTime()),
      amount_cents: plan.inserts.length === 0 ? cents(amountCents) : 0,
      stripe_ref: `${ref}:${g.id}`,
    });
  }
  return plan;
}

/** Non-revoked grants that are running at `now` or start later. */
export function liveGrants(grants: ExistingGrant[], now: Date): ExistingGrant[] {
  const t = now.getTime();
  return grants.filter((g) => g.revoked_at === null && (g.ends_at === null || g.ends_at.getTime() > t));
}

/** Non-revoked grants running at `now`. */
export function activeGrants(grants: ExistingGrant[], now: Date): ExistingGrant[] {
  const t = now.getTime();
  return liveGrants(grants, now).filter((g) => g.starts_at.getTime() <= t);
}

export const isLegacyBackfill = (g: ExistingGrant): boolean =>
  g.source === 'legacy' && (g.stripe_ref ?? '').startsWith('legacy-sub-');

/** Latest ends_at among the non-revoked grants of `level` ending after now (open-ended rows and the legacy-sub backfill ignored). */
export function sameLevelLatestEnd(grants: ExistingGrant[], level: Level, now: Date): Date | null {
  let best: Date | null = null;
  for (const g of liveGrants(grants, now)) {
    if (g.level !== level || g.ends_at === null) continue;
    // The 35-day legacy-sub backfill is a placeholder for the real legacy period
    // (written by invoice.paid / legacy_sync): never stack a pass after it.
    if (isLegacyBackfill(g)) continue;
    if (!best || g.ends_at.getTime() > best.getTime()) best = g.ends_at;
  }
  return best;
}

/**
 * Latest ends_at among the user's subscription grants (monthly / legacy, ANY level)
 * running at `now`: the end of the subscription's current paid period. Open-ended
 * rows and the legacy-sub backfill are ignored.
 */
export function runningSubscriptionEnd(grants: ExistingGrant[], now: Date): Date | null {
  let best: Date | null = null;
  for (const g of activeGrants(grants, now)) {
    if ((g.source !== 'monthly' && g.source !== 'legacy') || g.ends_at === null || isLegacyBackfill(g)) continue;
    if (!best || g.ends_at.getTime() > best.getTime()) best = g.ends_at;
  }
  return best;
}

/** Latest ends_at among the live (not revoked, ending after now) pass_3m / pass_exam / extension grants, any level. */
export function livePassEnd(grants: ExistingGrant[], now: Date): Date | null {
  let best: Date | null = null;
  for (const g of liveGrants(grants, now)) {
    if (!PASS_OFFERS.has(g.source) || g.ends_at === null) continue;
    if (!best || g.ends_at.getTime() > best.getTime()) best = g.ends_at;
  }
  return best;
}

/** The later of two optional dates (null = none). */
export function laterOf(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return b.getTime() > a.getTime() ? b : a;
}

/**
 * The date a new pass / extension from a payment checkout must stack after (null =
 * starts now), from the ledger, for grantFromCheckoutPayment. Null for a missing level
 * or a non-pass offer. handler.ts may push it later with the Stripe paid period
 * (paidPeriodEnd) for a pass without starts_now.
 * - Always after the user's same-level time (sameLevelLatestEnd).
 * - pass_3m / pass_exam without starts_now: also after the running monthly's paid
 *   period, whatever its level (the later of the two).
 * - starts_now '1' (checkout sets it when the running monthly is a LOWER level):
 *   the running monthly is not waited for. Same-level time already bought is still
 *   stacked after, so a starts_now pass never overlaps paid complet time.
 *   Known race: if the legacy essentiel renewal is charged between checkout and this
 *   webhook, the pass still starts now and the user keeps the renewed essentiel period
 *   under it (complet wins); that renewal is the last one, since the monthly is cut at
 *   its period end.
 * - A pass bought over an active essentiel PASS with no subscription starts at once
 *   (complet does not wait for essentiel pass time). essentiel v2 passes were never
 *   sold, so there are no real holders of one.
 * - extension: adds time. It stacks after the later of the latest live pass end of ANY
 *   level (a legacy essentiel pass included) and the same-level chain; starts_now is
 *   ignored for it (checkout never sets it on an extension).
 */
export function passStackEnd(grants: ExistingGrant[], meta: Record<string, string>, now: Date): Date | null {
  const level = meta.level, offer = meta.offer;
  if (!isLevel(level) || !offer || !PASS_OFFERS.has(offer)) return null;
  const same = sameLevelLatestEnd(grants, level, now);
  if (offer === 'extension') return laterOf(same, livePassEnd(grants, now));
  if (meta.starts_now === '1') return same;
  return laterOf(same, runningSubscriptionEnd(grants, now));
}

/**
 * End of the paid period of the given (running) Stripe subscriptions: for each, its
 * current_period_end, or its cancel_at when that comes first; the latest one after
 * now, else null. Covers what the ledger cannot see yet: a legacy subscriber whose
 * only grant is the legacy-sub backfill, or a period that rolled before the renewal's
 * invoice.paid was processed.
 */
export function paidPeriodEnd(subs: SubscriptionDetail[], now: Date): Date | null {
  let best: Date | null = null;
  for (const s of subs) {
    let end = s.current_period_end;
    if (typeof s.cancel_at === 'number' && (end === null || s.cancel_at < end)) end = s.cancel_at;
    if (typeof end !== 'number' || end * 1000 <= now.getTime()) continue;
    best = laterOf(best, new Date(end * 1000));
  }
  return best;
}

/** A lifetime owner: the c1 profile tier, or a non-revoked open-ended complet grant. */
export function isLifetimeOwner(profileTier: string | null, grants: ExistingGrant[]): boolean {
  return profileTier === 'lifetime' || grants.some((g) => g.revoked_at === null && g.ends_at === null && g.level === 'complet');
}

// ── refunds and disputes ────────────────────────────────────────
export interface RefundPlan {
  /** Every grant the payment matches, revoked or ended ones included. */
  matched: ExistingGrant[];
  /** Matched rows not yet revoked. */
  revoke: string[];
  /** Original essentiel rows to give back when an upgrade_pass payment is refunded. */
  restore: { id: string; ends_at?: Date; unrevoke?: true }[];
}

/**
 * Which grants a refunded / disputed payment covers, over ALL the user's rows:
 * - stripe_ref = payment_intent (passes, lifetime) or = invoice id (monthly / legacy);
 * - stripe_ref `${pi}:*` (complet copies written by an upgrade_pass payment);
 * - for every matched row, its upgrade copies `*:<row id>` (refund of an original pass).
 * Refunding an upgrade gives the essentiel time back: a cut original
 * (ends_at = copy.starts_at) gets its end restored to the copy's end; an original
 * revoked as a future row (same period as the copy) is un-revoked. Only copies not
 * yet revoked are restored, so a retry or a dispute after a refund restores nothing
 * twice; callers apply `restore` before `revoke`.
 */
export function refundPlan(grants: ExistingGrant[], paymentIntentId: string | null, invoiceId: string | null): RefundPlan {
  const refs = [paymentIntentId, invoiceId].filter((r): r is string => !!r);
  const upgradePrefix = paymentIntentId ? `${paymentIntentId}:` : null;
  const direct = grants.filter((g) => g.stripe_ref !== null &&
    (refs.includes(g.stripe_ref) || (upgradePrefix !== null && g.stripe_ref.startsWith(upgradePrefix))));
  const directIds = new Set(direct.map((g) => g.id));
  const copies = grants.filter((g) => g.stripe_ref !== null && !directIds.has(g.id) &&
    direct.some((d) => g.stripe_ref!.endsWith(`:${d.id}`)));
  const matched = [...direct, ...copies];
  const matchedIds = new Set(matched.map((g) => g.id));

  const restore: RefundPlan['restore'] = [];
  if (upgradePrefix) {
    for (const c of direct) {
      if (!c.stripe_ref!.startsWith(upgradePrefix) || c.revoked_at !== null || c.ends_at === null) continue;
      const o = grants.find((g) => g.id === c.stripe_ref!.slice(upgradePrefix.length));
      if (!o || matchedIds.has(o.id) || o.ends_at === null) continue;
      if (o.revoked_at === null && o.ends_at.getTime() === c.starts_at.getTime() && c.ends_at.getTime() > o.ends_at.getTime()) {
        restore.push({ id: o.id, ends_at: new Date(c.ends_at.getTime()) });
      } else if (o.revoked_at !== null && o.starts_at.getTime() === c.starts_at.getTime() && o.ends_at.getTime() === c.ends_at.getTime()) {
        restore.push({ id: o.id, unrevoke: true });
      }
    }
  }
  return { matched, revoke: matched.filter((g) => g.revoked_at === null).map((g) => g.id), restore };
}
