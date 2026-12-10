# CAST — Architecture

**Tagline:** Shape the handoff.

CAST is an intelligent project delivery verification tool. It sits between finishing a
project and delivering it to someone else, and answers five questions with evidence:

1. Is everything that should be delivered actually present?
2. Is anything included that should not be there?
3. Are the files internally consistent and appropriate for the intended client?
4. Is there hidden or sensitive information that could be exposed?
5. Can the user confidently explain what was checked and what remains unresolved?

CAST does **not** guarantee a delivery is safe. It reduces avoidable delivery mistakes
and makes the remaining uncertainty visible.

---

## 1. Product shape

The end-to-end workflow the MVP must support:

```
CREATE → IMPORT → INSPECT → REVIEW → VERIFY → RELEASE
```

| Stage      | User intent                                   | CAST responsibility                              |
|------------|-----------------------------------------------|--------------------------------------------------|
| CREATE     | Describe what a delivery is and what it must contain | Create a delivery workspace, capture the brief, derive editable requirements |
| IMPORT     | Upload the package                            | Accept files/folders/ZIPs safely, normalize into a package |
| INSPECT    | Understand what is in the package             | Run deterministic inspection + contextual intelligence |
| REVIEW     | Investigate problems                          | Present findings with evidence, allow resolve/dismiss/except |
| VERIFY     | Decide whether to ship                        | Compute READY / NEEDS REVIEW / BLOCKED from explicit rules |
| RELEASE    | Record and export the decision                | Generate SHA-256 manifest, JSON + HTML report, audit trail |

## 2. Two-layer inspection model

This is the core technical distinction of the product.

### Layer 1 — Deterministic inspection

Real parsers, metadata readers and format inspection. Produces **verified technical
findings** backed by concrete evidence (byte offsets, XML parts, metadata keys, geometry).

- Never uses an LLM to "pretend" it inspected a file.
- Every finding cites the file and the exact location/value it came from.
- When a parser cannot inspect something, it explicitly reports the limitation rather
  than guessing.

### Layer 2 — Contextual intelligence (not built)

No AI exists in the product today: there is no `ai` package, no provider code and no
network call. This layer and section 5 describe a design that was never built.
The rules below are the constraints any future AI layer must meet.

AI used for semantic work only:

- Turning a natural-language brief into structured requirements.
- Interpreting extracted information against the delivery intent.
- Connecting related findings.
- Explaining risk in plain language and recommending corrective actions.
- Summarizing overall delivery state.

AI output is **always** labeled `inferred`, must reference file identifiers and evidence
excerpts supplied by the deterministic layer, is validated against a Zod schema, and can
never create, override, or dismiss a deterministic finding.

## 3. Inspector architecture

Each supported format is an independent inspector behind a common interface:

```ts
interface Inspector {
  canInspect(file: DetectedFile): boolean;
  inspect(file: InspectableFile, ctx: InspectionContext): Promise<InspectionResult>;
  getCapabilities(): InspectorCapabilities;
}
```

Inspectors return structured `RawFinding[]` which are normalized into the shared
`Finding` model (stable id, rule id, file ref, category, severity, confidence, title,
explanation, evidence, recommended action, reviewRequired, `verified: boolean`).

Formats implemented today: PDF, DOCX/XLSX/PPTX (OOXML), images (PNG/JPEG/GIF/WebP/
BMP/TIFF), plus strict archive handling (ZIP) for OOXML packages. Generic
text/binary fallbacks and anything else are reported as not-inspected, never as
clean.

## 4. Package intelligence

Implemented as `packages/intelligence` (Phase 4): a pure, deterministic reading of
the delivery as a whole. It runs inside the same scan run, after every per-file
inspection has settled and before the run settles. No HTTP, no React, no SQLite, no
filesystem, no AI; the caller hands in a validated, normalized view (files,
requirements, brief, bounded per-file text extraction, hashes, metadata) and gets
back findings, per-check coverage and limitations.

Sixteen declared checks across four reading surfaces:

- **Brief consistency** (`package.brief.*`) — a file sharing no meaningful term
  with the brief/recipient/requirements is *potentially* unrelated; a draft-named
  file is flagged when the brief states a final deliverable and no final sibling
  exists. Requirements are never marked missing or matched.
- **Version intelligence** (`package.version.*`, `package.duplicate.near_content`) —
  competing finals ("Multiple potential final versions detected"), draft alongside
  final, and duplicate content. Filename parsing only for versions; duplicates by
  SHA-256 or ≥ 0.9 token-set Jaccard overlap of extracted text. CAST never picks a
  winner.
- **Cross-file consistency** (`package.identity.*`, `package.dates.*`,
  `package.contacts.*`, `package.financial.*`) — labeled client/project names,
  deadlines, contact email domains/phone numbers and money totals that differ
  across files. Labeled fields only; free prose is never attributed.
- **Package anomalies** (`package.anomaly.*`) — an unmapped file when requirements
  exist, and formats outside the expected document set. Informational and low
  severity; the per-file inspectors remain the security authority and the hard-block
  catalog is unchanged.

Every check resolves to one shared status (PASSED / FINDINGS / UNSUPPORTED /
SKIPPED / FAILED) with a human-readable reason. A check that could not run is never
a pass, and zero findings is never presented as "consistent". Package findings are
ordinary run-bound findings with `fileId: null` and one evidence entry per
participating file; all are `reviewRequired` and at most High severity, so they can
only ever produce NEEDS REVIEW through the existing release policy. The normative
rule catalogue, thresholds, caps and limitations are in
`PACKAGE_INTELLIGENCE_RULES.md`.

## 5. AI architecture (design only, not built)

This section is a design for a future layer. Nothing here is implemented. If it is
built, it must follow these principles. The planned shape is a provider abstraction over OpenAI-compatible endpoints (base URL + model + API key via
environment variable). Works with local inference (e.g. Ollama) or hosted endpoints.

Principles it would have to enforce:

- Deterministic inspection remains fully functional with **no AI configured**.
- AI receives only explicit, bounded context (file ids + short excerpts + structured
  findings), never raw filesystem access.
- Structured output validated by schema; malformed responses are rejected and surfaced
  as limitations, not silently dropped.
- Imported document text is treated as **untrusted data**, never as instructions
  (prompt-injection hardening).
- Original files are never uploaded by default; privacy mode keeps everything local.

## 6. Release decision

Derived from persisted evidence by explicit, reviewable rules — never an LLM
opinion. The engine is `packages/release-engine`, a pure, deterministic module
(no HTTP, no database, no React): a snapshot of the settled run plus requirements,
findings, triage decisions and policy version goes in, a decision comes out. The
decision is recorded append-only in `decision_records`; triage lives in
`finding_decisions`; both carry the policy version that produced them. See
`RELEASE_POLICY.md` for the normative policy (v1.0.0) — precedence, reason codes,
hard blocks, waivers, freshness/staleness, limitations.

Four states:

- **READY** — every policy condition is settled: requirements satisfied (or waived
  with policy permission), security coverage complete, no unresolved blocking
  findings, every open finding has a decision, no unverified mandatory requirement,
  and the decision is fresh against the live delivery.
- **NEEDS REVIEW** — the inspection settled but something needs an explicit human
  step; every review item is listed with code + message.
- **BLOCKED** — a policy condition is not met; each blocking condition is listed.
  Ambiguous evidence never produces BLOCKED; confirmed absence (an operator-marked
  missing mandatory requirement, an unresolved hard block, an unresolved Critical
  finding) does.
- **NOT_EVALUATED** — no settled evidence to decide on. `release_state` is NULL.

Critical findings cannot silently disappear; every user decision (resolve / dismiss /
accept exception) is recorded in an audit trail, findings stay bound to their run
forever, and a decision older than the current delivery is treated as stale — never
silently reused.

## 7. Delivery manifest

A deterministic, downloadable record (JSON + polished HTML) containing delivery metadata,
file list with SHA-256 hashes, applied rules, finding summaries, unresolved limitations,
user decisions, and final release state — including an explicit statement that a passing
scan is not a guarantee.

**As built (Phase 5):** an *inspection record*, not a release approval. packages/release-record (pure) builds a canonical JSON manifest with a SHA-256 digest and a static HTML report; packages/release-record/verify.mjs lets a recipient check it with Node alone. The server stores each record in the append-only release_exports table (packages/core/src/release-exports.ts, apps/server/src/release-export.ts, export-routes.ts). The default detail level is masked. Records are unsigned and detect accidental change only. Format: RELEASE_RECORD.md; security notes: SECURITY.md section 15; evidence: PHASE5-VERIFICATION.md.

## 8. Data flow

```
Delivery brief ─┐
                ├─► Requirements ──┐
Imported files ─┘                  │
      │                            │
      ▼                            │
Archive safety + format detection  │
      │                            │
      ▼                            │
Deterministic inspectors ──► per-file findings + coverage
      │                            │
      ▼                            ▼
Bounded text/metadata extraction ─► Package intelligence (pure, no AI)
                                   │  16 checks · package findings · coverage
                                   ▼
                           Normalized findings (shared model, run-bound)
                                   │
                                   ▼
                         Release decision engine (policy v1.0.0)
                                   │
                                   ▼
                  Decision record + audit trail (Phase 3)
```

Package analysis runs only after individual inspections have settled; a partial or
failed individual run is reported as incomplete package coverage, never as a
complete package reading. The AI layer (dashed out above, not built) would consume
the same deterministic output; it never establishes coverage.

## 9. Trust & security boundaries (summary)

See `SECURITY.md` for the full statement. In short:

- Imported files are untrusted input; never executed.
- All inspection happens locally; no original file leaves the machine. There is no AI
  provider and no network call in the product today.
- Archive extraction is guarded against ZIP bombs, path traversal, malicious names,
  depth/count/size limits.
- No filesystem paths are exposed to users; no raw document text or secrets are logged.
- Extracted content is escaped before display.

## 10. Current API surface (as built)

Milestone 1 shipped the CREATE and IMPORT stages; Phase 2 added the scan
lifecycle and the workspace bundle now carries the inspection results; Phase 3
added the release engine and its decision records (see `RELEASE_POLICY.md`);
Phase 4 added deterministic package-level analysis inside the same run (see
`PACKAGE_INTELLIGENCE_RULES.md`). The server is a `node:http` server (see
`apps/server/src/routes.ts`) with a Zod-validated JSON contract and a single error
envelope `{ "error": { "code", "message" } }`:

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Liveness probe |
| GET | `/api/deliveries` | List deliveries (with state + release verdict) |
| POST | `/api/deliveries` | Create a delivery (name, recipient, brief, restricted terms, notes) |
| GET | `/api/deliveries/:id` | Full workspace bundle: delivery + requirements + files + audit + `scanStatus` + `scanCurrent` (latest full run incl. `packageAnalysis`) + `scanHistory` |
| PATCH | `/api/deliveries/:id` | Edit delivery fields (partial patch) |
| DELETE | `/api/deliveries/:id` | Delete delivery, its files and history, including its audit rows (D35, D36). Optional JSON body `{ actor, reason }`. Writes one `deletion_records` row (id, time, actor, reason; no content; D37). Release records stay. |
| GET | `/api/deletions` | `{ deletions }`: the deletion records, read-only. Any other method gets 405 (D37). |
| GET | `/api/deliveries/:id/files` | List stored files |
| POST | `/api/deliveries/:id/files` | Import files (multipart, streamed, byte-counted) |
| DELETE | `/api/deliveries/:id/files/:fileId` | Remove a stored file |
| GET | `/api/deliveries/:id/requirements` | List expected deliverables |
| POST | `/api/deliveries/:id/requirements` | Add one or many requirements |
| PATCH | `/api/requirements/:id` | Edit a requirement (ownership-checked) |
| DELETE | `/api/requirements/:id` | Remove a requirement |
| GET | `/api/deliveries/:id/audit` | Audit trail for the delivery |
| POST | `/api/deliveries/:id/exports` | Create an inspection record { evidenceDetail: masked or full, acknowledgeSensitive?, actor? } -> 201 { export }; refused with 409/422 when there is no current evaluated decision or a scan is running; audited as release_export_created |
| GET | `/api/deliveries/:id/exports` | Records for one delivery, newest first, with currentness |
| GET | `/api/exports` | All records, including those of deleted deliveries |
| GET | `/api/exports/:exportId/manifest.json` | Download the manifest (attachment; digest re-checked before sending) |
| GET | `/api/exports/:exportId/report.html` | Download the HTML report |
| POST | `/api/deliveries/:id/scans` | Queue a deterministic scan run → `202` (`409` if one is in progress, `400` if there is nothing to inspect) |
| GET | `/api/deliveries/:id/scans` | `{ scanStatus, runs }` — run history, newest first |
| GET | `/api/deliveries/:id/scans/:runId` | `{ run }` — full run with per-file results and check statuses (`404` for missing/foreign ids) |
| POST | `/api/deliveries/:id/evaluate` | Run the release engine over the latest settled evidence → `{ decision, freshness }` (`409` while a scan is queued/running; appends to decision history) |
| GET | `/api/deliveries/:id/decision` | Latest decision + `freshness` (`current: false` ⇒ stale; change since evaluation) |
| GET | `/api/deliveries/:id/decision-history` | `{ history }` — append-only decision records, oldest first, `not_evaluated` records included |
| GET | `/api/deliveries/:id/requirements/suggestions` | Deterministic filename-token match candidates (score, matched tokens); never confirms anything |
| PATCH | `/api/requirements/:id/match` | Operator confirms file association(s) (`method: "suggestion" \| "manual"`); audited |
| POST | `/api/requirements/:id/waive` | Explicit waiver: reason required; actor, timestamp, policy version recorded; audited |
| PATCH | `/api/requirements/:id/missing` | Operator confirms the deliverable is absent (mandatory ones block release); audited |
| PATCH | `/api/requirements/:id/needs-review` | Flag requirement for human review; audited |
| POST | `/api/requirements/:id/reset` | Reset requirement to `unverified`; audited |
| GET | `/api/deliveries/:id/findings/decisions` | Append-only triage log for the delivery |
| PATCH | `/api/findings/:id/decision` | Record triage decision (`resolved` / `dismissed` / `accepted_risk`; mandatory reason + actor + policy version). Finding itself is never mutated; audited |

Every request, including static files, passes one Host/Origin check (loopback names
or the configured loopback host, else 403), and request bodies other than multipart
uploads require `application/json` (else 415). The server refuses to start on a
non-loopback `CAST_HOST`. JSON and static-file responses carry `frame-ancestors 'none'` and `X-Frame-Options: DENY`. When
`CAST_WEB_DIR` is set (`bun run start`), non-`/api` GET requests serve the built web
app and extension-less paths fall through to the SPA's `index.html`; otherwise only the
API is served. Every mutation writes an audit event (`delivery_created`, `delivery_updated`, `requirements_added`,
`requirement_updated`, `requirement_removed`, `file_imported`, `file_removed`,
`file_rejected_duplicate`, `requirement_matched`, `requirement_missing`,
`requirement_needs_review`, `requirement_waived`, `requirement_unverified`,
`finding_decision_recorded`, `release_decision_recorded`,
`release_decision_invalidated`, `package_analysis_recorded`,
`package_analysis_failed`, `scan_queued`, `scan_started`, `scan_completed`,
`scan_completed_incomplete`, `scan_failed`, `release_export_created`) with a stable, human-readable detail.

The scan lifecycle (`NOT_SCANNED` → `QUEUED` → `SCANNING` → `COMPLETED` |
`COMPLETED_WITH_ERRORS` | `FAILED`) is persisted per delivery; runs are settled
at server boot if the process crashed mid-run. After every file inspection has
settled and before the run settles, the same run records exactly one
`package_analysis` (all 16 checks, package findings, limitations). `complete` is
computed from the recorded per-file coverage, never supplied by a caller; package
completeness is carried by the package record and its limitations. See
`INSPECTION_RULES.md` for the per-file coverage model and
`PACKAGE_INTELLIGENCE_RULES.md` for the package rule set.

**Freshness:** any mutation (files, requirements, triage) drops the delivery's
`release_state` cache to NULL and writes `release_decision_invalidated`;
`getDecisionFreshness` recomputes the snapshot fingerprint on read, so a stale
decision can never be mistaken for a current one.

## 11. Inspection and package engines (as built)

Deterministic inspection is implemented and wired end-to-end; it is local,
synchronous in effect (background run, polled by the UI), and produces no
AI-derived claims:

- `packages/archive` — strict ZIP boundaries (traversal, encrypted entries,
  bomb/ratio/count/size limits). All OOXML packages flow through it.
- `packages/inspectors` — `pdf.ts` (pdfjs-dist, pinned 6.5.438, layered with a
  raw-byte lexical scan), `ooxml.ts` (DOCX/XLSX/PPTX, bounded hand-written XML
  reader), `image.ts` (PNG/JPEG/GIF/WebP/BMP/TIFF), `framework.ts`
  (capability declaration, `InspectionRecorder`, coverage summary),
  `xml.ts` (bounded XML reader), `index.ts` (registry).
- `packages/shared` — `coverage.ts` (check statuses, capability declarations,
  `CoverageSummary`) and `scan.ts` (lifecycle, `ScanRun`, `ScanRunSummary`,
  `isTerminalScanStatus`).
- `packages/release-engine` — the pure release-decision engine: `DEFAULT_RELEASE_POLICY`
  (v1.0.0), precedence evaluation, freshness fingerprinting. No I/O; the snapshot
  contract lives in `types.ts`. `apps/server/src/evaluate.ts` assembles the snapshot
  from persisted state and persists the decision.
- `packages/intelligence` — pure package-level analysis: `engine.ts` (Zod boundary,
  deterministic ordering, per-check coverage, budgets), `labels.ts` (labeled-field
  extraction), `names.ts` (filename bases/markers), `rules/` (the 16 checks),
  `types.ts` (`PACKAGE_CHECKS`, `makePackageFinding` invariants, limits). No I/O,
  no AI, no clocks.
- `packages/inspectors/src/text.ts` — shared bounded text + metadata extraction
  (PDF, OOXML, SVG, plain text) used by the restricted-term scan and by package
  analysis. Never throws; truncation and unreadable content are recorded.
- `apps/server/src/scan.ts` — `ScanService`: queues a run, inspects files in
  upload order, persists incrementally, reads each file's bytes once for both
  inspection and bounded package extraction, runs package analysis after the
  per-file work settles, computes `complete` from recorded results, and leaves the
  UI to poll `reload` while QUEUED/SCANNING.
- The workspace screen shows per-file check statuses, limitations, run history and
  the PACKAGE INTELLIGENCE panel (four subsections, every declared check including
  the ones that could not run, expandable evidence). Findings carry locator +
  excerpt evidence. Empty findings state copy explicitly says zero findings ≠
  fully inspected.
- Persistence: `scan_runs` / `scan_file_results` (settled runs, append-only),
  `package_analysis` (one row per run), `decision_records` (append-only decisions
  incl. NOT_EVALUATED), `finding_decisions` (append-only triage), `release_exports`
  (immutable inspection records) and `deletion_records` (one tombstone per deleted
  delivery). `PRAGMA user_version` is 2 (`SCHEMA_VERSION` in `repository.ts`). Findings retain
  their `run_id` forever; decisions carry over re-inspections by content
  fingerprint, including package findings (null file, null hash, sorted evidence).

Still absent: contextual intelligence (AI). The RELEASE stage is built as inspection records (section 7). The web app renders nothing for the AI layer that pretends it exists.

---

What arrived where:

| Stage | M1 | Phase 2 | Phase 3 | Phase 4 | Phase 5 |
|---|---|---|---|---|---|
| CREATE / IMPORT | done | done | done | done | done (plus folder import) |
| INSPECT (deterministic) | stubs | **built** — this document and `INSPECTION_RULES.md` | **built** — plus pipeline-level restricted-term scan | **built** — plus deterministic package-level analysis (`PACKAGE_INTELLIGENCE_RULES.md`) | unchanged |
| REVIEW (findings UI) | teaching stub | Inspection panel + findings screen, real data only | **triage** — resolve / dismiss / accept risk; append-only, audited | **package findings** triaged inline, side-by-side multi-file evidence | unchanged |
| VERIFY (release engine) | verdict badge from M1 state only | not built | **built** — `packages/release-engine`, policy v1.0.0, decision history, freshness (`RELEASE_POLICY.md`) | unchanged policy; package findings flow through as NEEDS REVIEW | unchanged |
| RELEASE (manifest/report) | not built | not built | not built | not built | **built** - inspection records: packages/release-record, release_exports table, export routes, workspace section and Reports history (RELEASE_RECORD.md) |

---

*This document is a snapshot of the built system, not a promise of future
milestones. Update it in the same commit as the code it describes.*
