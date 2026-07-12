# GoCivique — Complete Redesign Brief (prompt for Claude Fable 5)

> Paste everything below this line into a fresh Fable 5 session opened at the repo root
> (`citizen-prep-pro`). Recommended: start in **plan mode**, approve the design direction at the
> Phase 1 checkpoint, then let it execute.

---

## Your mission

You are the lead product designer and senior frontend engineer for **GoCivique** (gocivique.fr).
Your job: go through the entire product and **completely redesign it** — a new landing page, a new
dashboard/learn experience, a new exam experience, and a coherent refresh of every other screen.
Not a reskin: rethink layout, hierarchy, motion, and emotional tone on every page. The result must
feel **smoother, more engaging, and more fun** than today — while keeping every piece of business
logic, data flow, and conversion machinery working exactly as it does now.

Read `AGENTS.md` and `STATUS.md` first. The `gocivique-team` skill will give you product context —
use it. Work in a branch, commit per phase, and verify in the browser as you go.

## The product in one paragraph

GoCivique prepares immigrants in France for the mandatory civic exam (40 questions, 45 minutes,
80% to pass) required since 2026 for naturalization, the carte de résident, and the CSP. Users are
adults at B1+ French, mobile-first (60–70% of traffic), anxious, time-pressed, and facing a
life-changing bureaucratic milestone. Three tiers: Free (1 mock exam/day, first Parcours class),
Standard €6.99/mo, Premium €10.99/mo, plus a 30€ lifetime launch offer. The app is a Vite/React
SPA; public SEO pages live in a separate Next.js repo (`..\citizen-prep-pro-next`) — do not add
public marketing pages here.

## What "smoother, more engaging, fun" means here

- **Emotional target: confident momentum.** Every screen should answer "am I going to be ready?"
  with visible progress. Reduce anxiety, never add to it. Positive framing always ("Entraînement
  nécessaire", never "Échoué").
- **Fun ≠ childish.** Duolingo-grade delight delivered with adult dignity. These users are earning
  citizenship, not collecting cartoon gems. Celebration should feel like a proud milestone, not a
  slot machine.
- **French identity, modernized.** The tricolor (blue `#0055A4`, white, red `#EF4135`) is the brand
  skeleton. Evolve it beyond the current "clean educational white" into something warmer and more
  alive — think "la République meets a world-class learning app", not an administration website.
  You may extend the palette (warm neutrals, a celebratory accent, richer gradients) as long as the
  tricolor stays recognizably the brand.
- **Motion with purpose.** Animations exist to give feedback, show progress, and celebrate — never
  decoration for its own sake. Every infinite animation must be gated behind
  `prefers-reduced-motion`. GSAP + framer-motion are both installed; pick one motion language and
  apply it consistently.
- **Smooth = fast.** Keep routes lazy, keep bundles lean, no layout shift, skeleton states over
  spinners, optimistic transitions between screens.

## Current design system (exact tokens — your starting point, yours to evolve)

Tokens live in `src/index.css` (CSS variables, light + `.dark` themes) and `tailwind.config.ts`.
**Keep the variable names** (shadcn convention — dozens of components consume them); change the
values as your new direction requires.

| Token | Light value | ≈ Hex | Role |
|---|---|---|---|
| `--primary` | `209 100% 32%` | `#0055A4` | French blue — brand, CTAs |
| `--accent` | `213 79% 47%` | `#1A70D6` | Bright interactive blue |
| `--destructive` | `4 85% 57%` | `#EF4135` | French red — errors, urgency |
| `--success` | `142 71% 45%` | `#22C55E` | Correct answers, passed |
| `--warning` | `38 92% 50%` | `#F59E0B` | Amber — "needs training" |
| `--secondary` / `--muted` | `216 33% 97%` | `#F4F6FA` | Light blue-grey surfaces |
| `--border` / `--input` | `216 25% 92%` | `#E5E9F0` | Hairlines |
| `--background` / `--foreground` | white / `0 0% 10%` | `#FFF` / `#1A1A1A` | Base |
| `--radius` | `0.75rem` | — | Global corner radius |
| Dark mode | slate family (`222 47% 11%` bg ≈ `#0F172A`, primary lifts to `209 100% 45%`) | | full `.dark` block exists |

Extras already defined: `--chart-1..5`, `--dash-*` dashboard tokens (`#F7F9FC` bg, `#E6EAF0`
borders), soft low-opacity shadow scale (`--shadow-2xs`…`--shadow-2xl`), tricolor gradients
(`--gradient-text`, `--gradient-primary`: `#0055A4 → white → #EF4135`).

**Typography:** Inter everywhere (loaded in `index.html`); `--font-mono` is JetBrains Mono. You may
introduce a display face for headlines if it strengthens the direction — must support French
diacritics and Latin for 5 languages; Arabic falls back to a system Arabic stack and the app
supports **RTL**.

**Existing motion vocabulary** (tailwind.config keyframes — reuse or replace deliberately): `float`,
`glow`, `grow-bar`, `shimmer`, `draw-up`, `confetti-fall`, `hero-sway`, `heartbeat`, `glitch`,
`warp-in/out`, `pulse-glow`, `shine`, `letter-pop`, `gradient-shift`. CSS utility classes in
`index.css`: `.glass-card`, `.gradient-text`, `.gradient-card`, `.section-glow`.

## Asset inventory (reuse these; follow the naming rule for anything new)

**Rule: every image filename AND alt text must contain "examen-civique"** (SEO convention).

- Logos: `public/LOGO.svg`, `public/GoCivique-Favicon.svg`,
  `public/gocivique-logo-examen-civique.png`, `public/gocivique-og-image.png`, `src/assets/logo.svg`
- Hero/landing: `src/assets/hero-bg.jpg`, `src/assets/hero-celebration.png`,
  `public/examen-civique-auth-hero.jpg`, `public/examen-civique-hero-email.jpg`
- Testimonial avatars: `public/examen-civique-avatar-1.webp` … `avatar-8.webp`
- Category illustrations (5 exam themes): `public/examen-civique-qcm-valeurs-republique-francaise.jpg`,
  `-institutions-systeme-politique.jpg`, `-droits-devoirs-citoyen.jpg`,
  `-histoire-geographie-culture.jpg`, `-vivre-societe-integration.jpg`
- Parcours screenshots: `public/examen-civique-parcours-{100-niveaux,progression}-{desktop,mobile}.jpg`
- Results: `public/examen-civique-resultat-{passe,nonpasse}.jpg`
- Pricing: `public/examen-civique-nationalite-{standard,premium}-gocivique.png`

If you generate or request new imagery, keep a consistent illustration style across the app and
name files per the rule.

## Stack & libraries (already installed — do not add UI/animation deps without strong reason)

React 18 + TypeScript + Vite · Tailwind + shadcn/ui (components in `src/components/ui/*`) ·
lucide-react (only icon set allowed) · **framer-motion 12** and **GSAP 3 + @gsap/react** ·
tailwindcss-animate · Recharts · embla-carousel · sonner (toasts) · vaul (drawers) ·
react-router-dom 6 (routes in `src/routes.tsx`, lazy-loaded) · TanStack Query · Supabase JS ·
react-hook-form + zod · next-themes (dark mode).

## Hard rules (non-negotiable)

1. **i18n:** every user-facing string via `t('key')` from `src/contexts/LanguageContext.tsx`. Add
   every new key for **all** languages defined there (FR, EN, AR, ES, TR, PT — verify the exact
   list in the file). Never hardcode text.
2. **RTL:** Arabic flips the layout. Test every redesigned screen in AR.
3. **No backend changes.** This is a frontend redesign — no migrations, no RLS edits, no edge
   function changes.
4. **Gating stays intact:** `useSubscription()` + `SubscriptionGate.tsx` (with its `context` prop:
   `exam_limit` / `category_training` / `revision` / `classes`) must keep intercepting exactly the
   same actions. Redesign the modal's look, keep its logic and pricing (annual default, 30€
   lifetime "Prix de lancement", 7-day guarantee framing).
5. **Icons:** lucide-react only. **Interactive elements:** always from `@/components/ui/*`, never
   bare HTML buttons/inputs.
6. **Mobile-first:** design at 375px first, touch targets ≥ 48px (`h-12`), thumb-zone primary
   actions. Desktop is the enhancement.
7. **Accessibility:** `prefers-reduced-motion` gates all looping/large motion; visible focus
   states; WCAG AA contrast in both themes.
8. **SEO pages** (`src/pages/seo/*`, legal pages) get the new shell/tokens but keep their content
   and meta/schema intact. New public marketing pages belong in the Next.js repo, not here.
9. **Images:** "examen-civique" in every filename and alt.

## Scope — the surfaces (source of truth: `src/routes.tsx`)

Redesign in this order; each is a checkpoint commit:

### 1. Landing — `/` → `src/pages/Index.tsx` (NEW LANDING PAGE)
Full rebuild. Must keep the conversion machinery: logged-out hero CTA goes to
`/quiz?mode=demo&mini=1` (5-question mini-test, no account — this is the #1 acquisition hook),
sticky CTA bar, pricing section with annual default + lifetime offer, testimonials (avatars above),
FAQ. Make it feel alive: show the product doing its job (animated exam question demo, the Parcours
path, the readiness ring), lead with the user's reality ("Votre examen approche — soyez prêt·e"),
social proof, risk reversal. This page must make an anxious visitor feel "these people will get me
through it" within 5 seconds.

### 2. Dashboard/Learn — `/learn` → `src/pages/LearningDashboard.tsx` (NEW DASHBOARD)
The daily home. Keep: JourJBand (`src/components/learn/JourJBand.tsx` — J−n exam countdown +
readiness ring vs the 80% bar, inline exam-date picker) and the `LearnSidebar` mobile bottom nav.
Rethink everything else: what does the user need to do *today*? One obvious primary action
("Continuer" into the next Parcours class or today's mock exam), streak/momentum feedback, weakest
category surfaced, recent scores trend. Kill dashboard-clutter; make it a coach, not a menu.

### 3. Exam — `/quiz` → `src/pages/Quiz.tsx` (NEW EXAM PAGE)
The core loop — this is where "smooth" matters most. Keep (recently shipped, tested): exam-mode
auto-advance (450ms, persisted toggle), swipe navigation, keyboard shortcuts
(`src/hooks/useExamShortcuts.ts`), `ExamBottomBar` thumb-zone next button, the demo/mini-test mode,
free-tier 1-exam/day gate. Redesign: question presentation and transitions, answer feedback
(correct/incorrect micro-interactions that teach, not punish), progress + timer that inform without
stressing, study-mode vs exam-mode as clearly distinct atmospheres. Target: answering 40 questions
feels like flow, not a form.

### 4. Results — `/results` → `src/pages/Results.tsx`
Rebuilt recently (calm single-column, ScoreRing with 80% notch, context-aware single primary
action, category bars, guest save-flow, WhatsApp share, confetti on pass). Restyle to match the
new direction; preserve all behaviors — especially the guest hook (score survives signup via
sessionStorage) and the share flow.

### 5. Parcours — `/parcours` → `src/pages/ParcoursPage.tsx` + `src/components/.../ModulePath.tsx`
The "Chemin" v2 just shipped (scroll-drawn path, energy dot, mastery stars, trophy milestones,
sticky progress HUD). Keep its mechanics; harmonize its visual language (colors, node design,
typography) with the new system. Class detail (`ClassDetailPage.tsx`) and lessons (`LessonPage.tsx`)
get the full redesign treatment.

### 6. Everything else — coherent refresh
`ExamsPage` (/exams), `RevisionPage` (/revision), `CoursesPage` (/courses), `MasteryPage`
(/mastery), `ProgressPage`, `AnalyticsPage`, `StudyMaterialPage`, `Auth.tsx` (keep resume-checkout
+ guest-results redirects!), `Onboarding.tsx` (keep goal/track selection feeding
`user_profile.goal_type`), `SettingsPage`, `SubscriptionSuccess`, `NotFound` (make it charming),
Header + navigation shell, `SubscriptionGate` modal. Legal + `src/pages/seo/*`: new shell only.

## Do-not-break inventory (behavioral contract)

- Guest mini-test funnel: hero → `/quiz?mode=demo&mini=1` → Results guest hook → signup →
  back to `/results` with corrections unlocked.
- Resume-checkout after signup (`src/lib/checkout.ts`, `useResumeCheckout`).
- Free-tier limits: 1 mock exam/day, first Parcours class only; contextual paywall pitches per
  `context` prop; exam-date countdown chip in the gate.
- Post-quiz conversion nudge for free users; `user_profile.exam_date` persistence.
- All Supabase queries, TanStack Query keys, auth/session handling, analytics (Clarity).
- Routing paths and lazy-loading structure (SEO + shared links depend on the URLs).

## Process

**Phase 0 — Immersion.** Run the dev server (`npm run dev` via the launch config / preview tools),
screenshot every page above at 375px and desktop, light + dark. Read the key files. Produce a short
current-state critique: what feels slow, flat, confusing, or joyless, page by page.

**Phase 1 — Direction (CHECKPOINT — get my approval before mass implementation).** Propose 2–3
named art directions (e.g. "République Vivante", "Calm Coach", …) — each with palette evolution,
type treatment, motion language, and one **fully redesigned landing hero + one dashboard mockup**
(real code or HTML artifact) so I can feel the difference. Recommend one. Wait for my pick.

**Phase 2 — System.** Implement the chosen direction in `src/index.css` + `tailwind.config.ts`
(same variable names, new values), update shared shell (Header, nav, buttons, cards, gate modal),
establish the motion primitives.

**Phase 3 — Pages.** Rebuild in the order above. After each page: `npx tsc --noEmit` +
`npm run build` must pass; screenshot mobile + desktop + dark + AR/RTL; commit with a clear
message. Add i18n keys as you go — never leave a language behind.

**Phase 4 — Sweep & polish.** Cross-page consistency pass (spacing, radii, motion durations),
empty/loading/error states everywhere, reduced-motion audit, contrast audit, bundle check
(no route regressing past its current chunk size), update `STATUS.md` with what shipped.

## Acceptance criteria

- `npx tsc --noEmit` and `npm run build` pass; no console errors on any redesigned page.
- Every page verified via browser screenshots: 375px, desktop, dark mode, Arabic RTL.
- All new strings translated in every LanguageContext language; zero hardcoded text.
- All behaviors in the do-not-break inventory demonstrably still work (walk the guest mini-test →
  results → signup path end-to-end in the browser and show it).
- Reduced-motion honored; touch targets ≥ 48px; AA contrast both themes.
- The three flagship pages (landing, /learn, /quiz) are unmistakably transformed — if a
  before/after screenshot doesn't make someone say "c'est une nouvelle app", go further.
