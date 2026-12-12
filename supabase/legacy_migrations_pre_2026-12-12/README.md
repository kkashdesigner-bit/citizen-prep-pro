# Legacy migrations (pre-2026-12-12) — HISTORY ONLY, DO NOT APPLY

These 22 files were the repo's migration chain **before** the 2026-12-12 re-baseline.
They had drifted badly from production: prod (managed via Lovable/dashboard) was ~56
migrations ahead and these files could not rebuild it. A few were never applied as written.

The current source of truth is the single baseline:
`supabase/migrations/20261212150000_baseline_prod_schema_snapshot.sql`
(a faithful snapshot of the live `public` schema captured by catalog introspection).

Kept here only for historical reference. Do not run them. From 2026-12-12 forward,
schema changes are made as new tracked migrations against the baseline — not in Lovable.
