# CAST - Submission readiness

Written 2026-12-11 on branch `phase4-product-stabilization`. HEAD seen when this was written: `1c52c92`
(the last product-code commit is `6981e0d`; `1c52c92` changes only `demo/`). Verify with `git log`.
Release policy version: **1.0.0** (`packages/release-engine/src/policy.ts:23`). It was not changed.

Every number below was measured at `6981e0d`, with the same code present at `1c52c92`. Anything not measured is marked.

## 1. Product overview and audience

CAST checks a project delivery before it goes out. The user creates a delivery, imports the files, lists what the
agreement says must be there, and CAST inspects each file and the package as a whole. It shows findings with evidence.
A person decides on each one. CAST then states a release verdict and can export an inspection record.

- Audience: one person (or a small team sharing one machine) who hands a package of documents to a client and
  must show what was checked. It is a single-user local tool.
- It runs on the user's computer. No account, no cloud, no AI, no outbound network call. The same files give the same findings.
- It is not an approval or certification. A READY verdict means the policy's conditions were met against this run's evidence.

## 2. Main workflow

CREATE -> IMPORT -> INSPECT -> PACKAGE CHECKS -> REVIEW -> VERIFY -> RELEASE RECORD

1. Create a delivery (name, recipient, brief, restricted terms).
2. Import files or a folder (folder structure is kept).
3. Inspect: each PDF, Office (DOCX, XLSX, PPTX) and image file is parsed by a deterministic inspector.
4. Package checks: 16 checks read the delivery as a whole (client names, deadlines, contacts, totals, versions, duplicates, scope).
5. Review: the operator triages each finding one at a time (resolve, dismiss, accept risk) with a reason, and confirms,
   waives or marks requirements.
6. Verify: the release engine gives READY, NEEDS REVIEW or BLOCKED. Any later change makes the decision stale.
7. Export an inspection record (JSON manifest plus HTML), then check it with `verify.mjs`.

## 3. Differentiating capabilities (each with its evidence)

| Capability | Evidence |
|---|---|
| Gaps are never shown as clean. A file CAST cannot fully inspect is listed as a coverage gap, and a gap blocks READY. | `docs/RELEASE_POLICY.md`, `docs/INSPECTION_RULES.md`; `docs/FINAL-QA.md` S3 (bad files end "Inspected with gaps"). |
| 16 package checks across files, each with a stated status (PASSED, FINDINGS, UNSUPPORTED, SKIPPED, FAILED). A check that did not run is never a pass. | `docs/PACKAGE_INTELLIGENCE_RULES.md`; unit tests; `docs/FINAL-QA.md` S4 (client conflict found across two files with both values cited). |
| Deterministic release engine with a versioned policy (1.0.0). No route accepts a verdict from a client. | `docs/RELEASE_POLICY.md`, `docs/SECURITY.md` section 12. |
| Decisions and triage are append-only and audited; a stale decision is never reused. | `docs/SECURITY.md` sections 12 and 15; `docs/BACKUP-RECOVERY.md`. |
| Inspection record with a SHA-256 digest over canonical JSON and a standalone verifier (`verify.mjs`, Node only). Masked evidence is the UI default. | `docs/RELEASE_RECORD.md`; `docs/PHASE5-VERIFICATION.md`; `docs/FINAL-QA.md` S7 (exit 0 on the original, exit 1 after a text change). |
| Deleting a delivery purges its content and leaves one minimal tombstone (id, time, actor, reason). | `docs/DECISIONS.md` D37; `docs/R6-BROWSER-A11Y-VERIFICATION.md` section 3 (child rows 0, `GET /api/deletions` keeps the record). |
| Hostile-input hardening of the local server (loopback only, Host/Origin check, upload name and size handling, PDF inflate cap). | `docs/SECURITY-REVIEW.md` (status table at the top). Bounded review, not a certification. |

Not claimed: any accuracy score for the package checks (section 5), any AI feature, signing of records.

## 4. Install and one-command start

Needs [Bun](https://bun.sh) 1.1 or newer and Node 22 or newer. Developed and verified on Windows 11.

```sh
bun install
bun run build
bun run start
```

Open `http://127.0.0.1:4318`. Web app and API share that port. Stop with Ctrl+C.

Run for this review, on a scratch data directory and port 4391 (then stopped and deleted):
`bun install --frozen-lockfile` (no changes), `bun run start` printed "CAST server listening on http://127.0.0.1:4391",
`GET /api/health` returned `{"ok":true,"service":"cast-server","version":"0.1.0"}`, `GET /` returned 200,
`GET /api/deletions` returned `{"deletions":[]}`. With `CAST_HOST=0.0.0.0`, `bun run start` exited 1 and refused.

Settings (all optional): `CAST_DATA_DIR`, `CAST_PORT`, `CAST_HOST` (loopback only), `CAST_MAX_FILE_MB` (default 64),
`CAST_MAX_FILES_PER_DELIVERY` (500), `CAST_MAX_PACKAGE_MB` (2048). Table in `README.md`. Data lives in `.cast-data/`
in the repo folder by default. Back up and restore: `docs/BACKUP-RECOVERY.md`.

## 5. Testing and verification evidence

Gates run one at a time at `6981e0d`:

| Gate | Result |
|---|---|
| `bun test` | 740 pass, 0 fail, 10194 expect() calls, 52 files (31 s) |
| `bun run typecheck` | exit 0, every workspace |
| `bun run build` | exit 0 |

Evidence documents and their honest limits:

| Document | What it shows | Limits it states |
|---|---|---|
| `docs/eval/R6-EVAL-REPORT.md` | The 16 package checks run on 30 real public documents and 27 derived files (33 packages). Deterministic: three runs gave identical output. | **No accuracy score.** Precision and recall appear only for checks 2, 14 and 15, on small samples. Ten checks have no real positive (derived edits or renamed copies only). Briefs, requirements and recipients are invented. One known false positive remains (D2, a real Company property against a labelled client). |
| `docs/R6-BROWSER-A11Y-VERIFICATION.md` | The same 14-step journey in Chrome 159, Edge 158, Firefox 159 and WebKit 27.2: 56 of 56 steps pass. axe-core: 0 violations after fixes in all four browsers. Keyboard delete flow. | **No screen reader was run** (NVDA not installed; Narrator speech not captured). **No Safari** (the WebKit run is Playwright's build). Headless only, no mobile. WebKit skips links on Tab, so the skip link is not proven there. |
| `docs/FINAL-QA.md` | A full journey in real Chrome on synthetic packages (10 of 10 steps), with 9 defects ranked. All nine were fixed afterwards (`docs/POLISH-LOG.md`). | Synthetic files only, two scenarios. Memory use not measured. Large packages and files near the 64 MB cap not tested there. |
| `docs/A11Y-REVIEW.md` | Route focus, titles and announcements, contrast, axe before and after, keyboard walk of one workspace state. | **No screen reader.** Passing axe is not a conformance claim. Touch targets under 24 px, reduced motion and 200% zoom were not tested. |

Other records: `docs/PHASE5-VERIFICATION.md` (release record journey), `docs/SECURITY-REVIEW.md` (hostile inputs),
`docs/GAP-ANALYSIS.md` (gaps and their status), `docs/FINAL-ACCEPTANCE-R2.md` (re-judged checklist).

## 6. Demo video

See `demo/README.md` and `demo/REVIEW-R2.md`. The demo is being revised, so those two files, not this one, say what the
current video shows and what its limits are. This document makes no claim about the video.

## 7. Release Record: export and verify

Export (UI): open a delivery with a current decision, use the Release record section, choose masked or full evidence, and
download the JSON and HTML. Full evidence needs an explicit acknowledgement. API: `POST /api/deliveries/:id/exports`
with `{ "evidenceDetail": "masked" }`; downloads at `GET /api/exports/:exportId/manifest.json` and `.../report.html`.

- Refused when there is no current evaluated decision, the decision is stale, or a scan is running.
- NEEDS REVIEW and BLOCKED records are allowed. Their banner says "NOT A RELEASE APPROVAL".
- Limits: 16 MiB per record, 50 per delivery. Records are immutable and survive deletion of the delivery.

Verify (needs only Node 18 or newer):

```sh
node packages/release-record/verify.mjs record.json
node packages/release-record/verify.mjs record.json --files ./delivered-folder
```

Exit 0: digest matches (and every listed file matches with `--files`). Exit 1: manifest invalid or digest mismatch.
Exit 2: file problem or bad usage. The digest detects accidental change only. Anyone who edits a manifest can recompute it.
Records are unsigned, by owner decision (`docs/PRODUCT-DECISIONS.md` PD2). Format: `docs/RELEASE_RECORD.md`.

## 8. Security and privacy boundaries

- Local only. Nothing is sent anywhere. Listens on `127.0.0.1`; any other `CAST_HOST` is refused at start.
- Every request passes a Host and Origin check; request bodies must be JSON (or multipart uploads).
- Imported files are untrusted: never executed, parsed in memory under size and count limits, ZIP only inside Office files
  with traversal, ratio and entry limits. PDF stream expansion is capped at 32 MiB.
- Evidence is escaped in the UI and in the HTML record (one escape function, no script in the record).
- No sign-in. Anyone who can reach the port has full access. The `actor` name is text the client sends.
- The database triggers stop mistakes, not someone who holds the database file.
- Masked records still contain file names, hashes, locators, labels and operator-typed text. Review before sharing.
- Full detail: `docs/SECURITY.md`; independent review: `docs/SECURITY-REVIEW.md` (open item F11: no triggers on
  `decision_records`, `findings`, `files`).

## 9. Known limitations

- **Coverage.** Only PDF, Office and image files are inspected. A raw `.zip`, `.txt`, `.csv` and any other type are coverage gaps.
  Today a delivery that holds one cannot reach READY (`docs/PRODUCT-DECISIONS.md` PD3; `docs/DESIGN-TEXT-CSV-ZIP.md` is a design only, nothing built).
  The engine message still mentions a "policy-permitted exception" that does not exist.
- **No bulk triage.** Each finding needs its own decision (PD1). A package with many low findings means many decisions.
- **Package checks read labelled data only.** Prose is not read. No OCR, no decryption. No accuracy score exists.
- **Memory.** Scanning uses about 25 times the file size in RAM (measured earlier, `docs/GAP-ANALYSIS.md` G5, not re-measured). Default cap 64 MB per file.
- **Accessibility.** No screen reader test, no Safari, no mobile. See section 5.
- **Single user, no authentication, Windows-tested only.** Linux and macOS were not run.
- **No error boundary** in the web app (GAP-ANALYSIS G10).
- **Records are unsigned** and the digest is not tamper-proof.

## 10. Policy version and commit

- Release policy: **1.0.0**. `RELEASE_POLICY_VERSION = "1.0.0"` in `packages/release-engine/src/policy.ts`. Unchanged by this work.
- Git commit: verify with `git log`. HEAD seen when this was written: `1c52c92` on `phase4-product-stabilization`.
  Product code last changed in `6981e0d`. This file and the doc corrections are committed after that.
- `docs/HANDOFF.md` is refreshed separately and was not edited for this file.
