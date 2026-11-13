# CAST — Phase 3 Verification Record

**Date:** 2026-11-12 · **Scope:** Phase 3 "Release Intelligence" (audit 9bf6d29,
implementation through Checkpoint I) · **Verdict:** all checks below pass on the
tree as committed; limitations are stated, none are waived.

This record exists because Phase 3 changes what CAST claims. Claims about evidence
must themselves be evidenced. What follows is what was actually checked, how, and
what remains unverified.

---

## 1. Static and unit verification

- `bun run typecheck` — strict `tsc --noEmit` across all 8 workspaces, green.
- `bun test` — **437 tests / 24 files, 0 failures** (includes the Phase 3 suites
  listed below; 1458 expect() calls).

Phase 3 test suites (engine + persistence + API):

| Suite | What it pins down |
|---|---|
| `packages/release-engine/src/evaluate.test.ts` | Full decision matrix: precedence tiers 1–7, every reason code, every status, NotEvaluated paths, hard-block dismissal never clears, accept-risk exception handling, waiver semantics, empty delivery, incomplete security coverage |
| `packages/release-engine/src/fingerprint.test.ts` | Freshness fingerprints, decision carry-over across re-inspections by content fingerprint, staleness detection |
| `packages/core/src/triage.test.ts` | Append-only triage records, mandatory reason enforcement, actor/timestamp/policy-version persistence |
| `packages/core/src/decision-history.test.ts` | Append-only decision records, release_state cache transitions, invalidation events |
| `packages/core/src/suggest.test.ts` | Filename-token suggestions: determinism, score threshold (0.5), no auto-confirmation |
| `apps/server/src/evaluate.test.ts` | Orchestration: in-progress refusal, snapshot assembly, NOT_EVALUATED persistence |
| `apps/server/src/http.test.ts` | Endpoint contracts: validation, ownership checks, 409 during scan, no endpoint to set READY, audit events on every mutation |
| `apps/server/src/scan.test.ts` | Restricted-term scan: detection with evidence, `restricted.scan` limitation on un-scannable content, normalization (NFKD, case-fold) |

## 2. End-to-end browser verification (real Chrome)

Driver: Playwright 1.65.0 driving system Chrome, scratch harness outside the repo
(`%TEMP%\opencode\cast-phase3-verify`), fixtures synthesized by `@cast/synth`
(p3-statement.pdf, p3-budget.xlsx, p3-appendix.pdf containing a restricted term,
p3-letter.docx). Full user flow driven through the real UI against a scratch data
directory; API and web verified together via the Vite proxy.

**Result: 27/27 checks pass; 0 console errors; 0 page errors; 0 failed API
requests.** Verified end-to-end:

create delivery (restricted term "bluefin") → upload 3 files → inspection
settles complete → `restricted.term` finding surfaced with evidence → three
deliverables added, all unverified → suggestion-based confirmation matches Statement
of work and Budget spreadsheet → Certificate of insurance **marked missing** via
confirm strip → **BLOCKED** (`mandatory_requirement_missing`, blocking condition
names the requirement) → **waiver recorded** with reason → **NEEDS REVIEW** on the
open finding → dismissal via triage UI **recorded with reason + policy version** →
**READY TO RELEASE** once every finding had a decision → **history shows one record
per evaluation** → adding a new deliverable **invalidates READY** (stale banner +
header badge returns to NOT EVALUATED) → re-evaluation yields **NEEDS REVIEW**
(unverified mandatory) → API cross-checks agree with the UI on decision, freshness,
history (4 records) and audit events (`release_decision_recorded`,
`finding_decision_recorded`, `requirement_matched`, `requirement_waived`).

Screenshots: `screens-phase3/01…12` in the scratch directory (not committed;
verification artifacts). The workspace screens were checked visually for the
design language (charcoal/brass/mono, no placeholder states).

### Bugs the browser verification caught (all fixed)

1. Workspace reload unmounted the tree → all subpanel/form state destroyed on
   every change. Fixed: `if (loading && !bundle)` skeleton guard only on first load.
2. Engine emits multiple `finding_needs_decision` reasons with identical codes →
   duplicate React keys (55 console errors). Fixed: `key={code-index}`; 0 errors
   after.
3. Findings panel header counted `open/decided` from `finding.status`, which never
   changes on triage → misleading permanent counts. Fixed: header now reports
   `N findings · M triaged` from the decisions log; triage subpanel stays open
   after recording so the operator sees the decision land.
4. Release-decision panel's main verdict vs. history badges were indistinguishable
   to DOM queries — a stable `data-testid="decision-current-verdict"` now anchors
   the current verdict.

### What the browser verification did *not* cover

- Only the happy path per screen; no keyboard-only navigation audit or screen-reader
  pass of the new panels (the confirm strips move focus to the confirm control, but
  this is not a formal accessibility audit).
- The restricted-content limitation path (`restricted.scan`) is exercised in unit
  tests, not re-run in the browser.
- Performance with large packages was not measured.
- Playwright drove headless Chrome; no other browsers were exercised.

## 3. Security properties verified

- Every Phase 3 mutation writes audit events; ownership checks on all mutations;
  Zod at every boundary; no client-supplied verdict is ever accepted; there is no
  API to set READY; QUEUED/SCANNING ⇒ NOT_EVALUATED/409.
- Decision history is append-only; re-evaluation never mutates prior records;
  any change invalidates the current decision; READY after a change requires a new
  evaluation.
- Hard blocks (macro/JavaScript rules) cannot be dismissed; acceptance requires
  policy-listed rules (`exceptionApprovableRules`, empty in v1).

## 4. Known limitations (honest)

- CAST inspects bytes. It cannot prove absence of problems; absence of findings is
  not proof of absence of problems. Unsupported/unverified content is a recorded
  limitation, never a pass.
- Suggested requirement matches are filename-token candidates below certainty by
  construction; the human association is the fact of record.
- Verification fixtures are synthetic (`@cast/synth`). Real-world documents with
  pathological producers were not used.
- Phase 3 does not build the RELEASE (manifest/report) stage; decisions are
  inspectable in-app and via API, not exported.

**CAST does not guarantee a safe delivery.** Phase 3 makes the decision machinery
deterministic, explainable and auditable; it does not make deliveries safe.
