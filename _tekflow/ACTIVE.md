# What is current (read this before any work)

Kept by the 🧭 Master. Last update: 2026-12-12. Anything not listed here is archived (`_ARCHIVE/ARCHIVE-INDEX.md`) or not project work. Rules: `_ARCHIVE/README.md`.

## LIVE
| What | Branch (origin) | Head | Ledger row |
|---|---|---|---|
| https://gocivique.fr | `origin/main` | unverified (GitHub 403 at setup) | — |

## ACTIVE (current goal: Epic 0 revenue integrity — verify Stripe webhook — then Epic 3 dashboard/funnel redesign; see knowledge-base/03-NEW-WORKFLOW.md)
| What | Owner | Branch / place | Worktree |
|---|---|---|---|
| the React/Vite app in src/ (pages, components, hooks, lib) | 🏗️ GoBuilder [App] | `src` | — |
| Supabase: schema, RLS, migrations, edge functions, auth, Stripe functions | 🗄️ GoData [Data] | `supabase`, `src/integrations/supabase` | — |

## QUEUED (all past demands, awaiting session launch — `_tekflow/BACKLOG.md`)
🔒 RELEASE HOLD: nothing pushed or made live until Tekflow is fully functional (owner, 2026-12-12). Launch blocked by GitHub 403; reconnect → push → launch all sessions.
- Critical: verify Stripe webhook (C1), remove /success self-upgrade (C2), leaked-password protection (C3).
- High: live-site full scan (H1), dashboard/funnel redesign (H2), design-system rollout (H3), analytics funnel (H4).
- Full list by owner + priority: `_tekflow/BACKLOG.md`.

## PARKED (stopped, meant to come back)
| What | Branch / place | Why parked | What restarts it |
|---|---|---|---|

## ON HOLD (owner's word; no work, no reminders)
- citizen-prep-pro-next — the separate public/SEO (Next.js) repo; gets its own session later

## NOT project work (leave alone)
node_modules/, dist/, .claude/skills/ (tooling), _inbox/ (unsorted), design-system/ (generated), .agent/ (legacy notes). Never open or edit private-data/ or any .env* file.
