# CAST - Final acceptance, round 2

Re-judged at HEAD `557910a` (branch `phase4-product-stabilization`, 30 commits, 2026-12-10) by a judge who wrote none of the code or earlier reviews. Nothing pushed, no source or policy v1.0.0 changed. Strict reading: "met" needs evidence in a file or in this run.

**Verdict: not finished. 13 met, 6 partly, 1 not met.** Round 1 ([FINAL-ACCEPTANCE.md](FINAL-ACCEPTANCE.md), at `2c549f1`) had 14 / 5 / 1. Item 14 dropped from met to partly. Item 20 is still not met: `HANDOFF.md` was refreshed only to `3123ab4` and is now stale.

The bar is **not** met where it needs real-document accuracy, non-Chrome browsers or a screen reader. None of those exist (items 2, 3, 11, 12).

## 1. Gate run (this review, one command at a time)

| Command | Result |
|---|---|
| `bun test` | 731 pass, 0 fail, 10182 `expect()` calls, 51 files (26.71 s) |
| `bun run typecheck` | 10 workspaces `Exited with code 0`; exit 0 |
| `bun run build` | all workspaces exit 0; `index-CBcgGC2_.js` 423.04 kB (same hash as round 1); `cast-web built in 3.30s`; exit 0 |
| `git status --short` | only `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/` untracked (left on purpose) |

Scratch files: none created by this run (output was piped, not saved).

## 2. HANDOFF.md against git log and real numbers

| Statement in `HANDOFF.md` | Real value at `557910a` | Match |
|---|---|---|
| Written against HEAD `3123ab4`, 25 commits | HEAD `557910a`, 30 commits. `bd6cd5a` is the refresh itself; 4 more commits follow it | No (stale) |
| "Product code is unchanged since `f7fd075`" (line 3) | `git diff --stat f7fd075 HEAD -- apps packages` lists 4 files: `repository.ts`, `routes.ts`, `export.test.ts`, new `deletion-record.test.ts` (commit `ccd586b`, D37) | **No (false)** |
| `bun test` 724 tests, 50 files; 10153 expects | 731 / 51 files / 10182 | No |
| typecheck 10 workspaces; build exit 0 | same | Yes |
| F4: "writes no record of the deletion" (sections 5, 6) | D37 / `ccd586b` adds a `deletion_records` tombstone with update and delete triggers (`repository.ts:445-456`, `:945`) and `GET /api/deletions` | No (stale) |
| Owner decisions 3 (bulk triage) and 5 (unsigned) are open | `PRODUCT-DECISIONS.md` PD1 and PD2 record them as deliberate non-features | Stale |
| Owner decision 1 (G2, TXT/CSV/ZIP) | `DESIGN-TEXT-CSV-ZIP.md` and PD3 exist; still a proposal, nothing built | Stale |
| Package-intelligence "never measured on real documents" (section 5, 6.4) | `docs/eval/REAL-DOCUMENT-EVALUATION.md` now measures it in a small run and finds four defects | Stale |
| Milestone table ends at `3123ab4` | Missing `bd6cd5a`, `ccd586b`, `7423a31`, `54072f1`, `557910a` | No |
| Section 9: `PHASE5-VERIFICATION.md` section 7 still stale | Still true (section 7 still says "Known gap: delivery deletion leaves child rows") | Yes |

`HANDOFF.md` does not mention D37, the evaluation, the design proposal or `PRODUCT-DECISIONS.md` at all (grep for `D37`, `tombstone`, `557910a`, `731` finds nothing). The statements that survive are correct, but the file misstates the current state of the repo.

## 3. Work checked since round 1

**Deletion tombstone (D37, `ccd586b`).** Verified in code and tests. `deleteDelivery(id, {actor, reason})` writes one `deletion_records` row in the purge transaction (delivery id, time, actor max 120, reason max 500; no names or content). Triggers abort UPDATE and DELETE. `deletion-record.test.ts` (127 lines) is inside the 731 passing tests. `DECISIONS.md` D37, `SECURITY.md` and `BACKUP-RECOVERY.md` were updated. Limits stated in `PRODUCT-DECISIONS.md` PD4: raw database access can drop the triggers; the row is unsigned. I did not run an old-database upgrade by hand ("older databases open unchanged" is the author's claim, not re-tested here).

**Real-document evaluation (`docs/eval/`, `54072f1`).** 30 public real files (PDF 8, DOCX 13, XLSX 6, PPTX 3), 33 packages, determinism 33 of 33, 0 extraction failures on real files. It states itself that it is "not an accuracy measurement" and gives no overall figure. Real positives exist for none of checks 5, 6, 7, 8, 10, 11, 12, 13; those pass only on files the evaluator edited. Findings:

- DEF-1: Office `Company` property is never read from real files (`packages/inspectors/src/text.ts:598` matches the lower-case name `company`; the element local name is `Company`; `firstTextByLocalName` compares exactly). I confirmed the code path. The documented company-property source (rules section 6.3) does not work.
- DEF-2: single-word client labels match prose, giving a **High** `identity.client_conflict` and a `recipient_mismatch` false positive on real IRS forms.
- DEF-3: `email_conflict` fires inside one file (design question).
- DEF-4: unmapped-file recall is poor on real abbreviated file names (2 false positives of 11 flagged).
- `brief.unrelated_file` caught 0 of 2 real unrelated files.

None of the defects is fixed, and none is in `HANDOFF.md` section 5. I did not rerun the evaluation (the corpus is outside the repo, in a scratch folder), so its numbers are taken from the document and `results.json`, not re-measured. The author states `EXPECTED.md` was written before the first run (commit `7423a31` before `54072f1`); the commit order matches.

**Design proposal (`DESIGN-TEXT-CSV-ZIP.md`, 560 lines).** Marked PROPOSAL; nothing implemented. It does not change item 2: TXT, CSV and ZIP are still `NOT_SCANNED` and a delivery with one cannot be READY.

**Product decisions (`PRODUCT-DECISIONS.md`).** PD1 to PD4 match the code lines I checked (D37 tombstone; `NOT_SCANNED` path). They turn "open gaps" into "owner decisions", which affects wording, not capability.

## 4. Definition of Done, 20 items

| # | Item | Verdict | Evidence |
|---|---|---|---|
| 1 | Core workflow works end to end | Met | Round 1 Chrome journeys (10 steps, 0 fail) and `PHASE5-VERIFICATION.md`; 731 tests pass at HEAD. Journeys not re-run at HEAD; `ccd586b` changed the delete route and no browser run covers it. |
| 2 | File inspection reliable and honest about limits | Partly | Honest about limits (`NOT_SCANNED`, `HANDOFF.md` section 5). Reliability on real files not measured for PDF, Office and image inspectors; the eval covers only text extraction for package checks. TXT, CSV, ZIP are still not inspected (design only). |
| 3 | Package intelligence useful and evidence-backed | Partly | Evidence-backed on synthetic and derived files. On real files: 0 of 8 label-based checks have a real positive; DEF-1 (company never read), DEF-2 (High-severity false positive on real forms), `unrelated_file` 0 of 2. Accuracy is not shown. Close to not met if "useful on real documents" is read strictly. |
| 4 | Release decisions deterministic and auditable | Met | `RELEASE_POLICY.md`, `PHASE3-VERIFICATION.md`; append-only decisions; determinism 33 of 33 in the eval. |
| 5 | Operator can understand and act on findings | Met | `FINAL-QA.md`, `POLISH-LOG.md`. Bulk triage is now a recorded decision not to build (PD1). |
| 6 | Trustworthy release record can be exported | Met | `RELEASE_RECORD.md`, `PHASE5-VERIFICATION.md`; unsigned, stated in the record and PD2. |
| 7 | Historical records keep correct provenance | Met | Records immutable and survive delivery delete; deletion now leaves one tombstone (D37, tests pass). Audit rows still go on delete, by decision. |
| 8 | Sensitive information handled deliberately | Met | Masked by default, acknowledgement for full records, `SECURITY.md`. Masked records still hold file names and typed text (stated). |
| 9 | Correct behavior after restart | Met | Integrity check on open, schema version (now 2), `BACKUP-RECOVERY.md`. Restart and old-database upgrade not re-run in this review. |
| 10 | Tests, typechecks, production build pass | Met | Section 1: 731 pass, 0 fail; typecheck exit 0; build exit 0. |
| 11 | Real-browser verification passes | Partly | Chrome headless on Windows only, at `f7fd075`. No Firefox, Safari or mobile. Not re-run at HEAD. |
| 12 | Accessibility and responsive reviews complete | Partly | `A11Y-REVIEW.md`: axe 0 violations on 8 routes, taken before later web edits. **No screen reader run.** Touch targets unfixed; reduced motion and 200 percent zoom untested. |
| 13 | Security review documented | Met | `SECURITY-REVIEW.md`, `SECURITY.md`; F4 now closed by D37. F11, F12 open by decision. No certification claimed. |
| 14 | Product documentation complete | Partly | README, ARCHITECTURE, DEVELOPMENT, RELEASE_RECORD, DECISIONS (D37) and PRODUCT-DECISIONS are present and mostly current. `HANDOFF.md` and `PHASE5-VERIFICATION.md` section 7 are stale (section 2 above). Dropped from met in round 1. |
| 15 | Final UI polish complete | Met | `POLISH-LOG.md` D1-D9. Deferred items listed there. |
| 16 | Product demonstration created and reviewed | Met | `demo/cast-demo.mp4`, `demo/README.md`, round 1 review. Cosmetic defects only. Not re-reviewed. |
| 17 | Git has coherent milestone commits | Met | 30 commits; last five are docs, eval, design and one product commit (`ccd586b`) with its own test file. Nothing pushed. The `HANDOFF.md` milestone table does not list the last five. |
| 18 | No unexplained uncommitted changes | Met | Only `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/` untracked, left on purpose. |
| 19 | All known limitations documented | Partly | Limits list exists but is behind: DEF-1 to DEF-4 and the 0-of-2 `unrelated_file` result are only in `docs/eval/`; `HANDOFF.md` still says F4 leaves no deletion record. Untested items (symlinks, dependency CVEs, DNS rebinding, Linux, macOS) are listed, not resolved. |
| 20 | Final handoff explains run, test and use | **Not met** | Run, test, back-up and use steps are present and correct. But the file states HEAD `3123ab4` with 25 commits, test counts 724 / 50, and "product code unchanged since `f7fd075`", which is false after `ccd586b`. It omits D37, the evaluation, the design proposal and PD1-PD4, and calls F4 and the evaluation gap open. A new owner would be misled on current state. |

**Count: met 13** (1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16, 17, 18), **partly 6** (2, 3, 11, 12, 14, 19), **not met 1** (20).

## 5. What blocks "finished"

1. Refresh `HANDOFF.md` to HEAD: commit count, 731 / 51 / 10182, the D37 change (product code did change), F4 closed, PD1-PD4, the eval and design docs, the milestone table, and the four evaluation defects. Fix `PHASE5-VERIFICATION.md` section 7. This alone moves items 14, 19 and 20 forward.
2. Real-document accuracy (items 2, 3): needs a labelled real sample from the owner. The eval shows four open defects (DEF-1 to DEF-4). DEF-2 gives a High-severity false positive on real forms and DEF-1 disables a documented source. Fixes need owner go-ahead.
3. Non-Chrome browser runs (item 11) and a screen-reader pass (item 12): not done; no tool in this run can supply them.
4. Chrome journeys and axe re-run at HEAD (items 1, 11, 12): not done here.
5. Owner decisions still open: TXT/CSV/ZIP design approval and the policy question behind READY with uninspected files (G2, PD3); signing (PD2, only if a recipient needs proof of origin).

## 6. Not checked in this review

Browser journeys, axe, an old-database upgrade, the evaluation re-run (corpus is outside the repo), demo video frames, and `SECURITY.md` beyond the lines changed by D37. Risk: items marked "met" for journeys and restart rest on round 1 evidence plus the passing unit tests.
