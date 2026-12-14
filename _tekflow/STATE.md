# GoCivique: master state

Kept by the 🧭 Master. Created 2026-12-12 by Tekflow. Update after every sweep, brief and release. Each line ends with its freshness in brackets.

**➡️ New Master: read `handoffs/2026-12-14-master.md` first.** Tekflow moved from a cloud session to the owner's computer (local mode) on 2026-12-14. [2026-12-14]

**Current mode:** B (cards; the owner says yes to each brief). Other modes: [Auto] <task> (never stops: questions parked) · Auto stopped (nothing new without the owner's go).

**🔒 RELEASE HOLD (owner, 2026-12-12):** nothing merged to `main` or made live until Tekflow is fully functional. Pushes to the dev branch are allowed. "Fully functional" now means: local sessions open and the first roll call passes (`LOCAL-SETUP.md` part D). GitHub access works (the 2026-12-12 403 is gone). [2026-12-14]

## Live and public
- Live: https://gocivique.fr from `origin/main`, last changed **2026-07-07** (`2fb16a3`). Vercel hosting · Cloudflare DNS. Nothing has shipped to the live app since. [2026-12-14]
- Live database changed 2026-12-13 with the owner's go: announcements table + `publish_announcement()`, owner granted admin, one "What's New" sent to all 185 users. Frontend for it not deployed (the live site shows a trophy icon instead of the megaphone; no crash). [2026-12-13]
- Dev branch: `claude/gocivique-design-ux-review-y7qkau`, ~30 commits ahead of `main`, all pushed. [2026-12-14]
- Repos: `kkashdesigner-bit/citizen-prep-pro` (this app) + `Braco3326/citizen-prep-pro-next` (public/SEO, on hold; live status unknown, see Q3); `Braco3326/skills-collection` is private. [2026-12-14]

## Usage (live data)
- 185 accounts · ~6 real paying customers (4 lifetime + 2 premium) · 3 real Stripe subscriptions out of 20 Stripe customers. [2026-12-13]
- Practising users by month: Mar 47 · Jun 45 · Jul 10 · Aug 2 · Sep 1 · Oct–Nov 0 · Dec 4. Signups: Mar 68 · Jun 46 · Jul 7 · Aug 1 · then ~0. [2026-12-14]

## ON HOLD (owner)
- citizen-prep-pro-next — the separate public/SEO (Next.js) repo; gets its own session later

## Per area
### 🧠 GoBrain [Technique Brain]
- Architecture + data model in `knowledge-base/01-MASTER-BRIEF.md`; gap report `knowledge-base/02-DEEP-SCAN-GAPS.md`; full diagnostic `knowledge-base/06-FULL-DIAGNOSTIC-2026-12-13.md`. Next: v2 design (brainstorm in progress, waits on Q1). [2026-12-14]

### 🎨 GoCreative [Creative Brain]
- Glassmorphism design system + dead-end/error fixes on the dev branch; next big epic = dashboard redesign 18→≤6 modules (`DASHBOARD-REDESIGN-PLAN.md`). [2026-12-12]

### 🧪 GoLab [Lab]
- In `.claude/skills/`: superpowers (15 skills), expert-council, humanizer, impeccable, micro-interaction, stop-slop, deep-scan, tekflow. Not yet in-project: dataviz, svg-animation. [2026-12-14]

### 🏗️ GoBuilder [App]
- React 18 + Vite + TS; typecheck clean, 28/28 tests, build OK (one >500 KB chunk warning); 7-language i18n complete (692 keys each). Lint: 109 errors, mostly `any` types; 7 hook-dependency warnings worth a look (Quiz, Auth). npm only, Lovable removed. [2026-12-13]

### 🗄️ GoData [Data]
- Supabase `jblhxpzqbbarpqstcbvq`, 25 tables. Repo migrations re-baselined to match production (2026-12-12). OPEN: `profiles` (185) / `user_profile` (173) duplication, orphan `questions33` (1,956 rows), 3 minor performance notes on `announcements`. [2026-12-13]

### 🛡️ GoSecurity [Security]
- Closed: subscription self-upgrade (column grants + `/success` no longer writes the tier). No secrets in git history **except the 21st.dev key in `.mcp.json`** (on `main` since 2026-06-12; rotate, see Q2). OPEN: Stripe webhook never verified end-to-end (C1), leaked-password protection off (C3). Security headers written on the branch, not deployed. [2026-12-14]

## Briefs in flight
| Date | To | Topic | Brief file | Status |
|---|---|---|---|---|
| 2026-12-13 | GoBuilder + GoData | "What's New" broadcast | `handoffs/whats-new-broadcast.md` | DB part live; frontend waits for the release hold to lift |

## Waiting on the owner
See `owner-questions/2026-12-14.md` (Q1–Q4) and `owner-questions/` (one file per day).
