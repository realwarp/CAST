# Real-document evaluation of the 16 package checks

Date: 2026-12-10. Repo HEAD at start: `bd6cd5a`. Product code was **not** changed.
Scope: `docs/PACKAGE_INTELLIGENCE_RULES.md`, `packages/intelligence`, run through the
shipped text extractor (`packages/inspectors`) the same way `apps/server/src/scan.ts` does.
No server was started. No document was uploaded anywhere.

## 1. What this is, and what it is not

- It is a **small, controlled** run on public documents: 30 real files (PDF 8, DOCX 13, XLSX 6, PPTX 3) and 27 derived files, in 33 packages.
- It is **not** an accuracy measurement. There is **no overall accuracy figure**. Counts are per check, from a few packages each. One more package could move any number.
- It is **not** customer data. Every real file is a public form, template or contract text. See `corpus-manifest.json` (source URL, licence, SHA-256, description).
- Documents are **not committed**. They are in `<HOME>\.kiro\crew\scratch\real-eval\` (`corpus/`, `derived/`).
- Real client deliveries may behave differently (invoices, branded decks, scanned pages).

## 2. Method

1. Download public files. Survey their extracted text for labelled fields (`survey.ts`, no checks run).
2. Write expectations from a human reading of each package: `EXPECTED.md`.
   Commit order: commit `7423a31` (plan, packages, expectations) was made **before** `run.ts` was first run.
   `EXPECTED.md` mtime: 2026-12-10 20:22:59 IST. `run.ts` was created and first run after that. `EXPECTED.md` was **not edited after the run**; its errors are listed in section 6.
3. Build derived files (`derive.ps1`). Run `run.ts` (33 packages, each analysed twice to test determinism).
4. Compare findings and statuses to expectations.

Definitions: TP = finding matches expectation. FP = finding where none was expected. Miss = expected finding absent.
Rows below are **raw** (against `EXPECTED.md` as written). Section 6 explains rows that were wrong expectations, not product behaviour.

### Source classes

| Class | Meaning | Packages |
|---|---|---|
| Real | Public document, unchanged (real names unless stated) | R1 to R12 |
| Derived-edit | Real DOCX plus one inserted labelled line (invented values), or a changed Company property | D1 to D16 |
| Derived-rename | Unchanged real bytes under a new name; one ZIP wrapping a real PDF | N1 to N5 |

### Synthetic coverage that already exists (not repeated)

`packages/intelligence/src/engine.test.ts`, `labels.test.ts`, `names.test.ts`, `rules/*.test.ts` (generated text and names, built with `testing.ts`), plus
`@cast/synth` documents. What this run adds: real file formats, real extraction, real prose for false positives.
What it cannot add: real positives for checks 5 to 13 (below).

## 3. Per-check results (raw counts)

"Real" = positives or benign cases that use real content. "Derived" = positives that rely on a derived file.
Counts: TP / FP / Miss across all packages that expect or produce that rule.

| # | Check | Expected | TP | FP | Miss | Not run | Real evidence | Derived evidence |
|---|---|---|---|---|---|---|---|---|
| 1 | `brief.unrelated_file` | 2 | 0 | 0 | 2 | 22 SKIPPED (brief under 5 terms) | R4: 4 files vs 11 terms, 0 flagged; the tax form and health deck both share at least one common word with the brief | none |
| 2 | `brief.draft_deliverable` | 1 | 1 | 0 | 0 | none | R5: real filename `sustainable-warmth-mou-draft.docx`; brief says "final" (scenario brief is mine) | none |
| 3 | `version.competing_finals` | 1 | 1 | 0 | 0 | none | none | N1 (renamed real bytes) |
| 4 | `version.draft_alongside_final` | 3 | 3 | 0 | 0 | none | none | N2, N3, N4 (renamed real bytes) |
| 5 | `identity.client_conflict` | 3 | 2 | 1 | 1 | none | **FP** on R2 (two real IRS forms, High severity); no real positive exists | TP D1, D3. **Miss D4** (company property, defect DEF-1) |
| 6 | `identity.recipient_mismatch` | 1 | 1 | 2 | 0 | 2 SKIPPED (no recipient, as expected) | **FP** on R1 and R2 | TP D1; D3 SKIPPED as expected |
| 7 | `identity.project_conflict` | 1 | 1 | 0 | 0 | none | R1, R3: real prose lines starting "Project ..." produced no finding (correct, benign) | TP D5; D6 benign passed |
| 8 | `dates.deadline_conflict` | 1 | 1 | 0 | 0 | none | none | TP D7; D8 benign passed; D9 ambiguous `03/04/2026` not compared and recorded as a limitation |
| 9 | `dates.metadata_conflict` | 1 | 1 | 0 | 0 | none | real modified dates of the Welsh index files (2025-07-21 vs 2025-08-11), names changed | TP N3; N4 benign passed |
| 10 | `contacts.email_conflict` | 1 | 1 | 1 | 0 | none | **FP-by-intent** on R5: one real file has two labelled addresses of two different public bodies | TP D10; D11 benign passed |
| 11 | `contacts.phone_conflict` | 1 | 1 | 0 | 0 | none | none | TP D12; D13 benign passed (+44, 0044, national form) |
| 12 | `financial.total_conflict` | 1 | 1 | 0 | 0 | none | none | TP D14; D15, D16 benign passed |
| 13 | `financial.currency_mismatch` | 1 | 1 | 0 | 0 | none | none | TP D16 |
| 14 | `duplicate.near_content` | 6 | 5 | 2* | 1* | none | R6 identical bytes TP; R7 three revisions TP (3 pairs); R9 two licence variations TP; R10, R11 benign passed | N3, N4 report the same real spreadsheets (see section 6) |
| 15 | `anomaly.unmapped_file` | 9 | 9 | 2 | 0 | 27 SKIPPED (no requirements in package) | **FP** R3 (`msc-core-terms...` vs "Model services contract core terms") and R5 (`...mou-draft...` vs "Final MOU") | TP N5 (4) |
| 16 | `anomaly.unexpected_type` | 3 | 3 | 0 | 0 | none | all real pdf/docx/xlsx/pptx passed | TP N5 (`.exe`, `.zip`, no extension) |

\* Rows 14 FP and Miss are wrong expectations, not product behaviour. Adjusted: 5 TP, 0 FP, 0 Miss on those packages.

Other measured facts:

- **Determinism**: 33 of 33 packages produced byte-identical results on a second run.
- **Extraction failures**: 0 of 30 real files. 3 of 3 expected failures in N5 (`.exe`, `.zip`, no extension: "binary format with no deterministic text extraction").
- **UNSUPPORTED or FAILED statuses**: 0. **SKIPPED**: check 1 x22, check 15 x27, check 6 x2. The SKIPPED counts follow from how I built the packages (thin briefs, no requirements), not from product faults.
- `complete: false` on 27 of 33 packages because of those skips.

## 4. Checks with no real positive source (unsupported on real documents)

Checks **5, 6, 7, 8, 10, 11, 12, 13** (client, recipient, project, deadline, email, phone, total, currency) need labelled lines such as `Client:`, `Deadline:`, `Total:`.
The 30 real files contain none that are real labelled client/deadline/contact/money statements
(the survey found only prose such as "Account number (see instructions)" and "Total Cost"). Searched: GOV.UK forms and templates, IRS forms, GSA invoice templates, open invoice template sites.
Invoice-template sites had unclear licences or no usable labelled fields, so none were used. Nothing was invented as "real".
These checks are therefore shown **positive only on derived files** (section 3, "Derived evidence"), and **benign on real prose**.
Check 9 uses real metadata dates with renamed files. Check 16 has no real source (only the file name is read).

> **Update:** DEF-1 and DEF-2 are fixed after this run. Re-run results, tests and one side effect (19 new `recipient_mismatch` and 2 new `client_conflict` findings from the now-readable Company property) are in [DEF-FIX-REPORT.md](DEF-FIX-REPORT.md). The numbers in sections 3 to 7 below are the original run and are not updated. DEF-3 and DEF-4 are still open.

## 5. Defects found (reported, not fixed)

**DEF-1. Company property is never read from real Office files.**
`packages/inspectors/src/text.ts:598` looks for an element named `company`. Word, Excel and PowerPoint write `Company`
(`docProps/app.xml`). All 16 real OOXML files in this corpus that carry a Company value (for example "Cabinet Office", "DCLG", "The Planning Inspectorate")
were extracted with `company: null`. Proof: a derived file with `<ap:Company>Contoso Ltd</ap:Company>` was ignored (D4 miss);
the same file with the tag in lower case (`<ap:company>`) was read ("Contoso Ltd"). Effect: the
"document properties (company)" path in `PACKAGE_INTELLIGENCE_RULES.md` section 6.3 does not work on real Office files.
Not tested: what would happen after a fix (real files from different bodies, such as "Cabinet Office" and "DCLG", would then differ).

**DEF-2. Single-word client labels match prose (High severity finding on real forms).**
`packages/intelligence/src/labels.ts` (client spec, `allowSpace: true`, matching at about lines 176 to 192): the whitespace separator is allowed for the whole client label list, including single words
`customer`, `client`, `account`, `attn`. The rules doc (section 5) says space is only for phrase labels such as "Prepared for".
Real evidence: R2 (IRS 1099-MISC and 4506-T): lines "Account number (see instructions)" and "Customer File Number" were read as client values `number (see instructions)` and `file number`, giving a **High** `identity.client_conflict` and a `recipient_mismatch`.
R1 (one PDF): lines starting "account of a", "account of" and "account details" gave a `recipient_mismatch` from a single file.
Both are false positives on benign real documents (none of these files has a real client label).

**DEF-3 (design question, not a clear defect). `email_conflict` fires inside one file.**
R5: `sustainable-warmth-mou-draft.docx` has two labelled addresses for two public bodies (one regulator, one department). The rule compares labelled addresses by domain with no "across files" condition.
A delivery with one document and two correct contacts gets a finding. Docs section 6.5 does not say whether one file is enough.

**DEF-4 (limitation seen on real names). Unmapped-file token recall.**
R3: `msc-core-terms-v2.2A.docx` was reported unmapped for "Model services contract core terms" (abbreviation `msc`; 2 of 5 label words match, below 0.5).
R5: `sustainable-warmth-mou-draft.docx` was reported unmapped for "Final MOU" even though the requirement text names it. Real filenames use abbreviations and version tokens.
This matches the documented limit (section 11), shown on real names.

**Observation (not a defect). `brief.unrelated_file` caught 0 of 2.** It fires only when a file shares **zero** words with the brief and requirements. In R4 a US tax form and a health slide deck each share at least one word with 11 brief terms. The rule did what it says; its recall on this sample is 0 of 2. Also: with a very short brief that still reaches 5 terms, it fired on every unrelated real file in a first run (20 findings across D/N packages, see section 7).

## 6. Expectation errors (found after the run; `EXPECTED.md` left as written)

| Where | Expectation | What was true |
|---|---|---|
| R8 (duplicate) | duplicate expected | The two files are the Welsh and the English versions of the same checklist. Token overlap 0.031. Not a duplicate; a translation is outside the rule (docs section 11). |
| N3, N4 (duplicate) | none expected | They reuse the Jul/Aug/Nov Welsh index files, which R7 expects to be duplicates. Overlap: Jul-Aug 1.000, Jul-Nov 0.950 (threshold 0.9). Correct findings. |
| R12 `brief.draft_deliverable` | SKIPPED | PASSED: "neither the brief nor any requirement states a final deliverable". The docs do not list this check as skippable. |
| R10 | none | Confirmed: CCG vs HWBoard deck overlap 0.754, below threshold. |
| R11 | none | Confirmed: the two purchase-order texts overlap 0.288. |

Overlap values come from `tokenSet` and `tokenOverlap` exported by `@cast/intelligence`, run once in a throwaway script (not kept).

## 7. Run history (all kept in the scratch folder)

| Run | Change | Why |
|---|---|---|
| 1 | first run | My runner passed the package title as the delivery name. Title words became brief terms. Harness error. |
| 2 | name = "Evaluation delivery" | Brief still reached 5 terms in D/N packages, so check 1 flagged real unrelated files (20 extra findings). Scenario design, not a product fault. Excluded. |
| 3 | name = "" | Derived file `d1f.docx` was still unedited: my `derive.ps1` did not handle the `ap:` prefix. Harness error. |
| 4 | `derive.ps1` fixed; `d1f.docx` rebuilt | Final. Results in `results.json`. |

Expectations were not changed between runs. Runs 1 to 3 are not counted in any number above.

## 8. Not covered

- Real positives for checks 5, 6, 7, 8, 10, 11, 12, 13; legacy `.doc/.xls/.ppt`; scanned or encrypted PDFs; non-English labels (the Welsh files have no labelled fields); symlinks and large packages; the web UI and triage flow.
- Whether `FINDINGS` become the right release state (policy is out of scope).
- All results are from one machine, one run each, Windows, Bun 1.4.4.

## 9. Files

| File | Role |
|---|---|
| `EXPECTED.md` | Expectations, written before the first run |
| `packages.ts` | Package definitions (files, brief, requirements) |
| `survey.ts` | Pre-run text survey |
| `derive.ps1` | Builds the derived files |
| `run.ts` | Runs the analysis, compares with `EXPECTED.md`, writes `results.json` |
| `results.json` | Per-package checks, findings with short evidence, expected values |
| `corpus-manifest.json` | Source URL, licence, SHA-256, description; derived files list base file and change |

Rerun: `pwsh docs/eval/derive.ps1 -Root <scratch>` then `bun docs/eval/run.ts <scratch>` (corpus must be downloaded from the manifest URLs into `<scratch>/corpus`).

## 10. Later runs

After the DEF fixes and the Company-property decision (D38), see `docs/eval/DEF-FIX-REPORT.md` and `docs/eval/R6-EVAL-REPORT.md` (per-check denominators, before/after, determinism). The numbers in section 3 above are the original run.
