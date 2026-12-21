# GoCivique pricing redesign: prep passes, monthly plans and Lifetime

Status: approved by the owner on 2026-12-20 ("yes approve, write it up").

## 1. Intent and why

GoCivique users prepare for one civic exam (CSP, carte de résident or naturalisation), usually over a few weeks to a few months, until a date set by the prefecture. Today the offer is Standard 6,99 €/month, Premium 10,99 €/month and Lifetime 30 € one-time ("instead of 99 €"). Lifetime costs less than three months of Premium, so the monthly plans look like a trap and Lifetime undersells the product. There is also a legal risk on the crossed-out 99 € reference price.

**Owner's goal:** more paying users, and users who stay paid until their exam date.

The redesign prices around the exam. It keeps a monthly entry point that never runs past the exam, adds one-time passes that reward committing, and keeps a Lifetime that is always the most expensive single payment and is justified by users taking the exam more than once.

## 2. Goals, non-goals, anti-goals

**Goals**
- A paid offer that a stressed candidate can say yes to at the moment of pressure: they got a date, failed a mock exam or hit a free limit.
- Access lasts until the exam without effort: monthly plans stop at the exam date, and passes cover the period.
- A price ladder where a longer commitment is always cheaper per month, and no shorter option is cheaper in total than a longer one.
- Lifetime exists and is never the cheap shortcut.

**Non-goals**
- Changing what the free plan includes (mini-test, 1 mock exam a day, Parcours classes 1–4, 220 questions).
- Building the referral reward, video guides or the 6-month plan (removed by ruling).
- Changing the learning content.

**Anti-goals (would make it a failure even if it works)**
- Charging anyone after their exam date without them choosing it.
- Any crossed-out price or deadline that isn't real.
- A pricing page where a visitor faces more than about 4 options at once.
- Existing paying customers losing anything they bought.

## 3. The offer (decided by the owner)

| | Essentiel | Complet (default, highlighted) |
|---|---|---|
| Includes | All mock exams, the full Parcours, revision, progress | Everything in Essentiel + translation of questions into the user's language + training by category (and subcategory, hard and adaptive modes) |
| Monthly: renews monthly and stops automatically at the exam date | 7,99 €/month | 11,99 €/month |
| 3-month pass: paid once, no renewal | 19,99 € | 29,99 € |
| Pass until the exam (up to 6 months): paid once, no renewal | 29,99 € | 44,99 € |
| Lifetime: all steps (CSP → carte de résident → naturalisation), retakes, future updates | — | 69,99 € one-time |

- **Ladder checks.** 3 × monthly > the 3-month pass (Essentiel 23,97 > 19,99; Complet 35,97 > 29,99). 6 × monthly > the until-exam pass (47,94 > 29,99; 71,94 > 44,99). Lifetime 69,99 > every single payment.
- **Trial.** 3 days, monthly plans only, once per customer ever (already enforced by the new checkout code for subscriptions). Passes and Lifetime have no trial. The free plan acts as the trial.
- **Refunds.** None once access is active (existing ruling). Refunds and disputes cut access and cancel subscriptions (already built).
- **Launch offer (optional, owner's call per campaign).** Only with a real end date, for example "59,99 € jusqu'au 31 mars, puis 69,99 €". No permanent "this month only".
- **Extension.** 7 days before a pass ends, offer "Prolonger d'un mois – 9,99 €", one-time, same level. Master's call: the same 9,99 € for both levels, to keep it simple; the owner may set Essentiel lower.
- **Moving up.**
  - Monthly Essentiel → Complet: switch the plan with proration (already built: `change_plan`).
  - Pass Essentiel → Complet: pay the price difference prorated by the days left. Master's call: (Complet price − Essentiel price) × days_left / total_days, rounded to the cent, with a minimum of 1 €.
  - Any pass or monthly → Lifetime within 30 days of the last payment: pay 69,99 € minus what was paid in those 30 days. A running monthly subscription is cancelled at once, with no refund (existing ruling).

## 4. How it behaves

**Access model (Master's call after the builder check: a grants ledger)**
- Every purchase or subscription period writes a row in a server-only `access_grants` table: user, level (`essentiel` | `complet`), starts_at, ends_at (NULL = no end, for Lifetime), source (monthly | pass_3m | pass_exam | extension | lifetime | legacy), Stripe reference. RLS: users read their own rows; only the server writes.
- The effective plan = the highest level among grants active now; access_until = the latest ends_at among grants of that level (NULL if any has none). `profiles.plan_level` and `profiles.access_until` are a server-maintained cache of this, for fast reads and gating.
- Paid access = plan_level ≠ free AND (access_until IS NULL OR access_until > now()).
- **Stacking rules.**
  - A pass on top of an active pass or extension of the same level starts when the current one ends (extends, never shortens).
  - A pass bought while on a monthly plan: the monthly is set to cancel at its period end, and the pass starts then.
  - A lower level bought while a higher one is active: blocked at checkout (409 `lower_level`).
  - A monthly plan while a pass is active: blocked (409 `has_pass`); the user extends instead.
  - Lifetime: allowed any time; cancels the monthly at once.
- The prorated pass upgrade (Essentiel → Complet) applies to the remaining Essentiel pass days: price gap of the latest Essentiel pass × remaining days / its length. Earlier stacked days are upgraded the same way, each at its own pass's gap.
- The Lifetime credit = the sum of payments in the last 30 days (from the ledger's Stripe references).
- This replaces the current `subscription_tier` reading in has_paid_access(), RLS and the client. Old values map as: standard → essentiel, premium → complet, lifetime → complet + NULL.
- When access ends, the account falls back to free automatically, with no job needed, because access is computed from the date. A daily job is optional, only for tidying and emails.
- **Monthly plans:** a Stripe subscription. When the user has an exam date in `user_profile.exam_date`, the subscription is set to end the day after (Stripe `cancel_at`). If the date changes, `cancel_at` follows. With no exam date, it renews monthly until cancelled. `access_until` = the current period end.
- **Passes:** a one-time Stripe Checkout payment. `access_until` = max(now, current access_until) + 3 months or + 6 months. Buying a pass while already covered extends, never shortens. "Until the exam" always grants 6 months (Master's call: simple and generous; the name is the promise, 6 months the cap).
- **Lifetime:** a one-time payment. Level complet, access_until NULL. It cancels open subscriptions.
- **Monthly plan edge cases (Master's calls).**
  - The exam falls mid-period: the user has already paid that period. Access runs to the day after the exam, with no refund and no further charge (`cancel_at`, proration_behavior none).
  - The exam falls inside the 3-day trial: the plan ends after the exam with no charge.
  - The exam date is removed or moved into the past: `cancel_at` is cleared and the plan renews monthly like a plan with no date, with an email telling them.
  - A new date: `cancel_at` moves with it.
- **Existing customers:**
  - Current Lifetime buyers → complet + NULL.
  - Running subscriptions keep their Stripe price and renew as before: Standard and yearly → essentiel, Premium → complet, mapped by the webhook (legacy grants). At launch, a one-off job sets `cancel_at` = exam date + 1 day on legacy monthly subscriptions whose holder has a future exam date, with an email notice. Yearly plans are not auto-stopped. Master's call: legacy subscribers are few, and the anti-goal "never charge after the exam" wins.
  - Legacy subscribers moving up or switching use `change_plan` to the NEW prices only. Old prices are never offered again.

**Screens (text in all 6 languages, via i18n keys)**
- **Pricing page / paywall.** The 3 Complet cards: Monthly 11,99 €, 3 months 29,99 € (highlighted "le plus choisi"), Until the exam 44,99 €. A switch "Sans traduction ? Essentiel, moins cher" swaps them to the Essentiel prices. Below the cards, a Lifetime banner: "Plusieurs étapes à passer ? Accès à vie – 69,99 €". Each card shows its per-month equivalent. The monthly card says "S'arrête automatiquement après votre examen".
- **Exam date.** The Jour J band and Settings show "Accès jusqu'au {date}" next to the countdown. If the pass ends before the exam: "Votre pass se termine avant votre examen – Prolonger".
- **Settings → Abonnement.** Level, end date or renewal date, the change/upgrade buttons, and the cancel button for monthly plans only.
- **Gating.** The current feature gates stay, re-pointed at the levels: Premium features → complet, Standard features → essentiel or above.
- **Emails.** Pass ends in 7 days (extension offer). Pass ended. Monthly plan ended after the exam ("Bonne chance !").

## 5. Constraints
- **Order.** The earlier billing fixes ship first; this redesign builds on their webhook, checkout and plan-change code.
- Stripe: 9 new prices: 2 monthly, 4 passes, Lifetime 69,99 € and 2 extensions. Old prices stay active for existing subscribers and are no longer offered.
- RLS on every table. Billing columns can be written only by the server (existing trigger). The new columns `plan_level` and `access_until` are added to that lock.
- All user-facing text goes through i18n keys in every language block, including RTL Arabic.
- No crossed-out price without a real price history. No deadline without a real date.
- Public repo: no secrets, and Stripe ids only through environment variables (existing pattern).

## 6. Approaches considered
- **A. Keep subscriptions, fix the prices** (Standard ~7,99 €, Premium ~12,99 €, Lifetime ~79 €). Rejected alone: it still sells "forever" for a need that ends, and people cancel halfway or forget to cancel.
- **B. Subscription that stops at the exam date.** Kept as the monthly entry in the chosen mix.
- **C. One-time prep passes.** Kept as the committed options.
- **Chosen:** the A + C mix (two levels from A, sold as monthly that stops at the exam per B, plus passes per C), with Lifetime added at the top. Picked by the owner on 2026-12-20.

## 7. Left to the builder
- Stripe product and price setup in test mode first. Env var names follow the existing `STRIPE_*_PRICE_ID` pattern.
- The exact migration that maps old tiers to levels, and whether `subscription_tier` stays as a derived column for a transition period.
- Email sending (the existing send-email function) and the optional daily tidy-up job.
- Pricing-page layout details, within section 4 and the existing design system.
- Analytics events for the funnel: paywall seen, plan selected, checkout started, paid, extended. Name them consistently.

## 8. Amendment 2026-12-20 (owner: "add all 6")
After an expert-council review: Essentiel extension 6,99 € (Complet stays 9,99 €); recommended plan from the exam date; checkbox at checkout asking for immediate access and waiving the 14-day withdrawal right; "Résilier mon abonnement" within 3 clicks; all prices VAT included (TTC); Apple Pay and Google Pay through Stripe Checkout. Details in the plan's amendment section.

## 9. Amendment 2026-12-20: simpler grid, all Complet (owner: "simple choices and fast to react on without entering in calculating loop"; then, after a stress test of the risk of not buying, "yes switch to all Complet")

**Why.** A candidate should pick in seconds, without comparing levels or working out per-month prices. Every card is the same level (Complet, with translation), so the only question is "how long?". Translation must stay affordable to start: most users read the app in another language, and so far buyers have preferred one-time payments to subscriptions.

**The grid (replaces section 3's table and section 4's pricing-page item):**

| Card | Level | Price | Line under the price |
|---|---|---|---|
| Mensuel | Complet | 11,99 €/mois | "S'arrête après votre examen · 3 jours d'essai" |
| Pass 3 mois (highlighted) | Complet | 29,99 € une fois | "Sans abonnement" |
| À vie | Complet | 69,99 € une fois | "Toutes les étapes : CSP, carte de résident, naturalisation" |

- No Essentiel level for new purchases, no level switch, no per-month equivalent, no Lifetime banner (Lifetime is the third card).
- No longer sold: Essentiel monthly (7,99), Essentiel passes (19,99 and 29,99), both "until the exam" passes (29,99 and 44,99), the Essentiel extension (6,99). Anyone who already holds one, or a legacy Standard plan, keeps it (anti-goal: nobody loses what they bought). The essentiel level stays in the data model for them.
- Extension: one price, "Prolonger d'un mois – 9,99 €", Complet, offered 7 days before a pass ends.
- Recommendation from the exam date: under 35 days → Mensuel; 35 days or more, or no date → Pass 3 mois. Longer preparations extend by the month. (Replaces the 3-way rule of section 8.)
- Trial: 3 days on the Mensuel only, unchanged.
- Stripe: 3 new prices instead of 9: Mensuel Complet 1199 (monthly), Pass 3 mois Complet 2999, À vie 6999, plus Extension Complet 999 (4 in all). All tax_behavior inclusive.
- Optional, owner's call: a Lifetime launch price with a real end date (for example 49,99 € until 31 March, then 69,99 €), because the old Lifetime price was much lower.

**Moving up (replaces section 3's "Moving up"):**
- Mensuel → Pass 3 mois: the pass starts when the paid month ends; the monthly stops at its period end (existing stacking rule; same level, so nothing is lost by waiting).
- Mensuel or Pass → À vie within 30 days of the last payment: 69,99 € minus what was paid in those 30 days (unchanged).
- Plan change between monthly levels (change_plan) is not offered: there is one monthly price. It stays disabled (409 plan_change_unavailable), as CivData already did.
- Legacy Standard / Essentiel holders who want translation buy the pass or Lifetime.

**Approaches considered.** (1) Three cards, everything included — chosen, all Complet. A variant with the Mensuel card at Essentiel 7,99 € was approved first, then dropped after the stress test: it put the cheapest translation at 29,99 € with no trial, for an audience that mostly needs translation. (2) One guided answer from the exam date: fastest, but hides the choice and depends on a date many users have not set. (3) Two cards, "Jusqu'à mon examen" and "À vie": simplest, but no low-cost monthly entry.

**Measure after launch:** the funnel events already built (paywall seen → plan selected → checkout started → paid), compared over 2–4 weeks with the live baseline.

**Left to the builder:** card layout and wording within the design system and the i18n rules.

## 10. Amendment 2026-12-20: referral reward made real (owner: "One month Complet", then "Approve referral design")

**Why.** The app already promises "s'il souscrit, vous recevez tous les deux {reward}", but nothing records a referral or grants anything, and its access rules will be updated with this change. The promise must be kept or removed; the owner chose to keep it, with one month of Complet.

- **Link.** A visit with `?ref=CODE` keeps the code on the device until sign-up. After sign-up the app calls the server once; the server links the new account to the referrer. Refused: self-referral, an account older than 30 days, an account already linked, an unknown or ambiguous code.
- **Reward.** On the referred user's first real payment (amount > 0; trials and 100 % coupons do not count), both people get a one-month Complet grant (source `referral`), stacked after any time they already hold. A lifetime holder gets nothing extra.
- **Refund or dispute** of that payment removes both referral grants (same rule as other refunds).
- **Cap.** At most 6 referral months per referrer (Master's call, approved with the design).
- **Security.** `referrals`: users read only their own rows; only the server writes.
- **Copy.** `referral.reward` = "1 mois Complet offert" in all 7 languages.

## 11. Amendment 2026-12-21: whole months (owner: "a subscription is a subscription… it ends when it ends", then "Whole months")

The monthly plan renews in whole billing periods and stops at the end of the billing period that contains the exam date. A period is never shortened or charged partially, and no period starts after the exam. Postponing the exam moves the stop to a later period end; clearing it lets the plan renew normally. This replaces "cancel_at = 00:00 Paris the day after the exam" in sections 3–4 and the plan.

Also decided 2026-12-21: refunds and disputes are reviewed, and access follows the outcome; the Stripe customer portal allows cancel and payment-method changes only.

## 12. Amendment 2026-12-21: the customer decides when monthly stops (owner: "they decide when to stop their subscription because there are persons that keep learning even after their exams")

The monthly plan renews every billing period until the customer cancels it (from the app or the Stripe portal). The exam date never stops, shortens or schedules the end of a subscription: no `cancel_at` is set from the exam date, at checkout, in the webhook, in the portal, or by a one-off job on legacy subscriptions. This replaces section 11, the exam-date rules for monthly plans in sections 3–4 and the plan, and the anti-goal "charging anyone after their exam date without them choosing it" (keeping the plan running is the customer's choice).

Unchanged: the exam date still drives the recommendation (under 35 days → Mensuel), the Jour J countdown, and pass coverage messages. Cancelling stays within 3 clicks, takes effect at the end of the paid period, and is never prorated. A referral reward still pushes the next monthly charge back by one month.

Copy: the Mensuel card no longer says "S'arrête après votre examen"; it says it can be cancelled at any time, with the 3-day trial. The "plan ended after the exam" email is dropped.
