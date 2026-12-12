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
| Live database state (actual RLS in prod) | ❌ Supabase MCP tools failed to load | **LOW — unverified** |
| Live website (headers, served HTML, SEO) | ✅ Fetched by a child session (`curl` recon) on the new `gocivique` environment — summary-level | **MEDIUM** |

**Bottom line:** everything below marked "repo-confirmed" is solid. Everything about *what is actually live right now* is provisional until the live DB and live site are re-checked.

---

## 🧭 ROOT-CAUSE FINDING (the headline)

**The repository and the live database have drifted apart. There is no single source of truth for the production schema.**

Evidence: STATUS.md says three migrations were "applied to prod" — `fix_advisor_findings`, `seo_public_read_french_questions`, and the proposed `lock_profiles` entitlement fix. **None of the three exist in `supabase/migrations/`.** The `notifications` and `daily_questions` policies STATUS references aren't in the repo either.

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
- **🔴 CRITICAL (repo-confirmed; prod UNVERIFIED) — `profiles` self-upgrade.** `migrations/20260208191110…:84` — `CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = id)` has **no column restriction and no WITH CHECK**. RLS is row-level, so a logged-in user can `update({subscription_tier:'lifetime'})` on their own row via the public anon key and self-grant paid access for free. The app no longer does this, but the DB still *permits* it. **Fix:** column-level GRANT (revoke blanket UPDATE; grant UPDATE only on safe columns). *Whether prod is already patched is unknown — the `lock_profiles` migration isn't in the repo.*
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
GAPS FOUND (repo-confirmed + live recon):
  🔴 CRITICAL: 1   — profiles self-upgrade RLS (prod status unverified)
  🟠 HIGH:     6   — user_profile same hole; migration drift; dup profiles/user_profile tables;
                     webhook e2e unproven; missing CSP + malformed/duplicated security headers;
                     sitemap→www 301 mismatch (SEO)
  🟡 MEDIUM:   4   — overlapping question SELECT policies; trial-days (3 vs 7?) mismatch;
                     drift in notifications/daily_questions; no static canonical/hreflang
  🔵 LOW:      —   — (polish deferred until live DB is readable)

HEALTHIEST AREA:  Payments / edge-function security (strong)
WEAKEST AREAS:    (1) Source-of-truth discipline (repo ≠ prod)  (2) Live-site hardening (headers/CSP)

CONFIDENCE (code findings):  HIGH
CONFIDENCE (live-site):      MEDIUM — child-session curl recon, summary-level
CONFIDENCE (live DB):        LOW — Supabase MCP unavailable this session
```

## ▶️ Recommended first moves (for owner approval — nothing done yet)
1. **Re-establish source of truth:** pull the live DB's actual policies (needs Supabase MCP back) and commit the missing `fix_advisor` / `seo_public` migrations so repo == prod. *This unblocks verifying everything else.*
2. **Confirm then close the `subscription_tier` hole** with the column-level GRANT migration (write + test locally, apply on your go).
3. **One real end-to-end Stripe test purchase** to prove the webhook wiring.
4. Fold in the live-site + Vercel findings (in flight) and re-score.

*Awaiting: live-site child session report + Supabase MCP reconnection.*
