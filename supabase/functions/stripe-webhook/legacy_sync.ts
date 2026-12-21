// legacy_sync.ts — one-off sync, run at deploy, that turns the current legacy
// (v1 Standard / Premium) subscriptions into real 'legacy' grants, so the
// 35-day 'legacy-sub-<user_id>' backfill grants never run out under a paying user.
//
// Entry point: POST <functions>/stripe-webhook?action=legacy_sync[&dry_run=true|1|yes]
// with `Authorization: Bearer <service role key>` (index.ts refuses anything else,
// user JWTs included). Pure logic with injected I/O: unit-tested by legacy_sync_test.ts.
//
// For each profile with a stripe_customer_id, every active / trialing / past_due
// subscription on an OLD product or price (priceMap source 'legacy') gets a grant
// for its current period (capped by cancel_at), stripe_ref
// `legacy-period-<subscription id>-<current_period_start>`, inserted with
// ON CONFLICT (stripe_ref) DO NOTHING. Then the user's backfill grant is revoked
// (revoked_at, never deleted). dry_run writes nothing. Re-running is safe, also
// after a failure part-way through: existing period grants are skipped by the
// conflict, and a user whose period grant already exists still has the backfill
// revoked. Subscriptions are read through the pinned API version (2023-10-16:
// current_period_start / current_period_end on the subscription).

// Runs once at deploy, before any referral push can exist: push markers are not considered here.
import { type ExistingGrant, type GrantRow, isLifetimeOwner, lookupPrice, type PriceMap, type SubscriptionDetail } from './grants.ts';

export interface LegacySyncDeps {
  now(): Date;
  priceMap: PriceMap;
  listProfilesWithCustomer(): Promise<{ id: string; stripe_customer_id: string; subscription_tier: string | null }[]>;
  /** Every subscription of the customer, any status. */
  listSubscriptions(customerId: string): Promise<SubscriptionDetail[]>;
  listGrants(userId: string): Promise<ExistingGrant[]>;
  /** INSERT ... ON CONFLICT (stripe_ref) DO NOTHING; true when written. */
  insertGrant(row: GrantRow): Promise<boolean>;
  updateGrant(id: string, patch: { revoked_at: Date }): Promise<void>;
}

export type SkipReason = 'inactive' | 'not_legacy' | 'unknown_price' | 'lifetime' | 'empty_period' | 'invoice_grant';

export interface LegacySyncResult {
  dry_run: boolean;
  /** Legacy subscriptions that get (or already have) a period grant. */
  candidates: number;
  /** Grants inserted by this run (0 on a dry run). */
  written: number;
  /** Backfill grants revoked by this run (0 on a dry run). */
  revoked: number;
  skipped: number;
  /** Admin-only output: which profile / subscription was skipped, by reason. */
  reasons: Partial<Record<SkipReason, { profile: string; subscription: string }[]>>;
}

/** dry_run query value: '1', 'true' or 'yes' (any case) → true. */
export function parseDryRun(v: string | null): boolean {
  return ['1', 'true', 'yes'].includes((v ?? '').trim().toLowerCase());
}

const RUNNING = new Set(['active', 'trialing', 'past_due']);

export async function runLegacySync(deps: LegacySyncDeps, opts: { dryRun: boolean }): Promise<LegacySyncResult> {
  const now = deps.now();
  const res: LegacySyncResult = { dry_run: opts.dryRun, candidates: 0, written: 0, revoked: 0, skipped: 0, reasons: {} };
  const skip = (why: SkipReason, profile: string, subscription: string) => {
    res.skipped++;
    (res.reasons[why] ??= []).push({ profile, subscription });
  };

  for (const p of await deps.listProfilesWithCustomer()) {
    const subs = await deps.listSubscriptions(p.stripe_customer_id);
    if (subs.length === 0) continue;
    const grants = await deps.listGrants(p.id);
    const lifetime = isLifetimeOwner(p.subscription_tier, grants);
    let covered = false;

    for (const s of subs) {
      if (!RUNNING.has(s.status)) { skip('inactive', p.id, s.id); continue; }
      const hit = lookupPrice(s.priceId, s.productId, deps.priceMap);
      if (!hit) { skip('unknown_price', p.id, s.id); continue; }
      if (hit.source !== 'legacy') { skip('not_legacy', p.id, s.id); continue; } // v2 monthly: invoices handle it
      if (lifetime) { skip('lifetime', p.id, s.id); continue; }
      // The current period is already granted by its invoice (invoice.paid ran): no
      // second row for the same period; the user counts as covered (backfill revoked).
      if (s.latestInvoiceId && grants.some((g) => g.stripe_ref === s.latestInvoiceId)) {
        covered = true;
        skip('invoice_grant', p.id, s.id);
        continue;
      }
      const start = s.current_period_start, periodEnd = s.current_period_end;
      if (start === null || periodEnd === null) { skip('empty_period', p.id, s.id); continue; }
      const end = s.cancel_at !== null && s.cancel_at < periodEnd ? s.cancel_at : periodEnd;
      if (end <= start) { skip('empty_period', p.id, s.id); continue; }

      res.candidates++;
      covered = true;
      if (opts.dryRun) continue;
      const wrote = await deps.insertGrant({
        user_id: p.id,
        level: hit.level,
        source: 'legacy',
        starts_at: new Date(start * 1000),
        ends_at: new Date(end * 1000),
        amount_cents: 0,
        stripe_ref: `legacy-period-${s.id}-${start}`,
      });
      if (wrote) res.written++;
    }

    if (!covered || opts.dryRun) continue;
    const backfill = grants.find((g) => g.stripe_ref === `legacy-sub-${p.id}` && g.revoked_at === null);
    if (backfill) {
      await deps.updateGrant(backfill.id, { revoked_at: new Date(now.getTime()) });
      res.revoked++;
    }
  }
  return res;
}
