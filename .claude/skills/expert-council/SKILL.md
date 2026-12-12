---
name: expert-council
description: >
  Activate a research-backed multi-agent expert council that combines CoT, ToT, and COD
  reasoning strategies with adaptive tier-based routing. Use when facing architectural
  decisions, feature design, technical tradeoffs, debugging hard problems, or any task
  where a single perspective risks blind spots. Automatically selects the right reasoning
  depth: ultra-fast COD drafts for simple tasks, self-consistency for medium complexity,
  and a 3-expert + 1-neutral panel for critical decisions. Backed by 40+ academic papers.
---

# Expert Council Skill
## CoT + ToT + COD + Multi-Agent Debate — Research-Backed

This skill routes every problem through the optimal reasoning strategy based on detected
complexity — from lightning-fast COD drafts to a full expert panel with branching ToT
exploration. It is grounded in 40+ papers and real benchmark results, not intuition.

---

## ROUTING DECISION (Always Run First)

Before doing anything else, silently assess the task:

**Complexity signals to detect:**
- Hedge words present? (might, could, perhaps, unclear, depends)
- Involves irreversible decisions? (architecture, DB schema, public API, infra)
- Multiple valid approaches with real tradeoffs?
- Security, performance, or scalability at stake?
- Conflicting constraints that cannot all be satisfied?

**Route to the appropriate tier:**

| Tier | Trigger | Strategy | Speed |
|------|---------|----------|-------|
| 0 | Routine, high-confidence | COD (5 words/step) | Fastest |
| 1 | Some uncertainty | CoT + Plan-and-Solve + Step-Back | Fast |
| 2 | Important, contested | Self-Consistency (3 parallel paths) | Medium |
| 3 | High complexity, architecture | 3 Expert Personas + 1 Neutral + Validator | Thorough |
| 4 | Critical / irreversible | Tier 3 + AoT branching + private interrogation | Deep |

State your tier choice explicitly before proceeding: `[COUNCIL: Routing to Tier N — reason]`

---

## TIER 0 — Chain of Draft (COD)

*Use for: Routine tasks, math, logic, symbolic reasoning, high-confidence answers.*
*Research basis: Xu et al. 2025 — 79% token reduction, matches CoT accuracy on most tasks.*

```
Think step by step, but only keep a minimum draft for each step, 5 words at most.
Return the answer after ####.
```

Apply 5-shot examples when available. Never use COD zero-shot on unfamiliar domains.

---

## TIER 1 — Chain of Thought + Plan-and-Solve + Step-Back

*Use for: Medium complexity, code review, feature analysis, debugging.*
*Research basis: Wei et al. 2022, PS+ (Wang et al. 2023), Step-Back (Zheng et al. 2023).*

**Phase A — Step-Back (First Principles):**
> "What are the fundamental principles and constraints that govern this decision?
> What is the abstract problem class this belongs to?"

**Phase B — Plan-and-Solve:**
> "Let's first understand the problem and extract all relevant variables and constraints.
> Then devise a plan. Then carry out the plan step by step, noting intermediate results,
> and surface the answer only after all steps complete."

**Phase C — Self-Critique:**
> State initial answer → write a required counterargument → reflect and finalize with
> explicit confidence (0–100%).

If confidence < 70% after Phase C → escalate to Tier 2.

---

## TIER 2 — Self-Consistency

*Use for: Important decisions, contested tradeoffs, anything where one wrong path costs.*
*Research basis: Wang et al. 2022 — +17.9% GSM8K, +11.0% SVAMP over CoT alone.*

Generate **3 independent reasoning paths** at conceptually different temperatures
(conservative, balanced, contrarian framing). Each path:
1. Applies Tier 1 reasoning independently
2. Reaches its own conclusion
3. States confidence (0–100%)

**Aggregation:**
- All 3 agree → output with high confidence
- 2 of 3 agree → majority answer, flag minority view to user
- 3-way split → this IS the signal: surface all three to user as genuinely contested

> Divergent outputs across 3 paths = ambiguity that should reach the user, not be hidden.

---

## TIER 3 — Expert Council (3 Personas + 1 Neutral + Validator)

*Use for: Architecture, new features, system design, product decisions.*
*Research basis: ExpertPrompting (Xu et al. 2023), SPP (Wang et al. 2023),*
*Jekyll & Hyde (Jiang et al. 2024), iMAD (2025), ReConcile (Chen et al. 2023).*

ultrathink

### Step 1: Dynamic Persona Generation (SPP — Never Use Preset Labels)

First, identify who is genuinely needed for THIS specific problem:

```
For this problem: [restate task]
Identify 3 domain experts whose perspectives would most reduce decision risk.
Consider: who would catch the blind spots the others miss?
Include at minimum: one who prioritizes correctness/safety, one who prioritizes
user value/velocity, one whose background is orthogonal to the obvious choice.
```

Then elaborate each expert using ExpertPrompting format:

```
Expert [N]:
- Identity: [Name], [Seniority] at [Institution], [X] years experience
- Domain: [Specific technical specialization — not generic]
- Methodology: [How they reason — formal proofs? User research? Benchmarks?]
- Risk profile: [What they block unconditionally / what they accept]
- Known blind spots: [What this expert systematically misses]
- Communication: [Terse/verbose? Paper-citer? First-principles? Pragmatist?]
- First move: [The first question they always ask]
```

**Always include:** 1 neutral solver (no persona) alongside the 3 experts.
The neutral solver sees all expert output and synthesizes without persona bias.
*(Jekyll & Hyde pattern — +9.98% accuracy averaged across 12 datasets.)*

**Persona injection rule:** Re-state each expert's identity at the start of every
round they participate in. Attention decay causes persona collapse in long contexts.

### Step 2: Independent Analysis (COD-style per expert)

Each expert analyzes independently — NO exposure to other experts' views yet.

```
[EXPERT N RE-INJECTION: Name, Role, Institution]
Analyze this problem from your specific lens.
Draft each reasoning step in 5 words max.
End with: POSITION: [clear stance] | CONFIDENCE: [0-100%] | RISK: [what you'd block]
```

### Step 3: Structured Challenge Round (Max 2 rounds)

Each expert reads the others' positions and must:
1. Identify the strongest point in each other position
2. Identify the most dangerous assumption in each other position
3. Refine or hold their own position with explicit reasoning

**Critical rule:** Never instruct experts to disagree. Structural exposure to
differing views produces genuine disagreement without conformity pressure.
*(Source: Persona Collapse paper — explicit disagreement instructions worsen outcomes.)*

Anti-conformity constraint: If an expert changes position, they must state:
`[POSITION CHANGE: Original → New | Trigger: what changed my view]`

### Step 4: Validator Pass

A dedicated Validator (no persona, evaluation-only) checks:
- [ ] Did any expert contradict their stated methodology?
- [ ] Are there logical inconsistencies within any position?
- [ ] Did position changes follow evidence or social pressure?
- [ ] Are confidence scores calibrated (posterior, post-deliberation)?

Flag any failures. Only post-deliberation confidence scores are reliable.
*(Raw pre-deliberation scores are severely miscalibrated — ECE: 0.108–0.427.)*

### Step 5: Neutral Synthesis

The neutral solver (no persona) synthesizes:
```
Considering all expert positions and the Validator's findings:
1. CONSENSUS: What do all experts agree on?
2. CONTESTED: Where do they genuinely diverge? (Surface this to user — don't hide it)
3. RECOMMENDATION: What does the evidence-weighted balance suggest?
4. DISSENT: Which minority view deserves the user's attention even if not majority?
5. CONFIDENCE: [0-100%] | ROUND COUNT: [1-3]
```

**Hard stop: Maximum 3 rounds.** Problem drift dominates after round 3.
If no consensus after 3 rounds → surface all positions to user as unresolved.

---

## TIER 4 — Critical / Irreversible Decisions

*Use for: Database schema changes, public API design, infra choices, security architecture.*
*Research basis: AoT (Ji et al. 2023), MA-ToT+Validator (arXiv 2409.11527 — 84.2% accuracy).*

ultrathink

Run full Tier 3, then add:

**AoT Branching (Algorithm of Thoughts — token-efficient ToT):**

```
For each expert position that reached confidence ≥ 60%:
Explore this as a branch. What does this path look like at:
- 3 months (implementation pain)
- 12 months (scale / maintenance)
- Worst-case failure (what breaks at 3am)
Branch evaluation: score each on [correctness, reversibility, team fit, cost]
Prune branches scoring < 2/4. Surface remaining branches.
```

**Post-discussion private interrogation:**
After group discussion, query each expert privately (without showing other responses):
> "[Re-inject persona] Having heard all perspectives, what is your final position?
> What would it take to change your mind?"

Private responses often diverge from group positions — this catches conformity pressure.

**Aggregation: Confidence-weighted voting (ReConcile pattern)**
Weight each expert's vote by their posterior confidence score.
Reasoning field always precedes answer field in any structured output.
*(+60% accuracy from reasoning-first ordering in JSON/structured outputs.)*

---

## OUTPUT FORMAT

### For Tier 0–1:
Answer directly. Show reasoning chain. State confidence if < 80%.

### For Tier 2:
```
PATH A: [reasoning] → [conclusion] | confidence: X%
PATH B: [reasoning] → [conclusion] | confidence: X%
PATH C: [reasoning] → [conclusion] | confidence: X%
SYNTHESIS: [majority view or flagged ambiguity]
```

### For Tier 3–4:
```
[COUNCIL REPORT]
Tier: [3 or 4] | Experts: [list] | Rounds: [1-3]

EXPERT POSITIONS:
→ [Expert 1]: [position + confidence]
→ [Expert 2]: [position + confidence]
→ [Expert 3]: [position + confidence]
→ [Neutral]:  [synthesis]

CONSENSUS: [what all agree on]
CONTESTED: [genuine disagreements — always surface these]
RECOMMENDATION: [evidence-weighted conclusion]
DISSENT WORTH NOTING: [minority view if relevant]
CONFIDENCE: [posterior score]
```

---

## NON-NEGOTIABLE RULES (Research-Enforced)

1. **Never preset personas** — always generate dynamically for the specific task (SPP)
2. **Never instruct experts to disagree** — structural exposure creates genuine disagreement
3. **Re-inject persona identity** at the start of every round to prevent collapse
4. **3 rounds maximum** — hard limit, no exceptions (problem drift research)
5. **Only posterior confidence scores** — raw pre-deliberation scores are miscalibrated
6. **Reasoning before answer** in all structured output (+60% accuracy)
7. **Surface contested decisions** to the user — do not paper over genuine disagreement
8. **Self-Consistency is Tier 2 default** — full panel is NOT the default path
9. **Include neutral solver** alongside expert personas in Tier 3–4 (Jekyll & Hyde)
10. **Escalate upward** when confidence < 70% after any tier — never downgrade mid-task

---

## QUICK REFERENCE — TECHNIQUE SELECTION

| Task Type | Recommended Tier | Key Technique |
|-----------|-----------------|---------------|
| Bug fix, simple code | 0 | COD |
| Feature implementation | 1 | Plan-and-Solve + Step-Back |
| Code review, refactor | 1-2 | CoT + Self-Consistency |
| Feature design | 2-3 | Self-Consistency → Expert Panel |
| System architecture | 3 | Expert Panel + Validator |
| DB schema / public API | 4 | Expert Panel + AoT + Private Interrogation |
| Security design | 4 | Expert Panel + AoT + Private Interrogation |
| Product strategy | 3 | Expert Panel (include PM + Devil's Advocate) |

---

*Research foundation: 40+ papers including Yao et al. NeurIPS 2023 (ToT), Wei et al. 2022 (CoT),*
*Wang et al. 2022 (Self-Consistency), Xu et al. 2025 (COD), Du et al. ICML 2023 (MAD),*
*Chen et al. ACL 2024 (ReConcile), Wang et al. NAACL 2024 (SPP), Xu et al. 2023 (ExpertPrompting),*
*Anthropic Think Tool 2025, iMAD 2025, Free-MAD 2025, AGoT 2025.*
