# GoCivique — Knowledge Base

> **One place for everything about GoCivique.** This folder consolidates every
> scattered doc (`AGENTS.md`, `STATUS.md`, `design.md`, `.agent/knowledge/*`,
> the four audits) **plus the live code, Supabase schema, and edge functions**
> into a single reconciled source of truth — the foundation for a new, cleaner
> development workflow.
>
> Built 2026-12-05 via a `/deep-scan` pass over the whole project.

## Why this exists

The project's knowledge was spread across 10+ documents that **contradict each
other and the running code** (language count, pricing, default theme, exam
length, table count). New contributors (human or AI) couldn't tell what was
true. This knowledge base fixes that: it states the **canonical** value for
every disputed fact and marks which legacy docs are stale.

## Contents

| File | What it is |
|---|---|
| [`01-MASTER-BRIEF.md`](01-MASTER-BRIEF.md) | The consolidated truth: product, users, stack, data model, features, business model, flows, deployment. Start here. |
| [`02-DEEP-SCAN-GAPS.md`](02-DEEP-SCAN-GAPS.md) | The gap report — doc-vs-code contradictions, open risks, recurring-gap checklist, prioritized. |
| [`03-NEW-WORKFLOW.md`](03-NEW-WORKFLOW.md) | Proposed new development workflow (branching, the agent "team", deep-scan discipline, the dashboard-redesign backlog as the first epic). |
| `04-SKILLS-INDEX.md` | Catalog of all 80 skills in the private `skills-collection` repo (added in a follow-up pass). |

## Canonical-source policy

When documents disagree, trust in this order:

1. **The running code + live Supabase schema** (highest — reality wins).
2. **This knowledge base** (reconciled from reality).
3. **`design.md`** (most recent hand-maintained reference; still has some stale facts — see gap report).
4. **`STATUS.md`** (newest work log; canonical for *recent* changes like pricing).
5. Everything else (`AGENTS.md`, `.agent/knowledge/*`, the audits) — **dated snapshots**, useful for history, not for current truth.

## Status / provenance

- Generated from a read of the full repo on branch `claude/gocivique-design-ux-review-y7qkau`.
- Live Supabase table/row counts captured via MCP earlier in the session; **live DB re-verification was pending** at write time (Supabase MCP had disconnected) — figures flagged `⚠ verify` in the brief.
- This KB is committed to the repo locally; it pushes once GitHub access to `kkashdesigner-bit/citizen-prep-pro` is reconnected (it was 403 at write time).
</content>
