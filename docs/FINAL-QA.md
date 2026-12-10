# Final QA: full journey in real Chrome

Repo HEAD under test: `2336050`. Product code unchanged. Date: 2026-12-09.
Script: `apps/web/e2e/full-journey.mjs` (starts and stops its own server through `bun scripts/start.mjs`, the same entry as `bun run start`).

## Numbers

| Check | Result |
|---|---|
| `bun test` | 723 pass, 0 fail, 10150 expect() calls, 50 files |
| `bun run typecheck` | every workspace shown exits 0 |
| `bun run build` | exit 0 (web bundle 419 kB JS, 33.6 kB CSS) |
| Journey run | 10 of 10 steps pass |
| Browser problems | 0 page errors. 2 console errors, 3 failed requests, 1 API 400. All six were provoked on purpose (see below). |

Provoked on purpose: the 400 and its console line come from submitting the empty create form. The refused-connection lines and the 3 failed requests come from stopping the server (S9, S10).

## How it was run

- Fresh scratch data dir (the script refuses a non-empty one). Production start, one port, `127.0.0.1:4318`.
- Real Chrome (`channel: chrome`), headless, widths 1440x1000, 1280x900, 900x1000.
- Packages from `@cast/synth`: `client-mismatch` (proposal.docx names Northwind Traders, cost-summary.docx names Contoso Ltd) and `consistent` (2 DOCX + 1 PDF, clean). Everything past the file bytes was done by clicking in the UI: create, import, add requirements, inspect, verify requirements, triage, evaluate, create record, download.
- Screenshots in `<HOME>\.kiro\crew\scratch\final-qa\screens`. Only the ones cited below were kept. Data, downloads and other scratch were deleted.

## Steps

| Step | Result | What it checked |
|---|---|---|
| S1 empty states | PASS | Overview, Deliveries, Findings, Reports, Settings at 3 widths. No sideways scroll. No raw `undefined`/`NaN`/`null`. |
| S2 create | PASS | Empty submit stays on the form and shows errors. Valid create opens the workspace. |
| S3 bad upload | PASS | Zero-byte `empty.pdf`, text file named `.pdf`, fake `setup.exe`. No crash. Inspection ends "Inspected with gaps", "not a clean inspection". Delete delivery with confirm works. |
| S4 import, inspect, package intelligence (contradiction) | PASS | Findings `package.identity.client_conflict` (high) and `package.identity.recipient_mismatch` (medium). Both files and the quoted values are cited. No sideways scroll at 3 widths. |
| S5 review and verify (contradiction) | PASS | Decision NEEDS REVIEW with 4 review items. After accepting a risk in the UI a "Stale decision" banner appears; re-evaluate works. |
| S6 clean package to READY | PASS | 3 requirements verified by Suggest matches then Confirm. 10 metadata findings dismissed one by one with reasons. Decision READY TO RELEASE, 3 of 3 deliverables satisfied. |
| S7 record export | PASS | Record created, JSON and HTML downloaded by clicking. `verify.mjs` exit 0 on the original, exit 1 after a text change. HTML opens with 0 network requests. First line "Inspection record - READY". |
| S8 screens with data | PASS | Overview, Deliveries, Findings, Reports and the clean workspace at 3 widths. No sideways scroll. |
| S9 server down, restart persistence | PASS | Server killed: reload gives Chrome's own "refused to connect" page (the app cannot show anything). After restart: same 2 deliveries, same decision (ready), JSON and HTML bytes of the record identical (sha-256), `verify.mjs` exit 0 on the re-downloaded JSON. |
| S10 action while server down | PASS (behaviour) | Clicking Re-evaluate with the server down shows an error note. The text is poor (defect D1). |

Copy honesty: the page text of every screen was scanned for "guarantee, certif*, approved, safe to send, all clear, 100%, compliant". Hits were only negations ("cannot certify a delivery as safe", "does not approve release", "not a certification, guarantee, audit or compliance statement"). READY is described as policy conditions met, not as a guarantee, in the record and in the workspace footer. The one weak spot is the chip wording (D2).

## What I saw (screenshots cited)

- `s1-empty-overview-1440.png`: Overview empty. Title, one-line intro, a panel "No deliveries yet" with one clear gold button "Create your first delivery" and a second "New delivery" at top right. Clear. The panel is wide with the text in a narrow left column, so the right side is blank. Cosmetic.
- `s2-create-empty-submit-1440.png`: After an empty submit, a red box says "Invalid delivery payload" and each of the two fields shows "String must contain at least 1 character(s)". Placeholder text ("ACME branding final", "ACME Corp", "draft, confidential, v1") is almost the same brightness as typed text, so the form looks pre-filled. The fields are not marked required before submit.
- `s3-bad-upload-inspected-1440.png` (cropped): the three bad files are listed as "stored" (empty.pdf format "unknown", not-really.pdf shown as TXT, setup.exe as EXE). Only after inspection does the red banner say "3 of 3 files could not be fully verified. This is not a clean inspection", and it ends with a stray " ·". empty.pdf shows 1 FAILED check and 10 UNSUPPORTED. Honest, but nothing warns at import time.
- `s5-contradiction-decision-1440.png`: Package intelligence marks "All files name the same client" as FINDINGS with a high finding quoting both files ("Contoso Ltd" in cost-summary.docx, "Northwind Traders" in proposal.docx) and a limitation line. Release decision chip NEEDS REVIEW (amber), then lists 2 findings and 2 unverified requirements. Hierarchy is clear. Two requirement rows start with raw codes `mandatory_requirement_unverified`, and each finding ends with `finding_needs_decision - finding 5bea3422`. A skipped check ("Document metadata dates...") uses the same red chip as a failure.
- `s6-clean-decision-1440.png`: READY TO RELEASE (green), 0 blocking, 0 review items, 3 of 3 satisfied, one decision in history marked "current". Findings panel shows all 10 as "Dismissed" with a "Triage..." button still on each row. Note the header chip still says "Draft" next to NOT/READY state.
- `s7-record-html-1280.png`: Plain serif document. Green box "Inspection record - READY", then "Evidence details withheld", snapshot time, and a section "What this record is, and is not" that says it is not a certification or guarantee and that the digest detects accidental change only. Good copy, readable, nothing cut off.
- `s8-overview-900.png`: Table with 2 rows. Delivery names wrap onto 3 lines; verdict chips fit. Shows "READY TO RELEASE" in green beside State "Draft". No caveat on this screen.
- `s8-reports-900.png`: Record table fits at 900 wide with wrapped delivery name and a wrapped digest. Download JSON and Download HTML visible. Usable.
- `s8-findings-1280.png`: Only the one finding that still needs a decision shows. Link "Open workspace to review and decide". Clean.
- `s10-action-server-down-1440.png` (cropped): Under the Re-evaluate button a red box says only "Failed to fetch". The old decision remains shown with no mark that it may be out of date. No retry hint.

## Defects, ranked

| # | Severity | Defect |
|---|---|---|
| D1 | Medium | Server down inside the app shows the browser message "Failed to fetch". No plain words ("CAST cannot reach its server. Is it still running?"), no retry. After a reload the user gets Chrome's own error page. |
| D2 | Medium | The verdict chip reads "READY TO RELEASE" on Overview and in the workspace, but the record says only "READY". Beside a "Draft" state chip it reads like a go-ahead. The Overview has no caveat line. Suggest the chip say "READY" and the Overview carry the "not an approval" line the Reports page already has. |
| D3 | Low-Medium | Create form: empty submit goes to the server and shows "Invalid delivery payload" and raw "String must contain at least 1 character(s)". Fields are not flagged required. Placeholders look like typed values. |
| D4 | Low | Internal codes shown as labels: `mandatory_requirement_unverified`, `finding_needs_decision - finding 5bea3422`. |
| D5 | Low | Bad files (zero-byte PDF, text renamed .pdf, .exe) are "stored" with no import-time warning. The truth appears only after inspection. |
| D6 | Low | Inspection banner ends with a dangling " ·". |
| D7 | Low | UNSUPPORTED (a check that could not run) uses the same red chip as FAILED. |
| D8 | Low | Inspection panel header says "0 findings" or the audit trail "0 finding(s)" while package intelligence reports 2 findings in the same delivery. Two separate counts, not labelled as such. |
| D9 | Info | Findings that were dismissed still show a "Triage..." button with no sign that a decision exists besides a small chip. Empty-state panels are wide with narrow text. |

No dead ends found. No overclaim in the record. Contradiction was never rated READY.

## Limits of this QA

- Real Chrome only (no Firefox, Safari, mobile devices). Headless.
- Screenshots were full-page. In them the fixed sidebar appears in the middle of tall pages; that is a capture effect, not a layout bug.
- The delete-confirm dialog, keyboard-only use, focus order and screen readers were not reviewed in this pass (delete flow only checked by clicking through).
- Per-page PDF print output of the record, large packages and upload of files near the 64 MB cap were not tested here.
- Synthetic files only. Two scenarios (one contradiction, one clean); other scenarios (dates, duplicates, encrypted) were not driven through the UI.
- Memory use on the 3 GB host was not measured.
- A full-page screenshot is a single image and was cropped to read it. Smaller details in uncropped areas of those pages may have been missed.

## Status of D1-D9 at HEAD 6981e0d (added 2026-12-11)

The defect list above is as found at `2336050`. All nine were handled in `f7fd075` (see `docs/POLISH-LOG.md`). Code check: D1 message and Retry button exist (`apps/web/src/api.ts`, `components/ui.tsx`); D2 chip text is "Ready" (`RELEASE_LABEL`). The other seven were not re-driven in a browser for this note. Left as noted in POLISH-LOG "Deferred": the audit-trail text "0 finding(s)" comes from the server and is unchanged; a hard reload with the server down still shows the browser's own error page. The test counts in the Numbers table are those at `2336050` (723 tests, 50 files); the current count is 740 tests, 52 files.

## R6-B update (2026-12-11, HEAD 205ffd9 + web fixes)

New evidence, kept apart from the sections above. Full detail: `docs/R6-BROWSER-A11Y-VERIFICATION.md`.

- The "Real Chrome only" limit above no longer holds for the critical journey. The same 14-step journey (create, import, inspect, Package Intelligence, keyboard triage of 2 findings, decision NEEDS REVIEW to READY, Release Record export, `verify.mjs` accept and reject, restart, delete by keyboard) passed in Chrome 159, Edge 158, Firefox 159 and WebKit 27.2 (Playwright build). 56 of 56 steps pass. No horizontal overflow in 84 route-width checks. 0 unexpected console, page or request errors.
- Delete flow, now by keyboard: dialog focus starts on "Keep delivery", Escape returns focus, deletion lands focus on the Deliveries heading. Child rows are 0 in SQLite, `GET /api/deletions` keeps the record, and `/api/deletions` rejects DELETE/POST/PATCH/PUT. `integrity_check` is ok, also after restart.
- Defects fixed in `apps/web/src/screens/`: import notices were `ul role=status`; empty-state links relied on colour only; deletion gave no confirmation note.
- Still not done: Narrator/NVDA walkthrough, Safari, mobile, headed runs. The "screen readers were not reviewed" statement above still stands.
