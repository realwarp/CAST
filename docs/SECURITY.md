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
- Inject instructions into the AI layer (prompt injection).
- Leak content through logs, metadata or external requests.

The user of CAST is trusted (single-user local tool). **Anyone who can reach the CAST
HTTP port has full access** — see Limitations.

## Controls

### 1. File ingestion

- Files are accepted only through the CAST API into a controlled per-delivery directory
  (`<data>/deliveries/<id>/files`). The API never accepts a server-side filesystem path
  from the client — only bytes + a client-side filename.
- Filenames are sanitized: path components are stripped/rejected (`..`, absolute paths,
  drive letters, UNC), control characters and reserved names are neutralized, length is
  capped.
- Per-file and per-delivery size limits are enforced during streaming upload; oversized
  uploads are rejected with a clear error, not truncated silently.
- Duplicate detection by SHA-256 (same content imported twice is flagged, not re-stored).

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

Parsing happens in memory with hard byte/count/depth limits; nothing extracted is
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

### 8. Secrets

- API keys are read from environment variables at request time; CAST stores only the
  variable *name* in settings.
- Keys are never written to the database, manifests, reports or logs.

### 9. Display safety (XSS)

All extracted strings (filenames, metadata, document text, AI text) are treated as
untrusted and escaped/rendered as text in the UI. The report generator escapes by
default. No `dangerouslySetInnerHTML` with raw document content anywhere.

### 10. AI layer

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

- The API binds to `127.0.0.1` by default (localhost only).
- No telemetry, no outbound calls unless the user explicitly configures an AI provider.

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
- **A passing scan is not a guarantee** of confidentiality or correctness.

See also: `ARCHITECTURE.md`, `INSPECTION_RULES.md`.
