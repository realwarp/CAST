# DEF-1 and DEF-2 fix report

Date: 2026-12-10. Base: `0fbc962`. Policy v1.0.0, severities, release-engine and fingerprints were not touched.
Not an accuracy measurement. Same 33 packages (30 real, 27 derived files), same `docs/eval/run.ts`, same `EXPECTED.md` (not edited).

## 1. Changes (3 source lines, 3 test files)

| File | Change |
|---|---|
| `packages/inspectors/src/text.ts` (line 598) | DEF-1: element names matched are `Company` and `company`. Matching is on the XML local name, so `<Company>` and `<ap:Company>` both read. |
| `packages/intelligence/src/labels.ts` (`matchLabel`) | DEF-2: a whitespace separator is accepted only for phrase labels (label contains a space: "prepared for", "bill to", ...). Single-word labels (`customer`, `client`, `account`, `attn`) need `:`, `-`, `–` or `—`. |

## 2. Regression tests (written first, failed before the fix)

Run before the fix: 18 pass, 3 fail.

| Test | Before fix | After fix |
|---|---|---|
| `packages/inspectors/src/text-metadata.test.ts` "reads the Company property as Word writes it (<Company>, capitalised)" | FAIL (null) | pass |
| same file, "reads a namespace-prefixed <ap:Company>" | FAIL (null) | pass |
| `packages/intelligence/src/labels.test.ts` "single-word client labels need a ':' or '-' delimiter, prose is ignored (DEF-2)" | FAIL (34 extra mentions) | pass |
| same file, "single-word labels with a delimiter and phrase labels with a space still match (DEF-2)" | pass | pass (guards against over-fixing) |

## 3. Exact results after the fix

| Command | Result |
|---|---|
| `bun test` | 735 pass, 0 fail, 10186 expect() calls, 52 files |
| `bun run typecheck` | exit 0, all packages |
| `bun run build` | exit 0 |

## 4. Real-document re-run, per check

Counts are TP / FP / Miss summed over packages, raw against `EXPECTED.md`, as in `REAL-DOCUMENT-EVALUATION.md` section 3.
Before = `results.json` from the earlier run. After = same runner, fixed code. Determinism: 33 of 33 packages identical on a second run. Extraction failures: 0 of 30 real files (3 of 3 expected in N5).

| Check | Before | After | Changed |
|---|---|---|---|
| `brief.unrelated_file` | 0 / 0 / 2 | 0 / 0 / 2 | no |
| `brief.draft_deliverable` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `version.competing_finals` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `version.draft_alongside_final` | 3 / 0 / 0 | 3 / 0 / 0 | no |
| `identity.client_conflict` | 2 / 1 / 1 | 3 / 3 / 0 | **yes** |
| `identity.recipient_mismatch` | 1 / 2 / 0 | 1 / 21 / 0 | **yes** |
| `identity.project_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `dates.deadline_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `dates.metadata_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `contacts.email_conflict` | 1 / 1 / 0 | 1 / 1 / 0 | no |
| `contacts.phone_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `financial.total_conflict` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `financial.currency_mismatch` | 1 / 0 / 0 | 1 / 0 / 0 | no |
| `duplicate.near_content` | 5 / 2 / 1 (FP and Miss are wrong expectations, section 6 of the evaluation) | same | no |
| `anomaly.unmapped_file` | 9 / 2 / 0 | 9 / 2 / 0 | no |
| `anomaly.unexpected_type` | 3 / 0 / 0 | 3 / 0 / 0 | no |

Only the two identity checks changed. Other checks: status and detail text identical in all 33 packages.

### What moved in the two identity checks

**DEF-2 effect (good):**
- R2 (two IRS forms): `client_conflict` (High) and `recipient_mismatch` now PASSED. Both false positives are gone.
- R1: the three `account: of / of a / details to make it clear that` values are gone.

**DEF-1 effect (good):**
- D4 (changed Company property): `client_conflict` now fires (`company: Contoso Ltd` vs `client: Northwind Traders Ltd`). The earlier Miss is closed.
- The Company property is now read on real files (for example "Cabinet Office", "DCLG", "Defra", "The Planning Inspectorate").

**New false positives caused by DEF-1 (bad, not fixed here):**
- `identity.recipient_mismatch`: 19 new FPs. The real file's Company property (the author's organisation) differs from the recipient my scenario declared (R1, R3 to R8, R10, R11, D2, D4 to D7, D10, D12, D14, N1 to N4). Per `PACKAGE_INTELLIGENCE_RULES.md` 6.3 a Company property counts as a client statement, so this is the rule working as written, and a noisy result on real files. Medium severity. Note: the recipients in these packages are scenario inventions, so how often this occurs on real deliveries is not known.
- `identity.client_conflict`: 2 new FPs on real files. R1 (xlsx "Cabinet Office" vs docx "DCLG") and R3 (docx "Cabinet Office" vs docx "Defra"). Two real public documents from different government bodies, so the finding is literally true, but no delivery owner would call it an error in the package. High severity. D2 also fires: a real Company property ("Cabinet Office") vs the inserted `Client: Northwind Traders Ltd`; the expectation was 0.
- D1 and D3 stay true positives. Their evidence now also lists `company: Cabinet Office`, and the "distinct values" count went from 2 to 3.

No missed findings appeared. No other check changed.

### Residual DEF-2 note

Single-word labels with a delimiter still match prose that happens to carry one, for example `Account: of` style lines in other documents. Not seen in this corpus after the fix. Phrase labels ("prepared for", "bill to") still accept a following space, so a sentence beginning "Bill to the account of ..." would still be read. Not tested on real text.

## 5. Decision needed from the owner

DEF-1 is fixed as written, but it exposes a design question: should a Company property (the file author's organisation) be compared with the delivery recipient, or only with other files' labelled clients? I did not change this: it alters rule behaviour and sits outside "make the match case-insensitive". Options: (a) keep, (b) drop `recipient_mismatch` for the property source, (c) lower severity for the property source. A change would need the owner's go-ahead.

## 6. Not done

- No accuracy percentage is given.
- No real labelled client positives exist, so the DEF-2 fix could only be checked for removed false positives, not for lost true positives, apart from the unit test.
- Scratch files stayed under `<HOME>\.kiro\crew\scratch\real-eval\` (`results-before.json` added).
