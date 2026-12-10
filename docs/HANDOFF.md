# CAST - Handoff

Written against HEAD `c504cd4` (2026-12-10), branch `phase4-product-stabilization`, 31 commits. The commit that adds this refresh sits on top of it. Nothing is pushed or released. No tag exists for this work. Release policy stays at v1.0.0. Product code changed once after `f7fd075`: `ccd586b` (deletion tombstone, D37) touched four files under `apps/` and `packages/` (`repository.ts`, `routes.ts`, `export.test.ts`, new `deletion-record.test.ts`; see `git diff --stat f7fd075 HEAD -- apps packages`). The other commits after it change docs, `demo/` and `docs/eval/` only.

Project status: [FINAL-ACCEPTANCE-R2.md](FINAL-ACCEPTANCE-R2.md) is the latest independent check, at `557910a`. Its verdict is "not finished": 13 of 20 Definition-of-Done items met, 6 partly, 1 not met (section 8 below). The first check is [FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md) at `2c549f1`. The open items are owner decisions (section 6) and accuracy on real documents.

CAST checks a project delivery before it goes out: import files, list what must be there, inspect the files and the package, triage findings, get a release decision, export an inspection record. It is local, single-user, deterministic and has no AI. For use, read [README.md](../README.md). This file is for the next owner.

## 1. Run, test, back up, use

**Run** (needs Bun 1.1 or newer and Node 22 or newer; verified on Windows 11 with Bun 1.4.4):

```sh
bun install
bun run build
bun run start        # web and API on http://127.0.0.1:4318, stop with Ctrl+C
```

Dev mode (two processes, watch): `bun run dev` (API 4318, Vite `http://localhost:5183`). Settings are environment variables, listed in the README and in `docs/DEVELOPMENT.md`. The server refuses any `CAST_HOST` that is not loopback (`apps/server/src/config.ts`).

**Test**:

```sh
bun test             # 731 tests, 51 files (as recorded in FINAL-ACCEPTANCE-R2.md)
bun run typecheck    # 10 workspaces
bun run build        # typecheck, then build every workspace
```

Browser journeys are scripts, not part of `bun test`: `apps/web/e2e/full-journey.mjs` (10 steps, real Chrome, starts and stops its own server on an empty scratch data dir) and `apps/web/e2e/release-record.journey.mjs`. They need Playwright and system Chrome. `bun run lint` runs but no workspace has a linter configured.

**Back up**: stop the server, copy the whole data directory (`CAST_DATA_DIR`, default `<repo>/.cast-data`: `cast.db` and `files/`), start again. Restore is the reverse. The server runs `PRAGMA integrity_check` on every open and refuses a damaged database. Full steps: [BACKUP-RECOVERY.md](BACKUP-RECOVERY.md). The default data folder is inside the repo, so deleting or re-cloning the repo deletes the data.

**Use**: follow the README ("What it does", "Limits"). Short path: create a delivery, import files or a folder, add requirements, run inspection, triage findings, confirm requirements, evaluate, then create an inspection record (masked by default) in the Release record section. A recipient checks a record with `node packages/release-record/verify.mjs`.

## 2. Final verified numbers

Three runs exist. None was repeated for this refresh (docs only, no test run).

**Run C, `557910a`** (independent review in [FINAL-ACCEPTANCE-R2.md](FINAL-ACCEPTANCE-R2.md) section 1), quoted from there: `bun test` 731 pass, 0 fail, 10182 `expect()` calls, 51 files (26.71 s); typecheck: 10 workspaces exit 0; build exit 0 (`index-CBcgGC2_.js` 423.04 kB, same as run B). Only `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/` were untracked. The extra 7 tests and 1 file come from `ccd586b` (`deletion-record.test.ts`). The commit after `557910a` (`c504cd4`) changes docs only.

**Run A, `f7fd075`** (this file's first version): Windows, Bun 1.4.4, run once. Only `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/` were untracked, both left alone.

**Run B, `2c549f1`** (independent review in [FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md) section 1), quoted from there: `bun test` 724 pass, 0 fail, 10153 `expect()` calls, 50 files; typecheck: 10 workspaces exit 0; build exit 0 (`index-CBcgGC2_.js` 423.04 kB). The `expect()` count was 10150 in run A. FINAL-ACCEPTANCE notes that the cause was not investigated and no test failed. Tests and files are the same in both runs.

Run A output below is the oldest run (724 tests, 50 files); current numbers are run C above. Run A, `bun test` (last lines):

```
 724 pass
 0 fail
 10150 expect() calls
Ran 724 tests across 50 files. [37.10s]
```

Run A, `bun run typecheck`:

```
$ bun run --filter '*' typecheck
@cast/synth typecheck: Exited with code 0
@cast/shared typecheck: Exited with code 0
@cast/archive typecheck: Exited with code 0
@cast/release-engine typecheck: Exited with code 0
@cast/inspectors typecheck: Exited with code 0
@cast/release-record typecheck: Exited with code 0
@cast/core typecheck: Exited with code 0
cast-web typecheck: Exited with code 0
@cast/intelligence typecheck: Exited with code 0
cast-server typecheck: Exited with code 0
```

Run A, `bun run build` (exit code 0; the typecheck lines it repeats are left out):

```
@cast/synth build: Exited with code 0
@cast/shared build: Exited with code 0
@cast/archive build: Exited with code 0
cast-web build: vite v7.3.8 building client environment for production...
cast-web build: transforming...
@cast/release-engine build: Exited with code 0
cast-web build: ✓ 75 modules transformed.
cast-web build: rendering chunks...
cast-web build: computing gzip size...
cast-web build: dist/index.html                                                2.28 kB │ gzip:   1.23 kB
cast-web build: dist/assets/fragment-mono-latin-ext-400-normal-CT4YFKeK.woff   9.55 kB
cast-web build: dist/assets/archivo-vietnamese-wght-normal-XAtsl5Q_.woff2      13.24 kB
cast-web build: dist/assets/fragment-mono-latin-ext-400-normal-BbKYyvR9.woff2  14.11 kB
cast-web build: dist/assets/fragment-mono-latin-400-normal-BYwT3kSJ.woff       19.52 kB
cast-web build: dist/assets/fragment-mono-latin-400-normal-yxdJ5AmL.woff2      25.22 kB
cast-web build: dist/assets/archivo-latin-ext-wght-normal-C4zznr8T.woff2       32.61 kB
cast-web build: dist/assets/archivo-latin-wght-normal-E0tuGl4L.woff2           34.93 kB
cast-web build: dist/assets/index-D4qO_y6g.css                                 33.89 kB │ gzip:  11.26 kB
cast-web build: dist/assets/index-CBcgGC2_.js                                  423.04 kB │ gzip: 123.98 kB │ map: 2,070.09 kB
cast-web build: ✓ built in 4.92s
@cast/inspectors build: Exited with code 0
cast-web build: Exited with code 0
@cast/release-record build: Exited with code 0
@cast/core build: Exited with code 0
@cast/intelligence build: Exited with code 0
cast-server build: Exited with code 0
```

Not re-run since `f7fd075` (FINAL-ACCEPTANCE section 5, item 4): the Chrome journeys (last result: 10 pass, 0 fail, in `POLISH-LOG.md`, at the `f7fd075` code state) and the axe audit (0 violations on 8 routes, in `A11Y-REVIEW.md`, taken before later web edits). The web code has not changed since `f7fd075` (`ccd586b` touched only server and core code), but the journeys were not run on the final tree. `ccd586b` changed the delete route and no browser run covers it.

## 3. Milestone commits and their verification docs

Oldest first. "Tests only" means the commit carries its own tests and no separate verification document exists.

| Commit | Date | What | Verification doc |
|---|---|---|---|
| `ec26a82` | 2026-11-12 | M1 plus Phase 2 deterministic inspection engine | `M1-FINISH-REVIEW.md`, `INSPECTION_RULES.md` |
| `539c1d6` | 2026-11-12 | Phase 2 browser verification, four defects fixed | `PHASE2-BROWSER-VERIFICATION.md` |
| `9bf6d29` | 2026-11-12 | Phase 3 checkpoint A repository audit | `PHASE3-AUDIT.md` |
| `e57c1f5` | 2026-11-13 | Phase 3 release engine, triage, verification (policy v1.0.0) | `PHASE3-VERIFICATION.md`, `RELEASE_POLICY.md` |
| `05e9429` | 2026-11-16 | Phase 4 package intelligence (16 checks) | `PHASE4-AUDIT.md`, `PHASE4-VERIFICATION.md`, `PACKAGE_INTELLIGENCE_RULES.md` |
| `5090bd5` | 2026-12-09 | Phase 4.1 stabilization: findings, decision clarity, keyboard safety | `PHASE4.1-STABILIZATION.md` |
| `06789d4` | 2026-12-09 | Phase 5 WI-1: record contract and pure `release-record` package | `PHASE5-RELEASE-RECORD-SPEC.md` (section 12 rulings), `reviews/PHASE5-SPEC-REVIEW.md`; tests in `packages/release-record/test/` |
| `d3bcd9e` | 2026-12-09 | Phase 5 docs: record format, SECURITY exports, decisions D28-D34 | `RELEASE_RECORD.md`, `DECISIONS.md` |
| `8caacc6` | 2026-12-09 | Phase 5 WI-2: record store, assembly, routes, audit | `PHASE5-VERIFICATION.md` (HEAD `21f7d26` section) |
| `21f7d26` | 2026-12-09 | Phase 5 WI-3: web inspection record section, Reports history | `PHASE5-VERIFICATION.md` |
| `1e4001d` | 2026-12-09 | Phase 5 WI-4b: record journey, verification record | `PHASE5-VERIFICATION.md` |
| `d48051e` | 2026-12-09 | Fix `deleteDelivery` leaving child rows | `DECISIONS.md` D35; tests only (closes `PHASE5-VERIFICATION.md` section 7) |
| `c74bdd3` | 2026-12-09 | Gap analysis against the mission (G1-G11) | `GAP-ANALYSIS.md` |
| `c91e59f` | 2026-12-09 | Accessibility: shell stays mounted, focus and announce on route change (G9), contrast, names | `A11Y-REVIEW.md` |
| `1d4d0c5` | 2026-12-09 | G1 refuse same-path re-upload, G3 one Host/Origin and JSON check for `/api`, G8 folder import | Tests only; findings in `GAP-ANALYSIS.md` |
| `c2c5168` | 2026-12-09 | G7 append-only audit trigger, integrity check, schema version, backup doc | `BACKUP-RECOVERY.md`, `DECISIONS.md` D36 |
| `b97989a` | 2026-12-09 | G6/G5 README, one-port `bun run start`, env table, default max file 64 MB | `README.md`; checked live in `FINAL-QA.md` |
| `165a37b` | 2026-12-09 | Independent security and performance review | `SECURITY-REVIEW.md` |
| `545c6b6` | 2026-12-09 | Server hardening F5-F10: loopback-only host, frame-ancestors, 400s, over-cap uploads, actor wording | `hardening.test.ts`; findings in `SECURITY-REVIEW.md` |
| `2336050` | 2026-12-09 | F1-F3: cap PDF stream inflation (32 MiB total), insert findings in one transaction | `pdf-inflate.test.ts`, `findings-batch.test.ts`; findings in `SECURITY-REVIEW.md` |
| `5f95339` | 2026-12-09 | Final QA journey report and `full-journey.mjs` | `FINAL-QA.md` |
| `f7fd075` | 2026-12-09 | Web polish D1-D9 from FINAL-QA (last product-code commit) | `POLISH-LOG.md` |
| `9a4c09b` | 2026-12-09 | First HANDOFF; corrected ARCHITECTURE, DEVELOPMENT, README | this file |
| `2c549f1` | 2026-12-10 | Demo video (70 s, 1080p), scripts, README, review | `demo/README.md`, `demo/REVIEW.md` (section 7 here) |
| `3123ab4` | 2026-12-10 | SECURITY.md section 15 fixed against built code; FINAL-ACCEPTANCE checklist | `FINAL-ACCEPTANCE.md` |
| `bd6cd5a` | 2026-12-10 | Earlier HANDOFF refresh to `3123ab4` (demo, acceptance summary) | this file |
| `ccd586b` | 2026-12-10 | Deletion tombstone: one append-only `deletion_records` row per deleted delivery (D37); closes F4 | `DECISIONS.md` D37, `PRODUCT-DECISIONS.md` PD4; `packages/core/src/deletion-record.test.ts` |
| `7423a31` | 2026-12-10 | Real-document evaluation plan, packages and expected results (written before the run) | `docs/eval/` |
| `54072f1` | 2026-12-10 | Real-document evaluation results (30 real files, 33 packages); defects DEF-1 to DEF-4 reported, not fixed | `docs/eval/REAL-DOCUMENT-EVALUATION.md` |
| `557910a` | 2026-12-10 | TXT/CSV/ZIP inspection design proposal (nothing built); product decisions PD1-PD4 | `DESIGN-TEXT-CSV-ZIP.md`, `PRODUCT-DECISIONS.md` |
| `c504cd4` | 2026-12-10 | Independent re-judge of the 20-point bar at `557910a` | `FINAL-ACCEPTANCE-R2.md` |

## 4. Status of earlier review findings

Checked against source at `f7fd075`; F4 re-checked at `ccd586b`.

| Finding | Status | Evidence |
|---|---|---|
| G1 same-path overwrite | Fixed in `1d4d0c5` | `ingest.ts` returns 409 `path_exists` |
| G3 Host/Origin only on exports | Fixed in `1d4d0c5` | one check for every request, 415 for non-JSON bodies |
| G5 memory | Default lowered to 64 MB (`b97989a`); 25x figure not re-measured after F1 | `config.ts`, README |
| G6, G7 (a)-(c), G8, G9 | Fixed | `README.md`, `scripts/start.mjs`, `repository.ts` triggers and `SCHEMA_VERSION`, `webkitdirectory` in `DeliveryWorkspace.tsx`, `A11Y-REVIEW.md` |
| F1 PDF inflation | Fixed, with a limit | `PDF_INFLATE_CAP_BYTES` 32 MiB; only plain Flate streams are measured (see section 5) |
| F2, F3 per-row commits | Fixed | one transaction; no WAL pragma was added |
| F5, F6, F8, F9, F10 | Fixed in `545c6b6` | loopback assert in `config.ts`, `FRAME_HEADERS` in `router.ts`, 413 in `multipart.ts` |
| F7 actor unauthenticated | Documented only | `SECURITY.md` Limitations |
| D1-D9 (FINAL-QA) | Fixed in `f7fd075` except items under "Deferred" in `POLISH-LOG.md` | `POLISH-LOG.md` |
| F4 deletion leaves no record | Closed by D37 (`ccd586b`) | `deletion_records` row with update and delete triggers (`repository.ts:445-456`), `GET /api/deletions`; limits in `PRODUCT-DECISIONS.md` PD4 |
| G2, G4, F11, F12, G10, G11 | Open, or decided as non-feature (G4: PD1, F12: PD2) | see sections 5 and 6 |

## 5. Known limitations

Gathered from `SECURITY-REVIEW.md`, `GAP-ANALYSIS.md`, `A11Y-REVIEW.md`, `FINAL-QA.md` and `POLISH-LOG.md`. Items fixed since are in section 4 and not repeated.

**Coverage and decisions**
- Only PDF, Office (OOXML) and image files have inspectors. `.txt`, `.csv`, `.md`, raw `.zip` and other types are reported NOT_SCANNED. Because of this a delivery with such a file cannot be READY (section 6, item 1; design proposal only, nothing built). (G2, G11)
- No bulk triage, by decision PD1: 200 files with only metadata findings gave 320 findings, each needing its own decision. Decisions carry over rescans by fingerprint. (G4)
- Package-intelligence accuracy is not established. One small run on 30 public real files exists (`docs/eval/REAL-DOCUMENT-EVALUATION.md`); it says itself it is not an accuracy measurement, and 8 label-based checks have no real positive. Two defects from it are fixed (`docs/eval/DEF-FIX-REPORT.md`): **DEF-1** the Office `Company` property is now read from real files (`text.ts`); **DEF-2** single-word client labels (`customer`, `client`, `account`, `attn`) now need a `:` or dash, so IRS-form prose no longer gives a false High `client_conflict`. Side effect of DEF-1, open: on the 33 eval packages the readable Company property added 19 `recipient_mismatch` and 2 `client_conflict` findings, because the author's organisation differs from the declared recipient or from another file's organisation; whether the property should count as a client statement is the owner's call. The evaluation also reports DEF-3 (`email_conflict` fires inside one file; a design question), DEF-4 (poor unmapped-file recall on abbreviated names) and `brief.unrelated_file` catching 0 of 2 real unrelated files. Rule limits are in `PACKAGE_INTELLIGENCE_RULES.md` section 11 (labeled fields only, filename-only version reasoning). (GAP-ANALYSIS "Not assessed", `PHASE3-VERIFICATION.md` section 4)
- A READY decision is a statement that policy v1.0.0 conditions were met against one run's evidence. It is not an approval (`RELEASE_POLICY.md` section 8).
- Scanning cannot see text drawn as pixels (no OCR) and cannot open encrypted files. Restricted-term matching bypasses (homoglyphs, zero-width characters) were not tested.

**Security**
- No sign-in. The server listens only on loopback, and the Host and Origin checks stop browsers, not a hand-made local client. Any local user who can reach the port has full access. The data directory has no permission setting. (F5)
- `actor` is whatever the client sends. Treat it as a label. (F7)
- Records are unsigned. The digest detects accidental change only. Masked records still hold file names, hashes, locators and operator-typed text. (F12, D32)
- Database triggers protect `audit_events` and `release_exports` only. `decision_records`, `findings`, `finding_decisions` and `files` have none, and anyone with the database file can drop any trigger. (F11)
- Deleting a delivery erases its audit rows and asks for no typed confirmation in the API. Since D37 it leaves one minimal tombstone row (delivery id, time, actor as typed, optional reason; no names or content). Anyone with the database file can drop the tombstone triggers, and the row is unsigned. Release records stay, and the Reports list shows them with the delivery gone. (F4 closed, D35, D36, D37, PD4)
- Not a sandbox: parsers run with the user's OS privileges. PDF inflation is capped at 32 MiB in total, but only for plain `stream ... endstream` Flate data. A stream behind a filter chain (for example ASCII85 then Flate) is not measured (`pdf.ts` comment). Larger PDF bombs were never run. (F1)
- Download events for records are not audited. There is no rate limit and no slow-client test.
- Not tested: symlinks and junctions in `verify.mjs --files` and in the store, dependency CVEs (`pdfjs-dist`, `@fastify/busboy`, `zod`), DNS rebinding in a real browser, Linux and macOS.

**Performance**
- Memory during a scan was measured at about 25 times file size before the PDF cap existed (107 MB package, 2.75 GB peak). It was not re-measured. The 3 GB host cannot take a 64 MB file of that kind. (G5)
- The database layer is synchronous, so a scan can stall the API (12 s on a 37 MB, 150-file package before the transaction fix). Not re-measured after `2336050`. (F3)
- 300,000 attributes on one XML element are accepted (0.9 s, 281 MB): there is no attribute cap.

**Accessibility** (`A11Y-REVIEW.md`; axe-core covers about a third of WCAG issues and passing is not a conformance claim)
- No screen reader was run. Focus on the page heading plus the live region may be read twice.
- Walked by keyboard: one workspace state (NEEDS REVIEW with a masked record). Not walked: READY, BLOCKED, error and empty states, the full-evidence acknowledgement flow, the import screen.
- Touch targets: several inline buttons are 15 to 21 px tall (WCAG 2.2 AA asks for 24 px). Not fixed.
- Input borders were not measured for non-text contrast. `line-strong` on ground is 1.55:1.
- At exactly 900 px the left rail does not collapse to the compact strip the code comment describes. Not investigated.
- Reduced motion and 200 percent zoom were not tested.
- Phase 4.1 leftovers (`PHASE4.1-STABILIZATION.md` section 14.7): long file names scroll the files table sideways, the "unresolved" chip repeats on every row, "Not verified" lines repeat their reason, no focus ring on the heading focused after a delete.

**Product and UI** (`FINAL-QA.md`, `POLISH-LOG.md`)
- No React error boundary: a render error blanks the page. (G10)
- With the server down, a hard reload shows Chrome's own error page.
- The import-time file check covers only `.pdf`, `.png`, `.jpg`, `.jpeg` (`EXPECTED_MIME`).
- Form validation was added to the create form only. The edit-brief form keeps server wording.
- The audit trail line "2/2 file(s), 0 finding(s)" is written by the server and counts per-file findings only.
- Empty-state panels are wide with narrow text.
- A small punctuation fix in the finding-decision note was checked by tests and build, not re-captured in Chrome.
- Chrome only, headless, Windows. No Firefox, Safari or mobile. Synthetic files only. Two journey scenarios (one contradiction, one clean). Files near the 64 MB cap, large packages and PDF print output of a record were not tested in the browser.

## 6. Owner decisions and recorded non-features

Source: [PRODUCT-DECISIONS.md](PRODUCT-DECISIONS.md). Nothing below is started.

**Open**

1. **G2 / PD3: READY is unreachable when the delivery has `.txt`, `.csv` or `.zip` files (or any type with no inspector).** `apps/server/src/scan.ts` marks such files `NotScanned`. The engine then raises `incomplete_security_coverage`, and its message (`packages/release-engine/src/evaluate.ts` line 342) tells the operator to "record an explicit, policy-permitted exception". No such action exists: `exceptionApprovableRules` in `policy.ts` is an empty list and no route records a coverage exception. A design proposal exists: [DESIGN-TEXT-CSV-ZIP.md](DESIGN-TEXT-CSV-ZIP.md). It is not approved and nothing is built. Policy v1.0.0 stays frozen, and these formats stay not READY-eligible until the owner approves a design.
2. **Package-intelligence accuracy on real documents.** The small run in `docs/eval/` is not an accuracy figure. Someone must supply a real, labeled sample. DEF-1 and DEF-2 are fixed; the owner must decide whether a Company property should count as a client statement (`DEF-FIX-REPORT.md` section 5).

**Decided, recorded as deliberate non-features** (reopen only on the conditions in `PRODUCT-DECISIONS.md`)

3. **PD1: no bulk triage and no mass waiver (was G4).** Every decision is one item with its own reason.
4. **PD2: records stay unsigned (was F12).** Signing is revisited only when a named third party needs proof of who produced a record. The digest detects accidental change only.

**Closed**

5. **F4 / PD4: deletion now leaves a tombstone (D37, `ccd586b`).**

## 7. Demo video

File: `demo/cast-demo.mp4` (8.0 MB, 70 s, 1920x1080, 30 fps, H.264, no audio). Scene table and commands: [demo/README.md](../demo/README.md). Independent review: [FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md) section 2. Author's own review: `demo/REVIEW.md`.

**What it shows:** the real CAST web components (`apps/web/src`, unmodified) as 3D scenes made with Flute (`@webprodigies/flute` 0.1.2, MIT, local, no account). Scenes: overview, a Contoso Ltd vs Northwind Traders cross-file contradiction with both cited values, findings, release state (NEEDS REVIEW), the record export panel, the exported record as HTML, `verify.mjs` output (exit 0), end card.

**How it was made** (all local, nothing uploaded): a scratch CAST server on port 4390 with its own data folder; `demo/seed.mjs` creates two synthetic deliveries (`@cast/synth` scenarios `client-mismatch` and `consistent`); `demo/record.mjs` records the reviewer decision and exports the record; a Flute host in `demo/flute-host` (outside product source) renders one clip per scene with Playwright Chromium; `demo/compose.ps1` adds captions and joins the clips with ffmpeg 8.1.2. Commands are in `demo/README.md`. `node_modules`, scratch data and renders are git-ignored.

**Disclosures** (from `demo/README.md` and FINAL-ACCEPTANCE section 2):

- The reviewer decision and the record export were made through the HTTP API, not by mouse clicks. The video shows the results in the real UI.
- The verify scene is a styled panel holding real captured output, not a live terminal.
- Pages are clipped, scaled and slid. No content was changed.
- All data is synthetic. The video says so on the title and end cards.
- No READY state is shown. One finding is left open on purpose. READY appears only in the end card, as a snapshot and never a guarantee.
- Known cosmetic defects, not re-rendered: bottom crop on three scenes, an empty dark lower half in the record-panel scene, small text (about 12 to 14 px) and fast captions, an under-filled verify scene. The UI says "Resolved by user" and the record says "by demo reviewer"; the video does not explain this.
- `demo/README.md` says the first `seed.mjs` run stopped at a removed `/findings` call, and `scratch/seed.json` was written by hand that time. Run `seed.mjs` only on an empty scratch folder.
- Checked on 14 sampled frames only. Not checked in other players or on other displays.
- The demo does not show accuracy on real documents (section 6, item 2).

## 8. FINAL-ACCEPTANCE and Definition of Done

The latest check is [FINAL-ACCEPTANCE-R2.md](FINAL-ACCEPTANCE-R2.md), written at `557910a` by a reviewer who did not write the code. This file does not change it. Result: **13 met, 6 partly, 1 not met.** (Round 1, [FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md) at `2c549f1`, gave 14 met, 5 partly, 1 not met; item 14 moved to partly because docs were stale.)

| Verdict | Items |
|---|---|
| Met (13) | 1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16, 17, 18 |
| Partly (6) | 2 (inspection reliability on real files), 3 (package-intelligence accuracy), 11 (Chrome only, not re-run at HEAD), 12 (accessibility gaps), 14 (documentation stale at that time), 19 (limitations behind) |
| Not met (1) | 20 (final handoff) |

**Item 20 status.** R2 marked it not met because the earlier version of this file named HEAD `3123ab4` with 25 commits and 724 tests, said product code was unchanged since `f7fd075`, and left out D37, the evaluation, the design proposal and PD1-PD4. This refresh fixes those points (header, section 2, milestone table, sections 4 to 6). It has not been re-judged. FINAL-ACCEPTANCE-R2 still reads "not met" until a reviewer other than the author of this change checks it. The author does not claim it as met.

Open items from FINAL-ACCEPTANCE-R2 section 5:

1. Real-document accuracy (items 2, 3): open. Needs a labelled real sample from the owner. DEF-1 to DEF-4 are unfixed.
2. Owner decisions (section 6 here): TXT/CSV/ZIP design approval is open.
3. This file: refreshed, awaiting re-check. `PHASE5-VERIFICATION.md` section 7 now carries a note that the gap was fixed in `d48051e`.
4. Chrome journeys and axe not re-run on the final tree; no non-Chrome browser run; no screen-reader pass: open.

## 9. Where the documents disagree

Corrected in `9a4c09b` (only where the text was wrong):

- `docs/ARCHITECTURE.md`: restored `release_exports`, `apps/server/src/release-export.ts`, `export-routes.ts` and `release_export_created`, where a stray control character had eaten the first letter; said that the AI layer (sections 2 and 5) is design only and not built; removed the claim that an external AI provider can be configured; the delete route now says audit rows go too; non-`/api` GET serves the web app only when `CAST_WEB_DIR` is set; added the Host/Origin and JSON rules; completed the audit event list; fixed the stage table (missing Phase 5 cells).
- `docs/DEVELOPMENT.md`: test count 712/47 files to 724/50; "nine workspaces" to ten; added `release-record` and `scripts` to the layout; removed "`reports` not yet present" and the AI input mention; `CAST_HOST` row; named the two e2e scripts; said that lint is not configured.
- `README.md`: raw ZIP is not parsed (only inside Office files); a delivery with an uninspected file cannot be READY; the loopback rule applies to every start mode, not only `bun run start`.

Corrected in this refresh: `PHASE5-VERIFICATION.md` section 7 got a note that the delete gap was fixed in `d48051e`; its original text stays as a dated record.

Corrected in `3123ab4`: `docs/SECURITY.md` section 15 (Host/Origin applies to every `/api` request; delete now removes child rows). The rest of SECURITY.md was not re-checked line by line.

Still stale:

- Phase records (`PHASE3-*`, `PHASE4-*`, `PHASE4.1-*`, `PHASE5-*`, `GAP-ANALYSIS.md`, `SECURITY-REVIEW.md`) are dated snapshots. Their test counts (for example 573) and statements such as "shell remount deferred" were true on their date. Use section 4 of this file for current status.
- `GAP-ANALYSIS.md` says `DEVELOPMENT.md` documents `CAST_AI_*` variables. That is no longer so.
