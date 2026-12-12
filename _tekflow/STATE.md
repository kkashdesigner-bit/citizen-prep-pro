# GoCivique: master state

Kept by the 🧭 Master. Created 2026-12-12 by Tekflow. Update after every sweep, brief and release. Each line ends with its freshness in brackets.

**Current mode:** B (cards; the owner says yes to each brief). Other modes: [Auto] <task> (never stops: questions parked) · Auto stopped (nothing new without the owner's go).

**🔒 RELEASE HOLD (owner, 2026-12-12):** nothing is pushed, merged to a pushed branch, or made live until the Tekflow system is fully functional (4 local commits pushed + sessions running). Launch blocker: GitHub 403 on `kkashdesigner-bit/citizen-prep-pro`. Full queued backlog: `_tekflow/BACKLOG.md`.

## Live and public
- Live: https://gocivique.fr from `origin/main` (Vercel hosting · Cloudflare DNS). ⚠ push to origin blocked by GitHub 403 at setup — reconnect before any release. [2026-12-12]
- Public repos: `kkashdesigner-bit/citizen-prep-pro` (this app) + `Braco3326/citizen-prep-pro-next` (public/SEO, on hold), both public; `Braco3326/skills-collection` is private. [2026-12-12]

## ON HOLD (owner)
- citizen-prep-pro-next — the separate public/SEO (Next.js) repo; gets its own session later

## Per area
### 🧠 GoBrain [Technique Brain]
- Architecture + data model mapped in `knowledge-base/01-MASTER-BRIEF.md`; deep-scan gap report = 4 critical / 7 high / 8 medium (`knowledge-base/02-DEEP-SCAN-GAPS.md`). [2026-12-12]

### 🎨 GoCreative [Creative Brain]
- Glassmorphism design system + dead-end/error fixes landed on branch `claude/gocivique-design-ux-review-y7qkau`; next big epic = dashboard redesign 18→≤6 modules (`DASHBOARD-REDESIGN-PLAN.md`). [2026-12-12]

### 🧪 GoLab [Lab]
- Installed: `skills-collection` (80 skills, private repo) + `deep-scan` + `tekflow`; 7 of 8 tekflow-recommended skills not yet installed in-project (superpowers, expert-council, humanizer, impeccable, dataviz, svg-animation, micro-interaction). [2026-12-12]

### 🏗️ GoBuilder [App]
- React 18 + Vite + TS, 261 code files; tsc + `vite build` + 22 vitest all pass; vendor chunks split (entry 797→422 KB) this session. [2026-12-12]

### 🗄️ GoData [Data]
- Supabase `jblhxpzqbbarpqstcbvq`: 24 tables, 10 edge functions; advisor-fix migration applied (search_path, FK indexes, revoked anon RPC execute). OPEN: profiles/user_profile duplication, `questions33` orphan, stale generated types. [2026-12-12]

### 🛡️ GoSecurity [Security]
- June 2026 audit hardened all edge functions (auth, CORS, rate limits). OPEN criticals: Stripe webhook never verified end-to-end, `/success` self-upgrade, leaked-password protection off. [2026-12-12]

## Briefs in flight
| Date | To | Topic | Brief file | Status |
|---|---|---|---|---|

## Waiting on the owner
See `owner-questions.md` and `owner-questions/` (one file per day).
