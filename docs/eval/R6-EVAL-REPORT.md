# R6 evaluation report: Company property as weak evidence

Date: 2026-12-10. Base: `3b15c29` plus the R6-A change (see D38 in `docs/DECISIONS.md`).
Policy v1.0.0, severities, release engine and fingerprints are untouched. No accuracy score is given.
Same 33 packages (30 real public files, 27 derived files), same `docs/eval/run.ts`, same `EXPECTED.md` (not edited).

## 1. Change

| File | Change |
|---|---|
| `packages/intelligence/src/labels.ts` | The Company-property mention carries `weak: true`. Dedupe keeps weak and strong mentions apart (a labelled client is never dropped because the property has the same name). |
| `packages/intelligence/src/rules/identity.ts` | `recipient_mismatch` ignores weak mentions. `client_conflict` keeps a weak mention only if it differs from a labelled (strong) client in another file. |

Regression tests (`packages/intelligence/src/rules/consistency.test.ts`). Run before the change: 24 pass, 3 fail. After: all pass.

| Test | Before | After |
|---|---|---|
| property vs property across files is not a conflict | FAIL | pass |
| property alone never mismatches the recipient | FAIL | pass |
| labelled client still mismatches, property not cited as evidence | FAIL | pass |
| property vs labelled client in the same file is no conflict | pass | pass |
| labelled client kept when property has same name | pass | pass |
| existing "document properties participate" (property vs labelled client in another file) | pass | pass |

Gates: `bun test` 740 pass, 0 fail, 10194 expect() calls, 52 files. `bun run typecheck` exit 0. `bun run build` exit 0.

## 2. Before / after, per check (TP / FP / Miss, raw against `EXPECTED.md`)

Before = `results-before.json` (original run). DEF = after commit `3b15c29`. After = this change.
The after run was done 3 times: the three result files have the same SHA-256 (`2E8220AC...3C29`), so the run is deterministic. Each package was also analysed twice inside the runner, identical in 33 of 33.
Extraction failures: 0 of 30 real files (3 of 3 expected in N5).

| Check | Before | DEF | After |
|---|---|---|---|
| `brief.unrelated_file` | 0 / 0 / 2 | 0 / 0 / 2 | 0 / 0 / 2 |
| `brief.draft_deliverable` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `version.competing_finals` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `version.draft_alongside_final` | 3 / 0 / 0 | 3 / 0 / 0 | 3 / 0 / 0 |
| `identity.client_conflict` | 2 / 1 / 1 | 3 / 3 / 0 | **3 / 1 / 0** |
| `identity.recipient_mismatch` | 1 / 2 / 0 | 1 / 21 / 0 | **1 / 0 / 0** |
| `identity.project_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `dates.deadline_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `dates.metadata_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `contacts.email_conflict` | 1 / 1 / 0 | 1 / 1 / 0 | 1 / 1 / 0 |
| `contacts.phone_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `financial.total_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `financial.currency_mismatch` | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| `duplicate.near_content` | 5 / 2 / 1 | 5 / 2 / 1 | 5 / 2 / 1 |
| `anomaly.unmapped_file` | 9 / 2 / 0 | 9 / 2 / 0 | 9 / 2 / 0 |
| `anomaly.unexpected_type` | 3 / 0 / 0 | 3 / 0 / 0 | 3 / 0 / 0 |

### Missed genuine conflicts versus baseline: none

Package-by-package finding comparison, before vs after (rule, severity, files):

| Package | Change vs before | Reason |
|---|---|---|
| R1 | `recipient_mismatch` gone | It came from `account of ...` prose (DEF-2), a false positive. |
| R2 | `client_conflict` (High) and `recipient_mismatch` gone | IRS form prose (DEF-2), false positives. |
| D1, D3 | `client_conflict` still fires (High); evidence now also lists the Company property of another file | True positive kept (rule (c)). |
| D4 | `client_conflict` now fires (was a miss) | Company property `Contoso Ltd` vs labelled `Client: Northwind Traders Ltd`. Rule (c). |
| D2 | `client_conflict` (High) fires; expected none | Real property "Cabinet Office" vs inserted `Client: Northwind Traders Ltd` in another file. This is the rule (c) trade-off, see section 5. |
| all others | check status and findings identical | |

The 19 recipient_mismatch and 2 client_conflict (R1, R3) false positives from DEF-1 are gone.
D1, D3, D4 true positives all fire. Remaining client_conflict FP: 1 (D2).

## 3. Per-check denominators (after)

Columns: P = packages with an expected positive. B = packages with expected 0 where the check ran. Not run = SKIPPED or UNSUPPORTED. Findings are counted per finding, so TP can exceed P (R7 expects 3).
"Real" means the positive comes from unmodified real public files. Scenario briefs, requirements and recipients are mine in every package.

| # | Check | P | B | TP | FP | Miss | Not run | Positive source | Precision / recall |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `brief.unrelated_file` | 1 (R4) | 10 | 0 | 0 | 2 | 22 | Real files, my brief | recall 0/2; precision undefined (0 findings) |
| 2 | `brief.draft_deliverable` | 1 (R5) | 32 | 1 | 0 | 0 | 0 | Real file name, my brief | 1/1 and 1/1 (n = 1) |
| 3 | `version.competing_finals` | 1 (N1) | 32 | 1 | 0 | 0 | 0 | Renamed copy only | no real positive; synthetic coverage only |
| 4 | `version.draft_alongside_final` | 3 (N2-N4) | 30 | 3 | 0 | 0 | 0 | Renamed copy only | no real positive; synthetic coverage only |
| 5 | `identity.client_conflict` | 3 (D1, D3, D4) | 30 | 3 | 1 (D2) | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 6 | `identity.recipient_mismatch` | 1 (D1) | 30 | 1 | 0 | 0 | 2 (D3, R12 SKIPPED as expected) | Derived edit only | no real positive; synthetic coverage only |
| 7 | `identity.project_conflict` | 1 (D5) | 32 | 1 | 0 | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 8 | `dates.deadline_conflict` | 1 (D7) | 32 | 1 | 0 | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 9 | `dates.metadata_conflict` | 1 (N3) | 32 | 1 | 0 | 0 | 0 | Real metadata, renamed files | no real positive; synthetic coverage only |
| 10 | `contacts.email_conflict` | 1 (D10) | 32 | 1 | 1 (R5) | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 11 | `contacts.phone_conflict` | 1 (D12) | 32 | 1 | 0 | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 12 | `financial.total_conflict` | 1 (D14) | 32 | 1 | 0 | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 13 | `financial.currency_mismatch` | 1 (D16) | 32 | 1 | 0 | 0 | 0 | Derived edit only | no real positive; synthetic coverage only |
| 14 | `duplicate.near_content` | 4 (R6-R9) | 29 | 5 | 2 (N3, N4) | 1 (R8) | 0 | Real | raw: precision 5/7, recall 5/6. See note A |
| 15 | `anomaly.unmapped_file` | 4 (R1, R3, R4, N5) | 2 | 9 | 2 (R3, R5) | 0 | 27 | Real names, my requirements | raw: precision 9/11, recall 9/9. See note B |
| 16 | `anomaly.unexpected_type` | 1 (N5) | 32 | 3 | 0 | 0 | 0 | Rename / zip only | no real positive; synthetic coverage only |

Precision and recall are given only for checks 2, 14 and 15 (and recall for 1), where real documents supply both the positive and the benign side. They are small samples, not a score. Check 2 has one positive.

- Note A (`duplicate.near_content`): the raw FP and Miss are expectation errors (`REAL-DOCUMENT-EVALUATION.md` section 6). R8 holds a Welsh and an English version, not a duplicate (the Miss). N3 and N4 reuse files that R7 expects to be duplicates, so those 2 findings are correct. Corrected: 7 findings, all correct, 0 misses on the 4 real positives that are true duplicates (R6, R7 x3, R9, plus N3, N4).
- Note B (`anomaly.unmapped_file`): the 2 FPs are real-name limits (DEF-4): abbreviation `msc` in R3, version token in R5. The check works on file names against my requirement labels.
- `identity.*`, `dates.*`, `contacts.*`, `financial.*`: the real documents contain no labelled client, deadline, contact or money lines (survey in `EXPECTED.md` section 1). Real documents give only benign data for these checks. The 1 FP in `email_conflict` (R5) is DEF-3: two addresses inside one file.
- Unsupported: `brief.unrelated_file` not run in 22 packages and `anomaly.unmapped_file` in 27, because those packages have no brief or no requirements (SKIPPED). `recipient_mismatch` 2 SKIPPED (no recipient), as expected.

## 4. Example documents for checks without a real positive

Not added. Checks 5 to 13 need files that carry labelled client, deadline, contact or amount lines. The earlier search (GOV.UK, IRS, GSA, open-licence invoice templates) found no file with a clear open licence and usable labelled fields. This run had no network step to download and vet new files, and adding unvetted documents would break the "corpus stays local, source and licence recorded" rule. Checks 3, 4, 9 and 16 depend on file names or a chosen delivery layout, so a real positive would still be a renamed copy. Open item: a real invoice or proposal with an open licence would close checks 5 to 13.

## 5. Residual risk

- D2: a real Company property that differs from a labelled client in another file still raises a High finding (rule (c)). Owner rule asks for strong contextual evidence; this is as decided. Option for the owner later: lower that source's confidence or severity. That needs a policy change and was not done.
- The remaining client_conflict FP count is 1 of 33 packages; real-world rate is unknown because all recipients and labelled clients here are scenario inventions.

## 6. Files

- Raw result (after): `docs/eval/results-r6.json`. Original baseline: `docs/eval/results.json` (same as scratch `results-before.json`). DEF-stage run: scratch `results-def.json`.
- Scratch (not committed): `<HOME>\.kiro\crew\scratch\real-eval\` (`results-r6-1..3.json`, `cmp.ts`, `den.ts`).
