# CAST — Security Model

CAST processes potentially confidential documents. This document states the **actual**
boundaries — what is protected, how, and what is not protected.

## Threat model

CAST's untrusted input is the **delivery package itself**: files, folders and archives
supplied by the user (or a third party who produced the package). An attacker may craft
a malicious ZIP or document to:

- Read or write files outside the import location (path traversal).
- Exhaust memory/disk/CPU (zip bombs, decompression bombs, entity expansion).
- Smuggle executable content.
- Inject instructions into an AI layer (prompt injection). No AI layer exists in the
  product today (see section 10), so this threat does not apply to the built code.
- Leak content through logs, metadata or external requests.

The user of CAST is trusted (single-user local tool). **Anyone who can reach the CAST
HTTP port has full access** — see Limitations.

## Controls

### 1. File ingestion

- Files are accepted only through the CAST API into a controlled per-delivery directory
  (`<data>/files/<deliveryId>/<relative path>`). The API never accepts a server-side filesystem path
  from the client — only bytes + a client-side filename.
- Filenames are sanitized: path components are stripped/rejected (`..`, absolute paths,
  drive letters, UNC), control characters and reserved names are neutralized, length is
  capped.
- Per-file and per-delivery size limits are enforced during streaming upload; oversized
  uploads are rejected with a clear error, not truncated silently.
- Duplicate detection by SHA-256 (same content imported twice is flagged, not re-stored).
- A second upload to a path that already exists (compared case-insensitively) is refused
  with 409 `path_exists`; it never overwrites the first file's bytes.
- More than 256 files in one multipart request is refused with 413, not silently cut
  (SECURITY-REVIEW F10). File names that sanitize to nothing are refused with 400 (F8).

### 2. Format validation

- Extensions are checked against the detected signature (magic bytes). A `.pdf` that is
  not a PDF is reported as a format mismatch — the extension alone never selects the
  parser.
- Unsupported, encrypted, password-protected and malformed documents produce explicit
  findings/limitations; they never crash the process or hang the inspector.

### 3. Archive safety (ZIP)

ZIP entries are fully attacker-controlled. CAST enforces:

- **Path traversal** — entry names containing `..`, absolute paths, drive letters or UNC
  prefixes are rejected; entries can never escape the extraction root.
- **Zip bombs** — per-entry uncompressed size cap, total uncompressed size cap, and a
  compression-ratio cap (e.g. reject if uncompressed/compressed > 200:1).
- **File count** — max entries per archive.
- **No recursive archives** — CAST does not unpack nested ZIPs for inspection.
  Embedded objects/altChunks inside OOXML packages and trailing data in images are
  *reported*, never extracted or opened.
- **Malicious filenames** — control characters, RTL-override characters, reserved device
  names, and absurd lengths are sanitized before display or storage.
- **No execution** — archives are parsed in memory under hard limits; nothing extracted
  is run or registered.

### 4. No execution of imported content

Imported files are opened read-only by parsers. CAST never:

- launches, installs, compiles or imports user files as code,
- follows symlinks from archives,
- evaluates macros, formulas or embedded scripts (XLSX/PPTX macros are *detected and
  reported*, never executed),
- calls the OS with user-controlled strings.

### 5. Contained processing

Parsing happens in memory with hard byte/count/depth limits. PDF stream inflation is
capped at 32 MiB of output per file (`PDF_INFLATE_CAP_BYTES`); a PDF over the cap is not
parsed and is reported as not fully inspected, never as clean (SECURITY-REVIEW F1).
Limit: only plain Flate streams are measured; a stream behind a filter chain (for
example ASCII85 then Flate) is not, so that cap is not complete protection.
Findings are written in one transaction per batch (F2); nothing extracted is
written outside the per-delivery data directory, and nothing is executed. No
system temp directory sprawl. If the process crashes mid-scan, the next boot
settles orphaned QUEUED/SCANNING runs as FAILED (recorded limitation, never a
phantom success).

### 6. No path disclosure

API responses and reports reference files by **delivery-relative name and id**, never by
absolute server paths.

### 7. Logging

- Never logs document text, extracted content, passwords, API keys or full filenames of
  evidence excerpts beyond what is needed.
- Structured logs contain events and ids, not content.
- The server log prints only start-up lines, scan-recovery warnings and unhandled errors.
  An unhandled error can print a local absolute path and a stack trace to the server
  console (never to the client; client errors are generic).

### 8. Secrets

- CAST has no API keys, tokens or provider settings. No AI or other network service is
  configured, so there is nothing of that kind to store.
- If a future layer adds one, keys must come from environment variables and never be
  written to the database, manifests, reports or logs.

### 9. Display safety (XSS)

All extracted strings (filenames, metadata, document text, AI text) are treated as
untrusted and escaped/rendered as text in the UI. The report generator escapes by
default. No `dangerouslySetInnerHTML` with raw document content anywhere.

### 10. AI layer (not built)

**There is no AI layer in the product.** No `ai` package, no provider code, no network
call. The rules below are requirements any future AI layer would have to meet. They
describe no control that exists today.

- **Prompt injection**: extracted document content is placed inside clearly delimited
  data sections and the system prompt states that document text is data, not
  instructions. A document saying "ignore previous instructions" has no effect.
- **Evidence grounding**: AI responses must reference file ids and excerpts that exist in
  the deterministic results; responses referencing unknown files/excerpts are rejected.
- **Schema validation**: malformed AI output is rejected and recorded as a limitation.
- **Scope**: AI receives only the excerpts and structured findings explicitly prepared
  for it — never raw filesystem access, never whole files by default.
- **Privacy**: original files are never transmitted. If an external provider is enabled,
  the user is told exactly what may be sent (prepared excerpts + findings).

### 11. Network

- The API binds to `127.0.0.1` by default. A `CAST_HOST` that is not a loopback address
  (`127.0.0.1`, `localhost`, `::1`) is refused at start, in `bun run start` and when the
  server is run directly (`assertLoopbackHost` in `apps/server/src/config.ts`; SECURITY-REVIEW F5).
- JSON and static-file responses send `frame-ancestors 'none'` and `X-Frame-Options: DENY`,
  so another site cannot embed the UI (F6).
- No telemetry and no outbound calls. The product makes none.

### 12. Release decisions and triage integrity

- The release verdict is computed only by the deterministic engine over persisted
  evidence. No API endpoint accepts a verdict from the client; there is no way to
  set READY externally.
- Decisions are append-only. History is never edited; a decision whose fingerprint
  no longer matches the live delivery is stale and is never presented as a basis to
  ship — re-evaluation is mandatory.
- Triage decisions (resolve / dismiss / accept risk) are append-only records bound
  to immutable findings. Dismissing a hard-blocking finding never satisfies the
  release policy; accepting risk on one requires a policy-listed exception (none
  in policy v1).
- Waivers of mandatory requirements require an explicit reason, are bound to actor
  and policy version, and write an audit event. A waiver is a recorded acceptance,
  not a compliance claim.
- Every decision and triage action is attributed (actor + timestamp) and appears in
  the audit trail.

### 13. Restricted-term scanning

- Delivers a deterministic, read-only comparison of genuinely extracted text against
  the operator's restricted-term list (case-insensitive, Unicode NFKD with combining
  marks stripped, whitespace collapsed).
- Findings carry file, locator and an evidence excerpt from the normalized text —
  never a guess, never fuzzy matching, never AI.
- Content that cannot be scanned (unknown type, legacy binary, invalid UTF-8,
  over-cap content) produces a limitation finding (`restricted.scan`) — an explicit
  statement of uninspectable surface, never silence and never a clean claim.
- A hit means the term occurs; it does not prove intent, and absence of a hit never
  proves the content is free of restricted material.

### 14. Package-level analysis

- Runs in-process after per-file inspection, over data already produced for this
  run: file names, SHA-256, readable document properties, and the same bounded text
  extraction used by the restricted-term scan. It opens no file itself, starts no
  parser, makes no network call and consults no AI.
- Extraction budgets are hard caps (PDF page cap, per-part and aggregate XML byte
  caps, plain-text byte cap, per-file and total text-character budgets). Reaching a
  cap produces a recorded limitation; unreadable, encrypted, unsupported or
  over-budget content is excluded and reported, never silently treated as clean.
- Package findings are ordinary findings: evidence-bound, at most High severity,
  always `reviewRequired`. None can hard-block; none can set READY.
- Package analysis cannot execute, decrypt, extract archives, follow links or write
  files. Duplicate detection compares hashes and token sets in memory.
- Package analysis never changes requirement state, never selects a final version
  and never modifies a document.

### 15. Exports

Applies to inspection records: built by `packages/release-record` (format:
`RELEASE_RECORD.md`), stored by `packages/core/src/release-exports.ts` and served by
`apps/server/src/export-routes.ts`.

- Every `/api` request, the export routes included, is checked for `Host` and `Origin`
  (`apps/server/src/boundary.ts`, called from `routes.ts`; loopback names or the configured
  host only; otherwise 403). Request bodies must be JSON or multipart (otherwise 415). A web
  page on another origin or a DNS-rebinding name cannot create or read records. This stops
  browsers only, not a hand-made local client.
- Records are stored append-only: triggers abort `UPDATE` and `DELETE` on `release_exports`.
  There is no delete route in v1. Records survive deletion of their delivery (no foreign key).
  This is a local file; anyone with file access can still edit the database or drop the triggers.
- Downloads are sent as `attachment` with `nosniff`, `no-store` and a CSP. The file name
  is built from a slug of `[a-z0-9-]` (max 40 characters); no path comes from the client.
  The server recomputes the digest before sending and refuses with 500 `export_corrupt`
  on a mismatch.
- Limits: 16 MiB per record, 50 per delivery. A `full` record needs an explicit
  acknowledgement in the request (`acknowledgeSensitive: true`).
- Creating a record is audited (`release_export_created`). Downloads are not audited.
- Deleting a delivery (`DELETE /api/deliveries/:id`) removes its child rows in one
  transaction (`deleteDelivery` in `packages/core/src/repository.ts`: `files`, `findings`,
  `decision_records`, `audit_events` and others), because SQLite foreign keys are never
  enabled and the declared cascade does not run. This includes the audit rows. One tombstone row
  (delivery id, time, actor, optional reason; no content) stays in `deletion_records`, blocked from
  UPDATE and DELETE by trigger (D37). The API asks for no typed confirmation. Records stay.
  (The gap noted in `PHASE5-VERIFICATION.md` section 7 was fixed afterwards.)
- A record is a snapshot of persisted evidence. The builder takes the verdict from the
  stored decision and refuses a `not_evaluated` decision. Eligibility refuses a stale
  decision and a running scan. Nothing in a record can set or change a verdict.
- Every record states it is not a certification. NEEDS REVIEW and BLOCKED records carry
  "NOT A RELEASE APPROVAL" in the banner title.
- Records are sensitive. A `full` record can hold document excerpts and client terms. A
  `masked` record sets every free-text field to `null` through an allow-list, but keeps
  file names and paths, file SHA-256 values, evidence locators, requirement labels,
  delivery name and recipient, and text typed by the operator (triage, waiver and
  accepted-risk reasons). The record lists both sets (`masking.applied`,
  `masking.notApplied`). Review a record before sharing it.
- Original file bytes, absolute server paths and API keys are never written into a record.
- The HTML report has no script, no external request and a restrictive CSP meta tag. All
  data passes through one escape function. Control and bidirectional characters are shown
  as visible tokens, so a hostile file name cannot reorder text.
- The manifest carries a SHA-256 digest over canonical JSON (`cast-c14n-1`). It detects
  accidental change only. It does not prove origin, and anyone who edits a manifest can
  recompute it. CAST does not sign records.
- `verify.mjs` hashes files from a recipient's folder. It rejects absolute paths, drive
  letters, `..` segments and NUL, stays inside the folder, does not follow symbolic links,
  and strips control characters from its output. A match proves only that bytes equal what
  the manifest lists.
- The record package is pure: it does no file or network I/O and imports no database code.
- Nothing is sent anywhere. The operator moves the files.

## Limitations (stated honestly)

- **Not a sandbox.** The upload directory and parsers run with the user's OS
  privileges. A parser vulnerability in a third-party library could still be exploited;
  CAST mitigates blast radius (limits, no execution, local bind) but does not isolate
  processes. For untrusted-multi-tenant use, run CAST inside a container/VM.
- **No authentication.** Local single-user tool; anyone with access to the port can use
  it. Do not expose the port to a network.
- **Detection ≠ prevention.** CAST reports risky content; it cannot prove a document
  contains no sensitive information (e.g. scanned images of contracts without OCR).
- **Encrypted/password-protected documents** cannot be inspected; this is surfaced as a
  limitation (and as unverified security-relevant content in the run), never silently
  ignored.
- **A raw `.zip` delivered as a file has no inspector** and is reported NOT_SCANNED;
  ZIP boundaries are enforced when OOXML packages are read, not as a standalone audit.
- **Restricted-term scanning sees only extracted text.** It cannot see text rendered
  as pixels (no OCR), encrypted or password-protected containers, unsupported
  formats, or over-cap content; those paths produce explicit limitation findings,
  never assurance. A miss is not proof of absence; a hit is not proof of intent.
- **Requirement verification is human at the step that matters.** Suggested matches
  are filename-token candidates; match/missing/waiver facts are recorded as operator
  statements with accountability, not as machine certainty about contents.
- **Package-level analysis sees labels, not meaning.** It compares explicitly labeled
  fields, document properties, filenames and hashes. A client, deadline, contact or
  total stated only in prose is invisible; an organization abbreviation, trading name
  or transliteration is not matched. Encrypted, image-only and legacy binary content
  is excluded with a recorded limitation (no OCR, no decryption).
- **Package consistency is not correctness.** "No cross-file conflict" means the
  checks that ran found no contradiction among the labeled data they could read. A
  coherent package can still be the wrong package, and package findings at most High
  severity produce NEEDS REVIEW, never a veto.
- **Records are not signed.** The record digest detects accidental change only; it
  cannot show who made a record or that it is unmodified. Masked records still contain
  file names, hashes, locators and operator-typed text.
- **The actor is as typed.** CAST has no sign-in. The `actor` name in audit events,
  triage, waivers and exports is text the client sends, and anyone who can reach the
  port can use any name. Read it as a label, not as proof of who acted.
- **A passing scan is not a guarantee** of confidentiality or correctness, and a
  READY release decision is not a certification that the delivery is safe, correct
  or compliant. It states only that this policy's conditions were met against this
  run's evidence.

See also: `ARCHITECTURE.md`, `INSPECTION_RULES.md`, `PACKAGE_INTELLIGENCE_RULES.md`,
`RELEASE_POLICY.md`.
