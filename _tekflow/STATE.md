# GoCivique: master state

Kept by the 🧭 Master. Created 2026-12-12 by Tekflow. Update after every sweep, brief and release. Each line ends with its freshness in brackets.

**🧭 Master:** the cloud session `session_01RMBvbxbcPS867LMgdx7VqE` (owner: « keep the master », 2026-12-14). Tekflow runs as installed, no adaptation (`rulings/2026-12-14.md`). Background and numbers: `handoffs/2026-12-14-master.md`. [2026-12-14]

**Current mode:** B (cards; the owner says yes to each brief). Other modes: [Auto] <task> (never stops: questions parked) · Auto stopped (nothing new without the owner's go).

**🔒 RELEASE HOLD (owner, 2026-12-12):** nothing merged to `main` or made live until Tekflow is fully functional. Pushes to the dev branch are allowed. "Fully functional" now means: role sessions started from their start prompts and each one has received a Master message through the channel in § Messaging. GitHub access works (the 2026-12-12 403 is gone). [2026-12-14]

## Live and public
- Live: https://gocivique.fr from `origin/main`, last changed **2026-07-07** (`2fb16a3`). Vercel hosting · Cloudflare DNS. Nothing has shipped to the live app since. [2026-12-14]
- Live database changed 2026-12-13 with the owner's go: announcements table + `publish_announcement()`, owner granted admin, one "What's New" sent to all 185 users. Frontend for it not deployed (the live site shows a trophy icon instead of the megaphone; no crash). [2026-12-13]
- Dev branch: `claude/gocivique-design-ux-review-y7qkau`, ~30 commits ahead of `main`, all pushed. [2026-12-14]
- Repos: `kkashdesigner-bit/citizen-prep-pro` (this app) + `Braco3326/citizen-prep-pro-next` (public/SEO, on hold; live status unknown, see Q3); `Braco3326/skills-collection` is private. [2026-12-14]

## Usage (live data)
- 185 accounts · ~6 real paying customers (4 lifetime + 2 premium) · 3 real Stripe subscriptions out of 20 Stripe customers. [2026-12-13]
- Practising users by month: Mar 47 · Jun 45 · Jul 10 · Aug 2 · Sep 1 · Oct–Nov 0 · Dec 4. Signups: Mar 68 · Jun 46 · Jul 7 · Aug 1 · then ~0. [2026-12-14]

## Messaging (decided by the 🧭 Master, 2026-12-14, tested)
Tekflow's protocol (§ 8: full text, recipient's title and id, what you want back) needs a channel; this cloud has no live peer messaging, so the Master uses these, all tested on 2026-12-14:
- **Start a session:** `create_session` with the role's start prompt (`start-prompts/0N-*.md`, text below the line) as its prompt and its emoji title. Owner's yes per start (INSTALL step 5). Write the id in `sessions.json` → `ccdId`.
- **Master → session:** `create_trigger` with `persistent_session_id` = the role's id and `run_once_at` = one minute from now (UTC). It is delivered **into the existing session**, which wakes and works (test: trigger `trig_011FKVDoxHKGEvefk7MVvLXo`, run SUCCEEDED in the target session). **Never `fire_trigger`:** it starts a new, separate session instead (test: `trig_01QJCyXNdr6WQFZCPYqmFnpi`).
- **Session → Master:** the session's report: its post-turn summary (status, what it did, what it needs) plus its commits and control-file updates. The Master reads it with `get_session` / `list_sessions`. Sessions do not create triggers to reply: a tested session refused, correctly, because a Master message grants local work only (rule 2).
- **No waiting:** after sending, the Master sets `send_later` (about 10–20 min) to wake itself and read the report; it never polls in a loop.
- **The owner sees it** on claude.ai/code: each session's badge goes working → done / waiting on you, with its one-line summary.
- Limits: delivery takes 1–2 min (the scheduler checks each minute); each wake costs a session turn.
- The sweep can't read cloud session transcripts (« not linked »); the Master reads reports with `get_session` instead.
- **Proven end to end, 2026-12-14 21:24:** six « first message » triggers delivered into the six role sessions (all SUCCEEDED, same session ids); each session ran a turn 4–10 s after its delivery and is idle with nothing queued. The Master sees summaries, not transcripts: the « Received: » line itself is visible to the owner in each session on claude.ai/code.

## Sessions running (started 2026-12-14 21:19, ids in `sessions.json`)
**22:03:** all six finished their first task. Unpushed work held in-session: GoBrain 536a757, GoLab e19b271, GoData 16dc225, GoSecurity 179f33e (none on GitHub at 22:03). Only the owner can push (« push » in that session's chat, rule 1). A new Master with `send_message` is planned: `handoffs/2026-12-14-master-takeover.md`.
| Session | Model | First look | Waiting for |
|---|---|---|---|
| 🧠 GoBrain | Opus | done | owner's go to draft rulings; Master to confirm knowledge-base edit scope and the Supabase tools |
| 🎨 GoCreative | Opus | done | owner's go to finish `creative-compass.md` and write its audit; Master to answer 3 questions |
| 🧪 GoLab | Sonnet | done | owner's go to catalogue the 22 skills in `lab/SKILLS-CATALOG.md` |
| 🏗️ GoBuilder | Sonnet | done | owner's yes to `npm install`, then tests, lint, build (baseline) |
| 🗄️ GoData | Sonnet | done | owner's go to review the baseline + announcements migrations, then auth on 7 edge functions |
| 🛡️ GoSecurity | Opus | done | owner's go for the read-only security baseline; owner to rotate the 21st.dev key (repo is public) |
First looks + first messages cost ≈ $5.0 in total. [2026-12-14]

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
| 2026-12-14 | 🧠 GoBrain | draft rulings (knowledge-base corrections proposed, not edited) | trigger `trig_01XyyJh1cQUEbZGWnNpPqZUo` | done 21:43: RULINGS.md committed in-session (536a757), not pushed |
| 2026-12-14 | 🎨 GoCreative | finish creative-compass.md + design audit; 3 questions in report | trigger `trig_017ZJ2F1uc2MBC2GpX1Tcitx` | finished 21:40, report ready to review (no commit reported) |
| 2026-12-14 | 🧪 GoLab | catalogue the 22 skills in lab/SKILLS-CATALOG.md | trigger `trig_01Fy2G36yPRbbWY1uMN6AMev` | done 21:43: catalogue committed in-session (e19b271), not pushed |
| 2026-12-14 | 🏗️ GoBuilder | baseline: npm ci, test, lint, tsc, build (no code change) | trigger `trig_0133Gj82BUiHzFk2miDXo3hB` | done 21:40: 28/28 tests, tsc + build pass, lint 109 errors / 38 warnings (same as the Master's run); no changes |
| 2026-12-14 | 🗄️ GoData | review baseline + announcements migrations, auth in 7 edge functions | trigger `trig_012ZBuRY2FDUFUX3mwPKrqHf` | done 21:41: 2 reports in _tekflow/reports/data/ committed in-session (16dc225), not pushed; push needs GoSecurity's GO |
| 2026-12-14 | 🛡️ GoSecurity | read-only security baseline | trigger `trig_01S9womgFnGAkr1VqATD9SN4` | done 21:41: baseline report committed in-session on security/baseline-2026-12-14 (179f33e), not pushed |
| 2026-12-13 | GoBuilder + GoData | "What's New" broadcast | `handoffs/whats-new-broadcast.md` | DB part live; frontend waits for the release hold to lift |

## Waiting on the owner
See `owner-questions/2026-12-14.md` (Q1–Q4) and `owner-questions/` (one file per day).
