# CAST — Release Policy

**Policy version: 1.0.0** (recorded on every decision; `RELEASE_POLICY_VERSION` in
`packages/release-engine/src/policy.ts`)

This document is the normative description of how CAST turns persisted inspection
evidence into a release decision. It is the companion to `INSPECTION_RULES.md` and
is kept honest by the code it describes (`packages/release-engine`, pure and
deterministic; `apps/server/src/evaluate.ts` for orchestration; the audit trail in
`packages/core`). If the code changes, this file changes with it.

**Golden rule: CAST never certifies a delivery as safe.** A READY decision is a
statement about evidence that exists and was checked — never a guarantee that the
delivery is correct, compliant, or risk-free. Every limitation listed in this
document and in `INSPECTION_RULES.md` applies to every decision CAST has ever
recorded.

---

## 1. Decision states

| Status | Meaning |
|---|---|
| `ready` | Every condition this policy demands is settled: requirements verified (or waived with policy permission), security coverage complete, no unresolved blocking findings, every finding has a decision, no unverified mandatory requirement, no release-critical limitation. |
| `needs_review` | The inspection settled, but something requires an explicit human decision or verification step. Every review item is listed with a machine-readable code and operator-facing message. |
| `blocked` | A condition in this policy is not met. Each blocking condition is listed; the reason is specific. CAST never invents a BLOCKED verdict from ambiguous evidence. |
| `not_evaluated` | No settled run exists (none queued, or an inspection is in flight, or the engine could not produce a decision from the evidence). `delivery.release_state` is NULL; nothing about release is implied. |

## 2. Precedence (first match wins)

The engine applies these tiers in order. A decision stops at the first tier that
produces a verdict:

| # | Condition | Verdict | Reason code |
|---|---|---|---|
| 1 | No settled inspection exists / an inspection is queued or running | NOT_EVALUATED | `no_inspection`, `inspection_in_progress` |
| 2 | Hard-blocking finding that is not resolved, not dismissed (dismissal never clears a hard block), or risk-accepted without policy permission | BLOCKED | `hard_block_unresolved`, `hard_block_dismissed`, `exception_not_permitted` |
| 3 | A mandatory requirement was **confirmed missing** (an explicit operator fact, not missing evidence) | BLOCKED | `mandatory_requirement_missing` |
| 4 | Unresolved Critical-severity finding (`criticalFindingsBlock`) | BLOCKED | `unresolved_critical` |
| 5 | Security-relevant coverage is incomplete (`requireSecurityCoverageComplete`): at least one file has unverified security content | NEEDS REVIEW | `incomplete_security_coverage` |
| 6 | Any remaining decision: the run failed; the delivery is empty; an unverified or needs-review mandatory requirement; an accepted hard-block exception not permitted… (see reason codes) | NEEDS REVIEW / BLOCKED per code | `run_failed`, `empty_delivery`, `mandatory_requirement_unverified`, `mandatory_requirement_needs_review`, `mandatory_waiver_not_permitted`, `coverage_incomplete`, `finding_needs_decision` |
| 7 | Everything settled | READY | `ready` |

*Confirmed absence vs. insufficient evidence is the load-bearing distinction.* "We
looked and it is not there" (mandatory requirement marked `missing` by the operator)
blocks. "We have not established that it is there" (requirement still `unverified`)
asks for review. Only explicit operator facts and deterministic engine results can
produce BLOCKED; ambiguity never does.

## 3. Reason codes (stable, machine-readable)

`no_inspection` · `inspection_in_progress` · `empty_delivery` · `run_failed` ·
`hard_block_unresolved` · `hard_block_dismissed` · `exception_not_permitted` ·
`mandatory_requirement_missing` · `mandatory_requirement_unverified` ·
`mandatory_requirement_needs_review` · `mandatory_waiver_not_permitted` ·
`incomplete_security_coverage` · `coverage_incomplete` · `unresolved_critical` ·
`finding_needs_decision` · `ready`

Codes are stable; messages are explanatory and may be reworded between versions.
Each blocking condition and review item carries the same refs (`findingIds`,
`requirementIds`, `fileIds`) so a decision is fully traceable.

## 4. Default policy v1.0.0

```
hardBlockRules:          docx|xlsx|pptx .macros.{vba_project, vba_data, active_x}
                         pdf.javascript.{open_action, document, page_action}
                         pdf.auto_actions.open_javascript
exceptionApprovableRules: []          (no hard block may be waived under policy v1)
criticalFindingsBlock:   true
requireSecurityCoverageComplete: true
allowWaivedMandatory:    true         (a waived mandatory requirement counts toward READY)
```

Design principles:

- **Hard blocks are a property of the rule id, never of severity alone.** Policy v1
  blocks only on content that can execute in the recipient's environment when the
  document is opened. A human decision never changes a hard block's status; the only
  escape is an ACCEPTED_RISK decision on a rule listed in `exceptionApprovableRules`,
  which is empty by default.
- **Every open finding requires a decision.** Under policy v1, an unhandled,
  non-hard-block, non-Critical finding produces `finding_needs_decision` and keeps the
  delivery out of READY until the operator records a decision (resolve / dismiss /
  accept risk). A future policy version may exempt low-signal rules; v1 is
  deliberately conservative: silence is never evidence of safety.
- **Waivers are on the record.** `allowWaivedMandatory: true` means a mandatory
  requirement explicitly waived (reason + actor + timestamp + policy version + audit
  event) counts toward READY. The waiver never deletes or alters the requirement.
- **Zero findings + incomplete coverage is never READY.** Coverage gaps (UNSUPPORTED /
  SKIPPED / FAILED) are reported as `unverifiedAreas` and, when security-relevant,
  produce `incomplete_security_coverage` → NEEDS REVIEW.

## 5. Finding triage

Findings are immutable: a finding is forever bound to the inspection run that
produced it. Triage is a separate, append-only record (`finding_decisions`) holding
the finding reference, kind (`resolved` | `dismissed` | `accepted_risk`), reason,
actor, timestamp and the policy version in effect. Recording a decision never edits
the finding; it is an operator decision attached to the evidence.

- `resolved` — the finding is addressed in the delivered work. Clears the condition.
- `dismissed` — the operator judges the finding to be no problem for this handoff.
  **A dismissal never clears a hard block.** It clears everything else.
- `accepted_risk` — the operator ships anyway, knowingly. For hard blocks this
  counts only if the rule is in `exceptionApprovableRules`; otherwise the block
  stands (`exception_not_permitted`). For non-hard-block findings it clears the
  condition and is listed among *accepted exceptions* on the decision record.

Every triage decision writes an audit event (`finding_decision_recorded`).
Decisions carry across re-inspections by content fingerprint:
`sha256({ ruleId, fileId, fileSha256|null, sorted evidence refs })` — so a finding
that disappears from a re-scan (because the file changed) also drops out of the
freshness fingerprint, while an unchanged finding keeps the operator's decision even
in a new run.

## 6. Requirement verification

Requirement statuses: `unverified` → (operator verifies) → `matched` (one or more
files associated) | `missing` (confirmed absent) | `needs_review` | `waived`.
`unverified` is the only initial state.

- **Matched** requires an explicit association — confirmed from deterministic
  filename-token *suggestions* (score ≥ 0.5, operator-confirmed) or manual selection.
  Filename similarity is a hint, never proof: a matched requirement is an operator
  fact, not an engine claim about contents.
- **Missing** is an explicit operator fact. It blocks release until the
  requirement is somehow satisfied (association recorded) or waived under policy.
  It must come from a person pressing the button, never from the engine guessing.
- **Needs review** asks for a look; it never blocks and never satisfies.
- **Waived** requires a reason (actor + timestamp + policy version) and counts
  toward READY only when the policy allows (`allowWaivedMandatory`).
- **Unverified** mandatory requirements produce `mandatory_requirement_unverified`
  → NEEDS REVIEW. Optional requirements never produce conditions.

The completion meter shows `required.satisfied / required.total` where
`satisfied = matched + (waived if policy allows)`.

## 7. Freshness, staleness and history

Every decision is an append-only record in `decision_records` carrying: delivery id,
run id + number + status, timestamp, policy version, status, the triggering
conditions (with refs), requirement completion, accepted exceptions, unverified
areas, and the **snapshot fingerprint** over (files id+sha256, requirement
statuses/waivers, effective triage decisions for findings in the latest settled
run). Any mutation — file added/removed, requirement re-verified/waived, triage
decision — invalidates the record: `delivery.release_state` drops to NULL and an
`release_decision_invalidated` audit event is written. The recorded decision is
never edited in place; re-evaluation appends a new record. A decision is displayed
as **current** only while its fingerprint matches the live snapshot
(`getDecisionFreshness`, recomputed on read); otherwise the UI shows it as stale
and demands re-evaluation before READY can be claimed again.

There is no API endpoint that sets READY. Evaluation can only be triggered; the
engine decides. `QUEUED`/`SCANNING` deliveries evaluate to NOT_EVALUATED with
`409`-shaped refusal guidance — the engine only consumes settled evidence.

## 8. Limitations (read before relying on a decision)

1. CAST inspects bytes. It cannot see: unrendered pixels (no OCR), encrypted or
   password-protected content (recorded as unverified security-relevant coverage,
   never as clean), un-instantiated embedded objects, or intent. Absence of
   findings is not proof of absence of problems.
2. Restricted-term scanning covers only text this pipeline genuinely extracts
   (PDF page text within the page cap, OOXML text parts, SVG text, UTF-8 plain
   text, normalized NFKD/case-folded). Un-scannable content produces a
   `restricted.scan` limitation finding — stated, never silenced.
3. Requirement verification is human at the decisive step: suggestions are
   filename-token candidates; a match/waiver/missing fact is an operator
   statement recorded with accountability, not machine certainty.
4. A waiver is a recorded acceptance, not a compliance verdict. An accepted risk
   is an accepted risk on the record — CAST does not judge whether it should have
   been accepted.
5. A READY decision reflects this policy version over this run's persisted
   evidence. Change the policy or the delivery and the decision is history.
6. **CAST does not guarantee a safe delivery.** It reduces avoidable mistakes and
   makes the remaining uncertainty visible and attributable.
