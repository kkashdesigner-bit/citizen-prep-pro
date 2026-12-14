# Run Tekflow on your own computer — setup checklist

Why local: when every session runs on the same computer, they can message each other. The Master sends a demand, the role session receives it, works, and answers back. A cloud session runs alone in its own container, so it can't do that (tested 2026-12-13).

Do parts A–C once. Part D is the test that proves messaging works. Part E is daily use.

---

## A. Install the tools (once, ~20 min)

- [ ] **Node.js 20 LTS or newer** from nodejs.org. Check in PowerShell: `node -v`
- [ ] **Git.** Check: `git --version`
- [ ] **Claude Code**, from the official page only (rule 11): https://code.claude.com/docs — either the **Claude Desktop app** (Code tab) or the terminal version. Sign in with the same Claude account you use on claude.ai.
- [ ] **Keep the computer awake while sessions work:** Windows Settings → System → Power → "When plugged in, put my device to sleep after" → **Never**. If the computer sleeps, every session stops.

## B. Get the project ready (once, ~15 min)

- [ ] Open PowerShell in your local `citizen-prep-pro` folder (a clone of `kkashdesigner-bit/citizen-prep-pro`, not a fork).
- [ ] Make sure it's clean: `git status`. If it lists changes, commit them first.
- [ ] Sign in with the same account you use on claude.ai: `claude auth login` (an API key won't work for the next step).
- [ ] **Bring the cloud Master to your computer** (this is called teleport). It downloads the branch with all the latest work and loads the Master's conversation:
  ```
  claude --teleport session_01RMBvbxbcPS867LMgdx7VqE
  ```
  Or, on claude.ai/code: open that session's menu → **Open in → Terminal (copy command)** and paste it.
  Notes: the cloud copy stays as it is, and new work on your computer stays on your computer. A long conversation arrives as its summary, but all the work is in the files. The docs don't say whether teleport works in plain Windows PowerShell; if it fails, run it in WSL or use the Claude Desktop app. **Don't teleport the old role sessions into this folder**: teleport switches the folder to each one's branch. Open the roles fresh in part C instead.
  If you don't want the old conversation, skip teleport and just get the branch: `git fetch origin`, `git checkout claude/gocivique-design-ux-review-y7qkau`, `git pull`.
- [ ] **No `.env` needed to run the app:** it falls back to the project's public Supabase address and key (safe, by design). Add a `.env` only if you want to point at a different project.
- [ ] Install and check that everything works:
  ```
  npm ci
  npm run build
  npm test
  ```
  Expected: the build succeeds and 28 tests pass (that's what the cloud check found on 2026-12-13).
- [ ] **Connectors:** start `claude` in the folder and type `/mcp`. Your claude.ai connectors (Supabase, Vercel, Stripe) should be listed once you're signed in. If one is missing, add it there. **Don't paste any token into `.mcp.json`**, because that file is committed to git.

## C. Open the sessions (~10 min)

One window per session, every one opened **in the project folder**.

- [ ] **Use the same permission mode in every window** (for example all in auto, or all in default). If one session runs in a different mode, messages sent to it wait for your approval in that window instead of arriving straight away.
- [ ] Open them in this order. For each one, paste everything below the `---` line of its file in `_tekflow/start-prompts/`:

  | # | Session | Start prompt | Open it |
  |---|---|---|---|
  | 1 | 🧭 Master [Control tower] | `00-master.md` | always, first |
  | 2 | 🛡️ GoSecurity [Security] | `06-security.md` | for v2 from day one |
  | 3 | 🗄️ GoData [Data] | `05-data.md` | for v2 from day one |
  | 4 | 🏗️ GoBuilder [App] | `04-builder.md` | for v2 from day one |
  | 5 | 🧠 GoBrain [Technique Brain] | `01-brain.md` | when a technical decision comes up |
  | 6 | 🎨 GoCreative [Creative Brain] | `02-creative.md` | for design and wording work |
  | 7 | 🧪 GoLab [Lab] | `03-lab.md` | only to try a new skill |

  Start with sessions 1–4. Each open session uses your plan's usage, so open 5–7 only when you need them, and close them afterwards.
- [ ] Rename each window to its title (for example `🏗️ GoBuilder [App]`) so you can spot it. The title is just for you. The Master finds the sessions by itself in part D.
- [ ] Each role session does a read-only first look and reports to you. Wait for all of them to finish before part D.

## D. Test the messaging (the proof)

- [ ] In the **Master** window, type: **`roll call`**
- [ ] What you should see:
  1. The Master lists the open sessions and sends each one: *"Tekflow roll call from the Master: which role are you?"*
  2. **In each role window**, that message appears, and the session answers with its title.
  3. **In the Master window**, the answers arrive, and the Master shows you a table: role → answered yes/no.
- [ ] Then send one real test brief through the Master (for example "GoBuilder: run the tests and tell me the result"). In the GoBuilder window, the first reply line should be **"Received: …"** before it starts working, then the result arrives back in the Master window.

If a session doesn't answer:

| Problem | Fix |
|---|---|
| The session isn't listed | It isn't open, or it was opened in another folder. Reopen it in the project folder and type `roll call` again in the Master. |
| The message is "waiting for approval" in the role window | That window runs in a different permission mode. Make them all the same, or approve it there. |
| No answer after a few minutes | The session may be busy with a long task. Messages are delivered at its next step. Look at that window. |

## E. Daily use

- Talk to the **Master**. It writes the brief, shows it to you, sends it on your **yes**, and tells you when the session reports back.
- You can still type in any role window directly when you want to.
- **Push and deploy stay yours:** you say them yourself, in the chat of the session that acts (rules 1 and 5).
- **[Auto]** works as before: the Master keeps the sessions moving and parks questions in `_tekflow/owner-questions/<date>.md`.
- At the end of the day, ask the Master for a handoff, then close the windows you don't need.
- After a crash or a computer change, run `node _tekflow/recover-check.mjs` (read-only) and tell the Master the result.
