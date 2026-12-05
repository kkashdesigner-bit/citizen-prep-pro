# GoCivique — Deep-Scan Gap Report

> Produced by applying the `/deep-scan` 8-pass methodology to the whole project
> (code + docs + schema + edge functions). "Complete" here = *a new contributor
> can understand the system and ship safely without tribal knowledge, and the
> revenue + trust path is sound.*

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
DEEP SCAN REPORT: GoCivique (citizen-prep-pro)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Artifact type:    Production SaaS (React SPA + Supabase + Stripe)
GAPS: 🔴 CRITICAL 4 · 🟠 HIGH 7 · 🟡 MEDIUM 8 · 🔵 LOW (rolled into audits)
EVIDENCE TRUST: medium-high (code read directly; live DB counts captured
  mid-session but Supabase MCP disconnected at write time → marked ⚠ verify)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

## 🔴 CRITICAL

- **GAP-01 — Stripe webhook never verified end-to-end.** Only ~2 of the "paid"
  accounts have a real Stripe subscription id; the auto-upgrade path is barely
  exercised. *Root cause:* no live test purchase since Feb 2026. *Affects:* silent
  lost revenue if a real payer isn't upgraded. *Fix:* one live test card purchase;
  confirm `STRIPE_WEBHOOK_SECRET` set in Supabase function secrets and
  `checkout.session.completed` registered in Stripe. (Owner action.)
- **GAP-02 — `/success` self-marks the account paid client-side**, without
  verifying payment. *Affects:* anyone can self-upgrade to paid. *Fix:* trust the
  webhook only; remove the client-side upgrade once GAP-01 is confirmed.
- **GAP-03 — Documentation contradicts reality** (language count 6-vs-7, lifetime
  €99-vs-€30, dark-vs-light default, exam 20-vs-40 Q, 10-vs-24 tables). *Root
  cause:* 10 un-reconciled docs, no canonical-source rule. *Affects:* every new
  contributor (human/AI) acts on wrong facts. *Fix:* this knowledge base is the
  fix; keep it canonical, let the stale docs be dated snapshots.
- **GAP-04 — Dashboard is 18 modules / 10+ competing CTAs** with fake/hardcoded
  elements (journey timeline hardcoded statuses, `NextActionCard` hardcoded French
  violating i18n, `referralCount={0}`, leaderboard names sliced to 3 chars). *Root
  cause:* features bolted on without re-homing. *Affects:* the free→paid conversion
  break. *Fix:* the `03-NEW-WORKFLOW.md` first epic (ex `DASHBOARD-REDESIGN-PLAN.md`).

## 🟠 HIGH

- **GAP-05 — `profiles` and `user_profile` are duplicate/overlapping tables.** Tidy into one; risk of drift between `profiles.display_name` and `user_profile.first_name`.
- **GAP-06 — `questions33` (1,956 rows) is an orphan table** no code references; RLS on, no policy. Confirm + drop.
- **GAP-07 — Leaked-password protection OFF** in Supabase Auth (advisor WARN). One toggle. Also review GoTrue-level auth rate limits (app-level login gate is DB-enforced but a direct GoTrue call bypasses the app).
- **GAP-08 — No product-analytics funnel.** Only Microsoft Clarity (session replay). Can't measure where conversion breaks or whether fixes work. *Fix:* `track()` util → `events` table (redesign Phase 0).
- **GAP-09 — `useDashboardStats` mounts 3× on `/learn`** (page + sidebar + tabs) = 3 duplicate query sets. Lift to one React-Query cache / provider.
- **GAP-10 — Fake/unsubstantiated rating schema** (`4.8` / `412 reviews`, `4,9/5`, "+2000 users/week") in `Index.tsx` / `SEOHead.tsx` / hero. Google penalty + trust risk; unverifiable AggregateRating is a structured-data violation. Decide: real data or remove.
- **GAP-11 — Generated Supabase types are stale** → ~10 pre-existing TS errors (RPC names like `get_leaderboard`/`update_elo_rating` not in the typed union; `question_reviews` shape). Run `supabase gen types` and commit.

## 🟡 MEDIUM

- **GAP-12 — `create-direct-charge` edge function is dead but privileged.** Delete (Stripe Connect not planned).
- **GAP-13 — `<html lang>`/`dir` not updated on language switch** → RTL Arabic renders LTR; screen-reader/crawler language wrong.
- **GAP-14 — Unused risky deps**: `xlsx` (high-sev, no patch) and `@anthropic-ai/sdk` imported nowhere. `npm uninstall` both. Run `npm audit fix` (incl. react-router advisory).
- **GAP-15 — `SECURITY-AUDIT.md` committed to a PUBLIC repo** — it enumerates the attack surface and mitigations. Consider moving security specifics to a private location (the new `skills-collection` or a private notes repo).
- **GAP-16 — Dynamic date bug in legal docs** (`Terms.tsx`/`Privacy.tsx` use `new Date()` → "last updated" always today). CNIL/compliance + trust. Hardcode the real date. *(may already be addressed — re-verify on current branch.)*
- **GAP-17 — No `mentions légales` page** (LCEN Art. 6-III-1 legal requirement for FR commercial sites).
- **GAP-18 — Readiness/progress formula disagrees between surfaces** (sidebar % vs readiness card use different math). Unify in one `useReadiness()` hook.
- **GAP-19 — SEO: many March-audit criticals were CSR-era** and are now addressed by the Next.js companion repo + Vercel prerender. Re-audit against the *current* two-repo setup before acting on `ACTION-PLAN.md` (several items are stale/done).

## Recurring-gap checklist (deep-scan "Oasis patterns")

| Pattern | Status in GoCivique |
|---|---|
| PAY — webhook signature validation | ✅ correct (`stripe-webhook`) — but end-to-end unverified (GAP-01) |
| PAY — price/amount from request body | ✅ hardened: tier mapping, not body amount |
| API — CORS `*` with creds | ✅ fixed → strict allowlist (June audit) |
| API — rate limiting on public endpoints | ✅ added (`rate_limits`, `consume_rate_limit`) |
| API — stack traces in responses | ✅ generic messages; details to logs |
| AUTH — cron/admin endpoints public | ✅ fixed → service-role / admin only |
| DATA — sequential integer ids (DSGVO) | ⚠ `questions.id` integer (not PII — low risk); `profiles` use UUID ✅ |
| DATA — PII in logs | ⚠ not audited this pass — check edge-function logs |
| Client trusts payment state | 🔴 `/success` self-upgrade (GAP-02) |

## Root causes (not symptoms)

1. **No canonical-source discipline** → doc drift (GAP-03) and formula drift (GAP-18).
2. **Features added, never re-homed** → dashboard sprawl (GAP-04), duplicate tables (GAP-05), orphan table (GAP-06).
3. **Revenue path shipped but never exercised** → GAP-01/02 (the single highest-value fix).
4. **No measurement layer** → can't close the loop on any conversion fix (GAP-08).

## Confidence: ~75%

Code and docs read directly (high confidence). Live DB figures captured earlier
but not re-verified at write time (Supabase MCP down) — treat row counts and
"is X still true in prod" as ⚠ verify. Stripe/Vercel runtime state not re-checked
this pass.
</content>
