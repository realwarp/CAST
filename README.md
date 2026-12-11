# CAST

**Shape the handoff.** CAST is part of the WARP family of tools. It checks a project delivery before it goes out.

You import the files you are about to hand over. You list what the agreement says must be there. CAST inspects each file and the package as a whole, shows findings with evidence, and lets you decide. It then records the result.

It runs on your computer. There is no account, no cloud and no AI. The same files always give the same findings.

## The problem

A delivery often goes out with a wrong client name in one file, two conflicting dates, a draft sitting beside the final, a hidden comment, or a file nobody listed. These are easy to miss by eye and hard to prove later. CAST finds them by fixed rules, points to the exact file and place, and keeps a record of what you decided and why.

## Who it is for

A person or small team who sends deliverables to a client and wants a local, repeatable check and a written record. It is a single-user tool. It has no sign-in (see [Security and privacy](#security-and-privacy)).

## Workflow

CREATE -> IMPORT -> INSPECT -> PACKAGE INTELLIGENCE -> REVIEW -> VERIFY -> RELEASE

| Step | What happens |
|---|---|
| Create | Start a delivery with the recipient, the brief, and the list of deliverables you owe. |
| Import | Add files or a whole folder. Each file is stored and hashed (SHA-256). |
| Inspect | Per-file checks for PDF, Office (OOXML) and image files. Anything not inspected is listed as a coverage gap, never as clean. |
| Package intelligence | Cross-file checks, for example mismatched client names, conflicting dates, duplicate content, version clashes. Every finding cites the values and where they were found. |
| Review | Triage each finding (keyboard or mouse) with a reason. Confirm requirements against files. |
| Verify | CAST evaluates a release decision under a written policy ([docs/RELEASE_POLICY.md](docs/RELEASE_POLICY.md)). A decision goes stale when the files or findings change. |
| Release | Export an inspection record (JSON and HTML). A recipient can check it with a small script. |

## Features

Each item below is covered by tests or by a verification report in `docs/`.

- Inspectors for PDF, Office (docx, xlsx, pptx) and images, with limits on size, decompression and ZIP structure. See [docs/INSPECTION_RULES.md](docs/INSPECTION_RULES.md).
- Package intelligence checks. See [docs/PACKAGE_INTELLIGENCE_RULES.md](docs/PACKAGE_INTELLIGENCE_RULES.md).
- Requirements tracking with filename-based suggestions that you confirm. Nothing is confirmed automatically.
- Finding triage with a required reason, and an append-only decision history.
- A release decision with the states READY, NEEDS REVIEW and BLOCKED, and a stale check.
- Release Record export in JSON and HTML, masked evidence by default, with a SHA-256 digest. See [docs/RELEASE_RECORD.md](docs/RELEASE_RECORD.md).
- An audit trail. Deleting a delivery leaves a tombstone entry.
- Web app with keyboard-reachable core flows. See [docs/R6-BROWSER-A11Y-VERIFICATION.md](docs/R6-BROWSER-A11Y-VERIFICATION.md).

## Architecture

A Bun workspace of TypeScript packages, one SQLite database, and one port.

| Part | Path | Job |
|---|---|---|
| Web app | `apps/web` | React and Vite user interface |
| Server | `apps/server` | HTTP API, uploads, scans, static files |
| Core | `packages/core` | SQLite storage, audit, decisions |
| Inspectors | `packages/inspectors` | PDF, OOXML and image inspection |
| Archive | `packages/archive` | Safe ZIP reading |
| Intelligence | `packages/intelligence` | Cross-file checks |
| Release engine | `packages/release-engine` | Release decision rules |
| Release record | `packages/release-record` | Record builder, HTML, verifier (no I/O) |
| Shared | `packages/shared` | Schemas and types |
| Synth | `packages/synth` | Synthetic test documents |

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DECISIONS.md](docs/DECISIONS.md).

## Requirements

- [Bun](https://bun.sh) 1.1 or newer
- Node 22 or newer
- Developed and verified on Windows 11. Other systems are untested.

## Install and run

```sh
bun install
bun run build
bun run start
```

Open http://127.0.0.1:4318. The web app and the API share that one port. Stop with Ctrl+C.

Settings are environment variables. For example, in PowerShell:

```powershell
$env:CAST_PORT = "4400"; $env:CAST_DATA_DIR = "D:\cast-data"; bun run start
```

| Variable | Default | Meaning |
|---|---|---|
| `CAST_DATA_DIR` | `<repo>/.cast-data` | Database and stored files |
| `CAST_PORT` | `4318` | Port |
| `CAST_HOST` | `127.0.0.1` | Listen address. Only loopback (`127.0.0.1`, `localhost`, `::1`) is accepted. Anything else stops the server at start. |
| `CAST_MAX_FILE_MB` | `64` | Largest single upload |
| `CAST_MAX_FILES_PER_DELIVERY` | `500` | Most files per delivery |
| `CAST_MAX_PACKAGE_MB` | `2048` | Most stored bytes per delivery |
| `CAST_WEB_DIR` | unset | Built web folder to serve (set by `bun run start`) |

## Develop and test

```sh
bun run dev          # API on 4318 plus Vite on http://localhost:5183
bun test             # full suite
bun run typecheck
bun run build
```

Details: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Backup and restore: [docs/BACKUP-RECOVERY.md](docs/BACKUP-RECOVERY.md).

## Release Record: create, export, verify

1. Open a delivery, run the inspection, and record a release decision. A record can be created only when the decision is current. A scan must not be running.
2. In the delivery's Release record section, choose the evidence detail (masked or full) and create the record. Full detail asks you to acknowledge that it may contain client text. The API route is `POST /api/deliveries/:id/exports`.
3. Download the JSON and HTML. Past records are listed under Reports.
4. A recipient checks the JSON with the standalone script, which imports no CAST code and needs Node 18 or newer:

```sh
node packages/release-record/verify.mjs record.json
node packages/release-record/verify.mjs record.json --files ./delivered-folder
```

Exit code 0 means the digest (and, with `--files`, every listed file) matches. 1 means the record is invalid or the digest differs. 2 means a file problem. A record with status NEEDS REVIEW or BLOCKED can be exported. Its banner says it is not a release approval.

The digest detects accidental change only. The record is unsigned. It is not an approval, certification or audit.

## Security and privacy

- CAST listens on `127.0.0.1` only and refuses other addresses. The API checks the Host and Origin headers.
- No sign-in. Anyone who can reach the port has full access. Do not expose it to a network.
- Nothing leaves your computer. There are no outbound calls, no accounts, and no AI.
- Uploaded files and the database are stored in the data folder (`.cast-data/` by default, ignored by git).
- Evidence excerpts are masked by default in the web app.
- Upload, ZIP and PDF decompression limits are enforced.

Read [docs/SECURITY.md](docs/SECURITY.md) and [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md).

## Known limitations

Final acceptance against the 20-point bar: **17 met, 3 partly met, 0 not met** ([docs/FINAL-ACCEPTANCE-R3.md](docs/FINAL-ACCEPTANCE-R3.md)). The three partial areas:

1. **Limited inspection types.** Only PDF, Office and image files are inspected. ZIP is opened only inside Office files. Plain `.zip`, `.txt`, `.csv` and other types are listed as not scanned, and a delivery holding one cannot reach READY today. TXT, CSV and ZIP inspection exists as a design only ([docs/DESIGN-TEXT-CSV-ZIP.md](docs/DESIGN-TEXT-CSV-ZIP.md)).
2. **Limited real-document evidence.** The checks were measured on 30 public documents plus derived files ([docs/eval/R6-EVAL-REPORT.md](docs/eval/R6-EVAL-REPORT.md)). Several checks have no real positive case, so their accuracy is unknown. Open defects: DEF-3 (an email conflict can fire inside one file), DEF-4 (false positives on abbreviated names for unmapped files), the miss of unrelated files, and the High-severity client conflict in package D2, which comes from a deliberate trade-off ([docs/DECISIONS.md](docs/DECISIONS.md), D38).
3. **Incomplete accessibility evidence.** axe-core reported no violations in four browsers after fixes. No screen reader was tested. Zoom, forced colours and reduced motion were not tested. Some touch targets are under 24 px. The delete dialog is not modal ([docs/A11Y-REVIEW.md](docs/A11Y-REVIEW.md), [docs/R6-BROWSER-A11Y-VERIFICATION.md](docs/R6-BROWSER-A11Y-VERIFICATION.md)).

Also: scanning uses about 25 times the file size in memory (see [docs/GAP-ANALYSIS.md](docs/GAP-ANALYSIS.md)). Data in the repo folder is lost if you delete the folder, so set `CAST_DATA_DIR` for real use. The status of every doc in `docs/` is described in [docs/HANDOFF.md](docs/HANDOFF.md). Many files there are dated reports from earlier phases.

## Demo

[demo/cast-demo.mp4](demo/cast-demo.mp4) is a tour of the real web app using synthetic documents. Disclosures: the reviewer decision and the record export were made through the HTTP API, not the screen. The verify scene is a styled panel holding the real captured output of `verify.mjs`, not a live terminal. The earlier render is kept as [demo/cast-demo-v1.mp4](demo/cast-demo-v1.mp4). How it was made: [demo/README.md](demo/README.md).

## License and notices

MIT. See [LICENSE](LICENSE). Third-party licenses, fonts and assets are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
