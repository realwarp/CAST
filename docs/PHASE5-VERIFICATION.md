# Phase 5 verification: inspection records

Independent verification of the Phase 5 build (HEAD `21f7d26`, branch `phase4-product-stabilization`).
The verifier wrote none of the product code and changed none. Spec: `PHASE5-RELEASE-RECORD-SPEC.md`
(section 12 rulings override sections 0 to 11). Format: `RELEASE_RECORD.md`.

## 1. Numbers

| Check | Command | Result |
|---|---|---|
| Tests | `bun test` | **693 pass, 0 fail**, 9984 expect() calls, 43 files |
| Typecheck | `bun run typecheck` | **10 of 10 workspaces exit 0** (the 9 earlier ones plus `@cast/release-record`) |
| Build | `bun run build` | **exit 0** (typecheck, then every workspace build) |
| Journey | `node apps/web/e2e/release-record.journey.mjs` | **11 pass, 0 fail, 1 N/A** (exit 0) |
| Engine untouched | `git diff --stat HEAD -- packages/release-engine docs/RELEASE_POLICY.md` | empty |

## 2. How the journey was run

- Isolated data: `CAST_DATA_DIR=<scratch>\data CAST_PORT=4318 bun src/main.ts` in `apps/server`, and
  `bun x vite --port 5183 --strictPort` in `apps/web`. The data directory was empty at the start of the final run.
- `PLAYWRIGHT_CORE_DIR=<dir-containing-node_modules/playwright-core> JOURNEY_OUT=<scratch> node apps/web/e2e/release-record.journey.mjs`
  with system Chrome (`channel: "chrome"`, headless).
- Scratch: `<scratch>\phase5-verification` (`results.json`, `screens\`, `downloads\`).
- The script seeds three deliveries through the real API from `@cast/synth` scenarios
  (`false-positive-traps` for READY, `client-mismatch` for NEEDS REVIEW), then drives the UI.
  It deletes every delivery on the API first. Do not point it at real data.
- Both servers were stopped afterwards.
- Earlier runs failed only because of script mistakes (wrong HTTP verb for triage, a READY seed that still
  had one low finding, a counting error on the Reports page). No product defect caused any failure.

## 3. B-steps

"Keyboard" means Tab, Shift+Tab, arrows, Space and Enter only, as the spec requires. The script clicks
only to load pages; it uses `page.goto`.

| Step | Result | What was checked | Command |
|---|---|---|---|
| B1 | PASS | READY delivery seeded (one low finding dismissed first, see section 6). Section "Release record" present. Status text: `Latest decision: READY (current). A record can be created. It records what CAST found. It does not approve release.` | journey `B1` |
| B2 | PASS | Keyboard: Tab to the radio group, Masked kept, Tab to Create, Enter. Live region `Record 1 created: READY, masked.` Focus still on "Create record". One row. | journey `B2` |
| B3 | PASS | Downloaded JSON and HTML with Enter on the row links. Names `cast-inspection-record-aurora-journey-ready-<tag>-r1-ready.json/.html` (R10 pattern, not the older section 7.3 pattern). `node packages/release-record/verify.mjs <json>` exit **0**; one byte changed in the delivery name: exit **1**; file truncated by 40 bytes: exit **1**. | journey `B3` |
| B4 | PASS | Saved HTML opened by `file://`: 0 requests outside file/data/about/blob, 0 console errors, `document.scripts.length` 0, CSP meta present (`default-src 'none'`), first visible text equals the `<h1>`: `Inspection record - READY`. | journey `B4` |
| B5 | PASS, partly checked | Print emulation on a dense NEEDS REVIEW full record: footer `.print-footer` has `display:block`, `position:fixed` and the text "snapshot, not a certification". `page.pdf()` produced **5 pages**. Footer text on every page was **not** machine-read: no PDF text extractor is installed. Chrome repeats fixed elements on each printed page, but this run did not prove it page by page. | journey `B5` |
| B6 | PASS | Delivery name `<script>alert(1)</script> Aurora`, requirement label `</style><script>alert(3)</script> label`, triage reason `javascript:alert(4) &amp; <img src=x onerror=alert(5)> <U+202E>evil`, file name `x"><img src=x onerror=alert(2)>.pdf`. Full record opened by `file://`: all strings shown as text, 0 `script/img/iframe/object/embed/form/link/base`, 0 `on*` attributes, 0 dialogs, 0 network requests. The server rewrote the file name at import (`x%22__img src=x onerror=alert(2)_.pdf`); the rewritten name was the one checked. The U+202E character does not appear in the HTML bytes (shown as a token). | journey `B6` |
| B7 | PASS | NEEDS REVIEW record from the keyboard. Title `Inspection record - NEEDS REVIEW - NOT A RELEASE APPROVAL` (R10). Neither title nor banner text contains the word READY. | journey `B7` |
| B8 | PASS | After adding a file: row says `Delivery has changed since this record`; Create has `aria-disabled="true"` and reason `The delivery changed after the last decision. Evaluate again.`; `POST` returns 409. The old record's JSON and HTML bytes have the same SHA-256 as the first download. | journey `B8` |
| B9 | PASS | Reports lists every record (4 rows, equal to `GET /api/exports`) with links to the deliveries. After deleting the READY delivery its row remains, says `Delivery no longer exists`, has no link, and its record still downloads with identical bytes. | journey `B9` |
| B10 | **N/A** | Ruling R3 removed record deletion: no UI, route, dialog or audit event. Checked instead that `DELETE /api/exports/<id>` answers **404**. | journey `B10` |
| B11 | PASS | Workspace and Reports at 1440, 1280 and 900 px: `scrollWidth <= innerWidth`; 0 console errors, 0 page errors, 0 failed requests, 0 API responses of 400 or more (whole journey: all four lists empty). | journey `B11` |
| B12 | PASS | Keyboard: ArrowDown selects Full, Tab reaches the acknowledgement checkbox, Tab reaches Create, which has `aria-disabled="true"` with `aria-describedby` text about client data. Enter does nothing (no row, API count unchanged). `POST` with `evidenceDetail: "full"` and no acknowledgement returns **400**. After ticking, `Record 2 created: NEEDS REVIEW, full.` The full manifest holds 3 excerpts, and one sample (`client: Contoso Ltd`) is in the full HTML and absent from the masked HTML and masked manifest of the same delivery. | journey `B12` |

## 4. Screenshots

Saved under `<scratch>\phase5-verification\screens`:
`b1-workspace-ready-1280.png`, `b4-record-html-ready-1280.png`, `b6-record-html-xss-1280.png`,
`b9-reports-after-delete-1280.png`, `b11-workspace-{1440,1280,900}.png`, `b11-reports-{1440,1280,900}.png`.

What I looked at (three images: workspace at 1440 and 1280, Reports at 900; the other six were captured and
checked for overflow by script but not viewed by me):

- **Workspace, 1440 and 1280.** A very long dark page (about 6,500 to 7,000 px). Order from the top: brief,
  expected deliverables, files, inspection, package intelligence, audit trail, release decision, then
  "Release record" at the bottom. The section shows the status sentence, the two radios (Masked selected), the hint
  about masking, the amber "Create record" button, and a table with records 2 (Full detail) and 1 (Masked detail).
  Each row has an amber NEEDS REVIEW chip, "Matches the delivery as it is now", a short digest and the two download
  links. Nothing is cut off and there is no horizontal scroll. At 1280 the text is a little tighter but the same.
  The audit trail shows two `Inspection record created` lines with the digest prefix.
- **Reports, 900.** Six-column table (`#`, `Delivery and created`, `State and detail`, `Matches delivery now`,
  `Digest`, `Actions`). Delivery names wrap over two to three lines. The hostile name appears as the literal text
  `<script>alert(1)</script> Aurora`. State chips are amber (NEEDS REVIEW) or green (READY) with the words inside.
  Digests wrap onto two lines. No horizontal scroll. The READY record's row reads "Delivery has changed since
  this record" in this capture (taken before that delivery was deleted).

## 5. Defects

No defect in product code was found by the journey or by the three commands above. Observations a reader may want:

1. **The Release record section is at the very bottom of the workspace.** A keyboard user must Tab through the whole
   page first (the journey does this from the top). This matches the spec's placement (after the decision panel) and
   is not a failure, but there is no skip link.
2. **File names are rewritten at import** (`"` becomes `%22`, `<` and `>` become `_`). Good for safety. A record shows the
   rewritten name, not what the sender typed.
3. **The saved HTML's CSP meta tag does not contain `sandbox`**; the download response header does. A meta tag cannot
   carry `sandbox`, so this is expected.

## 6. Limitations of this verification

- B5: pages counted (5), per-page footer text not extracted. See B5.
- B10: N/A by ruling R3.
- READY seed: `false-positive-traps` produced NEEDS REVIEW through the API (one low `package.brief.unrelated_file`
  finding, "requires a human decision"), while the server test reaches READY on the same scenario by seeding the
  database directly. The journey dismissed that finding with a reason through the API, then re-evaluated, as a person would. Not investigated further.
- Chrome only, headless, Windows. No Firefox or Safari. No screen reader.
- Not re-run here (covered by `bun test`): database triggers, size caps, `export_corrupt`, Host and Origin refusals, audit text.
  The journey did not send a hostile `Host` or `Origin` header.
- Screenshots were viewed for three of nine captures (section 4).
- `verify.mjs --files` path rules (R5) are covered by `packages/release-record/test/verify.test.ts`, not by the journey.

## 7. Known gap: delivery deletion leaves child rows (spec 11.2)

**Status update: fixed in commit `d48051e` (`deleteDelivery` now removes child rows explicitly; see DECISIONS D35). Since `ccd586b` (D37) a delete also leaves one tombstone row in `deletion_records`. The text below is the finding as observed at the time of this verification.**

Spec 11.2 says foreign keys are never enabled, so deleting a delivery may leave child rows. Checked end to end:
after the journey deleted the READY delivery through `DELETE /api/deliveries/:id` (the `deliveries` row is gone), a read-only
query of `cast.db` for its id found `files` 5, `findings` 1, `scan_runs` 1, `package_analysis` 1, `decision_records` 2,
`finding_decisions` 1, `audit_events` 16 and `release_exports` 1 (the last is intended). A fresh connection reports
`PRAGMA foreign_keys = 0`. So the cascade the code comments describe does not happen, and evidence excerpts
and audit text from a "deleted" delivery stay in the database file. Not caused by Phase 5; records do not depend
on it. A separate fix is advisable. (The stored file bytes on disk were not checked.)
Command: `bun <scratch>\cascade.mjs <scratch>\data\cast.db <delivery-id>` (script kept in the scratch folder, not in the repo).

## 8. Documents updated in this item

`RELEASE_RECORD.md` section 9 (server parts are now described as built), `SECURITY.md` section 15 and its Limitations list,
`ARCHITECTURE.md` section 7, the API table, the "Still absent" note and the stage table (RELEASE is no longer "not built").
Claims were checked against `apps/server/src/export-routes.ts`, `release-export.ts` and `packages/core/src/release-exports.ts`.
