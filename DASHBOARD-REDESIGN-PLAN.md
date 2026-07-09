# GoCivique — Dashboard Redesign & Funnel Restructure Plan

**Date:** 6 July 2026 · **Scope:** `/learn` dashboard, app navigation, and the full customer funnel (landing → signup → onboarding → first session → daily loop → upgrade)
**Constraint:** keep the existing brand — tricolore palette (primary `#0055A4`, accent `#EF4135`), Inter/Lexend, existing category images, logo, mascot. Everything else can change.

---

## 1. Why: what's wrong today (audit)

### 1.1 The dashboard is 18+ modules stacked on one page

Current `/learn` center column, in order: profile hero card → level-up promo banner → 3 stat cards + readiness card → onboarding checklist → Next Action card → daily question → revision card → parcours card → SM-2 "révision du jour" card → referral section → 5-theme category carousel → a 3-tab block (resume study, weekly chart, mastery bars, weakness drill, recommended exam). The right sidebar adds 6 more: XP card, flash quiz, leaderboard, journey timeline, activity log, premium upsell.

That's **~18 modules and 10+ competing CTAs** before the user scrolls to the end. Nothing is visually dominant, so nothing gets clicked. This is the "crumbled" feeling.

### 1.2 Massive redundancy

| Concept | Where it appears today |
|---|---|
| Stats (success rate, streak, XP) | Mobile stat strip, StatCards row, "Stats" tab, `/mastery`, `/progress`, `/analytics` — **6 surfaces** |
| "Review your mistakes" | Next Action card, RevisionCard, SM-2 card, WeaknessDrillCard, `/revision` page — **5 entry points** |
| Recent activity | Right sidebar log **and** the "History" tab — same component twice on one page |
| Mock-exam CTA | Recommended-exam card (buried inside a tab), `/exams`, Next Action fallback |
| Progress % | Daily-goal ring, sidebar progress %, readiness card, mastery bars, journey timeline |

### 1.3 Broken/fake elements

- **Journey timeline** (`DashboardRightSidebar.tsx:20-26`): stage statuses are **hardcoded** (`completed/current/locked` constants) — it shows fake progress to every user.
- **Next Action card** (`NextActionCard.tsx`): all copy is **hardcoded French**, violating the 7-language i18n convention.
- **Referral section**: `referralCount={0}` hardcoded.
- **Leaderboard names** truncated to 3 uppercase chars (`.slice(0, 3).toUpperCase()`) — reads as a bug.
- Category cards use **emoji as icons** (⚖️ 🏛️ …), against the lucide-only convention.
- Sidebar nav omits `/progress`, `/analytics`, `/revision` — those pages are orphans reachable only through cards; mobile nav shows a *different* 5 items than desktop.

### 1.4 The funnel (from FUNNEL-AUDIT-2026-06)

Signup works (135 accounts, 66% activation); **free → paid is the break**. Checkout-resume, sticky CTA, and annual-default fixes are already in. What the dashboard redesign must add: a **clear first-session path to an "aha" moment** (a readiness baseline) and **fewer, better-timed upgrade moments** instead of 4 scattered upsells.

Current funnel and friction points:

| Stage | Today | Friction |
|---|---|---|
| Landing → Auth | Fixed (sticky CTA, checkout resume) | — |
| Auth → Onboarding | **7-step wizard** incl. avatar upload | Too long; avatar/level/timeline add friction before any value |
| Onboarding → Dashboard | Lands on the 18-module page | No obvious first action; checklist competes with Next Action, daily question, flash quiz… |
| First value | User must pick among 10 CTAs | The "aha" (a score + readiness estimate) is never orchestrated |
| Daily loop | Everything shown every day | No sense of "today's plan is done" |
| Free → Paid | Gates + 4 upsell placements | Upsells are ambient noise, not moment-of-motivation |

---

## 2. The redesign concept

**North star: one page, one question — "Am I ready for the exam, and what's the next thing to do?"**

The readiness score becomes the spine of the product. Every dashboard element is either (a) the readiness state, (b) today's plan to improve it, or (c) a door to a deeper section. Everything else moves off the dashboard or dies.

### 2.1 New dashboard layout (desktop)

```
┌────────────┬──────────────────────────────────────────────┬──────────────┐
│  SIDEBAR   │  ZONE A — HERO (one glance, one action)      │  RIGHT RAIL  │
│            │  Greeting · Readiness ring · exam countdown  │  Streak+XP   │
│  Accueil   │  [ ►  NEXT ACTION — single primary CTA ]     │  (compact)   │
│  Parcours  │──────────────────────────────────────────────│              │
│  Entraîne- │  ZONE B — AUJOURD'HUI (max 3 items, checkable)│  Leaderboard │
│  ment      │  ○ Question du jour      ○ Leçon N du        │              │
│  Cours     │  ○ X erreurs à revoir      parcours          │  ONE upsell  │
│  Progrès   │──────────────────────────────────────────────│  (free only) │
│  ─────     │  ZONE C — VOS 5 THÈMES (mastery grid,        │              │
│  Réglages  │  existing images, no carousel — all 5)       │              │
│            │  + last mock-exam result → "Refaire un       │              │
│            │    examen blanc" secondary CTA               │              │
└────────────┴──────────────────────────────────────────────┴──────────────┘
```

Mobile: same three zones stacked; right rail folds into Zone A (streak chip) and the bottom of the page (leaderboard); bottom tab bar unchanged in position but aligned with the new nav.

### 2.2 What moves where (nothing valuable is deleted — it's re-homed)

| Today | New home |
|---|---|
| StatCards, Stats tab, WeeklyActivityChart, DomainMasteryBars, WeaknessDrill, `/mastery`, `/analytics` | **One `/progress` page** (tabs: Vue d'ensemble · Thèmes · Historique) |
| RevisionCard + SM-2 card + WeaknessDrill CTA | **One "À réviser" item in Zone B** (count = SM-2 due + wrong-never-right), full flow stays at `/revision` |
| Flash quiz + Daily question | Merged into **Zone B "Question du jour"** (flash quiz becomes its streak-extending variant) |
| Onboarding checklist | Shown **instead of** Zone B for new users (< checklist complete), then never again |
| Referral section | `/settings` + a share moment on the results page after a passed exam |
| Journey timeline (fake) | Deleted; Parcours progress is already in Zone B / `/parcours` |
| History tab + activity log | `/progress` → Historique tab |
| Level-up promo banner | Becomes a **notification** + a one-line banner only when triggered |
| 3 upsell placements | **One** right-rail card (free users) + contextual gates (see Phase 5) |

### 2.3 New navigation (desktop sidebar = mobile bottom bar, same 5)

1. **Accueil** (`/learn`)
2. **Parcours** (`/parcours`)
3. **Entraînement** (`/exams` — rename label; hosts mock exam, theme practice, hard/adaptive modes, revision link)
4. **Cours** (`/courses`)
5. **Progrès** (`/progress` — absorbs `/mastery`, `/analytics`; `/revision` reachable from Progrès and Zone B)

Old routes 301-redirect (client-side `<Navigate>`) to their new homes so bookmarks/SEO don't break.

---

## 3. Task backlog

Sizes: **S** ≤ ½ day · **M** ~1 day · **L** 2–3 days. Order within a phase = suggested execution order. Every UI task inherits the standing rules: all 7 i18n languages, lucide icons only, brand colors, light+dark theme, `prefers-reduced-motion`, WCAG AA, responsive at 375/768/1024/1440.

### Phase 0 — Measure & prepare (do first, ~1 day)

- [ ] **0.1 (S)** Define funnel KPIs and add lightweight event tracking (a tiny `track()` util → Supabase `events` table or Clarity custom events): `signup`, `onboarding_step_completed`, `onboarding_completed`, `first_quiz_started`, `first_quiz_completed`, `exam_started`, `exam_completed`, `gate_viewed`, `checkout_started`, `checkout_completed`, `dashboard_cta_clicked (cta_id)`. The audit flagged "no product analytics funnel" — without this we can't prove the redesign works.
- [ ] **0.2 (S)** Capture baseline: screenshots of current dashboard (mobile + desktop, light + dark), and current conversion numbers from Supabase (repeat the FUNNEL-AUDIT queries) so before/after is comparable.
- [ ] **0.3 (S)** Component inventory freeze: tag the components being retired (`DashboardTabs`, `ResumeStudyCard`, journey timeline, `StatCards`, standalone SM-2 card block) so no new features land on them mid-redesign.

### Phase 1 — Information architecture & navigation (~2 days)

- [ ] **1.1 (M)** Build the merged **`/progress`** page: three tabs — *Vue d'ensemble* (readiness ring large, success rate, streak, XP, weekly activity chart), *Thèmes* (DomainMasteryBars + WeaknessDrill content + per-theme drill CTAs), *Historique* (exam history + activity log). Reuse `WeeklyActivityChart`, `DomainMasteryBars`, `RecentActivityLog`, `useDashboardStats` — this is composition, not new data work.
- [ ] **1.2 (S)** Update `LearnSidebar` (desktop + mobile arrays) to the 5-item nav above; identical sets on both. Rename "Examens" → "Entraînement", "Maîtrise" → gone. Keep language switcher, notifications, profile card.
- [ ] **1.3 (S)** Add client redirects in `routes.tsx`: `/mastery` → `/progress?tab=themes`, `/analytics` → `/progress`, keep `/revision` live. Delete `MasteryPage`, `AnalyticsPage`, `ProgressPage` (old) once the new page ships.
- [ ] **1.4 (S)** Restructure `/exams` as the single **Entraînement hub** with a clear hierarchy: 1 hero card (examen blanc), then a 2×2 grid (par thème / questions difficiles / mode adaptatif / réviser mes erreurs). Currently it's a long undifferentiated list.

### Phase 2 — Dashboard rebuild (`/learn`) (~4–5 days) — the core

- [ ] **2.1 (M)** **Zone A hero.** New `DashboardHero` component: greeting + first name, **readiness ring** (reuse `ExamReadinessCard` math, render it as the hero's centerpiece at ~120px), **exam-date countdown chip** (see 3.4), tier + goal badges (kept, smaller), and the **single Next Action CTA**. Kill the decorative mesh/blob animations or reduce to one subtle element — they add noise, not brand.
- [ ] **2.2 (M)** **Refactor `NextActionCard` into a `useNextAction()` hook** returning `{ id, title, desc, cta, route, icon, tone }`. Keep the existing 6-rule priority logic (fresh user → errors → failed exam → weak theme → next lesson → mock exam) but: (a) move all strings to `LanguageContext` (it's hardcoded French today — bug), (b) return data, not JSX, so hero + push notifications + emails can share it.
- [ ] **2.3 (M)** **Zone B "Aujourd'hui".** New `TodayPlan` component: a card with up to 3 checkable rows — *Question du jour* (absorbs `DailyQuestionCard` + `FlashQuizCard`), *Leçon suivante* (parcours next class, absorbs `ParcoursCard`/`ResumeStudyCard`), *À réviser* (combined count: SM-2 due + wrong-never-right, absorbs RevisionCard + SM-2 block + WeaknessDrillCard entry). Completed rows get a check and strike; when all 3 are done show a "Plan du jour terminé 🎉 → continuer ?" state with a mock-exam suggestion. **This is the retention loop.**
- [ ] **2.4 (M)** **Zone C themes grid.** Rebuild the category section: all 5 themes visible (grid `sm:grid-cols-2 lg:grid-cols-3`, no carousel/arrows), keep the **existing category images**, replace emoji with lucide icons (`Scale`, `Landmark`, `Shield`, `ScrollText`, `Home`), mastery bar per theme, one "S'entraîner" action each. Below the grid: **last mock-exam result strip** (score, date, pass/fail) + secondary "Examen blanc" button — replacing the recommended-exam card that's currently buried in a tab.
- [ ] **2.5 (S)** **Right rail rebuild:** compact streak+XP card (merge the XP card and streak into one), leaderboard (fix name truncation — show masked names as the SQL already provides, e.g. "Marie D."), and one upsell card (free/standard only). Delete the fake journey timeline and the duplicated activity log.
- [ ] **2.6 (S)** **New-user state:** if onboarding checklist is incomplete, Zone B renders the (slimmed, 4-step) checklist instead of the plan: ① définir l'objectif (pre-done via onboarding) ② première leçon ③ premier quiz ④ premier examen blanc. On completion it converts permanently into TodayPlan. Remove the separate `OnboardingChecklist` block.
- [ ] **2.7 (S)** Delete retired components and the `DashboardTabs` wrapper; `/learn` renders Hero + (Checklist|TodayPlan) + ThemesGrid + right rail only. Target: **≤ 6 modules, 1 primary CTA** above the fold.
- [ ] **2.8 (S)** Update `GuidedTour` steps to the new anatomy (hero → today plan → themes → progrès nav item) and shorten to 4 stops.
- [ ] **2.9 (S)** Rework loading state: skeleton cards matching the new layout instead of the full-screen spinner (perceived speed).

### Phase 3 — Entry funnel: onboarding & first session (~2–3 days)

- [ ] **3.1 (M)** **Compress onboarding 7 → 4 steps:** ① Bienvenue ② Objectif (CSP/CR/Naturalisation — drives everything) ③ Date d'examen ou échéance (replaces the vague "timeline"; powers the countdown) ④ Prénom → "C'est parti". **Cut from the wizard:** avatar upload (move to settings; Google users already have one), self-assessed level (replaced by the placement quiz below — measured beats declared).
- [ ] **3.2 (M)** **Placement mini-quiz as the "aha" moment.** After onboarding, route to `/quiz?mode=placement` — 8 questions across the 5 themes (reuse the quiz engine, new `placement` mode: no timer, no pass/fail framing). The results screen shows their **first readiness score** + weakest theme, then lands on the dashboard where the hero ring is already personalized and Next Action says "Renforcer : {weak theme}". The user's first dashboard visit is never a cold start. (Skippable: "Plus tard" → dashboard with checklist state.)
- [ ] **3.3 (S)** Keep the checkout-resume path intact through the new onboarding (a buyer with a pending plan must still skip straight to Stripe — regression-test `useResumeCheckout` with the 4-step wizard).
- [ ] **3.4 (S)** **Exam-date countdown**: store `exam_date` (nullable) on `user_profile` (migration), collect in onboarding step ③, editable from the dashboard hero chip. Countdown renders in hero ("J-23") and drives urgency copy in Next Action ("À 3 semaines de l'examen, priorité : …"). The audit explicitly recommended exam-date urgency.
- [ ] **3.5 (S)** Post-signup email #1 (existing Resend template): "Votre score de départ" recap of the placement result + deep link to today's plan.

### Phase 4 — Practice loop & results funnel (~2 days)

- [ ] **4.1 (S)** **Results page hierarchy:** one primary CTA by outcome — failed exam → "Corriger mes erreurs" (revision of this exam's mistakes); passed → "Continuer le parcours" + share/referral moment. PDF download and retake become secondary buttons. Today the results page presents all options with equal weight.
- [ ] **4.2 (S)** After any quiz, update Zone B state so the corresponding Today-plan row shows as done when the user returns (write-through in `useQuiz` finish handler).
- [ ] **4.3 (S)** Readiness formula sanity pass: one shared `useReadiness()` hook used by hero, `/progress`, and results, so the number never disagrees between surfaces (today sidebar % and readiness card use different formulas).
- [ ] **4.4 (M)** **Streak-repair + comeback loop:** if streak broken, Zone B shows a "reprenez votre série" row; wire the existing notification system to a daily reminder tied to `exam_date` proximity (opt-in).

### Phase 5 — Monetization touchpoints (~1–2 days)

Principle: **fewer, better-timed asks.** Remove ambient noise, gate at peak motivation.

- [ ] **5.1 (S)** Reduce dashboard upsells to exactly one right-rail card (its copy varies by usage: near-daily user → "passez à l'illimité"; post-good-score → "verrouillez votre préparation").
- [ ] **5.2 (S)** **Readiness deep-dive gate:** free users see their readiness number, but the per-theme breakdown + "plan to reach 80%" on `/progress` is Standard+. Peak-motivation gate, aligned with audit recommendation #2 (tighten free tier).
- [ ] **5.3 (S)** Keep and re-verify the existing `PostQuizNudge` (after a good practice score) against the new results layout.
- [ ] **5.4 (S)** Theme-practice gating UX: on free tier, the locked theme cards should say what's inside ("120 questions · fiches · corrections") instead of just a Premium badge — sell the content, not the lock.
- [ ] **5.5 (M)** Owner action (from previous audit, still open): end-to-end live test that Stripe webhook flips `subscription_tier`, then remove the client-side self-upgrade fallback on `/success`. Blocking real revenue measurement.

### Phase 6 — Quality pass (~2 days)

- [ ] **6.1 (M)** i18n audit of every new/changed string across all 7 languages (fr, en, ar, es, pt, zh, tr); RTL check for Arabic on the new hero/TodayPlan layouts.
- [ ] **6.2 (S)** Dark-mode + `--dash-*` token audit on all new components.
- [ ] **6.3 (S)** Accessibility pass: focus order in new hero/plan, `aria-label`s, 48px touch targets on Today-plan rows, reduced-motion variants for the ring/countdown animations.
- [ ] **6.4 (S)** Performance: `/learn` currently mounts `useDashboardStats` **3×** (page, sidebar, tabs — 3 duplicate query sets). Lift to a single provider/React-Query cache. Lazy-load below-fold zones.
- [ ] **6.5 (M)** Tests: unit tests for `useNextAction` priority rules, TodayPlan completion states, readiness formula; smoke test for onboarding → placement → dashboard route chain; regression test for checkout-resume.
- [ ] **6.6 (S)** Update `design.md` (§7.9, §4 routing map) and delete stale component docs.

### Phase 7 — Launch & measure (~½ day + 2 weeks observation)

- [ ] **7.1 (S)** Ship behind a simple flag (env or profile flag) → enable for the owner account first, then all users.
- [ ] **7.2 (S)** Announce in-app (one-time modal: "Votre tableau de bord fait peau neuve") — reduces confusion churn from returning users.
- [ ] **7.3 (S)** After 14 days, re-run the Phase 0 funnel queries. Success criteria: ↑ % of new signups completing a first quiz within 24h (activation), ↑ D7 return rate, ↑ gate→checkout rate, and no drop in exams taken per active user.

---

## 4. Dependency map & suggested order

```
0.1–0.3 ──► 1.1–1.4 ──► 2.1–2.9 ──► 3.1–3.5 ──► 4.x ──► 5.x ──► 6.x ──► 7.x
              │             ▲
              └── /progress must exist before dashboard stats blocks are removed (2.7)
3.4 (exam_date migration) can start anytime; needed by 2.1 countdown chip.
5.5 (webhook verify) is independent — owner can do it in parallel, highest revenue impact.
```

Estimated total: **~15–18 dev-days** for a single developer, shippable in 4 increments (Phase 1, Phase 2, Phase 3+4, Phase 5+6).

## 5. Explicit non-goals

- No rebrand: colors, logo, category images, mascot, fonts unchanged.
- No backend re-architecture: same Supabase tables/hooks (only the `exam_date` column is added).
- No pricing changes: tiers/prices untouched; only *where and when* they're presented changes.
- The marketing landing page is out of scope (already optimized in the June funnel work) except for keeping checkout-resume intact.
