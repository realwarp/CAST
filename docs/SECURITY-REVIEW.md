# CAST security and performance review

Reviewer: independent worker (did not write this code). Commit reviewed: `b97989a`. Date: 2026-12-09.
This is a bounded review, not a certification. It does not show the product is secure.

Method: read the code, then ran hostile inputs against a real server on a scratch data directory (random loopback port, own web dir). The server was stopped and the scratch data deleted afterwards. No product code was changed. Windows, Bun 1.4.4, Node 22.15.

## Status at HEAD 6981e0d (added 2026-12-11)

The text below is the review as written at `b97989a`. It is kept unchanged as a record. Later commits changed the code. Status read from git history and the current source; fixed items have a regression test in the repo, but the timings in F2/F3 were not measured again.

| # | Status | Where |
|---|---|---|
| F1 | Fixed, with a limit. PDF Flate streams are capped at 32 MiB of output; over the cap the file is not parsed and is reported as failed/not fully inspected. Streams behind a filter chain are not measured (code comment in `pdf.ts`). | `2336050`, `packages/inspectors/src/pdf.ts` |
| F2, F3 | Fixed in code: `appendFindings` writes in one transaction. The 4 s, 16.5 s and 12 s timings were not re-measured. | `2336050`, `repository.ts` |
| F4 | Fixed: one `deletion_records` row stays after a delete (D37). | `ccd586b` |
| F5 | Fixed: `CAST_HOST` must be loopback in every start mode (`assertLoopbackHost`). Data directory permissions are still the OS default. | `545c6b6`, `config.ts` |
| F6 | Fixed: `frame-ancestors 'none'` and `X-Frame-Options: DENY` on JSON and static responses. | `545c6b6`, `router.ts`, `static.ts` |
| F7 | Open by design: `actor` is as typed. Documented in `SECURITY.md`. | `545c6b6` |
| F8, F9 | Fixed: 400 instead of 500. | `545c6b6` |
| F10 | Fixed: over 256 files in one upload gives 413. | `545c6b6`, `multipart.ts` |
| F11 | Open: `decision_records`, `findings`, `files` still have no triggers. | `repository.ts` |
| F12 | Open by design (PD2). | `PRODUCT-DECISIONS.md` |

Statements in the body that are now out of date: the F4 "Nothing records the deletion", the F5 "`CAST_HOST` accepts any address", the F8 line `ingest.ts:75/157`, and the "no `frame-ancestors`" notes. Line numbers cite `b97989a`.

## Summary

| # | Finding | Rating |
|---|---|---|
| F1 | PDF decompression has no output cap. A 408 KB PDF used 983 MB RSS. A bomb inside the 64 MB upload cap would crash the process. | High |
| F2 | Findings are inserted one row at a time with no transaction. A 12 KB PNG froze the server for 4 s. A 60 KB PNG froze it for 16.5 s. | High |
| F3 | A 150 file / 37 MB package freezes the API for about 12 s during one scan (same cause as F2). | Medium |
| F4 | `DELETE /api/deliveries/:id` erases that delivery's audit trail. Nothing records the deletion. | Medium |
| F5 | No sign-in. Anyone who can reach the port, or who runs as another local user, has full access. `CAST_HOST` accepts any address when `main.ts` is run directly. | Medium |
| F6 | The UI can be framed by another site (no `frame-ancestors` / `X-Frame-Options`). | Low |
| F7 | `actor` is a client-supplied string in audit, triage, waivers and exports. | Low |
| F8 | File name `..` or `.` gives HTTP 500 and a stack trace in the server log. | Low |
| F9 | Malformed percent-escape in an API path gives HTTP 500. | Low |
| F10 | More than 256 files in one upload: the extras are dropped and the response is still 201. | Low |
| F11 | `decision_records`, `findings`, `files` have no immutability triggers. Triggers on the others can be dropped by anyone holding the DB file. | Low |
| F12 | Records are unsigned. Anyone can edit a manifest and recompute the digest. (Documented by the product.) | Info |

No Critical findings. No path traversal, XSS, Host/Origin bypass, ZIP traversal or verifier path escape was found with the inputs listed below.

## What held up (with evidence)

**Local exposure.** `apps/server/src/config.ts:58` defaults to `127.0.0.1`. `scripts/start.mjs` refuses any non-loopback `CAST_HOST`. `boundary.ts:22` (`assertLocalRequest`) runs for every request, static files included (`routes.ts:622` runs before `serveStatic` at `routes.ts:625`). Live results:

| Request | Result |
|---|---|
| `Host: evil.example`, `localhost.evil.example`, `127.0.0.1.evil.example`, `127.0.0.1@evil.example` | 403 |
| No Host header (HTTP/1.0) | 403 |
| `Origin: http://evil.example`, `Origin: null`, `Origin: http://localhost.evil.com` | 403 |
| `Host: localhost:1234`, `[::1]`, `Origin: http://localhost:5173` | 200 |
| `OPTIONS` preflight from evil origin | 403 (no CORS headers sent) |
| `POST` with `text/plain` or `x-www-form-urlencoded` | 415 (`boundary.ts:51`) |
| JSON body over 1 MiB | 413 |
| 20 KB URL | 431 |

A cross-site form POST with multipart still carries an `Origin` header, so it is refused by the Origin check.

**Static server** (`static.ts:27`, check at line 27 uses `root + sep`). Tried over raw sockets so the client did not normalise: `/..%2fsecret.txt`, `/%2e%2e/secret.txt`, `/..%5csecret.txt`, `/%2e%2e%5csecret.txt`, `/....//`, `/%252e%252e/`, `/%00`, `/index.html%00.png`, `/C:/Windows/win.ini`, UNC-style `%5c%5c...`. All gave 404 and a secret file placed beside the web dir was never returned. A file literally named `..secret.txt` inside the web dir is served, which is correct. Only GET/HEAD are served. `nosniff` is set. No CSP is set (F6).

**Upload file names** (`filename.ts` `sanitizeRelativePath`, `storage.ts` `resolveSafe`). Uploaded and checked the stored path: `../../evil.txt` → `evil.txt`; `..\..\evil2.txt` → `evil2.txt`; `C:\Windows\evil3.txt` → `C_/Windows/evil3.txt`; `//server/share/x` → `server/share/x`; `con.txt` → `_con.txt`; `NUL` → `_NUL`; `a:b.txt` → `a_b.txt`; `report.txt::$DATA` → `report.txt__$DATA`; `<script>x.txt` → `_script_x.txt`; 300 char name truncated; right-to-left override removed; NUL byte removed; trailing dot removed; `a.TXT` after `A.txt` refused with 409 (case-insensitive, `ingest.ts:75`). Nothing landed outside the delivery directory. Exception: F8.

**ZIP and OOXML handling** (`packages/archive/src/zip.ts`, `limits.ts`). Only OOXML containers are opened. A plain `.zip` upload is stored and reported NOT_SCANNED, so nested archives are never expanded. Each of these uploaded as `.docx` was refused with a typed error and no crash: traversal name, absolute path, drive letter, backslash name, symlink entry, encrypted flag, ZIP64 markers, trailing bytes after the archive, entry-count lie, 10,001 entries (limit 10,000; exactly 10,000 passed the archive layer), declared 1000-byte size with 30 MB real content, 20 MB of zeros (ratio check), 200 parts at 1,000:1 ratio. Inflate is bounded by `maxOutputLength` (`zip.ts:213`). Nested zip-in-zip-in-zip is treated as bytes. 

**XML.** DOCTYPE with entity expansion (billion laughs) and an external `file:///` entity were both rejected as "not well-formed" (DOCTYPE is refused outright, so no XXE or expansion). 30,000-deep nesting: rejected by depth limit. 600,000 elements: refused by the 8 MiB part budget. 300,000 attributes on one element: accepted, took 0.9 s, peak 281 MB (no attribute count cap; minor). 7 MB text node: 0.24 s.

**Images.** PNG with 32k x 32k header, 0xFFFFFFFF chunk length, 50 MB zTXt bomb (capped at 256 KiB inflate, `image.ts:41`), JPEG with 300,000 segments, TIFF IFD that points to itself, TIFF IFD with 65,535 entries: all finished in under 130 ms, with limitations recorded. Exception: many small PNG chunks (F2).

**PDF parser structure.** Truncated file, 2 MB of garbage after the header, 1,000,000 nested `[`, 300,000 nested dictionaries, 200,000 object stubs (0.86 s), page-tree cycle, xref loop, huge `/Length`, 500,000 nested `(`: all returned a "parser rejected" or reconstructed result without a hang or crash. Exception: F1.

**Text and restricted terms.** 10 MB single line, 8 MB of digits, 7 MB of `123-45-`, 5 MB of `GB82 `, 6 MB of dates, 5 MB of NULs, pathological e-mail text: each took about 120 to 250 ms. `.txt` and `.csv` files are not claimed by an inspector (NOT_SCANNED), so these only exercise the restricted-term scan.

**HTML report.** Created a delivery whose name, recipient, description, purpose, brief, notes, restricted term, requirement label, actor, and file content each contained `<script>alert(1)</script>"><img src=x onerror=alert(2)>'`. Full-detail record: 0 raw `<script`, 0 raw `<img`; 9 escaped `&lt;script`. The only tags used are structural (`html head meta title style body main header h1 p ul li section h2 table caption thead tr th tbody td span strong h3 br pre footer`). `html.ts:15` `escapeHtml` is the single path from data to markup and escapes `& < > " ' \``. Download carries `content-security-policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox`, `nosniff`, `no-store`, and an ASCII-only attachment file name (`export-routes.ts`).

**Export path safety.** Export ids are matched against a UUID regex before lookup. File names are built from a slug of `[a-z0-9-]` only. Nothing writes to disk; exports live in the DB.

**Audit and record immutability.** On a copy of the live DB: `UPDATE`/`DELETE` on `audit_events` and `release_exports` are aborted by trigger (`repository.ts:431-439`, `release-exports.ts:35-40`). Download re-hashes the stored manifest and refuses to send on mismatch (`export-routes.ts` `download`). Limits: F4, F11, F12.

**Release-record verifier** (`packages/release-record/verify.mjs`). With a manifest whose digest was recomputed to be valid, these file paths were all refused or reported missing without reading outside the folder: `../outside.txt`, `..\outside.txt`, `/etc/passwd`, `C:\Windows\win.ini`, `\\?\C:\...`, NUL in path, `CON`, `nul.txt`, `ok.txt:ads`. An edited manifest gives exit 1. A non-JSON file gives exit 1. A 200,000-deep JSON gives exit 1 (caught). Duplicate keys are reported. It does not follow symlinks (code at `walk` and `verifyFiles`; symlink creation was not tested, see below). It reads whole files into memory to hash them.

**Data isolation.** `PATCH /api/requirements/:id/match` checks every file id belongs to the requirement's delivery. Finding decisions check `deliveryId` matches. Creating a requirement ignores any client `status`, `waiver*` or `method` field (`repository.ts` `addRequirements` sets `unverified`/`manual`); tested with a forged `waived` payload: stored as `unverified`. Verdicts are never accepted from clients.

**Secrets in logs.** The server logs only start-up lines, scan-recovery warnings, and unhandled errors (`routes.ts` catch, `app.ts:47`, `main.ts`). No request logging, no tokens exist. Error responses to clients are generic. Local absolute paths and stack traces appear in the server log for 500s (F8, F9). Nothing in the logs carries file contents.

## Findings

### F1 (High): PDF stream inflation is unbounded

Evidence: a 408 KB PDF with one `FlateDecode` stream that expands to 400 MB scanned in 2.5 s, event loop stalled 2.0 s, process RSS went from about 130 MB to 983 MB and stayed there. A 102 KB version (100 MB expanded) peaked at 370 MB. Memory is about 2.4 times the expanded size. The default file cap is 64 MB (`config.ts:33`) and deflate reaches about 1,000:1, so one 2 MB file would ask for about 2 GB expanded, and a 64 MB file for 64 GB. I did not run a larger one on this 3 GB host (extrapolated, not measured). An out-of-memory kill of the one server process would lose the in-flight scan. `recoverInterruptedScans` settles it as FAILED on restart, so data is not corrupted.

Cause: `packages/inspectors/src/pdf.ts` hands the bytes to `pdfjs-dist` 6.5.438, which inflates streams without a limit. The ZIP path has a cap (`zip.ts:213`); the PDF path does not.

Smallest fix: before parsing, scan the PDF for `/FlateDecode` streams and skip parsing (record a limitation) when the sum of `/Length` is under 1 MB but the file declares more than N streams, or simply run PDF parsing in a child process with `--max-old-space-size` / a memory limit and a timeout. A cheaper first step: reject PDFs over a lower byte cap (for example 16 MB) and document it. Cheapest honest option: state the limit in the README.

### F2 (High): per-row autocommit in `appendFindings`

Evidence: `repository.ts:1324`. The loop runs one `INSERT` per finding with no `BEGIN`/`COMMIT`. Timing on a PNG made of tiny empty `tEXt` chunks:

| Chunks | File size | Findings | Scan time | Event-loop stall |
|---|---|---|---|---|
| 1,000 | 12 KB | 1,000 | 4.0 s | 4.0 s |
| 5,000 | 60 KB | 4,097 (walk cap) | 16.5 s | 16.5 s |

Profiled in isolation: the inspector took 9 ms, `appendFindings` for 1,000 rows took 3,907 ms (about 4 ms per row, one disk sync each). The database is synchronous (`db.ts`), so the whole HTTP server is frozen while it runs, including `/api/health`. Any file that makes many findings (a PDF, a spreadsheet with many comments, an image) can do this. Anyone who can send a file can freeze the app for tens of seconds each time.

Smallest fix: wrap the loop in `BEGIN` / `COMMIT` (same pattern as `deleteDelivery`, `repository.ts:898`). Also cap findings per file (the restricted-term check already caps at 25) and set `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL` at open (no PRAGMA is set today). Expected result: ms rather than seconds.

### F3 (Medium): one scan of a realistic package freezes the API for about 12 s

Package: 150 files, 37.0 MB (40 docx, 20 xlsx, 30 pdf, 30 png, 30 txt; mix of text and incompressible padding). Measured on the scratch server:

| Step | Time | Peak RSS | Longest event-loop stall |
|---|---|---|---|
| Upload, 6 requests of 25 files | 1.7 s | 164 MB | 9 ms |
| Scan | 16.8 s | 312 MB | 12.3 s |
| Evaluate | 78 ms | - | - |
| `GET /api/deliveries/:id` (533 KB JSON, 250 findings) | 14 ms | - | - |
| Export, masked (720 KB manifest + 136 KB report) | 212 ms | 333 MB | 190 ms |
| Export, full (957 KB + 276 KB) | 209 ms | 306 MB | 186 ms |
| Delete delivery | 50 ms | - | - |

The scan state stays honest (`COMPLETED_WITH_ERRORS`, limitations listed) but the UI cannot poll progress while the stall lasts. The stall matches the F2 cause (250 findings, each its own commit). The same fix applies. Expensive operations in order: scan (disk syncs and PDF parse), then upload (hashing), then export. Memory is flat per file because files are read one at a time (`scan.ts:132`), so a 100 MB package is fine; a single large PDF is the memory risk (F1). Earlier measurement in `docs/GAP-ANALYSIS.md` G5 (about 25x file size for a 57 MB file) was not re-measured here.

### F4 (Medium): deleting a delivery erases its audit trail

Evidence: `repository.ts:898-926`. `deleteDelivery` inserts into `audit_delete_guard` so the delete trigger lets the rows go, then deletes `audit_events`. Live: audit had 258 rows before delete, 404 after. The delete itself is not recorded anywhere. `release_exports` rows survive, and the global list shows them with `deliveryExists: false` (2 seen in the test), so records outlive the evidence behind them. The product intends this (comment in code), but "audit cannot be deleted" is only true while the delivery exists. Any request that passes the Host/Origin check can do it, with no confirmation.

Smallest fix: write one tombstone row (id, name, time, counts) to a table that has no delete path before deleting; or move delete behind a typed confirmation body (`{"confirmName": "<name>"}`). Document the behaviour in `docs/BACKUP-RECOVERY.md`.

### F5 (Medium): no authentication; non-loopback bind is possible

Evidence: no auth code exists. `main.ts:19` listens on `config.host`; `config.ts:58` takes any `CAST_HOST`. `scripts/start.mjs` blocks non-loopback hosts, but `bun run dev:server` and `bun apps/server/src/main.ts` do not. With `CAST_HOST=0.0.0.0` the Host check still limits requests to loopback names plus `0.0.0.0`, so LAN clients using the IP are refused today, but a client that sends `Host: 0.0.0.0` or `Host: localhost` passes (Host is client-controlled; it protects against browsers, not against a hand-made client). On a multi-user machine, any other local user can read and delete all data. The data directory has no explicit permission setting (`mkdir` default).

Smallest fix: in `config.ts`, refuse a non-loopback `CAST_HOST` unless `CAST_ALLOW_REMOTE=1`, and print a warning when it is set. Create the data dir with mode `0o700` on POSIX. Say in the README that CAST is single-user.

### F6 (Low): UI can be embedded by another site

Evidence: responses carry only `x-content-type-options`. An attacker page can load `http://127.0.0.1:4318/` in an iframe (the Host check passes since the iframe request uses the loopback host) and trick the user into clicking Delete or Waive. Fix: send `content-security-policy: frame-ancestors 'none'` and `x-frame-options: DENY` from `static.ts` and `router.ts` `sendJson`.

### F7 (Low): `actor` is unauthenticated

Evidence: `routes.ts` schemas take `actor` (1-120 chars) and write it to audit, waivers, triage, exports (`createdBy`). I confirmed the actor string appears in the audit. A user can attribute an action to any name. This is a limit of a no-auth tool and should be stated in the record's own wording ("actor is as typed"). No code change needed beyond the wording.

### F8 (Low): file name `..` or `.` returns 500

Evidence: upload with file name `..` or `.` gave 500. Server log: `EPERM: operation not permitted, rename '...\_incoming-<uuid>' -> '...\<deliveryId>'`. `ingest.ts:75` sanitises `${deliveryId}/${name}`; the `..` segment is dropped, leaving the delivery directory itself as the destination, so `rename` (`ingest.ts:157`) fails. The temp file is cleaned up and nothing escapes the store. On Linux the error would be `EISDIR`/`ENOTDIR`, also a 500. Fix: sanitise the client part alone, then join with the delivery id; fall back to `unnamed` when empty. Also reject (400) when the final path equals the delivery directory.

### F9 (Low): bad percent-escape in a path param gives 500

Evidence: `GET /api/deliveries/%E0%A4%A` → 500; log shows `URIError` at `router.ts:68`. Static paths handle it (`static.ts` catches). Fix: wrap `decodeURIComponent` in try/catch and return 400. Impact is only a noisy log and a stack trace in the server console.

### F10 (Low): extra files silently dropped

Evidence: 300 files in one multipart request returned 201 and stored 256 (`multipart.ts:39`, `MAX_FILE_PARTS = 256`). Busboy drops parts past the limit without an error. A user could believe all 300 are in the package. Fix: listen for busboy's `filesLimit` event and fail the request with 413, or have the UI compare counts.

### F11 (Low): immutability depends on triggers on only some tables

Evidence: on a copy of the DB, `UPDATE decision_records SET status='ready'`, `DELETE FROM findings`, and `UPDATE files SET sha256='00'` all succeeded. `DROP TRIGGER release_exports_no_update` then `UPDATE release_exports` also succeeded. Triggers stop the app and casual SQL, not someone who holds the file. The download digest check catches changed manifests but not a changed manifest with a recomputed digest (F12). Fix, if wanted: add the same no-update trigger to `decision_records` and `finding_decisions`; state in `docs/SECURITY.md` that DB-file access defeats it.

### F12 (Info): records are not signed

`verify.mjs` says so in its output and header. A valid digest shows the file matches its own contents, not who made it. Not a defect; keep the wording prominent.

## What I did not test

- Larger PDF bombs (above 400 MB expanded). Extrapolated only.
- Symlink and junction handling in `verify.mjs --files` and in the delivery store (needs privilege on Windows).
- Slow-client attacks (slowloris, very slow multipart), many concurrent connections, and upload abort mid-stream.
- Linux and macOS behaviour. All runs were on Windows; the `EPERM` lock handling, file-name rules for POSIX, and `0o700` permissions were read, not run.
- The web UI itself (`apps/web`): its own XSS surface, `dangerouslySetInnerHTML` use, and routing. Only the server and report HTML were tested.
- DNS rebinding with a real browser. The Host check was tested with crafted headers only.
- Dependency audit (`pdfjs-dist`, `@fastify/busboy`, `zod`). No CVE lookup was done.
- Backup and restore (`docs/BACKUP-RECOVERY.md`) and the SQLite integrity check on a damaged file.
- Package-intelligence rules on adversarial text (regex run time was sampled only with the text inputs above).
- Restricted-term matching bypasses (homoglyphs, zero-width characters).
- A 100 MB package. Largest measured: 37 MB over 150 files, and single files up to 10 MB of text.
- Long-running behaviour: memory growth over many scans (the RSS stayed at its peak after the PDF test; whether it is released was not measured).

## Priority

1. F2 (one transaction, one PRAGMA): fixes F3 too.
2. F1 (cap or isolate PDF parsing).
3. F5 and F6 (a few lines each).
4. F4, F8, F9, F10.
