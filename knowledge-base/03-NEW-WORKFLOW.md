# GoCivique — New Development Workflow

> Organized from the consolidated knowledge base (brainstormed manually —
> `superpowers:brainstorming` isn't installed in this session). Goal: a repeatable
> way to build GoCivique that kills the root causes in `02-DEEP-SCAN-GAPS.md` —
> doc drift, un-re-homed features, an unexercised revenue path, and no measurement.

---

## 1. Principles (the non-negotiables)

1. **Reality is canonical.** Code + live DB win over any doc. Keep this
   `knowledge-base/` current; treat old docs as dated snapshots.
2. **Measure before and after.** No conversion/UX change ships without an event
   to prove it worked (GAP-08).
3. **Re-home, don't pile on.** New feature → decide its one home; delete the old
   surface. No feature gets 5 entry points again (GAP-04).
4. **Gate at peak motivation, not ambiently.** Fewer, better-timed upsells.
5. **Every string in 7 languages; lucide icons only; brand `#0055A4`/`#EF4135`;
   light+dark; WCAG AA; `prefers-reduced-motion`; responsive 375/768/1024/1440.**
6. **Never** auto-move money, touch the Stripe webhook secret, hard-delete data,
   or reintroduce build-time headless Chrome.

---

## 2. Branching & release

- One branch per unit of work: `claude/<area>-<short-desc>`. (Current design work:
  `claude/gocivique-design-ux-review-y7qkau`.)
- Commits authored `Claude <noreply@anthropic.com>` (verified-commit hook).
- `main` auto-deploys to Vercel — so `main` stays shippable; merge only green work
  (tsc + `vite build` + 22 vitest pass).
- Public/SEO pages → the `citizen-prep-pro-next` repo, **not** here.
- ⚠ GitHub access to `kkashdesigner-bit/citizen-prep-pro` was 403 at write time —
  reconnect the Claude GitHub App before expecting pushes to land.

## 3. The "team" model (agents + skills)

Two reusable asset sets now exist; use them deliberately:

- **`.agent/skills/`** (in-repo, 7 specialists: frontend, database, localization,
  curriculum, analytics, revenue, examen-civique) — read the relevant one before
  work in its domain.
- **Private `skills-collection` repo** (80 skills) — attach it to a session to make
  skills available. Most relevant to GoCivique: `glassmorphism`, `micro-interaction`,
  `gsap-web`, `svg-animation`, `accessible-animation`, `60fps-animation`,
  `page-transition-animation`, `ui-ux-pro-max`, `impeccable`, `hallmark`,
  `stop-slop`, `deep-scan`, `expert-council`, `find-skills`. (Full catalog →
  `04-SKILLS-INDEX.md`.) **Caution:** several auto-start; attach only when wanted.
- **`deep-scan`** is installed in-repo (`.claude/skills/deep-scan/`): run it before
  shipping anything complex, and to re-verify "done".

Flow per feature: *concept → design (tokens/screens) → build → words (i18n ×7) →
test → deep-scan review → ship behind a flag → measure.*

## 4. Definition of done (every feature)

- [ ] Works end-to-end, verified in a real browser (screenshot).
- [ ] All strings in 7 languages; RTL checked for Arabic.
- [ ] Light + dark; WCAG AA; reduced-motion; responsive at the 4 breakpoints.
- [ ] No new duplicate surface; old one re-homed or deleted.
- [ ] An analytics event covers the new path.
- [ ] tsc + build + tests green; `deep-scan` pass on nontrivial changes.
- [ ] `knowledge-base/` updated if a canonical fact changed.

---

## 5. Roadmap (priority order)

### Epic 0 — Revenue integrity (highest value, mostly owner) 🔴
GAP-01 live webhook test → GAP-02 remove `/success` self-upgrade → GAP-07 enable
leaked-password protection → GAP-12 delete `create-direct-charge`. Small effort,
protects every euro.

### Epic 1 — Truth & hygiene (unblocks everyone) 🟠
This knowledge base (done) → GAP-11 regenerate Supabase types → GAP-14 remove
`xlsx`/`@anthropic-ai/sdk` + `npm audit fix` → GAP-05 merge `profiles`/`user_profile`
plan → GAP-06 drop `questions33` → GAP-15 move security notes out of the public repo.

### Epic 2 — Measurement 🟠
GAP-08 `track()` util + `events` table + baseline capture (redesign Phase 0). Must
precede Epic 3 so the redesign is provable.

### Epic 3 — Dashboard & funnel redesign (the big one) 🔴
Execute `DASHBOARD-REDESIGN-PLAN.md` (now summarized here): North star —
*"Am I ready for the exam, and what's the next thing to do?"* Readiness score is the
spine. Collapse 18 modules → **≤6, one primary CTA**. Phases: IA/nav (5-item nav,
merge `/mastery`+`/analytics`→`/progress`) → dashboard rebuild (Hero ring + "Aujourd'hui"
plan + 5-theme grid) → onboarding 7→4 steps + placement "aha" quiz + exam-date
countdown → results/practice loop → fewer timed upsells → quality pass → launch behind
a flag + 14-day measure. ~15–18 dev-days. Carry forward this session's glassmorphism
system + dead-end fixes.

### Epic 4 — SEO re-audit 🟡
Re-run SEO against the **current** Vite+Next two-repo setup (GAP-19); `ACTION-PLAN.md`
and `FULL-AUDIT-REPORT.md` are March/CSR-era — several items are already solved.

---

## 6. First concrete step

Start **Epic 0 GAP-01** (owner: live Stripe test) in parallel with **Epic 2**
(measurement) so Epic 3 (redesign) lands on a measurable, revenue-safe base. The
redesign backlog is already fully specified in `DASHBOARD-REDESIGN-PLAN.md`.
</content>
