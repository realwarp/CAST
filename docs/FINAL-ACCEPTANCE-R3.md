# CAST - Final acceptance R3

Date: 2026-12-11. Judge: independent reviewer; wrote none of the code, docs or demo.
Judged HEAD: `75e9778` (branch `phase4-product-stabilization`, 38 commits). The brief named `75e9778`; HEAD had not moved.
Bar: the original 20-point definition of done in `FINAL-ACCEPTANCE.md`. No substitute criteria. R1 was 14/5/1, R2 was 13/6/1; this review re-judged each item from evidence (below), not from those counts.

**Verdict: strict bar NOT passed. 17 MET, 3 PARTLY MET, 0 NOT MET.** The three partial items are disclosed limits. None blocks a responsible submission if the submission claims no accuracy on real documents and no full accessibility conformance (section 4).

## 1. What I ran or read myself at `75e9778`

| Check | Result |
|---|---|
| `bun test` | 740 pass, 0 fail, 10194 `expect()` calls, 52 files, 40 s |
| `bun run typecheck` | exit 0, all workspaces |
| `bun run build` | exit 0; web bundle `index-DG3b5c47.js` 423.27 kB |
| Policy v1.0.0 | `git diff 05e9429 HEAD -- packages/release-engine/src/policy.ts docs/RELEASE_POLICY.md` is empty |
| No push | `git remote -v` and `git config --get-regexp remote` print nothing (no remote exists). `git reflog` has no push entries. Branches: `main`, `phase4-package-intelligence`, `phase4-product-stabilization` |
| Untracked files | only `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/` (after tests and build, `git status --short`) |
| Product code since `6981e0d` | `git diff --stat 6981e0d HEAD -- apps packages` is empty. Docs and demo only after the R6-B run |
| `verify.mjs`, real record | `demo/flute-host/scratch/record.json` (the demo's real exported record): `OK manifest digest c9ea61c2...`, exit 0 |
| `verify.mjs`, tampered | same file with "Contoso Ltd" changed to "Contoso Lt" (my scratch copy): `FAIL Digest mismatch`, exit 1 |
| Ports | nothing listening on 4318 before or after. I started no server |
| Scratch | my temp files and frames deleted |

Disk was not a constraint (about 50 GB free, not 6%).

### Spot-checked claims (HANDOFF / README / SECURITY) against source

1. Loopback-only host: `assertLoopbackHost` in `apps/server/src/config.ts` accepts only 127.0.0.1, localhost, ::1. TRUE.
2. Default max file 64 MB: `DEFAULT_MAX_FILE_MB = 64` (`config.ts`). TRUE.
3. Host/Origin check on every request, 415 for non-JSON: `assertLocalRequest` (`boundary.ts`), 415 in `boundary.ts` and tests. TRUE.
4. 409 `path_exists` on same-path re-upload: `boundary.test.ts`. TRUE.
5. `PDF_INFLATE_CAP_BYTES` 32 MiB: `packages/inspectors/src/pdf.ts:351`. TRUE.
6. `exceptionApprovableRules` is an empty list: `policy.ts:85`. TRUE. Message tells operator to record a "policy-permitted exception": `evaluate.ts:342`. TRUE (the G2 trap described in HANDOFF is real).
7. Append-only triggers on `audit_events`, `release_exports`, `deletion_records`: `repository.ts`. TRUE. HANDOFF says no triggers on `decision_records`, `findings`, `finding_decisions`, `files`: none found. TRUE.
8. `SCHEMA_VERSION` and integrity check on open: `repository.ts` (`SCHEMA_VERSION = 2`, `integrity_check`). TRUE.
9. `GET /api/deletions`: `routes.ts:216`. TRUE.
10. `FRAME_HEADERS` with `frame-ancestors 'none'`: `router.ts`. TRUE.
11. `EXPECTED_MIME` in `DeliveryWorkspace.tsx`; `webkitdirectory` in the same file. TRUE.
12. `scripts/start.mjs` reads `CAST_HOST` and defaults to 127.0.0.1. TRUE.
13. Four-browser journey 14/14 each: I counted `PASS` entries in `docs/verification-r6/results-{chrome,edge,firefox,webkit}.json`: 14 pass, 0 fail each. TRUE as a count of the stored files. I did not re-run the journeys.
14. R6 eval precision/recall only for checks 2, 14, 15 (recall for 1; recall 0/2): `eval/R6-EVAL-REPORT.md` table. TRUE.
15. No screen reader run: `R6-BROWSER-A11Y-VERIFICATION.md` section 8 (NVDA not installed, Narrator not started). TRUE.
16. 38 commits at HEAD (HANDOFF says 37 at `67e3225`, plus the refresh): `git rev-list --count HEAD` = 38. TRUE.

One error found: HANDOFF section 4 says the 413 for oversize uploads is in `multipart.ts`. The 413 is raised in `router.ts:99` (body reader) and via the `payloadTooLarge` helper in `config.ts`. A wrong file pointer, no effect on behaviour. Not worth a failing grade.

### Demo (`demo/cast-demo.mp4`)

ffprobe: 1920x1080, 30 fps, 82.0 s. I extracted frames at 8, 22, 38, 52, 62 and 76 s and viewed 22, 38, 52 and 62. Findings: no hard bottom crop (the page fades out above a caption band); body text legible at 960 px wide preview; captions match the UI (NEEDS REVIEW, 0 blocking, 1 review item; digest `c9ea61c24e09`; "NOT A RELEASE APPROVAL"; masked default). Empty dark space remains below the content in the panel frames. Frames 8 and 76 were extracted but not viewed. I did not watch the video in motion, so caption pace is unchecked. The defects R1 listed (crop, tiny text) are gone.

## 2. The 20 criteria

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Core workflow end to end | MET | R6 journey 14/14 in four engines (result files counted); tests 740 pass. Journeys not re-run by me |
| 2 | Reliable, honest file inspection | PARTLY MET | Honest: `NOT_SCANNED` for types with no inspector; READY blocked (source confirmed). Not reliable across types: only PDF, Office, images inspected; TXT, CSV, ZIP, others are not. Extraction failures 0 of 30 real files, but no recall figure for inspection findings on real files |
| 3 | Useful package intelligence | PARTLY MET | Evidence-backed, cites both values and locators (frame 22). Accuracy known only for checks 2, 14, 15 (precision) and 1 (recall 0/2) on small samples. Checks 5 to 13 have no real positive. Open: DEF-3, DEF-4, D2 |
| 4 | Deterministic, auditable release decisions | MET | Policy v1.0.0 unchanged (empty diff); append-only triggers confirmed in source; three eval runs byte-identical (per report) |
| 5 | Operator can act on findings | MET | Keyboard triage in the journey (2 of 10 by keyboard); decisions need a reason. Limit: no bulk triage by decision PD1 |
| 6 | Trustworthy exportable release record | MET | Re-ran `verify.mjs`: real record exit 0, tampered exit 1. Unsigned: detects accidental change only (disclosed, PD2) |
| 7 | Historical provenance | MET | Records immutable (triggers on `release_exports`); `deletion_records` tombstone kept; records outlive the delivery. Source confirmed |
| 8 | Sensitive information | MET | Masked default seen in frame 52 and 62; full needs acknowledgement per SECURITY.md. Masked records still hold file names and typed text (disclosed) |
| 9 | Restart behaviour | MET | Integrity check and schema version on open (source). R6 journey restart step recorded as identical record bytes. Not re-run by me |
| 10 | Tests, typecheck, build | MET | Run by me: 740/0, exit 0, exit 0 |
| 11 | Real-browser verification | MET | Four engines, 14/14 each, from stored result files. Scope: headless, Windows, synthetic files; WebKit is Playwright's build, not Safari; no mobile or touch. Not re-run by me |
| 12 | Accessibility and responsive reviews | PARTLY MET | axe 0 violations after fixes in four browsers; responsive widths checked. No screen reader run. Reduced motion, 200% zoom, forced colours untested. Touch targets under 24 px and low-contrast input border not fixed. Delete dialog not modal |
| 13 | Security review | MET | `SECURITY-REVIEW.md` plus fixes verified in source (cap, loopback, headers, triggers). Open items F7, F11 documented. No certification claimed |
| 14 | Product documentation | MET | README run/test commands match `package.json` scripts and `scripts/start.mjs`; HANDOFF claims checked above. One wrong file pointer (413) |
| 15 | UI polish | MET | `POLISH-LOG.md` D1-D9; frames show a consistent UI. Phase 4.1 leftovers (long file names scroll, repeated chips) are documented |
| 16 | Demo created and reviewed | MET | 82 s, 1080p, frames viewed (above). Independent review is this one. Disclosed: decision and export made via API, verify scene is a styled panel, synthetic data |
| 17 | Coherent git commits | MET | 38 commits with milestone table; messages match content in `git log`. No remote, nothing pushed |
| 18 | No unexplained uncommitted changes | MET | Only the two preserved untracked paths |
| 19 | Known limitations documented | MET | HANDOFF section 5 and 6, SECURITY Limitations, no-screen-reader and browser scope stated plainly. I found no undisclosed limit during spot checks |
| 20 | Handoff explains run, test, use | MET | HANDOFF sections 1 to 2 give run, test, back up, use; HEAD in the file is `67e3225` with the note that the refresh commit sits on top, which matches `75e9778`. Commands match scripts |

**Count: MET 17 (1, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20). PARTLY MET 3 (2, 3, 12). NOT MET 0.**
R2 comparison: items 11, 14, 19 and 20 moved up. Reasons: four-engine journey result files (11); docs refreshed and checked against code (14, 19, 20). Item 2 and 3 stay partial because real-document accuracy is still unmeasured for most checks. Item 12 stays partial because no screen reader or zoom test exists.

## 3. Limits that apply to this judgement (plain statement)

- **No screen reader was run** by the project or by me. Accessible names and live-region text were read through Playwright by the R6 author, which shows exposed semantics, not speech.
- **Browser scope:** headless desktop Chrome, Edge, Firefox and Playwright WebKit on one Windows host, synthetic files. No Safari, no mobile, no touch, no Linux or macOS.
- **I did not re-run any browser journey.** Playwright and axe are not installed in `docs/verification-r6` (no `node_modules`), and installing them was out of scope. I checked the stored result files and the source, and re-ran `verify.mjs`.
- **Eval limits:** 30 public documents, 27 derived files, 33 packages; briefs, requirements and recipients are invented; derived positives for checks 3 to 13 and 16; no accuracy score. One false positive remains by design (D2).
- **Read but not re-verified line by line:** `README.md`, `SECURITY.md`, `SECURITY-REVIEW.md`, `A11Y-REVIEW.md`, `FINAL-QA.md`, `GAP-ANALYSIS.md`, `PRODUCT-DECISIONS.md`, `SUBMISSION-READINESS.md` and `demo/REVIEW-R2.md` were consulted only through targeted greps and the HANDOFF summary. Sixteen claims were checked against source; the rest of those documents is unchecked.
- Demo not watched in motion; two extracted frames not viewed.
- Restart and deletion behaviour rest on stored R6 evidence; I read the source for triggers, schema version and integrity check but did not restart a server.

## 4. Blocking or not

| # | Gap | Blocks responsible submission? |
|---|---|---|
| 2 | TXT/CSV/ZIP not inspected; no real-file inspection recall | No. Disclosed (HANDOFF 5, 6; README Limits). Such files stay NOT_SCANNED and READY is unreachable, which is safe. A design exists and is not approved |
| 3 | Package-intelligence accuracy unmeasured for most checks | No, if the submission does not claim accuracy. Disclosed (HANDOFF 5, R6-EVAL-REPORT). Needs an owner-supplied labelled sample |
| 12 | No screen reader, zoom, reduced-motion test; small touch targets | No, if the submission does not claim WCAG conformance. Disclosed. A person should walk the four flows once with NVDA or Narrator before any accessibility claim |

Open owner decisions that do not change these verdicts: G2/PD3 (READY with uninspected files), rule (c)/D2.

## 5. Conclusion

At `75e9778` the strict bar (all 20 MET) is **not passed**: 17 met, 3 partly met, 0 not met. Nothing found blocks submission as a disclosed, honest, local-first tool with no accuracy or accessibility-conformance claim.
