# CAST — Inspection Rules (as built)

This document describes the deterministic inspection engine **as it exists
today**: what it checks, what it declares, what it refuses to do, and what it
cannot establish. It is the companion to `ARCHITECTURE.md` and is kept honest
by the code it describes (`packages/inspectors`, `packages/archive`,
`packages/shared`, `apps/server/src/scan.ts`, `packages/release-engine`). If the
code changes, this file changes with it. For the release-decision policy built on
this inspection, see `RELEASE_POLICY.md`.

**Golden rule: zero findings never means "fully inspected".** A file with no
findings is only as verified as the checks that actually ran to completion.
Every coverage claim on this page is produced by deterministic engine code —
never by AI, never by the UI, never inferred from silence.

---

## 1. Coverage model

Every check an inspector performs is declared up front as a
`CapabilityDeclaration` (id, one-line label, `securityRelevant`). Every
declared capability resolves to exactly one `CheckResult`. A declared
capability with no result is recorded as SKIPPED, never as a pass.

### Check statuses (fixed across engine, API and UI)

| Status | Meaning |
|---|---|
| `PASSED` | The check ran to completion over its full scope and found nothing. |
| `FINDINGS` | The check ran to completion and produced findings. |
| `UNSUPPORTED` | The inspector cannot perform this check on this file (capability gap: encrypted content, constructs the parser cannot resolve). **Never a success.** |
| `SKIPPED` | The check was deliberately not run to completion (resource cap, blocked precondition, or missing implementation). May carry partial findings. |
| `FAILED` | The check was attempted but errored. |

Only `PASSED` and `FINDINGS` mean *verified*. Everything else is a coverage
gap.

### Coverage tiers (`CoverageSummary.complete`)

1. `complete === true` — every declared capability ran to completion.
2. `complete === false`, `unverified` `[]` — gaps exist, none are security-relevant.
3. `complete === false`, `unverified` non-empty — security-relevant content is unverified.

A delivery-level run is `complete` only when it had at least one file and
every file's inspector verified every declared capability.
`unverifiedSecurityFiles = filesPartial + filesUnsupported + filesFailed`.

Security-relevant capabilities are marked `securityRelevant: true` where
declared. At the time of writing **every declared capability in all three
inspectors is security-relevant**.

### What creates coverage

Only deterministic code. AI review may interpret findings but never
establishes coverage, and no AI is wired into the scan path at all.

---

## 2. Scan lifecycle (persisted)

```
NOT_SCANNED ──(scan queued)──▶ QUEUED ──▶ SCANNING ──▶ COMPLETED
                                       └▶ COMPLETED_WITH_ERRORS
                                       └▶ FAILED
```

- `NOT_SCANNED` — no run exists for the delivery.
- `QUEUED` — a run record exists; no file inspected yet.
- `SCANNING` — engine is working; counters reflect finished files only.
- `COMPLETED` — every file inspected and every check verified.
- `COMPLETED_WITH_ERRORS` — run finished, but at least one file could not be
  fully verified (unsupported format, capability gap, failed inspection).
  `complete` is `false`.
- `FAILED` — the run itself aborted before finishing (e.g. the engine threw
  before settling, or the process crashed; orphaned QUEUED/SCANNING runs are
  settled as FAILED at server boot).

Per-file `ScannedFile.status` is one of `NOT_SCANNED | COMPLETED |
COMPLETED_WITH_ERRORS | FAILED`. A file that no inspector claims is
`NOT_SCANNED` and counts toward incomplete. An inspector that throws marks
**all** its declared checks FAILED and produces a finding-less FAILED file
rather than crashing the run. An empty delivery settles as
`COMPLETED_WITH_ERRORS` with a limitation.

### API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/deliveries/:id/scans` | Queue a deterministic scan run → `202`. `409` if one is in progress; `400` if the delivery has no inspectable files. |
| GET | `/api/deliveries/:id/scans` | `{ scanStatus, runs }` — run history, newest first. |
| GET | `/api/deliveries/:id/scans/:runId` | `{ run }` — full run with per-file results. `404` for missing/foreign run ids. |

Runs are persisted incrementally (`scan_runs`, `scan_file_results`): counters
and committed files reflect finished work only, so an interrupted run never
shows invented progress. `complete` is computed from recorded results at
settle time; it is never supplied by a caller.

---

## 3. Archive boundaries (`@cast/archive`)

All ZIP handling — OOXML packages and the archive safety layer — goes through
one strict implementation. Hard limits (rejected before decompression):

| Limit | Value |
|---|---|
| Entries per archive | 10,000 |
| Max declared compressed size (one entry) | 256 MiB |
| Max declared uncompressed size (one entry) | 256 MiB |
| Max total uncompressed bytes | 1 GiB |
| Max per-entry compression ratio | 200:1 |
| Max entry-name encoded bytes | 1,024 |
| EOCD backward-scan window | 65,557 bytes |
| Central directory cap | 32 MiB |
| Per-entry extra/comment field caps | 4,096 bytes each |

Entry names: traversal (`..`), absolute paths, drive letters and UNC prefixes
are rejected. Encrypted entries are refused. Content is decompressed in
memory under these limits; nothing extracted is executed, registered, or
followed (no symlinks).

---

## 4. Inspectors (`@cast/inspectors`)

Three inspectors exist today: **PDF** (`pdf.ts`, pdf.js), **OOXML**
(`ooxml.ts` — DOCX/XLSX/PPTX, hand-built bounded XML reader, no external
XML parser), and **Image** (`image.ts` — PNG/JPEG/GIF/WebP/BMP/TIFF, hand
parsers). Unsupported image formats (SVG, HEIC/HEIF, AVIF, ICO, JXL, JP2,
PSD) are claimed only to report `UNSUPPORTED` — never treated as clean.

Every inspector: reads bytes read-only; never executes content (no JS
engine, no macro/formula evaluation, no network, no shell); validates with
Zod at the boundary; records limitations explicitly when a property cannot be
established.

### 4.1 PDF — `pdf.ts`

**Declared capabilities** (all security-relevant): `pdf.parse`,
`pdf.structure`, `pdf.encryption`, `pdf.pages`, `pdf.annotations`,
`pdf.javascript`, `pdf.auto_actions`, `pdf.embedded_files`, `pdf.forms`,
`pdf.metadata`, `pdf.xmp`.

Two truth sources, layered deliberately:

- **Lexical scan** (`scanLexical`, raw bytes) works even when the parser
  cannot. It locates/validates `%PDF-` header offset, `%%EOF` markers,
  `startxref` value/position (classic `xref` table vs xref stream), trailing
  bytes after the last EOF, incremental-update `%%EOF` repetitions,
  orphan `objStm` tokens, `/Encrypt` token count, embedded-file / `/OpenAction`
  / `/AcroForm` / `/XFA` / `/AA` tokens, and byte offsets of `/S /JavaScript`
  action dictionaries.
- **Parser path** (`pdfjs-dist` pinned at 6.5.438). `PARSER_DEPENDENT`
  capabilities are `pdf.encryption, pdf.pages, pdf.annotations, pdf.javascript,
  pdf.auto_actions, pdf.embedded_files, pdf.forms, pdf.metadata, pdf.xmp`.

**Load-failure disposition:**

| Parser error | Capabilities | Findings |
|---|---|---|
| no `%PDF-` anywhere | all UNSUPPORTED except parse FAILED | `pdf.parse.not_pdf` (High) |
| `PasswordException` | parse FAILED; encryption FINDINGS-eligible; contents UNSUPPORTED | `pdf.encryption.password_protected` (High) |
| `InvalidPDFException` | parse FAILED; contents UNSUPPORTED | `pdf.parse.invalid` (High) |

Syntax structure checks (`pdf.structure.*`) remain lexical and run regardless
of parse outcome.

**Page walk cap:** at most **300 pages** are walked (`PDF_PAGE_WALK_CAP`).
Pages beyond the cap are recorded as a limitation. JavaScript actions are
enumerated from the document (`getJSActions()`), each walked page
(`page.getJSActions()`), and widget annotations (`.actions` exposed on those
only — non-widget `/AA` JavaScript is caught by the lexical `/AA` token count
and reported as `pdf.javascript.unexposed_action`). Automatic actions are
examined for the document **catalog open action** (`pdf.auto_actions.open_javascript`,
`pdf.auto_actions.open_named`, `pdf.auto_actions.open_unresolved`) and for
**page-level** actions (`pdf.auto_actions.page`). Embedded files are
enumerated via `getAttachments()` (covers `/Names//EmbeddedFiles`) and
file-attachment annotations; unaccounted ones are reported.

**Rule ids:**

`pdf.parse.not_pdf`, `pdf.parse.invalid` ·
`pdf.structure.header_offset`, `pdf.structure.no_eof`, `pdf.structure.trailing_data`,
`pdf.structure.startxref_invalid`, `pdf.structure.incremental_updates`,
`pdf.structure.orphan_object_stream` ·
`pdf.encryption.password_protected`, `pdf.encryption.empty_user_password`,
`pdf.encryption.orphan_encrypt` ·
`pdf.javascript.document`, `pdf.javascript.open_action`, `pdf.javascript.page_action`,
`pdf.javascript.annotation`, `pdf.javascript.unexposed_action` ·
`pdf.auto_actions.open_javascript`, `pdf.auto_actions.open_named`,
`pdf.auto_actions.open_unresolved`, `pdf.auto_actions.catalog`, `pdf.auto_actions.page` ·
`pdf.embedded_files.named`, `pdf.embedded_files.annotation`, `pdf.embedded_files.unaccounted` ·
`pdf.annotations.comment`, `pdf.annotations.hidden`, `pdf.annotations.media` ·
`pdf.forms.acroform`, `pdf.forms.xfa` ·
`pdf.metadata.author`, `pdf.metadata.software`, `pdf.metadata.dates` ·
`pdf.xmp.creator`, `pdf.xmp.software`, `pdf.xmp.geolocation`

**Never:** PDF JavaScript is never executed — not via pdf.js evaluation, not
via a JS engine, not "for analysis". Embedded files are never opened. Encrypted
documents are never decrypted with a guessed password.

**Honest limits:** full content inspection requires a parseable document; an
encrypted PDF yields `pdf.parse.invalid`-adjacent results only — parse is
FAILED, structure is lexical, all content checks are UNSUPPORTED, and the
delivery is reported with unverified security-relevant content. XMP is only
read when it is valid UTF-8 in a packet the lexical scan can locate.

### 4.2 OOXML — `ooxml.ts` (DOCX / XLSX / PPTX)

One engine, three format descriptors. Package read once via
`openZipFromBuffer` (encrypted entries rejected; entry limits from §3).
`[Content_Types].xml` and `_rels/.rels` must exist; a missing, unreadable or
ambiguous main part (duplicate `word/document.xml`, `xl/workbook.xml`,
`ppt/presentation.xml`) is a parse failure. Part names are compared
case-insensitively; relationship targets are resolved with escape detection
(`structure.relationship_escape`).

XML is read through the bounded **XML reader** (`xml.ts`): no DOCTYPE is ever
accepted (no entity expansion), only predefined and numeric entities, nesting
depth ≤ **512**, materialized elements ≤ **200,000**, hard first-error
matching — a document that fails to parse is recorded as a limitation, never
"recovered" into a plausible tree.

Hard caps per part: XML part > **8 MiB** or package-wide XML > **64 MiB**, or
more than **256 XML parts** — not parsed, recorded as a limitation. Findings
caps per check: structure 40, comments 100, other per-part findings
(hidden content, rows/columns/sheets, relationships, embeddings, macros) 50–100.

**Declared capabilities** (ids are prefixed per format; all
security-relevant): `{format}.parse`, `{format}.structure`,
`{format}.metadata`, `{format}.comments`, `{format}.revisions` (**DOCX only**),
`{format}.hidden_content`, `{format}.notes` (**PPTX only**),
`{format}.external_links`, `{format}.embedded_objects`, `{format}.macros`,
`{format}.xml`.

Checks by format — DOCX: tracked changes (`ins`/`del`/move cells/formatting
revisions), hidden text (`w:vanish`), comments, external relationships,
embedded OLE/altChunk objects, VBA (`vbaProject.bin`, `vbaProjectSignature.bin`,
`vbaData.xml`, ActiveX), metadata (author, last-modified-by, company, manager,
application, timestamps), comments/notes.
XLSX: hidden sheets (`veryHidden`/`hidden`), hidden rows and columns, comments
(legacy + threaded), external relationships, embedded objects (embeddings,
OLE packages), VBA (`vbaProject*.bin`, `vbaData.xml`, ActiveX), metadata.
PPTX: hidden slides (`show="0"`), speaker notes, comments (+ person directory),
external relationships, embedded objects, VBA, metadata.

**Rule ids:** `{format}.parse.{not_zip, unreadable_container, encrypted,
invalid_content_types, missing_content_type, wrong_content_type,
missing_main_part, ambiguous_main_part}` ·
`{format}.structure.{missing_part, duplicate_entry, malformed_relationships,
relationship_escape, missing_relationship_target, office_document_target}` ·
`{format}.metadata.{author, last_modified_by, company, manager, application,
timestamps}` ·
`{format}.comments.comment` ·
`{format}.revisions.tracked_change` (docx) ·
`{format}.hidden_content.{hidden_text, hidden_sheet, hidden_rows,
hidden_columns, hidden_slide}` (as applicable) ·
`{format}.notes.speaker_notes` (pptx) ·
`{format}.external_links.relationship` ·
`{format}.embedded_objects.{object, alt_chunk}` ·
`{format}.macros.{vba_project, vba_data, active_x}` ·
`{format}.xml.{malformed, unreadable}`
(where `{format}` = `docx` | `xlsx` | `pptx`)

**Never:** macros are detected by signature (`vbaProject.bin`, macro-enabled
content types) and reported, never opened or executed. Formulas are never
evaluated. External relationships are reported, never followed.

### 4.3 Image — `image.ts`

**Declared capabilities** (all security-relevant): `image.parse`,
`image.metadata`, `image.gps`, `image.embedded`, `image.integrity`.

Supported formats: **PNG, JPEG, GIF, WebP, BMP, TIFF**. SVG/HEIC/HEIF/AVIF/
ICO/JXL/JP2/PSD are declared as claimed-yet-unparseable and their checks
record `image.parse.unsupported_format` (limitation, severity medium) —
reported as a coverage gap, never as a pass.

Checks: header/dimension sanity (truncated headers → `image.parse.bad_header`);
magic-byte vs extension mismatch (`image.parse.not_an_image`); metadata fields
(software, author, camera, datetime, serial, copyright, description, comment)
and EXIF/IPTC/XMP/MakerNote presence; GPS coordinates (`image.gps.location`,
High); embedded thumbnails; trailing bytes past container end
(`image.embedded.trailing_data`, High); container integrity — truncation,
CRC mismatch, malformed structure (`image.integrity.*`).
Metadata that exists but cannot be decoded records `image.metadata.incomplete`
and degrades the capability to SKIPPED/`UNSUPPORTED` as appropriate — it is
never silently dropped.

**Pixel data is deliberately not decoded.** `image.integrity` is scoped to
container structure (headers, chunk/IFD tables, CRC, EOF) and says so; image
content cannot and is not verified. No OCR, no rendering, no AI vision.

**Rule ids:** `image.parse.unsupported_format`, `image.parse.bad_header`,
`image.parse.not_an_image` ·
`image.metadata.{software, author, camera, datetime, serial, copyright,
description, comment, maker_note, incomplete}` ·
`image.gps.location` ·
`image.embedded.{thumbnail, trailing_data}` ·
`image.integrity.{truncated, crc_mismatch, malformed_structure}`

---

## 5. Restricted-term content scan (pipeline-level)

Not an inspector — a scan stage that runs over the package alongside the
inspectors during a run, scoped to the operator's restricted-term list (the
delivery's `restrictedTerms`). Deterministic, read-only text comparison — never
AI, never fuzzy matching. See `packages/inspectors/src/restricted.ts`.

**Scope of genuinely extracted text:** PDF page text via pdf.js (within the
existing 300-page cap), OOXML text-bearing XML parts (same 8 MiB/part, 64 MiB
package caps as §4.2), SVG text/markup, and plain-text formats decoded as
UTF-8 (≤ 16 MiB). Binary/legacy containers and unparsable content cannot be
scanned.

**Ground rules:**

- Matching is case-insensitive on Unicode NFKD-normalized text with combining
  marks removed and whitespace collapsed. Evidence excerpts come from the
  *normalized* text; this is disclosed in every finding's explanation.
- Each hit produces a `restricted.term` finding (High, reviewRequired) with
  file + locator (page / part path + element context) and ≤ 5 evidence
  excerpts; at most 25 findings per file.
- A file that cannot be scanned produces a `restricted.scan` limitation
  finding (with `reviewRequired`) — an explicit, visible statement of
  uninspectable surface. It is never silently passed.
- A hit proves the term occurs, not why. Restricted findings are ordinary
  findings for the release engine — never auto-blocking, never auto-satisfied.
- SVG files have no dedicated inspector; for them the restricted scan is the
  only content-reading check that runs, and its limitations cover the rest.

**Rule ids:** `restricted.term`, `restricted.scan`.

## 6. Findings vs. limitations

- **Findings** are produced only with evidence from the file itself
  (locator such as `word/document.xml (w:vanish)` or a byte offset; short
  excerpt where safe). Findings never reference content outside the file.
- **Limitations** describe what could *not* be established (e.g. "document is
  encrypted", "XML part too large to verify", "256-part cap reached").
  Limitations are first-class output and appear alongside findings and per-check
  statuses; they do not hide behind a clean verdict.

---

## 7. What the engine never does

- No content execution of any kind (JS, macros, formulas, embedded objects).
- No network access, no external AI calls in the scan path.
- No decryption of encrypted material.
- No OCR / computer vision / pixel decoding.
- No guessing: unknown capability ⇒ UNSUPPORTED/SKIPPED/FAILED, never PASSED.
- No release decision is produced without the run's limitations being visible;
  incomplete coverage never becomes READY silently (see `RELEASE_POLICY.md`).

---

## 8. Release decisions

Release decisions are computed by `packages/release-engine` — a pure,
deterministic module (no I/O) implementing policy v1.0.0: four states
(`ready` / `needs_review` / `blocked` / `not_evaluated`), precedence 1–7,
hard blocks declared by rule id, full trace of refs and reasons, append-only
decision history and fingerprint-based freshness. The policy, its reason
codes, the waiver/dismiss/accept-risk semantics and the limitations that bind
every decision are documented in **`RELEASE_POLICY.md`** — read it before
relying on a verdict. A decision is never computed from an incomplete run
silently; incomplete security coverage keeps the delivery out of READY, and
zero findings with coverage gaps is never READY.

---

## 9. Determinism

Given the same bytes and the same engine build, results are identical. Run
history is append-only; runs are not edited after settle. Counters and
`complete` are computed from persisted `scan_file_results`, never supplied by
the client.

---

## 10. Package-level checks (Phase 4, pipeline-level)

Not inspectors — a deterministic stage that runs inside every scan run after all
per-file inspections have settled and before the run settles. See
`packages/intelligence` and the normative catalogue in
`PACKAGE_INTELLIGENCE_RULES.md`.

**Coverage model.** The 16 declared checks use the same five statuses as §1
(PASSED / FINDINGS / UNSUPPORTED / SKIPPED / FAILED), each with a human-readable
detail and `filesConsidered` / `filesExcluded`. A check that could not run is
never PASSED; an unimplemented declared check resolves to UNSUPPORTED. Package
`complete` means every declared check ran — not that the package is consistent.

**What the checks read.** Explicitly labeled fields, OOXML/PDF document
properties, filenames and SHA-256, plus bounded extracted text from
`packages/inspectors/src/text.ts`. Free prose is never attributed. Files that
cannot be read are excluded and reported.

**Persistence and ordering.** Exactly one `package_analysis` record per run,
written after per-file results and before settle; re-scanning recomputes it.
Package findings are ordinary run-bound findings with `fileId: null` and
multi-file evidence, appended before the analysis record. A FAILED run has no
package analysis; a partial individual run yields incomplete package coverage,
never an apparently complete reading.

**Release.** All package rules are `reviewRequired` and at most High severity.
They are not in the hard-block catalogue and require no policy change: an open
package finding yields NEEDS REVIEW, and triage uses the existing append-only
decision log. See `RELEASE_POLICY.md`.
