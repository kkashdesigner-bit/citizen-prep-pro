# GoCivique — Current Status

> Living document. Any AI finishing meaningful work should update this file (add to Done, adjust Next). Last updated: **2026-07-06** (workspace reorganization).

## Repos

- **This repo (`citizen-prep-pro`)** — the live Vite/React product app (Vercel). `main` in sync with `origin/main` as of 2026-07-06.
- **`..\citizen-prep-pro-next`** — Next.js SSR/SSG companion for public/SEO pages. Full build record in its `HANDOFF.md` (2026-04-12, 5 phases). Check its deployment state before working there.

## ✅ Done (recent, newest first)

- **2026-07-06 — Parcours roadmap v2 "Chemin"** (tsc + build pass, not yet committed): `ModulePath.tsx` rewritten — active track draws itself on scroll (pathLength), traveling energy dot (SMIL) along the completed path, spring-in node entrances, beacon rings on the current node, 1–3 mastery-star arcs on completed classes (60/80/95), milestone trophy nodes on module finales (classe % 10), locked-node shake feedback; all infinite motion gated behind prefers-reduced-motion. `ParcoursPage.tsx`: sticky progress HUD after scroll (classe courante, barre, N/100, bouton Reprendre) + gate wired to `context="classes"`. Also: `public/llms.txt` now references the new public /questions, /prefectures and mini-test URLs.
- **2026-07-06 — Programmatic SEO machine (`..\citizen-prep-pro-next`) + Results page rebuilt from scratch** (both builds pass; not yet committed/deployed):
  - **SEO machine**: NEW `lib/questions.ts` (Supabase fetchers, slug system, answer resolver), `lib/departements.ts` (101 departments), `app/questions/[slug]/page.tsx` (one indexable page per French question — answer-first content, FAQPage + BreadcrumbList JSON-LD, related links, mini-test CTA; ISR: 300 prebuilt, rest on-demand, daily revalidate), `app/questions/page.tsx` hub, `app/prefectures/[dept]/page.tsx` (101 SSG pages) + index, `app/sitemap.ts` now emits all ~7,700 question URLs + 101 prefecture URLs. Verified: `next build` → 418 static pages.
  - **DB migration applied to prod** (`seo_public_read_french_questions`): fixed the broken "Admins can read all questions" policy (was TO public → anon reads errored on has_role) and added deliberate anon SELECT on `questions` WHERE language='fr' — the question bank is now intentionally public (it's the SEO strategy). Translations and user data remain protected.
  - **Results.tsx rewritten from scratch**: calm single-column layout consistent with the dashboard (tricolor hairline, animated ScoreRing with red 80% notch, count-up), context-aware single primary action (guest→save / fail→review errors / parcours→next class / else new exam), category bars with "Point faible" tag, secondary action grid, redesigned error review, upsell only for free users, minimal top bar (old Header/mascots/confetti-bg removed). All prior behaviors preserved (guest gating, confetti, nudge, retake, share).
- **2026-07-06 — Contextual paywall + lifetime pricing + no-signup mini-test** (tsc + build pass, not yet committed):
  - `SubscriptionGate.tsx`: lifetime card price corrected **99€ → 30€** (now matches the live Stripe price `price_1TecfyP...`, framed "Prix de lancement · paiement unique, aucun abonnement"); new `context` prop shows benefit-specific pitches (exam_limit / category_training / revision / classes); honest exam-date countdown chip from `user_profile.exam_date`. Context wired in Quiz, RevisionPage, DomainCards, FocusCard.
  - Landing hook: hero CTA for logged-out visitors now goes straight to `/quiz?mode=demo&mini=1` (5-question mini-test, no account) instead of `/auth`; the mini-test no longer consumes the one-time demo flag.
  - `Results.tsx` guest flow: personalized hook (weakest category + score vs 80%), CTA reframed "Sauvegarder ma progression", signup redirects back to `/results` with corrections unlocked (result survives auth via sessionStorage).
  - +15 i18n keys × 7 languages. ⚠️ Before promoting lifetime: verify the `create-checkout-session` edge function handles `tier: 'lifetime'` as a one-time payment AND that the webhook sets `subscription_tier='lifetime'` — do one live test purchase.
- **2026-07-06 — Results/débrief screen upgrade** (`src/pages/Results.tsx`; tsc + build pass, not yet committed): dignity-in-failure framing (amber "Entraînement nécessaire" replaces red "Examen Échoué"; calm slate headline), gap-to-pass copy ("Il vous manque {n} bonnes réponses pour atteindre les 80 %"), animated score bar with the red 80% pass-bar notch (framer-motion), WhatsApp/native share button (`navigator.share` → `wa.me` fallback — community distribution seed). +9 i18n keys × 7 languages.
- **2026-07-06 — Exam UX overhaul + Jour J dashboard band** (tsc + `npm run build` pass; not yet committed/deployed): NEW `src/components/exam/ExamBottomBar.tsx` (fixed thumb-zone Suivant bar, mobile), `src/hooks/useExamShortcuts.ts` (1–4/A–D answer, Enter/→ next, ← prev, F flag), `src/components/learn/JourJBand.tsx` (exam-date J−n countdown + animated readiness ring vs 80% bar, inline date picker saving to `user_profile.exam_date`). EDITED `Quiz.tsx` (auto-advance 450ms in exam mode w/ persisted toggle, swipe left/right navigation, desktop kbd-hint row, old nav row now desktop-only, bottom-bar clearance), `LearningDashboard.tsx` (Jour J band at top of center column, readiness = avg of last 3 mocks), `LanguageContext.tsx` (+10 keys × 7 languages). Design rationale: "Compagnon" shell direction — mobile bottom nav already existed in `LearnSidebar`.
- **2026-06/07 — Funnel conversion work shipped** (see `FUNNEL-AUDIT-2026-06.md`): resume-checkout-after-signup flow (`src/lib/checkout.ts`, `useResumeCheckout`, `SubscriptionGate`, `Auth`, `Onboarding`), sticky CTA bar, annual-default pricing + risk-free badge, post-quiz conversion nudge, RLS enabled on `question_difficulty`.
- **2026-06 — SEO sitemap work** (commit `93b4fae`), header menu, PDF download removal.
- **2026-04 — Trust/legal/SEO fixes + Next.js SSR project** (5 phases, see `..\citizen-prep-pro-next\HANDOFF.md`): professional email addresses, schema fixes, hreflang de-duplication, RTL groundwork, SSR public pages.
- **2026-07-06 — Workspace reorganized:** AGENTS.md/CLAUDE.md/STATUS.md created; stray GoCivique design file recovered from C:\Bagulia into `_inbox\`; Claude memories de-duplicated.

## 🔴 Critical next step

**Verify the Stripe → Supabase webhook with a real end-to-end test purchase.** Only 2 "paid" accounts have a real Stripe subscription ID — the automatic upgrade path is barely exercised. Confirm `STRIPE_WEBHOOK_SECRET` is set in Supabase Edge Function secrets and the `checkout.session.completed` endpoint is registered in Stripe. Then consider removing the client-side self-upgrade fallback on the success page (currently lets anyone self-mark as paid). Details: `FUNNEL-AUDIT-2026-06.md` §"What you need to do".

## 📋 Next (open items)

- Watch whether the resumed-checkout flow produces real subscriptions (1–2 weeks of data), per funnel audit.
- Consider a true Stripe free trial (7 days) instead of guarantee-as-trial.
- Add product analytics event funnel (currently only Microsoft Clarity session replay).
- Supabase hygiene: enable leaked-password protection; review public `SECURITY DEFINER` functions; permissive insert policies on `notifications`/`daily_questions`; merge duplicate `profiles`/`user_profile` tables.
- Remaining `ACTION-PLAN.md` items (check off what's done — several H/M items were addressed in the April phases).
- Growth experiments: free-tier tightening at peak-motivation moments; exam-date urgency/countdown hook.
- Triage `_inbox\GoCivique Mobile Menu.dc.html` (mobile menu design recovered from the Bagulia folder) — implement or archive.

## ⚠️ Known gotchas

- The Vite app is CSR — public/SEO pages must go in the Next.js repo, not here.
- All user-facing text via i18n `t('key')` (6 languages incl. RTL Arabic); RLS on every table; images named with "examen-civique".
