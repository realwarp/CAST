# CAST - Handoff

Written against HEAD `67e3225` (2026-12-11), branch `phase4-product-stabilization`, 37 commits (`git rev-list --count HEAD`). The commit that adds this refresh sits on top of it. Nothing is pushed or released. No tag exists for this work. Release policy stays at v1.0.0.

Product code (`apps/`, `packages/`) changed after the earlier handoff base `c504cd4` in three commits: `3b15c29` (DEF-1, DEF-2), `205ffd9` (D38) and `6981e0d` (three web accessibility fixes). `git diff --stat c504cd4 HEAD -- apps packages` lists 10 files, +150 / -12. Before that, `ccd586b` (deletion tombstone, D37) was the only product change after `f7fd075`. `1c52c92` and `67e3225` change docs and `demo/` only; no product file differs between `6981e0d` and HEAD.

Project status: [FINAL-ACCEPTANCE-R2.md](FINAL-ACCEPTANCE-R2.md) is the latest independent check of the 20-point bar, at `557910a`: 13 met, 6 partly, 1 not met (section 8). It has not been re-run since the R6 work, so its counts do not include it. The open items are owner decisions (section 6) and accuracy on real documents. A summary for submission is in [SUBMISSION-READINESS.md](SUBMISSION-READINESS.md).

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
bun test             # 740 tests, 52 files (run at 6981e0d, see section 2)
bun run typecheck    # 10 workspaces
bun run build        # typecheck, then build every workspace
```

Browser journeys are scripts, not part of `bun test`: `apps/web/e2e/full-journey.mjs` (10 steps, real Chrome, starts and stops its own server on an empty scratch data dir), `apps/web/e2e/release-record.journey.mjs`, and `docs/verification-r6/journey-r6.mjs` (14 steps, four browsers, section 2). They need Playwright and the browsers. `bun run lint` runs but no workspace has a linter configured.

**Back up**: stop the server, copy the whole data directory (`CAST_DATA_DIR`, default `<repo>/.cast-data`: `cast.db` and `files/`), start again. Restore is the reverse. The server runs `PRAGMA integrity_check` on every open and refuses a damaged database. Full steps: [BACKUP-RECOVERY.md](BACKUP-RECOVERY.md). The default data folder is inside the repo, so deleting or re-cloning the repo deletes the data.

**Use**: follow the README ("What it does", "Limits"). Short path: create a delivery, import files or a folder, add requirements, run inspection, triage findings, confirm requirements, evaluate, then create an inspection record (masked by default) in the Release record section. A recipient checks a record with `node packages/release-record/verify.mjs`.

## 2. Verified numbers

No test or browser run was repeated for this refresh. The numbers below are quoted from the documents named.

**Tests, build, typecheck** (quoted from [SUBMISSION-READINESS.md](SUBMISSION-READINESS.md) section 5, run at `6981e0d`, gates run one at a time): `bun test` 740 pass, 0 fail, 10194 `expect()` calls, 52 files (31 s); `bun run typecheck` exit 0; `bun run build` exit 0. Two commits came after that run, `1c52c92` and `67e3225`. Both change docs and `demo/` only, so the tests were not run again for them. The earlier independent run at `557910a` (FINAL-ACCEPTANCE-R2) gave 731 pass, 0 fail, 51 files. The 9 added tests come from `3b15c29` and `205ffd9`, which added test files and cases; the exact split was not counted.

**Four-browser journey** ([R6-BROWSER-A11Y-VERIFICATION.md](R6-BROWSER-A11Y-VERIFICATION.md), run at `205ffd9` plus the `6981e0d` fixes, headless, synthetic files): the same 14-step journey passed 14 of 14 in Chrome 159, Edge 158, Firefox 159 and WebKit 27.2 (Playwright's build, not Safari), 56 of 56 steps. Console, page and request errors on the journey: 0 in all four (one induced 404 per browser from the "delivery does not exist" check). No horizontal overflow in 21 route-width checks per browser. The journey covers create, import, inspect, package intelligence, evaluate (NEEDS REVIEW then READY), keyboard triage of 2 findings, record export, `verify.mjs` (exit 0 on the real record, exit 1 on a tampered copy), server restart (record bytes identical) and keyboard delete.

**axe-core**: 0 violations in 18 runs in each of the 4 browsers after the fixes. Before the fixes Chrome showed 3 violations in 13 runs. axe was installed in a scratch folder, not in the repo. `incomplete` items were not reviewed one by one.

**Deletion check** (same document, section 3): after a keyboard delete the delivery's rows in nine tables were 0, `deletion_records` held 1, `release_exports` held 1 (kept by design), `integrity_check` was ok, and `GET /api/deletions` returned the record. Edit or delete of `/api/deletions` returns 405 or 404.

**Real-document evaluation** ([eval/R6-EVAL-REPORT.md](eval/R6-EVAL-REPORT.md), 30 public documents, 27 derived files, 33 packages): three runs gave identical output (same SHA-256). Extraction failures 0 of 30 real files. Raw counts for `identity.recipient_mismatch` went from 21 false positives (after DEF-1) to 0; `identity.client_conflict` is 3 true and 1 false positive (D2). No accuracy score is given (section 5).

**Earlier runs, for the record** (not repeated): `2c549f1` (FINAL-ACCEPTANCE) 724 pass, 50 files; `557910a` 731 pass, 51 files. The web bundle at `f7fd075` and `2c549f1` was `index-CBcgGC2_.js` 423.04 kB; it was not re-measured after `6981e0d`.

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
| `f7fd075` | 2026-12-09 | Web polish D1-D9 from FINAL-QA | `POLISH-LOG.md` |
| `9a4c09b` | 2026-12-09 | First HANDOFF; corrected ARCHITECTURE, DEVELOPMENT, README | this file |
| `2c549f1` | 2026-12-10 | Demo video v1 (70 s, 1080p), scripts, README, review | `demo/README.md`, `demo/REVIEW.md` |
| `3123ab4` | 2026-12-10 | SECURITY.md section 15 fixed against built code; FINAL-ACCEPTANCE checklist | `FINAL-ACCEPTANCE.md` |
| `bd6cd5a` | 2026-12-10 | Earlier HANDOFF refresh to `3123ab4` | this file |
| `ccd586b` | 2026-12-10 | Deletion tombstone: one append-only `deletion_records` row per deleted delivery (D37); closes F4 | `DECISIONS.md` D37, `PRODUCT-DECISIONS.md` PD4; `packages/core/src/deletion-record.test.ts` |
| `7423a31` | 2026-12-10 | Real-document evaluation plan, packages and expected results (written before the run) | `docs/eval/` |
| `54072f1` | 2026-12-10 | Real-document evaluation results (30 real files, 33 packages); defects DEF-1 to DEF-4 reported | `docs/eval/REAL-DOCUMENT-EVALUATION.md` |
| `557910a` | 2026-12-10 | TXT/CSV/ZIP inspection design proposal (nothing built); product decisions PD1-PD4 | `DESIGN-TEXT-CSV-ZIP.md`, `PRODUCT-DECISIONS.md` |
| `c504cd4` | 2026-12-10 | Independent re-judge of the 20-point bar at `557910a` | `FINAL-ACCEPTANCE-R2.md` |
| `0fbc962` | 2026-12-10 | HANDOFF refresh to `c504cd4` | this file |
| `3b15c29` | 2026-12-10 | Fix DEF-1 (read the Office Company property) and DEF-2 (single-word client labels need a delimiter) | `docs/eval/DEF-FIX-REPORT.md`; tests in `text-metadata.test.ts`, `labels.test.ts` |
| `205ffd9` | 2026-12-11 | Company property is weak identity evidence (D38); re-run of the evaluation | `docs/eval/R6-EVAL-REPORT.md`, `DECISIONS.md` D38; tests in `consistency.test.ts` |
| `6981e0d` | 2026-12-11 | R6-B: four-browser journey and axe; three web accessibility fixes (DEF below) | `R6-BROWSER-A11Y-VERIFICATION.md`, `verification-r6/` |
| `1c52c92` | 2026-12-11 | Demo R2 render (82 s); v1 kept as `cast-demo-v1.mp4` | `demo/REVIEW-R2.md` |
| `67e3225` | 2026-12-11 | Freshness audit of docs against code at `6981e0d`; adds SUBMISSION-READINESS | `SUBMISSION-READINESS.md` |
| the commit that adds this refresh | 2026-12-11 | HANDOFF refresh to `67e3225` | this file |

## 4. Status of earlier findings

F-items and G-items were checked against source at `f7fd075`; F4 at `ccd586b`; DEF items at `205ffd9`; web items at `6981e0d`.

| Finding | Status | Evidence |
|---|---|---|
| G1 same-path overwrite | Fixed in `1d4d0c5` | `ingest.ts` returns 409 `path_exists` |
| G3 Host/Origin only on exports | Fixed in `1d4d0c5` | one check for every request, 415 for non-JSON bodies |
| G5 memory | Default lowered to 64 MB (`b97989a`); 25x figure not re-measured after F1 | `config.ts`, README |
| G6, G7 (a)-(c), G8, G9 | Fixed | `README.md`, `scripts/start.mjs`, `repository.ts` triggers and `SCHEMA_VERSION`, `webkitdirectory` in `DeliveryWorkspace.tsx`, `A11Y-REVIEW.md` |
| F1 PDF inflation | Fixed, with a limit | `PDF_INFLATE_CAP_BYTES` 32 MiB; only plain Flate streams are measured (section 5) |
| F2, F3 per-row commits | Fixed | one transaction; no WAL pragma was added |
| F5, F6, F8, F9, F10 | Fixed in `545c6b6` | loopback assert in `config.ts`, `FRAME_HEADERS` in `router.ts`, 413 in `multipart.ts` |
| F7 actor unauthenticated | Documented only | `SECURITY.md` Limitations |
| D1-D9 (FINAL-QA) | Fixed in `f7fd075` except items under "Deferred" in `POLISH-LOG.md` | `POLISH-LOG.md` |
| F4 deletion leaves no record | Closed by D37 (`ccd586b`) | `deletion_records` row with update and delete triggers, `GET /api/deletions`; checked in the browser run at `205ffd9`/`6981e0d` (R6 section 3) |
| DEF-1 Company property not read | Fixed in `3b15c29` | `text.ts`; `DEF-FIX-REPORT.md` |
| DEF-2 single-word client labels matched prose | Fixed in `3b15c29` | `labels.ts`; the IRS-form false High `client_conflict` is gone |
| Side effect of DEF-1 (19 `recipient_mismatch`, 2 `client_conflict` false positives) | Fixed by D38 in `205ffd9` | `R6-EVAL-REPORT.md` section 2; one false positive remains (D2, section 5) |
| D-R6-1 import notices lost list semantics (axe) | Fixed in `6981e0d` | `DeliveryWorkspace.tsx`; axe 0 afterwards |
| D-R6-2 empty-state links told apart by colour only (axe) | Fixed in `6981e0d` | `Findings.tsx`, `Reports.tsx`; axe 0 at rest and on hover |
| D-R6-3 no message after a delete | Fixed in `6981e0d` | status note on `/deliveries`; announced text confirmed in all four browsers |
| DEF-3, DEF-4, `brief.unrelated_file` recall 0 of 2 | Open | `REAL-DOCUMENT-EVALUATION.md`; `R6-EVAL-REPORT.md` section 3 |
| G2, G4, F11, F12, G10, G11 | Open, or decided as non-feature (G4: PD1, F12: PD2) | sections 5 and 6 |

## 5. Known limitations

Gathered from `SECURITY-REVIEW.md`, `GAP-ANALYSIS.md`, `A11Y-REVIEW.md`, `FINAL-QA.md`, `POLISH-LOG.md`, `R6-BROWSER-A11Y-VERIFICATION.md` and `R6-EVAL-REPORT.md`. Items fixed since are in section 4.

**Coverage and decisions**
- Only PDF, Office (OOXML) and image files have inspectors. `.txt`, `.csv`, `.md`, raw `.zip` and other types are reported NOT_SCANNED and are not inspected. A delivery with such a file cannot be READY. A design exists ([DESIGN-TEXT-CSV-ZIP.md](DESIGN-TEXT-CSV-ZIP.md)); nothing is built, and policy v1.0.0 stays frozen (section 6, item 1). (G2, G11)
- No bulk triage, by decision PD1: 200 files with only metadata findings gave 320 findings, each needing its own decision. Decisions carry over rescans by fingerprint. (G4)
- **No accuracy score exists for the package checks.** `R6-EVAL-REPORT.md` gives precision and recall only for checks 2, 14 and 15 (and recall for check 1), on small samples. Checks 5 to 13 have no real positive: their positives are derived edits of real files, and the real documents hold no labelled client, deadline, contact or amount lines. Checks 3, 4 and 16 also rest on renamed copies. Briefs, requirements and recipients in the evaluation are invented. Three runs gave identical output.
- **Rule (c) and D2 (D38):** a Company property that differs from an explicitly labelled client in another file still raises a High `client_conflict`. On the evaluation set this is 1 false positive (package D2) and 3 true positives (D1, D3, D4). The real-world rate is unknown. Lowering it needs a policy change and is the owner's call.
- Also open from the evaluation: DEF-3 (`email_conflict` fires inside one file), DEF-4 (unmapped-file false positives on abbreviated names) and `brief.unrelated_file` catching 0 of 2 real unrelated files. Rule limits are in `PACKAGE_INTELLIGENCE_RULES.md` section 11 (labeled fields only, filename-only version reasoning).
- A READY decision is a statement that policy v1.0.0 conditions were met against one run's evidence. It is not an approval (`RELEASE_POLICY.md` section 8).
- Scanning cannot see text drawn as pixels (no OCR) and cannot open encrypted files. Restricted-term matching bypasses (homoglyphs, zero-width characters) were not tested.

**Security**
- No sign-in. The server listens only on loopback, and the Host and Origin checks stop browsers, not a hand-made local client. Any local user who can reach the port has full access. The data directory has no permission setting. (F5)
- `actor` is whatever the client sends. Treat it as a label. (F7)
- **Records are unsigned** (PD2). The digest detects accidental change only; anyone who edits a manifest can recompute it. Masked records still hold file names, hashes, locators and operator-typed text. (F12, D32)
- Database triggers protect `audit_events`, `release_exports` and `deletion_records` only. `decision_records`, `findings`, `finding_decisions` and `files` have none, and anyone with the database file can drop any trigger. (F11)
- Deleting a delivery erases its audit rows and asks for no typed confirmation in the API (the web dialog asks once). Since D37 it leaves one minimal tombstone row (delivery id, time, actor as typed, optional reason; no names or content). The row is unsigned. Release records stay, and the Reports list shows them with the delivery gone. (D35, D36, D37, PD4)
- Not a sandbox: parsers run with the user's OS privileges. PDF inflation is capped at 32 MiB in total, but only for plain `stream ... endstream` Flate data. A stream behind a filter chain (for example ASCII85 then Flate) is not measured. Larger PDF bombs were never run. (F1)
- Download events for records are not audited. There is no rate limit and no slow-client test.
- Not tested: symlinks and junctions in `verify.mjs --files` and in the store, dependency CVEs (`pdfjs-dist`, `@fastify/busboy`, `zod`), DNS rebinding in a real browser, Linux and macOS.

**Performance**
- Memory during a scan was measured at about 25 times file size before the PDF cap existed (107 MB package, 2.75 GB peak). It was not re-measured. The 3 GB host cannot take a 64 MB file of that kind. (G5)
- The database layer is synchronous, so a scan can stall the API (12 s on a 37 MB, 150-file package before the transaction fix). Not re-measured after `2336050`. (F3)
- 300,000 attributes on one XML element are accepted (0.9 s, 281 MB): there is no attribute cap.

**Accessibility and browsers** (axe-core covers about a third of WCAG issues; passing is not a conformance claim)
- **No screen reader was run.** NVDA is not installed on the test host. Narrator is present, but its speech cannot be captured from a session, so it was not started. Accessible names, roles and the text of live regions were read through Playwright instead. That shows what is exposed, not how a reader speaks it. A person should walk the delivery list, finding triage, release decision and delete dialog once.
- **No Safari and no mobile or touch device.** WebKit was Playwright's build on Windows. In that build Tab skips all links, so the skip link and Tab navigation are not proven there. All runs were headless. Playwright's bundled Chromium was not run (Chrome and Edge cover the engine).
- Keyboard-only coverage in the R6 journey: 2 of 10 triages and the delete flow. Eight triages, requirement verification and the record download used the mouse.
- The delete dialog is not modal (no focus trap; the page behind stays reachable). Left as documented in `A11Y-REVIEW.md`.
- Not tested: reduced motion, 200 percent zoom, forced colours. `incomplete` axe items were not reviewed. Touch targets of 15 to 21 px on several inline buttons (WCAG 2.2 AA asks for 24 px) and the `line-strong` input border at 1.55:1 were reported in `A11Y-REVIEW.md` and not changed by `6981e0d`.
- Phase 4.1 leftovers (`PHASE4.1-STABILIZATION.md` section 14.7): long file names scroll the files table sideways, the "unresolved" chip repeats on every row, "Not verified" lines repeat their reason.

**Product and UI** (`FINAL-QA.md`, `POLISH-LOG.md`)
- No React error boundary: a render error blanks the page. (G10)
- With the server down, a hard reload shows the browser's own error page.
- The import-time file check covers only `.pdf`, `.png`, `.jpg`, `.jpeg` (`EXPECTED_MIME`).
- Form validation was added to the create form only. The edit-brief form keeps server wording.
- The audit trail line "2/2 file(s), 0 finding(s)" is written by the server and counts per-file findings only.
- Synthetic files only in every browser run. Files near the 64 MB cap, large packages and PDF print output of a record were not tested in a browser.

## 6. Owner decisions and recorded non-features

Source: [PRODUCT-DECISIONS.md](PRODUCT-DECISIONS.md). Nothing below is started.

**Open**

1. **G2 / PD3: READY is unreachable when the delivery has `.txt`, `.csv` or `.zip` files (or any type with no inspector).** `apps/server/src/scan.ts` marks such files `NotScanned`. The engine then raises `incomplete_security_coverage`, and its message (`packages/release-engine/src/evaluate.ts`) tells the operator to "record an explicit, policy-permitted exception". No such action exists: `exceptionApprovableRules` in `policy.ts` is an empty list and no route records a coverage exception. A design proposal exists: [DESIGN-TEXT-CSV-ZIP.md](DESIGN-TEXT-CSV-ZIP.md). It is not approved and nothing is built.
2. **Package-intelligence accuracy on real documents.** Someone must supply a real, labelled sample, and ideally an open-licence invoice or proposal with labelled client, deadline, contact and amount lines; that would give checks 5 to 13 a real positive.
3. **Rule (c) / D2.** Whether a real Company property that differs from a labelled client should raise High (current, D38) or a lower severity. Changing it needs a policy change.

**Decided, recorded as deliberate non-features** (reopen only on the conditions in `PRODUCT-DECISIONS.md`)

4. **PD1: no bulk triage and no mass waiver (was G4).** Every decision is one item with its own reason.
5. **PD2: records stay unsigned (was F12).** Signing is revisited only when a named third party needs proof of who produced a record.

**Closed**

6. **F4 / PD4: deletion leaves a tombstone (D37, `ccd586b`).**

## 7. Demo video

File: `demo/cast-demo.mp4` (9.5 MB, 82 s, 1920x1080, 30 fps, H.264, no audio). The first version is kept as `demo/cast-demo-v1.mp4` (8.0 MB, 70 s). Scene table and commands: [demo/README.md](../demo/README.md). Author's review of the new video: [demo/REVIEW-R2.md](../demo/REVIEW-R2.md). Review of v1: `demo/REVIEW.md`.

**What it shows:** the real CAST web components (`apps/web/src`, unmodified) as scenes made with Flute (`@webprodigies/flute` 0.1.2, MIT, local, no account): overview, a Contoso Ltd vs Northwind Traders cross-file contradiction with both cited values, findings, release state (NEEDS REVIEW), the record export panel, the exported record as HTML, `verify.mjs` output (exit 0), end card.

**What changed from v1:** no bottom crop (the page fades out above the caption band); the real UI is rendered at 1.6x zoom with a flat camera so body text is about 20 to 24 px on screen; captions are slower (5.0 to 9.2 s each). The release scene no longer shows the decision history, so the video no longer claims the history is append-only. The same scratch data and the same decision and export as v1 were re-rendered; nothing was re-seeded.

**How it was made** (all local, nothing uploaded): a scratch CAST server with its own data folder; `demo/seed.mjs` creates two synthetic deliveries; `demo/record.mjs` records the reviewer decision and exports the record; a Flute host in `demo/flute-host` (outside product source) renders one clip per scene with Playwright Chromium; `demo/compose.ps1` adds captions and joins the clips with ffmpeg. Commands are in `demo/README.md`. `node_modules`, scratch data and renders are git-ignored.

**Disclosures:**

- The reviewer decision and the record export were made through the HTTP API, not by mouse clicks. The video shows the results in the real UI.
- The verify scene is a styled panel holding real captured output of `verify.mjs`, not a live terminal. It is still tilted and has empty space below the output.
- Pages are clipped, scaled and slid. No content was changed.
- All data is synthetic. The video says so on the title and end cards.
- No READY state is shown. One finding is left open on purpose. READY appears only in the end card, as a snapshot and never a guarantee.
- The UI says "Resolved by user" and the record says "by demo reviewer"; the video does not explain this.
- Small grey helper text is about 16 px on screen. The top edge of each UI panel is a plain hard edge.
- During composing, ffmpeg left the verify segment without an index in two runs of `compose.ps1`; the same command run by hand worked. The cause was not found.
- **Self-reviewed only.** The session that rendered the video also reviewed it, from stills taken 2 s apart. Nobody independent has watched it. Not checked in other players or on other displays.
- The demo does not show accuracy on real documents.
- `demo/README.md` says the first `seed.mjs` run stopped at a removed `/findings` call, and `scratch/seed.json` was written by hand that time. Run `seed.mjs` only on an empty scratch folder.

## 8. FINAL-ACCEPTANCE and Definition of Done

The latest independent check is [FINAL-ACCEPTANCE-R2.md](FINAL-ACCEPTANCE-R2.md), written at `557910a` by a reviewer who did not write the code. This file does not change it. Result: **13 met, 6 partly, 1 not met.** (Round 1, [FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md) at `2c549f1`, gave 14 met, 5 partly, 1 not met.)

| Verdict | Items |
|---|---|
| Met (13) | 1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16, 17, 18 |
| Partly (6) | 2 (inspection reliability on real files), 3 (package-intelligence accuracy), 11 (Chrome only at that time), 12 (accessibility gaps), 14 (documentation stale at that time), 19 (limitations behind) |
| Not met (1) | 20 (final handoff) |

The verdicts are as of `557910a`. The R6 work since then (four-browser run, axe 0, DEF-1/DEF-2/D38) bears on items 2, 3, 11 and 12, but nobody has re-judged them. This file does not claim any item has changed.

**Item 20.** R2 marked it not met because the handoff of that time was stale. This refresh brings it to `67e3225`. It has not been re-judged, and the author does not claim item 20 as met. A reviewer other than the author must check it.

Open items:

1. Real-document accuracy (items 2, 3): needs a labelled real sample from the owner. DEF-1, DEF-2 and the D38 side effect are fixed; DEF-3, DEF-4 and rule (c)/D2 are open.
2. Owner decisions (section 6): TXT/CSV/ZIP design approval, and rule (c).
3. A screen-reader walkthrough, a real Safari run and a mobile run (item 12).
4. An independent re-judge of the 20-point bar at the current HEAD.

## 9. Where the documents disagree

Phase records (`PHASE3-*`, `PHASE4-*`, `PHASE4.1-*`, `PHASE5-*`, `GAP-ANALYSIS.md`, `SECURITY-REVIEW.md`, `FINAL-QA.md`) are dated snapshots. Their test counts (for example 573) and statements such as "shell remount deferred" were true on their date. Use section 4 of this file for current status. `67e3225` added status notes to several of them. `PHASE5-VERIFICATION.md` section 7 carries a note that the delete gap was fixed in `d48051e`; its original text stays as a dated record.

`docs/SECURITY.md` section 15 was fixed in `3123ab4` and `SECURITY.md` was edited again in `67e3225`; the file as a whole was not re-checked line by line against the code.

`SUBMISSION-READINESS.md` section 6 says the demo was being revised and makes no claim about it; the revision is `1c52c92` (section 7 here). Its section 10 says HANDOFF "is refreshed separately"; this is that refresh.
