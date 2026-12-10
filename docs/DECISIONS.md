# CAST — Technical Decisions

Record of the meaningful product, security and cost decisions taken during design and
implementation, with the reasoning behind each.

---

## D1. Greenfield TypeScript monorepo, no reuse from FLUX

**Decision:** Build CAST as a fresh TypeScript project. The only reusable asset identified
in the environment was `Desktop\FLUX` (the WARP ecosystem's `Idea → Code` product), which
is a terminal CLI coding agent with a completely different runtime, dependency set and
concerns. Nothing in it transfers to CAST beyond brand philosophy.

**Reason:** Reusing unrelated code would cost more than it saves and would blur product
boundaries. FLUX stays untouched.

## D2. Bun for package management and dev scripts, Node-compatible output

**Decision:** Use Bun (`bun install`, `bun run`, `bun test`) for developer workflow, and
keep the server code Node-compatible (no Bun-only runtime APIs) so the backend runs on
Node as well.

**Reason:** Bun is already installed (1.4.4) and gives fast installs and a built-in test
runner. Node-compatibility keeps deployment/hosting options open and avoids lock-in to a
single runtime for the processing layer that handles untrusted files.

## D3. Two-process architecture: API server + SPA frontend, developed separately

**Decision:**
- `apps/server` — typed HTTP API, file ingestion, inspection orchestration, persistence.
- `apps/web` — React SPA (Vite) with the CAST design system.

**Reason:** Clear separation between application logic and presentation, matching the
requirement for clean layering between API, application logic and inspection engines. A
dev proxy keeps development seamless; production build serves static assets from the
server.

## D4. Local persistence: SQLite via a thin typed data layer, no external DB

**Decision:** Persist deliveries, files, findings, decisions and audit events in a local
SQLite file inside the app's data directory. No database server, no cloud.

**Reason:** Delivery history and auditability genuinely benefit from durable storage
(audit trail, rescans, manifests). SQLite is embedded, transactional, requires no
infrastructure, and matches the "runs locally" constraint.

## D5. File inspection core as a workspace package with a registry of inspectors

**Decision:** `packages/inspectors` (plus `archive`, `intelligence`, `ai`, `reports`,
`core`, `shared`) — but only where it genuinely improves maintainability. A single
`Finding` model, a single rule-catalog vocabulary, and one normalization step shared by
every inspector.

**Reason:** The brief explicitly asks for independent inspectors with a common interface,
not one enormous function. Splitting archives, intelligence, AI and reports keeps each
concern testable in isolation.

**Status at HEAD 6981e0d:** the `ai` and `reports` packages were never built. The package set is
`shared`, `core`, `inspectors`, `archive`, `release-engine`, `intelligence`, `release-record` and `synth`.

## D6. ESM + workspace-internal imports compiled per app (no bundler for server)

**Decision:** Strict TypeScript, ESM, `tsc` build for the server. The web app uses Vite.

**Reason:** Predictable, reproducible builds with minimal configuration; Vite is the
modern standard for React SPAs and gives fast HMR.

## D7. ZIP archives are parsed in memory with hard safety limits — never `unzip` to disk

**Decision:** Read ZIP central directory ourselves (via a maintained library with
explicit bounds), enforce: max entry count, max uncompressed (per-entry and total)
size, max compression ratio, max nesting depth (ZIP-in-ZIP), sanitized entry names
(traversal / absolute / drive-letter / UNC rejected), and never extract to arbitrary
paths.

**Reason:** ZIP content is fully attacker-controlled. This is the highest-risk import
surface in the product (zip bombs, path traversal, malicious filenames).

**Status at HEAD 6981e0d:** the limits exist in `packages/archive/src/limits.ts` (ratio 200:1, 10,000 entries,
256 MiB per entry, 1 GiB total). Nested ZIPs are not opened at all, so no nesting-depth limit is needed. ZIP is read only inside OOXML files.

## D8. AI is optional and evidence-grounded; deterministic path must work without it

**Decision:** All inspection, package intelligence, and release decisions function with
zero AI configured. AI adds brief parsing assistance, contextual explanations and
cross-file inference — always schema-validated and marked `inferred`.

**Reason:** The product promise is evidence, not AI assertion. It also keeps the local-
only mode genuinely useful (no network dependency).

**Status at HEAD 6981e0d:** the optional AI layer was never built. Only the "works with zero AI" half of this decision is in the code.

## D9. API keys only via environment variables, never stored

**Decision:** Provider config references environment variable *names* (like FLUX does).
No key values are persisted to disk, logs, manifests or reports.

**Reason:** Standard secret-handling practice; matches WARP ecosystem conventions.

**Status at HEAD 6981e0d:** no provider config exists, so there are no key names or values anywhere in the code. This is a rule for a future AI layer.

## D10. Fixture-driven testing with programmatically generated synthetic documents

**Decision:** Generate test documents (PDF/DOCX/XLSX/PPTX/PNG/ZIP) in code so tests are
reproducible and don't depend on checked-in binary blobs with unclear provenance.

**Reason:** Deterministic tests, reviewable fixtures, no licensing questions, and the
demo package is built the same way.

## D11. Fixtures are generated, never hand-crafted findings

**Decision:** The demo (ACME branding package) plants *real conditions* in synthetic files
(speaker notes, hidden sheet, version ambiguity, missing deliverable) and lets the
inspection engine discover them. No demo-specific hardcoding in inspectors.

**Reason:** A fake finding would undermine the product's central claim.

## D12. Design identity: typography-led, dark, restrained; motion tells the story

**Decision:** Deep charcoal surfaces, warm white type, single restrained accent, thin
borders, strong typographic hierarchy, purposeful motion (files → structured package →
verified release). CAST wordmark is independent; WARP does not appear in UI.

**Reason:** Required by the brief; also the correct positioning for a professional trust
tool.

## D13. Local-only default; external AI transmission is an explicit opt-in

**Decision:** File bytes never leave the machine by default. If the user enables an
external provider, the UI discloses exactly what may be sent (extracted text excerpts +
structured findings, not original files).

**Reason:** The product processes confidential documents; privacy is a first-class
feature, not a footnote.

**Status at HEAD 6981e0d:** there is no external provider and no opt-in. File bytes never leave the machine because the product makes no outbound call.

## D14. No authentication for the local MVP

**Decision:** The local prototype runs as a single-user tool on localhost.

**Reason:** Brief explicitly says no accounts/auth needed for v1. Documented as a known
limitation in SECURITY.md (whoever can reach the port has full access).

## D15. Release decisions are a pure engine, never AI

**Decision:** Release verdicts (`READY` / `NEEDS REVIEW` / `BLOCKED` / `NOT_EVALUATED`)
are computed by a pure deterministic module (`@cast/release-engine`) with no
React, HTTP, SQLite or AI dependency. A snapshot in, a decision out, with the
policy version recorded on every decision.

**Reason:** The verdict is an auditable statement about evidence, not an opinion. A
deterministic engine can be reasoned about, versioned and reproduced; an LLM
verdict could not.

## D16. Confirmed absence vs. insufficient evidence is the block/review boundary

**Decision:** BLOCKED comes from *explicit operator facts* and *unresolved
hard/Critical conditions* only — never from ambiguity. NEEDS REVIEW is the honest
state for "we could not establish this" (incomplete security coverage,
unverified mandatory requirements). A decision record is appended, never
overwritten; any mutation invalidates it and re-evaluation is required.

**Reason:** Confusing "not verified" with "not present" would either block good
deliveries or, worse, certify deliveries that were never checked. The distinction
keeps both errors honest.

## D17. Restricted-term scanning is a content comparison, not a claim of clearance

**Decision:** The restricted-term scan compares genuinely extracted text
(NFKD-normalized, case-folded) against the operator's list, emits
`restricted.term` findings with evidence excerpts, and emits an explicit
`restricted.scan` limitation for anything it cannot scan. A hit is a fact; a
miss is never presented as proof of absence.

**Reason:** Security tooling that over-claims is worse than one that under-claims. Every
surface the scan cannot see is reported, so the operator decides with full
knowledge of the blind spots.

## D18. Policy is versioned and explicit

**Decision:** Blocking behavior lives in one versioned `ReleasePolicy` object
(hard blocks by rule id, exception rules, waiver permission, coverage
requirement). Every decision records the policy version that produced it.

**Reason:** A historical decision must remain reproducible. When the policy
changes, prior decisions are re-interpretations only under the old policy — never
silently restated.

## D19. Requirement verification is deterministic-suggestion plus human-confirm

**Decision:** Filename-token matching proposes candidates (score ≥ 0.5, matched
tokens); the operator confirms, manually associates, marks missing, waives or
flags needs-review. Matched / missing / waived / needs-review are recorded as
operator facts with attribution.

**Reason:** Filenames hint at contents; they do not prove contents. A deterministic
suggestion with an explicit human confirm is honest; auto-matching would fabricate
evidence.

## D20. Package intelligence is a pure, deterministic package — not an AI feature

**Decision:** Package-level analysis lives in `packages/intelligence` with no HTTP,
React, SQLite, filesystem or AI access. The server normalizes the delivery and
bounded per-file extraction into a validated input; the package returns findings,
per-check coverage and limitations. Deterministic rules only — no LLM, no semantic
similarity, no summarization.

**Reason:** Package intelligence is evidence about evidence. Making it a pure
function keeps it testable, replayable and honest, and keeps the future AI layer a
consumer of deterministic output rather than a substitute for it.

## D21. Package findings reuse the existing finding model, with a null file

**Decision:** A package finding is an ordinary `Finding` with `fileId: null`,
`runId` set, `kind: verified`, and an evidence array in which every entry cites its
own file, locator and excerpt. No second finding system, no separate table, no
package-only triage path.

**Reason:** Cross-file claims must be as auditable as per-file claims. Reusing the
model gives package findings the same triage, fingerprinting, release flow and audit
trail — and forces each finding to prove which files it is about.

## D22. Only explicitly labeled fields are compared

**Decision:** Cross-file rules read a fixed set of labeled fields ("Client:",
"Deadline:", "Total:", contact labels), document properties, filenames and hashes.
Free prose is never attributed to a client, project, date, contact or amount.
Placeholders, generic words and ambiguous dates are dropped and, where relevant,
reported as limitations.

**Reason:** Prose mining produces confident nonsense: a disclaimed client name in a
footer becomes a "conflict". Labeled extraction is narrow by design, and the cost of
missing an unlabeled statement is stated rather than hidden.

## D23. Version intelligence never chooses the deliverable

**Decision:** Filename parsing groups files by base and marks finals, drafts,
revisions and copies. Two or more finals produce "Multiple potential final versions
detected"; the finding states CAST has not chosen between them. Content is never
compared to rank versions.

**Reason:** A tool that silently picks the newest-looking file can deliver the wrong
one with confidence. Naming the ambiguity is the honest act; the operator owns the
choice.

## D24. Package analysis never changes requirement state

**Decision:** Brief rules may flag a potentially unrelated file or a draft delivered
where a final was stated, but they never confirm a match, mark a requirement missing,
waive it or reset it. The requirement workflow remains the only authority.

**Reason:** Requirement state is an operator fact with accountability. Letting a
heuristic mutate it would launder a guess into a recorded fact.

## D25. Package coverage is its own record; silence is never success

**Decision:** Every run records exactly one `package_analysis` with one result for
each of the 16 declared checks (PASSED / FINDINGS / UNSUPPORTED / SKIPPED / FAILED),
plus limitations, `rulesApplied` and `complete`. A check that could not run is never
PASSED; zero findings is not presented as "consistent"; resource caps and unreadable
content are recorded, never silently dropped.

**Reason:** Individual inspection already refuses to treat silence as success.
Package-level analysis makes broader claims, so it must be at least as explicit about
what it could not see.

## D26. No release-policy change; package findings are review-required

**Decision:** Every package rule is `reviewRequired` and at most High severity; none
is Critical and none is added to the hard-block catalog. An open package finding
therefore yields NEEDS REVIEW through the existing engine, and triage decisions carry
over by the existing fingerprint (`ruleId + null file + null hash + sorted evidence`).
Policy v1.0.0 is unchanged and there is no new READY endpoint.

**Reason:** A new class of analysis must not silently acquire blocking power. If a
package rule ever deserves a hard block, that is a security decision requiring
documented justification and its own tests — not a side effect of adding a rule.

## D27. Package analysis runs inside the run, only after per-file inspection settles

**Decision:** The scan service runs package analysis after every file inspection has
settled and before the run settles, persisting it with the run. A FAILED run runs no
package analysis; a partial individual run is reflected as incomplete package
coverage, never as an apparently complete package reading. Re-scanning recomputes the
analysis; it is never merged across runs.

**Reason:** A package claim built on half-inspected files would be exactly the kind
of confident-but-unfounded conclusion CAST exists to prevent.

## D28. A release record is an immutable snapshot built by a pure package

**Decision:** The record is built by `@cast/release-record` (`buildManifest`,
`renderReportHtml`, `verifyManifest`), which does no I/O and imports neither core nor the
release engine. The server reads persisted state and passes it in. The builder reads no
clock or id; the caller supplies them. The same input gives the same bytes. The record
embeds its own copy of the data, so later changes to the delivery never alter it.

**Reason:** Matches the engine precedent (pure package, server assembles). Bytes that were
handed out must not change when a renderer or the delivery changes.

## D29. Records state evidence; they never certify

**Decision:** Banner titles are `Inspection record - READY`, `... - NEEDS REVIEW - NOT A
RELEASE APPROVAL` and `... - BLOCKED - NOT A RELEASE APPROVAL`. Every record carries a fixed
statement that it is not a certification. NEEDS REVIEW and BLOCKED records are allowed so an
operator can document why a delivery was held. A `not_evaluated` or stale decision, or a
running scan, refuses creation. Policy v1.0.0 is unchanged.

**Reason:** CAST states recorded evidence. A record must never read as an approval.

## D30. Staleness is computed at read time, never stored

**Decision:** The manifest has no "stale" member. Whether a record still matches the
delivery is worked out when records are listed. Creation requires a fresh decision.

**Reason:** A stored artifact cannot change, so a stored stale flag would be wrong.

## D31. Masked is the default mode, and masking is an allow-list

**Decision:** Evidence detail is `masked` or `full`, and the caller must choose. In masked
mode every free-text field passes through `maskText` or `maskList` and becomes `null`.
Kept as written: ids, codes, enums, counts, statuses, file names, paths, SHA-256 values,
evidence locators, requirement labels, delivery name and recipient, and operator-typed
reasons. The record lists both sets in `masking.applied` and `masking.notApplied`, with a
warning.

**Reason:** Document-derived values reach many text fields. Dropping whole fields cannot
miss one the way a string search can. Operator reasons are the accountability core.

## D32. The integrity digest is over canonical JSON and detects accidental change only

**Decision:** `integrity.digest` is SHA-256 of the manifest without `integrity`, in
canonical form `cast-c14n-1` (compact, keys sorted by UTF-16 code unit, arrays in order).
It is not the SHA-256 of the file. The canonicalizer throws on `NaN`, `Infinity`, `-0`,
integers beyond 2^53 and lone surrogates. The verifier rejects duplicate keys. Records are
not signed.

**Reason:** Whitespace and key order must not change the digest, and bad data must fail
loudly. Signing needs key custody that a local, no-auth tool does not have.

## D33. Recipients verify with a standalone script

**Decision:** `packages/release-record/verify.mjs` needs only Node 18 and built-in modules,
imports no CAST code, and checks the digest and, with `--files`, the file inventory. Exit
codes: 0 good, 1 manifest invalid or digest mismatch, 2 file or input problem. It rejects
unsafe inventory paths, ignores symbolic links, and cleans control characters in output.
The HTML shows the commands; the script is not embedded in it.

**Reason:** A recipient has no CAST. A short script with no dependencies is easy to read and trust.

## D34. The HTML report is derived, escaped through one function, and script-free

**Decision:** The HTML is rendered from the manifest, is not covered by the digest, and says
so. It has no script, link, iframe, object, form or image elements, a restrictive CSP meta
tag, and a print footer. Every dynamic string passes through `escapeHtml`, which also turns
control and bidirectional characters into visible tokens. No PDF engine is added.

**Reason:** Document-derived strings are hostile input. One escape path is easy to test.
Print-to-PDF is enough for this phase.

## D35. Deleting a delivery removes its child rows explicitly, including audit rows

**Decision:** `deleteDelivery` deletes scan results, package analysis, finding decisions,
decision records, findings, scan runs, requirements, files and audit events for the delivery,
then the delivery, in one transaction. It does not rely on `PRAGMA foreign_keys`, which is
never enabled. Audit rows are deleted, as the declared `ON DELETE CASCADE` intended; no
delete audit event is written (ruling R3). `release_exports` is never deleted.

**Reason:** Without this, evidence excerpts stayed in the database after a delete. Enabling
the pragma would change behaviour for every existing database; explicit deletes do not.

## D36. Audit events are append-only by trigger; delivery delete passes through a guard table

**Decision:** `audit_events` has `BEFORE UPDATE` (always aborts) and `BEFORE DELETE` triggers.
The delete trigger aborts unless a row for the event's `delivery_id` exists in
`audit_delete_guard`. `deleteDelivery` inserts that row at the start of its transaction and
removes it before COMMIT, so the guard never persists and a rollback discards it. The database
also gets an `integrity_check` on every open (refuse to run on failure) and
`PRAGMA user_version` = 1 (older DBs are upgraded in place by the existing idempotent steps;
a newer version is refused). The version is now 2 (D37).

**Reason:** SQLite triggers cannot read temp tables or connection state, so a guard table is
the smallest way to allow the D35 delete and nothing else. Alternatives rejected: dropping and
re-creating the trigger inside the delete (schema change per call, risky on failure) and
removing audit deletion (breaks D35). Limit: anyone with raw database access can drop the
triggers; this guards against bugs and accidents, not a hostile editor.
## D37. Deleting a delivery leaves one minimal deletion record (supersedes D35/D36 in part)

**Decision:** The purge in D35/D36 stays: files, findings, decisions and audit rows go.
`deleteDelivery` also inserts one row into `deletion_records` in the same transaction:
delivery id, deletion time, actor (default `user`, max 120), optional reason (max 500).
No names, contents or findings. `BEFORE UPDATE` and `BEFORE DELETE` triggers abort, as on
`release_exports`. `PRAGMA user_version` is now 2; the table is created by the existing
idempotent schema step, so older databases open unchanged. `DELETE /api/deliveries/:id`
accepts an optional JSON body `{actor, reason}`. `GET /api/deletions` lists the rows.

**Reason:** Owner decision on F4: the deletion must stay provable without keeping evidence.
Limit: anyone with raw database access can drop the triggers. The row is not signed.

## D38. The Company property is weak identity evidence

**Decision:** Since the Company property became readable (DEF-1), it is marked weak in
`packages/intelligence/src/labels.ts` and handled in `rules/identity.ts`.
(a) It is not a source for `identity.recipient_mismatch`.
(b) It never raises `identity.client_conflict` against another property.
(c) It still raises `client_conflict` when it differs from an explicit labeled client
statement in another file, so the D1/D3/D4 true positives still fire.
Severities, release policy v1.0.0, fingerprints and the release engine are unchanged.

**Reason:** The property names the file author's organization. On 30 real public files it
caused 19 recipient_mismatch and 2 client_conflict findings that no delivery owner would
treat as errors (`docs/eval/DEF-FIX-REPORT.md` section 4). Owner rule: prefer explicit
identity fields; ambiguous evidence stays ambiguous, neither passing silently nor raising High.

**Limit:** A real property that differs from a labeled client in another file still raises
High (eval package D2). That follows (c) and is a known trade-off.
