# Full App Scan: setup + Category 1 (Payments) Implementation Plan

> **For agentic workers:** this plan is run by the 🧭 Master through Tekflow briefs to the team sessions (the owner's chosen way of working). Inside each fix brief, sessions use superpowers:test-driven-development and verification-before-completion. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the coverage manifest for the whole app, then run Category 1 (payments and access) through scan → ranked findings → owner pick → fix → ship.

**Architecture:** A local script turns every tracked file, route, edge function and table into a manifest row with one category. The Master sends read-only scan briefs to CivData, CivBuilder, CivSecurity and CreativeBrain, each listing its slice of the manifest. Their reports are merged into one ranked list for the owner. Fixes go to the owning sessions, one branch per category, gated by CivSecurity and the owner's « push ».

**Tech Stack:** Python 3 (manifest script, stdlib only), git, Vite/React/TS app (vitest, tsc -p tsconfig.app.json, vite build), Supabase connector (read-only, plus production steps with an owner yes), Stripe connector (read-only), Playwright with the 4 test accounts.

**Spec:** `docs/superpowers/specs/2026-12-20-full-app-scan-design.md`

## Global Constraints

- Nothing public (push, PR, merge, deploy, production change) without the owner's own words; CivSecurity GO before every push.
- Scans are read-only. Stripe is read-only: no refunds, no changes, no test charges, no live purchase.
- Secrets only masked (first 4 chars + length). Test-account passwords live only in `_tekflow/private/test-accounts.json`.
- `_tekflow/` is never committed. Findings that describe open security holes stay in `_tekflow/scan/`, not in committed docs or PR text.
- Severity scale: 🔴 users lose money, access or data · 🟠 wrong results or blocked · 🟡 confusing or wrong text/design · ⚪ hygiene.
- What is for sale = what the live site sells and Stripe charges. Failed payment: access kept while Stripe retries, cut when the subscription ends. Refund or dispute: access cut immediately.
- "Paid" accounts with no real Stripe payment: list only (counts and masked ids); no access change.
- Baseline for every scan: `origin/main` at brief time.

## Review Focus

- A file added to the repo after the manifest is built: the coverage check must flag it as unassigned, not silently pass.
- A paywall check living inside a page owned by another category (Quiz, Parcours, Courses, ClassDetail, Revision, DomainCards, FocusCard, Settings): it must be in Category 1's slice as well.
- The same bug reported by two sessions under different words: the merge must keep one finding, with both sources.
- A finding without file:line, query or repro: it must be sent back to its session, not ranked.
- Lifetime buyers: every webhook path (subscription.updated, deleted, payment failed, refund, dispute) must be checked against a lifetime profile, not only a subscriber's.

---

### Task 1: Coverage manifest

**Files:**
- Create: `_tekflow/scan/build_manifest.py` (local, ignored)
- Create: `_tekflow/scan/category_rules.json` (local; path-prefix → category, seeded from spec Appendix A)
- Create: `_tekflow/scan/test_build_manifest.py`
- Output: `_tekflow/scan/MANIFEST.md`

**Interfaces:**
- Produces: `build_manifest(repo: Path, rules: dict) -> list[Row]`, where `Row = {"item": str, "kind": "file"|"route"|"function"|"table", "category": int|None, "also": list[int], "status": "todo"}`; `unassigned(rows) -> list[Row]`; `render(rows) -> str` (markdown table grouped by category, with an "Unassigned" section at the top).

- [ ] **Step 1: Write the failing tests**

```python
def test_every_tracked_file_gets_a_row(tmp_repo): rows = build_manifest(tmp_repo, RULES); assert {r["item"] for r in rows if r["kind"]=="file"} == set(git_ls_files(tmp_repo))
def test_unknown_file_is_unassigned(tmp_repo_with("src/new/Thing.tsx")): assert [r["item"] for r in unassigned(rows)] == ["src/new/Thing.tsx"]
def test_paywall_pages_also_in_cat1(): row = row_for("src/pages/Quiz.tsx"); assert row["category"] == 2 and 1 in row["also"]
def test_routes_functions_tables_listed(): assert {"route:/success","function:stripe-webhook","table:profiles"} <= kinds_items(rows)
```

- [ ] **Step 2: Run and see them fail.** Run: `python3 -m pytest _tekflow/scan -q`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `build_manifest`, `unassigned`, `render`.** Files from `git ls-files` (excluding `_tekflow/`); routes parsed from `src/routes.tsx` `path:` entries; functions = dirs in `supabase/functions`; tables = `CREATE TABLE public.<name>` in the 12 Dec baseline snapshot on `origin/claude/dec14-work-clean` plus the repo migrations. Rules: longest matching prefix wins; `also` comes from a second rules list (paywall pages → 1).
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Generate the manifest and clear "Unassigned".** Run: `python3 _tekflow/scan/build_manifest.py > _tekflow/scan/MANIFEST.md`. Add a rule for every unassigned row until the section is empty, and mark each such call "(Master's call)".

### Task 2: Category 1 scan briefs (read-only)

**Files:**
- Create: `_tekflow/briefs/2026-12-20-cat1-scan-{data,builder,security,creative}.md`

**Interfaces:**
- Consumes: the Category 1 slice of `MANIFEST.md` (category 1 + rows with 1 in `also`).
- Produces: four reports in the finding format (spec Appendix B), each ending with its slice ticked.

- [ ] **Step 1: Write the four briefs** from spec Appendix C, each with: the manifest slice (every item listed), the known findings from spec §9 marked "known, confirm only", the skills from its role's Skills line, the finding format, "read-only", and "report to @parent".
  - CivData adds: the Stripe connector read-only (products, prices, webhook endpoint and enabled events, last 30 days of deliveries and failures); the list of "paid" profiles with no Stripe ids (counts + masked ids).
  - CivBuilder adds: a Playwright run on https://www.gocivique.fr as logged-out, free, standard, premium and lifetime (test accounts, once CivData confirms them), with a page-by-page access matrix of what each tier can open vs what it should open; screenshots of mismatches.
  - CivSecurity adds: every way to get paid content without paying (URL params, direct REST reads with the anon key, replaying a webhook, referral rows, the admin function), tested read-only.
  - CreativeBrain adds: every price, trial, refund and lifetime text in 6 languages, compared with the live Stripe prices from CivData's report.
- [ ] **Step 2: Check the four slices together cover the whole Category 1 slice.** Expected: union == slice, no item missing.
- [ ] **Step 3: Send.** Send CivData, CivSecurity and CreativeBrain now. CivBuilder's Playwright part waits for the test accounts.

### Task 3: Merge and rank

**Files:**
- Create: `_tekflow/scan/cat1-findings.md`

- [ ] **Step 1: Collect the four reports.** Return any finding without evidence to its session.
- [ ] **Step 2: Dedupe and spot-check.** Read the cited line of every 🔴 and 🟠 finding yourself.
- [ ] **Step 3: Rank** by the severity scale, then by number of users affected. Check every Category 1 manifest item is ticked by some report.
- [ ] **Step 4: Owner message.** A short ranked list (🔴/🟠 in full, 🟡/⚪ counted), a recommendation (default: fix all 🔴🟠), and owner questions. Wait for the owner's pick.

### Task 4: Fix (per owner pick)

**Files:** set per finding in the fix briefs; branch `claude/cat1-payments-fixes` from `origin/main`.

- [ ] **Step 1: One fix brief per owning session** (CivData for `supabase/`, CivBuilder for `src/`), each finding with its expected behaviour from Global Constraints and a named failing test to write first.
  - Webhook logic is tested in plain TypeScript, extracted to a pure module with vitest tests.
  - SQL is tested on the throwaway Postgres harness (`supabase/tests/run_*.sh` pattern).
- [ ] **Step 2: CivBuilder carries fbbcb89** (the ?classId= fix) into this branch.
- [ ] **Step 3: Verification by each session.** `npm test`, `npx tsc --noEmit -p tsconfig.app.json` (no new errors vs 18), `npm run build`, SQL harness PASS, with output in the report.
- [ ] **Step 4: civ-code-reviewer review + CivSecurity gate** on the branch range. Expected: GO or GO with notes.

### Task 5: Ship and close

- [ ] **Step 1: Owner « push »** → push the branch, open the PR (PR text describes the fixes, not exploit steps).
- [ ] **Step 2: Owner « merge »** → Vercel deploy. Production SQL/functions go through CivData with the connector, one owner yes each.
- [ ] **Step 3: Live check.** Re-run CivBuilder's Playwright access matrix on production with the test accounts. Expected: every cell matches "should".
- [ ] **Step 4: Close.** Tick the Category 1 slice in MANIFEST.md, write `_tekflow/reports/cat1.md`, update STATE.md, and start Category 2 with this same plan shape (Tasks 2–5).
