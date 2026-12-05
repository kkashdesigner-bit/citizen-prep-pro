---
name: deep-scan
description: >
  Deep multi-pass gap hunter and completeness engine. Use this skill whenever
  something needs to be complete, correct, production-ready, or fully thought
  through — even if it looks done. Triggers on: "find gaps", "what am I missing",
  "make this complete", "review this deeply", "is this production-ready",
  "check this skill", "what could break", "make this perfect", "deep review",
  "scan this", or any time Claude finishes building something complex and the
  user wants to verify it before shipping. This skill runs 4 escalating passes —
  each one designed to find what the previous pass was blind to — then proposes
  conflict-safe additions that make the system truly complete.
---

# /deep-scan
# Multi-Pass Gap Hunter & Completeness Engine

---

## CRITICAL: USE CLAUDE OPUS 4.6 FOR ALL DEEP PASSES

This skill requires maximum reasoning depth.
Every deep analysis pass (02 through 05) must use claude-opus-4-6.
Pass 01 (surface) may use claude-sonnet-4-6 for speed.

When running in Claude Code:
```
model: claude-opus-4-6  # for passes 02-05
```

When the skill reasons internally about gaps, it should think as Opus
thinks — slowly, adversarially, not satisficing.

---

## THE CORE PROBLEM THIS SKILL SOLVES

Why do gaps keep reappearing after "fixes"?

```
Root cause 1: Each review only finds VISIBLE gaps.
  Invisible gaps (integration failures, timing issues, missing
  edge cases) don't show up until production.

Root cause 2: Each pass finds symptoms, not causes.
  Fixing symptoms leaves the root gap. A new symptom surfaces later.

Root cause 3: No definition of "complete" was established.
  Without knowing what the target state looks like, there's no way
  to know when you've reached it.

Root cause 4: Additions from previous fixes weren't verified
  for new gaps they introduce. The fix creates a new problem.
```

This skill solves all four.

---

## EXECUTION SEQUENCE (mandatory order)

```
STEP 0: READ modules/00-artifact-classifier.md
        → Identify artifact type + define "complete" for this type
        → THEN: audit the definition itself (v2: poisoned definition fix)
        → Output: VALIDATED completeness definition

STEP 0b: COLLECT BUSINESS INVARIANTS (before any scanning)
        → Ask: what rules exist that are NOT written in code or schema?
        → These govern Pass 3 adversarial targets
        → Output: BUSINESS INVARIANT LIST

STEP 1: READ modules/01-pass-surface.md
        → Fast broad scan: what's visibly missing or wrong
        → Output: GAP LIST ALPHA

STEP 2: READ modules/02-pass-structural.md
        → Integration seams, data flow, state management, contracts
        → Output: GAP LIST BETA (new gaps only — not in Alpha)

STEP 3: READ modules/03-pass-adversarial.md
        → Actively try to break it using FORCING FUNCTIONS (v2)
        → Output: GAP LIST GAMMA (new gaps only)
        ⚠️  CONTEXT WARNING: By this pass, context is filling.
        Summarize Passes 1-2 into 5 bullet points before running Pass 3.
        Do not carry raw output forward — only the gap IDs and titles.

STEP 4: READ modules/04-pass-completeness.md
        → Benchmark against world-class implementations of this type
        → Output: GAP LIST DELTA (new gaps only)

STEP 5: READ modules/07-evolutionary.md  ← NEW in v2
        → Time-based gaps: migration, dependency rot, deployment topology
        → Output: GAP LIST EPSILON (new gaps only)

STEP 6: READ modules/08-epistemic.md  ← NEW in v2
        → Audit the evidence base itself: can I trust what I'm seeing?
        → Output: GAP LIST ZETA + EVIDENCE TRUST SCORE
        → This pass can DOWNGRADE confidence in findings from Passes 1-5

STEP 7: READ modules/05-synthesis.md
        → Merge all gap lists, find root causes, prioritize
        → Conflict detection includes temporal/resource contention (v2)
        → Output: COMPLETE GAP REPORT + ADDITION PROPOSALS

STEP 8: READ modules/06-verification.md
        → Score starts at 0 — increases only with verifiable test artifacts
        → Output: VERIFIED IMPLEMENTATION PLAN + CONFIDENCE SCORE
```

**Never skip a pass.** Each pass finds what the previous one is structurally
blind to. The two new passes (07, 08) specifically address epistemic false
closure — the v1 failure where the scan looked rigorous but was wrong about
what it had actually seen and proven.

**Context management between passes (v2 fix for Pass 3 slump):**
Before every pass after Pass 2, compress previous pass output to:
- Gap count and IDs only (titles, no descriptions)
- Carry full gap details only for CRITICAL and HIGH severity
- Medium/Low: carry ID + one-line title only
This prevents "lost in the middle" syndrome degrading adversarial quality.

---

## SCRATCHPAD SCHEMA (v2 — extended)

Initialize and maintain throughout all passes:

```json
{
  "artifact_type": null,
  "completeness_definition": [],
  "definition_audit_passed": null,
  "business_invariants": [],
  "gap_list_alpha": [],
  "gap_list_beta": [],
  "gap_list_gamma": [],
  "gap_list_delta": [],
  "gap_list_epsilon": [],
  "gap_list_zeta": [],
  "all_gaps_merged": [],
  "root_causes": [],
  "addition_proposals": [],
  "verified_additions": [],
  "rejected_additions": [],
  "evidence_trust_score": null,
  "confidence_score": null,
  "test_artifacts_generated": [],
  "context_summaries": {}
}
```

Gap entry format:
```json
{
  "id": "GAP-001",
  "pass": "alpha|beta|gamma|delta",
  "title": "short name",
  "description": "what is missing or broken",
  "root_cause": "WHY this gap exists (not what it is)",
  "severity": "CRITICAL|HIGH|MEDIUM|LOW",
  "type": "missing|broken|incomplete|unsafe|conflicting|brittle",
  "location": "exact file:line or component or module",
  "evidence": "what specifically proves this gap exists",
  "affects": "what breaks or degrades if this gap remains"
}
```

---

## OUTPUT FORMAT

After all passes complete, produce this report:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
DEEP SCAN REPORT: [Artifact name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Artifact type:    [code / skill / architecture / system]
Completeness def: [what "done" means for this artifact]

GAPS FOUND:
  🔴 CRITICAL: [N] — production-blocking
  🟠 HIGH:     [N] — significant degradation
  🟡 MEDIUM:   [N] — quality/reliability issues
  🔵 LOW:      [N] — polish and optimization

PASS BREAKDOWN:
  Pass 1 (Surface):        [N] gaps
  Pass 2 (Structural):     [N] gaps — missed by Pass 1
  Pass 3 (Adversarial):    [N] gaps — missed by Passes 1-2
  Pass 4 (Completeness):   [N] gaps — missed by Passes 1-3

ROOT CAUSES IDENTIFIED: [N]
  [list root causes — not symptoms]

VERIFIED ADDITIONS: [N]
  Each addition: tested for conflicts, verified to work

CONFIDENCE SCORE: [0-100]%
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Then: full gap cards, then addition proposals, then verification results.

---

## KNOWN OASIS TECHNOLOGY PATTERNS

When scanning Oasis projects, apply these known gap patterns that have
appeared repeatedly across projects. Check these specifically in every scan:

```
RECURRING GAPS (seen across Bar App, Bloghead, Philosopher AI, OasisDE):

AUTH-RECUR-01: Route handler exists without auth dependency
AUTH-RECUR-02: Service role key used where anon key is sufficient
DATA-RECUR-01: Sequential integer IDs instead of UUIDs (DSGVO risk)
DATA-RECUR-02: PII in log statements
DATA-RECUR-03: Missing ON DELETE CASCADE on related tables
API-RECUR-01:  No rate limiting on public endpoints
API-RECUR-02:  Stack traces in error responses
API-RECUR-03:  CORS allow_origins=["*"] with credentials
PAY-RECUR-01:  Stripe webhook without signature validation
PAY-RECUR-02:  Price/amount taken from request body
SKILL-RECUR-01: Module loaded but evidence tier not applied
SKILL-RECUR-02: Tool call output not bounded before reading
SKILL-RECUR-03: No skip/not-assessed tracking for budget exhaustion
```

These are checked in EVERY scan, regardless of artifact type.
