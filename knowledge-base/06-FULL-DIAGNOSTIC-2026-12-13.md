# Full diagnostic — GoCivique project + Tekflow system

**Date:** 2026-12-13 · **Type:** read-only health scan (nothing changed, nothing pushed, nothing deployed) · **Branch scanned:** `claude/gocivique-design-ux-review-y7qkau` (27 commits ahead of `main`, working tree clean)

> Plain-language summary for the owner. Every item says what it is, the evidence, and what to do. Nothing here was fixed — this is the list to work from when you come back. The release hold is intact.

---

## The one-line verdict

**The project is healthy.** Code compiles, all tests pass, the app builds, translations are complete in all 7 languages, and no secrets are exposed. There are **no broken or crashing bugs**. What's left is a short list of hardening and cleanup items, plus three things that only appear once the branch is deployed (which is on hold).

A note on the skill you asked for: `/diagnosing-superpowers` is a narrow tool that reads one broken session's logs to explain why it misbehaved — it does not look at project code or find bugs. So I ran the thing that actually gives you "errors to fix": a full read-only health scan of the code, the live database, and the Tekflow system. That's what's below.

---

## ✅ Healthy — no action needed (the reassuring part)

| Check | Result | Evidence |
|---|---|---|
| TypeScript compile | **0 errors** | `tsc --noEmit` exit 0 |
| Automated tests | **28 / 28 pass** | `vitest run`, 5 files |
| Production build | **Succeeds** (7.1s) | `vite build` exit 0 |
| Translations (7 languages) | **Perfect — 692 keys each, nothing missing** | key-parity diff: fr/en/ar/es/pt/zh/tr all 692, 0 missing, 0 extra |
| Secrets in code | **None** — working tree + full git history clean | no `.env` ever committed; only the public anon key (by design) and a README placeholder |
| Your subscription self-upgrade hole | **Closed** | `authenticated` can only update 10 safe profile columns; `subscription_tier`/`is_subscribed`/`stripe_customer_id` are not writable from the browser |
| `/success` self-upgrade (old "C2" worry) | **Already fixed** | `SubscriptionSuccess.tsx:21-24` — client no longer writes tier; webhook is source of truth |
| notifications / daily_questions insert hole (old gotcha) | **Not present** — stale note in STATUS.md | `notifications` has only read-own + update-own policies, no client INSERT |
| Your own account premium | **Intact** — `lifetime`, subscribed | confirmed live twice; the sign-out/in fixed a display blip, not a data loss |
| Tekflow system docs | **Coherent, no contradictions** | all core docs present; parallel-vs-sequential rule cleanly resolved in WORKFLOW.md:27 |

---

## 🔴 Priority — revenue integrity (decide/do first)

### R1 — Stripe webhook still not verified end-to-end  *(longstanding "C1")*
**What:** The automatic "paid → account upgraded" path has barely been exercised (only a couple of real Stripe subscriptions exist). If the webhook isn't firing correctly, a real customer could pay and not get upgraded.
**Why it matters:** This is the single most important open item. Everything else is secondary to "money in → access granted."
**What to do:** One real test purchase end-to-end, and confirm `STRIPE_WEBHOOK_SECRET` is set in Supabase Edge Function secrets and the `checkout.session.completed` endpoint is registered in Stripe. *(I can't run a live purchase from here — this needs you or a test card.)*

### R3 — Leaked-password protection is OFF  *(longstanding "C3")*
**What:** Supabase can block passwords known to be compromised (HaveIBeenPwned). It's currently disabled.
**What to do:** One toggle in Supabase → Auth → Password settings. Two-minute fix, real security gain.

> Note: the old "C2" (self-upgrade on the success page) is **done** — see the healthy table. Your critical list is really two items now, not three.

---

## 🟡 Should fix — real but not urgent

### M1 — Two overlapping profile tables
`profiles` (185 rows) and `user_profile` (173 rows) both exist and both hold user data. This is a data-model smell: it invites drift (one updated, the other not) and confusion about which is canonical.
**What to do:** Decide the canonical table, migrate any unique columns off the other, then drop it. This is GoData's job and needs care (test on a branch/copy first) — not a blind drop.

### M2 — Orphan table `questions33` (1,956 rows)
A second questions table sits next to the real `questions` (7,232 rows). RLS is on but it has no policies, so clients can't read it — it looks like a leftover backup/import staging table.
**What to do:** Confirm nothing references it (code + functions), then drop it. Don't drop before confirming.

### M3 — 7 React hook dependency warnings
Mostly intentional run-once effects, but a few in `Quiz.tsx` (missing `rawMode` at line 87, `isRetake` at line 148) and `Auth.tsx:97` could cause subtle "stale value" bugs where the screen uses an old value.
**What to do:** Review those specific effects; add the missing dependency or document why it's deliberate.

### M5 — Stripe webhook swallows an error silently
`stripe-webhook/index.ts:108` has an empty `catch {}` in the lifetime-detection fallback. If that path errors, a lifetime purchase could silently not register as lifetime, with no log to find it later.
**What to do:** Add a `console.error` in that catch so failures are traceable.

### M6 — Git hygiene: `supabase/.temp/` is tracked
It's gitignored but still committed, and it contains the dev's personal gmail and a (password-less) database host. Not a true secret, but it shouldn't be in the repo.
**What to do:** `git rm -r --cached supabase/.temp` and commit. No history rewrite needed.

---

## 🟢 Low / cosmetic — cleanup when convenient

- **L1 — Lint noise:** 109 ESLint errors are mostly `any` types (96) and fast-refresh warnings on the shadcn UI library (31). Not bugs. Optional tightening later.
- **L2 — 3 "Infinity shadowing" lint errors:** caused by importing a lucide icon named `Infinity`. Harmless; rename the import alias to clear the error.
- **L3 — Supabase perf advisors on `announcements`** (the table added this session): missing index on the `created_by` foreign key, per-row `auth.uid()` re-evaluation in the admin policy, and two overlapping SELECT policies. All low-traffic, low-impact. Fixable with `(select auth.uid())`, one index, and a policy merge. *(Honest disclosure: these three came from my announcements migration.)*
- **L4 — 8 unused indexes** across several tables — removal candidates eventually.
- **L5 — 36 `console.*` calls** in `src` — trim for production.
- **L2b — Bundle chunks >500 kB** — add `manualChunks` for faster first load. Perf polish, not a bug.

---

## ⚪ Pending deploy — NOT bugs (waiting on go-live, which is on hold)

The branch is 27 commits ahead of `main`. These are finished and correct; they just aren't live yet because of the release hold:

- **D1 — "What's New" megaphone:** the live site doesn't know the new `announcement` type yet, so the broadcast you sent shows with a **trophy** icon instead of the megaphone. It does **not** crash (the live code safely falls back). The megaphone appears the moment this branch deploys.
- **D2 — Security headers** (HSTS, X-Frame-Options, etc. in `vercel.json`) — written, not deployed.
- **D3 — og:image fix + sitemap/robots `www` canonicalization** — written, not deployed.

---

## 🔧 Couldn't check from this session (environment limits, not findings)

- **E1 — Live response headers:** `gocivique.fr` isn't in this cloud session's allowed network list (proxy blocked it, 403). I could not read the live site's headers. Verify from the Vercel dashboard, or allowlist the host for a future session.
- **E2 — Vercel deploy/runtime errors:** the Vercel project isn't linked to the reachable account here, so I can't pull live error logs.
- **E3 — Live commit verification:** ACTIVE.md notes the live `main` head is unverified due to a GitHub 403 at setup — same network limitation.

---

## Suggested order when you return

1. **R1** — the Stripe webhook test purchase (revenue integrity, needs you).
2. **R3** — flip on leaked-password protection (2-minute win).
3. **M6 + M5** — quick hygiene (untrack `.temp`, add the missing error log).
4. **M1 + M2** — the data-model cleanup (two profile tables, orphan `questions33`) — careful, on a branch.
5. **M3** — review the hook warnings in Quiz/Auth.
6. The 🟢 items whenever; the ⚪ items happen automatically at deploy.

Evidence files from this scan are in the session scratchpad (`diag/` — tsc, lint, test, build outputs). Nothing in the repo or database was modified.
