# Review of `docs/PHASE5-RELEASE-RECORD-SPEC.md`

**Verdict: SOUND WITH FIXES.** 1 blocker, 7 major, 8 minor.
The design is coherent: one immutable row, stored bytes, a refusal table, honest banners. The blocker is that masked mode (the default) still leaks client text. The majors are fixable by editing the spec.

Reviewer: independent, read-only. Source read at HEAD `5090bd5`. Nothing was built or run. Line numbers were checked by grep.

## Blocker

**1. Masked mode leaves client values in unmasked fields.** (§3.4, §4.1, U11)
- Evidence: `packages/intelligence/src/financial.ts:108,172` put amounts and currency into a check `detail`. `contacts.ts:82` puts the contact email domain into `detail`. `packages/release-engine/src/evaluate.ts:362` copies `gap.fileName` and `gap.detail` into a decision `message`. The spec keeps all of these in masked mode: `packageAnalysis.checks[].detail`, `files[].scan.checks[].detail`, `decision` ("verbatim"), `decision.unverifiedAreas[].detail/message`, `decision.reasons[].message`, `limitation`, `scan.limitations`, `run.limitations`.
- The masked list (§4.1) names only `title`, `explanation`, `recommendedAction`, `excerpt` and delivery/requirement free text. U11 tests only those fields, so it passes while the leak stays.
- Fix: invert the approach. In masked mode use an allow-list of fields for every free-text string in the manifest (`detail`, `message`, `limitation`, `error`, `limitations[]`). Keep codes, enums, counts and statuses. Replace text with the engine `code` plus a fixed sentence. Change U11 to scan the whole masked output for every string value that is not on the allow-list, not only the four named fields. Write the unmasked set into `masking.notApplied` by field path, not by prose.

## Major

**2. The digest covers only the JSON. The HTML has no integrity check.** (§3.3, §6.4)
- §6.4 says "every JSON or HTML download recompute the digest of the stored manifest_json". That proves nothing about `report_html`. The HTML is also what people read and forward. A changed HTML (or a renderer bug) carries the right digest in its header and a different story in its body.
- Fix: add `report_sha256` to the row, check it on HTML download, and say in the record that the HTML is derived from the manifest and not covered by the digest. For the recipient, make the manifest the source of truth and say so in the HTML banner. Do not claim the HTML is "verified" anywhere.

**3. Record numbers can be reused after a delete.** (§1.2, §7.1)
- `seq` is "1-based per delivery"; `nextSeq` over a deleted last row returns the same number. "Record 3" and `…-r3.json` then name two different files. Evidence-first records must not reuse an identifier that was already handed out.
- Fix: keep a per-delivery counter that never decreases, or drop `DELETE` from v1 (see 17). The unique index `(delivery_id, seq)` does not prevent reuse after delete.

**4. Download audit fails or orphans when the delivery is gone.** (§7.2)
- `audit_events.delivery_id` has `REFERENCES deliveries(id) ON DELETE CASCADE` (`repository.ts:267` region). §7.2 guards the delete event ("only if the delivery still exists") but not `release_export_downloaded`, which is written "before sending bytes". For a record whose delivery was deleted: with FK enforcement on (Node's `node:sqlite` enforces FKs by default; the repo sets no pragma, `db.ts`, `repository.ts:421` is the only PRAGMA), the insert throws and the download returns 500. With it off, an orphan audit row is written.
- The A6 test downloads after delivery delete under both settings, so it would catch this, but the spec text says the audit is unconditional.
- Fix: apply the "only if the delivery exists" rule to every audit write, and state in A6 that download must succeed with no audit row.

**5. `verify.mjs --files` follows manifest paths out of the folder.** (§6.2)
- The manifest is untrusted input on the recipient's machine. `path` values such as `../../x` or `C:\Users\...` joined onto `--files <folder>` make the script hash arbitrary files and print `match`/`missing`, which tells an attacker which files exist. Printed paths are not neutralised, so a file name with ANSI escapes can rewrite the terminal.
- Fix: the script must reject absolute paths, drive letters, `..` segments and NUL; resolve and check the result stays inside the folder; skip symlinks; replace control characters in everything it prints. Add tests for each, as tampered fixtures in U7.

**6. Finding `fingerprint` is kept in masked mode and is a hash of the excerpt.** (§3.4)
- `findingFingerprint` (`repository.ts:227-247`) hashes `ruleId`, `fileId`, file sha256 and each evidence `locator` and `excerpt`. A 200-char excerpt of an amount, name or email is guessable. Masked output therefore lets a recipient confirm a guessed value.
- The same fingerprint appears in `operator.triage` and `triageHistory`.
- Fix: keep it only in `full` mode. In masked mode use `findingId` for joins, or replace it with a salted per-record hash. Note in `masking.notApplied` that file SHA-256 values stay.

**7. The leak test cannot be written inside WI-1.** (§8, §9.1 U11, §10)
- U11 uses `@cast/synth` scenarios. Turning a scenario into a `ReleaseRecordInput` needs `@cast/core` and the scan pipeline. WI-1's own purity rule forbids importing `@cast/core`. A hand-made fixture proves only that the fixture was masked.
- Fix: move the real leak test to WI-2 (server, real scan of each synth scenario, assert on the downloaded masked JSON and HTML). Keep a small hand-built case in WI-1 for the masking function alone. Update WI-1 and WI-2 acceptance.

**8. The purity grep contradicts its own tests.** (§8, U8, U16, WI-1 (e))
- WI-1 acceptance (e) greps `packages/release-record/src` for `node:fs` and others. `src` also holds `*.test.ts` files and `fixtures.ts`. U1/U2/U8 read golden files and `verify.mjs` with `node:fs`, and U16 itself contains the forbidden strings. The grep, run as written, fails or must exempt files unstated.
- Fix: exclude `*.test.ts` and `fixtures.ts`, or put tests under `test/`. State the exact grep command with the exclusion and make U16 skip its own file.

## Minor

**9. Wrong or stale premises.**
- §0 row 8 cites `evaluate.ts:116` as where `decision.fingerprint` covers files, requirements and triage. `evaluate.ts:116` is `path: file.path` in the snapshot. The fingerprint is `getDeliveryContentFingerprint` at `repository.ts:1878`, which does include effective triage (`repository.ts:1868-1874`). The claim holds, the citation is wrong. The `DecisionRecordSchema` comment (`decision.ts:~88`) says "files + requirements", which understates it.
- §0 row 10 and §4 cite `intelligence/src/rules/consistency.ts`. That file does not exist. `describeGroupFiles` is in `packages/intelligence/src/contacts.ts:32` (and other rule files).
- §3.4 says `generator.version` is the root `package.json` version "and must equal `/api/health`". `routes.ts:153` hard-codes `"0.1.0"`. Nothing ties the two. Fix: add one shared constant, or drop "must equal".
- Header says baseline `05e9429` with uncommitted 4.1 edits. HEAD is `5090bd5` (Phase 4.1 committed). The WI-3 "wait for Phase 4.1 commit" gate and the "one real cross-worker collision" note are moot. Update them.
- §0 row 13 cites "observed in this session" for `PRAGMA foreign_keys` under Bun. It cannot be checked from the repo. Say "not verified".
- `repository.ts:849` is cited for the cascade comment. It is at line 850.
- Verified true: `policy.ts:23`, `fingerprint.ts:11,17,38`, `routes.ts:209,501,611,618`, `router.ts:108`, `repository.ts:248,333,1966,1982,2028`, `DeliveryWorkspace.tsx:24,308`, `ooxml.ts:~1594`, `restricted.ts:150`, `framework.ts:35`.

**10. "Every condition of that policy was met" on a READY banner overstates.** (§2.2)
- A READY record can carry waivers and accepted risks (§2.3). The banner sentence says every condition was met; the chips below say a human accepted exceptions. A reader of the first line gets the stronger claim.
- Fix: READY text: "CAST found no blocking condition and no open review item under policy {v} against run #{n}. Operator waivers and accepted risks are listed below." Also reconsider the title "READY — release record" and the file name `cast-release-record-…`; "release record" reads as a release approval. Prefer "Inspection record — READY".

**11. Size cap counts UTF-16 units, not bytes.** (§1.6)
- `String.length` is not bytes. Use `Buffer.byteLength`. The cap is checked after both strings are built, which is fine for memory at 16 MiB. There is no cap on records per delivery or in total, and C: space is low on the host. Add a per-delivery count cap (for example 50) and a total-bytes cap, or state that none exists.

**12. "Digest of the file" is ambiguous.** (§3.2, U5)
- The digest is over re-parsed canonical JSON, not the file bytes. Two files that differ in whitespace or in duplicate keys (`JSON.parse` keeps the last) share a digest. `sha256sum record.json` will not equal it, and a recipient may expect it to. U5 says "any one byte of any field changes the digest", true only for parsed values.
- Fix: `verifyManifest` should reject duplicate keys, and the docs should say plainly "the digest is not the file's SHA-256".

**13. No Host or Origin check on the new endpoints.** (§7.1)
- `apps/server/src` has no Host/Origin handling (only `CAST_HOST` binding, `config.ts:48`). The new `GET /api/exports` and per-record downloads return full-mode client excerpts, and a bulk list. DNS rebinding or a cross-site POST (`text/plain` body) could read or create records. This exists for other routes today, but exports make it more valuable.
- Fix: for `/api/exports*` and the create route, require `Host` in {`127.0.0.1:port`, `localhost:port`} and reject a cross-site `Origin`. Record in `SECURITY.md`. If `CAST_HOST` is non-loopback, say that full exports are exposed.

**14. DB immutability is weaker than stated.** (§1.2)
- The trigger blocks `UPDATE` only. `INSERT OR REPLACE`, `DELETE` and `DROP TRIGGER` bypass it. Fine for an accidental-bug guard, but "immutable in the database" should read "UPDATE is blocked". Add `BEFORE DELETE` only if `DELETE /api/exports/:id` is cut (item 17).

**15. Triage text in masked mode.** (§3.4)
- Operator `reason` text is kept in both modes by design, and the spec says so. Operators often paste the finding text into a reason. The create dialog warns about notes. Add a hint at the Create button: "Triage and waiver reasons are included as written." Low cost.

**16. Missing test cases that matter.**
- Masked leak test over the whole output (item 1), not four fields.
- READY decision whose run is `COMPLETED_WITH_ERRORS` or has `unverifiedSecurityFiles > 0`: confirm the flag chips appear (engine may forbid it, assert the engine's answer).
- Two exports created back to back: `seq` 1 and 2; create, delete the last, create again: no reuse (item 3).
- Create while a scan is queued, and a triage write between the freshness check and insert (the single-sync function should make this impossible; test that the function has no `await`).
- Digest of a manifest containing `-0`, a lone surrogate, and a number above 2^53 (`JSON.parse` loses precision, so the recipient digest could differ from the writer's).
- A file named with a `"`, `;`, CR LF and non-ASCII characters through the real download route (A9 covers the delivery name, not file names, though file names never reach the header).
- HTML download tamper test for `report_sha256` (item 2).
- Print B5 and keyboard B1-B12 are in WI-4 but need a running UI; they cannot be checked by a file-only acceptance (item 19).
- Test numbering skips A12, A13 and A16. If those were cut, renumber; if not, they are missing.

## Over-engineering: cut or defer for the first release

17. **`DELETE /api/exports/:id`, its alertdialog, its audit event, and the B10 journey step.** It breaks "immutable", causes item 3, and adds a focus-management surface. The operator can delete the whole database row only by deleting the delivery today, and the spec keeps rows after that. If deletion is wanted for privacy, ship it later with a counter that never reuses numbers.
18. **Embedding `verify.mjs` inside the HTML** (§6.3, U8). It adds a second copy to keep byte-equal, enlarges every record and puts a script into the "no script" document. Put the script in `docs/` and in the app's download list; the HTML links to the command only.
19. **`triageHistory[]`, `gapCheckIds`, `rendererVersion`, `GET /api/exports/:id`, `release_export_downloaded` audit.** `triage` already holds the effective decision; history is in the DB. The single-record GET has no caller (the table has everything). Download audit is defensible, but it causes item 4; if kept, write it best-effort.
20. **Two kinds (`release_record` / `review_record`).** `decision.status` plus `banner.code` already tell the story; the extra enum has to be kept in sync in file names, titles and the API. Keep one kind and derive the file name from status.
21. **Five golden HTML files byte-compared (U2) and PDF page-count checks (B5).** Golden HTML makes every wording edit a test update. Keep goldens for the manifest and test the HTML with targeted assertions (banner first, no `<script`, escaped fixtures).

## Work split

22. **WI-1 owns a `packages/shared` file and a package that WI-2 imports.** That is a clean one-way dependency. Fine. Each file has one owner. The two shared edits (`index.ts`, `repository.ts` SCHEMA) are single-owner.
23. **WI-2 acceptance (c) and (d) need a running server, `curl` and the `sqlite3` CLI.** Neither is guaranteed on this Windows host, and neither is "file-based". Replace (d) with a named test (A7) and (c) with test A1 plus a `verify.mjs` run in the test.
24. **WI-2 acceptance (b) "573 before plus the new ones".** The 573 is not in the repo; measure it at the start of the item and record it in the report, or assert "count does not fall".
25. **WI-4 depends on WI-3 for the journey and the screenshots.** The Format doc `docs/RELEASE_RECORD.md` (normative) needs only WI-1 and can start after it. Split WI-4 into 4a (format doc, `SECURITY.md`, `DECISIONS.md`, after WI-1) and 4b (journey and verification, after WI-3). That removes a serial stage.
26. **WI-3 and WI-4 both depend on `DeliveryWorkspace.tsx` text.** WI-3 owns it, WI-4 does not touch it. No collision. `api.ts` is owned by WI-3 only, but needs `ExportSummary` from WI-1 `shared`. Fine.
27. **Same-round problem:** WI-2's store and table "may start in parallel once `shared/release-record.ts` is merged". Since the store needs only the SQL and row types, not the schema, it can start before WI-1. Say so, or remove the sentence (it contradicts "Depends on WI-1 merged").

## Sections that are fine

- §2.1 eligibility table and ordering: correct against `getDecisionFreshness` (`repository.ts:1982-1997`), which also requires the latest settled run. Refusing stale decisions is right.
- §2.4 read-time `currentness`: right call. A stored record cannot change.
- §3.2 canonicalization: matches `fingerprint.ts:11-35` for finite values. The throw-on-NaN deviation is stated and tested (U4). Copying 20 lines instead of changing the frozen engine is correct.
- §5.3 escaping, §5.2 CSP, §7.3 filename rule: sound. The slug is `[a-z0-9-]` only, so no header injection. Ids are UUID-checked before DB use, so no path traversal.
- §7.1 download headers (`nosniff`, `attachment`, `no-store`, header CSP with `sandbox`): fine.
- Product rules: no approve/waive/select path; no policy change; no original files; local only. Spec holds all five.
- §11 non-goals (no signing, no PDF engine, no upload verifier): right.
