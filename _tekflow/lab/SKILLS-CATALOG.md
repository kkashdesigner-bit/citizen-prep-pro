# GoCivique skills catalog

Kept by 🧪 Lab. Every skill, plugin, tool or method tried for this project gets one row, whatever the verdict.

First inventory: 2026-12-19, from the cloud session container (Linux). Names and sources only: nothing was run, installed or downloaded. The owner's Windows machine (`C:\Users\User\.claude\`) was not reachable from here, so skills installed only there are missing from this list (see « To check »).

Verdicts: **usable**, **usable with limits** (say which), **not usable** (say why), **not tried** (say why).

## 1. Project skills, agents and config (in the repo)

| Name | Source (official URL) | Version / commit | Read by scout (date) | Risks found | Verdict | For which sessions, and how | Installed where | Trial folder |
|---|---|---|---|---|---|---|---|---|
| tekflow (Tekflow + tekeco + [track]) | project files (branch `claude/gocivique-design-ux-review-y7qkau`) | 2.0.1 in CHANGELOG; CLAUDE.md says 2.0.2: to check | not yet | runs local node/python scripts; opt-in hooks | not tried: system skill, used by the Master | Master (all sessions read its rules) | `.claude/skills/tekflow/`, on that branch only | — |
| .agent/skills: analytics_agent, curriculum_agent, database_agent, examen_civique_francais, frontend_agent, localization_agent, revenue_agent | in-house (repo `.agent/skills/`) | main | not yet | none known: plain instructions | not tried: in-house reference cards, not Claude skills (Claude does not auto-load `.agent/`) | Data ← database_agent; Builder ← frontend_agent, localization_agent; Brain ← curriculum_agent, examen_civique_francais, revenue_agent, analytics_agent (read on demand) | `.agent/skills/` | — |
| gocivique-team | in-house (named in AGENTS.md) | — | — | — | not tried: **not found** in this container (no `.claude/skills/gocivique-team`); may exist only on the owner's PC | all sessions, GoCivique context | to check | — |
| ui-ux-pro-max | private skills-collection (see section 7) | — | 2026-12-19 (light) | no licence in this copy | not tried: found in skills-collection; was once in the project's `.claude/skills/` on the owner's PC | Creative, Builder | skills-collection | — |
| superpowers (plugin) | github.com/obra/superpowers | tag v7.0.2 | not yet | plugin can add hooks and commands: read before use | not tried: **enabled in `.claude/settings.json` but not installed in this container** | Builders, Master briefs (Tekflow recommended) | project settings | — |
| Skills Triggering hook | Tekflow (`_tekflow/hooks/skills-triggering/`) | 2.0.1 | not yet | runs a node script before each prompt; fails silent | not tried: hook is set in `.claude/settings.json`, but its script is missing in this checkout (only on the Tekflow branch) | all sessions | project settings | — |

## 2. User plugins (Claude account, synced)

| Name | Source (official URL) | Version / commit | Read by scout (date) | Risks found | Verdict | For which sessions, and how | Installed where | Trial folder |
|---|---|---|---|---|---|---|---|---|
| engineering (architecture, code-review, debug, deploy-checklist, documentation, incident-response, standup, system-design, tech-debt, testing-strategy) | Anthropic plugin directory | 1.2.1 | not yet | its connectors (Slack, Linear, GitHub, Datadog…) fail to connect here | not tried | Builder, Data, Security (code-review, debug, deploy-checklist, testing-strategy); Brain (architecture, system-design) | user plugin | — |
| data (analyze, build-dashboard, create-viz, data-visualization, explore-data, sql-queries, statistical-analysis, validate-data, write-query, data-context-extractor) | Anthropic plugin directory | 1.1.1 | not yet | connectors (Amplitude, BigQuery, Hex) fail to connect here | not tried | Data (sql-queries, explore-data, validate-data) | user plugin | — |
| design (accessibility-review, design-critique, design-handoff, design-system, research-synthesis, user-research, ux-copy) | Anthropic knowledge-work-plugins | 1.2.0 | not yet | Figma/Intercom connectors fail here | not tried | Creative Brain (design-critique, ux-copy, accessibility-review); Builder (accessibility-review) | user plugin | — |
| small-business (60+ skills: ads, CRM, invoices, payroll, SEO/AI visibility…) | Anthropic knowledge-work-plugins | 1.35.4 | not yet | many skills reach payment/accounting/CRM connectors: rule 10 | not tried: mostly off-target for GoCivique; seo-ai-visibility, review-reputation maybe | Brain/Creative only on a named need | user plugin | — |
| searchfit-seo (skills + agents seo-auditor, content-strategist, competitor-analyzer + 6 commands) | github.com/searchfit/searchfit-seo (MIT), via Anthropic knowledge-work-plugins | 1.0.0 | not yet | fetches web pages; SEO work belongs to the Next.js repo | not tried | Creative / SEO work in `citizen-prep-pro-next` (on-page-seo, schema-markup, technical-seo) | user plugin | — |
| product-tracking-skills (+ agent tracking-watchdog) | github.com/accoil/product-tracking-skills (MIT), via Anthropic knowledge-work-plugins | 1.2.3 | not yet | watchdog agent is « use proactively »: may add noise | not tried: fits STATUS.md « add product analytics event funnel » | Data / Builder, when analytics is briefed | user plugin | — |
| cowork-plugin-management (create / customize plugins) | Anthropic knowledge-work-plugins | 0.2.2 | not yet | writes plugin files | not tried | Lab only, for [New tool] | user plugin | — |
| meshy-3d-agent (3D generation, 3D printing) | github.com/meshy-dev/meshy-3d-agent (MIT), via Anthropic plugin directory | 0.6.0 | not yet | paid API (Meshy credits), sends media out | not tried: off-target for GoCivique | none | user plugin | — |
| humanizer | owner upload (« My Uploads »), MIT | 2.8.2 | not yet | uploaded, not from a catalog: read before use | not tried (Tekflow recommended) | Creative Brain, content copy (FR) | user plugin | — |
| prompt-master | owner upload (« My Uploads ») | 1.7.0 | not yet | uploaded, not from a catalog | not tried | Master (writing briefs), on demand | user plugin | — |

## 3. App-provided skills (Anthropic, no project folder)

| Name | Source | Verdict | For which sessions |
|---|---|---|---|
| docs, docx, pdf, pptx, xlsx, google-workspace | Anthropic (synced) | not tried | anyone, for documents on request |
| skill-creator | Anthropic (synced) | not tried | Lab, for [New tool] |
| deep-research | Anthropic (synced) | not tried | Brain |
| web-artifacts-builder, artifact-emulator, dataviz, artifact-design | Anthropic | not tried; dataviz is Tekflow-recommended | [track], report pages |
| chrome-browser, built-in-browser, computer-use | Anthropic | not tried: desktop app only | — |
| morning, import-memory, android-/iphone-widget-builder | Anthropic | not tried: off-target | — |
| Claude Code built-ins: code-review, simplify, security-review, run, init, loop, fewer-permission-prompts, update-config, session-start-hook, workflow-authoring | Anthropic (Claude Code) | not tried | Builder/Data (code-review, simplify, run); Security (security-review) |

## 4. MCP connectors seen (off limits unless the owner names one for a task: rule 10)

Project `.mcp.json`: **supabase** (npx `@supabase/mcp-server-supabase@latest`), **magic** (npx `@21st-dev/magic@latest`, fails to connect here). Account connectors: Supabase, Stripe, Vercel, Netlify, Gmail, Google Drive, Google Calendar, PrivateEmail, Zoho Mail/Desk, Canva, Adobe, Gamma, Higgsfield, Semrush, Windsor.ai, Shopify, Squarespace, Claude Docs. Not catalogued one by one: they are connectors, not skills.

## 5. Gaps against Tekflow's recommended list

| Skill | State here |
|---|---|
| superpowers | enabled in project settings, not installed in this container |
| humanizer, dataviz | present |
| deep-scan | found in skills-collection; staged locally in `.claude/skills/` |
| expert-council, impeccable, svg-animation, micro-interaction, find-skills | found in skills-collection (see section 7); not installed |

Installing any of them: official source only, after a Lab scout, with the owner's go (rule 11).

## 7. skills-collection (private repo `Braco3326/skills-collection`, commit e275c5d, 81 skills)

Scouted 2026-12-19 (light scout: file counts, licence, scripts, network and install commands, hooks). Not run, not loaded into any session.

**Key fact:** `kkashdesigner-bit/citizen-prep-pro` is a **public** repo. Skills without a licence must not be committed into it. `.claude/` is gitignored here, so project skills stay local (owner's PC); cloud sessions get them by attaching the private repo.

### Category A: Build quality (code, plans, review) → Builder, Data, Security, Master
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| superpowers (15 skills: writing-plans, executing-plans, test-driven-development, systematic-debugging, verification-before-completion, requesting/receiving-code-review, subagent-driven-development, dispatching-parallel-agents, using-git-worktrees, finishing-a-development-branch, brainstorming, writing-skills, using-superpowers, diagnosing-superpowers) | MIT (v7.1.0) | brainstorming starts a local server script; diagnosing-superpowers uses curl to GitHub issues; « using-superpowers » auto-starts on every task | not tried, usable with limits likely | Builder, Data (TDD, debugging, verification); Master (writing-plans); Security (code-review) |
| deep-scan | none (self-authored, 1 file) | none: instructions only | not tried; **staged locally in `.claude/skills/`** | Master, Lab, Security (before « done ») |
| expert-council | none (author unknown, 1 file) | none: instructions only, but unlicensed | not tried; hold (attach only) | Brain (technique), Master |

### Category B: Interface design and UX → Creative Brain, Builder
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| impeccable | Apache-2.0 stated in SKILL.md, no LICENSE file | `live-browser.js` runs a localhost server with a token; 2.3 MB | not tried; hold until a licence file is added | Creative (critique, audit), Builder (polish) |
| ui-ux-pro-max | none in this copy | Python search scripts (local data only, no network seen) | not tried; hold (attach only) | Creative, Builder |
| hallmark | MIT | 187 files, 15 scripts, 1 hook reference: needs full read | not tried | Creative (new pages, Next.js repo) |
| taste-skill | none | **40 MB, 1,631 files, 153 scripts, 4 hook refs**: high risk, heavy | not usable for now (too big to audit) | — |
| image-to-code, imagegen-frontend-web, imagegen-frontend-mobile, scroll-craft, brandkit | none | image generation = paid media (owner's go) | not tried; low priority | Creative, on request |

### Category C: Motion and micro-interactions (React/Framer, CSS) → Builder, Creative
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| accessible-animation | none | only `npx playwright screenshot` checks | not tried; ⭐ matches the reduced-motion rule | Builder (every animation) |
| micro-interaction, glassmorphism, 60fps-animation, page-transition-animation, svg-animation | none | same playwright checks, small (≈30 KB each) | not tried | Builder; Creative for direction |
| gsap-web, lottie-animation | none | adds npm deps (gsap); app uses framer-motion | not tried; low priority | Builder, only if briefed |

### Category D: Words and copy (FR + 6 languages) → Creative Brain, content
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| stop-slop | MIT | none: instructions only | not tried; **staged locally in `.claude/skills/`** | Creative, anyone writing user-facing text (apply by meaning in FR) |
| humanizer | MIT | already a user plugin (2.8.2): duplicate, don't add | not tried | Creative |

### Category E: Diagrams, decks, documentation → Master, Brain
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| archify | Apache-2.0 | 18 MB, 104 scripts | not tried | Brain (architecture docs) |
| diagram-design | none | 6.2 MB, 8 scripts | not tried | Brain, Master |
| anatomy | licence file | — | not tried; low | — |
| frontend-slides, slideshow | none | — | not tried; low (pitches, grants) | Master on request |

### Category F: Skill discovery → Lab only
| Skill | Licence | Risks found | Verdict | Sessions |
|---|---|---|---|---|
| find-skills | none | **runs `npx skills add <package>`**: installs from any source, against rule 11 | usable with limits: search only (`npx skills find`), never `add` | Lab only |

### Category G: Off-target for GoCivique (no 3D, video or audio in the product)
Video and motion engines: hyperframes, hyperframes-cli, hyperframes-registry, media-use, figma, remotion-to-hyperframes, duo, vox-explainer, prod-by-claude, session-story, day-in-my-life, x-posting-license, camera-3d-captions, remotion-best-practices + 13 remotion-* skills, cinetic, motion-canvas, manim-skill, ffmpeg-skill, p5-paint-animation, ascii-animation. Short-form video: short-form-video, caption-animation, lower-thirds, countdown-video, watch. 3D: img2threejs + 13 threejs-* skills. Audio: audio-to-midi.
Verdict: **not tried: off-target**. Keep in the private archive; attach only for a marketing-video brief.

### How sessions get on-hold skills: decided by the owner 2026-12-19, « Attach private repo »
Never copied into the public product repo. A session that needs one of these skills:
1. attaches `Braco3326/skills-collection` (read access) and clones it next to the project;
2. reads and follows **only** the `SKILL.md` of the skills named in its role card's « Skills » line;
3. does **not** register the whole repo as a skill root, because that would load all 81 skills and several of them start on their own;
4. announces « Outside skill in use: <name> » the first time (rule 11).

### Proposed « Skills » lines per session (for the Master to decide)
- 🧭 Master: superpowers/writing-plans, deep-scan, expert-council (attach), prompt-master
- 🧠 Brain (technique): expert-council, deep-scan, archify / diagram-design, engineering:architecture, engineering:system-design
- 🎨 Creative: impeccable, ui-ux-pro-max, stop-slop, humanizer, design:ux-copy, design:design-critique, design:accessibility-review
- 🧪 Lab: deep-scan, find-skills (search only), skill-creator, cowork-plugin-management
- 🏗️ Builder: superpowers (TDD, systematic-debugging, verification-before-completion), accessible-animation, micro-interaction, 60fps-animation, code-review, simplify
- 🗄️ Data: superpowers (TDD, verification), data:sql-queries, data:validate-data, product-tracking-skills (when analytics is briefed)
- 🛡️ Security: security-review, engineering:code-review, superpowers/requesting-code-review, deep-scan

## 6. To check

- Run `python3 .claude/skills/tekflow/check_skills.py --project . --listed …` on the owner's PC: skills there (gocivique-team, ui-ux-pro-max, maybe superpowers) are not visible from the cloud.
- Tekflow version: CHANGELOG 2.0.1 vs CLAUDE.md 2.0.2.
- `.claude/settings.json` pre-allows `Bash(git push *)`: conflicts with « no push without the owner's words ». Proposal for Security.
