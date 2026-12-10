# CAST - Product Decisions (intentional non-features and deferrals)

These are owner decisions about what CAST deliberately does **not** do, or has not yet
decided. They are not bugs and not gaps to be closed by default. Each entry says what the
code does today (with file:line at HEAD `ccd586b`), what was decided, and what would reopen
the decision. Engineering decisions stay in `docs/DECISIONS.md`.

Re-checked at HEAD `6981e0d` (2026-12-11): the policy version, the deletion route and tombstone table, the NOT_SCANNED message in `scan.ts`, the `evaluate.ts` message and the `inspectors` list still match the text. Line numbers below are from `ccd586b` and may be a few lines off; later commits changed only web and intelligence code.

Release policy stays at **v1.0.0** (`packages/release-engine/src/policy.ts:23`). Nothing here
changes it.

---

## PD1. No bulk triage and no mass waiver

**Decision:** Every finding decision and every requirement waiver is made one item at a time,
with its own reason. There is no "resolve all", "dismiss all", "waive all" or per-rule
shortcut. Bulk triage is deferred and is not planned.

**What the code does today**
- `PATCH /api/findings/:id/decision` takes one finding. The body needs `deliveryId`, `kind`
  and a non-empty `reason` (max 4000 chars) (`apps/server/src/routes.ts:54`, `:128-135`).
- `recordFindingDecision` rejects an empty reason, checks the finding belongs to the delivery,
  writes one `finding_decisions` row, writes one `finding_decision_recorded` audit event with
  the actor, and invalidates the release decision (`packages/core/src/repository.ts:1474-1545`).
- `POST /api/requirements/:id/waive` takes one requirement and requires a reason
  (`apps/server/src/routes.ts:447-460`).
- A search of `apps/**/src` for "bulk", "batch" and "mass" (tests excluded) returns nothing.
  No route or screen handles several findings in one call.

**Why:** A decision is an accountable statement by a person. A bulk action turns it into a
habit and produces one reason for many different findings. The audit trail then cannot say
what the operator actually looked at. `docs/GAP-ANALYSIS.md` G2 makes the same point about
habitual overrides.

**Limits that stay true:** The `actor` is text the client sends (`docs/SECURITY.md` limitations).
One-at-a-time does not stop an operator from typing the same reason many times.

**Would reopen if:** the owner sees a delivery size where one-by-one review is unworkable
**and** accepts a design that keeps one reason, one decision row and one audit event per
finding (for example a shared reason text that still writes N rows). That needs its own design
review. It is not approved.

---

## PD2. Release Records are unsigned; signing is deferred

**Decision:** Release Records stay explicitly **unsigned**. CAST will not generate, store,
rotate or host signing keys, and will not call a hosted signing service. This is revisited only
when there is a **concrete third-party authenticity requirement** (a named recipient, auditor
or regulation that needs proof of who produced a record).

**Two different checks (do not mix them up)**

| | Integrity verification | Authenticity verification |
|---|---|---|
| Question | Did this record change by accident? | Who produced this record? |
| CAST today | Yes. `integrity.digest` is SHA-256 of the canonical JSON without the `integrity` member (`docs/RELEASE_RECORD.md` section 5, `docs/DECISIONS.md` D32; `packages/release-record/src/canonical.ts:57-63`). `verify.mjs` recomputes it. | **No.** |
| Stops a deliberate editor? | No. Anyone can edit the manifest and recompute the digest (`docs/RELEASE_RECORD.md` section 5.1). | Would need a secret or key the editor does not have. |

**What the code does today:** The banner and the HTML say so in the record itself
(`packages/release-record/src/banner.ts:21`). `docs/SECURITY.md` ("Records are not signed")
repeats it. The digest is not the SHA-256 of the file.

**Why defer:** Signing needs a key owner, storage, rotation and revocation. CAST is a local,
single-user tool with no sign-in, so a key held by CAST would prove only "this machine", not
a person. Adding it without a stated requirement adds a security surface and a false sense of
proof.

**If a requirement appears, the cheap options to consider first** (none approved): the
recipient signs or timestamps the file outside CAST; the operator signs the exported JSON with
their own tool (for example a detached signature over the file bytes). Both keep CAST free of
keys. Digest-over-canonical-JSON would then not be the thing signed; the file bytes would be.

---

## PD3. TXT, CSV and ZIP: design review first, nothing implemented

**Decision:** No inspector for `.txt`, `.csv` or `.zip` is built until the design in
`docs/DESIGN-TEXT-CSV-ZIP.md` is reviewed and approved. Until then:
- release policy v1.0.0 is frozen;
- these formats are **not** READY-eligible;
- extension recognition is never treated as inspection.

**What the code does today:** `inspectors` lists PDF, DOCX, XLSX, PPTX and image only
(`packages/inspectors/src/index.ts:97-103`). A file no inspector claims is recorded as
`NOT_SCANNED` with "No inspector claims this file type" (`apps/server/src/scan.ts:262-284`).
`NOT_SCANNED` counts as unsupported, so the run is not complete
(`packages/core/src/repository.ts:1836`) and the release engine returns NEEDS REVIEW with
`incomplete_security_coverage` (`packages/release-engine/src/evaluate.ts:338-345`).
`docs/GAP-ANALYSIS.md` G2 and G11 describe the operator impact. That text in
`evaluate.ts:342` still mentions "a policy-permitted exception" that does not exist; this is
noted in the design doc and is not changed here.

**Why:** Adding an inspector that can report a complete file would change when READY is
reachable. That is a policy change in effect, so it needs its own approval
(`docs/DESIGN-TEXT-CSV-ZIP.md` section 12).

---

## PD4. Deleting a delivery leaves one minimal tombstone (DECISIONS D37)

**Decision:** Deleting a delivery purges files, findings, decisions and audit rows, and keeps
exactly one append-only row proving the deletion happened.

**What the code does today**
- `deleteDelivery(id, {actor, reason})` inserts one `deletion_records` row in the same
  transaction as the purge: delivery id, deletion time, actor (default `user`, max 120),
  optional reason (max 500). No names, contents or findings
  (`packages/core/src/repository.ts:914-960`, table at `:445`).
- `BEFORE UPDATE` and `BEFORE DELETE` triggers on `deletion_records` abort
  (`repository.ts:452-456`).
- `DELETE /api/deliveries/:id` accepts an optional JSON body `{actor, reason}`;
  `GET /api/deletions` lists the rows (`apps/server/src/routes.ts:216-223`).
- `release_exports` rows are never deleted (DECISIONS D35).

**Limits:** Anyone with raw database access can drop the triggers. The row is not signed
(see PD2). The actor is as typed.

**Would reopen if:** a requirement needs the tombstone to carry more (for example file counts).
That conflicts with "no evidence kept" and needs the owner.
