# CAST - Final acceptance

Checked at HEAD `2c549f1` (branch `phase4-product-stabilization`, 2026-12-10), by a reviewer who did not make the video or the code. Nothing is pushed. Strict reading: "met" needs evidence in a file or in this run; anything untested or open is "partly" or "not met".

**Verdict: not finished.** 14 met, 5 partly, 1 not met (section 4). The open items are owner decisions and real-document accuracy, not code defects found in this run.

## 1. Gate run (this review, one run each)

`bun test` (last lines):

```
 724 pass
 0 fail
 10153 expect() calls
Ran 724 tests across 50 files. [37.08s]
```

`bun run typecheck`: all 10 workspaces `Exited with code 0` (synth, shared, archive, release-engine, release-record, core, inspectors, cast-web, intelligence, cast-server). Exit 0.

`bun run build`: all workspaces `Exited with code 0`; `cast-web build: ✓ built in 5.71s`; `dist/assets/index-CBcgGC2_.js 423.04 kB`. Exit 0.

The `expect()` count was 10150 in `HANDOFF.md` section 2 and is 10153 now. Tests (724) and files (50) are the same. Not investigated; no failure.

Repo state before the two commits of this review:

- `git status --short`: only `docs/SECURITY.md` modified (this review's fix), plus untracked `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/`. No other untracked file.
- `demo/node_modules` and `demo/flute-host/node_modules` do not exist. `demo/flute-host/scratch/` and `public/` are git-ignored (0.7 MB total with `.cast-data`).
- `.cast-data/` (old data from November) is git-ignored and was not touched.
- Scratch frames for the video review were deleted.

## 2. Demo video review (`demo/cast-demo.mp4`)

70.0 s, 1080p. 14 frames taken at 5 s steps (t = 0, 5, ... 65 s) and looked at. Compared each caption with the UI and with the honesty rules.

| Check | Result |
|---|---|
| No READY claim | Pass. Every state shown is NEEDS REVIEW. READY appears only in the end card: "READY is a snapshot ... never a guarantee". |
| No invented numbers | Pass. "2 deliveries", "1 finding left", "0 blocking, 1 review item", digest `c9ea61c24e09...` all match the UI. The digest on the record page, the record panel and the verify panel is the same value. |
| No overclaim | Pass. Captions say "not an approval", "NOT A RELEASE APPROVAL", "catches accidental change only, not tampering". |
| README discloses API use | Pass. `demo/README.md` "Honest limits": decision and export were made through the HTTP API (`record.mjs`), not clicks. |
| README discloses verify panel | Pass. It says the verify scene is a styled panel holding real captured output, not a live terminal. |
| Data | Synthetic, disclosed on title and end card and in README. |

Defects found (none changes meaning; no re-render done):

1. Hard bottom crop on the Findings, release-state and package-intel scenes. In Findings, the last visible row is cut mid-line ("package.identity.recipient_mismatch" under Harbor Brand Kit).
2. Record-panel scene (about 41 to 49 s): the lower half is an empty dark box.
3. Small UI text (about 12 to 14 px on screen) in the overview and findings scenes. The package-intel caption changes after about 6 s. Two lines of caption in 5 s is fast to read.
4. Verify scene: the panel sits in the upper half and the rest of the frame is empty.
5. Mismatch between sources: the UI line reads "Resolved by user", and the exported record reads "by demo reviewer". Both are real; the video does not explain it. `demo/REVIEW.md` mentions only "user".
6. `demo/REVIEW.md` was written by the same session that made the video. This review is the independent one. It agrees with REVIEW.md on legibility and accuracy.

Not checked: playback in other players, other displays, a second ffprobe of every frame (only 14 sampled).

## 3. `docs/SECURITY.md` section 15

Fixed, each statement checked against source:

- Host/Origin: `apps/server/src/boundary.ts` `assertLocalRequest`, called for every request in `routes.ts` line 622. It is not export-only. Non-JSON bodies get 415 (`config.ts`, `http.test.ts`). Text now says it stops browsers, not a hand-made local client.
- Delete: `deleteDelivery` in `packages/core/src/repository.ts` now deletes the child rows (and audit rows) in one transaction, so the "known gap" paragraph was false. Replaced with what the code does, and what it does not do (no deletion record, no typed confirmation).
- Also fixed a join error where "See `PHASE5-VERIFICATION.md`.- A record is" ran two bullets together.
- Confirmed as already true and left alone: triggers on `release_exports`; no delete route; attachment, nosniff, no-store and CSP headers (`export-routes.ts`); slug of 40 characters; digest recheck with `export_corrupt` 500; 16 MiB and 50-per-delivery limits (`release-export.ts`); `acknowledgeSensitive` required for full records (400); `release_export_created` audit event; downloads not audited; `verify.mjs` path rules, no symlink follow.
- Not re-checked line by line: the rest of the record paragraph (masking allow-list, HTML escaping) and sections 1 to 14. They were not asked for.
- Still stale, outside the two files allowed: `docs/HANDOFF.md` section 7 says section 15 is still wrong (it is now fixed), and `docs/PHASE5-VERIFICATION.md` section 7 describes the delete gap as open.

## 4. Definition of Done (20 items, from the project brief section 13)

| # | Item | Verdict | Evidence |
|---|---|---|---|
| 1 | Core workflow works end to end | Met | Chrome journey, 10 steps, 0 fail (`POLISH-LOG.md`, `FINAL-QA.md`); `PHASE5-VERIFICATION.md`. The journeys were not re-run in this review. |
| 2 | File inspection reliable and honest about limits | Partly | Honest: NOT_SCANNED for unsupported types, limitations in `HANDOFF.md` section 5. Reliability on real files was not measured. Only PDF, Office and images have inspectors. `INSPECTION_RULES.md`, `GAP-ANALYSIS.md` (G2, G11). |
| 3 | Package intelligence gives useful, evidence-backed cross-file analysis | Partly | Evidence-backed: finding cites both values and places (seen in the video, `PHASE4-VERIFICATION.md`). "Useful" and accuracy never measured on real documents; all fixtures are synthetic (`HANDOFF.md` section 6 item 4). |
| 4 | Release decisions deterministic and auditable | Met | `RELEASE_POLICY.md`, `PHASE3-VERIFICATION.md`, append-only decision history and audit trigger (`BACKUP-RECOVERY.md`, D36). |
| 5 | Operator can understand and act on findings | Met | `FINAL-QA.md`, `POLISH-LOG.md` (D1-D9 fixed). Limit: no bulk triage (G4, open owner decision). |
| 6 | Trustworthy release record can be exported | Met | `RELEASE_RECORD.md`, `PHASE5-VERIFICATION.md`, `verify.mjs` exit 0 and the video. Trust limit stated: unsigned, digest detects accidental change only. |
| 7 | Historical records keep correct provenance | Met | Records are immutable and stay after delivery delete; stale-state check (`decision_stale` 409); `PHASE5-VERIFICATION.md` B8, B9. Deleting a delivery erases its audit rows by design (owner decision F4 open). |
| 8 | Sensitive information handled deliberately | Met | Masked by default, full needs acknowledgement, `SECURITY.md` section 15, `PHASE5-VERIFICATION.md` B12. Masked records still hold file names, hashes and typed text (stated). |
| 9 | Correct behavior after restart | Met | Integrity check on open, schema version, `BACKUP-RECOVERY.md`, restart steps in `FINAL-QA.md`. Not re-run in this review. |
| 10 | Tests, typechecks, production build pass | Met | Section 1 above: 724 pass, 0 fail; typecheck exit 0; build exit 0. |
| 11 | Real-browser verification passes | Partly | Chrome headless on Windows passes (`FINAL-QA.md`, `PHASE5-VERIFICATION.md`). No Firefox, Safari or mobile; not re-run at HEAD; some paths untested (`HANDOFF.md` section 5). |
| 12 | Accessibility and responsive reviews complete | Partly | `A11Y-REVIEW.md`: axe 0 violations on 8 routes, responsive checks at 1440, 1280, 900. No screen reader run, small touch targets unfixed, reduced motion and zoom not tested, axe taken before later web edits. |
| 13 | Security review documented | Met | `SECURITY-REVIEW.md`, `SECURITY.md` (section 15 corrected here). Fixes F1, F2, F3, F5 to F10 done. Open: F4, F11, F12 (owner decisions). No certification claimed. |
| 14 | Product documentation complete | Met | `README.md`, `HANDOFF.md`, `ARCHITECTURE.md`, `DEVELOPMENT.md`, `RELEASE_RECORD.md`. Two stale notes remain (section 3 above). |
| 15 | Final UI polish complete | Met | `POLISH-LOG.md` D1-D9. Deferred items are listed there. |
| 16 | Product demonstration created and reviewed | Met | `demo/cast-demo.mp4`, `demo/README.md`, `demo/REVIEW.md`, section 2 above. Cosmetic defects only. |
| 17 | Git has coherent milestone commits | Met | 24 commits; milestone table in `HANDOFF.md` section 3. Nothing pushed. |
| 18 | No unexplained uncommitted changes | Met | Two untracked paths, `docs/PHASE5-PREFLIGHT.md` and `docs/verification-phase2/`, left on purpose by instruction. Nothing else. |
| 19 | All known limitations documented | Partly | `HANDOFF.md` section 5 and `SECURITY.md` Limitations. Gaps: documents that disagree (section 3 above); never-tested items (CVE audit of dependencies, symlinks, DNS rebinding in a browser, Linux and macOS) are listed as untested, not resolved. |
| 20 | Final handoff explains run, test and use | Not met | `HANDOFF.md` sections 1 and 2 do explain run, test and use. Marked not met because it states HEAD `f7fd075`, branch not pushed and no tag, and section 7 is now wrong. It needs a refresh for HEAD `2c549f1`, the demo and this file. |

Count: met 14 (items 1, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18), partly 5 (2, 3, 11, 12, 19), not met 1 (20).

## 5. Open items that block "finished"

1. Real-document accuracy (items 2, 3): needs a labelled real sample, supplied by the owner.
2. Owner decisions pending (`HANDOFF.md` section 6): G2 (READY unreachable with uninspected files), F4 (delete erases the audit trail), G4 (bulk triage), unsigned records.
3. Refresh `HANDOFF.md` (items 19, 20) and `PHASE5-VERIFICATION.md` section 7. Not done here: out of the two files allowed.
4. Chrome journeys and axe not re-run at HEAD `2c549f1`.
