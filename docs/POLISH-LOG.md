# Polish log: FINAL-QA defects D1-D9

Scope: `apps/web/src` only. No change to the release engine, policy, fingerprints, statuses or any API.
Checked in real Chrome (via `apps/web/e2e/full-journey.mjs`, 10 PASS, 0 FAIL) on scratch data. The journey captures 1440, 1280 and 900 px.
Cited screenshots (crops of the journey captures) are in `<HOME>\.kiro\crew\scratch\polish\screens`.

| D | Before | After | Seen |
|---|---|---|---|
| D1 | Server down showed "Failed to fetch". | `api.ts` turns a failed fetch into an `ApiError` with code `server_unreachable`: "CAST cannot reach its server. Is it still running? Start it again, then press Retry." `ErrorNote` shows a Retry button for that code (reloads the screen's data where the screen has a reload, else reloads the page). Used on Overview, Reports, Findings, Release decision, Inspection. | `d1-server-down-1440.png`: message and Retry button in the Release decision panel. |
| D2 | Chip "READY TO RELEASE". No caveat on Overview. | Chip says "Ready" (shown uppercase) on Overview, workspace and decision panel. Overview carries: "A verdict is a snapshot of what CAST found at one moment. It is not an approval or a guarantee." | Overview capture (READY chip, caveat line). |
| D3 | Empty submit went to the server and showed zod text. | Checked in the UI first: name and recipient are required, labels say "(required)", errors are linked with `aria-invalid` and `aria-describedby`, focus goes to the first bad field. Server 400s become a plain message. Placeholders now start with "e.g." | Create-form capture with both errors. |
| D4 | `mandatory_requirement_unverified`, `finding_needs_decision - finding 5bea3422`. | `reasonLabel()` in `format.ts` gives a plain label; the code stays as a secondary mono reference. One unit test. | `d4-reasons-1440.png`: "Finding needs your decision (finding_needs_decision, finding 01ad13fe)". |
| D5 | Bad files stored with no notice. | Notice after import for zero-byte files, and for .pdf/.png/.jpg/.jpeg files whose detected type differs. Uses only `size`, `extension`, `format` already in the import response. | `d5-import-notice-1440.png`. |
| D6 | Coverage banner ended with " ·". | The parts are joined with " · " so nothing trails. Cause: each part carried its own separator. | `d7-d6-not-run-1440.png`: banner ends cleanly. |
| D7 | UNSUPPORTED used the red chip. | Label "NOT RUN", neutral dashed chip (`chip-notrun`), hover text says it is neither pass nor failure. Also in per-file counts, package summary and the file-status chip. FAILED stays red. Never green. | Same crop: FAILED red, NOT RUN dashed grey. |
| D8 | "0 findings" beside package findings. | Inspection header and run history say "per-file findings" and note that package findings are counted separately. Package panel already says "package findings". | Same crop. |
| D9 | Dismissed finding looked undecided. | Chip reads "Decided: Dismissed"; a note under the title gives who, when, the reason, and that re-evaluation applies it. The "Triage..." button keeps its name (e2e and keyboard flow depend on it). | `d9-decided-1440.png`. |

## Deferred / not done
- Audit trail text "2/2 file(s), 0 finding(s)" is written by the server. Changing it is an API/server change, out of scope.
- D1: a hard reload while the server is down still shows Chrome's own error page. The app cannot run then.
- D5: mismatch check covers only pdf, png, jpg, jpeg (see `EXPECTED_MIME`). Other extensions are not checked.
- D3 covers the create form only. The edit-brief form keeps its server validation text.
- "Empty-state panels are wide with narrow text" (D9 info) not changed.
- Layout at 900 px was captured by the journey but not individually inspected for these edits.
- A small punctuation fix in the D9 note (double period) was made after the journey run; it was covered by typecheck, tests and build but not re-captured in Chrome.

## Verification
- `bun test`: 724 pass, 0 fail (10150 expect calls, 50 files). `bun run typecheck`: all packages exit 0. `bun run build`: exit 0.
- `full-journey.mjs`: 10 pass, 0 fail.
