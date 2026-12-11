# Publication audit

Prepared for the first public push to github.com/realwarp/CAST. Checked at HEAD `14d75f8`, branch `phase4-product-stabilization` (39 commits, no remote, nothing pushed). Policy v1.0.0 and product behaviour are unchanged. No secret value was printed or recorded.

## 1. Classification of the 291 tracked files

| Class | Files | Notes |
|---|---|---|
| Source | 105 | `apps/*/src`, `packages/*/src`, `scripts/start.mjs`, `apps/web/index.html`, CSS, favicon |
| Tests, fixtures, e2e | 60 | 52 `*.test.ts`, release-record golden manifests, two browser journey scripts |
| Config | 36 | `package.json`, `tsconfig*`, `bun.lock`, `vite.config.ts`, `.gitignore`, `.dockerignore`, `.impeccable/design.json` |
| Docs | 35 | README, PRODUCT, DESIGN, `docs/*.md` |
| Evidence scripts and reports | 9 | `docs/eval/*.md/.ts/.ps1`, `docs/verification-r6/journey-r6.mjs`, `docs/reviews/` |
| Evidence data (JSON) | 8 | `docs/eval/results*.json`, `corpus-manifest.json`, `docs/verification-r6/results-*.json` |
| Demo tooling | 36 | `demo/flute-host` scenes, config, lockfile, `record.mjs`, `seed.mjs`, `compose.ps1`, reviews |
| Demo media | 2 | see sizes below |

Checks, all against `git ls-files`:

| Check | Result |
|---|---|
| `node_modules`, `dist`, `coverage` directories, `*.tsbuildinfo` | none tracked. `demo/flute-host/node_modules` does not exist. (`packages/shared/src/coverage.ts` is source.) |
| Browser profiles | none |
| `*.db`, `-wal`, `-shm`, `.cast-data` | none |
| Logs, `.env`, editor and OS files | none |
| Uploaded delivery files, temp eval artifacts | none. The eval corpus is not tracked (manifest only). |
| Secrets | pattern search for keys, tokens and passwords found only design text, test fixtures (`secret.txt` in `static.test.ts`) and rule descriptions. No credential values. |
| Obsolete files | none removed. Phase reports are dated records and are kept as evidence. |
| Personal paths | see section 3 |

Result: nothing needed `git rm --cached`. No tracked file is matched by `.gitignore` (`git ls-files -ci --exclude-standard` is empty).

### Large files

| File | Size |
|---|---|
| `demo/cast-demo.mp4` | 9,533,883 bytes (9.1 MiB) |
| `demo/cast-demo-v1.mp4` | 8,000,857 bytes (7.6 MiB) |
| `docs/eval/results.json`, `results-r6.json` | 151,824 and 149,840 bytes |
| `demo/flute-host/package-lock.json` | 85,893 bytes |
| `docs/PHASE5-RELEASE-RECORD-SPEC.md` | 62,025 bytes |

Both videos are well under GitHub's 100 MB file limit. Once pushed they stay in history. Dropping the v1 video would save 7.6 MiB, but the demo notes keep it on purpose, so it stays.

### `demo/flute-host`

No `node_modules`, no private data, no renders (`out/`, `scratch/` and `public/` are ignored by `demo/.gitignore`). It holds scene files and config written for CAST, a lockfile, and two files that Flute's init command generated (`FLUTE.md`, `.flute/`). Flute (`@webprodigies/flute` 0.1.2) is installed from npm, not copied in. Its registry license is MIT. `.flute/project.json` has a random project UUID and no personal data.

### Other notes

- `.impeccable/design.json` is a design-token export that matches `DESIGN.md`. It is kept. The owner may drop it if it is only a tool cache.
- `.dockerignore` is tracked but there is no Dockerfile. Harmless. Kept.

## 2. Untracked files left alone

Both stay untracked. Nothing was staged, edited or deleted.

| Path | Suitable for public inclusion? |
|---|---|
| `docs/PHASE5-PREFLIGHT.md` (388 lines) | **No, not as it is.** It holds the local path `C:/Users/<user>/Desktop/work` (line 28) and `a local bun.exe path` (lines 301 to 305), `%TEMP%\opencode` scratch paths, and the header instruction "Do not commit/push". It is a dated planning note that `PHASE5-RELEASE-RECORD-SPEC.md` supersedes. If the owner wants it public, the paths must be replaced first. |
| `docs/verification-phase2/screens/` (11 images, about 5.9 MB) | **Probably yes, owner to glance first.** They are screenshots of the CAST web app from the Phase 2 browser run, described in the tracked `docs/PHASE2-BROWSER-VERIFICATION.md`. I opened one (`01-overview-1280.png`, the empty overview screen: no personal data). I did not open the other ten. They were made from synthetic fixtures according to that report, but the owner should confirm that no real file names appear. |

Because both are untracked, tracked docs that mention them by path (`PHASE4.1-STABILIZATION.md`, `FINAL-ACCEPTANCE*.md`, `PHASE5-RELEASE-RECORD-SPEC.md`, `PHASE2-BROWSER-VERIFICATION.md`) will point to files that are not on GitHub. They are written as plain code spans, not links, so nothing breaks. The sentence "untracked, left on purpose" in the acceptance reports is a dated record and is kept.

## 3. Absolute and personal paths

Search terms: the account name, `C:\Users`, scratch paths, in all tracked files.

| File | Change |
|---|---|
| `PRODUCT.md` | The path of a private brand note became "a private WARP brand note (not part of this repository)" |
| `docs/A11Y-REVIEW.md`, `FINAL-QA.md`, `PHASE4.1-STABILIZATION.md`, `PHASE5-VERIFICATION.md`, `POLISH-LOG.md`, `docs/eval/DEF-FIX-REPORT.md`, `R6-EVAL-REPORT.md`, `REAL-DOCUMENT-EVALUATION.md` | `<scratch>\` became `<scratch>\` |
| `docs/PHASE5-VERIFICATION.md` | `PLAYWRIGHT_CORE_DIR=<user path>` became `<dir-containing-node_modules/playwright-core>` |
| `docs/eval/corpus-manifest.json` | the `note` field path became `<scratch>\\real-eval` (JSON still valid) |
| `docs/eval/derive.ps1` | the usage comment path became `<scratch>\real-eval` |
| `docs/verification-r6/journey-r6.mjs` | `const REPO = "C:/Users/<user>/Desktop/work"` now derives the repo root from the script location (`../..`). The script was not re-run. |

Left as is: `%TEMP%\opencode\...` paths in `PHASE2-BROWSER-VERIFICATION.md` (not personal), and `C:\Users\x\file.txt` and `C:\Users\...` in a test and a review. Those are test inputs or examples. After these edits a case-insensitive `git grep` for the account name finds nothing in tracked files. The account name still appears in git author metadata, which this audit does not rewrite.

The edits changed text in evidence documents only. No result, number or verdict was altered.

## 4. `.gitignore` changes

Added: `coverage/`, `.nyc_output/`, `playwright-report/`, `test-results/`, `packages/*/test/tmp-*/` (the verify test's scratch folder), `*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite*`, `scratch/`, `tmp/`, `*.tmp`, `*.bak`, `.env.*` (with `!.env.example`), `.playwright/`. Existing entries are unchanged. All patterns are directory names or extensions, none matches a tracked path.

## 5. License

| Fact | Where |
|---|---|
| License declared: **MIT** | `package.json` (`"license": "MIT"`), `README.md` (last line) |
| Copyright holder declared | **nowhere** (no author, owner or holder in `package.json`, README or `docs/DECISIONS.md`) |
| `LICENSE` file | did not exist |

Action: added `LICENSE` with the standard MIT text and the line `Copyright (c) 2026 CAST contributors`. The holder name is my placeholder, because none is declared. **The owner should confirm or replace it** (a person, `realwarp`, or an organisation) before publishing. `package.json` has `"private": true`, which only blocks npm publish and does not affect the license.

### Third-party notices

`THIRD_PARTY_NOTICES.md` was generated from `bun.lock` (184 packages, plus 10 workspace packages that are CAST's own) and `demo/flute-host/package-lock.json` (171 packages). `node_modules` is not installed here, so licenses were read from the npm registry for each exact locked version.

| Finding | Detail |
|---|---|
| Missing or unknown license | none |
| GPL / AGPL / LGPL | none |
| MPL-2.0 | `lightningcss` and 11 platform packages. Build-time only (via Tailwind). File-level copyleft. Unmodified, so no obligation on CAST source. |
| CC-BY-4.0 | `caniuse-lite`. Build-time data. Attribution included. |
| Apache-2.0 | `pdfjs-dist` (used at run time), `typescript`, `detect-libc`, `baseline-browser-mapping` |
| Fonts | Archivo and Fragment Mono, both SIL OFL-1.1, bundled in the web build by `@fontsource` packages. Redistribution is allowed. |
| Flute | MIT per registry. Not copied into the repo. |

## 6. Open issues

1. **Copyright holder** in `LICENSE` is a placeholder (section 5).
2. **UK government test documents.** `corpus-manifest.json` records no licence for them (its `licence` field holds a file path). They are normally under the Open Government Licence, which was not checked per document. The documents are not committed. `docs/eval/results*.json` quote short evidence excerpts (about 120 characters) from them. Low risk. The owner may accept it or trim the excerpts.
3. **Segoe UI** is a Microsoft font. `demo/compose.ps1` draws title and caption text with it into both videos. The font file is not in the repo. Rendered text in a video is normally fine. Noted for completeness.
4. **Demo media license.** The videos have no separate license. They fall under the repo's MIT unless the owner says otherwise. They show only synthetic data.
5. **`docs/PHASE5-PREFLIGHT.md`** is not fit for the public repo as it stands (section 2).
6. **`docs/verification-phase2/`**: ten of eleven images not inspected (section 2).
7. **Historical statements** such as "no remote, nothing pushed" stay in `FINAL-ACCEPTANCE.md`, `FINAL-ACCEPTANCE-R2.md`, `FINAL-ACCEPTANCE-R3.md` and `PHASE2-BROWSER-VERIFICATION.md`, and `HANDOFF.md` line 3 gives an old HEAD. Each is dated to a commit, so it was true when written. They were not changed. After publication they describe the past state.
8. **Three partial acceptance areas** remain as scored in `FINAL-ACCEPTANCE-R3.md` (17 met, 3 partly met, 0 not met). They are listed in the README under Known limitations. Nothing was rescored.
9. The README's claim of Host and Origin checks rests on `apps/server/src/boundary.ts` and its tests. The "no outbound calls" statement rests on a search of `apps/server/src` and `packages/*/src`, which found no `fetch(` outside tests.
10. Only Windows 11 was used. The README says so.

## 7. Link check

A small script kept outside the repo checked every relative Markdown link (code blocks skipped) in `README.md`, `THIRD_PARTY_NOTICES.md`, `PRODUCT.md`, `DESIGN.md`, `demo/*.md` and all `docs/**/*.md`.

Result: **43 relative links checked, 0 broken** (final run, after this file was added). Before this file existed, the only misses were two links to it from `THIRD_PARTY_NOTICES.md`. No existing doc had a broken relative link, so no link needed fixing. Backticked path mentions are not links and were not checked.

## 8. Gates

Run one at a time, on the tree with these changes.

| Gate | Result |
|---|---|
| `bun test` | `740 pass`, `0 fail`, `10194 expect() calls`, `Ran 740 tests across 52 files. [39.28s]` |
| `bun run typecheck` | every workspace printed `Exited with code 0`, command exit 0 |
| `bun run build` | web build `built in 5.12s`, `cast-web build: Exited with code 0`, `cast-server build: Exited with code 0`, exit 0 |
| `bun run start` (port 4391, empty scratch data dir) | `GET /api/health` returned `{"ok":true,"service":"cast-server","version":"0.1.0"}`. `GET /` returned HTTP 200. Server stopped and scratch data deleted. |

Only my own scratch files were deleted (`<scratch>/r7a`). Build output under `dist/` is ignored and was not staged.
