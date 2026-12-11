<div align="center">
  <h1>CAST</h1>
  <p><strong>Shape the handoff.</strong></p>
  <p>Local-first verification for client project deliveries.</p>
  <p>
    <a href="#demo">Watch the demo</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="docs/SUBMISSION-READINESS.md">Project overview</a> ·
    <a href="docs/FINAL-ACCEPTANCE-R3.md">Verification report</a>
  </p>
</div>

<p align="center">
  <img alt="MIT license" src="https://img.shields.io/github/license/realwarp/CAST?style=flat-square">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-React-3178C6?style=flat-square">
  <img alt="Bun workspace" src="https://img.shields.io/badge/runtime-Bun-f9f1e1?style=flat-square">
  <img alt="Local first" src="https://img.shields.io/badge/architecture-local--first-667085?style=flat-square">
</p>

CAST helps you check a project delivery before it leaves your hands. Bring together the files, the requirements and the evidence in one local workspace. CAST inspects supported files, compares information across the package, makes gaps visible, and records the decisions a person makes during review.

It is built for people who send client-facing work and need more than a last-minute visual check: consultants, independent operators and small teams preparing document-heavy handoffs.

**CAST is deterministic software, not an AI reviewer.** It runs locally, uses explicit rules, and shows what it could and could not inspect. It does not claim that a delivery is universally safe, correct or compliant.

## Demo

**[▶ Watch the 82-second CAST walkthrough](demo/cast-demo.mp4)**

The walkthrough uses the real CAST web application with synthetic documents. It demonstrates a cross-file client-name conflict, evidence and a recorded decision, a **NEEDS REVIEW** release state, an exported Release Record and its verification.

A note about the recording: the reviewer decision and record export were performed through the HTTP API, then shown in the real UI. The verification scene is a styled panel displaying the real output from the verifier, not a live terminal. The video does not show a READY approval. See [the demo notes](demo/README.md) for the scene-by-scene breakdown and full disclosures.

## Why CAST exists

A handoff can look finished while still containing a wrong client name, conflicting dates, an old draft, an unexpected file, a hidden comment or a requirement that was never satisfied. These issues are easy to overlook when files are reviewed one at a time.

CAST treats the delivery as a package:

- **Check each supported file** for inspectable content and metadata.
- **Compare the package** for cross-file inconsistencies, duplicates, version clues and unexpected items.
- **Show evidence** so a reviewer can inspect the values and their sources.
- **Keep the human in charge** of triage, requirement decisions and risk acceptance.
- **Record the result** so the review can be revisited and independently checked.

## How it works

`CREATE → IMPORT → INSPECT → PACKAGE INTELLIGENCE → REVIEW → VERIFY → RELEASE RECORD`

| Stage | What happens |
|---|---|
| **Create** | Start a delivery with its recipient, brief and expected deliverables. |
| **Import** | Add files or a folder. CAST preserves nested paths, stores the files locally and records SHA-256 hashes. |
| **Inspect** | Run bounded, deterministic inspectors on supported PDF, Office and image files. Unsupported or incomplete coverage is shown as a gap, not a pass. |
| **Package intelligence** | Run cross-file checks for identity, dates, contacts, totals, duplicates, versions and package anomalies. |
| **Review** | Inspect findings, make an individual decision and provide a reason. Confirm or waive requirements deliberately. |
| **Verify** | Evaluate the current evidence against the versioned release policy. Changes to files or findings make an earlier decision stale. |
| **Release Record** | Export a versioned JSON record and self-contained HTML report. Verify the record digest and, optionally, the delivered files. |

## What CAST provides

### File inspection with visible coverage

CAST currently inspects:

- PDF documents.
- Office Open XML files: DOCX, XLSX and PPTX.
- Supported image files.

Parsing and archive handling are bounded by size and decompression limits. CAST does not execute imported files. When an item cannot be inspected, the coverage state remains visible; unsupported content is not silently labelled clean.

See [inspection rules](docs/INSPECTION_RULES.md).

### Cross-file Package Intelligence

The package analysis layer contains 16 deterministic checks. It can surface issues such as:

- Different client or recipient identities across files.
- Conflicting dates, contacts or financial values.
- Duplicate content and competing versions.
- Unexpected files and package-level inconsistencies.

Each check reports its own outcome, including when it is unsupported, skipped or failed. A check that did not run is not represented as a pass.

See [Package Intelligence rules](docs/PACKAGE_INTELLIGENCE_RULES.md).

### Human-led review and release decisions

- Findings are triaged individually with a recorded reason.
- Requirement suggestions are not automatically confirmed.
- Decisions and review history are append-only through the application.
- A changed delivery makes an earlier release decision stale.
- Release states are **READY**, **NEEDS REVIEW** and **BLOCKED**, evaluated under policy v1.0.0.

A READY result means the configured policy conditions were met against the evidence available in that run. It is not a universal guarantee or a certification.

See [release policy](docs/RELEASE_POLICY.md) and [product decisions](docs/DECISIONS.md).

### Exportable Release Records

A Release Record contains a versioned JSON manifest and a self-contained HTML report. Evidence is masked by default. Full evidence requires an explicit acknowledgement because it may contain client text.

A record can be exported in NEEDS REVIEW or BLOCKED states, but those records are labelled as **not a release approval**. A standalone verifier checks the record digest and can also compare the delivered files.

The digest detects accidental changes. **Release Records are unsigned** and do not prove who created them.

See [Release Record format and verification](docs/RELEASE_RECORD.md).

## Quick start

### Requirements

- [Bun](https://bun.sh), version 1.1 or newer.
- Node.js 22 or newer.
- Windows 11 is the verified development environment. Other operating systems have not been verified.

### Install and run

```sh
git clone https://github.com/realwarp/CAST.git
cd CAST
bun install --frozen-lockfile
bun run build
bun run start
```

Open **http://127.0.0.1:4318**. The web application and API are served from the same local port. Press `Ctrl+C` to stop the server.

### Configure data and limits

CAST stores its database and imported files in `.cast-data/` by default. For anything beyond a throwaway evaluation, set `CAST_DATA_DIR` to a dedicated data directory outside the source checkout and follow the [backup and recovery guide](docs/BACKUP-RECOVERY.md).

PowerShell example:

```powershell
$env:CAST_PORT = "4400"
$env:CAST_DATA_DIR = "D:\cast-data"
bun run start
```

| Variable | Default | Purpose |
|---|---:|---|
| `CAST_DATA_DIR` | `<repo>/.cast-data` | SQLite database and stored delivery files |
| `CAST_PORT` | `4318` | Local server port |
| `CAST_HOST` | `127.0.0.1` | Listen address; only loopback addresses are accepted |
| `CAST_MAX_FILE_MB` | `64` | Maximum size of one uploaded file |
| `CAST_MAX_FILES_PER_DELIVERY` | `500` | Maximum files in one delivery |
| `CAST_MAX_PACKAGE_MB` | `2048` | Maximum stored bytes in one delivery |
| `CAST_WEB_DIR` | Set by start script | Built web application directory |

## Verify a Release Record

After a record has been exported, a recipient can verify it without importing or running the CAST application. The standalone script requires Node.js 18 or newer:

```sh
# Verify the record digest
node packages/release-record/verify.mjs record.json

# Also verify the files listed in the record
node packages/release-record/verify.mjs record.json --files ./delivered-folder
```

Exit codes:

| Code | Meaning |
|---:|---|
| `0` | Record digest matches; with `--files`, the listed files also match |
| `1` | Invalid record or digest mismatch |
| `2` | File or filesystem problem |

A matching digest is an integrity check, not a digital signature, identity proof, approval or certification.

## Development

From the repository root:

```sh
bun run dev          # API + Vite development servers
bun test             # Full test suite
bun run typecheck    # TypeScript checks across workspaces
bun run build        # Typecheck and production builds
bun run lint         # Workspace lint scripts
```

Useful engineering references:

- [Architecture](docs/ARCHITECTURE.md)
- [Development guide](docs/DEVELOPMENT.md)
- [Backup and recovery](docs/BACKUP-RECOVERY.md)
- [Security model](docs/SECURITY.md)
- [Security review](docs/SECURITY-REVIEW.md)
- [API and inspection details](docs/INSPECTION_RULES.md)

## Security and privacy

CAST is designed to keep delivery content on the machine running it.

- The server binds to loopback only and refuses non-loopback listen addresses.
- API routes validate Host and Origin.
- There is no sign-in. Anyone who can access the local port has the same access as the operator; do not expose CAST to a network.
- Imported files and the SQLite database stay in the configured data directory. CAST does not send them to a cloud service.
- There are no AI calls or external processing services.
- Evidence excerpts are masked by default in the application and Release Records.
- Upload, archive and PDF decompression limits are enforced.
- Imported content is inspected as data; CAST does not execute it.

There is no built-in data encryption. Protect the data directory and backups with the same care as the original client files. See [Security](docs/SECURITY.md), [Security review](docs/SECURITY-REVIEW.md) and [Backup and recovery](docs/BACKUP-RECOVERY.md).

## Known limitations

The latest independent acceptance review scored CAST **17 met, 3 partly met and 0 not met** against its 20-point bar. The remaining partial areas are disclosed below; this is not a claim of complete conformance.

1. **File-type coverage is limited.** PDF, Office and supported image files are inspected. Plain `.txt`, `.csv` and standalone `.zip` files are not currently inspected and can prevent a delivery from reaching READY. A design for those inspectors exists, but they are not implemented. See [the TXT/CSV/ZIP design](docs/DESIGN-TEXT-CSV-ZIP.md).
2. **Real-document evidence is limited.** The evaluation used 30 public documents and derived packages. Several package checks have no real-world positive example, so their accuracy is unknown. Known open cases include DEF-3 (an email conflict can fire within one file), DEF-4 (false positives on abbreviated names for unmapped files), unrelated-file misses, and a High-severity client-conflict finding in package D2. Do not interpret the evaluation as a general accuracy benchmark. See [the evaluation report](docs/eval/R6-EVAL-REPORT.md) and [decision log](docs/DECISIONS.md).
3. **Accessibility evidence is incomplete.** axe-core reported zero violations in the tested four-browser run, but no screen reader was tested. Zoom, forced colours and reduced motion were not tested; some touch targets are smaller than 24 px, and the delete dialog is not modal. See [the accessibility review](docs/A11Y-REVIEW.md) and [browser verification](docs/R6-BROWSER-A11Y-VERIFICATION.md).

Additional operational limits:

- Scanning may use approximately 25 times the input file size in memory. Keep package sizes and available memory in mind.
- The default data directory is inside the repository. Deleting that directory deletes the local database and stored files; configure a separate `CAST_DATA_DIR` and maintain backups.
- CAST is a single-user local application, not a multi-user or network-hosted service.
- Release Records are unsigned. Bulk triage is intentionally not provided.

For the full assessment and evidence, see [Final acceptance R3](docs/FINAL-ACCEPTANCE-R3.md), [Final QA](docs/FINAL-QA.md), [Submission readiness](docs/SUBMISSION-READINESS.md) and [the handoff index](docs/HANDOFF.md).

## Documentation

| Topic | Document |
|---|---|
| Product overview and submission status | [Submission readiness](docs/SUBMISSION-READINESS.md) |
| Final independent acceptance | [Final acceptance R3](docs/FINAL-ACCEPTANCE-R3.md) |
| Product architecture | [Architecture](docs/ARCHITECTURE.md) |
| File coverage and parsing boundaries | [Inspection rules](docs/INSPECTION_RULES.md) |
| Cross-file checks | [Package Intelligence rules](docs/PACKAGE_INTELLIGENCE_RULES.md) |
| Release states and policy | [Release policy](docs/RELEASE_POLICY.md) |
| JSON and HTML export format | [Release Record](docs/RELEASE_RECORD.md) |
| Security boundaries | [Security](docs/SECURITY.md) and [Security review](docs/SECURITY-REVIEW.md) |
| Backup and restore | [Backup and recovery](docs/BACKUP-RECOVERY.md) |
| Development and tests | [Development guide](docs/DEVELOPMENT.md) |
| Accessibility evidence | [Accessibility review](docs/A11Y-REVIEW.md) |
| Real-document evaluation | [R6 evaluation report](docs/eval/R6-EVAL-REPORT.md) |
| TXT/CSV/ZIP design | [Inspector design](docs/DESIGN-TEXT-CSV-ZIP.md) |
| Demo scenes and production notes | [Demo README](demo/README.md) |
| Third-party licences and assets | [Third-party notices](THIRD_PARTY_NOTICES.md) |

## License

CAST is released under the [MIT License](LICENSE). Third-party packages, fonts and media are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

<p align="center">
  <strong>CAST</strong> · Shape the handoff.
  <br>
  Part of the WARP family of tools.
</p>
