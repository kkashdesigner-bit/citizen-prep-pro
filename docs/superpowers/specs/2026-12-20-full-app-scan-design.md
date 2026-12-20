# GoCivique full app scan and clean-up: design

Date: 2026-12-20 · Owner's words: « scan everything by order, start with payments, dont forget any part of the app » · Run by the 🧭 Master with the Tekflow team.

## 1. Intent

Find and fix every mistake in GoCivique: bugs, wrong text, broken rules, design and accessibility faults, data and security gaps, system errors. Order follows what users feel most. The aim is a clean product, not new features.

## 2. Goals, non-goals, anti-goals

**Goals**
- Every part of the product is scanned once, in the category order below, and nothing is left out (proved by a coverage manifest, §5).
- Each category ends with one ranked findings list the owner can read in a few minutes.
- The owner picks what gets fixed; fixes ship as one PR per category, after a CivSecurity GO and the owner's « push ».

**Non-goals**
- New features, redesigns or pricing changes. If a scan suggests one, it goes on a separate "ideas" list.
- Work on the Next.js SEO repo while it is ON HOLD (§4, category 7).

**Anti-goals (failure even if the scan "works")**
- A part of the app that nobody looked at.
- Findings that are guesses: every finding cites a file and line, a query result or a reproduction.
- A fix that breaks something else: no fix merges without tests, a type check and a build.
- Anything public (push, deploy, production change) without the owner's own words.

## 3. Constraints

- Tekflow rules 1–34 apply: no public action without the owner's words; CivSecurity gives GO before every push; secrets only masked; connectors only when the owner names them for that task; `_tekflow/` is never committed.
- Production is touched only read-only during scans. Supabase reads need the owner to name the Supabase connector for that category.
- The repo is public: findings that describe open security holes stay in `_tekflow/` (local), not in committed docs, until fixed.
- Prerequisite outside the scan: the owner rotates the leaked Supabase token and the 21st.dev key.

## 4. Categories, in order

| # | Category | Covers | Scanned by |
|---|---|---|---|
| 1 | Payments and access | Stripe checkout, webhook, portal, direct charge, lifetime offer, refunds/disputes, tier source, paywall (SubscriptionGate, SubscriptionLimitWall, TierInfoPopup, TierMismatchPopup, useSubscription, classAccess, checkout lib, SubscriptionSuccess, PricingSection, StickyCtaBar), billing columns and their database rules | CivData + CivSecurity + CivBuilder |
| 2 | The exam itself | Quiz, mock exam, timer, navigator, results, exam rules (40 q / 45 min / 80 %), question bank correctness and translations, difficulty update, daily question, flash quiz, weakness drill | CivBuilder + CivBrain (facts) + CivData (question data) |
| 3 | Account and personal data | Auth, password update, onboarding, single-session guard, protected routes, settings, profile tables, consent (Clarity, GA4), privacy/terms/refunds pages vs reality, RLS on every table, the ~11 tables without migrations, emails and notifications | CivSecurity + CivData + CivBuilder |
| 4 | Learning path | Parcours, classes, courses, lessons, study material, revision, mastery, progress, analytics page, dashboard widgets | CivBuilder + CreativeBrain (UX) |
| 5 | Text in 6 languages | Every i18n key in 6 languages + RTL Arabic, hardcoded strings, unsourced claims, machine-sounding copy, exam facts in copy | CreativeBrain + CivBrain (facts) |
| 6 | Design and accessibility | Mobile layouts, reduced motion, contrast, focus, keyboard, screen-reader labels, image naming rule ("examen-civique") | CreativeBrain + CivBuilder |
| 7 | Public website and Google | Landing, themes, guides, test-blanc, naturalisation, about, contact, SEO heads, sitemap, robots, redirects, crawlability of the CSR app. Next.js repo only if the owner lifts the hold | CivBuilder + CivBrain; CivWebsite stays on hold |
| 8 | The system underneath | Supabase migration drift (blocks auto-deploy), 18 type errors, lint, dependency vulnerabilities, security headers/CSP, vercel.json, build config, tests and missing CI, tracked files that should not be (.mcp.json, settings.local.json), repo hygiene | CivSecurity + CivBuilder + CivData |

Order is fixed by the owner. Category 1 starts now.

## 5. Coverage manifest (« don't forget any part »)

Before category 1, the Master builds `_tekflow/scan/MANIFEST.md`: every tracked file in `src/`, `supabase/`, `public/`, root config, plus every route in `src/routes.tsx`, every edge function, every database table (from the 12 Dec prod schema snapshot, and live once Supabase reads are allowed). Each line gets exactly one category number. Files with no clear owner go to the category whose users they affect most, and the call is marked.
- Each scan brief lists its slice of the manifest; the session ticks every item as « read » with its findings or « nothing found ».
- At the end of each category the Master checks that every item in its slice is ticked. Category 8 ends with a full check that no line is unticked.

## 6. How one category runs

1. **Brief.** Master writes one read-only brief per scanning session: its manifest slice, the checklist for that category, the skills to use (from each role's Skills line), and the report format.
2. **Scan (parallel, read-only).** Sessions read code, run tests/type check/build locally, and (when the owner names the connector) run read-only production queries. No product code changes.
3. **Merge.** Master merges reports, removes duplicates, checks each finding's evidence (spot-check by reading the cited line), and ranks: 🔴 users lose money, access or data · 🟠 users get wrong results or are blocked · 🟡 confusing or wrong text/design · ⚪ hygiene.
4. **Owner picks.** One short message: the ranked list, a recommendation, « fix all 🔴🟠 » as the default.
5. **Fix.** Master briefs the owning session(s) with the picked items. Tests first where code behaviour changes (superpowers TDD + verification). One branch per category.
6. **Gate and ship.** CivSecurity GO on the branch → owner « push » → PR → owner « merge ». Production changes (migrations, functions) are separate owner yeses via CivData.
7. **Close.** Master ticks the manifest slice, updates STATE.md, then starts the next category.

## 7. Skills used

From the roles' Skills lines: deep-scan (all scans), superpowers:systematic-debugging, test-driven-development, verification-before-completion (fixes), code-review / security-review (CivSecurity gate), design:accessibility-review and accessible-animation (cat. 6), stop-slop + humanizer + design:ux-copy (cat. 5), searchfit-seo checks (cat. 7), data:sql-queries (read-only prod checks). Unlicensed skills only by attaching the private skills-collection repo.

## 8. Approaches considered

- **A. One category at a time, scan then fix** (picked by the owner): « scan everything by order, start with payments ». Small reviewable PRs; each scan sees earlier fixes. Slowest.
- **B. Scan all eight first, then fix:** full picture early, but costs more upfront and reports go stale as fixes land.
- **C. Fix as found:** fastest, but mixed changes that are hard to review and break the owner-yes rule. Rejected.

## 9. Already known, fed into the scans

Cat. 1: success URL /subscription-success vs /success; webhook returns 200 on DB error and on lifetime product mismatch, no dedupe, downgrades on first failed payment, overwrites lifetime, unknown product → standard, no refund/dispute handler, no payment_status check, trialing users can't cancel; lifetime "no longer sold" comment vs promoted; billing-lock migration applying now (CivData brief 2026-12-20); ?classId= fix waiting in CivBuilder's container (fbbcb89). Cat. 3: consent before analytics; anon can reset login counter; referrals self-writable. Cat. 4: JourJBand min date in UTC. Cat. 5: three unsourced claims (owner question open). Cat. 6: reduced motion 12/39. Cat. 8: migration drift, 18 type errors, npm audit 1 critical 7 high, no CSP, duplicate headers.

## 10. Left to the builder (Master)

Exact brief wording, the manifest tooling, how reports are merged, and splitting a category into smaller PRs if it gets large.

## 11. Calls made by the Master (owner can overrule)

- **Baseline:** every scan reads `origin/main` at the time its brief is sent. Work in flight (CivBuilder's ?classId= fix fbbcb89, the billing-lock production apply) is listed as "known" in the brief, not re-reported.
- **Shipping before category 8:** migration drift blocks Supabase auto-deploy. Until category 8 fixes it, database and function fixes go live by CivData through the Supabase connector, each with its own owner yes (the same path as the 2026-12-20 brief).
- **Key rotation:** scans don't wait for it. Every category report repeats it at the top until the owner confirms it's done.
- **Docs and AI-context files** (AGENTS.md, STATUS.md, CLAUDE.md, .agent/, .claude/skills, .claude/agents, docs/, audit files) are in the manifest under category 8, because stale facts there steer future sessions wrongly.

## 12. Owner's answers (2026-12-20)

- **What is for sale:** « go to the website, it's live, discover it yourself ». The scan treats the live site plus Stripe as the source: whatever gocivique.fr offers and Stripe actually charges. Any mismatch between site, Stripe, code and docs is a finding. A first look at the live bundle shows Standard 6,99 €/month, Premium 10,99 €/month, a 6-month option, Lifetime 30 € one-time ("instead of 99 €, launch offer") and "3-day free trial on Standard".
- **Failed payment, refund, dispute:** grace, then cut. A failed payment keeps access while Stripe retries, and access is cut when the subscription ends. A refund or dispute cuts access immediately. Code that does otherwise is a finding.
- **Accounts marked paid without a real Stripe payment:** CivData produces a read-only list (counts and masked ids only, no names in chat), and the owner decides per group. No access changes in this scan.
- **Stripe:** the Stripe connector is named for category 1, **read-only** (products, prices, webhook endpoint, delivery history). No refunds, no changes, no test charges. A live test purchase is not part of this scan.

## 13. Data depth (Master's call, for category 2)

The question bank is checked with automated checks over all rows (missing translations, duplicates, invalid answer keys, category counts against the official split) plus a fact check on a random sample of 100 questions by CivBrain. A full human-level fact check of every question would be its own project, offered to the owner after category 2.

## Appendix A. Coverage map (seed for the manifest, §5)
| Category | Parts |
|---|---|
| 1 Payments and access | pages SubscriptionSuccess, Refunds; components PricingSection, SubscriptionGate, SubscriptionLimitWall, TierInfoPopup, TierMismatchPopup, StickyCtaBar, PostQuizNudge, DemoAccessGuards, DemoExamPopup, ReferralSection, PremiumVideoGuides, TranslateButton (gating only); hooks useSubscription, useResumeCheckout; lib checkout.ts, subscriptionTiers.ts, classAccess.ts (pending), utils/referral.ts; every paywall check inside other pages (Quiz, RevisionPage, ParcoursPage, CoursesPage, ClassDetailPage, learn/DomainCards, learn/FocusCard, Settings billing block); functions create-checkout-session, create-direct-charge, stripe-webhook, stripe-portal; tables profiles (billing columns), referrals; Stripe products/prices/webhook configuration (read-only check) |
| 2 The exam itself | pages Quiz, Results, ExamsPage; components exam/, QuizQuestion, QuizProgress, QuizTimer, ExamNavigator, CategorySelector, LevelSelector, flash-quiz/, daily-question/, weakness-drill/, WeaknessAlert, PassProbabilityRing, ReadinessWidget; hooks useQuiz, useExamShortcuts, useFlashQuiz, useDailyQuestion; lib quizDistribution, exam-prediction, spaced-repetition; functions generate-daily-question, update-difficulty; tables questions, user_answers, question_reviews, question_difficulty; question content and translations (public/demo_questions*); exam rules 40 q / 45 min / 80 % |
| 3 Account and personal data | pages Auth, UpdatePassword, Onboarding, SettingsPage (non-billing); components ProtectedRoute, ClientOnlyRoute, SingleSessionGuard, notifications/; hooks useAuth, useUserProfile, useNotifications; lib authRateLimit, validation; functions send-email, email-automations, generate-notifications, send-bulk-campaign; tables user_profile, user_roles, login_attempts, rate_limits, notifications, daily_questions; cookie consent and trackers (Clarity, GA4); Privacy, Terms pages (content); RLS of every table |
| 4 The learning path | pages ParcoursPage, ClassDetailPage, CoursesPage, LessonPage, StudyMaterialPage, RevisionPage, MasteryPage, ProgressPage, AnalyticsPage, LearningDashboard; components learn/, parcours/; hooks useParcours, useClassDetail, useDashboardStats, useNextAction, useStreak; tables lessons, lesson_questions, lesson_progress, classes/learning paths (prod-only tables) |
| 5 Text in 6 languages | contexts/LanguageContext.tsx (all keys, 6+ languages, RTL), every hardcoded string found anywhere, marketing claims and facts (rule 13), email templates (gocivique-email-template.html, public/email-previews), insert_translations.cjs/parse scripts |
| 6 Design and accessibility | ui/, design-system/, design.md, tailwind config, ThemeToggle, AnimatedSection, ParticleMesh, HeroIllustration, Logo, MiniatureIcon, CircularProgress, confetti/sounds, reduced motion, contrast, keyboard, mobile layouts, images (examen-civique naming + alt) |
| 7 Public website and Google | pages Index, About, Contact, NotFound, seo/ (guides, themes, test-blanc, naturalisation); components Header, MarketingHeader, AppHeader, Footer, HeroSection, LandingCategoryTabs, LandingPassProbability, landing/, SEOHead, NavLink; lib landingData; public/ (sitemap, robots, _redirects, PDFs, images); index.html; middleware.js; the Next.js repo decision |
| 8 The system underneath | vercel.json, vite/tsconfig/eslint/vitest/postcss config, package.json + 3 lockfiles, scripts/, supabase/config.toml, migrations + drift vs production, the 18 type errors, lint, dependency vulnerabilities, security headers/CSP, ErrorBoundary, utils.ts/types.ts, CI checks, .mcp.json and tracked settings, root docs (STATUS, ACTION-PLAN, audits) |
A part used by several categories is checked in its owner category for its own logic, and in the others only for how they use it.

## Appendix B. Finding format
Every finding: id, severity (🔴/🟠/🟡/⚪), user impact in one sentence, file:line, proof (test, query or repro steps), suggested fix, owner question if any. Each category report ends with a "parts checked" list proving coverage.

## Appendix C. Category 1 scan plan
- **CivData** (server): create-checkout-session, create-direct-charge, stripe-webhook (every event type, idempotency, error → status code, lifetime vs subscription, refunds/disputes, failed payments, unknown products, payment_status), stripe-portal (trialing users, cancel), profiles billing columns + the new lock, referrals rules. Skills: deep-scan, superpowers TDD/verification, data:validate-data.
- **CivBuilder** (client): every paywall and tier check in the coverage map; checkout start/resume flow; success page route (/success vs /subscription-success); tier display; free-tier rule 1–4 classes (carry fbbcb89 into this category's PR); what a free, standard, premium, lifetime and logged-out user can open, page by page. Skills: superpowers TDD/verification, code-review.
- **CivSecurity**: ways to get paid access without paying (client tricks, direct API/RLS reads of paid content, replayed webhooks, referral abuse, the admin function), and secrets in the payment path. Skills: security-review, deep-scan.
- **CreativeBrain**: pricing, paywall and refund text — accuracy vs real Stripe prices and terms, unsourced claims, clarity in 6 languages. Skills: stop-slop, design:ux-copy.
- **Stripe configuration** (products, prices, webhook endpoint and events): checked read-only through the Stripe connector (owner named it, §12).

- **Live check after fixes:** re-test the fixed paths on production without a real purchase (§12); a real purchase stays the owner's own call.
