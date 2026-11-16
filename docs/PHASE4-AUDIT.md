# CAST — Phase 4 Checkpoint A: Repository Audit

**Date:** 2026-11-15 · **Branch:** `phase4-package-intelligence` · **Scope:** what
exists today, what is missing, and the consequences for the Phase 4 "package
intelligence" design. Point-in-time audit; `ARCHITECTURE.md` remains the as-built
source of truth. Everything below was verified against source, not documentation.

## 1. What already exists (verified in code)

| Area | State | Where |
|---|---|---|
| Finding model with **multi-file evidence** | built | `packages/shared/src/index.ts` — `EvidenceSchema { fileId, locator?, excerpt?, source }`; `FindingSchema.evidence` is already an **array**; `Finding.fileId` is `z.string().nullable()` (the comment literally says "null for package-level findings"); `Finding.runId` nullable binds findings to a run; `FindingCategory` already contains `Version`, `Consistency`, `Anomaly`, `Scope`, `Limitation`; `InspectionKind.Verified \| Inferred` exists |
| Coverage model (PASSED/FINDINGS/UNSUPPORTED/SKIPPED/FAILED, `securityRelevant` gaps) | built, persisted per file | `packages/shared/src/coverage.ts`; `computeCoverage` + `InspectionRecorder` in `packages/inspectors/src/framework.ts` |
| Scan lifecycle + append-only run history | built | `scan_runs` / `scan_file_results` tables; `ScanService` (`apps/server/src/scan.ts`): QUEUED → SCANNING → COMPLETED \| COMPLETED_WITH_ERRORS \| FAILED; orphaned runs settled FAILED at boot (`recoverInterruptedScans`); `complete` computed from recorded files, never supplied |
| Run carries `rulesApplied` + `limitations` | built | `ScanRunSummary.rulesApplied: string[]` (aggregated from per-file check `findingRules` in `recomputeScanRun`) and `limitations: string[]` (merged at `finishScanRun`) — both persisted in `scan_runs` and exposed on the run |
| Findings persisted per run, never deleted on rescan | built | `appendFindings(deliveryId, findings, runId)` → `findings` table with `run_id`; `listFindingsByRun`; `getSettledFindings` (latest settled run) |
| Triage carry-over by content fingerprint | built | `findingFingerprint(finding, fileSha256)` = SHA-256 of `{ ruleId, fileId, fileSha256, evidence(fileId/locator/excerpt sorted) }` (repository.ts:214); append-only `finding_decisions`; effective decision resolved per fingerprint; decisions re-recorded against a changed file content simply don't match |
| Decision freshness / staleness | built | `fingerprintInputOf(deliveryId)` = files(id+sha256) + requirements(id,label,required,matchedFileIds,confirmed,status,waiver) + **effective triage decisions for the latest settled run's findings** → `contentFingerprint`; `getDecisionFreshness` compares on read; every mutation (file add/remove, requirement change, triage) calls `invalidateReleaseDecision` → `release_state` NULL + `release_decision_invalidated` audit event |
| Pure release engine + policy v1.0.0 | built | `packages/release-engine` (no I/O): precedence 1–7, `hardBlockRules` (OOXML macros + PDF JavaScript only), `exceptionApprovableRules: []`, `criticalFindingsBlock: true`, `requireSecurityCoverageComplete: true`, `allowWaivedMandatory: true`; any unresolved non-hard-block, non-Critical finding → `finding_needs_decision` → NEEDS REVIEW |
| Evaluation orchestration | built | `apps/server/src/evaluate.ts` — snapshot assembled **only from persisted state** (files, latest settled run, security gaps from checks, findings with fingerprints + effective decisions, requirements); refuses while a scan is in flight (`in_progress`) |
| **Bounded text extraction from raw bytes** (the key reusable asset) | built | `packages/inspectors/src/restricted.ts` (Phase 3): PDF page text via pdfjs-dist (300-page cap), OOXML text parts via `@cast/archive` (8 MiB/part, 64 MiB aggregate), SVG text elements, UTF-8 plain text (16 MiB cap); per-segment **locators** ("page 3", "word/document.xml paragraph 12", "xl/worksheets/sheet1.xml B4"); `normalizeForRestrictedScan` (NFKD → strip combining marks → lowercase → collapse whitespace); un-extractable content → explicit `restricted.scan` limitation finding, never silence |
| Delivery brief + recipient + restricted terms | built | `DeliverySchema { name, recipient, brief, restrictedTerms, notes, purpose }` |
| Requirement records with operator-verified status | built | `RequirementSchema { label, description, required, matchedFileIds, confirmed, status: unverified/matched/missing/needs_review/waived, method, waiver* }`; `packages/core/src/suggest.ts` (filename-token suggestions, score ≥ 0.5, never auto-confirms) |
| Per-file sha256, size, format, extension, path | built | `files` table + `StoredFileSchema`; duplicate-content import → second copy `FileStatus.Rejected` (see §3.5) |
| Workspace bundle API | built | `GET /api/deliveries/:id` → `{ delivery, files, requirements, findings, scan, scanStatus, scanCurrent, scanHistory, audit }` |
| Workspace UI (charcoal/Archivo/Fragment Mono/brass, single column) | built | `apps/web/src/screens/DeliveryWorkspace.tsx` (Brief → Requirements → Files → Inspection → Audit → Findings → ReleaseDecision), `Inspection.tsx` (`FindingsPanel`/`FindingRow` with triage + evidence lines), `Decision.tsx` (`ReleaseDecisionPanel`, `data-testid="decision-current-verdict"`) |
| Synthetic fixtures | built | `packages/synth`: `buildSimplePdf`, `buildPdf`, `buildDocx/Xlsx/Pptx` (OOXML specs incl. text + core/extended properties), images, ZIP |
| Audit trail | built | `audit_events` table; `recordAudit(deliveryId, action, detail, actor)`; stable actions incl. `scan_*`, `finding_decision_recorded`, `release_decision_recorded`, `release_decision_invalidated` |

## 2. What is missing

1. **Any package-level analysis.** No code compares files against each other, or the package against the brief. `ARCHITECTURE.md` §4 describes the intent; nothing implements it.
2. **A package-analysis persistence slot.** Findings exist per run, but there is no record of *which package checks ran, on which files, with what status* (per-run package coverage), and no place for package-level limitations.
3. **Extracted-text availability for analysis.** `FileInspection` exposes only `findings/checks/coverage/limitations` — **no extracted text, no structured metadata** (see §3.1). Package intelligence cannot read what the inspectors saw.
4. **Package checks in the run's rule set and limitations.** `rulesApplied` today is the union of per-file inspector rule ids; package rules never appear.
5. **A "package intelligence" presentation** in the workspace (the Findings panel shows everything undifferentiated; there is no section distinguishing package-level findings from file-level findings, and no side-by-side cross-file evidence view).
6. **Synth scenarios A–I** (consistent / client mismatch / conflicting deadlines / competing finals / duplicate content / unexpected file / encrypted gap / false-positive traps / large package).

## 3. Data availability and limitations (the decisive constraints)

### 3.1 Inspectors do not persist extracted text or metadata

`FileInspection` (`framework.ts:161`) is `{ inspectorId, inspectorName, verifiedFormat, checks, coverage, findings, limitations }`. PDF metadata (Author/Producer/CreationDate, XMP), OOXML core properties (author, company, timestamps) and document text are read **inside** the inspectors to produce findings — and then discarded. Only ≤ 200-char evidence excerpts survive into findings.

**Consequence:** package intelligence cannot "reuse inspector output" for text. It must run its own bounded extraction pass over the stored bytes — which is exactly what `restricted.ts` already does per file (re-extracting text independently of the inspectors, the same way). The brief's "do not reopen and independently parse entire files *if the existing inspectors already provide the necessary information*" does not apply: they do not. The plan is to **generalize the extraction primitives out of `restricted.ts` into a shared module** (`packages/inspectors/src/text.ts`) so both consumers use one bounded extractor, one normalization, one set of caps — no duplicated parsers.

### 3.2 Metadata is extractable, but not persisted as structure

OOXML `docProps/core.xml` (author, lastModifiedBy, **company**, created, modified) and PDF Info/XMP (Author, Producer, CreationDate, ModDate) are parseable by the same bounded readers the inspectors use. For identity checks, `cp:company` + labeled in-text mentions + recipient comparison are the reliable, non-inferential sources. Arbitrary-name inference from prose is out of scope (that is the future AI layer).

### 3.3 Coverage must be per-check, and gaps are expected

Files with no extractable text (encrypted PDF, image-only content, over-cap content, no-inspector formats) make cross-file consistency checks **incomplete, not failing**. Each package check declares what it examined and must resolve to one of the five existing `CheckStatus` values with a limitation note. Zero findings never means "consistent" — the persisted package-coverage record is the honest statement of what was and was not comparable.

### 3.4 Findings are run-scoped and triage carries over by fingerprint

`findingFingerprint` uses `ruleId + fileId + fileSha256 + sorted evidence(fileId, locator, excerpt)`. For package findings (`fileId: null`), the identity is therefore `ruleId + the evidence set itself` (each evidence entry already carries its own `fileId`). Deterministic extraction ⇒ stable fingerprints across rescans ⇒ triage decisions carry forward, and `fingerprintInputOf` already folds the latest settled run's effective decisions into the decision fingerprint, so a new scan that changes the package findings invalidates the decision exactly like any other change. **No new staleness machinery is needed** — only deterministic evidence.

### 3.5 Exact-content duplicates are already rejected at import

`ingest.ts:111` rejects a second import of identical bytes (`FileStatus.Rejected`, `file_rejected_duplicate`). So "same hash, two stored files" is unobservable in a delivery. The deterministic duplicate rule must therefore operate on (a) **near-identical extracted text** under different names (high token overlap ⇒ "Duplicate content detected") and (b) the visible rejected-duplicate record when one exists. Hash equality is still the strongest *available* signal (identical `sha256` across the stored + rejected pair); name similarity alone is never presented as identity.

### 3.6 The release engine already handles new finding kinds safely

Policy v1.0.0's hard-block list is macro/JavaScript rules only. Any new package rule with severity ≤ high and `reviewRequired: true` flows through the existing `finding_needs_decision` path → NEEDS REVIEW, triageable with reason + actor + policy version. **No policy change, no new READY endpoint, no hard-block change** is required for Phase 4. (A policy change is proposed separately if ever needed — it is not.)

### 3.7 Bounded processing is already a house style

`restricted.ts` sets the precedent: per-page caps, per-part and aggregate byte budgets, max evidence per finding, max findings per file, and **every cap hit becomes a recorded limitation**, never a silent skip. Phase 4 reuses this pattern (max extracted text per file, total text budget, candidate-pair cap, max findings per rule) so a large package produces honest partial coverage instead of a hang or an O(n²) explosion.

## 4. Proposed architecture

### 4.1 New package: `packages/intelligence`

Pure deterministic package-level analysis. **No HTTP, no React, no SQLite, no AI, no
filesystem access.** Dependencies: `@cast/shared` (types only) and `@cast/inspectors`
(one shared bounded text-extractor + normalization — reusing, not duplicating).
`Zod` at the input boundary.

```
packages/intelligence/
├── src/
│   ├── index.ts          # analyzePackage + public types
│   ├── types.ts          # PackageAnalysisInput / Result, PackageCheckResult, limits
│   ├── extract.ts        # (re-export/wrapper) per-file extraction adapter
│   ├── engine.ts         # deterministic orchestration: normalize → extract index → run rules → build findings/coverage
│   ├── rules/
│   │   ├── brief.ts      # package.brief.*
│   │   ├── versions.ts   # package.version.*
│   │   ├── identity.ts   # package.identity.*
│   │   ├── dates.ts      # package.dates.*
│   │   ├── contacts.ts   # package.contacts.*
│   │   ├── financial.ts  # package.financial.*
│   │   ├── duplicates.ts # package.duplicate.*
│   │   └── anomalies.ts  # package.anomaly.*
│   └── *.test.ts
```

Module responsibilities (as required by the brief):

- **Input normalization** (`types.ts` + engine entry): Zod-validate the input; deterministic ordering (file position, then id).
- **Evidence extraction** (shared extractor via `@cast/inspectors`): bounded per-file text segments with locators + per-file metadata facts (OOXML core properties, PDF Info dates) + per-file extractability/limitations.
- **Rule evaluation** (`rules/*`): each rule is a pure function over the normalized input; conservative matching (labeled patterns, exact/normalized equality, high-overlap thresholds); every candidate must produce evidence from **every** participating file.
- **Finding construction**: shared `Finding` model, `fileId: null`, multi-file `evidence[]` (one entry per participating file with its locator + excerpt + rule source), stable rule id, `kind: verified`, confidence from the rule's documented behavior.
- **Coverage and limitations**: one `PackageCheckResult` per declared package check with the five existing statuses + detail; package-level limitations list; `rulesApplied`.
- **Persistence and orchestration** (lives in `apps/server`, not the package): `ScanService` runs package analysis after the per-file loop settles, before `finishScanRun`; persists findings (existing `appendFindings`, run-scoped), a new `package_analysis` row (run-scoped checks/limitations/rules), merges package rules into `run.rulesApplied` and package limitations into `run.limitations`, writes audit event `package_analysis_recorded`. A partially failed individual inspection reduces applicable coverage (that file counts as un-extractable for text-based checks) — it never yields an apparently-complete package analysis. A FAILED run never runs package analysis at all (the engine's `run_failed` path already prevents READY).

### 4.2 Input contract (typed, minimal)

```ts
PackageAnalysisInput = {
  delivery: { id, name, recipient, brief, restrictedTerms? no — restricted terms are not package-input },
  requirements: { id, label, description, required, status, matchedFileIds }[],
  files: { id, name, path, extension, format, size, sha256, status, position }[],
  runId: string,
  // per stored (non-rejected) file, from the bounded extractor:
  extracted: { fileId, extractable: boolean, limitations: string[],
               segments: { locator, text }[] (capped),
               metadata: { company?, author?, created?, modified? } (nullable) }[],
  limits: PackageLimits // injected, defaulted
}
```

Package intelligence gets **no bytes, no filesystem, no store handle** — only the
normalized view above. Where a file is un-extractable, its `extracted` entry says so
and the affected checks report the gap.

### 4.3 Where it plugs in (scan lifecycle)

```
ScanService.execute
  → per-file inspection (unchanged)
  → PACKAGE ANALYSIS: build input (second bounded read of stored bytes + extract)
    → analyzePackage(input)                 // pure, deterministic, bounded
    → appendFindings(deliveryId, pkgFindings, runId)   // run-scoped, fileId null
    → repo.recordPackageAnalysis(runId, result)        // new small table
    → merge result.rulesApplied / result.limitations into the run (finishScanRun)
  → finishScanRun (complete computed as today, from per-file results only —
    package analysis does NOT affect per-file `complete`)
  → audit: package_analysis_recorded
```

The run's `complete`/`unverifiedSecurityFiles` remain about per-file security
coverage; package-coverage gaps are carried by the package record + run
limitations + the findings themselves (unresolved ⇒ NEEDS REVIEW via the engine).

### 4.4 Release integration (no policy change)

Package findings persist in the run ⇒ `evaluateDelivery` sees them ⇒
`finding_needs_decision` (NEEDS REVIEW) until triaged; critical package findings
would block (none are assigned critical — see catalog); hard blocks untouched.
Triage UI works unchanged (Findings panel already renders any finding with
evidence + the triage strip). Staleness: covered by the existing
fingerprint machinery (§3.4).

### 4.5 UI

One **PACKAGE INTELLIGENCE** section in `DeliveryWorkspace` between Inspection and
Audit (or adjacent to Findings — decided in Checkpoint H): four subsections (Brief
consistency · Version intelligence · Cross-file consistency · Package anomalies)
rendered from the run's package record + package findings, each finding expandable
with side-by-side evidence (grouped per participating file, using the bundle's
file list for names), coverage chips per check, honest empty states
("No package analysis yet — run an inspection" / "Checks found no inconsistencies
among the N extractable files; M file(s) were not extractable and are listed under
limitations"). No charts, no mock findings.

## 5. Initial rule catalog (conservative; refined in `PACKAGE_INTELLIGENCE_RULES.md`)

| Rule id | Signal | Severity | Notes |
|---|---|---|---|
| `package.identity.client_conflict` | Labeled client/org mentions ("Client:", "Prepared for", "Addressed to") or OOXML `cp:company` disagree across ≥ 2 extractable files | high, reviewRequired | Both values + both locators cited; abbreviations & generic names excluded |
| `package.identity.recipient_mismatch` | A labeled client mention conflicts with the delivery's declared `recipient` | medium, reviewRequired | Declared-vs-observed only; suggestion, not an operator fact |
| `package.identity.project_conflict` | Labeled project titles ("Project:", "Project name:") differ across files | medium, reviewRequired | |
| `package.dates.deadline_conflict` | Labeled dates ("Delivery date", "Deadline", "Due date", "Submission date") normalize to different values in related files | medium, reviewRequired | Only explicit label+date pairs; common/generic dates never compared |
| `package.dates.metadata_conflict` | Document modified-creation metadata ordering contradicts labeled revision statements (e.g. "final" file predates the "draft" file it claims to revise) | low, reviewRequired | Wording: "metadata dates are inconsistent with the stated revision order" |
| `package.contacts.email_conflict` | Contact emails extracted by a strict pattern under a labeled contact field differ for the same contact role | low, reviewRequired | |
| `package.contacts.phone_conflict` | Same, for phone numbers under labeled fields | low, reviewRequired | |
| `package.financial.total_conflict` | Labeled totals ("Total", "Grand total", "Amount due") with explicit currency differ across files | medium, reviewRequired | Labeled amounts only; no free-form number mining |
| `package.financial.currency_mismatch` | Different currency symbols/codes on labeled amounts in related files | low, reviewRequired | |
| `package.version.competing_finals` | ≥ 2 files whose normalized names share a base and both carry final/revised/updated tokens, or whose metadata modification dates cluster while names imply distinct revisions | medium, reviewRequired | "Multiple potential final versions detected." Never selects a winner |
| `package.version.draft_alongside_final` | A "draft"-named file and a "final"-named file share the same normalized base | low, reviewRequired | |
| `package.duplicate.near_content` | Two extractable files' normalized text is ≥ 0.9 token-overlap (and neither is a template/footnote-only doc) | medium, reviewRequired | "Duplicate content detected." Exact-hash case (stored + rejected pair) reported with hash evidence |
| `package.brief.unrelated_file` | A file's name + extracted text share zero meaningful tokens with the brief, the recipient and every requirement label | low, reviewRequired | "Potentially unrelated file." Strong exclusion for asset types (logos/images) which have no text — they are reported as "not assessed", not "unrelated" |
| `package.brief.draft_deliverable` | Brief/requirements state "final" deliverables and a draft-named file exists | low, reviewRequired | Suggestion only; requirement workflow stays authoritative |
| `package.anomaly.unmapped_file` | Requirements exist, and a file is matched to none (no confirmed match, no suggestion-level overlap) | low, reviewRequired | "Unmapped file." Not a claim of incorrectness |
| `package.anomaly.unexpected_type` | Extension outside the expected creative-document set (executables, scripts, archives, unknown binaries) | low, reviewRequired | "Unusual file type." Informational for the operator; the individual inspectors' hard-block rules remain the security authority — this rule never blocks |

Excluded on purpose (no rule padding): no free-text name mining, no date arithmetic
beyond explicit labels, no financial parsing of arbitrary tables, no "file belongs
to project X" inference beyond labeled mentions, no severity above high, nothing in
the hard-block catalog.

## 6. Technical risks

1. **False positives from generic/footer text** — mitigated by labeled-pattern
   extraction only, normalization (NFKD/case/whitespace), stopword/generic-name
   exclusion, minimum-token-overlap thresholds, and the false-positive-trap fixture
   scenario H; anything below threshold is *not* a finding (omitted, not
   low-confidence-padded).
2. **Extraction cost on large packages** — bounded by the existing extractor caps +
   Phase 4 budgets (per-file text cap, aggregate budget, candidate-pair cap); caps
   emit recorded limitations (scenario I).
3. **Fingerprint instability** — evidence excerpts are drawn from normalized text
   with stable locators; deterministic ordering everywhere; a fixture test pins
   rescan-stability of fingerprints and triage carry-over.
4. **Second read of stored bytes** — the extraction pass re-reads files the
   inspectors already parsed (unavoidable, §3.1). Mitigation: same bounded reader,
   streaming-free but capped; documents in SECURITY.md.
5. **Coverage confusion** — package checks must not be conflated with per-file
   checks; separate persistence record + distinct rule namespace + explicit
   limitation copy.
6. **UI scope creep** — the section must stay evidence-first; no charts/metrics
   beyond counts the data actually contains.

## 7. Dependencies and implementation order

| Checkpoint | Depends on |
|---|---|
| A — this audit | done |
| B — `packages/intelligence` foundation: types + Zod input contract, shared extractor refactor (`restricted.ts` → `text.ts`), engine skeleton, capability declarations, deterministic execution + first unit tests | A |
| C — version + duplicate rules (`package.version.*`, `package.duplicate.*`) | B |
| D — brief + cross-file rules (`package.brief.*`, `package.identity.*`, `package.dates.*`, `package.contacts.*`, `package.financial.*`) | B, C (shared candidate/token utilities) |
| E — anomaly rules (`package.anomaly.*`) | B |
| F — persistence + orchestration: `package_analysis` table, `ScanService` hook, run merge, audit events, coverage wiring | C–E |
| G — release integration: verify engine triage/staleness paths (no policy change), tests | F |
| H — UI: PACKAGE INTELLIGENCE section, side-by-side evidence, empty states | F |
| I — verification + docs: full suites, typecheck, build, Phase 1–3 regressions, real-browser Playwright pass, `PACKAGE_INTELLIGENCE_RULES.md`, `PHASE4-VERIFICATION.md`, doc updates | all |

New workspaces/dependencies: `packages/intelligence` (deps: `@cast/shared`,
`@cast/inspectors`, `zod`); no new runtime dependencies anywhere.
