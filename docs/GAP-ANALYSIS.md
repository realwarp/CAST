# CAST - Gap analysis against the mission

Baseline: commit `1e4001d` (Phase 5 WI-4b). Mission: CREATE -> IMPORT -> INSPECT -> PACKAGE
INTELLIGENCE -> REVIEW -> VERIFY -> RELEASE -> EXPORT. Principles: deterministic, local-first,
human control, honest limits.

Method: read source, then ran the real server (`createApp`) in-process on scratch data
directories under `%TEMP%` with `@cast/synth` documents. No repository code was changed. The
scratch scripts are not committed. Another worker is editing `packages/core` and `apps/server`
for the cascade-delete fix; delivery deletion and orphaned child rows are therefore **not**
re-listed here (known gap, `SECURITY.md` section 15, `PHASE5-VERIFICATION.md` section 7).

## Status at HEAD 6981e0d (added 2026-12-11)

The analysis below is kept as written at `1e4001d`. Status now, from the current source:

| # | Status |
|---|---|
| G1 | Fixed: a second upload to an existing path (case-insensitive) is refused with 409 `path_exists` (`apps/server/src/ingest.ts`). |
| G2 | Not fixed, by owner decision. No acknowledgement action exists. A file with no inspector keeps the run incomplete, so READY is unreachable (`PRODUCT-DECISIONS.md` PD3; TXT/CSV/ZIP design in `DESIGN-TEXT-CSV-ZIP.md`, not built). The engine message still mentions a "policy-permitted exception" that does not exist. |
| G3 | Fixed: one Host/Origin check for every request, JSON bodies required (`apps/server/src/boundary.ts`, `routes.ts`). |
| G4 | Not built, by owner decision: no bulk triage (`PRODUCT-DECISIONS.md` PD1). |
| G5 | Default lowered to 64 MB (`config.ts`). The 25x figure was not re-measured. |
| G6 | Fixed: `README.md`, `bun run start` (one port), corrected env table. |
| G7 | Fixed for (a), (b), (c): audit triggers, integrity check at open, `user_version` (now 2), `BACKUP-RECOVERY.md`. One exception by design: deleting a delivery removes its audit rows and leaves one `deletion_records` row (D36, D37). |
| G8 | Fixed: folder import with relative paths (`webkitdirectory`, `api.ts`). |
| G9 | Fixed: see `A11Y-REVIEW.md`. |
| G10 | Open: still no error boundary in `apps/web/src`. |
| G11 | Open: raw `.zip` is still not opened. |

Statements in the body now out of date: "Another worker is editing ... cascade-delete" and the orphaned-rows gap (fixed, D35); "Full bun test ... were not run" (run at HEAD 6981e0d: 740 pass, 0 fail).

Severity: **Critical** = CAST can state something false about the package. **High** = the
workflow cannot reach its goal or a boundary is open. **Medium** = real operator cost or risk,
workaround exists. **Low** = minor.

## Summary

| # | Gap | Severity | Verdict |
|---|-----|----------|---------|
| G1 | Re-uploading a file with the same path overwrites the stored bytes of the first record | Critical | needed for finished |
| G2 | Any `.txt` `.csv` `.md` `.zip` (no inspector) makes READY unreachable; the message promises an exception that does not exist | High | needed for finished |
| G3 | Host/Origin check covers export routes only; every other write route accepts cross-site `text/plain` POST | High | needed for finished |
| G4 | No bulk triage: 200 files produced 320 findings, each needing its own decision | Medium | needed for finished |
| G5 | Memory use is about 25x file size during scan (107 MB package: 2.75 GB peak) | Medium | needed for finished |
| G6 | No `README.md`, no way to run a built product, stale docs | Medium | needed for finished |
| G7 | Audit rows can be edited or deleted; no integrity check, no schema version, no backup procedure | Medium | split (see G7) |
| G8 | Web import drops folder structure | Medium | needed for finished |
| G9 | Shell remounts `<main>` on every navigation (focus and scroll lost) | Medium | needed for finished |
| G10 | No React error boundary | Low | defer |
| G11 | Raw `.zip` deliveries are not opened | Medium | defer |

## G1. Same-path re-upload overwrites earlier bytes (Critical)

Evidence:
- `packages/core/src/storage.ts` `writeStream` (about line 90): `createWriteStream(abs)` on the
  sanitized path, with no existence check. `apps/server/src/ingest.ts` `ingestFile` checks only
  the file-count and package-size caps, then inserts a new row.
- Measured: uploaded `final.pdf` ("version ONE"), then `final.pdf` ("version TWO"). Both
  uploads returned 201. Result: two `stored` rows with the same path. Row 1 SHA-256 `a2d751444a`,
  bytes on disk `1d1ec5a45b`: **MISMATCH**. Row 2 matches.
- Failure path: on any error `writeStream` runs `rm(abs)` (about line 110), which deletes the
  earlier file's bytes at that path too. `removeFile` of either row deletes the shared bytes.

Operator impact: the recorded hash of row 1 describes content that is no longer on disk. The
scan inspects the new bytes for both rows. The inspection record and `verify.mjs` manifest then
list a hash for a file CAST never inspected. This breaks the main promise (the recorded evidence
is what was verified). It happens in ordinary use: re-sending a corrected `final.pdf`.

Smallest fix: in `ingestFile`, if `listFiles` already holds the sanitized path, reject with 409
`path_exists` (or write to a unique suffixed path). Write to a temp name and rename on success so
a failed upload never touches an existing file. Add one test.

Verdict: **needed for finished.**

## G2. Files with no inspector cannot be cleared; READY is unreachable (High)

Evidence:
- Inspectors exist only for PDF, DOCX, XLSX, PPTX and images (`packages/inspectors/src/index.ts`
  `inspectors`). `apps/server/src/scan.ts` (about line 281) marks everything else `NotScanned`
  with "No inspector claims this file type".
- Measured: a delivery with `notes.txt`, `data.csv`, `archive.zip` and one clean PDF scanned as
  `COMPLETED_WITH_ERRORS` and evaluated to NEEDS REVIEW with reason
  `incomplete_security_coverage: 3 file(s) have security-relevant content that could not be
  verified`.
- `packages/release-engine/src/evaluate.ts` (about line 338) tells the operator to "record an
  explicit, policy-permitted exception". No such action exists: `policy.ts`
  `exceptionApprovableRules` is empty and no route records a coverage exception. Findings can be
  triaged; coverage gaps cannot.

Operator impact: a normal delivery (a notes file, a CSV, a README, a zip) can never be READY. The
operator either removes real deliverables or ignores the verdict. That defeats REVIEW -> RELEASE.
It also invites habitual override, which is worse than a clear acknowledgement.

Smallest fix: a per-file, append-only "uninspected file acknowledged" decision (reason, actor,
policy version, audit event) that the engine counts as handled but still lists under unverified
areas, same pattern as the requirement waiver. Correct the engine message in the same change.
(Adding a plain-text inspector is a larger alternative; it would only cover text formats.)

Verdict: **needed for finished.**

## G3. Origin protection covers export routes only (High)

Evidence:
- `apps/server/src/export-routes.ts` header and lines 33-44 check Host and Origin. Nothing equivalent
  runs in `routes.ts` `createRequestHandler` (line 614) or `router.ts`.
- `router.ts` `readJsonBody` parses the body as JSON whatever the `Content-Type`.
- Measured: `POST /api/deliveries` with `Content-Type: text/plain` and `Origin:
  http://evil.example` returned **201**. `GET /api/exports` with the same Origin returned 403.
- A browser sends `text/plain` cross-site POSTs without a CORS preflight. Multipart uploads are
  the same. `PATCH` and `DELETE` need a preflight and are blocked by the browser. POST routes
  include create delivery, upload files, start scan, evaluate, requirement waive, requirement
  reset. A DNS-rebinding page can reach every route, including reads, because Host is unchecked.

Operator impact: while CAST runs, any web page the operator opens can create deliveries, upload
files, trigger scans and (with a known id, or via rebinding) waive mandatory requirements. That
undermines "human control". `SECURITY.md` section 11 states a localhost bind as the control;
that does not stop browser-originated requests.

Smallest fix: move the existing Host/Origin check into the top-level request handler for all
`/api` routes, and make JSON routes require `application/json`. Reuse the export-routes function.

Verdict: **needed for finished.**

## G4. No bulk triage (Medium)

Evidence:
- Only `PATCH /api/findings/:id/decision` exists (`routes.ts` header list).
- Measured: a 200-file package (80 DOCX, 80 PDF, 40 PNG, 0.4 MB, no hazards) produced 320
  findings, all low severity metadata rules (`docx.metadata.timestamps`, `pdf.metadata.software`).
  The evaluation returned 320 `finding_needs_decision` reasons. Decisions carry forward across
  rescans by fingerprint, so the cost is paid once per finding, but it is paid.

Operator impact: 320 individual clicks and reasons before READY is possible, on a package where
nothing is wrong. Real documents routinely carry producer metadata.

Smallest fix: one endpoint taking `{ ruleId, runId, kind, reason }` that writes one ordinary
append-only decision per matching finding in a single transaction (not allowed for hard-block
rules). The audit trail keeps one row per finding.

Verdict: **needed for finished** (for packages of the size the mission names).

## G5. Scan memory is about 25x file size (Medium)

Evidence (server in-process, scratch data, peak RSS sampled every 200 ms; the benchmark process
also holds the generated bytes, so server-only numbers are slightly lower):

| Package | Upload | Scan | Peak RSS | Evaluate | Workspace GET |
|---|---|---|---|---|---|
| 200 small files, 0.4 MB | 2.4 s | 4.9 s | 222 MB | 0.1 s | 40 ms (710 KB JSON) |
| 6 large files, 57 MB | 0.4 s | 12.4 s | 1.78 GB | 30 ms | 9 ms |
| 6 large files, 107 MB | 0.7 s | 17.8 s | 2.75 GB | 38 ms | 63 ms |

- Cause site: `scan.ts` reads each whole file (`store.read`, `storage.ts` `readFile`) and then copies
  it with `new Uint8Array(bytes)` at lines 227 and 254 (and 360 for extraction). Which of the read,
  the copies, the PDF parser or the text extraction dominates was not isolated.
- Defaults allow 256 MB per file and 2 GB per package (`config.ts`), so one maximum-size file would
  need many GB.
- Many small files scale well: 200 files in 5 s.

Operator impact: a single large PDF can exhaust RAM and crash the server (the next start settles
the run as FAILED, which is handled correctly). Speed itself is acceptable.

Smallest fix: lower the default `CAST_MAX_FILE_MB` to a value the measured footprint supports (for
example 64) and say so in the docs. `Buffer` is already a `Uint8Array`, so dropping the copies is
a one-line change per site, but re-measure after.

Verdict: **needed for finished** (default limit and docs). Streaming inspectors: defer.

## G6. Startup and install experience (Medium)

Evidence:
- No `README.md` at the repo root. `docs/DEVELOPMENT.md` lists one in its layout tree, and
  `package.json` has no pointer to docs.
- No way to run a built product. `apps/server` has no static file serving (no `dist`/static
  handling in `apps/server/src`), and `bun run build` writes `apps/web/dist` that nothing serves.
  `DEVELOPMENT.md` says to "serve with any static server", which then lacks the `/api` proxy that
  only the Vite dev server provides. The only supported run is `bun run dev` (watch mode, two
  processes).
- Stale docs: `DEVELOPMENT.md` documents `CAST_AI_*` variables and an `ai` package that does not
  exist (the Settings screen says AI is not available). The test count (573, dated 2026-11-16) is likely stale. `config.ts` also reads `CAST_HOST`, `CAST_MAX_*` which the
  environment table omits.
- Default data directory is inside the source tree (`<repo>/.cast-data`, `config.ts`
  `resolveRepoRoot`).

Operator impact: a new operator has no entry document, must run dev tooling to use the product,
and may lose data by deleting or re-cloning the repo.

Smallest fix: a short `README.md` (what it is, requirements, `bun install`, one run command,
where data lives, limits). Have the server serve `apps/web/dist` and `/api` from one port for
`bun run start`. Correct the env table and drop the `ai` references.

Verdict: **needed for finished.**

## G7. Audit integrity, recovery and backup (Medium)

Evidence:
- `repository.ts` `recordAudit` (about line 2061) is a plain `INSERT`. The only triggers in
  the database are on `release_exports` (`release-exports.ts` lines 35 and 38). Anyone with the
  database file, or any future code path, can `UPDATE` or `DELETE` `audit_events`. The doc's
  "append-only" statement is true for decisions and exports, not for audit rows.
- No hash chain. The `actor` field is client-supplied free text (`routes.ts` `ActorSchema`), so
  the audit shows what the caller claimed. `SECURITY.md` section 12 says decisions are "attributed";
  attribution is self-declared.
- Export downloads are not audited (`SECURITY.md` section 15, stated).
- No schema version: migrations are ad hoc `ALTER TABLE` guards (`repository.ts` lines 432-470);
  `PRAGMA user_version` is not used. No startup `integrity_check`. No backup or restore
  procedure in any doc. The database and `files/` must be copied together, and only while the
  server is stopped.
- Positive: interrupted scans are settled FAILED on boot (`app.ts`), and release records are
  append-only with a digest re-check on download.

Operator impact: the audit trail is the human-control evidence, and it is the one table without
the protection the others have. A damaged database or half-copied backup is not detected.

Smallest fix: (a) add the same `BEFORE UPDATE/DELETE` abort triggers to `audit_events`
(copy the `release_exports` pattern); (b) run `PRAGMA integrity_check` at startup and refuse to
serve on failure; (c) a short "back up and restore" section in the README. 

Verdict: (a), (b), (c) **needed for finished**. Hash chain, authenticated actors and a backup
command: **defer** (the product states it is single-user, local, unauthenticated).

## G8. Import drops folder structure (Medium)

Evidence: `apps/web/src/api.ts` line 185 appends `file.name`; `DeliveryWorkspace.tsx` line 1177
uses a plain multi-file input with no `webkitdirectory` and no `webkitRelativePath`. Dropping a
folder gives folder entries, not their files.

Operator impact: a 200-file package with sub-folders arrives flat, which removes path evidence
used by the package-scope rules (unmapped or unexpected files), and files with the same name in
different folders collide (see G1).

Smallest fix: add a folder picker (`webkitdirectory`) and pass `webkitRelativePath` as the
multipart filename. The server already sanitizes and stores nested paths.

Verdict: **needed for finished.**

## G9. Shell remounts on navigation (Medium)

Evidence: `apps/web/src/components/AppShell.tsx` lines 67-69 `<main id="content" key={pathname}>`.
`docs/PHASE4.1-STABILIZATION.md` line 60 records it as deferred. Keyboard and screen-reader
users lose focus and scroll on every route change.

Not measured: I did not run a screen reader or an automated audit (axe or similar). Other
accessibility work (focus-visible styles, `prefers-reduced-motion`, `aria-live` regions in
several screens) is present in source and was not tested here.

Smallest fix: drop `key={pathname}` and move focus to `#content` (or the page heading) on route
change.

Verdict: **needed for finished.**

## G10. No React error boundary (Low)

Evidence: no `ErrorBoundary` or `componentDidCatch` in `apps/web/src`. API errors are caught in
screens, but a render exception would blank the page. No such crash was reproduced.

Verdict: **defer.**

## G11. Raw `.zip` deliveries are not opened (Medium)

Evidence: `docs/SECURITY.md` limitations state a raw `.zip` has no inspector and is reported
NOT_SCANNED. `@cast/archive` is used only inside OOXML inspection. With G2 fixed, a zip is
acknowledged as uninspected rather than blocking.

Operator impact: the operator unzips first. That is a workaround, and the product says so.

Verdict: **defer** (after G2 the limit is honest; unpacking adds a security surface).

## Checked, no finding

- **Coverage honesty.** `NotScanned`, `UNSUPPORTED` and `SKIPPED` are never counted as verified
  (`shared/src/coverage.ts`); the text-only run proved it (G2 is the strict direction, not a leak).
- **Release verdict.** No route accepts a verdict; stale decisions are refused for export
  (`SECURITY.md` section 12 and 15; export eligibility).
- **Crash recovery.** Interrupted scans become FAILED on boot (`app.ts`).
- **Release records.** Append-only triggers, size caps, digest re-check on download.
- **Many small files.** 200 files scan in about 5 s; the workspace payload is 710 KB.

## Not assessed

- **Package-intelligence accuracy on real documents.** All fixtures are synthetic
  (`PHASE3-VERIFICATION.md` section 4). Known rule limits are documented in
  `PACKAGE_INTELLIGENCE_RULES.md` section 11 (labeled data only, filename-only version
  reasoning). I did not measure precision or recall; no real corpus was available. A real-document
  trial is the only way to know.
- Full `bun test`, `bun run build` and `bun run typecheck` were not run, to avoid interfering with
  the concurrent cascade-delete work.
- Windows only. Node (as opposed to Bun) execution was not tried.

## Recommended milestones (ranked)

1. **Import integrity (G1, G8).** Reject or rename on path collision, temp-write then rename,
   folder import with relative paths. Test: the two-upload case above must keep both hashes true.
2. **Boundary hardening (G3).** One Host/Origin check for all `/api` routes, JSON content type
   required. Test: the evil-origin POST must return 403.
3. **A reachable READY (G2, G4).** Per-file "uninspected, acknowledged" decision with reason and
   audit, a bulk triage endpoint by rule, corrected engine message. Test: the txt/csv/zip
   delivery above can reach READY only after acknowledgements, and still lists the gaps.
4. **Data safety (G7).** Audit-table triggers, startup integrity check, `PRAGMA user_version`,
   documented backup and restore.
5. **First-run and docs (G6, G5 default).** `README.md`, one-port `bun run start`, corrected env
   table, lower default `CAST_MAX_FILE_MB` with the measured numbers.
6. **Accessibility pass (G9).** Remove the remount, manage focus on route change, then run an
   automated audit and a keyboard walk-through and record the result.
