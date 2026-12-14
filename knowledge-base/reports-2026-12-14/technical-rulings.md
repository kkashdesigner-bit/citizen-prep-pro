# GoCivique technical rulings

Kept by 🧠 GoBrain. One entry per technical decision that affects more than one area. Status: **draft** until the owner signs it as a product rule; **signed** after.

First set written 2026-12-14 from the repository only (read-only). These record decisions **already taken** in the code; they are drafts, decided by 🧠 GoBrain as a record of what is there, not new choices. Live-database facts are marked « to check » where the repo baseline snapshot may differ from production.

## R-001 Two front ends: Vite CSR app for the product, Next.js repo for public/SEO pages (2026-12-14, draft)
- **Question:** Where does a public, indexable page go? (standing question, all sessions)
- **Decision:** The authenticated product is the Vite + React 18 + TypeScript SPA in this repo. Public/SEO pages belong in `citizen-prep-pro-next` (currently ON HOLD).
- **Why:** A CSR SPA serves an empty shell to crawlers; SSR/SSG in Next.js gives indexable HTML.
- **Sources:** `package.json` (vite, react 18), `vite.config.ts`, `vercel.json` (catch-all rewrite to `/index.html`), `AGENTS.md` hard rule 4, `knowledge-base/01-MASTER-BRIEF.md` §Stack. Whether the Next.js site is live: « to check » (BACKLOG V3).
- **What would change it:** Moving the product to a framework with SSR, or the Next.js site never going live (then R-002 is the only SEO path).
- **Affects:** GoBuilder, GoCreative, Master (routing).

## R-002 Crawler HTML via runtime edge prerender, never build-time headless Chrome (2026-12-14, draft)
- **Question:** How do bots get rendered HTML from the Vite SPA?
- **Decision:** `middleware.js` (Vercel Edge) proxies known bot user-agents to Prerender.io, **fail-open** (no token or any error → normal site). No build-time headless-Chrome prerender.
- **Why:** Gives crawlers HTML without touching real visitors; the Vercel build image lacks `libnss3`, so build-time Chrome fails.
- **Sources:** `middleware.js:19-20, 28, 38-40` (fail-open paths); `package.json:8` (`vite build`, no Chrome step); rule 32. The `libnss3` reason is only stated in `knowledge-base/01-MASTER-BRIEF.md:149`, no primary source in the repo: « to check ». Whether `PRERENDER_TOKEN` is set on Vercel: « to check ».
- **What would change it:** Next.js site live for all public routes (then middleware may be reduced), or Vercel image gaining Chrome deps.
- **Affects:** GoBuilder (deploy), GoSecurity (headers), SEO work (M10).

## R-003 Supabase is the only backend; edge functions for anything needing secrets (2026-12-14, draft)
- **Question:** Where does server-side logic live?
- **Decision:** PostgreSQL + Auth + Edge Functions on Supabase. No other server. Secret-bearing work (Stripe, e-mail, notifications) runs in `supabase/functions/*`.
- **Why:** Single managed backend; keys stay server-side.
- **Sources:** `supabase/functions/` (10 functions), `src/integrations/supabase/client.ts`, `supabase/config.toml`.
- **What would change it:** A need for long-running jobs or workloads edge functions cannot host.
- **Affects:** GoData (owner), GoBuilder, GoSecurity.

## R-004 Row Level Security on every table; schema baseline is a prod snapshot (2026-12-14, draft)
- **Question:** How is data access enforced, and what is the schema source of truth?
- **Decision:** RLS enabled on every `public` table; client queries never bypass it. Schema truth = `supabase/migrations/20261212150000_baseline_prod_schema_snapshot.sql` plus later migrations; older migrations are archived in `supabase/legacy_migrations_pre_2026-12-12/`.
- **Why:** The browser holds the anon key; RLS is the only access control on direct table reads.
- **Sources:** baseline: 24 `CREATE TABLE` (lines 27-278), 24 `ENABLE ROW LEVEL SECURITY` (688-711), names match one-to-one; `20261213120000_announcements_broadcast.sql` adds a 25th table with RLS but says it is not applied yet; rules 30 and 34; `AGENTS.md` hard rule 2. Whether prod still matches the snapshot: « to check » (GoData).
- **What would change it:** Nothing planned; a table without RLS is a defect.
- **Affects:** GoData, GoSecurity, GoBuilder.

## R-005 Tier is server-owned: `profiles.subscription_tier`, written only by the Stripe webhook (2026-12-14, draft)
- **Question:** Who may set a user's paid tier?
- **Decision:** The tier lives in `profiles.subscription_tier` (+ `is_subscribed`). Only the `stripe-webhook` edge function (service role) writes it. `authenticated` has column-level UPDATE that **excludes** tier columns, so the client cannot self-upgrade. Client reads it through `useSubscription()`; `SubscriptionGate.tsx` gates UI.
- **Why:** Payment truth must come from Stripe's signed event, not the browser.
- **Sources:** baseline 779-782 (no table-level UPDATE; column UPDATE excludes `subscription_tier`, `is_subscribed`, `stripe_*`, `credits`). Residual: `authenticated` has table-level INSERT on `profiles` with a policy that checks only `id`; closed in practice because `handle_new_user` already created the row (PK conflict), but not column-scoped — GoData to review; `supabase/functions/stripe-webhook/index.ts` (`constructEventAsync`, tier writes); `src/hooks/useSubscription.ts`; BACKLOG C2 marked done. End-to-end live proof: « to check » (BACKLOG C1).
- **What would change it:** C1 test failing, or a new paid product not handled by the webhook.
- **Affects:** GoData, GoSecurity, GoBuilder.

## R-006 Lifetime access is never downgraded by subscription events (2026-12-14, draft)
- **Question:** What happens to a lifetime buyer when a subscription event arrives?
- **Decision:** `checkout.session.completed` for the lifetime product sets `subscription_tier='lifetime'` (`stripe-webhook/index.ts:112-121`); `customer.subscription.deleted` (299-301) and `invoice.payment_failed` (391-393) skip users already on `lifetime`.
- **Gap found:** `customer.subscription.updated` (238-245) has **no** lifetime guard and sets `free` when the subscription is not active. A lifetime buyer who also had a subscription could be downgraded. Fix belongs to GoData; I rule it must get the same guard.
- **Why:** One-time purchase must not expire.
- **Sources:** `supabase/functions/stripe-webhook/index.ts` (lifetime product check, "Never downgrade a lifetime user"). The product ID has a hard-coded fallback when `STRIPE_LIFETIME_PRODUCT_ID` is unset — whether the env var is set: « to check ».
- **What would change it:** Lifetime offer withdrawn or price model changed (owner decision).
- **Affects:** GoData, GoSecurity.

## R-007 Webhook and e-mail functions skip Supabase JWT and authenticate otherwise (2026-12-14, draft)
- **Question:** Why do some functions have `verify_jwt = false`?
- **Decision:** `stripe-webhook` and `send-email` are called by external services without a Supabase JWT. `stripe-webhook` must verify the Stripe signature (`constructEventAsync`, required in Deno). `send-email` (`index.ts:51-62`, `shared.ts:58-72`) accepts a service-role bearer or a user JWT checked with `auth.getUser`; anonymous calls are allowed for `contact`, `report` and `signup_welcome` (3/hour per IP), and the rate limiter fails open (`shared.ts:89`).
- **Why:** Stripe cannot send a Supabase JWT; signature verification replaces it.
- **Sources:** `supabase/config.toml`; `supabase/functions/stripe-webhook/index.ts` line ~32.
- **What would change it:** abuse of the anonymous e-mail types (then the rate limiter should fail closed — GoSecurity/GoData).
- **Affects:** GoData, GoSecurity.

## R-008 Question bank access: free pool for all, French bank public to anon (SEO), full bank for payers (2026-12-14, draft)
- **Question:** Who can read `questions`?
- **Decision (as in the baseline):** `is_free_pool = true` → everyone; `has_paid_access()` → all questions for paying users; admins → all; **`anon` → every French question** (policy "Public can read French questions (SEO)"), deliberately, so the Next.js SEO pages can render them. Translations stay gated (free pool only for non-payers).
- **Why:** Programmatic SEO (one page per French question) needs public read.
- **Sources:** baseline lines ~743–748; `STATUS.md` 2026-07-06 entry.
- **Open consequence (see Q-O1):** a logged-in **free** user can read fewer French questions than a logged-out visitor, because the anon policy is `TO anon` only. The anon key can also download the whole French bank directly.
- **What would change it:** Owner deciding the French bank should not be fully public, or the SEO site staying unlaunched.
- **Affects:** GoData, GoSecurity, GoBuilder, owner (money).

## R-009 i18n: one custom `LanguageContext`, 7 languages, French first (2026-12-14, draft)
- **Question:** How is user-facing text translated?
- **Decision:** All user-facing strings via `t('key')` from `src/contexts/LanguageContext.tsx`, which holds 7 language blocks: fr, en, ar (RTL), es, pt, zh, tr. No i18n library.
- **Why:** Simple, no runtime dependency; all copy reviewed in one file.
- **Sources:** `src/contexts/LanguageContext.tsx` (7 top-level blocks counted); rule 29. `AGENTS.md` still says 6 — out of date.
- **What would change it:** File size/bundle weight making per-language lazy loading worthwhile (technical call, mine to make when measured).
- **Affects:** GoCreative (copy), GoBuilder.

## R-010 Exam constants: 40 questions, 45 minutes, 80 % to pass (2026-12-14, draft)
- **Question:** What are the exam rules the product simulates?
- **Decision:** Mock exams use 40 questions, 45 min, pass at 80 % (`Math.ceil(total * 0.8)` correct).
- **Why:** Mirrors the official civic exam.
- **Sources:** `AGENTS.md`; `src/hooks/useQuiz.ts:129` (40), `src/pages/Quiz.tsx:36` (45×60 s), `src/pages/Results.tsx:146` (ceil 0.8); `.agent/knowledge/exam_rules_and_content.md`. Official source (décret / arrêté) not re-checked in this pass: « to check » via go-fact-checker.
- **What would change it:** A change in the official exam rules.
- **Affects:** GoBuilder, GoCreative, Data (question seeding).

---

## Open technical questions

### I can settle (technical, mine)
- **Q-T1 Readiness formula (M9).** Two live formulas: `calculateReadiness(themeScores).predictedPct` (`DashboardHero.tsx:64-66`, `exam-prediction.ts:27-41`) and "average of last 3 mocks" (`LearningDashboard.tsx:50-55` → `JourJBand`). `ExamReadinessCard.tsx` (with a success-rate fallback) is imported nowhere — dead code. I will rule on one formula and one hook; GoBuilder implements.
- **Q-T2 Is the anon French-bank read the right technical way to feed SEO?** Alternative: Next.js reads with a server-only key at build/ISR time and anon gets nothing beyond the free pool. Needs go-architect trade-offs; touches money, so the outcome goes to the owner (Q-O1).
- **Q-T3 `send-email` anonymous types** (R-007): rule whether the rate limiter must fail closed.
- **Q-T4 Hard-coded Stripe lifetime product fallback** (R-006): if the env var is missing and the ID is wrong, the grant silently never runs and the webhook still returns 200 (`:123-126`). I will rule fail-loud (log + non-2xx) after GoData confirms the env var.
- **Q-T6 Lifetime guard on `customer.subscription.updated`** (R-006 gap): ruled above; brief to GoData via the Master.
- **Q-T5 Duplicate `profiles` / `user_profile` (M3):** rule which table is canonical before GoData merges.

### For the owner (through the Master)
- **Q-O1 (money):** Should every French question stay free to logged-out visitors (SEO bet), knowing paid users pay partly for that same bank, and that logged-in free users currently see less than visitors? Options: keep as is / anon gets free pool only and SEO pages read server-side / keep public but give free logged-in users the same access. My recommendation: option 2 (server-side read for SEO). It keeps the SEO strategy and stops one-call download of the bank.
- **Q-O2 (public):** Is the Next.js SEO site live (V3)? If not, R-008's anon read serves no purpose today.

## Live facts I need (Master or GoData to fetch)
- Prod policies on `questions` match the baseline (R-008).
- `PRERENDER_TOKEN` set on Vercel (R-002); `STRIPE_LIFETIME_PRODUCT_ID` set in Supabase secrets (R-006) — names only, never values.
