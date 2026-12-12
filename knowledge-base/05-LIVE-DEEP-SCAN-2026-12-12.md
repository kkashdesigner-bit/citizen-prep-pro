# GoCivique — Live Deep Scan Report

Date: 2026-12-12. Run by the Master session. Method: the `deep-scan` skill. Scope: the live site together with the codebase and backend. Read-only. Nothing changed, nothing reached production, nothing deployed, and the release hold stayed in place.

## How far to trust each finding

`deep-scan` grades the evidence behind every claim. That grading matters here because the view of the live system is uneven.

| Source | Access this session | Confidence |
|---|---|---|
| Repo code (frontend, edge functions, migrations) | Read directly | High |
| Live database state (actual RLS in prod) | Read via Supabase MCP on 2026-12-12 | High |
| Live website (headers, served HTML, SEO) | A child session fetched it with curl | Medium |

Trust the repo and live-database findings. The live-site findings come from one automated pass, so weigh them less.

## Root cause

The repo's `supabase/migrations/` folder stopped matching production around March 2026. Lovable manages production directly, and production now sits about 56 migrations ahead of the repo. The repo cannot rebuild production, and the gap runs in both directions.

The live migration history records 78 applied migrations through `20260706124553_seo_public_read_french_questions`. The repo holds 22, and they stop in February 2026. Production runs 24 tables and dozens of migrations the repo never recorded, among them `lock_billing_columns_on_profiles`, `fix_advisor_findings_search_path_indexes_grants`, `revoke_public_execute_on_definer_rpcs`, `seo_public_read_french_questions`, and the module, parcours, leaderboard, rate-limit, and translation work. A few repo files never reached prod as written. The repo migration chain carries no weight.

This gap is why several findings below could not be settled from code alone.

## Data

Working well:

- RLS is on across the user tables, scoped to the owner (`lesson_progress`, `user_answers`, `question_reviews`, `referrals`, `user_profile` reads).
- Writes to `questions` and `user_roles` require an admin through `has_role()`.
- The Stripe webhook writes entitlement as the service role, which is the correct owner.

Needs attention:

- Resolved in production, confirmed live. A user cannot raise their own `subscription_tier`. The RLS UPDATE policy stays row-level, but production grants `authenticated` UPDATE on ten safe columns only: `display_name`, `avatar_url`, `email`, `email_opt_out`, `preferred_language`, `exam_history`, `used_questions`, `total_questions_seen`, `weak_category`, `updated_at`. `subscription_tier`, `is_subscribed`, `is_test_account`, and every `stripe_*` column sit outside that grant. The migration `lock_billing_columns_on_profiles` did this, and it never reached the repo. The repo made the hole look open. Production is safe.
- `user_profile` carries the same unguarded row-level UPDATE, but it holds no entitlement columns, so the risk stays small.
- `profiles` and `user_profile` duplicate each other, 185 rows against 173. Pick one and retire the other.
- The `questions` SELECT policies overlap: `USING(true)` in two migrations plus an authenticated policy. Public read of the French questions is the deliberate SEO play. Fold the policies into one so the intent reads clearly.

## System and backend

The strongest area. Working well:

- The Stripe webhook verifies its signature, checks the purchased product against the lifetime product before it grants access, reads the tier from Stripe's own product lookup instead of the request body, and never downgrades a lifetime user.
- Checkout requires a signed-in user, rate-limits per user and per IP, validates the tier against an allowlist, pulls price and product IDs from env, validates the return URL against allowed origins, and bounds the request body.
- CORS names specific origins instead of a wildcard. Errors return generic messages. The service-role key stays server-side.

Needs attention:

- Nobody has run the webhook end to end with a real purchase. Only two accounts ever got a subscription through it. The code reads correctly, but the live wiring is unconfirmed.
- The code sets a 3-day trial while the notes discuss 7 days. Confirm which you want.

## Frontend and live site

Working well:

- An `ErrorBoundary` wraps the routes, so the old dead-end crash no longer strands users.
- The build stays clean: Vite build, `vitest`, eslint, 24 routes, 7-language i18n.

From the live-site pass, at medium confidence:

- The site sends no Content-Security-Policy.
- Security headers come back duplicated, including a malformed HSTS pair. A browser can ignore conflicting headers, which drops the protection they promise.
- `sitemap.xml` lists apex `gocivique.fr` URLs that 301 to `www`. That spends crawl budget and blurs the canonical signal.
- The served HTML carries no static canonical or hreflang tags. That fits the CSR Vite app. Confirm the Next.js companion emits them for the indexable routes.

## Bugs

Fixed, and verified in code:

- The `/subscription-success` page stopped writing the tier from the browser.
- The `ErrorBoundary` catches the render crash.

Open:

- Runtime bugs need the live site and the Vercel error log, which this pass did not pull.

## Scorecard

```
GAPS FOUND (live-verified 2026-12-12):
  CRITICAL: 0   the suspected self-upgrade hole is closed in prod (column grants)
  HIGH:     3   repo-vs-prod drift (~56 migrations, repo chain dead since Mar 2026);
                the Stripe webhook never proven end to end; live-site headers
                (no CSP, malformed and duplicated) plus the sitemap 301 to www
  MEDIUM:   5   duplicate profiles/user_profile tables (185 vs 173 rows); leaked-password
                protection off; questions33 leftover table (1956 rows, no policy);
                SECURITY DEFINER RPCs broadly executable (review); trial 3 vs 7 days
  LOW:      2   overlapping question SELECT policies; no static canonical/hreflang

HEALTHIEST AREA:  payments and edge-function security, plus the entitlement lockdown
WEAKEST AREA:     source-of-truth discipline; the repo migration chain is dead, prod lives in Lovable

CONFIDENCE (code findings):  High
CONFIDENCE (live DB):        High, read directly via Supabase MCP
CONFIDENCE (live site):      Medium, one child-session curl pass
```

## First moves, for owner approval (nothing done here)

1. Rebuild the source of truth. Read the live policies, then commit the missing migrations so the repo matches prod. This also confirms whether the `subscription_tier` hole is open. (Done since this scan.)
2. Prove the webhook with one real end-to-end purchase.
3. Fold in the live-site and Vercel findings and re-score.
