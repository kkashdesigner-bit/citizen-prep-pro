# GoCivique — Queued backlog (all past demands)

> Every outstanding demand on the project, captured by the 🧭 Master on 2026-12-12
> from the whole working history. Mapped to the owner session that will run it
> once Tekflow is live. Nothing starts until the sessions launch (see hold below).

## 🔒 RELEASE HOLD (owner's instruction, 2026-12-12)
**Nothing is pushed, merged to a pushed branch, or deployed/made live until the
Tekflow system is fully functional** (= the 4 local commits are pushed AND the
sessions are running and coordinating). This is on top of rule 1 and rule 5.
Current launch blocker: GitHub access to `kkashdesigner-bit/citizen-prep-pro`
is 403 — reconnect, then the Master pushes and launches all sessions.

---

## 🔴 Critical — revenue & trust (do first once live)
| # | Demand | Owner | Source |
|---|---|---|---|
| C1 | Verify the Stripe webhook end-to-end (live test purchase; confirm `STRIPE_WEBHOOK_SECRET` + `checkout.session.completed`) | 🛡️ GoSecurity + 🗄️ GoData + owner | GAP-01 |
| C2 | Remove the `/success` client-side self-upgrade (trust the webhook only) | 🗄️ GoData / 🏗️ GoBuilder | GAP-02 |
| C3 | Enable Supabase leaked-password protection | owner / 🗄️ GoData | GAP-07 |

## 🟠 High
| # | Demand | Owner | Source |
|---|---|---|---|
| H1 | **Full scan of the LIVE website** (gocivique.fr) — SEO, CWV, security headers, broken flows | 🛡️ GoSecurity + 🧠 GoBrain | your repeated ask |
| H2 | **Dashboard & funnel redesign** (18 → ≤6 modules, readiness spine, onboarding 7→4 + placement quiz) | 🎨 GoCreative + 🏗️ GoBuilder | DASHBOARD-REDESIGN-PLAN |
| H3 | Finish the glassmorphism/design-system rollout started on the branch | 🎨 GoCreative + 🏗️ GoBuilder | original UX request |
| H4 | Product-analytics funnel: `track()` + `events` table (baseline before/after) | 🗄️ GoData + 🏗️ GoBuilder | GAP-08 |
| H5 | Regenerate stale Supabase types | 🗄️ GoData | GAP-11 |
| H6 | Remove fake/unverifiable rating schema (4.8/412, "+2000/week") | 🎨 GoCreative + 🏗️ GoBuilder | GAP-10 |

## 🟡 Medium
| # | Demand | Owner | Source |
|---|---|---|---|
| M1 | Install the 7 missing Tekflow skills (superpowers, expert-council, humanizer, impeccable, dataviz, svg-animation, micro-interaction) | 🧪 GoLab | REQUIRED-SKILLS |
| M2 | `npm audit fix`; remove unused `xlsx` + `@anthropic-ai/sdk` | 🏗️ GoBuilder | GAP-14 |
| M3 | Merge duplicate `profiles` / `user_profile` tables | 🗄️ GoData | GAP-05 |
| M4 | Drop orphan `questions33` table (confirm first) | 🗄️ GoData | GAP-06 |
| M5 | Delete dead `create-direct-charge` edge function | 🗄️ GoData | GAP-12 |
| M6 | Fix `<html lang>`/`dir` on language switch (RTL Arabic) | 🏗️ GoBuilder | GAP-13 |
| M7 | Move `SECURITY-AUDIT.md` out of the public repo | 🛡️ GoSecurity | GAP-15 |
| M8 | Lift `useDashboardStats` (mounted 3×) to one cache | 🏗️ GoBuilder | GAP-09 |
| M9 | Unify the readiness/progress formula in one hook | 🧠 GoBrain + 🏗️ GoBuilder | GAP-18 |
| M10 | SEO re-audit vs the current Vite+Next two-repo setup | 🧠 GoBrain | GAP-19 |

## 🎨 Creative direction (needs owner input + image generation)
| # | Demand | Owner | Source |
|---|---|---|---|
| D1 | Rooster (le coq) companion character + emotional states | 🎨 GoCreative + owner (Nano Banana) | redesign brief |
| D2 | Mobile "readiness + exam countdown" dial as the dashboard hero | 🎨 GoCreative + 🏗️ GoBuilder | redesign brief |

## ⚙️ Features / ops (on demand)
- **tekeco** AI cost/workflow audit → a new `🧮 tekeco [Audit]` session.
- **[track]** one-page status whenever wanted.
- The separate `citizen-prep-pro-next` (public/SEO) repo → its own session later (ON HOLD).
