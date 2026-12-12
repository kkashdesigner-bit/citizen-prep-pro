@AGENTS.md
@STATUS.md

# GoCivique: Claude notes (Tekflow)

This project runs with Tekflow 2.0.1. Every session reads, before any work:
1. `_tekflow/RULES.md`: the shared rules. They win over anything else in this file.
2. `_tekflow/ROLES.md`: who owns what. Work only in your own area.
3. `_tekflow/ACTIVE.md`: what is live, active, parked or on hold.

The Master's prompt is `_tekflow/MASTER-PROMPT.md`. The owner's guide is `_tekflow/HOW-IT-WORKS.md`.
The consolidated knowledge base is `knowledge-base/` (start at its README).
