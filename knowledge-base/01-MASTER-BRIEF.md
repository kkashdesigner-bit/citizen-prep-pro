# GoCivique — Master Brief (consolidated truth)

> Single reconciled reference. Where a legacy doc disagreed, the **canonical**
> value below was taken from the running code / live DB. Disputed facts carry a
> `↳ was:` note showing the stale value and its source.

---

## 1. Product

**GoCivique** (`citizen-prep-pro`, prod **gocivique.fr**) — a freemium SaaS that
prepares immigrants in France for the **Examen Civique**, mandatory since
**1 Jan 2026** for the carte de séjour pluriannuelle (CSP), carte de résident
(CR), and naturalisation. Positioning: **"Duolingo for French civic knowledge."**

- **Audience:** adult non-EU immigrants, often non-native French speakers (hence heavy translation investment). Three tracks by urgency: Naturalisation, Carte de résident, CSP.
- **Core loop:** study → practice → mock exam → review mistakes → track readiness → pass.
- **Official exam:** 40 MCQs · 45 min · **80% pass (32/40)** · French only · government-administered (CCI Paris Île-de-France).
- **5 official domains** (exact DB `category` strings): `Principles and values of the Republic` · `Institutional and political system` · `Rights and duties` · `History, geography and culture` · `Living in French society`.
- **Level cascade:** `CSP ⊂ CR ⊂ Naturalisation` (higher level includes lower-level questions).

---

## 2. Tech stack (canonical)

| Layer | Technology |
|---|---|
| Framework | React 18 + TypeScript |
| Build | Vite (SWC) |
| Styling | Tailwind + Radix + shadcn/ui |
| Animation | framer-motion + Tailwind keyframes; GSAP on marketing |
| Routing | react-router-dom, lazy routes (`src/routes.tsx`) |
| State | React hooks only; TanStack Query provider present |
| Backend | Supabase — Postgres + Auth + RLS + Edge Functions + pg_net + pg_cron + Realtime |
| Payments | Stripe (Checkout + webhook → Supabase) |
| Email | Resend (server-side, via `pg_net` from DB + edge functions) |
| Hosting | **Vercel** (SPA + edge middleware prerender). DNS/CDN: Cloudflare. ↳ was: "Cloudflare/lovable.app" (FULL-AUDIT, Mar 2026 — pre-Vercel) |
| SEO | Vercel Edge Middleware → Prerender.io (fail-open); **Next.js companion repo** `citizen-prep-pro-next` serves SSR/SSG public pages |
| i18n | Custom `LanguageContext.tsx`, **7 languages** |
| Theme | **light default** (`next-themes`, `defaultTheme="light"`, `enableSystem=false`). ↳ was: "dark default" (architecture_overview, stale) |
| Fonts | Inter (body) + Lexend (display) |
| Testing | Vitest + Testing Library (22 tests) |

**Two repos:** this one (Vite CSR product app) + `citizen-prep-pro-next` (Next.js SSR for public/SEO pages — the Vite app is invisible to crawlers, so public pages live there).

---

## 3. Internationalization — **7 languages** (canonical)

`fr` (source) · `en` · `ar` (RTL) · `es` · `pt` · `zh` · `tr`.
↳ was: "6 languages (fr,en,ar,es,tr,pt)" in `AGENTS.md`, `architecture_overview.md`, both audits — **they omit `zh` (Chinese)**. The live `LanguageContext.tsx` has 7 blocks; `design.md` and `DASHBOARD-REDESIGN-PLAN.md` correctly say 7.

- Strategy: `?lang=` query param; hreflang alternates for SEO.
- Convention: every user-facing string via `t('key')`, added to **all 7** blocks; never hardcode, never ship raw keys or English on FR surfaces.
- Known bug (SEO audit): `<html lang>`/`dir` not updated on language switch (RTL Arabic).

---

## 4. Data model (live Supabase — 24 tables)

Project `jblhxpzqbbarpqstcbvq`. RLS on every table. ↳ `.agent/knowledge/database_schema.md` documents only ~10 tables and assumes UUID question ids — **both stale**. Live tables with row counts (⚠ verify — captured mid-session):

| Table | Rows | Purpose |
|---|---|---|
| `questions` | 7,774 | Question bank (integer ids; real < 9000, synthetic ≥ 9000). Free pool readable by anon (SEO) |
| `questions33` | 1,956 | **Orphan/legacy import** — no code references it; RLS on, no policy. Candidate to drop |
| `question_translations` | 42,102 | Per-language translations |
| `question_reviews` | 5,694 | SM-2 spaced-repetition state (interval/ease/due) |
| `question_difficulty` | 294 | Global correct-rate per question (ELO-ish) |
| `user_answers` | 12,789 | **Source of truth for fresh/unseen + mistake/revision logic** (not legacy `profiles.used_questions`) |
| `profiles` | 177 | 1:1 auth.users: `display_name`, `avatar_url`, `subscription_tier` (free/standard/premium/**lifetime**), `exam_history` JSONB, `preferred_language`, `is_test_account` |
| `user_profile` | 166 | Persona: `first_name`, `goal_type`, `level`, `timeline`, `onboarding_completed` (**duplicate of profiles — tidy target**) |
| `classes` | 300 | Parcours classes (content markdown, class_number) |
| `class_questions` | 25,746 | Curated question→class mapping |
| `class_lessons` | 300 | — |
| `lessons` / `lesson_questions` / `lesson_progress` | 49 / 175 / 5 | Legacy learning path (Parcours/classes is active) |
| `user_class_progress` | 295 | Per-class status/score/attempts |
| `learning_paths` | 3 | Path defs |
| `active_sessions` | 37 | Single-active-session enforcement (Realtime) |
| `daily_questions` / `daily_question_answers` | 30 / 14 | Question of the day |
| `notifications` | 51 | In-app notifications |
| `referrals` | 0 | Referral system (unused so far) |
| `rate_limits` / `login_attempts` | 114 / 2 | Security (RLS on, no policy by design — accessed via SECURITY DEFINER RPCs) |
| `user_roles` | 0 | `app_role` enum (admin/user) — **empty**; admin features need a row |

**Key RPCs / functions:** `get_leaderboard` (masks other users' names, Strava-style), `get_my_elo_rank`, `update_elo_rating`, `has_paid_access`, `has_role`, `check_login_allowed` / `record_login_attempt` (login rate-limit), `consume_rate_limit`, `ensure_daily_question` (pg_cron), `refresh_question_difficulty`, `handle_new_user`, `mask_display_name`.

**`ExamResult`** (in `profiles.exam_history` + sessionStorage): `{id, date, score, totalQuestions, answeredCount?, unansweredCount?, passed, timeSpent, categoryBreakdown}`.

---

## 5. Routing (canonical — `src/routes.tsx`)

Public: `/`, `/auth`, `/auth/update-password`, `/about`, `/contact`, `/terms`, `/privacy`, `/refunds`, `/cours/:slug`, SEO pages (`/guide-examen-civique`, `/themes/*`, `/guides/*`, `/test-blanc-examen-civique`, `/naturalisation-examen-civique`), `*` NotFound.
Auth (`ProtectedRoute`): `/learn` (dashboard hub), `/onboarding`, `/exams`, `/quiz`, `/results`, `/parcours`, `/parcours/classe/:id`, `/courses`, `/revision`, `/mastery`, `/progress`, `/analytics`, `/settings`, `/success`. `/dashboard` → redirects to `/learn`.
↳ `architecture_overview.md` route table is stale (misses `/courses`, `/revision`, `/mastery`, SEO pages; lists a legacy analytics `/dashboard`).

---

## 6. Core hooks & engine

| Hook | Responsibility |
|---|---|
| `useQuiz.ts` | Quiz/exam engine. Modes: **exam (40 Q, timed, 80%)**, training (50/cat), study (20), revision (wrong-never-right), demo (CSV, no auth), parcours class (70% pass). Prefers fresh/unseen via `user_answers`; writes results + full exam to sessionStorage; persists to `profiles.exam_history`; SM-2 + ELO updates. ↳ was: "exam = 20 Q" (architecture_overview, stale) |
| `useParcours.ts` | Parcours 1→100 path + progress |
| `useClassDetail.ts` | One class: content + its quiz questions |
| `useAuth.ts` | Supabase auth (Google OAuth + email/password) |
| `useSubscription.ts` | Tier + entitlement booleans; **lifetime = premium** |
| `useUserProfile.ts` | Persona profile + onboarding state |
| `useDashboardStats.ts` | Aggregate stats (domain mastery, success rate, weaknesses, leaderboard, ELO) — **mounted 3× on `/learn`** (perf issue) |

---

## 7. Feature catalog

Auth & onboarding (Google + email; persona wizard) · Quiz/exam engine (modes above) · Results + **print-to-PDF** export (Standard+) · Parcours 1→100 · Courses (lessons, flashcards, inline quiz, fiche PDF) · Revision (Premium per-category mistake review) · Spaced repetition (SM-2) · Leaderboard (masked names + goal) · Dashboard & mastery/progress/analytics · Daily question · Notifications · Referrals (built, unused) · Single-active-session guard (anti account-sharing) · Exam-date countdown + readiness "Jour J" band (recent).

**10 edge functions:** `create-checkout-session`, `create-direct-charge` (dead — delete), `stripe-webhook`, `stripe-portal`, `send-email`, `send-bulk-campaign`, `email-automations`, `generate-daily-question`, `generate-notifications`, `update-difficulty`. (All hardened in the June security audit.)

---

## 8. Business model & entitlements (canonical pricing)

| Tier | Price | Notes |
|---|---|---|
| Free | €0 | 1 mock exam/day, first Parcours class, capped pool |
| Standard | **€6.99/mo (€4.99/mo annual)** | Unlimited exams, full study/training, complete Parcours |
| Premium | **€10.99/mo (€6.99/mo annual)** | + category training, video guides, real-time translations |
| **Lifetime** | **€30 one-time** — "Prix de lancement" | Grants premium-level access. ↳ was: "€99" (design.md, stale); corrected to €30 to match live Stripe price `price_1TecfyP…` (STATUS.md) |

- Stripe is source of truth for prices; tier lands in `profiles.subscription_tier` via webhook. `SubscriptionGate.tsx` renders the paywall; `useSubscription()` gates.
- **No yearly-vs-monthly confusion:** annual billing is the default on the pricing section (June funnel work).
- **Guardrails:** never auto-move money, never touch the Stripe webhook secret (owner-managed), never hard-delete data.

---

## 9. Key flows

- **Signup → value:** Google/email → persona onboarding → `/learn`. (Redesign plan compresses onboarding 7→4 steps + a placement quiz for a first "readiness" aha.)
- **Entitlement:** Stripe Checkout → `stripe-webhook` → `profiles.subscription_tier`. ⚠ **webhook not verified end-to-end** (see gaps). `/success` also self-marks paid client-side (security hole).
- **Checkout-resume:** logged-out buyer keeps chosen plan through signup → straight to Stripe (June funnel fix).
- **Quiz finish:** writes `quizResults`, `quizErrors`, `quizQuestionIds`, `quizExam` to sessionStorage; persists to `exam_history`; updates SM-2 + ELO.

---

## 10. Deployment & env

- Vercel SPA, catch-all rewrite to `index.html`, `middleware.js` edge prerender. Push to `main` auto-deploys.
- **Build constraint:** Vercel build image lacks `libnss3` → **never reintroduce build-time headless-Chrome prerender**.
- Frontend env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` (`jblhxpzqbbarpqstcbvq`), `VITE_STRIPE_*`. Prerender token = Vercel env var.
- Supabase: `supabase functions deploy`; secrets via `supabase secrets set` (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, Resend key).

---

## 11. This session's uncommitted/unmerged work (branch `claude/gocivique-design-ux-review-y7qkau`)

- **Dead-end/error fixes:** `lazyWithRetry` + `vite:preloadError` auto-reload on stale chunks; redesigned `ErrorBoundary`; branded `RouteLoader`; `ScrollRestoration`; quiz retry state. (Committed + pushed earlier this session.)
- **Glassmorphism design system:** `.glass-panel/.glass-nav/.glass-chip` tokens (light/dark + fallback), applied to header, mobile nav, 404, loaders; fixed unreadable gradient headline; unified brand blue `#0055A4`.
- **Vendor chunk splitting** (entry 797→422 KB).
- **Supabase advisor fixes** (migration `20260705000001`): pinned `search_path`, 4 FK indexes, revoked anon/PUBLIC execute on auth-only RPCs. (Applied to prod.)
- **deep-scan skill** installed under `.claude/skills/deep-scan/` (commit pending push — GitHub 403).

See `02-DEEP-SCAN-GAPS.md` for everything still open, and `03-NEW-WORKFLOW.md` for how to proceed.
</content>
