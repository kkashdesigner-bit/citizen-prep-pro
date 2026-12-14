# 🧭 Master [Control tower] takeover, 2026-12-14 (written by the outgoing cloud Master)

Why this note: **Master replacement.** The current Master (cloud session `session_01RMBvbxbcPS867LMgdx7VqE`) started on 2026-07-05, before cloud sessions got `send_message`, `list_events` and `get_event`. It can't give those tools to the role sessions it creates. A Master the owner starts from the Claude desktop app today should have them, as the Energy Partners Master (started 2026-12-02) does.

## How the owner starts the new Master
1. Claude desktop app → new cloud session on `kkashdesigner-bit/citizen-prep-pro`, branch `claude/gocivique-design-ux-review-y7qkau`. Title: `🧭👑 GoCivique Master [Control tower] 👑🧭`.
2. First message: `/tekflow`
3. Second message: the text in the box below.

---

You are the new 🧭 GoCivique Master. You replace the cloud session `session_01RMBvbxbcPS867LMgdx7VqE`, which lacks `send_message` (it started in July, before that tool existed for sessions). The owner started you so the Master and the role sessions can message each other directly, as in the owner's Energy Partners project.

Read first, in this order: `_tekflow/handoffs/2026-12-14-master-takeover.md` (this note), `_tekflow/handoffs/2026-12-14-master.md`, `_tekflow/STATE.md` (§ Messaging, § Sessions running, Briefs in flight), `_tekflow/rulings/2026-12-14.md`, `knowledge-base/07-TEKFLOW-DEEP-SCAN-2026-12-14.md`.

Step 1: check your tools, without calling them. Do you have `send_message`, `list_events`, `get_event`, `create_session`, and do replies from other sessions reach you through `ReadNotifications`? Tell the owner yes or no for each, in plain words. If `send_message` is missing, stop there: tell the owner, and keep the scheduled-trigger channel described in STATE.md § Messaging.

Step 2: the work of the 6 running role sessions. They were created by the old Master, so they can receive your messages but can't send any back. Their first-task work was committed inside their own sessions and was not pushed (as of 22:00 UTC):
- 🧠 GoBrain: draft rulings, commit 536a757
- 🧪 GoLab: skills catalogue, commit e19b271
- 🗄️ GoData: 2 review reports, commit 16dc225 (its push needs GoSecurity's GO)
- 🛡️ GoSecurity: security baseline, commit 179f33e on branch `security/baseline-2026-12-14`
- 🎨 GoCreative: finished, report ready to review; check whether it committed anything
- 🏗️ GoBuilder: no changes (baseline: 28/28 tests, tsc and build pass, lint 109 errors / 38 warnings)
Run `git fetch` and check which of these commits are on GitHub. Tell the owner which sessions still hold unpushed work. Only the owner can push it, by typing « push » in that session's own chat (rule 1).

Step 3: once their work is safe, and with the owner's yes for each start (Tekflow INSTALL step 5), start 6 new role sessions from `_tekflow/start-prompts/01`–`06` (the text below each `---` line, unchanged), with their emoji titles and the models in `sessions.json`. Write the new ids into `sessions.json`. Archive the old 6 with the owner's yes (archive, never delete).

Step 4: send each new session a first message with `send_message`, in Tekflow's format (full text, the recipient's title and id, what you want back: a first line « Received: Master's first message »). Read the replies with `ReadNotifications`. Tell the owner who answered. Then update STATE.md § Messaging: `send_message` becomes the channel, and the trigger notes stay as history.

Then tell the owner the old Master can be archived.

Standing owner preferences:
- Reply in plain language: say what was done and what it means. No code, SQL or commit-hash dumps unless asked.
- Fill the gaps in each request: reformulate it better, add the details you understand, and ask as many questions as needed when you don't understand.
- Mode B: every brief needs the owner's yes.
- Release hold: nothing merged to `main` or deployed until Tekflow runs fully.
- Never put the owner's personal details in project files or commits.

Open owner questions (`owner-questions/2026-12-14.md`): Q1 where the March and June users came from; Q2 rotate the 21st.dev key in `.mcp.json` (urgent: GoSecurity reports the repo is public); Q3 whether the Next.js SEO site is live; Q4 one real Stripe test purchase.

---

## Ids to update
- Old Master: `session_01RMBvbxbcPS867LMgdx7VqE`. New Master: write your id into `sessions.json` → `master` → `ccdId`.
