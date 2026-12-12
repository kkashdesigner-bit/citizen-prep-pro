# GoCivique — Knowledge Base

One place for everything about GoCivique. This folder gathers every scattered doc (`AGENTS.md`, `STATUS.md`, `design.md`, `.agent/knowledge/*`, the four audits) and the live code, Supabase schema, and edge functions into one reconciled source of truth. It gives the cleaner development workflow its foundation.

Built on 2026-12-05 from a `deep-scan` pass over the whole project.

## Why this exists

The project's knowledge sat across more than ten documents that contradicted each other and the running code: language count, pricing, default theme, exam length, table count. New contributors, human or AI, could not tell what was true. This knowledge base states the canonical value for every disputed fact and flags which legacy docs are stale.

## Contents

| File | What it is |
|---|---|
| [`01-MASTER-BRIEF.md`](01-MASTER-BRIEF.md) | The consolidated truth: product, users, stack, data model, features, business model, flows, deployment. Start here. |
| [`02-DEEP-SCAN-GAPS.md`](02-DEEP-SCAN-GAPS.md) | The gap report: doc-vs-code contradictions, open risks, recurring-gap checklist, prioritized. |
| [`03-NEW-WORKFLOW.md`](03-NEW-WORKFLOW.md) | Proposed development workflow (branching, the agent team, deep-scan discipline, the dashboard redesign as the first epic). |
| [`04-SKILLS-INDEX.md`](04-SKILLS-INDEX.md) | Catalog of all 80 skills in the private `skills-collection` repo (added in a follow-up pass). |
| [`05-LIVE-DEEP-SCAN-2026-12-12.md`](05-LIVE-DEEP-SCAN-2026-12-12.md) | Live read of prod (DB, edge functions, site) on 2026-12-12, confidence-graded. |

## Canonical-source policy

When documents disagree, trust in this order:

1. The running code and live Supabase schema. Reality wins.
2. This knowledge base, reconciled from reality.
3. `design.md`, the most recent hand-maintained reference. It still holds some stale facts; see the gap report.
4. `STATUS.md`, the newest work log. Canonical for recent changes such as pricing.
5. Everything else (`AGENTS.md`, `.agent/knowledge/*`, the audits). These are dated snapshots, useful for history, not for current truth.

## Status and provenance

- Generated from a read of the full repo on branch `claude/gocivique-design-ux-review-y7qkau`.
- Live Supabase table and row counts came through MCP earlier in the session. Live-DB re-verification was pending at write time because Supabase MCP had disconnected, so the brief flags those figures with `⚠ verify`. The 2026-12-12 live scan (`05`) later confirmed the schema directly.
- The knowledge base is committed to the repo and pushes to `kkashdesigner-bit/citizen-prep-pro` on the working branch.
