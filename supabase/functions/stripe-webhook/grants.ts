// grants.ts — pure mapping from Stripe objects to access_grants rows (pricing v2).
// No network, no Deno APIs: unit-tested by grants_test.ts. handler.ts writes the
// rows with INSERT ... ON CONFLICT (stripe_ref) DO NOTHING, so every stripe_ref
// built here must be stable across retries of the same Stripe object.

import { type Level, passEnd, passStart, type PassOffer, PRICE_CENTS } from '../_shared/pricing.ts';
import type { SubscriptionLite } from './billing.ts';

/** A Stripe subscription, reduced to what the webhook and the legacy sync read. */
export interface SubscriptionDetail extends SubscriptionLite {
  customerId: string | null;
  priceId: string | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  current_period_start: number | null;
  current_period_end: number | null;
  /** Unix seconds; set while the subscription is in trial (absent when not read). */
  trial_end?: number | null;
  /** The subscription's latest invoice id (absent when not read). */
  latestInvoiceId?: string | null;
  metadata: Record<string, string>;
}

export type GrantSource = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime' | 'legacy' | 'referral';

export interface GrantRow {
  user_id: string;
  level: Level;
  source: GrantSource;
  starts_at: Date;
  ends_at: Date | null;
  amount_cents: number;
  stripe_ref: string;
  /** Set only to write a grant already revoked (its charge was refunded or disputed first). */
  revoked_at?: Date;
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
  /** Amount paid for the grant (euro cents); absent when not read. */
  amount_cents?: number;
  /** When the row was written (the payment was recorded); absent when not read. */
  created_at?: Date;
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
export function refundPlan(
  grants: ExistingGrant[],
  paymentIntentId: string | null,
  invoiceId: string | null,
  /** Further exact stripe_refs the payment pays for (e.g. a legacy-period row). */
  extraRefs: string[] = [],
): RefundPlan {
  const refs = [paymentIntentId, invoiceId, ...extraRefs].filter((r): r is string => !!r);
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

// ── referral reward ─────────────────────────────────────────────
/** A public.referrals row (dates parsed). */
export interface ReferralLite {
  id: string;
  referrer_user_id: string;
  referred_user_id: string;
  status: string;
  created_at: Date;
  reward_ref: string | null;
  referrer_push_sub: string | null;
  referrer_push_from: Date | null;
  referrer_push_to: Date | null;
  referred_push_sub: string | null;
  referred_push_from: Date | null;
  referred_push_to: Date | null;
}

export type ReferralRole = 'referrer' | 'referred';

export const REFERRAL_REFERRER_CAP = 6;

/**
 * Smallest payment that earns the reward: the complet monthly price, compared with
 * the amount actually charged after discounts (invoice amount_paid, checkout
 * amount_total). A smaller payment neither earns it nor uses up the link.
 */
export const MIN_REFERRAL_PAYMENT_CENTS: number = PRICE_CENTS.complet.monthly;

export const referralGrantRef = (referralId: string, userId: string): string => `referral:${referralId}:${userId}`;

// Stripe metadata limits: keys up to 40 characters, values up to 500.
const PUSH_KEY_PREFIX = 'gc_rp_';
export const STRIPE_METADATA_KEY_MAX = 40;

/**
 * Subscription metadata key marking the push made for this referral (value:
 * pushMarkerValue): 'gc_rp_' + the referral id without dashes (38 characters for a uuid).
 */
export function referralPushKey(referralId: string): string {
  const key = `${PUSH_KEY_PREFIX}${referralId.replace(/-/g, '')}`;
  if (key.length > STRIPE_METADATA_KEY_MAX) throw new Error(`referralPushKey: key longer than ${STRIPE_METADATA_KEY_MAX} characters`);
  return key;
}

/** 32 hex digits → the dashed uuid form; anything else unchanged. */
const withDashes = (id: string): string =>
  /^[0-9a-fA-F]{32}$/.test(id) ? `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}` : id;

/** A push marker: '<from>:<to>:<at>' (unix seconds: period end before the push, trial_end it set, when it was made). */
export const pushMarkerValue = (from: number, to: number, at: number): string => `${from}:${to}:${at}`;

export interface PushMarker { from: number; to: number; at: number }

export function parsePushMarker(v: string | undefined | null): PushMarker | null {
  const m = /^(\d+):(\d+):(\d+)$/.exec(v ?? '');
  if (!m) return null;
  const [from, to, at] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return to > from ? { from, to, at } : null;
}

/**
 * Tombstone left by a revert under the same key: 'r:' + the marker. It is never a live
 * push (pushMarkers / findPushMarker / referralPushDecision ignore it); it only lets
 * isPushTrialInvoice recognise the push's 0 € invoice when it arrives after the revert.
 */
export const pushTombstoneValue = (from: number, to: number, at: number): string => `r:${pushMarkerValue(from, to, at)}`;

const parseTombstone = (v: string | undefined | null): PushMarker | null =>
  v && v.startsWith('r:') ? parsePushMarker(v.slice(2)) : null;

/** Every live referral push marker on a subscription's metadata, with the key it is stored under (tombstones excluded). */
export function pushMarkerEntries(meta: Record<string, string> | null | undefined): ({ key: string; referralId: string } & PushMarker)[] {
  const out: ({ key: string; referralId: string } & PushMarker)[] = [];
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (!k.startsWith(PUSH_KEY_PREFIX)) continue;
    const p = parsePushMarker(v);
    if (p) out.push({ key: k, referralId: withDashes(k.slice(PUSH_KEY_PREFIX.length)), ...p });
  }
  return out;
}

/** Live markers and tombstones alike (for recognising the push's 0 € invoice only). */
function pushWindows(meta: Record<string, string> | null | undefined): PushMarker[] {
  const out: PushMarker[] = [];
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (!k.startsWith(PUSH_KEY_PREFIX)) continue;
    const p = parsePushMarker(v) ?? parseTombstone(v);
    if (p) out.push(p);
  }
  return out;
}

/** Every referral push marker on a subscription's metadata. */
export function pushMarkers(meta: Record<string, string> | null | undefined): ({ referralId: string } & PushMarker)[] {
  return pushMarkerEntries(meta).map(({ key: _key, ...m }) => m);
}

/** This referral's live push marker on a subscription, with its key (a tombstone is not one). */
export function findPushMarker(meta: Record<string, string> | null | undefined, referralId: string) {
  const id = withDashes(referralId.replace(/-/g, ''));
  return pushMarkerEntries(meta).find((m) => m.referralId === id) ?? null;
}

/**
 * True when a 0 € invoice is the one Stripe issues at once for our trial_end change
 * (live marker, or the tombstone a revert left). That invoice:
 * - is not a renewal: billing_reason is neither 'subscription_cycle' nor
 *   'subscription_create' (a real 0 € renewal after a revert can span exactly
 *   [from, to] and must still grant);
 * - starts at the update time: the invoice LINE's period start is within 60 s of the
 *   marker's `at`;
 * - ends at the marker's `to`, or at the subscription's cancel_at when that comes before
 *   `to` (Stripe cuts the period to it), within 60 s (line period end, not the clipped grant);
 * - was created at or after the marker's `at`.
 * Unknown creation time → false (the usual rules apply).
 */
export function isPushTrialInvoice(
  meta: Record<string, string> | null | undefined,
  inv: { start: Date; end: Date; created: number | null; billingReason: string | null },
  cancelAt: number | null = null,
): boolean {
  if (inv.created === null) return false;
  if (inv.billingReason === 'subscription_cycle' || inv.billingReason === 'subscription_create') return false;
  const created = inv.created;
  const start = inv.start.getTime() / 1000, end = inv.end.getTime() / 1000;
  return pushWindows(meta).some((m) => created >= m.at && Math.abs(start - m.at) <= 60 && (
    Math.abs(end - m.to) <= 60 || (cancelAt !== null && cancelAt < m.to && Math.abs(end - cancelAt) <= 60)
  ));
}

/** Inquiry statuses: a question from the card issuer, not (yet) a dispute. */
export const INQUIRY_STATUSES: ReadonlySet<string> = new Set(['warning_needs_response', 'warning_under_review', 'warning_closed']);

/**
 * Whether a dispute on the charge blocks the grant: none, won, or any inquiry status →
 * no; a real dispute (needs_response, under_review, lost) or an unreadable status
 * ('unknown') → yes.
 */
export function disputeBlocks(status: string | null): boolean {
  if (status === null || status === 'won' || INQUIRY_STATUSES.has(status)) return false;
  return true;
}

/**
 * One status for a charge from ALL its disputes (newest first, as Stripe lists them):
 * the first blocking one if any (an inquiry and a later real dispute on the same charge
 * → the real one); 'unknown' when the charge is disputed but none is listed; otherwise
 * the newest status; null without any dispute.
 */
export function disputeStatusOf(statuses: string[], disputed: boolean): string | null {
  const blocking = statuses.find((st) => disputeBlocks(st));
  if (blocking) return blocking;
  if (statuses.length === 0) return disputed ? 'unknown' : null;
  return statuses[0];
}

/** Subscription metadata marker: gocivique_cancel_at was applied once; never re-applied. */
export const CANCEL_AT_APPLIED = 'gocivique_cancel_at_applied';

/** Subscription metadata flag: the subscription ends with its current period (set by the webhook). */
export const ENDS_WITH_PERIOD = 'gocivique_ends_with_period';

export interface ReferralRewardPlan {
  /** Why nothing is granted: the link is not 'linked', or the referred user paid before the link. */
  skip: 'not_linked' | 'already_paying' | null;
  /** The reward of each eligible person, as a grant row (the handler may give it as a push instead). */
  grants: GrantRow[];
}

const isChargeRef = (ref: string | null, rewardRef: string): boolean =>
  ref !== null && (ref === rewardRef || ref.startsWith(`${rewardRef}:`));

/**
 * True when the user already had a paid grant (amount_cents > 0) recorded before
 * `since` (the link's created_at): they were a paying customer before being
 * referred. Any amount above 0 counts, legacy renewals included (the legacy
 * backfill rows have amount 0). The current charge's own grants (stripe_ref
 * rewardRef or `${rewardRef}:*`) never count. Revoked rows count too (the payment
 * happened). created_at is when the payment was recorded; starts_at is used only
 * when created_at was not read.
 */
export function paidBefore(grants: ExistingGrant[], since: Date, rewardRef: string): boolean {
  return grants.some((g) => (g.amount_cents ?? 0) > 0 && !isChargeRef(g.stripe_ref, rewardRef) &&
    (g.created_at ?? g.starts_at).getTime() < since.getTime());
}

/** One complet calendar month (as an extension) starting at the later of now and the user's latest live complet end. */
function referralGrant(userId: string, grants: ExistingGrant[], ref: string, now: Date): GrantRow {
  // The reward grant itself is left out so a replay computes the same row.
  const others = grants.filter((g) => g.stripe_ref !== ref);
  const starts = passStart(now, sameLevelLatestEnd(others, 'complet', now));
  return {
    user_id: userId, level: 'complet', source: 'referral', starts_at: starts,
    ends_at: passEnd(starts, 'extension'), amount_cents: 0, stripe_ref: ref,
  };
}

/**
 * Referrals that count toward the referrer's cap: the referrer's OTHER converted
 * referral rows where the referrer was rewarded, by a live (not revoked) referrer
 * grant or a recorded push. A converted referral that gave the referrer nothing
 * (cap reached, lifetime owner, refunded) does not count.
 */
export function rewardedReferrals(referralId: string, referrerId: string, converted: ReferralLite[], referrerGrants: ExistingGrant[]): number {
  return converted.filter((r) => r.id !== referralId && r.status === 'converted' && r.referrer_user_id === referrerId && (
    r.referrer_push_sub !== null ||
    referrerGrants.some((g) => g.revoked_at === null && g.stripe_ref === referralGrantRef(r.id, referrerId))
  )).length;
}

/**
 * The reward a referred user's qualifying paid charge earns (the webhook calls this
 * only for a charge of at least MIN_REFERRAL_PAYMENT_CENTS; the ledger already holds
 * that charge's grant).
 * - Nothing unless the link is still 'linked' (a converted link was already rewarded).
 * - Nothing when the referred user paid before the link (see paidBefore).
 * - Otherwise one complet month each, as a grant stacked like an extension
 *   (referralGrant), stripe_ref 'referral:<referral id>:<user id>' so a replay
 *   writes nothing new:
 *   - the referred user, unless a lifetime owner;
 *   - the referrer, unless a lifetime owner or already rewarded for
 *     REFERRAL_REFERRER_CAP referrals (rewardedReferrals).
 */
export function referralRewardPlan(input: {
  referral: ReferralLite;
  referredGrants: ExistingGrant[];
  referrerGrants: ExistingGrant[];
  /** The referrer's converted referral rows (as referrer). */
  referrerConverted: ReferralLite[];
  referredLifetime: boolean;
  referrerLifetime: boolean;
  /** The charge's ref: invoice id or payment_intent. */
  rewardRef: string;
  now: Date;
}): ReferralRewardPlan {
  const { referral, now } = input;
  if (referral.status !== 'linked') return { skip: 'not_linked', grants: [] };
  if (paidBefore(input.referredGrants, referral.created_at, input.rewardRef)) return { skip: 'already_paying', grants: [] };

  const grants: GrantRow[] = [];
  const referredRef = referralGrantRef(referral.id, referral.referred_user_id);
  if (!input.referredLifetime) {
    grants.push(referralGrant(referral.referred_user_id, input.referredGrants, referredRef, now));
  }
  const referrerRef = referralGrantRef(referral.id, referral.referrer_user_id);
  const earned = rewardedReferrals(referral.id, referral.referrer_user_id, input.referrerConverted, input.referrerGrants);
  if (!input.referrerLifetime && earned < REFERRAL_REFERRER_CAP) {
    grants.push(referralGrant(referral.referrer_user_id, input.referrerGrants, referrerRef, now));
  }
  return { skip: null, grants };
}

export type ReferralPushDecision =
  | { kind: 'push'; subscriptionId: string; from: number; trialEnd: number; already: boolean }
  | { kind: 'nothing' }
  | { kind: 'grant' };

/**
 * How one person receives the reward, from their Stripe subscriptions (pinned shape;
 * current_period_end read by index.ts from the subscription or, in the clover shape,
 * its first item):
 * 1. This referral's push marker on ANY of them → that push again (already: true; a
 *    replay or crash-retry makes no second Stripe update).
 * 2. 'push': an eligible subscription = running (active / trialing), complet monthly
 *    (v2 monthly or legacy complet price), will renew (not cancel_at_period_end, no
 *    ENDS_WITH_PERIOD flag), known current_period_end, and no cancel_at at or before
 *    that end. With several, the one with the latest current_period_end (the one the
 *    person will keep paying longest; ties: first listed). Its next billing date
 *    moves one calendar month later: trial_end = passEnd(current_period_end, 'extension').
 *    An exam-date cancel_at after the period end does not stop the push: the
 *    subscription still ends at cancel_at.
 * 3. 'nothing': no eligible subscription, and a running complet monthly that would
 *    renew carries a cancel_at at or before its current period end: there is no next
 *    payment to move, so the person is owed nothing more.
 * 4. 'grant': anything else (no subscription, pass holders, essentiel, past_due,
 *    subscriptions ending with their period, unknown period end).
 */
export function referralPushDecision(subs: SubscriptionDetail[], map: PriceMap, referralId: string): ReferralPushDecision {
  for (const s of subs) {
    const m = findPushMarker(s.metadata, referralId);
    if (m) return { kind: 'push', subscriptionId: s.id, from: m.from, trialEnd: m.to, already: true };
  }
  let best: SubscriptionDetail | null = null;
  let inPeriodCancel = false;
  for (const s of subs) {
    if (s.status !== 'active' && s.status !== 'trialing') continue;
    const hit = lookupPrice(s.priceId, s.productId, map);
    if (!hit || hit.level !== 'complet') continue;
    if (s.cancel_at_period_end || s.metadata?.[ENDS_WITH_PERIOD] === '1') continue;
    const end = s.current_period_end;
    if (typeof end !== 'number') continue;
    if (typeof s.cancel_at === 'number' && s.cancel_at <= end) {
      inPeriodCancel = true;
      continue;
    }
    if (!best || end > best.current_period_end!) best = s;
  }
  if (best) {
    const from = best.current_period_end!;
    return { kind: 'push', subscriptionId: best.id, from, trialEnd: passEnd(new Date(from * 1000), 'extension').getTime() / 1000, already: false };
  }
  return inPeriodCancel ? { kind: 'nothing' } : { kind: 'grant' };
}
