# PHASE 5 — Release Record: design spec

**Status:** design only. No code, tests or other docs were changed to produce this file.
**Baseline read:** written against `05e9429`; HEAD is now `5090bd5` (Phase 4.1 committed).
**Inputs:** `docs/PHASE5-PREFLIGHT.md`, `PHASE4.1-STABILIZATION.md`, `ARCHITECTURE.md`, `DECISIONS.md`,
`RELEASE_POLICY.md`, `SECURITY.md`, `PHASE4-VERIFICATION.md`, and the source files cited inline as `file:line`.

Terms used throughout:

- **Release record** (or *export*): the immutable artifact this phase builds. It has two files: a JSON manifest and an HTML report.
- **Operator**: the person using CAST.
- **Recipient**: whoever receives the record. CAST never sends it anywhere.

The three product limits that shape every decision below:

1. CAST states evidence. It never certifies, approves, waives or selects.
2. Policy v1.0.0 (`packages/release-engine/src/policy.ts:23`) does not change.
3. Nothing leaves the machine. The operator moves the files.

---

## 0. Preflight claims checked against source

| # | Preflight claim | Source says | Spec position |
|---|---|---|---|
| 1 | No export routes exist (§8.1) | True. `apps/server/src/routes.ts` has none; non-`/api/` paths return 404 at `routes.ts:618`. | Confirmed. `ARCHITECTURE.md` §10 says non-API GETs fall through to the SPA. The code does not. Not relied on. |
| 2 | Reports screen claims reports exist (§3.1) | Phase 4.1 already rewrote it as an honest "Not available yet" (`apps/web/src/screens/Reports.tsx`, uncommitted at the time). | Outdated. Phase 5 replaces that copy with real history. |
| 4 | Assemble in `packages/core` via `buildExportManifest(repo, id)` (§15 CP2) | Core owns SQLite and files (`repository.ts`, `storage.ts`). The engine precedent is a pure package plus a server assembler (`apps/server/src/evaluate.ts:42`). | **Changed.** Pure builder in a new package. Server assembles. Core only stores. |
| 5 | New package `packages/report` (§10.3) | `DECISIONS.md` D5 names `reports`. The package also owns manifest, digest and verify. | **Changed.** `packages/release-record`, `@cast/release-record`. |
| 6 | `GET …/manifest.json` and `…/report.html` render on demand; "byte-stable with a frozen clock" (§15 CP2) | An on-demand render changes whenever the renderer or later state changes. | **Changed.** Persist the exact bytes at creation (§1). |
| 7 | Manifest carries `stale: true` once the delivery changes (§12 Q4, CP5) | A stored artifact cannot change. | **Changed.** Staleness is computed at read time in the API (§2.4). It is never inside the artifact. |
| 8 | Provenance fingerprint `sha256({runId, decisionRecordId, deliveryFingerprint})` (§8.4) | `DecisionRecord.fingerprint` already covers files, requirements and effective triage (`repository.ts:1868-1878` (`getDeliveryContentFingerprint`), `repository.ts:1878`). | **Changed.** Reuse `decision.fingerprint`. No second fingerprint. |
| 9 | BLOCKED exports are refused (§14.1) | A blocked delivery still needs an honest written reason. | **Changed.** Allowed with a hard banner (§2). Flagged for sign-off in §11. |
| 10 | Redact with `restrictedTerms` plus a "labeled values" checkbox (§12 Q8) | Values sit in free text: `title` at `ooxml.ts:1594` (sheet name), `restricted.ts:150` (restricted term), `explanation` via `describeGroupFiles` (`intelligence/src/contacts.ts:32`), and `evidence.excerpt` (`index.ts:93`). | **Changed.** Field-level masking, not string search (§4). |
| 12 | Default is verbatim (§14.2) | Product rule: exports are potentially sensitive. | **Changed.** Masked is the default (§4). Flagged for sign-off. |
| 13 | Delivery deletion removes rows by FK cascade (`repository.ts:850` comment) | `PRAGMA foreign_keys` is never set (`grep` over `packages/core/src`). Under the Bun runtime it reads `0` (not verified). | Exports use **no FK** so they survive either way. The cascade gap is a separate risk (§11). |

---

## 1. What an export is

**Rule 1.1 — An export is one immutable row in a new SQLite table, `release_exports`.**
It holds the manifest text and the HTML text exactly as they will be downloaded.

**Rationale.**

- The DB is already the single store for history. Decisions (`decision_records`) and triage (`finding_decisions`) are append-only rows there (`repository.ts:248-345`).
- One store means one backup, one transaction model, and no path handling.
- Storing the HTML bytes matters. A later renderer fix must not rewrite a record that was already handed out.
- Files on disk were rejected. They add path-safety surface and two-store drift. The exports are small. A manifest runs from a few KB to a few MB, and the cap is 16 MiB (rule 1.6).

**Rule 1.2 — Table definition (NEW).** Appended to `SCHEMA` (`repository.ts:248`). It uses `CREATE TABLE IF NOT EXISTS`, so no migration function is needed.

```sql
CREATE TABLE IF NOT EXISTS release_exports (
  id              TEXT PRIMARY KEY,          -- randomUUID(), the record id
  delivery_id     TEXT NOT NULL,             -- NO foreign key, on purpose
  seq             INTEGER NOT NULL,          -- 1-based per delivery, shown as "Record 3"
  created_at      TEXT NOT NULL,             -- ISO-8601, injected by the server
  created_by      TEXT NOT NULL,             -- actor, default "user"
  schema_version  TEXT NOT NULL,             -- "1.0.0"
  kind            TEXT NOT NULL,             -- release_record | review_record
  decision_id     TEXT NOT NULL,
  decision_status TEXT NOT NULL,             -- ready | needs_review | blocked
  run_id          TEXT,
  policy_version  TEXT NOT NULL,
  evidence_detail TEXT NOT NULL,             -- full | masked
  digest          TEXT NOT NULL,             -- integrity digest, 64 hex
  delivery_name   TEXT NOT NULL,             -- copied so history still reads after delivery delete
  manifest_json   TEXT NOT NULL,
  report_html     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_release_exports_seq ON release_exports(delivery_id, seq);
CREATE INDEX IF NOT EXISTS idx_release_exports_created ON release_exports(created_at);
CREATE TRIGGER IF NOT EXISTS release_exports_immutable
  BEFORE UPDATE ON release_exports
  BEGIN SELECT RAISE(ABORT, 'release exports are immutable'); END;
```

- The `seq` index follows the existing `idx_scan_runs_number` pattern (`repository.ts:333`).
- The trigger enforces immutability in the database. A bug in app code cannot rewrite a record.

**Rule 1.3 — Identity.** A record is identified by `id` (UUID). It is shown to people as `Record <seq>` plus the first 12 hex characters of `digest`.

**Rule 1.4 — What a snapshot contains.** One scan run, one release decision, and the triage, requirement and waiver state at the moment of creation:

- The run is the decision's run: `decision.runId`, loaded with `repo.getScanRun`. It includes per-file results and `packageAnalysis` (`scan.ts:119`).
- The decision is `repo.getLatestDecisionRecord` (`repository.ts:1966`).
- Findings come from `repo.listFindingsByRun(run.id)` (`repository.ts:1290`).
- Triage comes from `repo.resolveFindingDecisions` and `repo.listFindingDecisions` (`repository.ts:1442`, `1428`).
- Requirements and files come from `repo.listRequirements` and `repo.listFiles`.

**Rule 1.5 — Atomic read.** The server assembles inputs and inserts the row in one synchronous function with no `await`. SQLite access here is synchronous and the Node event loop is single-threaded, so no scan write or triage write can interleave. The server first refuses when `repo.getActiveScanRun` is non-null (rule 2.3).

**Rule 1.6 — Size cap.** If `manifest_json.length + report_html.length > 16 MiB`, refuse with `413 export_too_large`. Nothing is truncated.

**Rule 1.7 — Later changes never alter an export.**

| Later event | Effect on existing exports |
|---|---|
| New file, removed file, requirement edit, new triage decision | None. The row has no update path and the trigger aborts any `UPDATE`. |
| Re-scan, re-evaluate | None. The record keeps its own `runId`/`decisionId` and embeds its own copy of the data. |
| Delivery deleted (`routes.ts:209`) | None. There is no FK, and `delivery_name` is copied. The row survives. |
| Operator deletes the export | Only through `DELETE /api/exports/:id` (§7). It removes the whole row. It never edits one. |

---

## 2. Which states may be exported

### 2.1 Eligibility (pure function `exportEligibility`, §8)

Checked in this order. The first match decides.

| # | Condition | Result | HTTP / code |
|---|---|---|---|
| 1 | Delivery not found | refuse | `404 not_found` |
| 2 | A scan is QUEUED or SCANNING (`repo.getActiveScanRun`) | refuse | `409 scan_in_progress` (same code as `routes.ts:501`) |
| 3 | No decision was ever recorded | refuse | `409 no_decision` — "Evaluate this delivery first." |
| 4 | Latest decision is `not_evaluated` | refuse | `422 export_not_available` — no verdict exists, so there is nothing to snapshot. |
| 5 | `getDecisionFreshness(id).current === false` (`repository.ts:1982`) | refuse | `409 decision_stale` — "The delivery changed after the last decision. Evaluate again." |
| 6 | status `ready` | **allow** | kind `release_record` |
| 7 | status `needs_review` | **allow** | kind `review_record` |
| 8 | status `blocked` | **allow** | kind `review_record` |

**Rationale for each row.**

- Rows 2 to 5: no verdict, or an unreliable one, cannot be a record. `getDecisionFreshness` already requires fingerprint equality and that the decision's run is the latest settled run, so rule 1.4's data and the decision agree.
- Row 5: stale decisions are refused at creation. They are not exported with a warning. The operator can re-evaluate in one click, so refusing costs little and removes the chance of a misleading record.
- Rows 7 and 8: both are exportable so the operator can hand a colleague the exact open list. They can never read as a pass (§2.2).
- A FAILED run and a COMPLETED_WITH_ERRORS run both produce `needs_review` (`run_failed`, `incomplete_security_coverage`, `coverage_incomplete` in `evaluate.ts`). They are therefore allowed as review records, and carry extra flags (§2.3).

### 2.2 Banner wording carried by every record (NEW constants in `release-record/src/banner.ts`)

The manifest stores the banner text, so an old record keeps its original words. The HTML shows it first, on every printed page, and in the document `<title>`.

| Decision | `banner.code` | Title (exact) | Text (exact) |
|---|---|---|---|
| `ready` | `READY_RECORD` | `READY — release record` | `READY under CAST release policy {policyVersion}. Every condition of that policy was met against inspection run #{runNumber}. This is a statement about recorded evidence. It is not a certification that the delivery is safe, correct or compliant.` |
| `needs_review` | `NEEDS_REVIEW_RECORD` | `NEEDS REVIEW — NOT A RELEASE RECORD` | `CAST has not cleared this delivery. {n} item(s) need a human decision or check. This document records the open items. It does not approve release.` |
| `blocked` | `BLOCKED_RECORD` | `BLOCKED — NOT A RELEASE RECORD` | `A condition of CAST release policy {policyVersion} is not met ({n} blocking condition(s)). This document records why. It does not approve release.` |

- `{n}` is `decision.reviewItems.length` or `decision.blockingConditions.length`.

### 2.3 Flags (derived, stored in `banner.flags[]`, shown as text chips)

| Flag | Set when | Chip text |
|---|---|---|
| `run_failed` | `run.status === "FAILED"` | `Inspection run failed — no coverage claim` |
| `coverage_incomplete` | `run.complete === false` | `Inspection coverage incomplete` |
| `unverified_security_content` | `run.unverifiedSecurityFiles > 0` | `Security-relevant content not verified` |
| `package_analysis_absent` | `run.packageAnalysis === null` | `No package analysis recorded` |
| `package_analysis_incomplete` | `packageAnalysis.complete === false` | `Package analysis incomplete` |
| `waivers_present` | any requirement has `status === "waived"` | `Requirement waivers recorded by operator` |
| `exceptions_present` | `decision.exceptions.length > 0` | `Accepted risks recorded by operator` |
| `evidence_masked` | `options.evidenceDetail === "masked"` | `Evidence details withheld` |

A READY record with waivers or accepted risks still reads READY. The chips make the human acceptances visible beside it.

### 2.4 "Stale" — what it means for an existing record

- A stored record cannot go stale. It always says "snapshot as of {createdAt}". Every HTML page carries this fixed line: `This is a snapshot. Changes to the delivery after {createdAt} are not reflected.`
- The API adds `currentness` to list and summary responses only (never to the artifact):

| `currentness` | Computed as | UI wording |
|---|---|---|
| `matches_current` | `record.decisionId === latestDecision.id` and `freshness.current` | `Matches the delivery as it is now` |
| `superseded` | the delivery exists and the line above is false | `Delivery has changed since this record` |
| `delivery_removed` | the delivery row is gone | `Delivery no longer exists` |

- The UI never shows words like "valid", "approved" or "certified". `matches_current` on a NEEDS REVIEW record still shows the NEEDS REVIEW chip first.

---

## 3. Manifest (JSON, schema version 1.0.0)

**Zod schema location (NEW):** `packages/shared/src/release-record.ts`, exported from `packages/shared/src/index.ts` (next to the other `export *` lines at the end of that file). `shared` is the contract for "anything persisted, returned over HTTP, or written into a report" (`index.ts:1-6`).
**Builder, canonicalization, digest, render and verify:** `packages/release-record` (§8).

### 3.1 Versioning rules

- `schemaVersion` is the literal `"1.0.0"` for this phase.
- Minor versions only add optional fields. Removing a field, renaming it, or changing its meaning needs a new major version.
- A reader of `1.x` accepts any `1.y`. It ignores fields it does not know. It rejects a different major version.
- The writer-side Zod schema is `.strict()`. The verifier does not use Zod. It hashes whatever JSON it is given, so unknown fields are still covered by the digest.

### 3.2 Canonical serialization — `cast-c14n-1`

Digest input is the manifest **without the `integrity` member**, serialized as:

1. Compact JSON, no whitespace.
2. Object keys sorted by UTF-16 code unit order (the default `Array.prototype.sort`).
3. Strings encoded by `JSON.stringify`.
4. Numbers encoded by `JSON.stringify`, and they must be finite. The builder **throws** on `NaN` or `Infinity`. (The engine's own `canonicalize` maps them to `null`, `fingerprint.ts:17`. The record does not hide bad data.)
5. No `undefined`. Absent facts are explicit `null`.
6. Arrays keep their order. The builder sorts them (rule 3.5).
7. UTF-8 bytes.

This is RFC 8785 restricted to the types the manifest uses. It matches the engine's existing `canonicalize` (`fingerprint.ts:11`) for finite values. A parity test asserts `canonicalize(x) === ` the engine's output for fixtures.

**Why re-implement it.** The engine's `canonicalize` is private. `release-engine` must not change (policy and engine are frozen). About 20 lines are duplicated on purpose, and a parity test guards drift.

**Stored and downloaded bytes.** `JSON.stringify` of the key-sorted manifest with 2-space indent plus a trailing `\n`. Because the digest is over the re-parsed canonical form, whitespace never affects it.

### 3.3 Integrity block

```json
"integrity": {
  "algorithm": "sha256",
  "canonicalization": "cast-c14n-1",
  "covers": "manifest without this integrity member",
  "digest": "<64 lowercase hex>",
  "statement": "This digest detects accidental change to this manifest. It does not prove who made the manifest or that it is unmodified: anyone who edits it can recompute the digest. CAST does not sign records."
}
```

### 3.4 Fields

`(NEW)` means the source model has no such field. Everything else is copied from the named source.
"Masked" says what happens when `options.evidenceDetail === "masked"` (§4).

**Top level**

| Field | Type | Source | Masked |
|---|---|---|---|
| `schemaVersion` | `"1.0.0"` | NEW | same |
| `kind` | `"release_record" \| "review_record"` | NEW, from §2.1 | same |
| `recordId` | uuid | NEW (`release_exports.id`) | same |
| `sequence` | int ≥ 1 | NEW (`seq`) | same |
| `createdAt` | ISO-8601 | NEW, injected | same |
| `generator` | `{ name: "cast", version, rendererVersion }` | NEW. `version` is the root `package.json` version (`0.1.0`) (`/api/health` hard-codes `"0.1.0"` at `routes.ts:153`; nothing ties the two, so see section 12). `rendererVersion` is `"1"`. | same |
| `options` | `{ evidenceDetail: "full"\|"masked", createdBy: string }` | NEW | same |
| `masking` | `{ applied: string[], notApplied: string[], warning: string }` or `null` | NEW | set only when masked |
| `banner` | `{ code, title, text, flags[] }` | NEW, §2.2 and §2.3 | same |
| `statement` | fixed string, §3.6 | NEW | same |
| `delivery` | object below | `DeliverySchema` (`index.ts:220`) | partly |
| `provenance` | object below | NEW | same |
| `decision` | `DecisionRecord` verbatim | `decision.ts:79` | same |
| `coverage` | object below | NEW, derived | same |
| `run` | run summary (no `files`) | `ScanRunSchema` (`scan.ts:119`) | same |
| `files` | inventory array | `StoredFile` + `ScannedFile` | same |
| `packageAnalysis` | `PackageAnalysis \| null` plus `gapCheckIds[]` | `package.ts:53`, `packageGaps()` | same |
| `findings` | array | `Finding` (`index.ts:105`) | field masking |
| `operator` | object below | persisted triage and requirements | notes dropped |
| `integrity` | §3.3 | NEW | same |

**`delivery`**

| Field | Source | Masked |
|---|---|---|
| `id`, `name`, `recipient`, `createdAt` | `Delivery` | kept |
| `purpose`, `description`, `brief`, `notes` | `Delivery` | `null` |
| `restrictedTerms` (array) | `Delivery` | `null`, and `restrictedTermsCount` (NEW) is kept |
| `demo` | `Delivery` | kept |

`Delivery.state` and `Delivery.releaseState` are **left out**. `release_state` is a mutable display cache (`repository.ts:1936`). Including it would add a second, unreliable state vocabulary (preflight §9.5). The record's state is `decision.status`.

**`provenance`** (all NEW, assembled from existing ids)

`deliveryId`, `runId`, `runNumber`, `decisionId`, `decisionEvaluatedAt`, `policyVersion`, `deliveryFingerprint` (= `decision.fingerprint`, rule 8 in §0), `freshAtCreation: true` (always true, because rule 2.1 #5 refuses otherwise).

**`coverage`** (NEW, derived by counting; no new judgement)

`runComplete`, `filesTotal`, `filesVerified`, `filesPartial`, `filesUnsupported`, `filesFailed`, `unverifiedSecurityFiles` (all copied from the run), `fileCheckStatusCounts` (count of every `ScannedFile.checks[].status` across files), `packageCheckStatusCounts` (`packageStatusCounts`, `package.ts`).

**`files[]`** — one entry per delivery file, sorted by `path` then `id`

| Field | Source |
|---|---|
| `id`, `name`, `path`, `format`, `extension`, `size`, `sha256`, `status`, `error`, `importedAt` | `StoredFile` (`index.ts:196`) |
| `scan` | `ScannedFile` for this `fileId`, or `null` (a rejected duplicate is not scanned). It holds `status`, `inspectorId`, `verifiedFormat`, `coverage`, `checks[]`, `findingCount`, `limitations`, `error`. |

**`packageAnalysis`** — the stored record unchanged (`checks[]` with `status`, `detail`, `filesConsidered`, `filesExcluded`; `limitations`; `complete`; `recordedAt`), plus `gapCheckIds` = ids from `packageGaps()`. When `null`, the HTML says: `No package analysis was recorded for this run. That is not a statement that the package is consistent.`

**`findings[]`** — the findings of `decision.runId`, sorted by `fingerprint` then `id`

| Field | Source | Masked |
|---|---|---|
| `id`, `ruleId`, `fileId`, `fileName`, `category`, `severity`, `confidence`, `reviewRequired`, `kind`, `limitation`, `runId` | `Finding` | kept |
| `fingerprint` | `findingFingerprint()` (`repository.ts:227`) — NEW on the wire | kept |
| `title`, `explanation`, `recommendedAction` | `Finding` | `null` |
| `evidence[]` = `{ fileId, locator, source, excerpt }` | `Evidence` (`index.ts:93`) | `excerpt` → `null`, rest kept |

`Finding.status` is left out. It is a legacy column (`repository.ts:1326` `setFindingStatus`). Triage lives in `operator`.
`limitation` is kept in both modes. It is an inspector message about what could not be checked, and the record must say that honestly.

**`operator`** — everything a person recorded. Kept apart so a reader never mixes it with CAST's own observations.

| Field | Source | Masked |
|---|---|---|
| `requirements[]` = `{ id, label, required, status, method, confirmed, matchedFileIds, waiverReason, waiverActor, waivedAt, waiverPolicyVersion }` | `Requirement` (`index.ts:145`) | kept |
| `requirements[].description`, `.notes` | `Requirement` | `null` |
| `triage[]` — the effective decision per finding fingerprint in this run, as `{ findingId, fingerprint, ruleId, kind, reason, actor, decidedAt, policyVersion, recordId }` | `resolveFindingDecisions` | kept |
| `triageHistory[]` — every `FindingDecisionRecord` for those fingerprints, oldest first | `listFindingDecisions` (`decision.ts:113`) | kept |

Reasons and waiver text are written by the operator. They are the accountability core and are kept in both modes. The create dialog says so (§7).

### 3.5 Ordering rule

The builder sorts `files` (path, id), `findings` (fingerprint, id), `operator.triage` (fingerprint), and `operator.triageHistory` (`decidedAt`, then id). It leaves other arrays in input order, which is the repository's order. The same input therefore always gives the same canonical bytes.

### 3.6 Fixed statement (`manifest.statement`, shown on every HTML page)

> `CAST record of inspection evidence and operator decisions at one moment. It is not a certification, guarantee, audit or compliance statement. A passing or READY result means only that the stated policy's conditions were met against the stated run. CAST cannot see unrendered pixels, encrypted content, or intent, and anything listed under "What could not be checked" was not verified.`

---

## 4. Sensitive evidence and recipient use

**Rule 4.1 — Two modes, chosen by the operator for each export. The API requires the choice.**

| Mode | What is withheld | Use |
|---|---|---|
| `masked` (**UI default**) | `finding.title`, `.explanation`, `.recommendedAction`, `evidence[].excerpt`, `delivery.purpose/description/brief/notes/restrictedTerms`, `requirement.description/notes` | Sharing with a colleague or recipient |
| `full` | nothing | Internal working copy, or when the operator has judged the content safe to share |

- The API rejects a request with no `evidenceDetail` (`400`). The UI pre-selects `masked`. The choice is stored in `options.evidenceDetail` and shown on every HTML page.
- `full` also requires `acknowledgeSensitive: true` in the request. In the UI that is a checkbox: `I understand this record may contain client data from the delivered documents.`

**Why field-level masking, not string redaction.** Document-derived values reach several fields: `title` (sheet names at `ooxml.ts:1594`; restricted terms at `restricted.ts:150`), `explanation` (package rules print the conflicting values, `contacts.ts:32` `describeGroupFiles`), and `evidence.excerpt` (up to 200 characters, `framework.ts:35`). A search for known terms would miss most of them. Dropping whole fields cannot miss them.

**Rule 4.2 — Masking is honest about what it does not remove.** `masking.applied` lists the removed fields. `masking.notApplied` and `masking.warning` state:

> `Masking removes the fields listed above. It does not remove file names and paths, evidence locators, requirement labels, decision messages, inspector limitation text, or text typed by the operator (triage reasons, waiver reasons). Review the record before sharing it.`

**Rule 4.3 — Masked finding display.** `Rule pdf.metadata.author · metadata · medium · in <file> · at <locator>. Details withheld at export.` The rule id, severity, category, file and locator remain, so the recipient still sees where to look.

**Rule 4.4 — Recipient report versus internal report.** There is no third variant. One manifest and one HTML per export. The mode decides the difference. Header text on the HTML reads `Evidence detail: masked` or `Evidence detail: full — contains document excerpts`. If the operator wants both a masked and a full copy, they create two records.

**Rule 4.5 — Never included, in either mode:** original file bytes, absolute server paths (`SECURITY.md` §6), API keys or env names (§8), or anything from AI providers.

**Rule 4.6 — Leak test is the gate (§9).** The masked output of every synth scenario must contain none of the strings that appear in the corresponding full output's `title`, `explanation`, `recommendedAction` or `excerpt` values.

---

## 5. HTML report

**Rule 5.1 — One file.** The same function output is stored in `release_exports.report_html` and downloaded as-is. It makes no network request and needs no script.

**Rule 5.2 — Required head.**

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{banner.title} — {delivery.name} — Record {sequence}</title>
<style>/* inline only */</style>
```

- No `<script>`, `<link>`, `<iframe>`, `<object>`, `<form>`, event attributes, `@import`, or `url()` that is not a `data:` URI.
- A meta CSP cannot set `frame-ancestors` or `sandbox`. The download endpoint also sends a header CSP (§7).

**Rule 5.3 — Escaping.**

- One function, `escapeHtml(value: string): string`, replaces `& < > " '` and the backtick.
- Every dynamic string passes through it. There is no other path into the HTML. The renderer builds output from string templates whose only interpolations are `escapeHtml(...)` calls or numeric/enum values from a closed set.
- Before escaping, `neutralizeForDisplay` replaces control characters (C0 except tab and newline, plus C1) and bidirectional controls (U+200E, U+200F, U+202A–U+202E, U+2066–U+2069) with a visible token such as `‹U+202E›`. A file named with an RTL override therefore cannot reorder surrounding text.
- Attacker-controlled strings: file names and paths, sheet names, excerpts, titles, explanations, locators, requirement labels, operator reasons, delivery fields. All are escaped.
- The manifest keeps the raw strings. Only the display is neutralized.

**Rule 5.4 — Sections, in this order.** Headings are real `<h1>`–`<h3>`. Tables have `<caption>` and `<th scope>`.

| # | Heading | Content |
|---|---|---|
| 0 | Banner | `banner.title`, `banner.text`, flag chips, snapshot line (§2.4), evidence-detail line (§4) |
| 1 | About this record | Delivery name, recipient, Record `<seq>`, created time and actor, generator and renderer version, policy version, run number and id, decision id, the digest |
| 2 | What this record is, and is not | `manifest.statement` |
| 3 | Release state | Status, then reasons in groups: blocking conditions, review items, accepted risks. Each shows the engine's `code` and `message` (`decision.ts:28`). |
| 4 | What was checked | Run summary and `coverage` counts. Per-file table: file, inspector, status, checks verified/total. Package analysis: all 16 checks with status words. |
| 5 | What could not be checked | `decision.unverifiedAreas`, every check whose status is UNSUPPORTED, SKIPPED or FAILED, run and package `limitations`, and the "no package analysis" line when it applies. If none: `CAST recorded no unverified areas. That is not a claim that everything was inspected.` |
| 6 | What was found | Findings grouped by severity, in `SEVERITY_ORDER` (`index.ts:25`). Rows show rule, file, locator, evidence (or the §4.3 withheld line), CAST's `kind` (verified/inferred). Label: `Observed by CAST`. |
| 7 | Decisions recorded by people | Requirement table (status, method, matched files, waiver reason, actor, time). Triage table (finding, decision, reason, actor, time). Label: `Recorded by a person. Not evidence from CAST.` |
| 8 | File inventory | Name, path, size, format, SHA-256 (full hex, monospace, wraps) |
| 9 | How to verify this record | Text of §6.3, with the verify script in a `<pre>` block |

**Rule 5.5 — Print.**

- `@media print`: black on white, `page-break-inside: avoid` on table rows, `thead { display: table-header-group }`.
- A fixed-position footer repeats on each printed page: `Record <seq> · <banner.title> · digest <first 12 hex> · snapshot, not a certification`.
- No dark-mode styling.

**Rule 5.6 — Accessibility.** Contrast meets WCAG AA for body text. State is always spelled out in words, not colour alone. Layout reflows at narrow widths with no horizontal page scroll. Long hex and file names use `overflow-wrap: anywhere`. Details are not hidden in collapsed sections (collapsed content disappears when printed).

**Rule 5.7 — Print-to-PDF is enough for this phase.** See §11 non-goals. No PDF engine is added.

---

## 6. Verification

### 6.1 Pure library (in `@cast/release-record`, no I/O)

```ts
verifyManifest(text: string): {
  ok: boolean;                // JSON parses, schema major is 1, integrity block present, digest matches
  schemaVersion: string | null;
  expectedDigest: string | null;   // from integrity.digest
  actualDigest: string | null;     // recomputed
  problems: string[];
}
verifyFiles(manifest, observed: { path: string; sha256: string; size: number }[]): {
  results: { path: string; status: "match" | "hash_mismatch" | "size_mismatch" | "missing" }[];
  unlisted: string[];             // observed paths not in the inventory
}
```

`verifyFiles` takes already-computed hashes. Reading and hashing files is the caller's job, which keeps the library free of I/O.

### 6.2 Standalone script for recipients

- `packages/release-record/verify.mjs`: about 60 lines, Node ≥ 18, imports only `node:crypto`, `node:fs`, `node:path`.
- It never imports CAST code.
- Usage: `node verify.mjs record.json [--files <folder>]`
  - Step 1: recompute the digest.
  - Step 2: with `--files`, hash each inventory path found under the folder and compare size and SHA-256.
- Exit codes: `0` all good, `1` digest mismatch, `2` file mismatch, missing file or unreadable input.
- It prints per-file `match`, `MISMATCH` or `missing`, and lists unlisted files. It states in its output that a match proves only that the bytes equal what the manifest lists.
- A parity test (§9) checks that the script and the library agree on every golden fixture.

### 6.3 How the recipient gets the script

The HTML section 9 embeds the exact text of `verify.mjs` in a `<pre>` block, escaped like any other string, plus plain commands:

- Digest: `node verify.mjs record.json`
- Files: `node verify.mjs record.json --files ./delivered-folder`
- Without Node, for one file: `Get-FileHash -Algorithm SHA256 <file>` (PowerShell) or `sha256sum <file>`, compared with the inventory by eye.

A test asserts the embedded text equals the file byte for byte, so the two cannot drift.

### 6.4 What CAST itself does

| When | Check | On failure |
|---|---|---|
| Before insert | `verifyManifest(manifestJson).ok` and `ReleaseRecordManifestSchema.parse` | `500 export_self_check_failed`; nothing is stored |
| On every JSON or HTML download | Recompute the digest of the stored `manifest_json` and compare with the row's `digest` | `500 export_corrupt`; nothing is sent |

- **UI exposure:** none in v1 beyond the digest text and the "Checked on download" status. There is no upload-a-manifest screen. The recipient has no CAST, and the operator can run the script. Reason: a UI verifier adds a file-upload surface and a second code path with no new user value.
- **Honest limit (shown in the HTML and the JSON):** the digest detects accidental change. It does not detect an edit by someone who recomputes it. There is no signature (§11).

---

## 7. API, audit, UI

### 7.1 Endpoints (NEW) — same router, same error envelope `{ error: { code, message } }` (`config.ts:82`)

| Method and path | Purpose | Success | Errors |
|---|---|---|---|
| `POST /api/deliveries/:id/exports` | Create a record from the latest decision | `201 { export: ExportSummary }` | `400 bad_request`, `404`, `409 scan_in_progress`, `409 no_decision`, `409 decision_stale`, `413 export_too_large`, `422 export_not_available`, `500 export_self_check_failed` |
| `GET /api/deliveries/:id/exports` | History for one delivery, newest first | `200 { exports: ExportSummary[] }` | `404` |
| `GET /api/exports` | History across all deliveries (Reports screen), newest first | `200 { exports: ExportSummary[] }` | none |
| `GET /api/exports/:exportId` | One summary | `200 { export: ExportSummary }` | `404` |
| `GET /api/exports/:exportId/manifest.json` | Download JSON | `200` bytes | `404`, `500 export_corrupt` |
| `GET /api/exports/:exportId/report.html` | Download HTML | `200` bytes | `404`, `500 export_corrupt` |
| `DELETE /api/exports/:exportId` | Remove a record entirely | `200 { ok: true }` | `404` |

**Create body** (Zod `.strict()`, in `apps/server/src/export-routes.ts`, like the `FindingDecisionBodySchema` pattern at `routes.ts:121`):

```ts
{ evidenceDetail: "masked" | "full",          // required, no default
  acknowledgeSensitive?: boolean,             // must be true when evidenceDetail is "full"
  actor?: string }                            // trimmed, 1-120, default "user"  (ActorSchema)
```

**`ExportSummary`** (NEW, in `shared`):

```ts
{ id, deliveryId, deliveryName, deliveryExists, sequence, createdAt, createdBy, kind,
  decisionStatus, policyVersion, evidenceDetail, digest, flags: string[],
  currentness: "matches_current" | "superseded" | "delivery_removed",
  manifestBytes: number, reportBytes: number }
```

It never carries the manifest or the HTML. `flags` are read from `manifest.banner.flags`, taken from the stored JSON at read time.

**Rules.**

- The create route takes no verdict, state, file list, or finding data from the client. Everything comes from persisted state, as in `evaluate.ts`.
- `:exportId` must match the UUID pattern before any DB read, else `404`.

**Download response headers:**

```
Content-Type: application/json; charset=utf-8     (or text/html; charset=utf-8)
Content-Disposition: attachment; filename="<name from rule 7.3>"
X-Content-Type-Options: nosniff
Cache-Control: no-store
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox
```

**Server plumbing.** `sendJson` (`router.ts:108`) only does JSON. Add `sendBytes(res, status, headers, body)` and a `RawResponse` result type that `createRequestHandler` (`routes.ts:611`) recognises next to `asRouteResult`. This is the only change to shared server code and belongs to one work item (§10).

### 7.2 Audit events (NEW action strings; existing events and their meaning are unchanged)

All are written with `repo.recordAudit(deliveryId, action, detail, actor)` (`repository.ts:2028`).

| Action | Detail text | Actor | Written when |
|---|---|---|---|
| `release_export_created` | `record=<id> r<seq> kind=<kind> status=<status> detail=<masked\|full> digest=<12 hex>` | request actor | after the insert |
| `release_export_downloaded` | `record=<id> r<seq> format=json\|html` | `user` | before sending bytes |
| `release_export_deleted` | `record=<id> r<seq>` | `user` | after the delete, **only** if the delivery still exists (audit rows hang off the delivery) |

Add three labels to `AUDIT_LABELS` (`DeliveryWorkspace.tsx:24`): `Release record created`, `Release record downloaded`, `Release record deleted`.

Downloads are audited because that is the moment data leaves CAST's control. The preflight audited creation only.

### 7.3 Filename and path safety

- Pattern: `cast-{release|review}-record-{slug}-{status}-r{seq}.{json|html}`
  - `slug`: delivery name lowercased, every run of characters outside `[a-z0-9]` becomes one `-`, trimmed, max 40 characters, fallback `delivery`.
  - `status`: `ready`, `needs-review` or `blocked`.
  - Example: `cast-review-record-aurora-website-launch-needs-review-r2.json`.
- The header uses only the ASCII `filename=` parameter. The slug cannot contain `"`, `;`, CR, LF, `/` or `\`.
- The status is in the name so a NEEDS REVIEW file cannot be mistaken for a release record by its name.
- No file path is built from client input. Content comes only from the DB row looked up by validated id.

### 7.4 UI

**A. "Release record" section in the delivery workspace.**
Placed in `DeliveryWorkspace.tsx` after `ReleaseDecisionPanel` (`:308`) and before the delete block that Phase 4.1 moved to the end (§5.3 of that doc). Component: `ExportPanel.tsx`.

Contents, top to bottom:

1. `<h2>` "Release record".
2. A status paragraph taken from the live decision (`GET /decision`): `Latest decision: NEEDS REVIEW (current). A review record can be created.` When creation is refused, the paragraph states the reason in plain words (no decision, stale, not evaluated, scan running).
3. `<fieldset><legend>Evidence detail</legend>` with two radios: `Masked — withhold finding text, excerpts and brief (default)` and `Full — include document excerpts (may contain client data)`.
4. When Full is chosen, a checkbox `I understand this record may contain client data from the delivered documents.` The button stays disabled in effect until it is ticked.
5. A note: `Masking does not remove file names, requirement labels, or reasons you typed.`
6. Button `Create record` (never "Approve", "Certify" or "Release").
7. A live region (`role="status"`) for the result: `Record 3 created: NEEDS REVIEW, masked.` or the refusal message.
8. History table, caption `Records for this delivery`. Columns: `#`, `Created`, `State`, `Detail`, `Matches delivery now`, `Digest`, `Actions`. Actions: `Download JSON`, `Download HTML` (plain `<a href download>` to the API), and `Delete`.

**B. Reports screen** (`Reports.tsx`) lists `GET /api/exports` in the same table with extra columns `Delivery` (a link to the workspace, or the stored name and `Delivery no longer exists`). The honest empty state stays when there are no rows. Phase 4.1's "Not available yet" copy is replaced. Loading and error states reuse `useAsync` patterns used by the other screens.

**C. Delete record.** Reuses the confirmation pattern of PHASE4.1 §14.2: `role="alertdialog"` with a name and description. Focus moves to `Keep record`. Escape and Enter on Keep return focus to the trigger. Copy: `Delete this record permanently? Copies you already downloaded are not affected.`

**D. Keyboard and accessibility requirements.**

- Everything is native: `<fieldset>`, radios, checkbox, `<button>`, `<a>`, `<table>`. Arrow keys move within the radio group. Tab order follows reading order.
- A disabled create action uses `aria-disabled="true"` plus `aria-describedby` pointing at the reason, so keyboard and screen-reader users can find out why. It ignores activation.
- After Create, focus stays on the Create button. The live region announces the result. The new row has `id="export-<id>"`.
- Every row action has a unique accessible name: `Download JSON, Record 3` and so on.
- State appears as text, not only as a colour chip. `NEEDS REVIEW` chips never use the READY styling.
- Visible 2px focus outline as in the existing app. No horizontal page scroll at 900 px. Digests wrap.

---

## 8. Package and module layout

Ownership is by file. One work item owns each file.

| Layer | Path | Contents | Owner |
|---|---|---|---|
| Contract | `packages/shared/src/release-record.ts` | `ReleaseRecordManifestSchema` (Zod, `.strict()`), `ExportSummarySchema`, enums (`ReleaseRecordKind`, `EvidenceDetail`, `ExportCurrentness`) | WI-1 |
| Contract | `packages/shared/src/index.ts` | one added line: `export * from "./release-record.js";` | WI-1 |
| Pure | `packages/release-record/package.json`, `tsconfig.json`, `tsconfig.test.json` | Copy the shape of `packages/release-engine/package.json`. Dependencies: `@cast/shared`, `zod`. | WI-1 |
| Pure | `…/src/types.ts` | `ReleaseRecordInput`, `ExportRefusal` | WI-1 |
| Pure | `…/src/eligibility.ts` | `exportEligibility(decision, ctx)` per §2.1 | WI-1 |
| Pure | `…/src/banner.ts` | banner and statement constants, flag derivation | WI-1 |
| Pure | `…/src/canonical.ts` | `canonicalize`, `sha256Hex` (`node:crypto` only, like `fingerprint.ts:8`) | WI-1 |
| Pure | `…/src/mask.ts` | field-level masking per §4 | WI-1 |
| Pure | `…/src/manifest.ts` | `buildManifest(input): { manifest, manifestJson, digest }`; sorts per §3.5; validates with Zod | WI-1 |
| Pure | `…/src/html.ts` | `renderReportHtml(manifest): string`, `escapeHtml`, `neutralizeForDisplay` | WI-1 |
| Pure | `…/src/verify.ts` | `verifyManifest`, `verifyFiles` | WI-1 |
| Pure | `…/verify.mjs` | standalone recipient script; embedded text constant `VERIFY_SCRIPT_SOURCE` in `src/verify-source.ts` | WI-1 |
| Pure | `…/src/index.ts`, `…/src/fixtures.ts`, `…/src/*.test.ts`, `…/test/golden/*` | public exports, frozen-clock fixtures, tests, golden files | WI-1 |
| Store | `packages/core/src/release-exports.ts` | class `ReleaseExportStore(db)`: `insert`, `get`, `list`, `listByDelivery`, `delete`, `nextSeq`. No update method. | WI-2 |
| Store | `packages/core/src/repository.ts` | **only** an appended SQL block in `SCHEMA` and `readonly exports` attached in the constructor | WI-2 |
| Store | `packages/core/src/index.ts` | export the store | WI-2 |
| Assemble | `apps/server/src/release-export.ts` | `createReleaseExport(repo, deliveryId, options, now)`: reads state, calls `exportEligibility`, `buildManifest`, `renderReportHtml`, `verifyManifest`, then inserts and audits — one synchronous function | WI-2 |
| Routes | `apps/server/src/export-routes.ts` | `registerExportRoutes(router, app)`, body schema, filename rule, `currentness` | WI-2 |
| Routes | `apps/server/src/routes.ts` | one call to `registerExportRoutes`, and the `RawResponse` branch in `createRequestHandler` | WI-2 |
| Routes | `apps/server/src/router.ts` | `sendBytes`, `RawResponse` | WI-2 |
| Server tests | `apps/server/src/export.test.ts` (API), `packages/core/src/release-exports.test.ts` | | WI-2 |
| Web | `apps/web/src/screens/ExportPanel.tsx` (new), `apps/web/src/screens/Reports.tsx`, `apps/web/src/api.ts`, `apps/web/src/screens/DeliveryWorkspace.tsx`, `apps/web/src/format.ts` (+ `format.test.ts`) | | WI-3 |
| Docs and verification | `docs/RELEASE_RECORD.md` (format spec, normative), edits to `ARCHITECTURE.md`, `DECISIONS.md`, `SECURITY.md`, `docs/PHASE5-VERIFICATION.md`, `apps/web/e2e/release-record.journey.mjs` | | WI-4 |

**Purity rule (checkable).** `packages/release-record/src` must not import `node:fs`, `node:http`, `node:sqlite`, `bun:*`, `@cast/core`, or `@cast/release-engine`. It may import `@cast/shared`, `zod`, and `node:crypto`. A test greps its own sources for these imports and fails if any appear.

**`DeliveryWorkspace.tsx`, `Reports.tsx` and `api.ts` are modified in the working tree by Phase 4.1.** WI-3 must not start until that work is committed. This is the one real cross-worker collision.

---

## 9. Test plan

Runner: `bun test` (`package.json` `"test"`). Browser journey: a Playwright script run with system Chrome, as in PHASE4.1 §14.4. The web app has no component-test harness, so this is not part of `bun test`.

### 9.1 Unit — `packages/release-record`

| # | Test | Asserts |
|---|---|---|
| U1 | Golden manifests: READY, NEEDS REVIEW, BLOCKED, FAILED-run, masked variant | `buildManifest(fixture)` equals the committed `test/golden/*.manifest.json` byte for byte (frozen `createdAt`, fixed ids) |
| U2 | Golden HTML for the same five | `renderReportHtml` equals `test/golden/*.report.html` |
| U3 | Canonicalization | key order is irrelevant; arrays keep order; `NaN`/`Infinity` throw; no `undefined`; unicode and astral characters; `-0`; large ints |
| U4 | Parity with the engine | `canonicalize(x)` produces the same SHA-256 as `fingerprintOf(x)` (`fingerprint.ts:38`) for 20 finite fixtures |
| U5 | Digest | changing any one byte of any field changes the digest; reformatting whitespace does not; the `integrity` member is excluded |
| U6 | Verify | accepts the golden files; rejects a tampered field, a truncated file, a wrong major version, a missing integrity block; `verifyFiles` returns `match`, `hash_mismatch`, `size_mismatch`, `missing`, and lists unlisted files |
| U7 | Script parity | `verify.mjs` run as a child process agrees with `verifyManifest` on every golden fixture and on three tampered variants, with the exit codes in §6.2 |
| U8 | Embedded script | `VERIFY_SCRIPT_SOURCE` equals the contents of `verify.mjs` byte for byte |
| U9 | Escaping / XSS fixtures | Delivery name, file name, sheet name, locator, excerpt, title, explanation, requirement label, triage reason and waiver reason each set to `<script>alert(1)</script>`, `"><img src=x onerror=alert(1)>`, `</style><script>`, `javascript:`, `&amp;`, a backtick, a RTL override (U+202E), a NUL, and a 5,000-character unbroken string. The HTML contains none of those as markup; the CSP meta tag is present; the output has no `<script`, `<link`, `<iframe`, `<object`, `<form`, ` on\w+=`, `http://`, `https://` outside the visible text of escaped strings. Parse the output with a strict tokenizer (or `DOMParser` in the browser journey) and assert the element set equals the allow-list |
| U10 | Masking | in `masked` mode `title/explanation/recommendedAction/excerpt/brief/notes/description/restrictedTerms` are `null`; `masking.applied` lists exactly those; the HTML shows the §4.3 line |
| U11 | Leak test | for each `@cast/synth` scenario in a fixture run, no string from the full output's withheld fields appears anywhere in the masked manifest or HTML (case-insensitive substring, minimum length 4) |
| U12 | Eligibility | table from §2.1, one case per row, including precedence (scan running beats stale) |
| U13 | Banner | exact titles and texts from §2.2; a NEEDS REVIEW or BLOCKED record never contains the substrings `READY under` or `release record` outside `NOT A RELEASE RECORD`; flag derivation for each flag in §2.3 |
| U14 | Immutability of the input | deep-freeze the input; `buildManifest` neither mutates it nor aliases arrays into the output; later mutation of the input object leaves an already built manifest unchanged |
| U15 | Ordering | shuffled inputs give identical bytes |
| U16 | Purity | the import-grep rule in §8 |

### 9.2 Store and API integration — `apps/server/src/export.test.ts`, `packages/core/src/release-exports.test.ts`

Boot with `createApp` on a temp dir and ephemeral port, as `http.test.ts:~23-35` does. Build deliveries from `@cast/synth` scenarios.

| # | Test | Asserts |
|---|---|---|
| A1 | Create from READY | `201`; row exists; `kind=release_record`; digest equals `verifyManifest` of the downloaded JSON |
| A2 | Create from NEEDS REVIEW and from BLOCKED | `201`; `kind=review_record`; banner texts and flags per §2 |
| A3 | Refusals | no decision → `409 no_decision`; `not_evaluated` → `422`; stale (after adding a file) → `409 decision_stale`; scan running → `409 scan_in_progress`; unknown delivery → `404` |
| A4 | Body validation | missing `evidenceDetail` → `400`; `full` without `acknowledgeSensitive` → `400`; unknown key → `400`; actor over 120 characters → `400` |
| A5 | Immutability | create a record; then add a file, remove a file, edit a requirement, record triage, re-scan, re-evaluate; the JSON and HTML bytes and the digest are identical to the first download |
| A6 | Delivery deletion | delete the delivery; the record still downloads; `deliveryExists=false`; `currentness=delivery_removed`; run with both `PRAGMA foreign_keys=ON` and `OFF` |
| A7 | DB-level immutability | a raw `UPDATE release_exports …` throws; the store has no update method |
| A8 | Currentness | `matches_current` right after create; `superseded` after any content change or re-evaluation |
| A9 | Download headers | content type, `attachment` filename per §7.3, `nosniff`, `no-store`, CSP; filename for a delivery named `"; rm -rf / ..\x\r\n` is a safe slug |
| A10 | Corruption | edit `manifest_json` directly in the DB (test-only); download returns `500 export_corrupt` and sends no body |
| A11 | Audit | `release_export_created`, `_downloaded`, `_deleted` rows with the exact detail format; existing event rows are unchanged in count and text for the same sequence of calls |
| A14 | List endpoints | ordering newest first; per-delivery list excludes other deliveries; `GET /api/exports` includes records of deleted deliveries |
| A15 | Path safety | `GET /api/exports/..%2f..%2fx/manifest.json` → `404`; non-UUID ids → `404` |
| A17 | Delete export | removes the row; later GET → `404`; audit written only when the delivery exists |

### 9.3 Real-browser journey — `apps/web/e2e/release-record.journey.mjs`

Fresh scratch data dir, real API, system Chrome. Keyboard only unless stated.

| # | Step | Asserts |
|---|---|---|
| B1 | Build a READY delivery from a clean synth scenario (Scenario C cannot reach READY, PHASE4.1 §12.1), evaluate, open the Release record section | Section present; status text says READY (current) |
| B2 | Tab to the radios, keep Masked, Tab to Create, press Enter | Live region reads `Record 1 created: READY, masked`; focus is still on Create; one new table row |
| B3 | Download JSON and HTML through the row links | Both files saved; names match §7.3; run `verify.mjs` on the JSON: exit `0`; edit one byte: exit `1` |
| B4 | Open the saved HTML via `file://` | 0 network requests; 0 console errors; the banner text is the first visible text; CSP meta present; `document.scripts.length === 0` |
| B5 | Print emulation (`page.emulateMedia({ media: "print" })`) and `page.pdf()` | The footer text is present; the PDF has more than one page for a dense delivery and the footer text appears on each page |
| B6 | Plant XSS strings in the delivery name, a file name, a requirement label and a triage reason (through the API); create a Full record | Opening the HTML shows the strings as text; no dialog fires; `document.querySelectorAll("script,img,iframe").length === 0` |
| B7 | Create a NEEDS REVIEW record (dense delivery) | Banner title reads `NEEDS REVIEW — NOT A RELEASE RECORD`; the string `READY` does not appear as a standalone state word in the title or banner |
| B8 | Add a file after creating a record | Record row shows `Delivery has changed since this record`; Create is disabled with the stale reason; the old record still downloads, identical bytes |
| B9 | Reports screen | Shows all records, links to the delivery; after deleting the delivery the row remains and says `Delivery no longer exists` |
| B10 | Delete a record by keyboard | Dialog opens with focus on `Keep record`; Escape returns focus to the trigger; confirm removes the row |
| B11 | Widths 1440, 1280, 900 | `document.documentElement.scrollWidth <= innerWidth` on the workspace and Reports; 0 console errors; 0 failed requests |
| B12 | Full mode flow | Create is not possible until the acknowledgement checkbox is ticked; the Full record's HTML contains an excerpt; the Masked record of the same state does not |

---

## 10. Implementation breakdown (for the conductor)

Order: WI-1 → WI-2 → WI-3 → WI-4. WI-2's store class and table (`release-exports.ts`, SQL) may start in parallel with WI-1 once `shared/release-record.ts` is merged, but the item boundaries below keep each file under one owner.

**Global gates for every item:** `bun test`, `bun run typecheck` (all workspaces) and `bun run build` pass. No change to `packages/release-engine/**`, `docs/RELEASE_POLICY.md`, `INSPECTION_RULES.md`, or `PACKAGE_INTELLIGENCE_RULES.md`. No file outside the item's owned paths.

| WI | Title | Owns (paths) | Depends on | File-based acceptance |
|---|---|---|---|---|
| **WI-1** | Contract and pure record package | `packages/shared/src/release-record.ts`, one line in `packages/shared/src/index.ts`, all of `packages/release-record/**` | none | (a) Files in §8 "Pure" and "Contract" rows exist. (b) `bun test packages/release-record packages/shared` passes including tests U1–U16. (c) Golden files exist: `packages/release-record/test/golden/{ready,needs-review,blocked,failed-run,masked}.manifest.json` and `.report.html`. (d) `node packages/release-record/verify.mjs packages/release-record/test/golden/ready.manifest.json` exits `0`. (e) `grep -rE "node:fs\|node:http\|node:sqlite\|bun:\|@cast/core\|@cast/release-engine" packages/release-record/src` returns nothing. |
| **WI-2** | Store, assembly, routes, audit | `packages/core/src/release-exports.ts`, `packages/core/src/repository.ts` (SCHEMA block and constructor line only), `packages/core/src/index.ts`, `apps/server/src/release-export.ts`, `export-routes.ts`, `routes.ts` (register call and raw branch), `router.ts` (`sendBytes`), tests `apps/server/src/export.test.ts` and `packages/core/src/release-exports.test.ts` | WI-1 merged | (a) The files exist. (b) `bun test apps/server packages/core` passes with the A-series tests, with the pre-existing tests unchanged in count (573 before plus the new ones, none removed). (c) With the server running on scratch data, `curl -X POST …/api/deliveries/<id>/exports -d '{"evidenceDetail":"masked"}'` returns `201` and `curl -OJ …/api/exports/<id>/manifest.json` produces a file that `verify.mjs` accepts. (d) `sqlite3 <db> "UPDATE release_exports SET kind='x'"` fails with `release exports are immutable`. |
| **WI-3** | Web: Release record section, Reports history | `apps/web/src/screens/ExportPanel.tsx`, `Reports.tsx`, `api.ts`, `DeliveryWorkspace.tsx` (mount point and 3 `AUDIT_LABELS`), `apps/web/src/format.ts`, `format.test.ts` | WI-2 merged **and** Phase 4.1 committed | (a) The files exist and `ExportPanel` is imported by `DeliveryWorkspace.tsx`. (b) `bun run build` succeeds. (c) `apps/web/src/format.test.ts` covers state wording, currentness wording, and filename slug display helpers. (d) A scratch-data run shows the section, creates a record and lists it on `/reports` (screenshots saved outside the repo; their paths are listed in WI-4's verification file). |
| **WI-4** | Format doc, journey, verification, doc updates | `docs/RELEASE_RECORD.md`, `docs/PHASE5-VERIFICATION.md`, `apps/web/e2e/release-record.journey.mjs`; edits to `docs/ARCHITECTURE.md` (§7, §10 table, §11 table: RELEASE column), `docs/DECISIONS.md` (D28 onward), `docs/SECURITY.md` (new section: exports) | WI-3 | (a) The four files exist. (b) `docs/PHASE5-VERIFICATION.md` lists B1–B12 each with a result and a command. (c) Final numbers recorded: `bun test` pass count, typecheck 9/9 plus the new workspace, build exit code. (d) `git diff --stat` shows no change to `packages/release-engine/**` or `docs/RELEASE_POLICY.md`. (e) `ARCHITECTURE.md` no longer says RELEASE is "not built". |

---

## 11. Risks, open questions, non-goals

### 11.1 Needs a human decision

These three differ from the preflight's recommendations. Everything else in this spec is settled.

1. **BLOCKED records are allowed** (preflight: refuse). They exist so the operator can document why a delivery was held. Banner and filename both say `blocked`/`NOT A RELEASE RECORD`. Switching to "refuse" is one row in the eligibility table (§2.1 #8).
2. **Masked is the default** (preflight: verbatim). The API still requires an explicit choice.
3. **Manifest carries no live "stale" flag** (preflight: `stale: true`). Staleness is a read-time API field.

### 11.2 Risks

| Risk | Detail | Mitigation |
|---|---|---|
| Masking is incomplete by design | File names, locators, requirement labels, decision messages and operator-typed text stay. A sheet name in a *locator* may carry a client term. | Stated in the record (§4.2) and in the dialog. Leak test U11 covers the removed fields only. |
| Existing cascade gap (not caused by this phase) | `deleteDelivery` comments say FK cascade removes children (`repository.ts:850`), but `foreign_keys` is never enabled (no `PRAGMA` in `packages/core/src`). Under Bun it reads `0`, so rows in `files`, `findings`, `finding_decisions` and `audit_events` may remain after a delivery is deleted, including evidence excerpts. Not verified end to end. | Out of scope. Record it in the Phase 5 verification file. A separate fix is advisable. Exports do not depend on it (A6 runs both settings). |
| `delivery_name` is copied to the table | It remains after the delivery is deleted. | Purpose is history readability. The operator can delete the record. |

### 11.3 Non-goals

- **No signing** and no timestamping authority. The digest detects accidental change only (§3.3). Signing needs key custody, which a no-auth local tool does not have.
- **No cloud, upload, email or sharing.** The operator moves the files.
- **No original files** in any export. The inventory lists names, sizes and SHA-256 only. A handoff archive is a later decision.
- **No PDF engine.** Print-to-PDF from the HTML is enough for this phase: the HTML has a print stylesheet and a repeating footer (§5.5, B5), and a PDF engine would add a large dependency and a second renderer to keep honest. Revisit only if recipients need a PDF with embedded fonts or page numbers.
- **No change to release policy v1.0.0**, the engine, inspectors or package intelligence. No new hard blocks. Export never creates, changes or implies a verdict.
- **No auto-approve, auto-waive or auto-select.** The export reads recorded facts and creates nothing a person did not choose.
- **No upload-and-verify screen** and no record-to-record diff.
- **No fix** for the shell remount on navigation, the aggregate Findings screen, or the cascade gap.


---

## 12. Review rulings (2026-12-09)

These rulings answer `docs/reviews/PHASE5-SPEC-REVIEW.md`. Where they conflict with sections 0 to 11, they win. Citation fixes from review item 9 were applied in place above.

- **R1 (review 1, blocker): masked mode is an allow-list.** Every free-text string field in the manifest is replaced in masked mode by `null`, or by the engine code plus a fixed sentence. The fields are `detail`, `message`, `limitation`, `error`, `limitations[]`, `title`, `explanation`, `recommendedAction`, `excerpt`, `brief`, `notes`, descriptions and `restrictedTerms`. Kept: ids, codes, enums, counts, statuses, file names, file sizes, SHA-256, rule ids, timestamps, and operator triage and waiver reasons (kept as written; the record says so). `masking.notApplied` lists the kept free-text field paths. The leak test scans every string in the masked output.
- **R2: HTML digest.** The row and the summary gain `report_sha256` (SHA-256 of the HTML bytes). The HTML states it is derived from the manifest and that the manifest digest is the source of truth. CAST never calls the HTML "verified".
- **R3 and cut 17: no delete in v1.** No `DELETE` route, dialog or delete audit event. `seq` is never reused. The table gets a `BEFORE DELETE` trigger as well as `BEFORE UPDATE`. Wording is "UPDATE and DELETE are blocked by trigger", not "immutable" absolutely. Deleting a delivery must not be blocked, so there is still no foreign key.
- **R4 and cut 19: no download audit.** The only audit event is `release_export_created`, written only when the delivery exists.
- **R5: `verify.mjs --files` path safety.** It rejects absolute paths, drive letters, `..` and NUL. The resolved path must stay inside the folder. It skips symlinks. It strips control characters from printed output. Each case has a test.
- **R6: finding fingerprint.** Present only in full mode. Masked mode uses `findingId`.
- **R7: leak test split.** The real-scan leak test moves to WI-2. WI-1 keeps a hand-built masking test.
- **R8: test location.** Tests live in `packages/release-record/test/`, not `src/`, so the purity grep over `src/` is clean.
- **R10: banners.** READY text: "CAST found no blocking condition and no open review item under policy {v} against inspection run #{n}. Operator waivers and accepted risks are listed below." Titles: "Inspection record - READY", "Inspection record - NEEDS REVIEW - NOT A RELEASE APPROVAL", "Inspection record - BLOCKED - NOT A RELEASE APPROVAL". File names: `cast-inspection-record-<slug>-r<seq>-<status>.json` and `.html`.
- **R11: size.** The cap uses `Buffer.byteLength` (in the server, WI-2): 16 MiB per record, 50 records per delivery.
- **R12: verify and canonical rules.** `verifyManifest` rejects duplicate keys. Docs say the digest is over canonical JSON, not the file's SHA-256. The builder rejects numbers above 2^53, `-0` and lone surrogates.
- **R13: Host and Origin check** for export routes. Belongs to WI-2.
- **Cuts.** One kind only (no `release_record` / `review_record` enum; the state comes from the decision status). No `triageHistory`, `gapCheckIds`, `rendererVersion` or single-record GET. `verify.mjs` is not embedded in the HTML: the HTML shows the command, and the script ships in `packages/release-record/verify.mjs` and the docs. Golden files exist for manifests only. The HTML is tested with targeted assertions: banner is the first visible text, CSP meta present, no `<script`, `<link`, `<iframe`, `<img`, `<object`, `<form` or `on*=`, and every XSS fixture is escaped.
- **Confirmed decisions.** BLOCKED records are allowed with a banner. Masked is the default and an explicit choice is required. Staleness is computed at read time and never stored.
- **Version constant.** `generator.version` is a constant in the release-record package. It is not tied to `/api/health`.
