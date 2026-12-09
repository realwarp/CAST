# CAST - Release Record Format

Normative description of the inspection record manifest, schema version `1.0.0`.
It describes the behavior of `packages/release-record` and `packages/shared/src/release-record.ts`.
Design background and review rulings: `PHASE5-RELEASE-RECORD-SPEC.md` (section 12 wins over earlier sections).

A record is a snapshot of one inspection run, one release decision, and the operator
decisions around them. It is not a certification, approval or audit. CAST never sends it anywhere.

## 1. Files

A record has two outputs, both built from the same input:

| Output | Built by | Role |
|---|---|---|
| JSON manifest | `buildManifest()` | Source of truth. Carries the digest. |
| HTML report | `renderReportHtml(manifest)` | Human view, derived from the manifest. Not covered by the digest. |

`buildManifest(input)` is pure. It reads no clock, id or file. The caller supplies
`recordId`, `sequence` (integer >= 1), `createdAt`, `createdBy` and `evidenceDetail`.
The same input gives the same bytes. It throws `ReleaseRecordError` when:

- the decision is `not_evaluated`;
- the decision's `runId` differs from the run's id;
- the run or decision belongs to another delivery;
- a finding belongs to another run;
- `sequence` is not an integer >= 1.

The manifest is validated with a strict Zod schema (`ReleaseRecordManifestSchema`) before it is returned.

## 2. Eligibility

`exportEligibility(ctx)` returns the first matching row:

| # | Condition | Result |
|---|---|---|
| 1 | Delivery not found | refuse, `404 not_found` |
| 2 | A scan is active | refuse, `409 scan_in_progress` |
| 3 | No decision recorded | refuse, `409 no_decision` |
| 4 | Decision is `not_evaluated` | refuse, `422 export_not_available` |
| 5 | Decision is not fresh | refuse, `409 decision_stale` |
| 6 | Otherwise | allow, status `ready`, `needs_review` or `blocked` |

`blocked` and `needs_review` records are allowed. Their banner says they are not a release approval.

## 3. Manifest

Stored and downloaded bytes: keys sorted at every level, 2-space indent, one trailing newline
(`toManifestJson`). The schema is `.strict()` on the writing side: unknown members are rejected there.

### 3.1 Top-level members

| Member | Content |
|---|---|
| `schemaVersion` | `"1.0.0"` |
| `recordId`, `sequence`, `createdAt` | Supplied by the caller |
| `generator` | `{ name: "cast", version }`. `version` is the constant `GENERATOR_VERSION` (`0.1.0`). It is not tied to `/api/health`. |
| `options` | `{ evidenceDetail: "full" \| "masked", createdBy }` |
| `masking` | `null` in full mode. In masked mode `{ applied[], notApplied[], warning }`. |
| `banner` | `{ code, title, text, flags[] }` (3.2) |
| `statement` | Fixed text: the record is not a certification (`RECORD_STATEMENT`) |
| `delivery` | `id`, `name`, `recipient`, `createdAt`, `demo`, `restrictedTermsCount`, and `purpose`, `description`, `brief`, `notes`, `restrictedTerms` (masked: `null`) |
| `provenance` | `deliveryId`, `runId`, `runNumber`, `decisionId`, `decisionEvaluatedAt`, `policyVersion`, `deliveryFingerprint` (the decision fingerprint), `freshAtCreation: true` |
| `decision` | Decision id, status, policy version, fingerprint, run ids, `reasons`, `blockingConditions`, `reviewItems`, `unverifiedAreas`, `requirementCompletion`, `exceptions` |
| `coverage` | Run-complete flag, file counts, `unverifiedSecurityFiles`, `fileCheckStatusCounts`, `packageCheckStatusCounts` (`null` without package analysis) |
| `run` | Run summary without file list. `limitations` (masked: `null`) with `limitationCount`; `error` |
| `files` | Inventory, sorted by `path` then `id`. Each entry has `scan` (per-file inspection result) or `null`. |
| `packageAnalysis` | Stored package analysis, or `null` |
| `findings` | Findings of the decision's run, sorted by `fingerprint` then `id` |
| `operator` | `requirements[]` (sorted by id) and `triage[]` (sorted by `findingId` then record id). Things people recorded. |
| `integrity` | Section 5 |

Left out on purpose: the delivery's `state` and `releaseState` (a mutable display cache), and
the legacy `Finding.status`.

### 3.2 Banner

| Decision status | `banner.code` | Title |
|---|---|---|
| `ready` | `INSPECTION_READY` | `Inspection record - READY` |
| `needs_review` | `INSPECTION_NEEDS_REVIEW` | `Inspection record - NEEDS REVIEW - NOT A RELEASE APPROVAL` |
| `blocked` | `INSPECTION_BLOCKED` | `Inspection record - BLOCKED - NOT A RELEASE APPROVAL` |

The text is built in `banner.ts`. It names the policy version and run number, and for
`needs_review` and `blocked` the count of review items or blocking conditions.

`banner.flags` is a subset of these, in this fixed order:

`run_failed`, `coverage_incomplete`, `unverified_security_content`, `package_analysis_absent`,
`package_analysis_incomplete`, `waivers_present`, `exceptions_present`, `evidence_masked`.

A READY record with waivers or accepted risks still reads READY. The flags show those human acceptances beside it.

### 3.3 Stored snapshot rule

The record embeds its own copy of the data. Later edits to the delivery do not change it.
A live "stale" flag is never stored in the manifest. Staleness is computed when records are listed.

## 4. Canonicalization `cast-c14n-1`

The digest input is the manifest object without its `integrity` member, serialized as:

1. Compact JSON, no whitespace.
2. Object keys sorted by UTF-16 code unit order. Members whose value is `undefined` are dropped.
3. Strings and numbers written with `JSON.stringify`.
4. Arrays keep their order. The builder sorts them (section 3.1).
5. UTF-8 bytes.

`canonicalize` throws instead of hiding bad data:

- `NaN` or `Infinity`;
- negative zero;
- an integer with absolute value above 2^53;
- a string with a lone surrogate;
- any value that is not a JSON type.

For finite values it matches the release engine's private `canonicalize`.

## 5. Integrity

```json
"integrity": {
  "algorithm": "sha256",
  "canonicalization": "cast-c14n-1",
  "covers": "<text>",
  "digest": "<64 lowercase hex>",
  "statement": "<text>"
}
```

- `digest` = SHA-256 (hex) of the canonical string from section 4.
- It is **not** the SHA-256 of the file. `sha256sum record.json` will not equal it, because
  whitespace and key order in the file do not affect the digest.
- The HTML report is not covered by the digest. The HTML states that it is derived from the
  manifest and that the manifest digest is the source of truth.

### 5.1 Limits

- The digest detects **accidental** change only. Anyone who edits a manifest can recompute the digest.
- CAST does **not sign** records. There is no key, no timestamp authority and no proof of who made a record.
- A matching file check proves only that file bytes equal what the manifest lists. It says nothing about whether the content is safe.

## 6. Masking

`options.evidenceDetail` is `masked` or `full`. Masked mode is an allow-list in `mask.ts`:
each free-text field goes through `maskText` or `maskList` and becomes `null`.

**Withheld in masked mode** (`masking.applied`): decision `message` and `detail` fields,
`delivery.brief`, `description`, `notes`, `purpose`, `restrictedTerms`, `files[].error`,
per-file check `detail`, coverage `unverified[].detail`, scan `error` and `limitations`,
finding `title`, `explanation`, `recommendedAction`, `limitation`, evidence `excerpt`, finding
and triage `fingerprint` (also the accepted-risk fingerprint), requirement `description` and
`notes`, package check `detail` and `limitations`, run `error` and `limitations`.

**Kept in masked mode** (`masking.notApplied`): `decision.exceptions[].reason`,
`unverifiedAreas[].fileName`, `delivery.name`, `delivery.recipient`, `files[].name`, `files[].path`,
`files[].sha256`, evidence `locator`, `findings[].fileName`, requirement `label` and `waiverReason`,
triage `reason`, package check `label`. Ids, codes, enums, counts, statuses, sizes, rule ids
and timestamps are also kept.

`limitationCount` and `limitationRecorded` stay, so a reader can see that a limitation exists
even when its text is withheld.

`masking.warning` says: masking does not remove file names and paths, file hashes, evidence
locators, requirement labels, delivery name and recipient, or text typed by the operator
(triage, waiver and accepted-risk reasons). Review the record before sharing it.

`full` mode withholds nothing and sets `masking` to `null`.

## 7. HTML report

`renderReportHtml(manifest)` returns one self-contained document.

- Banner is the first visible content. A fixed line states the record is a snapshot.
- Head has a `Content-Security-Policy` meta (`default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`) and `referrer: no-referrer`.
- No script, link, iframe, object, form or image elements; no event attributes.
- Every dynamic string goes through `escapeHtml`, which first replaces control characters and
  bidirectional controls with a visible `‹U+XXXX›` token, then escapes `& < > " ' \``.
  The manifest keeps the raw strings. Only the display is changed.
- Sections: banner, About this record, What this record is and is not, Release state, What was
  checked, What could not be checked, What was found, Decisions recorded by people, File
  inventory, How to verify this record.
- A print stylesheet repeats a footer with record number, banner title, first 12 digest characters.
- In masked mode, finding text shows `Details withheld at export.`

## 8. Verifying a record

### 8.1 Library

`verifyManifest(text)` returns `{ ok, schemaVersion, expectedDigest, actualDigest, problems[] }`.
It does not use Zod. It reports a problem when:

- the text is not JSON, or not a JSON object;
- an object has a duplicate key;
- an integer token is beyond 2^53;
- `schemaVersion` is not `1.x.y`;
- the `integrity` block is missing, or its algorithm is not `sha256`, or its canonicalization is not `cast-c14n-1`, or the digest is missing;
- the manifest cannot be canonicalized;
- the recomputed digest differs from `integrity.digest`.

`verifyFiles(manifest, observed)` compares already-computed `{ path, sha256, size }` values
with the inventory. Per file: `match`, `size_mismatch`, `hash_mismatch` or `missing`. It also returns `unlisted` paths. It does no I/O.

### 8.2 Script for recipients

`packages/release-record/verify.mjs`. Needs Node 18 or later. Imports only `node:crypto`, `node:fs`, `node:path`. Imports no CAST code.

```
node verify.mjs record.json
node verify.mjs record.json --files ./delivered-folder
```

| Exit code | Meaning |
|---|---|
| `0` | Digest matches (and, with `--files`, every listed file matches) |
| `1` | Manifest invalid or digest mismatch |
| `2` | File mismatch, missing or unsafe file, unreadable input, or bad usage |

With `--files` the script checks each inventory path under the folder. It prints
`match`, `MISMATCH` (size or sha256), `missing`, `UNSAFE` or `SKIPPED`, and `unlisted` for files not in the inventory.
Path safety: it rejects empty paths, NUL, drive letters, absolute paths and `..` segments;
requires the resolved path to stay inside the folder; treats symbolic links as failures; and replaces control characters with `?` in printed output.

Without Node, hash one file by hand and compare with the inventory:
`Get-FileHash -Algorithm SHA256 <file>` (PowerShell) or `sha256sum <file>`.

## 9. Scope of this package and what the server adds

`packages/release-record/src` is pure. It stores nothing and serves nothing. The server
and core packages add the following (built in Phase 5, tested in `apps/server/src/export.test.ts`
and `packages/core/src/release-exports.test.ts`):

- **Storage** (`packages/core/src/release-exports.ts`): table `release_exports`, one row per
  record, with the manifest JSON, the HTML, the digest and `report_sha256` (SHA-256 of the HTML
  bytes). The store has insert and read methods only. Triggers abort any `UPDATE` or `DELETE`
  (`release exports cannot be updated` / `cannot be deleted`). There is no foreign key, so
  deleting a delivery does not delete its records. The sequence number is unique per delivery
  and is never reused. There is no way to delete a record in v1.
- **Assembly** (`apps/server/src/release-export.ts`): reads the stored decision, applies
  eligibility, builds the manifest and HTML, checks the result with `verifyManifest`, then
  inserts and audits. Limits: 16 MiB per record (`export_too_large`, 413) and 50 records
  per delivery.
- **Routes** (`apps/server/src/export-routes.ts`):
  `POST /api/deliveries/:id/exports` (body `{ evidenceDetail: "masked" | "full", acknowledgeSensitive?, actor? }`;
  `full` needs `acknowledgeSensitive: true`; unknown keys are refused),
  `GET /api/deliveries/:id/exports`, `GET /api/exports`,
  `GET /api/exports/:exportId/manifest.json`, `GET /api/exports/:exportId/report.html`.
  Every route checks the `Host` and `Origin` headers and answers 403 for anything but a
  loopback name or the configured host.
- **Downloads** send `attachment`, `nosniff`, `no-store` and a restrictive CSP. The file name is
  `cast-inspection-record-<slug>-r<seq>-<status>.json|html`. Before sending, the server
  recomputes the digest (and the HTML hash for HTML). On a mismatch it answers 500
  `export_corrupt` and sends no body.
- **Currentness** is computed on read, never stored: `matches_current`, `superseded`
  or `delivery_removed`.
- **Audit**: one event, `release_export_created`, written only while the delivery exists.
  Detail: `record=<id> r<seq> status=<status> detail=<masked|full> digest=<12 hex>`.
  Downloads are not audited.
- **Web**: the "Release record" section of the delivery workspace and the Reports screen
  (`apps/web/src/screens/ExportPanel.tsx`, `Reports.tsx`).

Verification evidence: `PHASE5-VERIFICATION.md`.
## 10. Limits

- No signing. The digest detects accidental change only.
- No timestamp authority. `createdAt` is whatever the caller supplied.
- The inventory lists names, sizes and SHA-256 only. Original file bytes are never included.
- Masking is field-level. It does not remove file names, paths, locators, labels or operator-typed text.
- The record cannot show what CAST could not see: unrendered pixels, encrypted content, intent.
- No PDF output. Print the HTML to PDF.
