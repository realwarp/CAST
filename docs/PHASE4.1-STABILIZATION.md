# CAST — Phase 4.1 Product Stabilization

**Date:** 2026-11-18 · **Branch:** `phase4-product-stabilization` · **Baseline:** Phase 4 `phase4-package-intelligence` at `05e9429` · **Verdict:** product stabilized; release policy and inspection semantics **unchanged**; Phase 5 not begun.

This phase closed, or honestly deferred, everything the Phase 5 preflight
(`docs/PHASE5-PREFLIGHT.md`) listed as a product-quality problem that could be
closed without building the Phase 5 export system. Nothing in the release
engine, the inspection pipeline, or release policy v1.0.0 was touched.

---

## 1. Baseline and method

- Working tree at branch creation: `05e9429` (Phase 4 tip). HEAD is unchanged —
  **no commits were made**, and `docs/PHASE5-PREFLIGHT.md` and
  `docs/verification-phase2/` are preserved untouched (untracked).
- All verification ran against the **real API** (`apps/server`, port 4318) and the
  **real web app** (`apps/web`, Vite, port 5183) with an **isolated scratch**
  `CAST_DATA_DIR` (`%TEMP%\opencode\cast-phase5-preflight\data`). No mocked data,
  no fakes, no stubbing of the engine, no external AI/cloud/paid services.
- Synthetic packages were built with the repo's own `@cast/synth` builders and
  imported through the real HTTP API (the preflight's
  `build-and-import.mjs`, run under bun). Scenario IDs in
  `docs/PHASE5-PREFLIGHT.md` are **historical**; the scratch DB was wiped during
  this phase and re-seeded. Current scratch state:
  - A — `d8cf2f01-56ae-4c5e-92c4-cbef16544c6b` — "Aurora website launch handoff" — decision `ready`
  - B — `fb142c67-1f64-4c3a-890e-dd2d8abd9097` — "Solstice campaign agency handoff" — `ready`
  - C — `9139c511-6ab1-4831-befa-fa7c905480aa` — "Atlas rollout financial handoff" — `needs_review` (by design, see §12)
  - Part B — `d94fec7e-6ffe-4bd9-b6ed-b3923e72511e` — "Aurora Refresh signed agreement" — created keyboard-only this phase, ends `ready`
- Keyboard verification was done by driving **system Chrome** with Playwright,
  moving focus exclusively with `Tab`/`Shift+Tab` and activating with
  `Enter`/`Space` (the single documented exception is the native file chooser,
  §6). Screenshots and machine-readable results live **outside** the repo at
  `%TEMP%\opencode\cast-phase4.1-stabilization\` and are not committed.
- Console errors: **0** across every browser pass.

### Modified files (all under `apps/web/src/screens/`, no others)

| File | Change |
|---|---|
| `Findings.tsx` | Rewritten: real aggregation screen (was a dead-end that listed deliveries) |
| `Reports.tsx` | Rewritten: honest "not available yet" placeholder (was implying reports exist) |
| `Decision.tsx` | Added "State at a glance" summary row + `GroupedReviewItems` partition of review items |
| `DeliveryWorkspace.tsx` | Audit labels completed; destructive delete moved to end of content; requirements empty-state copy corrected |
| `PackageIntelligence.tsx` | Version-intelligence blurb corrected (filename-only; hashes only for duplicates) |

`git diff --stat`: 5 files changed, +275/−78. `apps/server`, `packages/*`,
policy files, tests: **untouched**.

## 2. Issues investigated, and where each landed

Everything the Phase 5 preflight (§3.1–3.3, §5.5) flagged, with its disposition:

| Preflight finding (severity) | Disposition |
|---|---|
| No export/manifest/report capability; `/reports` hardcoded `EmptyState` (**Critical**) | **Deferred to Phase 5 deliberately.** Reports rewritten to an honest placeholder (§5.1). The export system itself is Phase 5 scope and was not begun. |
| `Findings` nav screen dead-end, never aggregates findings (**High**) | **Fixed** (§3) |
| `AUDIT_LABELS` missing Phase 4 audit events `package_analysis_recorded` / `_failed` (**High**) | **Fixed** (§4) |
| `PackageIntelligence` blurb claims hashes outrank filename wording; version rules are filename-only (**Medium**) | **Fixed** — copy corrected to "filename-only; content hashes participate only in duplicate detection" |
| `<main key={pathname}>` in `AppShell.tsx` remounts content on navigation, discarding focus/scroll (**Medium**) | **Deferred, recorded** — shell-level change, needs its own navigation/focus verification cycle; not required by the stabilization fix set (§12) |
| `RequirementsPanel` empty copy implies inspection marks requirements missing; package rules never do (**Medium**) | **Fixed** — copy corrected to state inspection never marks a requirement missing or confirmed on its own |
| Controls/tables at 900 px minimum unverified; possible overflow (**Medium/Low**) | **Verified fixed** — 24 captures across 3 viewports, zero horizontal overflow anywhere, decision panel reflows to single column (§7) |
| "Delete delivery" reachable within 7 tab stops of page entry (**keyboard hazard**) | **Fixed and re-verified** — delete moved to the end of the workspace behind `border-t`; not in the first 14 tab stops (§5.3, §6) |
| Mouse-free triage not explicitly verified (**a11y**) | **Fixed and verified** — Part A and Part B end-to-end keyboard triage (§6) |
| Decision review items hard to scan in a dense delivery (**readability**) | **Fixed** — "State at a glance" + grouped review items, nothing hidden (§5.2, §9) |
| Release-state prominence, package-evidence plain-English summaries, empty states (**readability**) | **Partially fixed** — verdict now leads the decision panel with a counts row; evidence text already carries rule-authored explanations; full visual redesign deferred (§12) |
| Triage decision log announced to screen readers (**unmeasured**) | **Deferred, recorded** — aria-live not added this phase (§12) |
| 900 px nav collapses to a top strip (**Low**) | **Recorded as current design** — works, no overflow; not redesigned (§7) |
| `SEVERITY_CLS` maps Critical/High to the `blocked` chip in the decision panel | **Deliberately unchanged** — changing it alters perceived severity semantics; out of scope for stabilization (§12) |

No finding was deleted, hidden, downgraded, or auto-dismissed by this work.

## 3. Findings-navigation decision (why it was built this way)

The preflight called the Findings screen a dead-end. It was rebuilt as a real,
useful screen using **only existing APIs** — no new endpoints, no mocked data, no
backend changes:

1. `GET /api/deliveries` → all deliveries.
2. `GET /api/deliveries/:id` → findings, files, requirements, audit.
3. `GET /api/deliveries/:id/decision` → the latest persisted decision.

**"Outstanding" is defined by the release engine, not by the browser.** A finding
appears iff the **latest engine evaluation** lists it in `reviewItems` with
`code === "finding_needs_decision"` (`refs.findingIds`). Deliveries that were
never evaluated list *all* persisted findings, clearly labelled "Not evaluated
yet — every persisted finding is listed." Fully triaged-and-evaluated deliveries
drop off the list. Findings are never mutated here — triage remains an explicit,
reasoned action on the delivery workspace.

Semantics deliberately honored:

- **Findings keep `status: "open"` after triage** — triage is append-only
  (a `finding_decision` record), never an edit of the finding itself. The screen
  therefore cannot derive outstanding-ness from `finding.status`; it must read the
  latest decision. This is the honest source of truth and is what the screen does.
- **Deliveries are not filtered by `state`** — the server never transitions
  `state` out of `draft`; filtering would silently hide every delivery.
- **Package findings are ordinary findings** (`fileId: null`) and are shown with
  `package` as their location, matching the workspace's PACKAGE INTELLIGENCE panel.

### Honest limitations of this implementation (accepted, recorded)

- The screen makes **N+1 API calls** (one per delivery + decision). Fine at
  current scale; if deliveries grow large this needs a server-side aggregate —
  deliberately not added here (no backend changes were permitted this phase).
- A delivery whose decision is **stale** (files/requirements/triage changed after
  evaluation) still shows the stale evaluation's outstanding set until re-evaluation.
  The workspace shows the stale banner; the Findings screen does not yet surface
  staleness. Noted in §12.
- Awaiting-evaluation deliveries list everything; only after the first evaluation
  does the list narrow to engine-flagged items.

## 4. Audit labels corrected

`AUDIT_LABELS` in `DeliveryWorkspace.tsx` previously fell back to raw snake_case
for the Phase 4 events. It now covers every action the codebase emits:

Added: `package_analysis_recorded` → "Package analysis run completed";
`package_analysis_failed` → "Package analysis failed to complete";
`scan_queued` → "Inspection queued"; `scan_started` → "Inspection started";
`scan_completed` → "Inspection completed"; `scan_completed_incomplete` →
"Inspection completed with gaps"; `scan_failed` → "Inspection failed".

Pre-existing labels retained (e.g. `delivery_created`, `file_imported`,
`requirement_matched`, `finding_decision_recorded`,
`release_decision_recorded/invalidated`). Result, verified from a live capture of
Scenario C's trail (`vp1440x1000_C_audit_panel.png`, 19 events): every visible
entry renders human-readable, including "Package analysis run completed",
"Inspection completed with gaps", "Requirement verified" and "Release decision
recorded". No raw action strings remain unmapped.

## 5. Dense decision UI and the Reports placeholder

### 5.1 Reports — honest placeholder, export stays Phase 5

`Reports.tsx` previously showed an `EmptyState` that read as if reports are
generated after inspection — an implication of capability that does not exist
(the preflight's Critical #1). It now states plainly: nothing is available yet,
no report generation exists, the per-delivery record lives on the workspace; it
links to `/deliveries` and fabricates **no** records, downloads, or history.
The nav entry stays so the route is not a dead end. The real export/manifest/
printable record is Phase 5 (preflight §8, §10) and was not begun.

### 5.2 Decision panel — "State at a glance" + grouped review items

Scenario C (a realistically dense delivery: 18 review items) made the
`ReleaseDecisionPanel` walls of text. Two changes, presentation-only, in
`Decision.tsx`:

1. **State at a glance** — one compact row under the verdict:
   `N blocking condition(s) · N review item(s) · N not verified · N accepted exception(s)`.
2. **GroupedReviewItems** — `reviewItems` are partitioned (each item rendered
   exactly once, engine order preserved) into:
   *Findings needing your decision* (`finding_*`), *Inspection gaps needing your
   decision* (`coverage_incomplete`, `incomplete_security_coverage`, `run_failed`,
   `empty_delivery`), *Requirements needing your decision* (`mandatory_*`), and
   *Other items needing your decision* (anything else). Groups render only when
   non-empty, with counts.

**Nothing was hidden, collapsed-by-default, downgraded or auto-dismissed.** Every
review item is still rendered in full. The stale-decision banner, evaluation
button disabled while an inspection runs, append-only history and
freshness-on-refresh behavior are unchanged.

### 5.3 Destructive action moved out of the tab path

"Delete delivery" (and its confirm "Delete permanently") previously sat early in
the workspace tab order (preflight: reachable within 7 stops). It now sits at the
**end** of the workspace, after `ReleaseDecisionPanel`, behind a separator, right
aligned. The confirm strip still moves focus to "Delete permanently" and the
`Escape`/Keep path is unchanged; the control is simply never an early tab stop.

## 6. Accessibility and keyboard verification

Method: Playwright driving system Chrome, `Tab`/`Shift+Tab` for focus movement,
`Enter`/`Space` to activate, typing for text; **no mouse clicks** anywhere in the
flows. Results machine-readable in `keyboard-partA.json` / `keyboard-partB.json`.

### Part A — keyboard-only triage of a real package finding (Scenario C)

- Skip link is the first tab stop; the first 14 stops are nav + brief/requirement
  controls; **"Delete delivery" is not among them**
  (`destructiveButtonEarlyTabIndex = -1`).
- 23 `Tab`s from document start to the package finding's `Triage…` button.
- `Enter` → `Dismiss` in 2 tabs → reason textarea in 2 → `Enter` on "Record
  dismissal" in 1.
- Decision persisted and **visible** in the triage log; **audit trail shows
  "Finding triage recorded"**; stale-decision badge appears on the panel.
- 18 tabs to "Re-evaluate delivery"; after re-evaluation C is still
  `needs_review` with 18 review items — the triaged finding
  (`package.financial.total_conflict`) is **gone** from the engine's list
  (17 finding items + `incomplete_security_coverage` remain). C remains
  `needs_review` **by design**: the encrypted PDF's `pdf.parse` is UNSUPPORTED,
  and `incomplete_security_coverage` can never be triaged away.
- Console errors: none.

### Part B — keyboard-only delivery from nothing to READY

A synthetic single-file package (`signed-agreement.docx`, built with
`@cast/synth`, contains one deliberate restricted-term hit, "Globex", as a
historical recital) was created and driven end-to-end:

`/deliveries/new` (name, recipient, brief, restricted terms, notes typed) →
**Create** → import → add requirement "Signed agreement" → **Suggest matches** →
**Confirm** (matched to `signed-agreement.docx`) → **Inspect delivery** (run
`COMPLETED`, 6 findings, package analysis `complete: true`) → **Evaluate** →
`NEEDS REVIEW` (6 `finding_needs_decision`) → each finding triaged with a typed,
per-rule reason (24/20/1/1/1/1 tabs to each Triage button; 2/2/1 thereafter per
finding) → **Re-evaluate** → **READY TO RELEASE** (policy v1.0.0, run #1,
0 review items, 0 blocking conditions; decision history `needs_review → ready`).

Verified via the API, not just the DOM: `GET decision` = `ready`,
`GET decision-history` = `[needs_review, ready]`. Audit trail includes "Finding
triage recorded"; stale badge appeared post-triage before re-evaluation.
Console errors: none.

**One documented exception:** the native file chooser cannot be opened/driven by
a keyboard, so file import used Playwright `setInputFiles` — the standard
keyboard-equivalent test hook. Everything else was Tab + type.

## 7. Responsive viewport results (incl. the 900 px minimum)

Three viewports were captured for 8 key screens each: **1440×1000**,
**1280×900**, **900×1000** (documented minimum) — 24 full-page captures plus
viewport-level error summaries, all in `%TEMP%\opencode\cast-phase4.1-stabilization\screens\`
(`capture.json`). Every capture: HTTP 200, **`horizontalOverflow: false`**, 0 console
errors, 0 page errors, 0 failed requests.

At **900 px** specifically: the nav collapses to a top strip (pre-existing Low
finding, recorded, not redesigned), panels reflow to single column, the decision
panel stacks cleanly, file/audit tables scroll inside their own `table-scroll`
containers instead of the page, and the relocated Delete row remains reachable at
the end of the workspace. The dense Scenario C decision panel and the audit
trail were additionally captured in close-up at all three viewports
(`vp*_C_decision_panel.png`, `vp*_C_audit_panel.png`, `vp*_C_delete_end.png`).

Timing note for anyone comparing counts: the viewport captures were taken at
10:55–10:56 UTC, **before** the Part A keyboard triage was recorded (10:56:49Z).
They show Scenario C with 18 outstanding findings and a 19-event audit trail.
The live C delivery now shows 17 outstanding (the triaged
`package.financial.total_conflict` no longer engine-flagged) and a longer trail.
The screenshots are correct records of their moment; the live system is the
source of truth.

## 8. Test, typecheck and build results

Executed on the final tree (after all source edits):

- `bun run typecheck` — strict `tsc --noEmit` across all **9 workspaces**, exit 0
  (`@cast/shared`, `@cast/core`, `@cast/inspectors`, `@cast/archive`,
  `@cast/release-engine`, `@cast/intelligence`, `@cast/synth`, `cast-server`, `cast-web`).
- `bun test` — **573 pass / 0 fail**, 1971 expect() calls, 34 files (12.82 s).
- `bun run build` — web: ✓ built in 4.47 s (`index-*.js` 398.80 kB, 116.85 kB gzip;
  `index-*.css` 33.17 kB, 11.07 kB gzip); `cast-server` exit 0.

No suite was skipped, weakened, or modified.

## 9. Screenshots

`%TEMP%\opencode\cast-phase4.1-stabilization\screens\` — **not committed** (outside the repo by design; nothing under `%TEMP%` belongs in this phase's history):

- `vp1440x1000_*`, `vp1280x900_*`, `vp900min_*` (24 captures + `capture.json`) —
  overview, deliveries, findings (live screen), reports, create, workspaces A/B/C.
- `vp*_C_decision_panel.png`, `vp*_C_audit_panel.png`, `vp*_C_delete_end.png` —
  dense-panel close-ups per viewport.
- `kb_A_*.png`, `keyboard-partA.json` — Part A keyboard triage evidence.
- `kb_B_01..09_*.png`, `keyboard-partB.json` — Part B full keyboard pipeline.

Phase 2/4/5 preflight screenshots under `%TEMP%\opencode\cast-phase*` and
`docs/verification-phase2/` were **not** touched or overwritten.

## 10. Working-tree and scratch-data disclosure

- Branch `phase4-product-stabilization`, HEAD `05e9429`, **no commits made**.
  `git status --short`: `M` the five screens listed in §1, `M` nothing else;
  `?? docs/PHASE5-PREFLIGHT.md` and `?? docs/verification-phase2/` preserved
  untouched; `?? docs/PHASE4.1-STABILIZATION.md` (this record).
- The `%TEMP%\opencode\cast-phase5-preflight\data` scratch DB was **wiped twice
  during this phase** (once when a seeded `cast.db` was found empty and the
  preflight builder returned 0 rows; once after an over-eager clean of a
  half-finished Part B delivery). After each wipe the three scenarios were
  re-seeded through the real API. The accident also produced two earlier
  deliveries (including one whose triage was then abandoned); those were deleted.
  One earlier pre-wipe keyboard run had appended **duplicate triage records** to
  the old C delivery — gone with the wipe. The live C delivery has **exactly one**
  dismissal (`package.financial.total_conflict`, decided 2026-11-18T10:56:49Z,
  actor `user`), verified via `GET /api/deliveries/:id/findings/decisions`
  (single record) after the fact.
- Part B created and left in the scratch DB: delivery `d94fec7e-…` (ends
  `ready`). A/B/C screenshots in this phase's folder reflect the capture moment
  (see §7 timing note); the live system is authoritative.
- One intermediate screenshot (`kb_B_08_finding_triaged.png`, from an aborted
  first Part B run against the deleted delivery) was removed to avoid confusion;
  the final Part B evidence set is `kb_B_01…09` + `keyboard-partB.json`.

## 11. Release policy and inspection semantics — explicitly unchanged

**Release policy v1.0.0 was not modified, reinterpreted, or bypassed.** Neither
was anything about how inspection findings are produced:

- `packages/release-engine/**` — untouched. Policy precedence, blocking vs
  review classification, fingerprint computation, `READY` evaluation, hard-block
  handling, critical-severity blocking, exception rules (`exceptionApprovableRules`) —
  all as shipped in Phase 4. No rule, severity, or threshold was changed.
- `packages/inspectors/**`, `packages/intelligence/**`, `packages/shared/**`,
  `packages/core/**` — untouched. Deterministic inspection and package analysis
  semantics (including the documented limitation that single-line PDFs hide
  labels from line-anchored package rules) are unchanged.
- Decision-panel changes are **presentation only**: a counts row and a visual
  partition of `reviewItems`. The stale-decision mechanism, evaluation gating on
  scan settlement, append-only history and freshness tracking are unchanged.
- `SEVERITY_CLS` (Critical/High → `blocked` chip) was deliberately left alone —
  changing the mapping would alter how severity is perceived and was out of scope.
- No findings were removed, hidden, re-severitized, auto-dismissed or
  auto-accepted anywhere. Scenario C's findings and its encrypted-PDF limitation
  remain fully visible and will keep C at `needs_review` by design.
- The engine-flagged definition used by the Findings screen reads the engine's
  persisted verdict; the browser does not second-guess it.
- No mocked data, no fake exports, no placeholder capability claims were added;
  the Reports screen says the opposite of that.
- Phase 5 was **not** begun. No export/manifest/report code exists.

## 12. Known limitations and explicit non-goals

1. **C will never reach READY** with current rules: `pdf.encryption.password_protected`
   leaves 9 `pdf.*` capabilities UNSUPPORTED and the engine's
   `incomplete_security_coverage` review item can only be cleared by real
   inspection of an inspectable file — not by triage, and never by the browser.
2. **Findings screen is N+1** and snapshot-based; it does not show stale-ness of
   the underlying decision (the workspace shows the stale banner). A server-side
   aggregate + freshness surface is Phase 5-adjacent work, not done here.
3. **`<main key={pathname}>` in `AppShell.tsx` still remounts content** on every
   navigation, resetting focus and scroll. Recorded from the preflight (§3.1);
   deliberately not fixed in this phase — it changes navigation behavior and
   deserves its own verification cycle. Keyboard entry remains the skip link, so
   flows are usable, but focus is lost across SPA navigation.
4. **Triage decision log has no `aria-live` announcement**; screen-reader users
   get the audit trail and the inline "Dismissed" state but not a proactive
   announcement. Unmeasured, recorded, not fixed.
5. **Reports screen is a placeholder** — honest, linked, not a capability.
6. **Export/manifest/printable report (preflight Critical #1)** — not built;
   Phase 5.
7. **900 px is a floor, not a design target**: the nav becomes a top strip and
   wide tables scroll internally; nothing is optimized beyond "usable,
   overflow-free".
8. **Scenario seed parity**: preflight's reported IDs/counts (`ef078610…` etc.)
   describe a scratch DB that no longer exists; this phase's C evidences
   `COMPLETED_WITH_ERRORS` with 18 findings (15 OOXML metadata + the
   file-level `pdf.encryption.password_protected` + package-level
   `financial.total_conflict` and `financial.currency_mismatch`) — the same
   rules, new IDs.
9. **No performance work** was done (N+1 and full-list scans are noted above).
10. The **`needs review` chip** on `restricted.term` in the FindingsPanel
    renders alongside `open` until triage — intended; the chip reflects the
    engine's review flag, not a status change.

---

*Recorded 2026-11-18. All results reproducible: see the commands and JSON
artifacts named in §§1–9. This file is an addition; it waives nothing.*






---

## 13. Re-verification - 2026-12-09

Sections 1-12 above are the **historical** record from the 2026-11-18 session and
are unchanged. This section records what was independently re-run on
**2026-12-09**, what it found, and the fixes made. HEAD is still `05e9429`; no
commits or pushes.

### 13.1 Method

Real API (`apps/server`, 4318) and real web app (Vite, 5183) with a fresh scratch
`CAST_DATA_DIR` under `%TEMP%\opencode\cast-phase4.1-verification\data`. System
Chrome driven by `playwright-core`. Five synthetic deliveries were built with
`@cast/synth` scenarios (`encrypted-gap`, `competing-finals` with a 120+ character
filename, `client-mismatch` left un-evaluated, `consistent`, `large-package`).
The historical Scenario A/B/C builders no longer exist, so these are not the same
datasets as section 1.

Keyboard flows used only `Tab`, `Shift+Tab`, `Enter`, `Space` and typing. No
`.click()`, no programmatic `.focus()`.

### 13.2 Results

| Check | Result |
|---|---|
| Global Findings vs API ground truth (4 deliveries with outstanding findings: 1, 2, 10, 22 findings) | Each delivery's group matched the API count and link target. The delivery with 0 findings was absent. No duplicate groups. |
| Keyboard navigation from Findings into a workspace | Passed (link reached by Tab, Enter landed on the right delivery). |
| Findings empty state (API returns `[]`) | Honest "Nothing awaiting your decision" copy. |
| Findings failed request (`/api/deliveries` aborted) | Error note plus "Couldn't load findings"; 0 groups rendered. |
| Findings loading state (delayed response) | Skeleton shown. |
| Keyboard-only triage (dense delivery) | Reached the finding, expanded it, chose Dismiss, typed a reason, submitted, persisted (API and after reload), release review count 22 -> 21 after keyboard re-evaluate. The submit button is disabled until a reason is typed. |
| Delete control | Last Tab stop on the page (36th on a 3-file delivery, 58th on the 11-file one), after "Re-evaluate delivery". Enter shows the confirmation; Keep cancels; the delivery still existed (HTTP 200). |
| Viewports 1440x1000, 1280x900, 900x1000 x 8 pages (overview, deliveries, findings, reports, 4 workspaces) | `scrollWidth == viewport width` everywhere; no overflowing elements outside table-scroll containers. |
| Console errors, page errors, failed requests, 4xx/5xx API responses | 0 in every viewport pass and in the keyboard run (deliberate route failures excluded). |

### 13.3 Defects found in this session and fixed

All web-only. No server, package, release-engine or policy change.

1. **Focus lost after recording a triage decision.** The form unmounted and focus
   fell to `document.body`; a keyboard user had to Tab from the page top. Fix:
   `Inspection.tsx` `FindingRow` returns focus to that row's toggle button.
2. **No accessible feedback for a recorded decision.** The existing live regions
   were empty. Fix: a per-row `role="status"` (`sr-only`) announces
   "<Kind> decision recorded for <rule>."
3. **Identical accessible names.** Every toggle was "Triage...". Now
   "Triage... <rule>, <file>" (and "Close ..."), still beginning with the visible text.
4. **Recorded triage invisible on a collapsed row.** After a reload nothing on
   the row showed that a decision existed. A chip with the latest decision kind
   now appears.
5. **Focus lost after "Keep" on the delete confirmation.** Focus now returns to
   "Delete delivery" (`DeliveryWorkspace.tsx`).
6. **Global Findings said "Not evaluated yet" when the decision call failed.**
   That was a false statement for evaluated deliveries (reproduced with a
   forced 500). It now says the decision could not be read and that every finding
   is listed unfiltered (`role="alert"`).
7. **Global Findings did not show triage state.** Rows with a recorded triage now
   carry "triage recorded: <kind>" (uses the existing `listFindingDecisions`
   endpoint).

No automated regression test was added: `apps/web` has no component-test harness,
and adding one was out of scope. These fixes are covered only by the browser
runs described here.

### 13.4 Gate results (run after the fixes)

- `bun test`: 573 pass, 0 fail, 1971 expect() calls, 34 files.
- `bun run typecheck`: all 9 workspaces exit 0.
- `bun run build`: exit 0 (web built in 4.10 s).

### 13.5 Screenshots

`%TEMP%\opencode\cast-phase4.1-verification\screens\` (outside the repo, not
committed): `vp{1440,1280,900}_<page>.png` full-page captures, per-viewport
`*_RELEASE_DECISION.png` and `borealis_FILES/INSPECTION.png` close-ups,
`kb_*.png` keyboard captures, `findings_*` state captures. JSON results sit in the
parent directory.

I visually inspected: 900px Findings page, 900px Atlas release-decision panel,
900px Ember audit trail, and a 900px full-page capture of the long-filename
delivery (too tall to read in detail). I did **not** visually inspect every 1440
and 1280 capture; those were checked by the overflow measurements above.

### 13.6 Outstanding limitations (observed, not fixed)

- **Dense decision rows are still hard to tell apart.** The grouping helps by
  kind, but the 21 review items in a dense delivery remain 21 near-identical rows
  that show a finding UUID and the engine's message, not the file name, and they
  are not ordered by severity. Fixing it needs the findings joined into the
  decision panel; not done.
- "Not verified" lines repeat their reason text twice (pre-existing).
- On opening the delete confirmation, focus lands on "Delete permanently". It
  still needs a second action, but Enter-Enter deletes. Left as is.
- Long filenames are truncated with an ellipsis in the files and inspection
  tables; the server also shortened the 135-character test name to 120 characters.
  Not checked: whether the full name is reachable on hover or by assistive tech.
- The nav at 900px is still a left sidebar, not the "top strip" section 7
  describes; the earlier text appears to be inaccurate.
- Deferred and still untouched: shell remount on navigation, `aria-live` for the
  triage log beyond the per-row status, full visual redesign.
- Doc section 6 says Delete is not among the first 14 stops; re-measured: it is
  the last stop.


---

## 14. Finalization - 2026-12-09 (decision clarity, delete keyboard safety, visual review)

Sections 1-12 are the 2026-11-18 record. Section 13 is the first 2026-12-09
re-verification. This section covers the finalization pass done later the same
day. Everything below was run in this pass unless it says "previous".
HEAD is still `05e9429`; no commits, pushes, branch changes, resets or stashes.
No backend, package, release-engine or policy v1.0.0 file was touched, and no
test file was added or changed.

### 14.1 Dense release decision (web only)

Files: `apps/web/src/screens/Decision.tsx`, `DeliveryWorkspace.tsx` (passes
`findings` and `files` to the panel), `Inspection.tsx` (adds `id="finding-<id>"`
to each finding row).

How a decision row is joined to data, using the existing workspace bundle and
`GET /findings/decisions`; no new endpoint:

- The engine's review item carries `refs.findingIds`. The panel looks that id up
  in the delivery's persisted findings.
- Files: the finding's own `fileId`, plus every `fileId` in its evidence. This is
  how a package-level finding (`fileId: null`) lists all its participating files.
  Ids missing from the file list are counted as "+N not in the current file list".
  Names are never invented.
- Status: a row is "unresolved" unless a triage record exists for that finding,
  in which case it reads "decided: <kind> - re-evaluate to apply". The engine's own
  list is unchanged; this label only reflects recorded triage that the current
  decision has not yet absorbed.
- A reason with no matching persisted finding renders as "unmapped", with the
  engine's original message and the stable id, and is not dropped.
- Each row shows severity, rule id, the finding title, file name(s), the finding's
  explanation and limitation, and `reason.code - finding <first 8 of id>` as the
  secondary reference. "Go to finding" moves focus to that finding's own row in
  the workspace, where its evidence and triage controls live.

Ordering: grouped under headers "high / medium / low ... - N (x unresolved,
y decided)" in `SEVERITY_ORDER`; inside a severity, unresolved before decided,
then rule id, file names, finding id. Groups are always expanded. Blocking
conditions that reference findings use the same row. Non-finding review items
(coverage, requirements) keep their previous rendering.

Unchanged: severities, triage semantics, fingerprints, engine output, READY logic.

### 14.2 Delete confirmation (web only)

`DeliveryWorkspace.tsx`, `Deliveries.tsx`, `AppShell.tsx` (`PageHeader` h1 now
`tabIndex={-1}`). The existing inline confirmation row was kept (there is no
dialog component in the app and none was added); it now has
`role="alertdialog"` with an accessible name and description.

- Opening moves focus to "Keep delivery", not to the destructive button.
- Enter there closes the confirmation and returns focus to the trigger.
- Escape closes it and returns focus to the trigger.
- "Delete permanently" is the next Tab stop and is named with the delivery name;
  the trigger is named "Delete delivery: <name>".
- After a real deletion the app navigates to `/deliveries` and focuses its heading.

### 14.3 Defects found during this pass and fixed

1. At 900px the page scrolled sideways (`scrollWidth` 1050) when a finding named
   a file with a ~110-character unbroken name. The cause was unbreakable text in
   the existing evidence cards and explanation text of `FindingRow`, and in the
   new decision rows. Fixed with `overflow-wrap: anywhere`. After the fix, page
   `scrollWidth` equals the viewport (900) at 900px.

### 14.4 Verification (fresh scratch data, real API, system Chrome)

Data: `<HOME>\.kiro\crew\scratch\phase4.1-finalization\data`. One
dense delivery of 13 files built from the existing `@cast/synth` scenarios
(client mismatch, encrypted PDF, consistent, conflicting dates, duplicate
content, unexpected file), 26 findings: 2 high, 12 medium, 12 low, plus one
coverage item, so 27 review items. Five findings were triaged through the API to
produce "decided" rows (2 dismissed, 1 resolved, 2 accepted risk).

| Check | Result |
|---|---|
| All items remain | 27 review items in the API; 26 finding rows plus 1 coverage item in the page, at 1440, 1280 and 900. |
| Mapping | 26 of 26 rows matched the API on finding id, severity, title, every participating file name, and triage state. 0 problems. |
| Multi-file package findings | Rows list all participating files (for example the client conflict names 9 files; deadline, total and email conflicts list 2). |
| Ordering | Sequence was `high high* medium x10 medium* medium* low x10 low* low*` (`*` = decided), as specified. |
| Persistence | Triage state matched the API on every fresh page load (three loads across a server restart). |
| Keyboard to evidence | 67 Tabs to the first "Go to finding"; Enter landed on that finding's toggle inside its row; Enter expanded it and showed two evidence cards and the triage buttons. |
| Release state | Keyboard re-evaluate: `needs_review` stays; review items 27 -> 22; blocking 0; policy 1.0.0; stale banner gone. The remaining status comes from `incomplete_security_coverage` (the encrypted PDF), unchanged. |
| Delete, keyboard only | Delete trigger is the last Tab stop (93-94 Tabs on the dense page). Enter opens with focus on "Keep delivery"; Enter closes and focus returns to the trigger; Escape closes with focus on the trigger; Tab goes to "Delete permanently"; Shift+Tab returns to Keep; at 1440, 900 and 1280. Delivery still existed (HTTP 200) after every cancel. |
| Real deletion | On a disposable delivery: Tab to the destructive button, Enter, URL `/deliveries`, focus on the "Deliveries" heading, API returned 404 for the deleted id. |
| Errors | 0 console errors, 0 page errors, 0 failed requests, 0 4xx/5xx API responses across all runs. |

Not done in this pass (stated, not hidden): no automated regression tests for the
new rows (the web app has no component-test harness); the checks above are
real-browser runs.

### 14.5 Visual review

New captures: `<HOME>\.kiro\crew\scratch\phase4.1-finalization\screens\`
(`vp{1440,1280,900}_dense_RELEASE_DECISION.png`, `*_dense_workspace_FULL.png`,
`vp*_delete_dialog_*.png`, `vp1440_goto_finding_expanded.png`,
`vp1440_after_reeval_top.png`, `vp1280_after_delete_list.png`).
Earlier captures remain in `...\scratch\254d79f4\opencode\cast-phase4.1-verification\screens\`
and were not overwritten.

I looked at the actual images for: the dense release decision at 1440 and at 900
and at 1280 (all downscaled because the panel is 5,800-6,500 px tall; hierarchy,
chips, file lines and group headers were legible, finer text less so); the
"Go to finding" expanded view at 1440 (two evidence cards side by side, long
filename wrapping inside the explanation, visible focus ring on the Close button);
the delete confirmation at 900 with focus on "Delete permanently" (two-line
layout, visible focus ring, no clipping); the Global Findings page at 1440 (right-
aligned file names, "triage recorded: accepted risk" chip); and the files table at
1280 with a 120-character filename.

Not viewed: the 1280 Global Findings capture and the 1440 and 1280 full-page
workspace captures of the dense delivery. They were covered by overflow
measurements only.

Visual observations: the repeated "unresolved" chip on every row is noisy at 27
rows; the long filename in the files table pushes the format, size, hash and
actions columns off to the right, so they are reached by scrolling the table
(inside its panel; the page does not scroll). Neither was changed.

### 14.6 Gates after the final change

- `bun test`: 573 pass, 0 fail, 1971 expect() calls, 34 files.
- `bun run typecheck`: all 9 workspaces exit 0.
- `bun run build`: exit 0 (web built in 4.72 s).

### 14.7 Remaining limitations

- Files table: a very long filename makes the table scroll horizontally.
- The "unresolved" chip repeats on every unresolved row.
- "Not verified" lines still repeat their reason text twice (pre-existing).
- After deletion the destination heading is focused but shows no focus ring
  (`outline-none` on a non-interactive heading).
- Deferred and untouched: shell remount on navigation, extra `aria-live`
  coverage for the triage log, a full visual redesign.
