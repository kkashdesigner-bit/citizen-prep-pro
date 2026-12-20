# Pricing redesign (passes, monthly-until-exam, Lifetime): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Standard/Premium/Lifetime-30 € with the Essentiel/Complet grid: monthly plans that stop after the exam, 3-month and until-exam passes, a 9,99 € extension and a 69,99 € Lifetime. Access comes from a server-only grants ledger.

**Architecture:**
- Every paid period becomes a row in `access_grants`. SQL functions compute the effective level and end date, and `has_paid_access()`, RLS and the client all read from them.
- The Stripe edge functions (checkout, webhook, portal) only translate between Stripe and the ledger. Every money and date rule lives in one pure module, `_shared/pricing.ts`, unit-tested with Deno.
- The client shows the grid from a display catalogue and reads access through one RPC.

**Tech Stack:**
- App: React 18 + TS + Vite + Tailwind/shadcn, vitest.
- Server: Supabase Postgres (RLS) and Deno edge functions, with deno test.
- Stripe Checkout and subscriptions.

**Spec:** `docs/superpowers/specs/2026-12-20-pricing-redesign-design.md`. Read it before any task.

**Starting point:** branch `claude/pricing-v2` from `main` **after** `claude/c1-access-fixes` and `claude/c1-server-fixes` are merged. This plan uses their code:
- `src/lib/edge.ts`
- the checkout trial-once logic
- `stripe-portal` `change_plan`
- refund/dispute handling and `billing_events`
- `supabase/tests/run_sql_tests.sh`
- the billing-column lock trigger

Do not start Task 1 before that merge.

**Not in this plan:** the optional launch offer (spec §3). If the owner runs one, it is a Stripe coupon with a real `redeem_by` date, plus one i18n line naming that date. Add it then, as its own small change.

## Global Constraints

- **Prices in cents (the only source on the server is `_shared/pricing.ts`):**

  | Offer | Essentiel | Complet |
  |---|---|---|
  | Monthly | 799 | 1199 |
  | 3-month pass | 1999 | 2999 |
  | Until-exam pass | 2999 | 4499 |
  | Extension (+1 month) | 699 | 999 |
  | Lifetime | — | 6999 |

- **Durations:**
  - pass_3m = +3 calendar months
  - pass_exam = +6 calendar months
  - extension = +1 calendar month
  - monthly `cancel_at` = 00:00 Europe/Paris on the day after `user_profile.exam_date`
- **Trial:** 3 days, monthly only, once per customer. Keep the existing c1 logic.
- **Refunds:** none. No crossed-out prices. A deadline only with a real date.
- **Levels:** `free` < `essentiel` < `complet`. Legacy mapping: standard/yearly/tier_1 → essentiel; premium/tier_2 → complet; lifetime → complet with no end date.
- **Stripe price ids come only from env vars:**
  - `STRIPE_ESSENTIEL_MONTHLY_PRICE_ID`, `STRIPE_COMPLET_MONTHLY_PRICE_ID`
  - `STRIPE_ESSENTIEL_PASS3_PRICE_ID`, `STRIPE_COMPLET_PASS3_PRICE_ID`
  - `STRIPE_ESSENTIEL_PASSEXAM_PRICE_ID`, `STRIPE_COMPLET_PASSEXAM_PRICE_ID`
  - `STRIPE_ESSENTIEL_EXTENSION_PRICE_ID`, `STRIPE_COMPLET_EXTENSION_PRICE_ID`
  - `STRIPE_LIFETIME_V2_PRICE_ID`. This is a new name: the old `STRIPE_LIFETIME_PRICE_ID` still identifies past 30 € purchases.
  - Old `STRIPE_STANDARD_*`, `STRIPE_PREMIUM_*` and `STRIPE_YEARLY_*` stay readable only to recognise legacy subscriptions.
- **Code and copy rules:**
  - RLS on every new table. `plan_level` and `access_until` join the billing-column lock.
  - All user-facing text goes through `t('key')` in every language block of `LanguageContext.tsx`: FR EN AR ES PT ZH TR, with RTL for AR. The file uses CRLF line endings.
  - Public repo: no secrets, neutral commit messages, `_tekflow/` never committed.
- **Gates:** no push, deploy, Stripe live change or production SQL without the owner's own words in chat. CivSecurity GO before every push.

## Review Focus

1. **Exam date changed or removed after purchase.** A monthly plan must follow it: new `cancel_at`, or cleared with an email. A pass is not shortened. Tests: Task 5.
2. **Webhook events arrive twice or out of order** (`invoice.paid` before `checkout.session.completed`). There must be no duplicate grant and no lost grant. Grants are unique on `stripe_ref`. Tests: Tasks 2 and 4.
3. **A user with an active complet grant buys an essentiel pass or monthly.** The answer is 409 `lower_level` and Stripe is never called. Tests: Task 3.
4. **A legacy 6,99 € Standard subscriber with no exam date.** Nothing changes for them. They keep access, show as Essentiel, and only `change_plan` to new prices is offered. Tests: Tasks 2 and 4.
5. **The exam date is in the past or today when buying a monthly plan.** No `cancel_at` in the past: Stripe rejects it, so treat it as no date. Tests: Task 1.

## Amendment 2026-12-20: marketing and compliance additions (owner: "add all 6")

1. **Essentiel extension 699** (was 999). Complet stays 999. Ladder: each extension is below its level's monthly price. Task 1 `PRICE_CENTS` + test, Task 6 `PRICES` + test.
2. **Recommended plan from the exam date.** Client only: `recommendedOffer(examDate: string|null, today: Date): 'monthly'|'pass_3m'|'pass_exam'`. Under 35 days → monthly. 35–84 days → pass_3m. More than 84 → pass_exam. No date → pass_3m. PricingGrid moves the highlight and shows "Recommandé pour votre examen du {date}"; with no date it keeps "Le plus choisi" on pass_3m. Tests at 34/35/84/85 days and null.
3. **Waiver of the 14-day withdrawal right at checkout.** Every Checkout session sets `consent_collection.terms_of_service='required'` and `custom_text.terms_of_service_acceptance.message` = "Je demande l'accès immédiat à mon offre et je reconnais perdre mon droit de rétractation de 14 jours." Owner: set the CGV URL in Stripe (Settings → Public details) first. Same consent text above the buy buttons in the app (i18n ×7). Lawyer check advised.
4. **"Résilier mon abonnement" within 3 clicks:** menu → Paramètres → "Résilier mon abonnement" → confirm. Label exact, i18n ×7. Test: the button is visible in Settings for monthly (incl. trialing).
5. **Prices VAT included.** The 9 Stripe prices are created with `tax_behavior='inclusive'`. The grid shows "Prix TTC" under the cards (i18n ×7).
6. **Apple Pay / Google Pay.** Remove `payment_method_types: ['card']` from every Checkout session, so the methods enabled in the Stripe dashboard apply. Owner: enable Apple Pay and Google Pay in Stripe → Settings → Payment methods. Test: no session payload contains payment_method_types.


## Amendment 2 — 2026-12-20: one level, three cards (spec section 9; owner: "yes switch to all Complet")

Tasks 1–8 are built on the two local branches. This amendment changes what is **sold**, not the access model: the `essentiel` level, legacy mapping and grants ledger stay, so legacy holders keep working. Tasks 11–14 below apply it. They override Task 0, Task 7's switch/banner/per-month items and the 3-way recommendation of Amendment 1, item 2.

**Global Constraints, updated**
- Sold offers (new purchases): `complet monthly 1199`, `complet pass_3m 2999`, `complet extension 999`, `lifetime 6999`. Nothing else is sold.
- Stripe prices to create (Task 0): 4, all `tax_behavior='inclusive'`, EUR, under one product "GoCivique Complet": monthly recurring 1199; one-time 2999, 999, 6999.
- Env vars needed: `STRIPE_COMPLET_MONTHLY_PRICE_ID`, `STRIPE_COMPLET_PASS3_PRICE_ID`, `STRIPE_COMPLET_EXTENSION_PRICE_ID`, `STRIPE_LIFETIME_V2_PRICE_ID`. The other 5 v2 names are never read for a new purchase; leaving them unset must not break anything.
- `change_plan` stays disabled (409 `plan_change_unavailable`, CivData 8d53096). No client path leads to it.
- Recommendation: `recommendedOffer(examDate, today): 'monthly' | 'pass_3m'`. Under 35 days → monthly; 35 or more, past, or null → pass_3m.

**Review Focus, added**
6. **A legacy Standard (essentiel) monthly subscriber buys the Complet pass.** Translation must start at once (a higher level does not wait); the old monthly stops at its period end. Test: Task 11.
7. **A stale client or old link still posts `level:'essentiel'` or `offer:'pass_exam'`.** 400 `offer_not_sold`, Stripe never called. Test: Task 11.
8. **The exam date is saved or removed in the app.** The monthly's stop date follows it (`sync_exam_date`). Test: Task 14.

### Task 11: Checkout sells only the 4 offers (server, CivData)

**Files:** Modify `supabase/functions/_shared/pricing.ts` (+ `pricing_test.ts`), `supabase/functions/create-checkout-session/decide.ts` (+ `decide_test.ts`), the webhook grants module from Task 4 (`supabase/functions/stripe-webhook/grants.ts` + its test).

**Interfaces:**
- Produces: `SOLD_OFFERS: ReadonlyArray<'monthly'|'pass_3m'|'extension'|'lifetime'>` in pricing.ts; decideCheckout error `{ kind:'error', status:400, code:'offer_not_sold' }`. Request `level` is ignored for new purchases: every sold offer is complet.

- [ ] **Step 1: Failing tests** in `decide_test.ts`:
  - `{level:'essentiel', offer:'monthly'}` from a free user → subscription with `priceEnv:'STRIPE_COMPLET_MONTHLY_PRICE_ID'` (level coerced to complet).
  - `offer:'pass_exam'` → 400 offer_not_sold. `offer:'upgrade_pass'` → 400 offer_not_sold.
  - legacy essentiel monthly (activeSources ['legacy']) + pass_3m → payment, metadata `cancel_monthly_at_period_end='1'` and `starts_now='1'`.
  - active complet monthly + pass_3m → payment, `cancel_monthly_at_period_end='1'`, no `starts_now` (same level waits; existing rule).
  - legacy essentiel monthly + monthly → 409 has_subscription (unchanged).
  - In the webhook grants test: a pass payment with `starts_now='1'` while a legacy essentiel monthly runs → complet grant with starts_at = payment time; without it → starts at the monthly's period end.
  - In `pricing_test.ts`: `SOLD_OFFERS` equals `['monthly','pass_3m','extension','lifetime']`; ladder 3×1199 > 2999 and 6999 > 2999.
- [ ] **Step 2:** Run `cd supabase/functions && deno test --no-lock --no-config --allow-read _shared/ create-checkout-session/`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In decide.ts, reject offers outside SOLD_OFFERS first, then coerce level to complet. In the webhook's pass grant (Task 4 code), `starts_now='1'` makes the grant start at payment time instead of after the monthly period.
- [ ] **Step 4:** Run the whole deno suite and the SQL runner. Expected: all pass.
- [ ] **Step 5: Commit** `feat(billing): sell the four complet offers only`.

### Task 12: Client pricing model (CivBuilder)

**Files:** Modify `src/lib/pricing.ts` (+ test) and the `recommend.ts` added in cafebfa (+ test).

**Interfaces:**
- Produces: `SOLD: { monthly:1199, pass_3m:2999, extension:999, lifetime:6999 }` (display only); `recommendedOffer(examDate: string|null, today: Date): 'monthly'|'pass_3m'`. `perMonthCents` is deleted.

- [ ] **Step 1: Failing tests:** SOLD equals the 4 values above; `recommendedOffer` at 34 days → monthly, 35 → pass_3m, 200 → pass_3m, null → pass_3m, yesterday → pass_3m; `perMonthCents` is no longer exported.
- [ ] **Step 2:** `npm test -- pricing recommend`. Expected: FAIL.
- [ ] **Step 3: Implement.** Remove `pass_exam` from the client Offer type for purchases; keep reading it in grants for display ("Pass jusqu'à l'examen") so old holders still see their plan.
- [ ] **Step 4:** `npm test`, tsc (8 baseline errors, no new ones), build. Expected: pass.
- [ ] **Step 5: Commit** `feat(pricing): one level, three offers`.

### Task 13: The 3-card grid, Settings and extension (CivBuilder)

**Files:** Modify `src/components/pricing/PricingGrid.tsx` (+ test), `src/pages/SettingsPage.tsx`, `src/components/pricing/AccessChip.tsx` (+ test), the dashboard Prolonger button's file, `src/contexts/LanguageContext.tsx`.

**Interfaces:**
- Consumes: Task 12 `SOLD`, `recommendedOffer`; Task 11 error codes.
- Produces: `<PricingGrid context? examDate? onSelect? />` with exactly 3 cards, posting `{level:'complet', offer}`.

Copy (FR; all 7 blocks, CRLF, AR in RTL):
- `pricing.monthly.title` "Mensuel", `pricing.monthly.line` "S'arrête après votre examen · 3 jours d'essai"
- `pricing.pass3.title` "Pass 3 mois", `pricing.pass3.line` "Sans abonnement"
- `pricing.lifetime.title` "À vie", `pricing.lifetime.line` "Toutes les étapes : CSP, carte de résident, naturalisation"
- `pricing.allIncluded` "Tout est inclus, avec la traduction dans votre langue"
- Prices are never typed into copy: pass the amount as `{price}` from `formatEur(SOLD.x)`. This fixes the 2 keys with "69,99" typed in (banner and sticky subtitle).

- [ ] **Step 1: Failing tests** in `PricingGrid.test.tsx`:
  - renders exactly 3 buttons/cards with '11,99 €', '29,99 €', '69,99 €'; no '7,99', '19,99', '44,99', '30 €' or '99 €' anywhere.
  - no switch and no "/mois" equivalent under the passes.
  - examDate 20 days away → highlight and "Recommandé pour votre examen du {date}" on Mensuel; no date → "Le plus choisi" on Pass 3 mois.
  - selecting any card calls onSelect with `level:'complet'`.
  - consent line, "Prix TTC" and "Carte, Apple Pay, Google Pay" still shown.
  - Settings: a legacy essentiel monthly user sees "Ajouter la traduction" → pass_3m and → lifetime; no button calls `change_plan`.
  - AccessChip ≤ 7 days on a pass → "Prolonger d'un mois – 9,99 €" for every level; the dashboard Prolonger shows the consent line.
- [ ] **Step 2:** `npm test -- PricingGrid AccessChip Settings`. Expected: FAIL.
- [ ] **Step 3: Implement** with GoCiviqueUI and lucide only. Delete the switch, banner and per-month code. 409 `plan_change_unavailable` or 400 `offer_not_sold` → the generic error toast.
- [ ] **Step 4:** `npm test`, tsc, build; `grep -c "pricing.allIncluded" src/contexts/LanguageContext.tsx` = 7; `grep -n "69,99\|7,99\|44,99" src/contexts/LanguageContext.tsx` returns nothing.
- [ ] **Step 5: Commit** `feat(pricing): three-card grid`.

### Task 14: Exam-date sync and 3-click cancel on mobile (CivBuilder)

**Files:** Modify `src/components/learn/JourJBand.tsx` (date picker), `src/pages/Onboarding.tsx`, the Profile page reached from the mobile bottom bar; Create `src/lib/syncExamDate.ts` (+ test).

**Interfaces:**
- Consumes: CivData's `stripe-portal` `{action:'sync_exam_date'}` → 200 `{cancel_at}` | 404 `no_subscription` | 409 `lifetime`.
- Produces: `syncExamDate(): Promise<void>`, fire-and-forget after the exam date is saved or cleared; 404 and 409 are silent.

- [ ] **Step 1: Failing tests:** saving a date in JourJBand calls syncExamDate once; clearing it calls it once; a 404 shows no error; the Profile page shows "Résilier mon abonnement" linking to `/settings?tab=subscription` for monthly users (Profil → Résilier → confirm = 3 taps).
- [ ] **Step 2:** `npm test -- syncExamDate JourJBand Profile`. Expected: FAIL.
- [ ] **Step 3: Implement.** Call only after the profile write succeeds; never send the date itself (the server reads it).
- [ ] **Step 4:** `npm test`, tsc, build, 7-block key count for any new key.
- [ ] **Step 5: Commit** `feat(pricing): exam date sync and mobile cancel`.

### After Tasks 11–14
- CivBuilder resumes the before/after artifact (BEFORE shots already taken), AFTER = the 3-card grid on desktop and mobile.
- Task 0 (4 test prices) and Task 10 (E2E) still wait for the owner's yes on which Stripe account and Supabase branch to use. Add to the runbook: check in test mode whether setting `cancel_at` inside the current period shortens `current_period_end` (CivData's open question).


## Amendment 3 — 2026-12-20: referral reward (spec section 10; owner: "Approve referral design")

**Review Focus, added**
9. **Self-referral, or a code shared after the friend's account is older than 30 days.** No link, no reward. Test: Task 15.
10. **The friend's first payment is a 3-day trial, then refunded.** No reward at the trial (0 €); if the first real invoice is later refunded, both referral grants go. Test: Task 15.

### Task 15: Referral link and reward (server, CivData)

**Files:** Create migration `supabase/migrations/20261221000003_referral_reward.sql` (+ SQL tests); modify the webhook grants module (+ test).

**Interfaces:**
- Produces: `claim_referral(p_code text) returns text` (SECURITY DEFINER, `search_path` pinned, callable by `authenticated` only). Returns `'linked' | 'self' | 'too_old' | 'already_linked' | 'unknown_code'`. The code resolves as `upper(left(replace(id::text,'-',''),8))` over users (same as `generateReferralCode`); 0 or more than 1 match → `'unknown_code'`.
- `referrals` holds one row per (referrer, referred) pair, unique on `referred_user_id`; the policy becomes SELECT for `referrer_user_id = auth.uid()` or `referred_user_id = auth.uid()`; no client insert/update/delete.
- `access_grants.source` accepts `'referral'`. Grant `stripe_ref` = `'referral:' || referral_id || ':' || user_id` (unique, so replays are no-ops).

- [ ] **Step 1: Failing tests.**
  - SQL: self code → 'self'; account created 31 days ago → 'too_old'; second claim → 'already_linked'; unknown → 'unknown_code'; a user cannot insert or update `referrals` directly; anon cannot call claim_referral.
  - Webhook: referred user's first invoice with amount_paid > 0 → two complet grants of +1 calendar month, each starting after that person's latest complet end; status 'converted'. Trial invoice of 0 € → nothing. Replay → no duplicate. Referrer already with 6 referral grants → referred user still gets theirs, referrer gets none. Lifetime referrer → none for them. Refund or dispute of the rewarding charge → both referral grants revoked.
- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement.** Reuse the Task 4 grant writer and its stacking; detect "first real payment" as the first `invoice.paid` or one-time checkout with amount > 0 for that user.
- [ ] **Step 4:** whole Deno suite and SQL runner pass.
- [ ] **Step 5: Commit** `feat(billing): referral reward`.

### Task 16: Keep the code until sign-up, and the copy (app, CivBuilder)

**Files:** Modify `src/utils/referral.ts` (+ test), the app entry or router (capture), the post-sign-up path (`Auth` / `Onboarding`), `LanguageContext.tsx`.

**Interfaces:**
- Consumes: Task 15 `claim_referral(p_code)`.
- Produces: `captureReferralFromUrl(search: string): void` (stores `^[A-Z0-9]{8}$` only, upper-cased, in localStorage `gocivique_ref`); `claimStoredReferral(): Promise<void>` (calls the RPC once after a session exists, then removes the key whatever the answer; errors are silent).

- [ ] **Step 1: Failing tests:** `?ref=ab12cd34` stores 'AB12CD34'; `?ref=<script>` or 9 chars stores nothing; claim calls the RPC once and clears the key; no stored code → no call; an RPC error shows nothing to the user.
- [ ] **Step 2:** run; expected FAIL.
- [ ] **Step 3: Implement.** `referral.reward` = "1 mois Complet offert" in all 7 blocks; keep `referral.desc`.
- [ ] **Step 4:** `npm test`, tsc (baseline), build; `loggedInPlanNames.test.ts` no longer needs the `referral.reward` exception: remove it.
- [ ] **Step 5: Commit** `feat(referral): keep the code and claim it after sign-up`.

---

### Task 0: Stripe test-mode prices (owner-gated)

**Files:** none in the repo. Record the price ids in `_tekflow/private/stripe-test-prices.md` (local only).

- [ ] **Step 1:** In the Stripe **test** sandbox, create products "GoCivique Essentiel" and "GoCivique Complet". Under them, create the 9 prices from Global Constraints, in EUR: the 2 monthly prices are recurring monthly, the other 7 are one-time.
- [ ] **Step 2:** Set the 9 env vars on a Supabase **branch or local** project, never production. Production values come later, with the owner's yes.

### Task 1: Pricing rules module (pure, server)

**Files:**
- Create: `supabase/functions/_shared/pricing.ts`
- Create: `supabase/functions/_shared/pricing_test.ts`

**Interfaces:**
- Produces:
  - `type Level = 'essentiel' | 'complet'`
  - `type Offer = 'monthly' | 'pass_3m' | 'pass_exam' | 'extension' | 'lifetime'`
  - `PRICE_CENTS: Record<Level, Record<Exclude<Offer,'lifetime'>, number>> & { lifetime: 6999 }`
  - `priceEnvVar(level: Level | null, offer: Offer): string`
  - `passEnd(startsAt: Date, offer: 'pass_3m'|'pass_exam'|'extension'): Date`
  - `passStart(now: Date, sameLevelLatestEnd: Date | null): Date`, which returns the later of the two
  - `examCancelAt(examDate: string | null, now: Date): number | null`, in unix seconds. Returns null when there is no date, or when the date is today or in the past.
  - `passUpgradeCents(remaining: {offer, startsAt, endsAt}[], now: Date): number`, which applies Σ gap × daysLeft / totalDays, rounds to the cent and has a minimum of 100
  - `lifetimeCreditCents(paymentsLast30d: number[]): number`, the sum, capped at 6999 − 100
  - `levelFromLegacyTier(t: string | null): Level | null`

- [ ] **Step 1: Write the failing tests** in `pricing_test.ts`:
  - `ladder`: 3×799 > 1999; 3×1199 > 2999; 6×799 > 2999; 6×1199 > 4499; and 6999 > every other price.
  - `passEnd`: 2027-01-31 + pass_3m → 2027-04-30. 2026-12-20 + pass_exam → 2027-06-20.
  - `passStart`: with a later existing end, it returns that end. With null, it returns now.
  - `examCancelAt`: '2027-02-04' → unix seconds of 2027-02-05T00:00 Europe/Paris (2027-02-04T23:00Z). Today, yesterday and null all → null.
  - `passUpgradeCents`: one pass_3m with 45 of 90 days left → (2999−1999)×45/90 = 500. 1 day of 180 left on pass_exam → 100, the minimum.
  - `lifetimeCreditCents`: [1199] → 1199. [4499, 2999] → 6899, capped.
  - `levelFromLegacyTier`: 'tier_1' → essentiel; 'premium' → complet; 'lifetime' → complet; 'free' → null.
- [ ] **Step 2: Run the tests and check they fail.** Run `cd supabase/functions && deno test --no-lock --no-config --allow-read _shared/pricing_test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `pricing.ts`.**
  - Do calendar-month maths in UTC, and clamp to the month end.
  - For Europe/Paris midnight, use `Intl.DateTimeFormat` with `timeZone`.
- [ ] **Step 4: Run the tests.** Expected: all pass. Also run the whole `deno test` suite: nothing else should break.
- [ ] **Step 5: Commit.** `git add supabase/functions/_shared/pricing.ts supabase/functions/_shared/pricing_test.ts && git commit -m "feat(billing): pricing rules module"`

### Task 2: Grants ledger, access functions and legacy backfill

**Files:**
- Create: `supabase/migrations/20261221000001_access_grants.sql`
- Create: `supabase/tests/access_grants.sql`
- Modify: `supabase/tests/run_sql_tests.sh`, to add the new file
- Modify: `src/integrations/supabase/types.ts`, adding the new table and RPCs by hand in the existing style

**Interfaces:**
- Produces:
  - Table `public.access_grants`:
    - `id uuid pk`
    - `user_id uuid not null references auth.users on delete cascade`
    - `level text check in ('essentiel','complet')`
    - `source text check in ('monthly','pass_3m','pass_exam','extension','lifetime','legacy')`
    - `starts_at timestamptz not null`
    - `ends_at timestamptz null`
    - `amount_cents int not null default 0`
    - `stripe_ref text unique`
    - `revoked_at timestamptz null`
    - `created_at`
    - index on (user_id, ends_at)
  - RLS: `select` own rows only. No insert/update/delete policy, so only service_role writes.
  - `public.current_access(p_user uuid) returns table(level text, access_until timestamptz)`
    - SECURITY DEFINER, `search_path = ''`, executable by service_role and postgres only.
    - Considers grants with `revoked_at is null and starts_at <= now() and (ends_at is null or ends_at > now())`.
    - Level = the highest of those (complet > essentiel), or 'free' when there are none.
    - access_until = NULL if any grant of that level has a null ends_at. Otherwise it is the end of the contiguous chain of that level's grants (non-revoked, including future-starting ones) that starts from the active one.
  - `public.get_my_access() returns table(level text, access_until timestamptz)`, which is `current_access(auth.uid())`, granted to authenticated.
  - `has_paid_access(p_user uuid)`: rewritten to `(select level from current_access(p_user)) <> 'free'`. Keep its signature, because RLS policies call it.
  - `profiles.plan_level text not null default 'free'` and `profiles.access_until timestamptz`: a cache refreshed by an AFTER INSERT/UPDATE/DELETE trigger on `access_grants` that calls `public.refresh_access_cache(user_id)`. Add both columns to the existing billing-lock trigger.
  - Backfill:
    - profiles with `subscription_tier='lifetime'` → a grant (complet, lifetime, now(), NULL, stripe_ref 'legacy-lifetime-'||id).
    - standard/premium/tier_1/tier_2 with `is_subscribed` → a grant (mapped level, legacy, now(), now()+interval '35 days', 'legacy-sub-'||id). The next legacy `invoice.paid` replaces it (Task 4).

- [ ] **Step 1: Write the failing SQL tests** in `access_grants.sql`, as assertions that RAISE on failure, in the same style as `profile_billing_lock.sql`:
  - G1: no grants → current_access = ('free', NULL); has_paid_access false.
  - G2: essentiel grant now..+10d → ('essentiel', +10d).
  - G3: essentiel now..+10d plus essentiel +10d..+40d (stacked) → access_until +40d.
  - G4: essentiel now..+90d plus complet now..+30d → ('complet', +30d).
  - G5: complet lifetime NULL plus essentiel monthly → ('complet', NULL).
  - G6: an expired grant (ends_at < now) → free.
  - G7: a revoked grant is ignored.
  - G8: as `authenticated` user A, `select * from access_grants` returns only A's rows. Insert, update and delete as A all fail.
  - G9: as authenticated, `update profiles set plan_level='complet'` is rejected by the lock.
  - G10: inserting a grant refreshes profiles.plan_level/access_until.
  - G11: a duplicate `stripe_ref` insert fails with unique_violation.
  - G12: the backfill maps 'tier_1'+is_subscribed → essentiel, and 'lifetime' → complet NULL.
- [ ] **Step 2: Run the tests and check they fail.** Run `bash supabase/tests/run_sql_tests.sh`. Expected: the access_grants tests FAIL (relation does not exist). The existing tests still pass.
- [ ] **Step 3: Write the migration** with the objects above. `revoke all on function ... from public, anon, authenticated` on everything except `get_my_access` and `has_paid_access`.
- [ ] **Step 4: Run the tests.** Expected: all pass, including the c1 billing-lock tests.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): access grants ledger"`, adding the migration, the test, the runner and types.ts.

### Task 3: Checkout for the new offers

**Files:**
- Modify: `supabase/functions/create-checkout-session/index.ts`
- Create: `supabase/functions/create-checkout-session/decide.ts`
- Create: `supabase/functions/create-checkout-session/decide_test.ts`

**Interfaces:**
- Consumes: Task 1 (`priceEnvVar`, `passUpgradeCents`, `lifetimeCreditCents`, `examCancelAt`) and Task 2 (`current_access`, `access_grants`).
- Produces:
  - Request body `{ level?: 'essentiel'|'complet', offer: Offer | 'upgrade_pass', return_url }`.
  - Responses:
    - 200 `{ url }`
    - 400 `invalid_offer`
    - 409 `lower_level`
    - 409 `has_pass`
    - 409 `already_lifetime`
    - 409 `nothing_to_upgrade`
  - `decideCheckout(state: { level, accessUntil, activeSources: string[], examDate: string|null, now: Date, grantsForUpgrade, paymentsLast30d: number[], trialUsed: boolean }, req: {level, offer}): { kind:'error', status, code } | { kind:'subscription', priceEnv, trialDays: 0|3, cancelAt: number|null } | { kind:'payment', priceEnv?: string, amountCents?: number, metadata: Record<string,string> }`
  - Checkout `metadata` always carries `supabase_user_id`, `level` and `offer`. For upgrade_pass and lifetime it also carries `credit_cents`.

- [ ] **Step 1: Write the failing tests** in `decide_test.ts`:
  - free + complet monthly with no exam date → subscription, trialDays 3, cancelAt null.
  - free + essentiel monthly with exam '2027-02-04' → cancelAt = examCancelAt value.
  - trialUsed → trialDays 0.
  - active complet + essentiel pass_3m → 409 lower_level.
  - active essentiel pass + essentiel monthly → 409 has_pass.
  - active essentiel monthly + essentiel pass_3m → payment, with metadata `cancel_monthly_at_period_end='1'`.
  - active lifetime + anything → 409 already_lifetime.
  - essentiel pass with 45/90 days left + upgrade_pass → payment, amountCents 500.
  - free + upgrade_pass → 409 nothing_to_upgrade.
  - monthly 1199 paid 10 days ago + lifetime → payment, amountCents 6999−1199 = 5800.
  - extension with no active pass → 409 nothing_to_upgrade. With an active pass → payment with the level's extension price.
  - offer 'lifetime' with level 'essentiel' → treated as complet.
  - unknown offer → 400 invalid_offer.
- [ ] **Step 2: Run the tests and check they fail.** Run `cd supabase/functions && deno test --no-lock --no-config --allow-read create-checkout-session/`. Expected: FAIL.
- [ ] **Step 3: Implement `decide.ts`** as pure code with no Stripe or env access. Then wire it into `index.ts`:
  - Load the state with the service client from current_access, access_grants, user_profile.exam_date and the c1 trial flag.
  - Map the result to the Stripe Checkout call:
    - subscription mode with `subscription_data.trial_period_days` and `subscription_data.cancel_at`
    - payment mode with `price` or `price_data{currency:'eur', unit_amount, product_data.name}`
  - Keep the c1 auth, origin and customer code as is.
- [ ] **Step 4: Run the whole deno suite.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): checkout for passes, monthly and lifetime"`

### Task 4: Webhook writes grants

**Files:**
- Modify: `supabase/functions/stripe-webhook/index.ts`
- Create: `supabase/functions/stripe-webhook/grants.ts`
- Create: `supabase/functions/stripe-webhook/grants_test.ts`

**Interfaces:**
- Consumes: Task 1 (`passStart`, `passEnd`, `levelFromLegacyTier`) and Task 2 (the table and the unique `stripe_ref`).
- Produces:
  - `grantFromCheckoutPayment(session, sameLevelLatestEnd: Date|null, now: Date): GrantRow | null`, for offer pass_3m/pass_exam/extension/lifetime.
  - `grantFromInvoice(invoice, subscription, legacyPriceIds: Record<string,Level>): GrantRow | null`, for monthly and legacy. starts = period start, ends = min(period end, subscription.cancel_at if set).
  - `upgradeRows(grants, now): {id, level:'complet'}[]` for upgrade_pass.

  Here `GrantRow = { user_id, level, source, starts_at, ends_at, amount_cents, stripe_ref }`.

- [ ] **Step 1: Write the failing tests** in `grants_test.ts`:
  - pass_3m complet paid 2026-12-20 with no existing access → starts 2026-12-20, ends 2027-03-20, stripe_ref = payment_intent id.
  - The same with an existing complet end of 2027-01-10 → starts 2027-01-10, ends 2027-04-10.
  - lifetime → level complet, ends_at null.
  - monthly invoice for period 01-01..02-01 with cancel_at 01-20 → ends 01-20.
  - invoice whose price is the old STANDARD price → level essentiel, source legacy.
  - invoice for a trialing subscription with amount 0 → a grant for the trial period, amount 0.
  - checkout session for an unknown offer → null.
  - upgradeRows changes only the essentiel pass/extension grants that end after now.
- [ ] **Step 2: Run the tests and check they fail.** Run `deno test ... stripe-webhook/`. Expected: FAIL.
- [ ] **Step 3: Implement `grants.ts`, then wire it into `index.ts`:**
  - `checkout.session.completed`, payment mode: insert the grant with `on conflict (stripe_ref) do nothing`.
    - If metadata has `cancel_monthly_at_period_end`, set `cancel_at_period_end=true` on the user's active subscription.
    - If the offer is lifetime, cancel the open subscriptions now, with `prorate:false` and no refund.
    - If the offer is upgrade_pass, apply `upgradeRows`.
  - `invoice.paid`: upsert the grant by `stripe_ref` = invoice id.
  - The existing refund/dispute path also sets `revoked_at` on the grant whose stripe_ref matches. A partial refund only alerts, per the existing ruling.
  - Delete the legacy backfill grant `'legacy-sub-'||user_id` when the first real legacy invoice grant is written.
  - Stop writing `subscription_tier` for new purchases. Leave the old column untouched for existing rows.
- [ ] **Step 4: Run the deno suite and the SQL suite.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): webhook records access grants"`

### Task 5: Exam date follows the monthly plan

**Files:**
- Modify: `supabase/functions/stripe-portal/index.ts`, adding the action `sync_exam_date`
- Create: `supabase/functions/stripe-portal/sync_test.ts`
- Modify: `src/components/learn/JourJBand.tsx` and the Settings exam-date save path, to call `syncExamDate()` after a successful save
- Modify: `src/lib/checkout.ts`, adding `syncExamDate(): Promise<void>`, which is fire-and-forget and logs errors

**Interfaces:**
- Consumes: Task 1 `examCancelAt`.
- Produces:
  - Pure helper `examSyncUpdate(sub: {status, cancel_at: number|null, items price ids}, examCancelAt: number|null, isLegacyYearly: boolean): {cancel_at: number|'' } | null`, where `''` clears and null means no change.
  - Action `{action:'sync_exam_date'}` → 200 `{ cancel_at: number|null }`, or 404 `no_subscription`. The server reads `exam_date` itself and ignores any date sent by the client.

- [ ] **Step 1: Write the failing tests** in `sync_test.ts`:
  - new date → `{cancel_at: X}`
  - same date → null
  - date removed → `{cancel_at: ''}`
  - date in the past → `{cancel_at: ''}`
  - legacy yearly → null, because yearly plans are never auto-stopped
  - canceled subscription → null
- [ ] **Step 2: Run the tests and check they fail.**
- [ ] **Step 3: Implement the action.** Call Stripe `subscriptions.update(id, { cancel_at, proration_behavior: 'none' })`. When a date is cleared, queue the email `monthly_renews_no_date` through the existing send-email path.
- [ ] **Step 4: Run the deno suite and `npm test`.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): monthly plan follows exam date"`

### Task 6: Client access model and gating

**Files:**
- Modify: `src/hooks/useSubscription.ts`
- Modify: `src/lib/subscriptionTiers.ts`
- Create: `src/lib/pricing.ts`
- Create: `src/lib/pricing.test.ts`
- Create: `src/hooks/useSubscription.test.tsx`

**Interfaces:**
- Consumes: Task 2 `get_my_access`.
- Produces:
  - `useSubscription()` returns `{ level: 'free'|'essentiel'|'complet', accessUntil: Date|null, isLifetime, isEssentielOrAbove, isComplet, loading, isQuestionsLimitReached, uniqueQuestionsAnswered }`. It keeps the aliases `isStandardOrAbove = isEssentielOrAbove`, `isPremium = isComplet`, `isTier1OrAbove` and `isTier2`, so the 23 existing gate call-sites keep working unchanged.
  - `isLifetime = level==='complet' && accessUntil===null`.
  - `tier` stays as a deprecated alias: essentiel→'standard', complet→'premium', lifetime→'lifetime'.
  - `src/lib/pricing.ts`:
    - `PRICES` with the same cents as Global Constraints, for display only
    - `formatEur(cents, lang): string`
    - `perMonthCents(offer, level): number|null`: pass_3m ÷ 3, pass_exam ÷ 6, monthly null

- [ ] **Step 1: Write the failing tests.**
  - `pricing.test.ts`:
    - `formatEur(2999,'fr')` = '29,99 €'
    - perMonth complet pass_3m = 1000; complet pass_exam = 750; essentiel pass_exam = 500
    - the PRICES table equals the spec table
  - `useSubscription.test.tsx`, with mocked RPC:
    - ('complet', null) → isLifetime, isPremium true
    - ('essentiel', future) → isStandardOrAbove true, isPremium false
    - ('free', null) → all false
    - RPC error → free, loading false
- [ ] **Step 2: Run `npm test` and check it fails.**
- [ ] **Step 3: Implement.** Replace the `profiles.subscription_tier` read with `supabase.rpc('get_my_access')`. Labels in `subscriptionTiers.ts` become i18n keys `plan.free` / `plan.essentiel` / `plan.complet` / `plan.lifetime`.
- [ ] **Step 4: Run `npm test`, `npx tsc --noEmit -p tsconfig.app.json` and `npm run build`.** Expected: tests pass, no new tsc errors beyond the c1 baseline, build ok.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): client reads access level"`

### Task 7: Pricing page and paywall

**Files:**
- Create: `src/components/pricing/PricingGrid.tsx`, holding the shared cards, the Essentiel switch and the Lifetime banner
- Create: `src/components/pricing/PricingGrid.test.tsx`
- Modify: `src/components/PricingSection.tsx` and `src/components/SubscriptionGate.tsx`, to render `PricingGrid`
- Modify: `src/components/SubscriptionLimitWall.tsx`, for prices
- Modify: `src/lib/checkout.ts`:
  - `startCheckout(sel: {level, offer}, user)`
  - `CheckoutSelection` replaces `CheckoutTier`
  - the pending-checkout localStorage values become a JSON `{level, offer}`, still reading the old string values as complet monthly
- Modify: `src/contexts/LanguageContext.tsx` (all 7 blocks)
- Create: `src/lib/analytics.ts`, with `track(event: 'paywall_seen'|'plan_selected'|'checkout_started'|'purchase_completed'|'pass_extended', props?: Record<string,string>)`, which calls `window.clarity?.('event', ...)` and is a no-op otherwise

**Interfaces:**
- Consumes: Task 6 `PRICES`, `perMonthCents`, `formatEur` and `useSubscription`; Task 3's request body; Task 3's 409 codes.
- Produces: `<PricingGrid context?: GateContext onSelect?(sel) />`. The default level shown is complet.

**Copy (FR is the source; translate the others):**
- `pricing.monthly.note`: "S'arrête automatiquement après votre examen"
- `pricing.badge.popular`: "Le plus choisi"
- `pricing.switch`: "Sans traduction ? Essentiel, moins cher"
- `pricing.lifetime.banner`: "Plusieurs étapes à passer ? Accès à vie – 69,99 €"
- `pricing.trial`: "Essai gratuit 3 jours"
- `pricing.err.lower_level`, `pricing.err.has_pass`, `pricing.err.already_lifetime`: short explanations with the next action

- [ ] **Step 1: Write the failing tests** in `PricingGrid.test.tsx`:
  - It renders 3 cards with '11,99 €', '29,99 €' and '44,99 €'.
  - Toggling the switch shows '7,99 €', '19,99 €' and '29,99 €'.
  - The Lifetime banner contains '69,99 €'.
  - No element has `line-through` styling.
  - Clicking the 3-month card calls onSelect({level:'complet', offer:'pass_3m'}).
  - A complet user sees no Essentiel switch.
  - A lifetime user sees no cards, only the "Accès à vie actif" state.
- [ ] **Step 2: Run the tests and check they fail.**
- [ ] **Step 3: Implement** with GoCiviqueUI (`Card`, `Button`, `Switch`, `Badge`) and lucide icons. Fire `track` on mount (`paywall_seen`), on select and on checkout start. Remove the 30 € and 99 € lifetime strings and every crossed-out price.
- [ ] **Step 4: Run `npm test`, tsc and build.** Then check that every new key exists in all 7 language blocks: `grep -c "pricing.switch" src/contexts/LanguageContext.tsx` must be 7.
- [ ] **Step 5: Commit.** `git commit -m "feat(pricing): new plan grid and paywall"`

### Task 8: Access end date, extension and Settings

**Files:**
- Modify: `src/components/learn/JourJBand.tsx`
- Modify: `src/pages/SettingsPage.tsx`, Abonnement section
- Modify: `src/pages/SubscriptionSuccess.tsx`. It writes nothing itself: access now comes only from grants.
- Create: `src/components/pricing/AccessChip.tsx`
- Create: `src/components/pricing/AccessChip.test.tsx`
- Modify: `LanguageContext.tsx`

**Interfaces:**
- Consumes: Task 6 `useSubscription().accessUntil` and `level`; Task 7 `startCheckout`.
- Produces: `<AccessChip level accessUntil examDate source? />`, with these states:
  - lifetime → "Accès à vie"
  - accessUntil ≥ examDate → "Accès jusqu'au {date}"
  - accessUntil < examDate → "Votre pass se termine avant votre examen" plus a Prolonger button that starts the extension
  - ≤ 7 days left on a pass → "Prolonger d'un mois – 9,99 €"
  - free → nothing

- [ ] **Step 1: Write the failing tests** in `AccessChip.test.tsx`, one per state above. Dates are formatted with `Intl` in the user's language.
- [ ] **Step 2: Run the tests and check they fail.**
- [ ] **Step 3: Implement.**
  - Place the chip in JourJBand next to the countdown, and in Settings.
  - Settings shows level, end or renewal date, Upgrade (monthly → `change_plan`; pass → upgrade_pass checkout; anything → Lifetime), and Cancel for monthly only.
  - SubscriptionSuccess polls `get_my_access` until the level is no longer free (max 10 s), then shows success. It writes nothing itself.
- [ ] **Step 4: Run `npm test`, tsc and build, and the 7-block key count.**
- [ ] **Step 5: Commit.** `git commit -m "feat(pricing): access date, extension and settings"`

### Task 9: Emails, daily tidy-up and legacy launch job

**Files:**
- Modify: `supabase/functions/email-automations/index.ts`
- Create: `supabase/functions/email-automations/pricing_emails.ts`
- Create: `supabase/functions/email-automations/pricing_emails_test.ts`
- Create: `supabase/functions/stripe-portal/legacy_exam_stop.ts`, a service-role-only admin action `legacy_exam_stop` with `dry_run: boolean`

**Interfaces:**
- Consumes: Tasks 1, 2 and 5.
- Produces:
  - `pickPricingEmails(grants, profiles, now): {user_id, template: 'pass_ends_7d'|'pass_ended'|'monthly_ended_after_exam'}[]`. A user gets at most one of each template per grant, keyed by `stripe_ref`, de-duplicated through the existing email log.
  - The daily run also calls `refresh_access_cache` for users whose grants started or ended in the last 24 h.
  - `legacy_exam_stop` returns `{ candidates: number, updated: number }`. It touches only legacy **monthly** subscriptions whose holder has a future exam_date. It sets `cancel_at` from `examCancelAt` and queues a notice email. With dry_run it changes nothing.

- [ ] **Step 1: Write the failing tests** in `pricing_emails_test.ts`:
  - a pass ending in 7 days → pass_ends_7d
  - ending in 8 days → nothing
  - ended yesterday → pass_ended
  - a monthly whose cancel_at was the day after an exam, ended yesterday → monthly_ended_after_exam
  - lifetime → nothing
  - an already-sent stripe_ref → nothing

  Add a dry-run test for `legacy_exam_stop`'s selector: yearly is excluded, no exam date is excluded, a past exam is excluded.
- [ ] **Step 2: Run the tests and check they fail.**
- [ ] **Step 3: Implement.** Email copy goes in the existing template store, in FR plus the user's language:
  - pass_ends_7d: subject "Votre accès GoCivique se termine dans 7 jours", with the 9,99 € extension link
  - pass_ended: "Votre accès est terminé", with a link to the grid
  - monthly_ended_after_exam: "Bonne chance pour votre examen !", which says there will be no further charge
- [ ] **Step 4: Run the deno suite.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(billing): pricing emails and legacy exam stop"`

### Task 10: End-to-end in test mode, then the release runbook

**Files:**
- Create: `_tekflow/runbooks/pricing-v2-release.md` (local, not committed)

- [ ] **Step 1: E2E on a Supabase branch with the Stripe test sandbox**, using the 4 test accounts. Card 4242:
  - free → complet monthly with an exam date in +20 days: trial, then `cancel_at` set
  - essentiel pass_3m, then a second pass_3m: stacked end date
  - essentiel pass → upgrade_pass: amount matches `passUpgradeCents`
  - monthly → lifetime within 30 days: credit applied, subscription cancelled
  - change the exam date, then remove it: cancel_at moves, then clears
  - refund the pass in Stripe: grant revoked, back to free

  Record each result: passed, or failed with the output.
- [ ] **Step 2: Write the release runbook.** Each step needs the owner's yes:
  1. Create the 9 live prices.
  2. Set the live env vars.
  3. Apply the migration (backfill included). Check the counts against the profiles query.
  4. Deploy the webhook, then checkout, then portal, then email-automations.
  5. Release the client.
  6. Run `legacy_exam_stop` with dry_run, show the count, then run it for real.
  7. Watch `billing_events` for 48 h.
- [ ] **Step 3: CivSecurity review of the whole branch, then ask the owner to push.** No deploy is part of this plan's execution.
