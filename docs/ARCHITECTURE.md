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

### Layer 2 — Contextual intelligence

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

Runs after per-file inspection, across the whole package:

- **Brief validation** — compare actual files to expected deliverables (missing /
  unexpected), with one file allowed to satisfy multiple requirements.
- **Version intelligence** — duplicate deliverables, conflicting finals, draft/final
  inconsistencies, ambiguous naming — as *potential* issues, never auto-resolving which
  file is "correct".
- **Cross-file consistency** — client names, project titles, dates, contacts that differ
  across documents, grounded in the brief and user-supplied restricted terms.
- **Anomaly detection** — unexpected/executable file types, duplicate content,
  corrupted documents, scope violations. Every rule is explainable.

## 5. AI architecture

Provider abstraction over OpenAI-compatible endpoints (base URL + model + API key via
environment variable). Works with local inference (e.g. Ollama) or hosted endpoints.

Principles enforced in code:

- Deterministic inspection remains fully functional with **no AI configured**.
- AI receives only explicit, bounded context (file ids + short excerpts + structured
  findings), never raw filesystem access.
- Structured output validated by schema; malformed responses are rejected and surfaced
  as limitations, not silently dropped.
- Imported document text is treated as **untrusted data**, never as instructions
  (prompt-injection hardening).
- Original files are never uploaded by default; privacy mode keeps everything local.

## 6. Release decision (planned, not built)

Derived from findings and requirement coverage by explicit, reviewable rules — not an
LLM opinion. Today's engine produces `complete` / `unverifiedSecurityFiles`; the
READY / NEEDS REVIEW / BLOCKED computation does not exist yet:

- **READY** — no blocking findings, all required deliverables accounted for, checks
  completed.
- **NEEDS REVIEW** — potential/uncertain findings or unresolved manual-review items.
- **BLOCKED** — critical unresolved findings or missing required deliverables.

Critical findings cannot silently disappear; every user decision (resolve / dismiss /
accept exception) is recorded in an audit trail.

## 7. Delivery manifest

A deterministic, downloadable record (JSON + polished HTML) containing delivery metadata,
file list with SHA-256 hashes, applied rules, finding summaries, unresolved limitations,
user decisions, and final release state — including an explicit statement that a passing
scan is not a guarantee.

## 8. Data flow

```
Delivery brief ─┐
                ├─► Requirements ──┐
Imported files ─┘                  │
      │                            ▼
      ▼                    Package intelligence ◄── AI (optional, evidence-grounded)
Archive safety + format detection           │
      │                                     ▼
      ▼                             Normalized findings
Deterministic inspectors ─────────────►      │
                                             ▼
                                   Release decision engine
                                             │
                                             ▼
                              Manifest + Report + Audit trail
```

## 9. Trust & security boundaries (summary)

See `SECURITY.md` for the full statement. In short:

- Imported files are untrusted input; never executed.
- All inspection happens locally by default; no original file leaves the machine unless
  the user explicitly configures an external AI provider and accepts the disclosure.
- Archive extraction is guarded against ZIP bombs, path traversal, malicious names,
  depth/count/size limits.
- No filesystem paths are exposed to users; no raw document text or secrets are logged.
- Extracted content is escaped before display.

## 10. Current API surface (as built)

Milestone 1 shipped the CREATE and IMPORT stages; Phase 2 added the scan
lifecycle and the workspace bundle now carries the inspection results. The
server is a `node:http` server (see `apps/server/src/routes.ts`) with a
Zod-validated JSON contract and a single error envelope
`{ "error": { "code", "message" } }`:

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Liveness probe |
| GET | `/api/deliveries` | List deliveries (with state + release verdict) |
| POST | `/api/deliveries` | Create a delivery (name, recipient, brief, restricted terms, notes) |
| GET | `/api/deliveries/:id` | Full workspace bundle: delivery + requirements + files + audit + `scanStatus` + `scanCurrent` (latest full run) + `scanHistory` |
| PATCH | `/api/deliveries/:id` | Edit delivery fields (partial patch) |
| DELETE | `/api/deliveries/:id` | Delete delivery, its files and history |
| GET | `/api/deliveries/:id/files` | List stored files |
| POST | `/api/deliveries/:id/files` | Import files (multipart, streamed, byte-counted) |
| DELETE | `/api/deliveries/:id/files/:fileId` | Remove a stored file |
| GET | `/api/deliveries/:id/requirements` | List expected deliverables |
| POST | `/api/deliveries/:id/requirements` | Add one or many requirements |
| PATCH | `/api/requirements/:id` | Edit a requirement (ownership-checked) |
| DELETE | `/api/requirements/:id` | Remove a requirement |
| GET | `/api/deliveries/:id/audit` | Audit trail for the delivery |
| POST | `/api/deliveries/:id/scans` | Queue a deterministic scan run → `202` (`409` if one is in progress, `400` if there is nothing to inspect) |
| GET | `/api/deliveries/:id/scans` | `{ scanStatus, runs }` — run history, newest first |
| GET | `/api/deliveries/:id/scans/:runId` | `{ run }` — full run with per-file results and check statuses (`404` for missing/foreign ids) |

Non-`/api` GET requests fall through to the SPA's `index.html`. Every mutation writes
an audit event (`delivery_created`, `delivery_updated`, `requirements_added`,
`requirement_updated`, `requirement_removed`, `file_imported`, `file_removed`,
`file_rejected_duplicate`) with a stable, human-readable detail.

The scan lifecycle (`NOT_SCANNED` → `QUEUED` → `SCANNING` → `COMPLETED` |
`COMPLETED_WITH_ERRORS` | `FAILED`) is persisted per delivery; runs are settled
at server boot if the process crashed mid-run. `complete` is computed from the
recorded per-file coverage, never supplied by a caller. See
`INSPECTION_RULES.md` for the coverage model and the inspector rule set.

## 11. Inspection engine (Phase 2, as built)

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
- `apps/server/src/scan.ts` — `ScanService`: queues a run, inspects files in
  upload order, persists incrementally, computes `complete` from recorded
  results, and leaves the UI to poll `reload` while QUEUED/SCANNING.
- The workspace screen shows per-file check statuses, limitations and run
  history; findings carry locator + excerpt evidence. Empty findings state
  copy explicitly says zero findings ≠ fully inspected.

Still absent: contextual intelligence (AI), package-level intelligence
(brief/version/consistency rules), the release-decision engine, and the
manifest/report generator. The web app renders nothing for those that pretends
it exists.

---

What arrived where:

| Stage | M1 | Phase 2 (current) |
|---|---|---|
| CREATE / IMPORT | done | done |
| INSPECT (deterministic) | stubs | **built** — this document and `INSPECTION_RULES.md` |
| REVIEW (findings UI) | teaching stub | Inspection panel + findings screen, real data only |
| VERIFY (release engine) | verdict on list screens from M1 state | not yet — verdicts are not computed from inspection coverage |
| RELEASE (manifest/report) | not built | not built |

---

*This document is a snapshot of the built system, not a promise of future
milestones. Update it in the same commit as the code it describes.*
