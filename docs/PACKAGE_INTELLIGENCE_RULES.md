# CAST — Package Intelligence Rules (as built)

**Phase 4** · package `@cast/intelligence` v0.1.0 · normative for rule ids,
coverage statuses and findings · implementation:
`packages/intelligence/src`. Architecture and orchestration are described in
`ARCHITECTURE.md`; release semantics stay in `RELEASE_POLICY.md`.

Individual inspection tells us what each file contains. Package intelligence
tells us whether those files make sense together.

---

## 1. Scope

Package intelligence is a deterministic, evidence-only reading of a delivery as a
whole. It runs inside the same scan run, after every file inspection has settled
and before the run settles.

- **Pure.** No HTTP, no React, no SQLite, no filesystem, no AI. The caller hands
  in a validated, normalized view (files, requirements, brief, bounded per-file
  text extraction); rules return findings + per-check coverage + limitations.
- **Deterministic.** Same input ⇒ same checks, same findings, same order. No
  clocks, no randomness, no network, no model.
- **Not a verdict.** Package findings are ordinary findings. Only the release
  policy turns them into NEEDS REVIEW / BLOCKED / READY (see §9).
- **Honest about gaps.** A check that could not run is UNSUPPORTED, SKIPPED or
  FAILED with a reason — never PASSED, and never silently omitted. Zero findings
  is not "consistent"; it means the checks that ran found no contradiction.

The package answers questions the per-file inspectors cannot: identity, dates,
contacts, money, versions, duplicates, scope and package shape. It never
re-inspects a file's internals: format risk, macros, JavaScript and encryption
remain the inspectors' business.

## 2. Pipeline

```
Zod boundary (parsePackageAnalysisInput)
  → normalize input (file order: position, then id)
  → build per-file views (bounded text, metadata, name tokens, parsed filename)
  → evaluate every declared check, in catalog order
  → enforce finding invariants + per-rule cap
  → deterministic findings order (catalog order, then first evidence file)
  → PackageAnalysisResult { findings, checks, rulesApplied, limitations, complete }
```

- A rule that throws becomes a **FAILED** check whose `detail` records the error;
  the run still receives a complete coverage record.
- Declared-but-unimplemented checks resolve to **UNSUPPORTED** (never a pass).
- `rulesApplied` lists the checks that reached PASSED or FINDINGS.

## 3. Coverage model

Every one of the **16 declared checks** produces exactly one
`PackageCheckResult` with a status from the shared coverage model, a human
detail, and two counters:

| Status | Meaning in package intelligence |
|---|---|
| **PASSED** | The check ran and found no contradiction among the files it could examine. |
| **FINDINGS** | The check ran and produced at least one finding. |
| **UNSUPPORTED** | The check could not assess anything: no extractable text, no readable metadata, no comparable pair. |
| **SKIPPED** | Running the comparison would be meaningless: no brief vocabulary, no declared recipient, no requirements. |
| **FAILED** | The rule failed to evaluate; the error is recorded and a limitation is added. |

- `filesConsidered` — non-rejected files that had at least one of the check's
  declared inputs (name/hash checks can consider every file; text checks only
  files with extracted text; metadata checks only files with readable metadata).
- `filesExcluded` — non-rejected files the check could not examine.
- `complete` — true only when **all** checks are PASSED or FINDINGS.
- Rejected duplicates are evidence, never rule targets.

The UI shows the catalog in four subsections (brief · version · cross-file
consistency · anomalies), including checks that did not run and why.

## 4. Catalog (16 checks, no padding)

All findings are `kind: verified`, `reviewRequired: true`, `fileId: null`, and
evidence source `package-intelligence`. No rule may declare Critical; the
maximum is High.

| # | Rule id | Subsection | Severity | Inputs | Finding title |
|---|---|---|---|---|---|
| 1 | `package.brief.unrelated_file` | Brief | low | brief, requirements, names, text | Potentially unrelated file |
| 2 | `package.brief.draft_deliverable` | Brief | low | brief, requirements, names | Draft delivered for a final deliverable |
| 3 | `package.version.competing_finals` | Version | medium | names | Multiple potential final versions detected |
| 4 | `package.version.draft_alongside_final` | Version | low | names | Draft delivered alongside its final |
| 5 | `package.identity.client_conflict` | Consistency | **high** | text, metadata | Client names conflict across files |
| 6 | `package.identity.recipient_mismatch` | Consistency | medium | brief, text, metadata | Files name a different client than the declared recipient |
| 7 | `package.identity.project_conflict` | Consistency | medium | text | Project names conflict across files |
| 8 | `package.dates.deadline_conflict` | Consistency | medium | text | Deadlines conflict across files |
| 9 | `package.dates.metadata_conflict` | Consistency | low | metadata, names | Metadata dates are inconsistent with the stated revision order |
| 10 | `package.contacts.email_conflict` | Consistency | low | text | Contact email addresses point at different organizations |
| 11 | `package.contacts.phone_conflict` | Consistency | low | text | Phone numbers conflict across files |
| 12 | `package.financial.total_conflict` | Consistency | medium | text | Total amounts conflict across files |
| 13 | `package.financial.currency_mismatch` | Consistency | low | text | Labeled amounts use different currencies |
| 14 | `package.duplicate.near_content` | Version | medium | text, hashes | Duplicate content detected |
| 15 | `package.anomaly.unmapped_file` | Anomalies | low | requirements, names | Unmapped file |
| 16 | `package.anomaly.unexpected_type` | Anomalies | low | names | Unusual file type |

`package.duplicate.near_content` sits in the Version subsection because a
duplicate is a version claim ("this is the same deliverable twice"); its rule id
stays in the `package.duplicate` namespace.

## 5. How content is read (the false-positive boundary)

Package rules never mine prose. They read **explicitly labeled fields**, document
properties, filenames and hashes:

- **Labels** (line-anchored, longest label first, separator `:` `-` `–` `—`, or a
  space for phrase labels such as "Prepared for"):
  - client — `Prepared for`, `Addressed to`, `For the attention of`,
    `Client name`, `Bill to`, `Sold to`, `Customer`, `Client`, `Account`, `Attn`
  - project — `Project name`, `Project title`, `Project`, `Engagement`, `Campaign`
  - deadline — `Delivery date`, `Submission date`, `Deadline date`, `Deadline`,
    `Due date`, `Date due`, `Due`
  - email — `E-mail address`, `Email address`, `E-mail`, `Email`, `Contact email`
  - phone — `Telephone number`, `Phone number`, `Contact number`,
    `Mobile number`, `Telephone`, `Phone`, `Mobile`, `Tel`, `Cell`
  - total — `Grand total`, `Total amount`, `Total due`, `Amount due`,
    `Invoice total`, `Total`
- **Document properties**: OOXML core properties (author, last modified by,
  company, created, modified) and PDF Info metadata. The Office `Company` property
  is stored in `docProps/app.xml` as `<Company>` or `<ap:Company>`; it is matched by XML
  local name (`Company` or `company`) (DEF-1, fixed in `3b15c29`). A single-word label such as `Account` or `Customer`
  counts only when a delimiter follows it, so "Account number (see instructions)"
  is not a client statement (DEF-2, fixed in `3b15c29`). Details:
  `eval/DEF-FIX-REPORT.md`.
- **Filenames**: parsed into a base (what the deliverable is) and markers (what
  the name claims about it: final / draft / revision / copy / counter).
- **Content hashes**: `sha256` per stored file, including visible rejection
  records.

Values that say nothing are dropped rather than compared: placeholders
(`[Client name]`, `{{client}}`, `xxx`), generic words (`TBD`, `N/A`, `Client`,
`Project`, `Deadline`, `Your company`, `Insert name`), non-names, and dates that
cannot be read unambiguously. A dropped value that might matter is recorded as a
limitation (for example an ambiguous `03/04/2026`).

## 6. Rule details

### 6.1 `package.brief.*`

**`package.brief.unrelated_file`** (low, confidence 0.6, category Scope)

- Builds one token set from the delivery name, recipient, brief and every
  requirement label/description. Needs **≥ 5** meaningful terms; otherwise the
  check is SKIPPED (running it on an empty brief would manufacture findings).
- Compares each non-rejected file that is **not already matched to a
  requirement**, using its name tokens plus the first 20 000 characters of
  extracted text. Files with **fewer than 3 tokens** are ignored.
- Fires only on **zero shared tokens**; one shared term is enough to stay silent.
  Wording: "Potentially unrelated file … a prompt to check scope, not a verdict."
- Files with no extractable text: known text-free asset types (images, fonts,
  media, design sources, ZIP) are reported as *not assessed*; other formats add
  an explicit limitation. Neither becomes "unrelated".

**`package.brief.draft_deliverable`** (low, confidence 0.7, category Scope)

- Fires only when the brief **or a requirement** literally states a final
  deliverable (`final` / `finals`) **and** at least one draft-named file exists
  whose filename base has **no final sibling**.
- If a base has a final, `package.version.draft_alongside_final` owns the pair —
  no double reporting.
- Never marks a requirement missing and never confirms a match; the requirement
  workflow remains authoritative.

### 6.2 `package.version.*` — filename intelligence only

Filename parsing (`names.ts`) is deliberately narrow:

- Markers: final (`final`, `finalised`, `finalized`, `approved`, `signed`,
  `issued`, `revised`, `updated`, `latest`), draft (`draft`, `wip`, `rough`,
  `provisional`), copy (`copy`, `copie`, `kopie`, `duplicate`, `dup`), revision
  (`v2`, `v2.1`, `rev2`, `r4`, `version5`), copy counters (`report (1).pdf`,
  `report [3].docx`, trailing bare numbers in multi-token names).
- A base with no meaningful tokens (`final.pdf`) is never grouped.
- Generic bases (`document`, `doc`, `file`, `untitled`, `scan`, `image`, `img`,
  `output`, `export`, `temp`, `tmp`, `test`, `sample`, `template`, `copy`) are
  never grouped — two unrelated generics must not read as two versions of one
  deliverable.
- `v1.2` consumes its minor token; legal suffixes do not participate (names
  only).

**`package.version.competing_finals`** (medium, confidence 0.7, category Version)

- Same parsed base + **≥ 2 final-marked files** ⇒ one finding per base.
- Wording: **"Multiple potential final versions detected."** The finding says
  explicitly that CAST has not chosen between them; content is not compared to
  decide which is newer. Evidence cites each candidate by name.

**`package.version.draft_alongside_final`** (low, confidence 0.7, category
Version)

- Same parsed base + **exactly one final** + **≥ 1 draft** ⇒ one finding citing
  the final and the drafts.
- Suppressed when the base has ≥ 2 finals (already reported as competing
  finals): one base produces at most one version finding per run.

### 6.3 `package.identity.*`

Organization values are canonicalized: text before any address/list separator,
legal suffixes stripped (`Inc`, `Ltd`, `LLC`, `GmbH`, `BV`, `Pty`, …),
case/diacritics/whitespace normalized. `Northwind Traders Ltd.` equals
`northwind traders`; `Northwind` and `Contoso` are always different.

**`package.identity.client_conflict`** (high, confidence 0.85, category
Consistency)

- Compares labeled client statements **and** the OOXML/PDF company property.
- The company property is **weak evidence** (it names the file's author
  organization, not necessarily the client). It counts only when it differs
  from an explicit labeled client statement in **another** file. Property vs
  property never conflicts, and a property vs a labeled client in the same file
  never conflicts (D38).
- Fires when **≥ 2 distinct canonical values** occur across **≥ 2 files**.
- Evidence: one entry per distinct value, citing a file, its locator
  (`word/document.xml paragraph 3, line 2`, `document properties (company)`) and
  the printed value.
- An unlabeled client name in prose is never attributed.

**`package.identity.recipient_mismatch`** (medium, confidence 0.8)

- Compares labeled client values with the declared delivery recipient. The
  company property is never a source here (weak evidence, D38).
- Fires when at least one labeled client value differs from the recipient.
- Absence of any labeled client is not a mismatch. No recipient ⇒ SKIPPED.

**`package.identity.project_conflict`** (medium, confidence 0.8)

- Same shape as client conflict for labeled project statements. Prose is never
  attributed to a project.

### 6.4 `package.dates.*`

**`package.dates.deadline_conflict`** (medium, confidence 0.8)

- Compares only explicit label+date pairs. Accepted unambiguous forms:
  `YYYY-MM-DD`, `3 November 2026`, `November 3, 2026`, and numeric
  `DD/MM/YYYY`/`MM/DD/YYYY` **only when one component is > 12**.
- `03/04/2026` is never guessed: it becomes a recorded limitation and is not
  compared.
- Fires when ≥ 2 distinct calendar days occur across ≥ 2 files.

**`package.dates.metadata_conflict`** (low, confidence 0.6)

- Within one parsed filename base: a final-named file whose modification
  timestamp is **earlier** than a draft-named file it is supposed to supersede.
- Wording: "Metadata dates are inconsistent with the stated revision order …
  a question, not a verdict." Timestamps can be rewritten by exports and copies.
- SKIPPED/UNSUPPORTED territory: with no readable metadata the check reports
  UNSUPPORTED, never a vacuous PASS.

### 6.5 `package.contacts.*`

**`package.contacts.email_conflict`** (low, confidence 0.7)

- Compares labeled email addresses **by domain**. Two people at one company are
  not a conflict; different organizations under labeled contact fields are.
- Evidence cites the domain values and their files.

**`package.contacts.phone_conflict`** (low, confidence 0.65)

- Compares labeled phone numbers on their **last 8 digits**; a leading `00`
  international prefix is normalized to match `+`. Different spacing and national
  vs international forms of one number are treated as equal.

### 6.6 `package.financial.*`

**`package.financial.total_conflict`** (medium, confidence 0.8)

- Reads labeled totals with an explicit currency symbol or ISO code, converts to
  minor units (cents), and compares **within one currency**. Different currencies
  are a currency question, not a total conflict.
- Unlabeled numbers (dates, quantities, line items) are never treated as money.

**`package.financial.currency_mismatch`** (low, confidence 0.8)

- Fires when labeled totals use **≥ 2 currencies**.
- Symbols map to their most common ISO code (`$` → USD); a dollar symbol used for
  another dollar currency is not distinguishable here (stated limitation).

### 6.7 `package.duplicate.*`

**`package.duplicate.near_content`** (medium, category Version)

Two deterministic paths:

1. **Identical bytes** — files sharing a `sha256`, including the visible
   rejection record created when an identical import is refused. Byte identity is
   reported with hash evidence and confidence 1. Exact duplicates are rejected at
   import (not stored twice), so this path usually cites a stored file plus its
   rejection record.
2. **Near-identical text** — token-set Jaccard overlap **≥ 0.9** on extracted
   text, with at least **40 tokens** per document. Confidence 0.9 at ≥ 0.97
   overlap, otherwise 0.75. Short documents are excluded: 12 shared words are not
   duplication.

Candidate pairs are capped at 2000; the uncounted pairs are recorded as a
limitation ("duplicate content may exist among them"). Files whose text cannot be
extracted are compared by hash alone.

### 6.8 `package.anomaly.*`

Both rules are informational, low severity, and make no security claim. The
per-file inspectors remain the security authority; the hard-block catalog is not
touched.

**`package.anomaly.unmapped_file`** (low, confidence 0.6, category Scope)

- Requires at least one requirement; otherwise SKIPPED with a recorded limitation.
- A file counts as mapped if an operator confirmed a match, or if its name tokens
  recall at least **0.5** of a requirement's label/description tokens.
- Otherwise: "Unmapped file" — nothing in the delivery record accounts for it.
  Not a claim that the file is wrong.

**`package.anomaly.unexpected_type`** (low, confidence 0.7, category Anomaly)

- Extension allowlist for expected document and creative-asset formats (PDF,
  Office, OpenDocument, RTF, CSV, text, SVG, images, EPS, design sources, common
  media).
- Anything else — executables, scripts, archives, unknown binaries, or no
  extension — is reported as an unusual file type for scope review. Whether it is
  dangerous is the inspectors' question; this rule never blocks.

## 7. Evidence and finding identity

- Every package finding has `fileId: null` and at least one evidence entry; each
  entry carries its own `fileId`, locator and excerpt. Cross-file findings cite
  **every participating file** (one entry per distinct value/group, capped).
- Per file, a repeated labeled field is deduplicated to its first locator, so
  headers/footers cannot multiply evidence.
- Excerpts are normalized and bounded (≤ 160 characters where text is used).
- `findingFingerprint` uses `ruleId + fileId(null) + fileSha256(null) + sorted
  evidence (fileId, locator, excerpt)`. Deterministic extraction ⇒ stable
  fingerprints across rescans ⇒ triage decisions carry over; changed evidence
  produces a new fingerprint, so old triage cannot silently apply.

## 8. Determinism, ordering and caps

- Files are ordered by `position`, then id. Findings are ordered by catalog
  order, then first evidence file id. Checks are returned in catalog order.
- Rules never read the clock, randomness, locale or network.
- Caps are recorded, never silent:

| Limit (default) | Value | Behaviour when reached |
|---|---|---|
| `maxTextCharsPerFile` | 200 000 chars | first N chars analyzed; limitation names the file and cap |
| `maxTextCharsTotal` | 2 000 000 chars | later files analyzed with the remaining budget (or not at all); limitation per file |
| `maxCandidatePairs` | 2 000 pairs | remaining pairs not compared; limitation states how many |
| `maxFindingsPerRule` | 10 findings | excess findings dropped; limitation states how many |
| `maxEvidencePerFinding` | 8 entries | excess evidence dropped; limitation states how many |

Extraction itself has separate budgets in `packages/inspectors/src/text.ts`
(PDF 300 pages; plain text 16 MiB; XML part 8 MiB; XML aggregate 64 MiB;
metadata part 1 MiB). Extraction never throws: unreadable, encrypted,
over-budget or unsupported content becomes `extractable: false` plus a reason,
which the engine surfaces as a package limitation and as excluded files on the
affected checks.

## 9. Release integration (no policy change)

- Every package rule is `reviewRequired` and at most High severity; none is
  Critical and none is in the hard-block catalog.
- An open package finding therefore lands in `finding_needs_decision` →
  **NEEDS REVIEW**. It can never silently stop a release, and it can never
  silently release one.
- Triage (resolve / dismiss / accept risk) uses the existing append-only
  `finding_decisions` machinery with reason, actor and policy version.
- Policy v1.0.0 is unchanged; there is no new READY endpoint and no
  package-specific exception.

## 10. What package intelligence never does

- No LLM, no semantic matching, no summarization, no chat, no external API.
- No document modification and no file rewriting.
- No automatic selection of a final version.
- No automatic confirmation or rejection of a requirement.
- No OCR, no decryption, no execution of embedded content.
- No severity above High, no Critical finding, no hard block.
- No finding without evidence, and no PASS for a check that could not run.

## 11. Known limitations (stated, not hidden)

- **Labeled data only.** A client name, deadline, contact or total stated in free
  prose without one of the labeled forms is invisible to these rules.
- **Extracted text only.** Encrypted PDFs, image-only pages, legacy binary
  containers (`.doc`, `.xls`, `.ppt`, `.msg`, …), unsupported formats and
  over-budget content are excluded and reported; no OCR is performed.
- **Filename-only version reasoning.** A final renamed outside its base, or a
  draft named without a draft token, is not detected. Content is never compared
  to decide which candidate is newest.
- **Metadata is weak evidence.** Modification timestamps can be rewritten by
  exports and copies; the metadata rule is low severity and always for review.
- **Organization canonicalization is conservative.** Legal suffixes and address
  tails are normalized; abbreviations, trading names and transliterations are not
  matched.
- **Duplicate detection is textual.** Paraphrased documents are not duplicates;
  identical binaries are visible only through the import rejection record.
- **Scope rules are prompts, not findings of fact.** "Potentially unrelated",
  "Unmapped file" and "Unusual file type" ask the operator to confirm; they never
  change requirement state on their own.
- **Completeness ≠ correctness.** `complete: true` means every declared check
  ran; it does not mean the package is right. A delivery can be consistent and
  still be the wrong delivery.

---

*Rule ids and statuses are stable. Adding, removing or re-scoping a check
requires the declaration in `PACKAGE_CHECKS`, the rule registration in
`PACKAGE_RULE_LIST`, tests, and an update to this document — in the same commit.*
