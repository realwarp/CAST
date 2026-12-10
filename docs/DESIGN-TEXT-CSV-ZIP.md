# Design review: inspection of TXT, CSV and ZIP

**Status: PROPOSAL. Nothing in this document is implemented.** It is written for owner
review before any code. Repo HEAD when written: `ccd586b`. Release policy stays **v1.0.0**
(`packages/release-engine/src/policy.ts:23`).

Owner rulings this document obeys:
- design review comes first for TXT, CSV and ZIP;
- policy v1.0.0 is frozen; no format becomes READY-eligible by this document;
- recognising an extension is never treated as inspection.

Conventions: `file:line` are checked against HEAD. **PROPOSED** marks a number or name
I chose; it is not measured. **UNKNOWN** marks something I did not or could not verify.
Anything under "needs separate approval" is a decision for the owner, not for the
implementer. This was a docs-only review: no code was run, no benchmark was taken.

---

## 1. Current behaviour

### 1.1 Which files get an inspector

| Format | Inspector | Evidence |
|---|---|---|
| PDF, DOCX, XLSX, PPTX, images | yes | `packages/inspectors/src/index.ts:97-103` (the `inspectors` array) |
| `.txt`, `.csv` | **none** | not in that array |
| `.zip` (raw) | **none** | not in that array |

Claiming is by extension first: `pdf.ts:399-400`, `ooxml.ts:527-545` (an extension-less file is
sniffed for OOXML content types), `image.ts:1472`. The inspector then verifies by parsing.
`pickInspector` returns the first claim (`framework.ts:455`).

### 1.2 What the scan does with an unclaimed file

`apps/server/src/scan.ts:262-284`: no inspector means status `NOT_SCANNED`, empty coverage, and
the limitation "No inspector claims this file type (format ..., extension ...)". No findings.

Two other things still touch the same bytes:

1. **Restricted-term scan** (`scan.ts:221-236`, `packages/inspectors/src/restricted.ts:215`).
   It runs on real bytes for any file, but **only when the delivery has restricted terms**.
   With no terms it does nothing and emits nothing (`restricted.ts:220-222`). It is not an
   inspection: it answers "does term X appear", not "is this file safe".
2. **Package analysis text extraction** (`scan.ts:326-372`). Calls `extractText` with a
   per-file cap of 200,000 characters and a 2,000,000 character package budget
   (`packages/intelligence/src/types.ts:295-297`). Package checks (dates, contacts, totals,
   duplicates) read this text. The package doc is explicit that these are cross-file
   consistency checks and "the per-file inspectors remain the security authority"
   (`docs/PACKAGE_INTELLIGENCE_RULES.md` section 6.8).

### 1.3 What `extractText` does for these formats

`packages/inspectors/src/text.ts:159`.

| Input | Behaviour | Evidence |
|---|---|---|
| `.txt`, `.csv` (in `TEXT_EXTENSIONS`) | `extractPlainText`: cut at 16 MiB (`PLAIN_TEXT_MAX_BYTES`, `:40`), recorded as a limitation. Strict UTF-8 decode (`fatal: true`); invalid UTF-8 gives `extractable: false` and "the file is not valid UTF-8 text". Split into lines; blank lines dropped; locator is `line N`. | `text.ts:130-132`, `extractPlainText` at the end of the file |
| CSV | Treated as lines of text. **No delimiter, quote or cell handling.** A cell is not a locator. | same |
| NUL bytes in a `.txt` | **Not flagged.** `looksBinary` (`text.ts:96`) is only consulted for extensions that are not in `TEXT_EXTENSIONS`; the text branch comes first. A `.txt` full of NULs is valid UTF-8 and is scanned as text. | `text.ts:96`, dispatch order in `extractText` |
| `.zip` | Not in any set. Falls to `looksBinary` (first 8192 bytes contain a NUL: "appears to be a binary format") or to "no deterministic text extraction exists for .zip files". `extractable: false`. | `text.ts:159` dispatch |
| UTF-8 BOM, UTF-16, legacy code pages | **UNKNOWN for BOM** (`TextDecoder` default may strip a BOM; not tested here). UTF-16 and code pages: not valid UTF-8, so `extractable: false`. | `text.ts` `extractPlainText` |

Ingest records a `format` from magic bytes, independent of the extension
(`apps/server/src/format.ts:30-108`): ZIP signatures at `:38-45`, gzip at `:80-83`, a "text"
heuristic over the first 4096 bytes at `:131-140` (any NUL = not text; under 5% control bytes
= text). `refineZipFormat` only renames ZIP to docx/xlsx/pptx by extension. The recorded
`format` is shown in the NOT_SCANNED limitation, but `InspectableFileMeta`
(`framework.ts:49-58`) has no `format` field, so inspectors never see it.

### 1.4 What the ZIP library does today

`packages/archive/src/zip.ts` is used only by the OOXML paths (`ooxml.ts:537,602`,
`text.ts` `extractOoxml`). It is strict and fail-closed (design rules in the header comment,
`zip.ts:6-41`):

| Control | Where | Behaviour |
|---|---|---|
| EOCD must be the last structure; trailing bytes refused | `zip.ts:242+` (`open`) | `malformed` |
| Multi-disk | `open` | refused |
| ZIP64 marker or locator | `zip.ts:287-293` | `unsupported_zip64` |
| Entry count | `zip.ts:299` | `entry_count`, default 10,000 |
| Central directory size | `open` | hard cap 32 MiB (`limits.ts` `STRUCTURAL_LIMITS`) |
| Name rules | `validateName`, `zip.ts:130` | empty, control chars, bidi, backslash, `/` prefix, `//` prefix, drive letter, `..` segment, directory with content: all refused |
| Entry type | `validateEntryType`, `zip.ts:168` | symlink, socket, block/char device, FIFO refused |
| Encryption | `zip.ts:373-378`, method 99 after that | `encrypted` / `unsupported_method` |
| Methods | `open` | only store (0) and deflate (8) |
| Size and ratio | `zip.ts:398`, `:413`, `:434` | per-entry compressed and uncompressed caps (256 MiB each), declared ratio cap 200:1, declared total cap 1 GiB |
| Inflate | `boundedInflate`, `zip.ts:213` | `maxOutputLength` = declared size; overshoot = `size_mismatch` |
| Integrity | `readEntry`, `zip.ts:497+` | local header signature, local/central name equality, CRC-32 |
| Nested archives | header rule 10 | never opened; "just bytes" |
| Disk / execution | header rule 11 | nothing written, nothing executed |
| Duplicate names | `zip.ts:442-443`, `:463` | **recorded in `stats.duplicateNames`, not refused.** `entry(name)` returns the first match (`zip.ts:484-485`). |

Two behaviours that matter for a standalone ZIP inspector:

- **One bad entry fails the whole archive.** `open` throws on the first violation. A
  standalone audit would then report one error and nothing about the other entries.
- **Duplicate detection is exact-string.** `a.txt` and `A.txt` are different keys
  (`seenNames` is a plain `Map` on the decoded name). Ingest does compare case-insensitively
  for stored file paths (`ingest.ts:73-85`), but that is about delivery files, not ZIP entries.

Documented limits that apply: `docs/SECURITY.md` section 3 (archive safety) and the
limitations list (a raw `.zip` has no inspector and is NOT_SCANNED);
`docs/SECURITY-REVIEW.md` ZIP section (bombs, traversal, symlinks etc. refused with typed errors
when uploaded as `.docx`; a plain `.zip` upload is stored and never opened).

### 1.5 How a NOT_SCANNED file reaches the release decision

```
no inspector -> scan_file_results.status = NOT_SCANNED      (scan.ts:270-284)
  -> counted as "unsupported"                                (core repository.ts:1836)
  -> unverifiedSecurityFiles = partial + unsupported + failed (repository.ts:668-669)
  -> run.complete = false
  -> evaluate.ts:338-345  incomplete_security_coverage  -> NEEDS REVIEW
```

Policy v1.0.0 has no per-format rule. READY needs a complete run; `complete` is "every file
verified" (`repository.ts:1836-1841`). `docs/GAP-ANALYSIS.md` G2 measured this: a delivery with
`notes.txt`, `data.csv`, `archive.zip` and a clean PDF evaluated to NEEDS REVIEW. The message
at `evaluate.ts:342` still promises "a policy-permitted exception"; `exceptionApprovableRules`
is empty and applies to findings only (`policy.ts`, `evaluate.ts:200-202`). **That wording is
wrong today.** It is outside this document's scope to change.

**The consequence that shapes this whole design:** coverage is computed per file from what
the inspector reports (`computeCoverage`, `framework.ts:404+`). Any new inspector that reports
all its capabilities PASSED/FINDINGS makes that file `Completed` and counts it as verified.
So **adding an inspector is, in effect, a change to when READY is reachable**, even if
`policy.ts` is untouched. Section 12 handles this.

---

## 2. What "inspected" can honestly mean

The shared coverage rules apply unchanged (`packages/shared/src/coverage.ts:5-31`): only
PASSED and FINDINGS mean verified; UNSUPPORTED, SKIPPED and FAILED are gaps; silence is
SKIPPED, never a pass; AI never establishes coverage.

A capability reports PASSED only for **the check it names, over the whole scope it names**.
It never means "the file is safe". The label text of each capability must say what was and was
not looked at.

| Format | "Inspected" would mean | It would NOT mean |
|---|---|---|
| TXT | The whole file (within the byte cap) decoded under a deterministic encoding rule with no errors, and a fixed list of pattern checks ran over all of it. | The text is appropriate, accurate, free of personal data in forms we do not match, or free of secrets in forms we do not match. |
| CSV | The whole file parsed as one declared dialect without structural error within the row/column caps, and the cell-level checks ran over every cell. | The data is correct; that columns mean what the header says; that a spreadsheet application will not do something unexpected with it. |
| ZIP, container level (Z1) | The central directory parsed, every entry name/type/method/size passed the archive rules, and nothing was inflated. | Anything about entry contents. A container-only ZIP must keep an unverified capability for "contents inspected". |
| ZIP, entry level (Z2) | Every entry was inflated in memory within budget, identified by magic bytes, and handed to the inspector for that format, and each entry came back complete. | Entries of unsupported type, nested archives, encrypted entries: those make the ZIP partial. |

Extension recognition rule, stated as a testable requirement:
**no inspector may return a status for a capability unless code for that capability ran over
bytes.** Claiming a file by extension (`accepts`) must produce no coverage by itself. A file
named `.csv` that is binary, or named `.zip` that is not a ZIP, must produce UNSUPPORTED or
FAILED for the structure capability and SKIPPED for everything that depends on it.

---

## 3. Proposed architecture

### 3.1 Where it plugs in

Same contract as today's inspectors (`framework.ts` `Inspector`): `id`, `name`, declared
`capabilities`, `accepts`, `inspect`, recorded through `InspectionRecorder`.

| Piece | Location (PROPOSED) | Notes |
|---|---|---|
| `textInspector` | `packages/inspectors/src/txt.ts` | claims `.txt` |
| `csvInspector` | `packages/inspectors/src/csv.ts` | claims `.csv` |
| `zipInspector` | `packages/inspectors/src/zip.ts` | claims `.zip` by extension **or** ZIP magic with no other claimant |
| Shared detectors (secrets, card, IBAN, hidden characters) | `packages/inspectors/src/sensitive.ts` | pure functions over a string; used by TXT, CSV and later ZIP entries |
| Lenient ZIP listing | `packages/archive/src/list.ts` | new API; **`ZipArchive.open` stays strict and unchanged** (OOXML depends on it) |
| Registration | append to `inspectors` (`index.ts:97-103`) **after** the OOXML inspectors | OOXML claims by extension and by content types; the ZIP inspector must never take a `.docx` |
| Server | no change in Z1 / TXT / CSV | `scan.ts:257-259` already calls `pickInspector` and records the result |

No new npm dependency. CSV is parsed by a small own parser (RFC 4180 plus the limits below),
because a third-party parser would add attack surface and hide the caps. This follows the
repo's existing pattern: own bounded readers for ZIP, PNG and XML.

### 3.2 Claim rule

`accepts` must stay cheap and must not deep-parse (`framework.ts` `Inspector.accepts`).
Proposed: extension match, plus for ZIP a 4-byte magic check. To let ZIP also catch a ZIP
saved as `.dat`, `InspectableFileMeta` would need the ingest `format` (not there today,
`framework.ts:49-58`). **Open question 1** (section 14): add `format` to the meta, or re-sniff
the first bytes inside `accepts`.

### 3.3 Determinism

Same input gives the same findings in the same order. Caps count bytes, rows, cells and
entries, never wall-clock time (time-based caps make results machine-dependent). Findings per
rule per file are capped (25 is the existing precedent, `docs/INSPECTION_RULES.md` section 5)
and a cap hit is a recorded limitation, never silent.

---

## 4. Capabilities and the coverage states each can emit

Ids are PROPOSED. `S` = declared `securityRelevant` (an unverified `S` capability appears in
`CoverageSummary.unverified` and blocks `complete`, `coverage.ts:75-89`).

### 4.1 TXT (`inspector id: txt`)

| Capability | S | PASSED | FINDINGS | UNSUPPORTED | SKIPPED | FAILED |
|---|---|---|---|---|---|---|
| `txt.decode` whole file decodes under the accepted encoding | yes | decoded, no error | invalid sequences or NUL bytes were found (finding) | encoding is not UTF-8/UTF-16 with BOM; **not guessed** | - | decoder threw |
| `txt.scope` the whole file was analysed | yes | file within the byte cap | - | - | file over cap: first N bytes only | - |
| `txt.hidden_characters` bidi controls, zero-width, other format/control characters | yes | none found | found | - | decode failed | - |
| `txt.secrets` credential-shaped strings | yes | none matched | matched | - | decode failed or over cap | - |
| `txt.personal_data` card-shaped (Luhn) and IBAN-shaped (mod 97) values | yes | none matched | matched | - | decode failed or over cap | - |

Under option A (section 12) TXT and CSV each also declare `*.content_review` (S), always
UNSUPPORTED. It is left out of the tables to keep them about real checks.

### 4.2 CSV (`inspector id: csv`)

| Capability | S | PASSED | FINDINGS | UNSUPPORTED | SKIPPED | FAILED |
|---|---|---|---|---|---|---|
| `csv.decode` (same rule as TXT) | yes | ok | invalid sequences | not UTF-8/UTF-16 BOM | - | threw |
| `csv.structure` one dialect parsed, quotes closed, within row/column/cell caps | yes | well-formed | unterminated quote, ragged rows, stray quotes (findings) | binary content / cannot choose a dialect | cap hit (first N rows only) | threw |
| `csv.formula_cells` cells a spreadsheet may evaluate | yes | none | found | - | structure failed | - |
| `csv.secrets` per cell | yes | none | found | - | structure failed / cap | - |
| `csv.personal_data` per cell, plus header-name hints | yes | none | found | - | structure failed / cap | - |

### 4.3 ZIP container (`inspector id: zip`, phase Z1)

| Capability | S | PASSED | FINDINGS | UNSUPPORTED | SKIPPED | FAILED |
|---|---|---|---|---|---|---|
| `zip.structure` EOCD, central directory, counts, bounds | yes | parsed | malformed parts recorded | ZIP64, multi-disk, not a ZIP | - | threw |
| `zip.entry_safety` names, types, encryption flags, methods | yes | all entries pass | any violation (one finding per entry, capped) | encrypted or unsupported-method entries listed, not readable | structure failed | - |
| `zip.resource_limits` counts, sizes, per-entry and total ratio | yes | within limits | over limit (bomb suspicion) | - | structure failed | - |
| `zip.anomalies` duplicate and case-folded duplicate names, overlapping data ranges, nested archive names, executable-looking names | yes | none | found | - | structure failed | - |
| `zip.contents` **every entry inspected by the inspector for its type** | yes | **never in Z1** | - | **always UNSUPPORTED in Z1** ("entry contents are not inspected") | - | - |

`zip.contents` is the line that keeps container-only ZIPs honest. In Z2 it becomes the roll-up:
PASSED only if every non-directory entry was identified, inflated within budget, and returned a
complete inspection; FINDINGS if complete with findings; UNSUPPORTED if any entry is of a
format with no inspector, is encrypted, or is a nested archive; SKIPPED if a budget was hit.

---

## 5. Parsing boundaries and resource limits

All numbers are **PROPOSED**. Where a number already exists in code it is marked "existing".
Unknown: peak memory per format. `docs/GAP-ANALYSIS.md` G5 measured the whole scan at about
25x file size (107 MB package, 2.75 GB peak) and `docs/SECURITY-REVIEW.md` F1 measured a PDF
at 983 MB for 408 KB (as reviewed; I did not check whether it was since fixed). Any
inspector added here must be measured before limits are final.

| Boundary | TXT | CSV | ZIP (Z1 / Z2) |
|---|---|---|---|
| Bytes read | 16 MiB (existing `PLAIN_TEXT_MAX_BYTES`, `text.ts:40`); over cap: analyse the prefix, capabilities that need the whole file become SKIPPED | 16 MiB same | whole file already in memory by scan (`scan.ts` `BufferFile`); upload cap `CAST_MAX_FILE_MB` 64 (`config.ts:24`) |
| Encoding | BOM UTF-8, BOM UTF-16 LE/BE, else strict UTF-8. **No heuristic detection of code pages.** Anything else: `decode` UNSUPPORTED. | same | entry names: UTF-8 flag or CP437 (existing, `zip.ts` `decodeName`) |
| Line / record length | 1 MiB per line, longer: finding + SKIPPED for that line's checks | 1 MiB per record | n/a |
| Columns | n/a | 1,024 per record | n/a |
| Rows | n/a (lines: no cap beyond bytes) | 250,000 | n/a |
| Cell length | n/a | 64 KiB | n/a |
| Total cells | n/a | 4,000,000 | n/a |
| Entries | n/a | n/a | 10,000 parse cap (existing `DEFAULT_ZIP_LIMITS.maxEntryCount`); **Z2 inspects at most 500 entries**, the rest SKIPPED |
| Per-entry inflate | n/a | n/a | existing 256 MiB parse cap is too large to inflate; **Z2 inflate cap 32 MiB per entry** (PROPOSED) |
| Total inflate | n/a | n/a | Z1: **0 bytes** (central directory only). Z2: 128 MiB total across entries |
| Ratio | n/a | n/a | existing 200:1 declared, per entry (`limits.ts`). **New: aggregate ratio** (sum uncompressed / file size) because per-entry checks do not see overlap |
| Name length | n/a | n/a | existing 1,024 bytes |
| Nesting depth | n/a | n/a | **1.** An archive inside an archive is reported, never opened (matches `docs/SECURITY.md` section 3) |
| Findings per rule per file | 25 (precedent) | 25 | 25 |
| Time | no wall-clock caps; caps are counters, so output is deterministic. Event-loop stalls (cf. F2 in SECURITY-REVIEW) must be checked by test, **UNKNOWN today** | same | same |

Cap behaviour is always the same: stop, record a limitation naming the cap and the count
reached, report the dependent capabilities SKIPPED, keep findings found so far.

---

## 6. Security controls

1. **Content is data.** Nothing is executed, evaluated, rendered or followed. CSV formulas are
   detected as text, never calculated. URLs and hyperlinks are never fetched
   (`docs/SECURITY.md` sections 4 and 11).
2. **No disk writes.** ZIP entries are inflated into memory buffers only, and only in Z2.
   Entry names are never used to build a path. If an entry is ever shown, it is escaped like
   every other untrusted string (`docs/SECURITY.md` section 9; `html.ts` `escapeHtml`).
3. **Untrusted display text.** Evidence excerpts pass `sanitizeExcerpt`, 200 characters
   (`framework.ts:206`, `EVIDENCE_EXCERPT_MAX`). Secret-shaped matches are **masked in the
   excerpt** (first 4 characters at most, then a length note); the full secret is never stored
   as evidence. This matters because evidence is persisted and exported (masking rules in
   `docs/RELEASE_RECORD.md` section 6).
4. **Bounded work.** Every loop is bounded by a counter in section 5. Regexes use no nested
   quantifiers and are tested against long hostile lines (the existing review ran 10 MB lines
   through the restricted scan at 120-250 ms, `SECURITY-REVIEW.md` "Text and restricted terms").
5. **Fail closed.** Any exception becomes FAILED for the capability and a limitation. It never
   becomes PASSED. A thrown error never aborts the run (`scan.ts` `inspectFile` wraps `inspect` in try/catch and
   records a FAILED file).
6. **Strict archive API untouched.** The lenient listing is a new function. `ZipArchive.open`
   keeps rejecting on the first violation so the OOXML path does not weaken.
7. **No new network, no AI.** Coverage is deterministic code only (`coverage.ts` header comment).

---

## 7. ZIP specifics

Z1 audits the container. Z2 (separate approval, section 13) inspects entries.

| Topic | What exists | Proposed handling | Reported as |
|---|---|---|---|
| Nested archives | Never opened. | Name or magic says archive (`.zip`, `.7z`, `.rar`, `.tar`, `.gz`, `.jar`, ...) inside a ZIP: listed, not opened, depth stays 1. | finding `zip.nested_archive` (medium, review required); `zip.contents` UNSUPPORTED |
| Encrypted entries | Whole archive refused (`zip.ts:373-378`). | Lenient listing records the entry name and flag, does not read data. | finding `zip.encrypted_entry` (high); `zip.entry_safety` UNSUPPORTED for that entry; never PASSED |
| Path traversal / absolute / drive / UNC / backslash | Refused (`validateName`). | Recorded per entry, listing continues. Also record names not refused today: `a//b`, `./a`, trailing dot or space, Windows reserved names (`CON`, `NUL`...). They are harmless because nothing is extracted, but unsafe if the recipient unzips on Windows. | `zip.unsafe_name` (high for traversal and absolute, low for the rest) |
| Symlinks, devices, FIFOs, sockets | Refused (`validateEntryType`). | Recorded per entry. | `zip.symlink` (high), `zip.special_entry` (high) |
| Malformed archive | `malformed`, `truncated`, `out_of_bounds`, `size_mismatch`, `crc_mismatch` codes (`errors.ts`). | Structure failure: nothing else is claimed. CRC and size checks need inflate, so they run in Z2 only. | `zip.malformed` (medium); `zip.structure` UNSUPPORTED or FAILED |
| Zip bombs | Declared-size ratio and totals checked; inflate bounded by declared size. | Z1 never inflates. Add aggregate ratio and **overlapping data range detection**, which declared-size sums miss. **Not present in `zip.ts`** (read in full). | `zip.bomb_suspected` (high) |
| Resource exhaustion | 10,000 entries, 32 MiB central directory. | Keep. Z2 budgets from section 5. | limit hit: `zip.limit_exceeded` (medium), dependent capabilities SKIPPED |
| Duplicate names | Recorded in `stats.duplicateNames`, not refused; lookup returns the first entry. | Report duplicates and **case-folded** duplicates. Different tools pick different copies (first or last), so two readers can disagree on content. In Z2 inspect **every** copy, never one. | `zip.duplicate_entry` (medium, review required) |
| Local vs central header disagreement | Checked at read time only (`readEntry`). | Z1 compares local header names without inflating. | `zip.malformed` |
| ZIP64, multi-disk, compression methods other than 0 and 8 | Refused. | Recorded, not guessed. | `zip.unsupported_feature` (low); `zip.structure` UNSUPPORTED |
| Data hidden outside entries | Trailing data after EOCD refused. Gaps between entries and data before the first entry: **not checked today.** | Z1 reports unreferenced byte ranges. | `zip.hidden_data` (medium) |
| Extra fields and comments | Capped at 4096 bytes each (`STRUCTURAL_LIMITS`). Content not read. | Not interpreted. State as a limitation. | limitation text only |
| Executable-looking entries | None. | Name or magic: `.exe`, `.dll`, `.js`, `.vbs`, `.ps1`, `.bat`, `.cmd`, `.lnk`, `.scr`, `.jar`, ELF, Mach-O. Magic comes from the entry's first bytes, which needs inflate, so by **name** in Z1 and by name + magic in Z2. | `zip.executable_entry` (high) |
| OOXML inside a ZIP | n/a | Z2: entry handed to the DOCX/XLSX/PPTX inspector, which applies its own hard blocks. Findings carry the entry path. | the inner inspector's rule ids |
| Never extracted to disk, never executed | True today (header rule 11). | Stays true. Z2 adds a test that no file is created. | - |

**Z1 reads no entry data.** Its only cost is the central directory (at most 32 MiB) already in
the buffer. That is why Z1 is the cheap and low-risk first step.

**Z2 needs a data-model decision.** Findings and scan results attach to a stored delivery file
(`scan_file_results`, `findings.file_id`). An entry has no file row. Options: (a) a virtual path
`archive.zip!/dir/a.pdf` recorded in the evidence locator of findings attached to the ZIP's
file id (no schema change, flat); (b) child file rows (schema change, per-entry decisions and
requirement matching become possible, but delivery file counts and package analysis change).
**Not decided; needs separate approval.** Recommendation: (a).

---

## 8. Unsupported cases and how each is reported

Rule for every row: the capability is **UNSUPPORTED or SKIPPED, with a stated reason**, plus a
limitation line on the file. **None can be PASSED.** Under policy v1.0.0 each such file keeps
the run incomplete (`incomplete_security_coverage` for `S` capabilities).

| Case | Format | Status | Reported text (shape) |
|---|---|---|---|
| Not UTF-8 / no BOM (for example Windows-1252) | TXT, CSV | `decode` UNSUPPORTED; dependent checks SKIPPED | "encoding is not UTF-8 and is not guessed; content was not checked" |
| UTF-16 without BOM | TXT, CSV | same | same |
| Over the byte cap | TXT, CSV | `scope` SKIPPED, checks ran on the prefix | "only the first N bytes were checked" |
| Binary content named `.txt` or `.csv` | TXT, CSV | `structure` UNSUPPORTED | "content is binary" |
| Unclosed quote at end of file | CSV | `structure` FINDINGS; cell checks SKIPPED after that point | finding `csv.structure.unterminated_quote` |
| Mixed or unknowable delimiter | CSV | `structure` UNSUPPORTED | "delimiter not determined; only comma is accepted" (PROPOSED: comma only; TSV and `;` stay unsupported until requested) |
| Over row/column/cell cap | CSV | `structure` SKIPPED | "stopped at row N" |
| Not a ZIP (`.zip` with other bytes) | ZIP | `structure` UNSUPPORTED | "file is not a ZIP archive" |
| Encrypted entry | ZIP | `entry_safety` UNSUPPORTED | "N entries are encrypted and cannot be verified" |
| ZIP64, multi-disk, unknown method | ZIP | `structure` / `entry_safety` UNSUPPORTED | "uses a feature this reader refuses" |
| Nested archive | ZIP | `contents` UNSUPPORTED | "contains an archive; nested archives are not opened" |
| Entry of a format without an inspector (Z2) | ZIP | `contents` UNSUPPORTED | "N entries have no inspector" |
| Entry budget hit (Z2) | ZIP | `contents` SKIPPED | "only the first 500 entries were inspected" |
| Other archive types (`.7z`, `.rar`, `.tar`, `.gz`) | n/a | still NOT_SCANNED, no inspector | unchanged |
| TSV, MD, JSON, LOG and other text formats | n/a | still NOT_SCANNED | unchanged; out of scope |

---

## 9. Sensitive-content checks possible per format

All are pattern checks. They produce **candidates**, never conclusions; every finding says
"matches the shape of ...". The false-positive and false-negative rates are **UNKNOWN**; the
real-document evaluation the owner approved (16 checks, safe local corpus) is where they get
measured. `docs/eval/` is untracked and was not read for this document.

| Check | TXT | CSV | ZIP (Z2, per entry) | Notes |
|---|---|---|---|---|
| Private key blocks (`-----BEGIN ... PRIVATE KEY-----`) | yes | per cell | via inner inspector once TXT/CSV exist | High confidence, few false positives |
| Well-known token shapes (cloud keys, source-host tokens, chat tokens) | yes | per cell | same | Fixed prefix + length. A list the owner must approve and maintain. |
| Credentials in URLs (`scheme://user:pass@host`) | yes | per cell | same | |
| `password=`, `secret:`, `api_key=` assignments with a value | yes | per cell | same | Higher false-positive rate |
| Card-number shape with Luhn | yes | per cell | same | Luhn cuts false positives, does not remove them |
| IBAN shape with mod-97 | yes | per cell | same | |
| Hidden characters: bidi controls, zero-width, tag characters, NUL | yes | per cell | same | Bidi controls are already refused in ZIP entry names |
| Spreadsheet formula injection: cell starts with `=`, `+`, `@`, tab, CR; `-` only when not followed by a digit (PROPOSED, to avoid flagging negative numbers) | n/a | yes | CSV entries | Also `cmd|`, `HYPERLINK(`, `IMPORTXML(`-style patterns as a higher-severity subset |
| Header-name hints (`ssn`, `password`, `iban`, `dob`, ...) | n/a | yes | CSV entries | Low severity, informational |
| Restricted terms | already runs (section 1.2) | already runs | not for entries today | Do **not** duplicate it in the new inspectors |
| Email addresses, phone numbers, dates, money totals | covered at package level (`PACKAGE_INTELLIGENCE_RULES.md` 6.4-6.6) | same | same | Not a per-file security check; not repeated |
| National ID numbers (SSN-like etc.) | **not proposed** | | | Formats are jurisdiction-specific and weakly checkable. Unknown demand. |
| Names, addresses, free-text personal data | **not possible** deterministically | | | Say so in the limitations text |

Matched values are masked in evidence (section 6, item 3).

---

## 10. Findings and severity proposals

Severity words are the ones in use (`low`, `medium`, `high`, `critical`). Rule ids follow
the existing `{format}.{area}.{name}` shape. **No rule below is a hard block** and none is
added to `hardBlockRules`: that list is part of policy v1.0.0 (`RELEASE_POLICY.md` section 4).
Under v1.0.0 every open finding already needs a person's decision
(`finding_needs_decision`), and an unresolved **Critical** blocks (`unresolved_critical`,
`RELEASE_POLICY.md` section 2 row 4). I therefore propose **no Critical** findings. Making
private keys Critical would create new BLOCKED outcomes: needs separate approval.

| Rule id | Severity | Review required | Meaning |
|---|---|---|---|
| `txt.decode.invalid` / `csv.decode.invalid` | medium | yes | invalid byte sequences (coverage gap made visible) |
| `txt.hidden.bidi` / `csv.hidden.bidi` | medium | yes | bidirectional controls can reorder displayed text |
| `txt.hidden.nul` | low | no | NUL bytes in a text file |
| `txt.secret.private_key` / `csv.secret.private_key` | high | yes | private key block present |
| `txt.secret.token` / `csv.secret.token` | high | yes | token-shaped string |
| `txt.secret.url_credentials` / `csv.secret.url_credentials` | high | yes | credentials inside a URL |
| `txt.secret.assignment` / `csv.secret.assignment` | medium | yes | `password=`-style assignment |
| `txt.pii.card` / `csv.pii.card` | high | yes | Luhn-valid card-shaped number |
| `txt.pii.iban` / `csv.pii.iban` | medium | yes | mod-97-valid IBAN |
| `csv.structure.unterminated_quote` | medium | yes | file ends inside a quote |
| `csv.structure.ragged` | low | no | rows with different column counts |
| `csv.formula.injection` | medium | yes | cell a spreadsheet may evaluate |
| `csv.formula.external` | high | yes | formula with command, hyperlink or import form |
| `csv.header.sensitive` | low | no | column name suggests sensitive data |
| `zip.encrypted_entry` | high | yes | cannot be verified |
| `zip.unsafe_name` | high (traversal, absolute) / low (Windows-unsafe) | yes / no | see section 7 |
| `zip.symlink`, `zip.special_entry` | high | yes | |
| `zip.bomb_suspected` | high | yes | ratio, aggregate ratio or overlapping data |
| `zip.executable_entry` | high | yes | |
| `zip.nested_archive` | medium | yes | not opened |
| `zip.duplicate_entry` | medium | yes | readers may pick different copies |
| `zip.hidden_data` | medium | yes | bytes not referenced by any entry |
| `zip.malformed`, `zip.limit_exceeded`, `zip.unsupported_feature` | medium / medium / low | yes / yes / no | |

Severity values are proposals for the owner; they are not calibrated against any corpus.

---

## 11. Test strategy

Existing test style: colocated `*.test.ts` run by Bun (`packages/archive/src/zip.test.ts`,
`packages/inspectors/src/*.test.ts`). I did not read them for this document; reuse their
fixture helpers where they exist (**UNKNOWN** which).

**Fixtures.** Built in test code from bytes, not checked-in binaries, so every adversarial
case is reviewable. Per format: one minimal valid file, one with each finding, one for each
row of section 8.

**Adversarial.**
- TXT/CSV: 10 MB single line, 8 MB of digits, deeply quoted cells, 1 M empty cells, a BOM
  followed by invalid UTF-8, UTF-16 with and without BOM, lone surrogates, NUL in the middle,
  bidi in a cell, a formula in a quoted cell, a secret split across a line break (must not be
  matched), a secret in the last byte before the cap (cap boundary).
- ZIP: every code in `ArchiveError` (`errors.ts`) as a ZIP, plus: duplicate and case-folded
  names, overlapping data ranges, gap data between entries, entry names `a//b` and `CON`,
  1 and 10,001 entries (boundary, as the existing review did), encrypted flag on one of many
  entries (lenient listing must still list the others), nested zip, zip whose local names differ
  from central names, `.zip` that is a PNG, `.csv` that is a ZIP.
- Boundary tests at cap-1, cap, cap+1 for every number in section 5.

**Coverage-honesty tests (the point of the design).**
- For every capability, a test that forces each non-PASSED status and asserts `complete ===
  false` and the capability appears in `unverified`.
- A property: for any input, if any `S` capability is SKIPPED/UNSUPPORTED/FAILED, the file is
  never `Completed`.
- A test that `accepts()` alone, with `inspect()` never called, yields nothing; and that a
  claimed file with a throwing `inspect` is FAILED, not NOT_SCANNED, not PASSED.
- Policy-freeze test: with the new inspectors registered, a delivery of only TXT/CSV/ZIP
  evaluates to **NEEDS REVIEW** under policy v1.0.0 (if option A in section 12 is chosen).
  This is the test that proves "not READY-eligible".

**Fuzz-ish (deterministic, seeded, no external fuzzer).** From each valid fixture: truncate at
every offset (small files), flip every byte of the headers, overwrite size/offset fields with
boundary values, shuffle entry order. Assertions: never throws out of `inspect`, finishes
under the caps, never reports PASSED where a strict reference parser rejects. Seeds are
printed on failure. Differential check: lenient listing and strict `ZipArchive.open` agree on
whether an archive is acceptable.

**Mutation.** Inject breaks and require a test to fail
for each. Minimum list: `>` to `>=` on each cap; remove the ratio check; make UTF-8 decoding
non-fatal; skip the Luhn check; mark a gap PASSED; drop the masking in excerpts; let the
ZIP inspector claim `.docx`; follow a nested archive; write one byte to disk. An uncaught
mutation means a missing test, not a pass.

**Performance and memory (run later, one at a time on this host).** Memory and event-loop
stall per format at the cap sizes. Not run for this document.

---

## 12. Policy implications (needs separate approval)

**Everything in this section needs separate owner approval. None of it is done or assumed.**

### 12.1 The mechanism

Policy v1.0.0 has no per-format rules (`policy.ts`). It reads the run's counters.
A file counts as verified when its inspector reports every declared capability as PASSED or
FINDINGS (`computeCoverage`, `framework.ts:404+`; `repository.ts:1836`). So:

> If TXT, CSV or ZIP get inspectors that can report all capabilities verified, READY becomes
> reachable for them with **no edit to `policy.ts`**.

That is a behaviour change to what READY means. Decision records store the policy version
(`RELEASE_POLICY.md` section 7), so an unchanged version number would hide it.

### 12.2 Options

| Option | What changes | Pro | Con |
|---|---|---|---|
| **A. Findings only; coverage ceiling stays** (RECOMMENDED for phases 1-2) | New inspectors emit findings. Each also declares one extra `S` capability that always reports UNSUPPORTED with an honest label (TXT/CSV: `*.content_review`, "whether the content is appropriate cannot be established deterministically"; ZIP: `zip.contents`). Files stay unverified, so v1.0.0 behaviour for READY is **identical to today**. | Policy frozen. Operators get findings and clear limitations. Test proves it. | G2 stays: a delivery with a notes file still cannot be READY. The extra capability must be removed or re-labelled when the policy changes. It is a deliberate, visible ceiling, not a hidden one. |
| **B. Let TXT/CSV complete under v1.0.0, no version change** | Remove the ceiling capability. | Smallest change. | Silent change to the meaning of READY under the same version number. **Not recommended.** |
| **C. Policy v1.1.0 with an explicit eligibility list** | New field (name PROPOSED: `coverageEligibleInspectors`) listing the inspector ids whose complete result counts. v1.0.0 stays as is (none of the new ids). v1.1.0 adds `txt`, `csv`. ZIP only after Z2 and only with the roll-up rule. | Auditable and reversible. Old decisions stay readable under their version. Matches how `hardBlockRules` is already data. | New policy surface and migration for stored decisions. Needs a measured false-positive/negative result first (section 9). |
| **D. Per-file operator acknowledgement instead of inspection** (the G2 "smallest fix", `docs/GAP-ANALYSIS.md`) | An append-only "uninspected file acknowledged" decision with reason, actor, policy version and audit event, still listed under unverified areas. | Solves "a notes file blocks READY" without claiming inspection. Independent of this design. | Does not make the file inspected. Risk of habitual acknowledgement (G2 itself warns). Changes what the engine counts as handled: a policy change; and the message at `evaluate.ts:342` must be corrected with it. |
| **E. ZIP counts only via roll-up** | A ZIP is complete only if `zip.contents` is PASSED/FINDINGS, meaning every entry was inspected and complete. | Honest by construction. | Most real ZIPs contain something without an inspector, so few would qualify. Needs Z2 and the data-model decision (section 7). |
| **F. ZIP never counts** | Container audit gives findings only; `zip.contents` stays UNSUPPORTED permanently. | Simplest and safest. | A ZIP delivery can never be READY without D. |

### 12.3 What the options do not touch

`hardBlockRules`, `exceptionApprovableRules`, `criticalFindingsBlock`,
`requireSecurityCoverageComplete`, `allowWaivedMandatory` are unchanged by all options. No new
hard block is proposed. Choosing Critical for any new rule is a separate decision (section 10).

### 12.4 Recommendation

A for TXT, CSV and ZIP Z1. Revisit C for TXT and CSV only, after the section 9 evaluation
produces measured rates and the owner accepts them. ZIP: E only after Z2 is shipped and
reviewed; F is the safe default if Z2 is not approved. D is a separate product question that
should be decided on its own merits.

---

## 13. Phased plan and sizes

Sizes are rough engineering estimates (S = under 1 day, M = 1-3 days, L = 3-8 days), not
commitments. Each phase ends with its own review and a fresh test run; none changes policy.

| Phase | Scope | Size | Depends on | Approval |
|---|---|---|---|---|
| P0 | This design reviewed; owner picks section 12 option and answers section 14 | - | - | owner |
| P1 | Shared detectors (`sensitive.ts`) + `txt` inspector, option A ceiling, adversarial + mutation tests, policy-freeze test | M | P0 | design approval |
| P2 | `csv` parser with caps + `csv` inspector, formula and cell checks | M-L | P1 | design approval |
| P3 | Lenient ZIP listing in `@cast/archive` + `zip` inspector Z1 (container only, no inflate), aggregate ratio, overlap and gap detection | M-L | P0 | design approval |
| P4 | Measured memory/stall run at cap sizes; tune the section 5 numbers | S-M | P1-P3 | none |
| P5 | Real-document evaluation of false positives/negatives (owner-approved item 4) | M | P1-P3 | corpus is the approved local one |
| P6 | Policy change, if wanted: option C for TXT/CSV (v1.1.0) | M | P5 | **separate approval** |
| P7 | ZIP Z2: entry inspection in memory, depth 1, data-model decision | L | P3, P4 | **separate approval** |
| P8 | Option E roll-up for ZIP | M | P7 | **separate approval** |

Docs updated with each phase: `INSPECTION_RULES.md`, `SECURITY.md` (limitations list items on
raw `.zip` and restricted scan), `DECISIONS.md`.

---

## 14. Unknowns and open questions

1. **Claim by magic.** Add the ingest `format` to `InspectableFileMeta`, or re-sniff in
   `accepts`? Changing the meta touches every inspector's test fixtures (UNKNOWN how many).
2. **UTF-8 BOM and UTF-16 today.** Not tested. Needed before promising the encoding rule.
3. **Existing PDF fix status.** SECURITY-REVIEW F1 (983 MB) was a finding at review time; not
   re-checked here. It sets how much to trust "bounded inflate" claims for new code.
4. **Memory per format at the caps.** Scan holds the file plus a copy (`scan.ts` `BufferFile` over
   `new Uint8Array(bytes)`) and decoded strings are UTF-16 in memory. Not measured.
5. **Z2 data model** (virtual locator vs child file rows). Section 7.
6. **How the UI should show `*.content_review` / `zip.contents` UNSUPPORTED.** Today the
   unverified-areas list shows capability id and detail (`coverage.ts` `UnverifiedCapability`);
   wording needs owner sign-off.
7. **Token and card pattern lists.** Who owns the list and how it is versioned. Changing it
   changes findings for an unchanged file, so the list needs a version in the rules-applied
   record (how `rules_applied` is versioned today: UNKNOWN).
8. **Delimiter policy for CSV.** Comma only (proposed) or also `;` and tab.
9. **Whether `evaluate.ts:342` should be corrected independently** of this work (its wording
   promises an exception that does not exist).
10. **Real-world behaviour of `docs/eval/` corpus.** Not read.

Not checked in this review: nothing was executed; no test or benchmark was run; `zip.test.ts`,
`ooxml.ts` internals beyond `accepts`, `docs/eval/` and the web UI were not read.
