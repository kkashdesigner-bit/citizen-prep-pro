# GoCivique — Queued backlog (all past demands)

> Every outstanding demand on the project, captured by the 🧭 Master on 2026-12-12
> from the whole working history. Mapped to the owner session that will run it
> once Tekflow is live. Nothing starts until the sessions launch (see hold below).

## 🔒 RELEASE HOLD (owner's instruction, 2026-12-12)
**Nothing is pushed, merged to a pushed branch, or deployed/made live until the
Tekflow system is fully functional** (= role sessions started from their start
prompts AND each one reached by the Master, `STATE.md` § Messaging). This is on top of
rule 1 and rule 5. GitHub access works again (2026-12-14); branch pushes are fine.

## 🚀 GoCivique v2 (owner, 2026-12-13): next big goal
| # | Demand | Owner | Source |
|---|---|---|---|
| V1 | Finish the v2 brainstorm → design doc → plan. Core question: why did users stop after July, and what brings exam candidates every month? (waits on Q1) | 🧭 Master + 🧠 GoBrain | owner |
| V2 | v2 deep-scan: all question data (7,232 questions, 42k translations, duplicates, quality, `questions33`) and every part of the app (funnel, onboarding, gating, mobile, SEO). Read-only evidence for V1 | 🧠 GoBrain + 🗄️ GoData + 🏗️ GoBuilder | owner |
| V3 | Check whether the Next.js SEO site (7,700 question pages) ever went live (Q3) | owner + 🧠 GoBrain | 2026-12-14 finding |

---

## 🔴 Critical — revenue & trust (do first once live)
| # | Demand | Owner | Source |
|---|---|---|---|
| C1 | Verify the Stripe webhook end-to-end (live test purchase; confirm `STRIPE_WEBHOOK_SECRET` + `checkout.session.completed`) | 🛡️ GoSecurity + 🗄️ GoData + owner | GAP-01 |
| ~~C2~~ | ✅ DONE (confirmed 2026-12-13): `/success` no longer writes the tier, and column grants block it anyway | — | GAP-02 |
| C3 | Enable Supabase leaked-password protection | owner / 🗄️ GoData | GAP-07 |
| C4 | Rotate the 21st.dev "magic" API key (readable in `.mcp.json` on `main` since 2026-06-12), then read it from the local environment instead of the file | owner, then 🛡️ GoSecurity | 2026-12-13 finding |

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
| M1 | Install the last 2 Tekflow skills in-project: dataviz, svg-animation (the other 5 are installed, 2026-12-13) | 🧪 GoLab | REQUIRED-SKILLS |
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
