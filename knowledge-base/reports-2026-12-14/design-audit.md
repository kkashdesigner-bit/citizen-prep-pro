# Design audit vs the creative compass, 2026-12-14

By 🎨 GoCreative. **Method:** code-only read of `src/` and `index.html` on branch `claude/gocivique-design-ux-review-y7qkau` (head `c58c467`). The live site (gocivique.fr) could **not** be opened: the session's network blocks the host. So nothing below is checked on the live pages or in a browser; numbers are grep counts and are « to check » against the rendered product.

Ranked by what a user notices first.

| # | Finding | Evidence | Fix | Owner |
|---|---|---|---|---|
| 1 | **Unsourced social proof** on the landing and in search results | `hero.subscribers` « + de 2000 utilisateurs par semaine » (all 7 languages, `LanguageContext.tsx:132` fr); `aggregateRating` 4.8 / 412 reviews in `src/pages/Index.tsx:48-54` and `src/components/SEOHead.tsx:144-150` | Remove the rating schema; replace the counter with a real, sourced figure or a non-numeric line (e.g. « Conforme au nouvel examen civique 2026 »). Copy from GoCreative, numbers from GoData | 🏗️ GoBuilder (code) + 🎨 GoCreative (copy) + 🗄️ GoData (real count). Backlog H6 |
| 2 | **Fake progress** on the dashboard | Journey timeline stages hardcoded (`DashboardRightSidebar.tsx`, per `DASHBOARD-REDESIGN-PLAN.md` §1) | Hide it until it reads real data; fold into H2 | 🏗️ GoBuilder; brief from 🎨 GoCreative (H2) |
| 3 | **Hardcoded French text** outside i18n | ~149 JSX text nodes in `src/pages` + `src/components` (excluding `seo/`), e.g. `ProgressPage.tsx:148,173,198,280`, `CoursesPage.tsx:212,323,528,752`, `StudyMaterialPage.tsx:25`. Arabic/English users see French on these screens | Move each to `t('key')` in all 7 languages. GoCreative writes the keys and the 7 translations; GoBuilder swaps the JSX | 🎨 GoCreative (keys) + 🏗️ GoBuilder |
| 4 | **Colours bypass tokens → dark mode and consistency break** | 729 hex values in `.tsx`; arbitrary classes `text-[#0055A4]` ×214, `bg-[#0055A4]` ×112, `border-[#0055A4]` ×78, `text-[#1A1A1A]` ×70, plus `#1B6ED6` (a second, unofficial blue) ×61; 1,284 raw palette classes (`slate-500`, `blue-600`…); only 27 `dark:` overrides. Worst files: `Onboarding.tsx` (76), `Auth.tsx` (46), `CoursesPage.tsx` (43) | Map to tokens (`primary`, `foreground`, `border`, `muted-foreground`); retire `#1B6ED6` or make it a named token (`--primary-hover`). Start with Auth + Onboarding: they are the first screens after the landing | 🏗️ GoBuilder; token map from 🎨 GoCreative |
| 5 | **Unused fonts slow the first paint** | `index.html` loads Inter, Playfair Display and JetBrains Mono; Tailwind maps sans, serif *and* mono to Inter, so the two others are downloaded for nothing | Remove the Playfair and JetBrains Mono `<link>`s | 🏗️ GoBuilder (shared file `index.html`) |
| 6 | Two parallel token sets | `--primary` (shadcn) and `--dash-*` (`--dash-text: #1A1A1A`, `--dash-card-border: #E6EAF0`) in `src/index.css` | Merge `--dash-*` into the shadcn tokens during H3 | 🎨 GoCreative (spec) + 🏗️ GoBuilder |
| 7 | Glass system half-built | Only `.glass-card` (+ `glass-distortion`) exists; the compass used to name `.glass-panel/.glass-nav/.glass-chip` | Decide the final glass set in the H3 brief; chrome only | 🎨 GoCreative (H3 brief) |
| 8 | Reduced motion partly covered | `useReducedMotion`/`motion-reduce` in 9 dashboard components + `Header`; not seen in `Quiz.tsx`, `Results.tsx` (score ring, confetti), `Onboarding.tsx` | Add reduced-motion guards to Quiz, Results, Onboarding | 🏗️ GoBuilder |

## Where the product already agrees with the compass
- « vous » everywhere: 0 real « tu » in the French block.
- 7 languages × 692 keys, same key count in every block.
- Results page and Jour J band (July) follow the honest-urgency rule.
- next-themes dark mode exists; tokens defined for light and dark.

## Not checked
- Anything visual on the live site or in a browser (contrast, 375 px layout, RTL mirroring, dark mode rendering).
- Translation quality of the 6 non-French languages.
- Emoji used as icons (my scan failed on the regex; to check).

## Top 5 for the Master
1, 2, 3, 4, 5 above. 1 and 2 are trust issues and the cheapest to fix; 3 is a rule break (i18n) users in 6 languages see; 4 blocks the dark mode and the H3 rollout; 5 is a free speed win.
