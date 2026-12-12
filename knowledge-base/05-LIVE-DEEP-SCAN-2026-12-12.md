# GoCivique — Live Deep Scan Report

> **Date:** 2026-12-12 · **Run by:** Master session · **Method:** `deep-scan` skill (multi-pass gap hunter)
> **Scope requested:** the live site + codebase/backend, across four angles — Data, Technical, System, Bugs.
> **Mode:** read-only. No changes, no pushes, no deploys (standing release hold respected).

---

## ⚠️ Evidence base & confidence (read this first)

`deep-scan`'s epistemic pass forces me to grade *how much I can trust each finding*. This matters here because my view of the **live** system is partial:

| Source | Access this session | Confidence |
|---|---|---|
| Repo code (frontend, edge functions, migrations) | ✅ Read directly | **HIGH** |
| Live database state (actual RLS in prod) | ✅ Read directly via Supabase MCP (2026-12-12) | **HIGH** |
| Live website (headers, served HTML, SEO) | ✅ Fetched by a child session (`curl` recon) on the new `gocivique` environment — summary-level | **MEDIUM** |

**Bottom line:** everything below marked "repo-confirmed" is solid. Everything about *what is actually live right now* is provisional until the live DB and live site are re-checked.

---

## 🧭 ROOT-CAUSE FINDING (the headline)

**The repo's `supabase/migrations/` folder has been abandoned since ~March 2026. Production is managed elsewhere (Lovable/dashboard) and is ~56 migrations ahead. The repo cannot rebuild prod, and the gap is bidirectional.**

Evidence (live `supabase_migrations.schema_migrations`, read 2026-12-12): prod has **~78 tracked migrations** through `20260706124553_seo_public_read_french_questions`; the repo has **22**, effectively stopping in Feb 2026. Prod holds **24 tables** and dozens of migrations the repo never saw — including `lock_billing_columns_on_profiles`, `fix_advisor_findings_search_path_indexes_grants`, `revoke_public_execute_on_definer_rpcs`, `seo_public_read_french_questions`, plus all the module/parcours/leaderboard/rate-limit/question-translation work. Meanwhile a few repo files don't match prod's versions (e.g. a differently-versioned `rate_limiting`), so some repo migrations were never applied as written. The repo migration chain is effectively **vestigial**.

Why this is the root cause, not a symptom:
- A fresh `supabase db reset` from the repo would **lose** the advisor security fixes and the SEO public-read policy — i.e. rebuilding from "source" would *regress* production.
- Nobody — including this scan — can state with certainty whether the `subscription_tier` hole is open in prod, because the fix may or may not have been applied directly in the dashboard.
- Several "done" items are invisible to version control, so audits keep re-discovering issues that were already handled live (and vice versa).

This single gap is why multiple findings below carry LOW confidence.

---

## 🗄️ DATA

### ✅ Working
- RLS is enabled broadly; user-owned tables are correctly owner-scoped (`lesson_progress`, `user_answers`, `question_reviews`, `referrals`, `user_profile` reads).
- Writes to `questions` / `user_roles` are admin-gated via `has_role(auth.uid(),'admin')` — correct pattern.
- Entitlement (`subscription_tier`, `is_subscribed`) is written by the **service-role Stripe webhook**, the right source of truth.

### 🔴 / 🟠 Needs fix
- **✅ RESOLVED IN PROD (live-verified) — the `profiles` self-upgrade is already closed.** The RLS UPDATE policy is still row-level (`USING (auth.uid()=id)`, no WITH CHECK), **but** prod enforces **column-level UPDATE grants**: `authenticated` may update only `display_name, avatar_url, email, email_opt_out, preferred_language, exam_history, used_questions, total_questions_seen, weak_category, updated_at` — **not** `subscription_tier`, `is_subscribed`, `is_test_account`, or any `stripe_*` column. So a user **cannot** self-upgrade. This is the live migration `lock_billing_columns_on_profiles` (not in the repo). *The repo made this look like an open CRITICAL; prod is actually safe. No DB fix needed — only capture the migration in the repo.*
- **🟠 `user_profile` mirrors the same unguarded `FOR UPDATE USING (auth.uid()=user_id)`** (`20260219010237:29`). Plus `profiles` and `user_profile` are **duplicate/overlapping tables** (STATUS flags merging them) — a correctness and maintenance hazard.
- **🟠 Migration drift** (see root cause) — repo ≠ prod for at least 3 migrations + 2 tables' policies.
- **🟡 Overlapping `questions` SELECT policies.** `"Anyone can read questions" USING(true)` appears in two migrations *and* an `"Authenticated users can read questions"` policy was later added. Public read of French questions is the **intended SEO strategy** (not a bug), but the layered/contradictory policies should be consolidated into one deliberate policy so intent is legible.

---

## 🏗️ SYSTEM / BACKEND

### ✅ Working (genuinely strong — this is the healthiest area)
- **Stripe webhook** (`stripe-webhook/index.ts`): signature **is** verified (`constructEventAsync` with `STRIPE_WEBHOOK_SECRET`); lifetime grants are confirmed against the real purchased product (not trusted from the client); subscription tier is derived from Stripe's product lookup, **never from a request body**; lifetime users are protected from downgrade on cancel/payment-failure. This clears the classic `PAY-RECUR-01/02` gaps.
- **Checkout** (`create-checkout-session`): requires an authenticated user, rate-limits per user **and** per IP, validates `tier` against an allowlist, takes price/product IDs from env (not the body), validates `return_url` against allowed origins (open-redirect safe), and bounds request-body size.
- **CORS** is origin-allowlisted across all 10 edge functions (not `*`); errors return generic messages (no stack-trace leakage); service-role key is used only server-side. Clears `API-RECUR-02/03`.

### 🟠 Risk
- **Webhook never verified end-to-end with a real purchase** (STATUS C1 — only 2 accounts have a real Stripe sub ID). The code is correct; the *live wiring* (`STRIPE_WEBHOOK_SECRET` set in Supabase secrets, endpoint registered in Stripe) is unconfirmed from here.
- `TRIAL_DAYS = 3` in code vs. "7-day trial" discussed in STATUS "Next" — intentional? worth confirming.

---

## ⚙️ TECHNICAL / FRONTEND

### ✅ Working
- **ErrorBoundary present and wired** (`src/components/ErrorBoundary.tsx`, `routes.tsx`) — the dead-end / "refresh to fix the error" bug is mitigated.
- Clean build tooling: Vite build, `vitest` tests, eslint; 24 page routes; 7-language i18n via `LanguageContext`.

### 🟠 Live-site findings (child session, real `curl` recon — MEDIUM confidence)
- **🟠 No Content-Security-Policy header.** The live site ships no CSP — no defense-in-depth against XSS / content injection.
- **🟠 Duplicated / malformed security headers**, including a **malformed HSTS pair** (headers emitted twice). Browsers may ignore conflicting/duplicate headers, silently voiding the protection they're meant to provide.
- **🟠 Sitemap ↔ canonical-host mismatch (SEO).** `sitemap.xml` lists **apex** (`gocivique.fr`) URLs that **301-redirect to `www`**. That wastes crawl budget and muddies canonical signals — the sitemap should list the final `www` URLs.
- **🟡 No static canonical/hreflang tags** in the product app's served HTML — consistent with it being the CSR Vite app (indexable SEO delegated to the Next.js companion), but worth confirming the companion actually emits them for indexable routes.

*(Full per-URL HTTP status / header detail lives in child session `session_01PhgQrTwmHbstQWWNZQr3Nu` if you want it verbatim.)*

---

## 🐛 BUGS

### ✅ Fixed (verified in code)
- `/subscription-success` client-side self-upgrade — **removed** (explicit comment, `SubscriptionSuccess.tsx:21-24`; browser only sends the welcome email now).
- Dead-end render crash — ErrorBoundary added.

### ⏳ Open / pending
- Runtime-behavior bugs require the live site + Vercel runtime-error read (pending; Vercel MCP not yet pulled this session).

---

## 📊 SCORECARD

```
GAPS FOUND (live-verified 2026-12-12):
  🔴 CRITICAL: 0   — the suspected self-upgrade hole is CLOSED in prod (column grants)
  🟠 HIGH:     3   — repo↔prod drift (~56 migrations, repo vestigial since Mar 2026);
                     Stripe webhook never proven end-to-end; live-site headers (no CSP +
                     malformed/duplicated) + sitemap→www 301 (SEO)
  🟡 MEDIUM:   5   — dup profiles/user_profile tables (185 vs 173 rows); leaked-password
                     protection OFF; `questions33` leftover table (1956 rows, no policy);
                     SECURITY DEFINER RPCs broadly executable (review); trial-days 3-vs-7
  🔵 LOW:      —   — overlapping question SELECT policies; no static canonical/hreflang

HEALTHIEST AREA:  Payments / edge-function security + entitlement lockdown (all solid in prod)
WEAKEST AREA:     Source-of-truth discipline — repo migration chain is vestigial; prod lives in Lovable

CONFIDENCE (code findings):  HIGH
CONFIDENCE (live DB):        HIGH — read directly via Supabase MCP
CONFIDENCE (live-site):      MEDIUM — child-session curl recon, summary-level
```

## ▶️ Recommended first moves (for owner approval — nothing done yet)
1. **Re-establish source of truth:** pull the live DB's actual policies (needs Supabase MCP back) and commit the missing `fix_advisor` / `seo_public` migrations so repo == prod. *This unblocks verifying everything else.*
2. **Confirm then close the `subscription_tier` hole** with the column-level GRANT migration (write + test locally, apply on your go).
3. **One real end-to-end Stripe test purchase** to prove the webhook wiring.
4. Fold in the live-site + Vercel findings (in flight) and re-score.

*Awaiting: live-site child session report + Supabase MCP reconnection.*
