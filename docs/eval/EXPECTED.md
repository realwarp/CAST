# Expected results (written BEFORE the first run)

This file was written and committed before `run.ts` was executed against any
package. The file's mtime and the commit order record that. The runner reads
the JSON block in section 4 and compares it with what CAST reports.

## 1. How expectations were made

- Package contents are defined in `packages.ts`. Real documents are public
  (see `corpus-manifest.json`). Derived files are marked `derived`.
- Expectations are a **human reading of what each package contains**, not a
  prediction of what the code will do. Where the written rule is narrower than
  common sense (for example "unrelated file" fires only on zero shared words),
  the expectation still follows common sense. A gap between the two is a
  finding for the report, not a reason to change the expectation.
- Before writing this file I ran only a **text survey** (`survey.ts`: shipped
  text extractor, label search, no package analysis). It showed the real
  documents contain **no labelled client, deadline, contact, or money lines**
  (only prose such as "Project will deliver...", "Account number", "Total
  Cost", "Client Engagement Meetings"). So checks 5 to 13 have **no real
  positive source**. They are evaluated on real documents only for false
  positives (benign), and on **derived** files for positives.
- Limit of the survey: it uses the same extractor the product uses, so a text
  region the extractor misses would be missed by my reading too.

## 2. What counts

| Term | Meaning |
|---|---|
| True positive (TP) | A finding that matches an expected finding (same rule, same files). |
| False positive (FP) | A finding on a package or file where none was expected. |
| Miss | An expected finding that did not appear. |
| Unsupported / not run | Check status UNSUPPORTED, SKIPPED or FAILED. Counted separately. |
| Extraction failure | A file with `extractable: false`. |

No overall accuracy number is reported. Per check only, small samples.

## 3. Source classes

- **Real**: public document, unmodified (R packages). Names are real names unless shown.
- **Derived-edit**: real DOCX plus one inserted labelled line, or a changed Company property (D packages).
- **Derived-rename**: byte-identical real file under a new name, or a ZIP wrapping a real PDF (N packages).

Synthetic coverage that already exists (not repeated here): `packages/intelligence/src/engine.test.ts`,
`labels.test.ts`, `names.test.ts`, and `packages/intelligence/src/rules/*.test.ts`. They use
generated text and filenames. This evaluation adds real file formats and real
extraction, and shows what the synthetic tests cannot: false positives on real prose.

## 4. Expected findings per package (machine-readable)

Rule ids are written without the `package.` prefix. A rule not listed has an
expected count of 0. `status` lists checks expected to be SKIPPED.

```json
{
  "R1":  { "findings": { "anomaly.unmapped_file": 1 } },
  "R2":  { "findings": {} },
  "R3":  { "findings": { "anomaly.unmapped_file": 2 } },
  "R4":  { "findings": { "brief.unrelated_file": 2, "anomaly.unmapped_file": 2 } },
  "R5":  { "findings": { "brief.draft_deliverable": 1 } },
  "R6":  { "findings": { "duplicate.near_content": 1 } },
  "R7":  { "findings": { "duplicate.near_content": 3 } },
  "R8":  { "findings": { "duplicate.near_content": 1 } },
  "R9":  { "findings": { "duplicate.near_content": 1 } },
  "R10": { "findings": {} },
  "R11": { "findings": {} },
  "R12": { "findings": {}, "status": { "brief.unrelated_file": "SKIPPED", "brief.draft_deliverable": "SKIPPED", "identity.recipient_mismatch": "SKIPPED", "anomaly.unmapped_file": "SKIPPED" } },
  "D1":  { "findings": { "identity.client_conflict": 1, "identity.recipient_mismatch": 1 } },
  "D2":  { "findings": {} },
  "D3":  { "findings": { "identity.client_conflict": 1 }, "status": { "identity.recipient_mismatch": "SKIPPED" } },
  "D4":  { "findings": { "identity.client_conflict": 1 } },
  "D5":  { "findings": { "identity.project_conflict": 1 } },
  "D6":  { "findings": {} },
  "D7":  { "findings": { "dates.deadline_conflict": 1 } },
  "D8":  { "findings": {} },
  "D9":  { "findings": {} },
  "D10": { "findings": { "contacts.email_conflict": 1 } },
  "D11": { "findings": {} },
  "D12": { "findings": { "contacts.phone_conflict": 1 } },
  "D13": { "findings": {} },
  "D14": { "findings": { "financial.total_conflict": 1 } },
  "D15": { "findings": {} },
  "D16": { "findings": { "financial.currency_mismatch": 1 } },
  "N1":  { "findings": { "version.competing_finals": 1 } },
  "N2":  { "findings": { "version.draft_alongside_final": 1 } },
  "N3":  { "findings": { "version.draft_alongside_final": 1, "dates.metadata_conflict": 1 } },
  "N4":  { "findings": { "version.draft_alongside_final": 1 } },
  "N5":  { "findings": { "anomaly.unmapped_file": 4, "anomaly.unexpected_type": 3 } }
}
```

## 5. Reasoning per check

| # | Check | Expected positives | Expected benign | Real source? |
|---|---|---|---|---|
| 1 | brief.unrelated_file | R4: tax form and health slide deck in a business-rates delivery (2) | R1, R2, R3 (all files on topic) | Real files, scenario brief is mine |
| 2 | brief.draft_deliverable | R5: real file `sustainable-warmth-mou-draft.docx`, brief says "final MOU" (1) | N2: lone "draft" file, brief does not say final | Real name, scenario brief |
| 3 | version.competing_finals | N1: two files named final for one base (1) | N1 other base; N2 | Rename only |
| 4 | version.draft_alongside_final | N2, N3, N4 (1 each) | N2 lone draft of another base | Rename only |
| 5 | identity.client_conflict | D1, D3, D4 (1 each) | D2: same client as "Ltd.", lower-case, and "Limited" | Derived-edit only; no real label found |
| 6 | identity.recipient_mismatch | D1 (1) | D2; D3 expects SKIPPED | Derived-edit only |
| 7 | identity.project_conflict | D5 (1) | D6; real prose "Project ..." lines in R1/R3 | Derived-edit; real prose for FP |
| 8 | dates.deadline_conflict | D7 (1) | D8 (same day, two formats); D9 (ambiguous 03/04/2026 must not be compared) | Derived-edit only |
| 9 | dates.metadata_conflict | N3: final modified 2025-07-21, draft modified 2025-08-11 (1) | N4 | Real metadata, renamed |
| 10 | contacts.email_conflict | D10 (1) | D11; real "Email:" lines in the MOU were not in the package | Derived-edit only |
| 11 | contacts.phone_conflict | D12 (1) | D13 (+44, 0044, national form) | Derived-edit only |
| 12 | financial.total_conflict | D14 (1) | D15; D16 must not report a total conflict | Derived-edit only |
| 13 | financial.currency_mismatch | D16 (1) | D14, D15 | Derived-edit only |
| 14 | duplicate.near_content | R6 identical bytes (1); R7 three revisions (3); R8 (1); R9 (1) | R10 (different decks); R11 (related, not copies) | Real |
| 15 | anomaly.unmapped_file | R1 (1), R3 (2), R4 (2), N5 (4) | R2 and R5: every file named by a requirement | Real names + my requirements |
| 16 | anomaly.unexpected_type | N5: `.exe`, `.zip`, no extension (3) | all other packages (pdf, docx, xlsx, pptx) | Rename/zip only |

Honest gaps declared before the run:

- Checks 5 to 13 cannot be shown positive on real documents. No safe real source with labelled fields was found (searched: GOV.UK forms and templates, IRS forms, GSA invoice templates, open-licence invoice templates). Invoice sites found had unclear licences or no usable labelled fields, so none were used.
- Check 16 has no real source: a real executable would not be safe or needed. The rule reads only the file name.
- Real files in R1 to R12 are not customer documents. They are public forms, templates and contract terms. Behaviour on real client deliveries may differ.
