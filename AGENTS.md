# GoCivique — AI Working Context

> **Read this first.** This file gives any AI (Claude, ChatGPT, Gemini, Copilot…) everything it needs to work on GoCivique without re-explanation. Current work state lives in [STATUS.md](STATUS.md) — read that second, and update it when you finish meaningful work.
>
> ⚠️ **Secrets policy:** never commit or paste credentials here. Secrets live in `.env` (gitignored), Vercel env vars, and Supabase.

## What GoCivique is

**GoCivique** (gocivique.fr) is a French civic exam preparation SaaS. Since 2026, immigrants in France must pass a civic knowledge exam (40 questions, 45 minutes, 80% pass threshold) for naturalization, the carte de résident, or the CSP. GoCivique coaches them with adaptive quizzes, structured learning paths (Parcours), and mock exams. Supports 6 languages: FR, EN, AR, ES, TR, PT.

**Users / tracks:** Naturalisation (high urgency — prefecture sets exam date), Carte de résident (renewal deadline), CSP (mandatory since 2026).

## Stack & services

- **Frontend (this repo):** React 18 + TypeScript + Vite + Tailwind + shadcn/ui ("GoCiviqueUI"), lucide-react icons only, Inter font. Hosted on **Vercel**.
- **Companion repo:** `..\citizen-prep-pro-next` — Next.js App Router project serving public pages with SSR/SSG for Google indexability (the Vite app is CSR and invisible to crawlers). See its `HANDOFF.md` for the full build record.
- **Backend:** **Supabase** (PostgreSQL + Auth + Edge Functions, RLS on every table).
- **Payments:** **Stripe** subscriptions, webhooks via Supabase Edge Functions.
- **DNS/CDN:** Cloudflare. **Repo host:** GitHub.
- **i18n:** custom `LanguageContext` — all user-facing text via `{ t('key') }`, never hardcoded.

## Monetization & gating

| Tier | Price | Includes |
|---|---|---|
| Free | €0 | 1 mock exam/day, first Parcours class only |
| Standard | €6.99/mo (€4.99/mo annual) | Unlimited exams, full Study Mode, complete Parcours |
| Premium | €10.99/mo (€6.99/mo annual) | + Category Training, video guides, real-time translations |

Gating: `useSubscription()` → `{ tier, isStandardOrAbove, isPremium, loading }`; `SubscriptionGate.tsx` intercepts and shows the conversion modal; tier source is `profiles.subscription_tier`.

## Hard rules

1. All user-facing text through i18n keys — 6 languages, never hardcode strings.
2. RLS on every table; never bypass it in queries or new tables/migrations.
3. Image SEO convention: every image filename AND alt text must contain "examen-civique".
4. Public/SEO pages belong in the Next.js repo; the Vite app is the authenticated product.

## Where deeper knowledge lives (read on demand)

| Resource | What it holds |
|---|---|
| `.claude\skills\gocivique-team\SKILL.md` | The "expert team" skill — product, users, business model, growth context (Claude skill, auto-triggers on GoCivique tasks) |
| `.agent\knowledge\architecture_overview.md` | Architecture |
| `.agent\knowledge\database_schema.md` | DB schema |
| `.agent\knowledge\exam_rules_and_content.md` | Official exam rules/content |
| `.agent\workflows\` | How-tos: migrations, translations, gated features, dev server, question seeding |
| `.agent\skills\` | Specialist sub-skills: analytics, curriculum, database, frontend, localization, revenue, exam content |
| `ACTION-PLAN.md` | SEO action plan (Critical→Low, sprint breakdown) |
| `FUNNEL-AUDIT-2026-06.md` | June 2026 funnel/conversion audit — most recent strategic doc |
| `FULL-AUDIT-REPORT.md`, `SECURITY-AUDIT.md` | Earlier full-site and security audits |
| `..\citizen-prep-pro-next\HANDOFF.md` | Complete record of the SSR migration work (5 phases, 2026-04) |

## Claude-specific extras

- Global skill `gocivique-team` triggers on any gocivique.fr task.
- Claude project memory: `C:\Users\User\.claude\projects\c--Users-User-Documents-GitHub-citizen-prep-pro\memory\`.
- MCP servers configured: Supabase (project "citizen"), Vercel, Stripe.
- `_inbox\` holds unsorted incoming files (not part of the app; currently a mobile-menu design HTML recovered from the Bagulia folder).
