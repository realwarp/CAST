# R6-B: cross-browser, axe, screen reader and post-deletion verification

Date: 2026-12-11. Base: HEAD 205ffd9, branch phase4-product-stabilization. Host: Windows, headless browsers, fresh data dir per browser, port 4318 (freed afterwards). Evidence files: `docs/verification-r6/` (per-browser `results-*.json`, the journey script `journey-r6.mjs`).

## 1. Result in one table

| Browser | Version | Driven how | Journey steps | axe runs / violations (after fix) | Console / page / request errors on the journey | Overflow (21 route-width checks) |
| --- | --- | --- | --- | --- | --- | --- |
| Chrome | 159.0.8154.58 | Playwright `channel: chrome` | 14/14 pass | 18 / 0 | 0 / 0 / 0 | none |
| Edge | 158.0.4370.61 | Playwright, `msedge.exe` from `Program Files (x86)\Microsoft\EdgeCore` | 14/14 pass | 18 / 0 | 0 / 0 / 0 | none |
| Firefox | 159.0 | Playwright Firefox (installed for this run, `firefox-1572`) | 14/14 pass | 18 / 0 | 0 / 0 / 0 | none |
| WebKit | 27.2 | Playwright WebKit (installed for this run, `webkit-2388`; this is the Playwright build, not Safari) | 14/14 pass | 18 / 0 | 0 / 0 / 0 | none |
| Chrome, before fixes | 159 | same | 13/13 pass | 13 / 3 violations | 0 / 0 / 0 | none |

Each browser also logs 1 expected 404 (console + request) from the deliberate "delivery does not exist" error-state check (Firefox logs the request only). These are counted separately as induced.

Not run, and why:
- Safari itself: not available on Windows. WebKit here is Playwright's build; it is not proof for Safari.
- Playwright's bundled Chromium: its executable (`chromium_headless_shell-1255`) is not installed. Chrome and Edge are Chromium, so the engine is covered; the bundled build was not.
- No mobile or touch device was run.
- Headless only. Nothing was run headed.

## 2. What the journey did (same script in all four browsers)

1. Empty routes (overview, deliveries, new, findings, reports, settings) at 1440x1000, 1280x900, 900x1000. 18 screenshots each, no horizontal overflow.
2. Create delivery through the form. Import 3 synthetic files. Add 3 requirements. Inspect. Package Intelligence panel shown. 10 findings. Workspace checked at 3 widths.
3. Release decision: evaluate gives NEEDS REVIEW.
4. Finding triage by keyboard: 2 findings. Tab to the toggle, Enter, Space on "Dismiss", Tab to the reason box, type, Tab to submit, Enter. Submit is disabled while the reason is empty and the form stays open. The remaining 8 findings were triaged with the mouse (shortcut). Requirement verification (Suggest matches, Confirm) was also by mouse.
5. Re-evaluate: decision changes NEEDS REVIEW to READY.
6. Release Record: create, download JSON and HTML. `verify.mjs` accepts the real JSON (exit 0) and rejects a tampered copy (exit 1). The HTML record opens from disk with 0 network requests.
7. Server stop and start. Delivery list, decision and record bytes identical; verify exit 0 again. `PRAGMA integrity_check` = ok before and after.
8. Delete by keyboard (below).
9. axe on every main route, the workspace, the open delete dialog, the page after deletion, and four error states.

Tab presses used by the walk: 92 (Chrome, Edge), 86 (Firefox), 84 (WebKit).

## 3. Deletion, by keyboard, same in all four browsers

- Tab reaches "Delete delivery: Aurora Refresh - clean" (41 Tab presses from the top in Chrome).
- Enter opens an `alertdialog` with the text "Delete this delivery, its files, and its history? This cannot be undone." Focus lands on "Keep delivery".
- Escape closes it and focus returns to the "Delete delivery" button. Reopen, one Tab reaches "Delete permanently".
- Enter on "Delete permanently" goes to `/deliveries`. Focus is on the `h1` "Deliveries".
- Before: 3 files, 10 findings, 1 release export. After: `GET /api/deliveries/:id`, `/files`, `/decision`, `/audit`, `/exports` all return 404.
- Direct SQLite read (read-only): rows for that delivery in `deliveries`, `files`, `requirements`, `findings`, `scan_runs`, `package_analysis`, `decision_records`, `finding_decisions`, `audit_events` = 0. `deletion_records` = 1. `release_exports` = 1: the exported record is kept by design (D35). `integrity_check` = ok.
- `GET /api/deletions` returns the record: `{id:1, deliveryId, deletedAt, actor:"user", reason:""}`. The record holds no name or contents.
- Edit/delete through app routes: `DELETE`, `POST`, `PATCH`, `PUT` on `/api/deletions` = 405. The same on `/api/deletions/:id` = 404. The record was byte-identical afterwards.

## 4. Defects found

| ID | Severity | What | State |
| --- | --- | --- | --- |
| D-R6-1 | Serious (axe `listitem`, `aria-allowed-role`) | Import notices were `<ul role="status">`. The role replaced list semantics, so the `<li>` items had no list. Reproduced with 2 bad files (empty PDF, .exe) in Chrome. | Fixed: `div role=status` around a real `ul` in `DeliveryWorkspace.tsx`. axe 0 afterwards. |
| D-R6-2 | Serious (axe `link-in-text-block`) | "Go to deliveries" link in the empty Findings and Reports states is separated from its sentence only by colour. Reproduced on `/findings` and `/reports` in Chrome (the first run flagged Reports, the second Findings: it depends on colour/hover timing). | Fixed: `underline` class on both links. axe 0 at rest and on hover. |
| D-R6-3 | Moderate (not axe) | After deleting a delivery nothing said it was deleted. The only live announcement was "Deliveries page loaded" and the page showed "No deliveries yet". The deletion outcome was invisible to a reader and unannounced to a screen reader. | Fixed: `role="status"` note "Delivery deleted. Its files and history are gone; a short deletion record was kept." on `/deliveries` after deletion. Confirmed announced text in all four browsers. |
| N-R6-4 | Info | In WebKit (Playwright build) Tab skips all links, including "Skip to content" and the sidebar. First Tab stop is "New delivery". `Alt+Tab` did not change it. This is the browser's default link handling, not an app bug, but skip link and nav-by-Tab are not proven in WebKit. | Not fixed; limit recorded. |

Fix diff: 4 files in `apps/web/src/screens/` (`Deliveries.tsx`, `DeliveryWorkspace.tsx`, `Findings.tsx`, `Reports.tsx`), 15 lines. Web only. Rebuilt with `bun run build` (typecheck passes). `bun test`: 740 pass, 0 fail. No unit test covers these; the evidence is the axe runs before and after (`results-chrome-before.json` vs `results-chrome.json`). The deleted-note behaviour is checked by the journey step J11.

## 5. axe-core

axe-core (latest from npm, installed in a scratch folder, not in the repo) with tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa and best-practice. Routes: `/`, `/deliveries`, `/deliveries/new`, `/findings`, `/reports`, `/settings`, a populated workspace. Extra pages: open delete dialog, page after deletion, unknown route, nonexistent delivery (alert "Delivery not found"), create form after an empty submit, workspace after a bad upload, empty Findings and Reports at rest and hovered. Result after fixes: 0 violations in 18 runs in each of the 4 browsers. `incomplete` items were not reviewed one by one.

axe finds roughly a third of accessibility problems. It is not a screen-reader test.

## 6. Keyboard, focus, names, announcements (observed)

- First Tab on a fresh load is "Skip to content"; Enter moves focus to `#content` (Chrome, Edge, Firefox). WebKit: see N-R6-4.
- Route change: focus moves to the `h1`, title becomes "Deliveries - CAST", the polite region says "Deliveries page loaded".
- Triage toggle names are specific ("Triage. docx.metadata.author, estimate.docx"). After a triage the status says "Dismissed decision recorded for docx.metadata.author." and a "Stale decision" alert appears.
- Create form, empty submit: stays on the form with a validation message. Focus moves to the first field (an input).
- Export: "Record 1 created: READY, masked."
- Bad upload: "empty.pdf is empty (0 bytes). There is nothing in it to inspect."
- Delete dialog is understandable in text and order: a plain question, the safe button first, the destructive button named with the delivery name.
- Not checked: the dialog is not modal (no focus trap, page behind stays reachable). It was documented earlier in A11Y-REVIEW.md and left as is.

## 7. Screenshots I looked at

Saved in a new scratch folder (scratch `r6\out\<browser>\screens`, 165 PNGs, 53 MB in total, not committed). I read the Chrome delete-dialog page and the after-deletion page. The after-deletion page shows the sidebar with Deliveries active, the new note "Delivery deleted. ..." in small muted text, then the "No deliveries yet" panel. The dialog capture is full-page, so the dialog bar appears at the very bottom of an 8550 px page next to the sidebar; that is the capture, not a layout fault. I did not open every one of the 165 screenshots; overflow was measured by script (`scrollWidth - innerWidth`), not by eye. The Firefox and WebKit shots were not viewed.

## 8. Screen reader

Checked on this host:
- NVDA: not installed (no `Program Files\NVDA`, not on PATH).
- Narrator: present (`C:\Windows\System32\Narrator.exe`).

NOT done: no Narrator or NVDA walkthrough of the delivery list, finding triage, release decision or delete dialog. Narrator has no speech log or speech-viewer, and I had no way to capture its output from this session. Starting it would speak out loud on the user's machine with nothing recorded, so I did not start it. I installed nothing to get around that.

What stands in for it, and is not the same thing: axe results, the accessible names and roles read through Playwright locators (`getByRole`), the focus targets, and the text of `role=status` and `role=alert` regions. These show what is exposed to assistive technology. They do not show how a screen reader speaks it. A person with NVDA or Narrator should walk the four flows once.

## 9. Left undone

- Narrator/NVDA walkthrough (section 8).
- Safari, mobile, headed runs, Playwright bundled Chromium.
- Keyboard-only: 8 of 10 triages, requirement verification and Release Record download were done with the mouse.
- Link keyboard access in WebKit.
- The `incomplete` axe items, colour contrast under forced-colours or zoom 200%.
- Synthetic data only.
