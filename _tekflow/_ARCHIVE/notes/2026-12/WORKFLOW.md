# Tekflow 2.0.1 + Superpowers — how work actually runs here

## Two ways to run (decided 2026-12-13)

- **Local mode — recommended for building.** Every session runs on the owner's computer, in the same project folder. Sessions message each other (Master ↔ roles), as the original Tekflow design intended. Start prompts: `start-prompts/00-master.md` and `01`–`06`. Setup and the messaging test: `LOCAL-SETUP.md`. The messaging tools document that sessions on the same computer can reach each other, but **this is not tested yet**. The first `roll call` (LOCAL-SETUP part D) is that test.
- **Cloud mode — the rest of this file.** Use it for jobs you start and walk away from. Prompt: `MASTER-PROMPT.md`.

## Cloud mode

A cloud session runs alone in its own container, so it cannot message other sessions (tested 2026-12-13: the existing role sessions were unreachable by name, on both models tried). In cloud mode the Master coordinates specialist **workers as subagents inside one session**, using the superpowers *principles* — dispatch a focused worker, review what it returns, verify before calling it done. This is superpowers-**informed**, not a full install of its apparatus: it does not add superpowers' separate ledger, worktree, or prompt-template machinery. The role identities, the control files, and all 34 safety rules stay the same.

## The model

- **The Master** stays the control tower: it holds the state, turns the owner's requests into briefs, dispatches workers, reviews what they return, holds the gates, and keeps the safety rules. It does not do a specialist's work in its own context.
- **Each role is a team of in-session worker agents** the Master dispatches. A worker never inherits the Master's history. The Master hands it a precise brief and reads back a short report (superpowers: `subagent-driven-development`, `dispatching-parallel-agents`). This is exactly how GoCreative wrote the announcement copy and GoSecurity reviewed the notifications migration in practice.
- **Separate cloud sessions are optional and async only (tested 2026-12-13).** Proven to work: the Master starts a worker session with a full brief as its opening task and reads the result from the session record and the git branch (this is how the live-site recon worker ran). Confirmed unavailable: live two-way chat between sessions — idle cloud workers are not reachable as peers, and a worker cannot message the Master back live. So a separate session takes a complete brief at creation and hands work back through the branch and the control files; the Master never waits on a live reply. (A trigger can deliver a follow-up prompt into an existing session, but the one-brief-per-session model does not need it.)

## Role → worker map

| Role | In-session workers (subagents) |
|---|---|
| 🧭 Master | go-sweeper (state), go-drift-checker (drift), go-brief-writer (briefs) |
| 🧠 GoBrain | go-architect (options + recommendation), go-researcher (sourced facts), go-fact-checker |
| 🎨 GoCreative | go-art-director (directions), go-copy-editor (words + tone, 7 languages), go-ux-reviewer (screens) |
| 🏗️ GoBuilder | go-implementer, go-test-writer, go-code-reviewer |
| 🗄️ GoData | go-schema-reviewer, go-migration-tester, go-privacy-checker |
| 🛡️ GoSecurity | go-gatekeeper (GO / NO-GO), go-secret-scanner, go-header-checker |
| 🧪 GoLab | go-skill-scout (read before install), go-trial-runner, go-catalog-keeper |

## The work loop (superpowers)

1. **brainstorming** — think any new or creative change through before building.
2. **writing-plans** — turn it into a plan of mostly independent tasks.
3. **subagent-driven-development** — the Master dispatches one worker per task, reviews each result for spec + quality, and keeps a ledger. **Implementers (code writers) run one at a time** — parallel coders on one branch collide (superpowers' rule). **Parallel workers** (`dispatching-parallel-agents`, capped at 2 at once unless the owner raises it — tekflow rule 17) are only for *independent investigation or review*, never for writing code.
4. **verification-before-completion** — evidence before any claim of "done"; a failing test is reported with its output.
5. **requesting-code-review / receiving-code-review** — an independent reviewer worker checks the change.
6. **GoSecurity gate** — go-gatekeeper gives GO / GO-with-notes / NO-GO before any push or deploy (rule 5).
7. **finishing-a-development-branch** — integrate once the gate passes and the owner has said go for anything outward.

## [Auto] stays on

[Auto] and superpowers' "continuous execution — make rulings, don't stall" are the same idea. Under [Auto] the Master and its workers do not pause for the owner: a technical decision is made and logged (a ruling, or a line in today's `owner-questions/<date>.md`), and the next task continues.

The hard stops are unchanged and override [Auto]. Work waits for the owner's own words only for: anything irreversible or destructive; anything security-sensitive; anything **outward** (push, deploy, merge to a pushed branch, publish, post, email, paid or media generation, account connectors); and a plan so broken every path is a guess. These are tekflow rules 1–11 and 27, and they match the superpowers stop conditions. So [Auto] speeds the work inside the branch; the live and outward gate is untouched.

## Retired

- In cloud mode only: live session-to-session messaging, and the assumption of six always-on sessions. Local mode keeps both.
- The per-session sweep of other live sessions. The Master's state now comes from git, the live site checked now, the control files, and worker reports.

## Kept

- All 34 shared safety rules in `MASTER-PROMPT.md`.
- The control files: `STATE.md`, `ACTIVE.md`, `ROLES.md`, `LEDGER.md`, `owner-questions/`, `rulings/`, `briefs/`, `handoffs/`.
- One area, one owner, and the gates.
