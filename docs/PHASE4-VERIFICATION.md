# CAST — Phase 4 Verification Record

**Date:** 2026-11-16 · **Branch:** `phase4-package-intelligence` · **Scope:** Phase 4
"Package Intelligence" (audit `docs/PHASE4-AUDIT.md`, implemented through
Checkpoint I) · **Verdict:** every check below passed on the tree described here;
limitations are stated, none are waived.

Individual inspection tells us what each file contains. Package intelligence tells
us whether those files make sense together. This record exists because that is a
claim about evidence, and claims about evidence must themselves be evidenced.

What follows was executed, not inferred: the numbers are copied from the runs named
in each section. Screenshots and the machine-readable browser result live outside
the repository and are **not** committed.

---

## 1. Static and unit verification

- `bun run typecheck` — strict `tsc --noEmit` across all **9 workspaces**, green.
- `bun test` — **573 tests / 34 files, 0 failures, 1971 expect() calls** (11.28 s).
- `bun run build` — production build green: web bundle `394.26 kB` JS
  (`115.63 kB` gzip) + `33.08 kB` CSS (`11.05 kB` gzip), plus `@cast/intelligence`,
  `@cast/inspectors`, `@cast/core` and `cast-server` builds.

Workspaces checked: `@cast/shared`, `@cast/core`, `@cast/inspectors`, `@cast/archive`,
`@cast/release-engine`, `@cast/intelligence`, `@cast/synth`, `cast-server`, `cast-web`.

### Phase 4 test suites

| Suite | Tests | What it pins down |
|---|---|---|
| `packages/intelligence/src/engine.test.ts` | 20 | Deterministic ordering, one result per declared check, FAILED-on-throw, UNSUPPORTED for unimplemented checks, limits recorded as limitations, Zod boundary rejects malformed input, finding invariants |
| `packages/intelligence/src/labels.test.ts` | 17 | Longest-label-first parsing, separator rules, placeholder/generic rejection, ambiguous dates reported not guessed, per-file dedupe, phone/email/amount canonicalization |
| `packages/intelligence/src/names.test.ts` | 3 | Base/marker parsing, generic bases never grouped, `v1.2` minor-token consumption, copy counters |
| `packages/intelligence/src/rules/consistency.test.ts` | 22 | Client/project/recipient/dates/contacts/financial checks: conflict detection, subsumption, conservative silence, evidence per distinct value |
| `packages/intelligence/src/rules/versions.test.ts` | 12 | Competing finals wording, draft-alongside-final suppression, exactly-one-finding-per-base |
| `packages/intelligence/src/rules/brief.test.ts` | 10 | Unrelated-file zero-overlap rule, final-deliverable/draft rule, no requirement mutation |
| `packages/intelligence/src/rules/duplicates.test.ts` | 8 | Exact-hash path incl. rejection record, Jaccard ≥ 0.9 near-duplicate path, 40-token floor, pair cap |
| `packages/intelligence/src/rules/anomalies.test.ts` | 8 | Unmapped-file (requires requirements), unexpected-type allowlist, no security claims |
| `apps/server/src/package-integration.test.ts` | 14 | Package analysis runs after per-file inspection and before settle; persistence of checks/findings/limitations; partial individual failure never yields apparently-complete package analysis; FAILED runs run none; rescan recomputes; bounded extraction |
| `apps/server/src/package-release.test.ts` | 5 | Package findings flow through existing triage + release engine: NEEDS REVIEW on open package finding, READY after decisions, no policy change, no new READY endpoint |

Package-scoped artefacts (`packages/intelligence`, `packages/shared/src/package.ts`,
`packages/inspectors/src/text.ts`, `packages/synth/src/scenarios.ts`) are covered by
the totals above; the remaining suite growth sits inside pre-existing test files
(archive, scan, repository, restricted scan, delivery bundle).

### Fixtures

`packages/synth/src/scenarios.ts` builds nine programmatic scenarios — consistent,
client mismatch, conflicting deadlines, competing finals, duplicate content,
unexpected/unmapped file, encrypted/unsupported gap, false-positive traps, and a
large package (11 × 220 000 characters). No hand-edited binary fixture exists;
scenarios are code.

---

## 2. Browser verification (system Chrome, real API, scratch data)

Driver: `verify-phase4.mjs` (Playwright 1.65.0, `channel: "chrome"`, headless,
1440 × 1000). API `127.0.0.1:4318` with a fresh `CAST_DATA_DIR`; web served by Vite
on `http://localhost:5183`. Result: `result-phase4.json`.

**23 checks passed, 0 failed · 0 console errors · 0 page errors · 0 failed
requests.**

Flow exercised end to end: CREATE → IMPORT (6 files) → INSPECT → PACKAGE ANALYSIS →
REVIEW (triage package finding) → VERIFY → READY, plus API cross-checks and an
empty-state delivery.

| # | Check | Observed |
|---|---|---|
| 1 | Delivery created and workspace opened | real delivery id |
| 2 | Six files imported into the delivery | `files=6` |
| 3 | Both near-identical copies are stored (textual, not byte-identical) | — |
| 4 | Inspection settled and package analysis recorded | — |
| 5 | Package panel shows the full declared catalog | `16 checks · 4 findings · 11 passed · 1 skipped` |
| 6 | Four reading surfaces present | brief consistency / version intelligence / cross-file consistency / package anomalies |
| 7 | Client conflict reported as a package finding, not a per-file defect | — |
| 8 | Evidence side by side, one card per file with locator + excerpt | `cards=2` (`Northwind Traders` vs `Contoso Ltd`) |
| 9 | Design language preserved | `rgb(20, 19, 17)` · `#d8a44a` · `"Archivo Variable"` · `"Fragment Mono"` · border `1px` |
| 10 | Single column of full-width panels | `8 panels · 1 left edge · 1 width` |
| 11 | Deadline and duplicate findings attached to their checks | — |
| 12 | Duplicate content detected from extracted text | — |
| 13 | Findings panel keeps per-file findings and excludes package rules | — |
| 14 | Open package finding yields NEEDS REVIEW citing the package rule | — |
| 15 | Package finding triaged inline; decision appended to its log | actor `user`, policy `v1.0.0` |
| 16 | Every open finding has a recorded decision | `new=9` |
| 17 | Triaged package finding no longer blocks | delivery READY |
| 18 | Run persists a package analysis with all checks | `checks=16` |
| 19 | Package findings are ordinary run-bound findings with no file | `packageFindings=4`, `fileId: null` |
| 20 | Run record carries the package rules that produced findings | `rulesApplied` includes `package.identity.client_conflict` |
| 21 | Package limitations reach the run record | unmapped-file check skipped: no requirements |
| 22 | Audit trail records the package analysis | `package_analysis_recorded` |
| 23 | Delivery with no run shows an honest empty package state | "No package analysis yet" |

### Screenshots (outside the repo, for human review)

`%TEMP%\opencode\cast-phase4-verify\screens-phase4\`

| File | Contents |
|---|---|
| `01-workspace.png` | Fresh delivery workspace (empty package state) |
| `02-files-imported.png` | Six imported files |
| `03-inspection-and-package.png` | Inspection results + PACKAGE INTELLIGENCE panel |
| `04-client-conflict-evidence.png` | Expanded client-conflict finding, two evidence cards |
| `05-decision-needs-review.png` | Release decision NEEDS REVIEW citing the package rule |
| `06-package-triage.png` | Inline triage of the package finding |
| `07-decision-ready.png` | Decision READY after every finding is triaged |
| `08-package-empty-state.png` | Honest empty state on a delivery with no run |

### Design-language evidence (structural, not aesthetic)

The driver reads computed styles rather than eyeballing pixels: ground
`rgb(20, 19, 17)` on `<html>`, brass `--color-accent: #d8a44a`, panel title font
family matching `Archivo`, a `span.mono` matching `Fragment Mono`, panel border
`1px`, and workspace geometry of one left edge and one width across all eight
`main section.panel` elements. Whether it *looks* right is a human judgement; see
the limitations.

---

## 3. Phase 1–3 regression

The full suite is a single `bun test` run over the whole repository, so the Phase 4
run above re-executes every earlier suite unchanged: M1 HTTP/import tests, Phase 2
inspector/archive/scan/coverage tests, Phase 3 release-engine/triage/decision-history
tests, and the restricted-term scan tests. No earlier test was modified or skipped
to accommodate package intelligence; the count grew from 437 tests / 24 files
(Phase 3) to 573 / 34.

The archive change in `packages/archive/src/zip.ts` was exercised by its existing
ZIP boundary suite and by the OOXML inspectors' suites with no behaviour change.

---

## 4. Coverage and persistence, as observed

- The run record exposed by the API carries `packageAnalysis` with **16 checks**,
  the four status kinds, per-check `filesConsidered` / `filesExcluded`, and package
  limitations. `rulesApplied` is the union of checks that reached PASSED or
  FINDINGS.
- The package analysis is one record per run, written after individual results and
  before the run settles. Re-scanning recomputes it; it is never merged into a
  previous run.
- Package findings are ordinary findings with `runId` set and `fileId: null`, with
  one evidence entry per participating file. Triage carry-over uses
  `ruleId + null file + null sha + sorted evidence`, so a decision survives a
  rescan only while the underlying values are unchanged.
- FAILED runs never produce a package analysis. Partial individual failure is
  reflected in the analysis’s own coverage rather than being presented as a
  complete package reading.
- An empty delivery (no run) shows an explicit "No package analysis yet" state.

---

## 5. Limitations of this verification (stated, not hidden)

- **Headless Chrome only.** The browser pass ran in headless system Chrome at one
  viewport (1440 × 1000). No Firefox, Safari, mobile viewport or assistive
  technology was exercised.
- **Screenshots were not human-reviewed.** They were captured for a person to
  inspect; the agent verified structure and computed style values only.
- **One deterministic package per run.** The browser flow used a six-file delivery
  designed to produce four findings across three rule groups. It did not exercise
  every one of the 16 rules in the browser; those rules are covered by unit tests.
- **Fixture flattening.** Uploading a directory through a browser input flattens
  paths, so the duplicate scenario relies on textual near-duplication rather than
  a nested identical copy.
- **Local single-user scope.** No authentication, no concurrency beyond one scan
  run, no network conditions, no large-file upload limits near their caps.
- **Determinism is by construction and by test, not by exhaustive replay.** Same
  input ⇒ same output is pinned by the engine tests; a byte-for-byte replay across
  all synth scenarios in the browser was not run.
- **Not a safety guarantee.** A green package analysis — like a READY release — is
  not a certification. `complete: true` means every declared check ran; it does
  not mean the delivery is correct, and zero findings is never presented as
  consistency.

---

*Re-run the three commands in §1 and the browser driver against a scratch data
directory to reproduce this record. If the code changes, this document changes
with it.*
