# CAST — Phase 3 Checkpoint A: Repository Audit

**Date:** 2026-11-12 · **Scope:** what exists today, what is missing, and the consequences for Phase 3 design. Point-in-time audit; `ARCHITECTURE.md` remains the as-built source of truth.

## What already exists (verified in code)

| Area | State | Where |
|---|---|---|
| Coverage model (PASSED/FINDINGS/UNSUPPORTED/SKIPPED/FAILED, security-relevant gaps) | built, persisted | `packages/shared/src/coverage.ts`, `scan.ts`; `apps/server/src/scan.ts` |
| Scan lifecycle + append-only run history (`scan_runs`, `scan_file_results`), orphaned runs settled FAILED at boot | built | `packages/shared/src/scan.ts`; `repository.ts` (`recoverInterruptedScans`) |
| Settled runs carry per-run `complete`, `unverifiedSecurityFiles`, `filesVerified/Partial/Unsupported/Failed` | built | `ScanRunSummary`/`ScanRun` (shared `scan.ts`) |
| Findings with evidence, delivery-scoped, `status: open/resolved/dismissed/accepted` | built, **partial** | shared `index.ts` (`Finding`, `FindingStatus`); repo findings table; rescan deletes open findings |
| Requirement model with `matchedFileIds` + `confirmed` | built, **partial** | shared `RequirementSchema`; `requirements` table; UI: add/remove only |
| ReleaseState legacy enum (`ready/needs_review/blocked/not_scanned`), `delivery.release_state` column, `setReleaseState()`, `VerdictBadge` on list screens | built, **dead code path** | shared `index.ts`; `repository.ts:552` (no callers); `ui.tsx`; verdicts always render "Not evaluated" |
| Audit trail (`recordAudit/listAudit`, `audit_events` table, actor as free text) | built | `packages/core/src/repository.ts` (defined there, not shared) |
| Restricted terms | **stored only — never checked against content** | ingest at create/edit; UI display; zero checkers |
| API contracts: no decision/triage/waive endpoints | missing | `apps/server/src/routes.ts` (373 lines) |
| Per-file sha256 for every stored file | built | `files` table + `FileStore` |
| Delivery workspace bundle | built | `GET /api/deliveries/:id` (delivery + files + requirements + findings + scan bundle + audit) |

## What does not exist

1. The release-decision engine itself (making CAST's `complete` → READY/NEEDS_REVIEW/BLOCKED).
2. Persisted decision history, policy versioning, stale-decision detection.
3. Finding triage records with reason/operator/policy (current `FindingStatus` is a bare status flag; open findings are *deleted* on rescan, so undecided history is lost).
4. Requirement verification statuses (UNVERIFIED/MATCHED/MISSING/NEEDS_REVIEW/WAIVED), match suggestions, waivers.
5. Restricted-term content checking (only storage exists).
6. `setReleaseState` caller; anything computing a verdict.

## Consequences for Phase 3

- New package `packages/release-engine` (pure, no React/HTTP/SQLite/AI): snapshot in → decision out; policy versioned; `evaluatedAt` injected.
- Findings must become run-scoped (`run_id` nullable → legacy) so a discovered finding stays part of its run forever; triage becomes an append-only `finding_decisions` table with a stable fingerprint (`ruleId|fileId|evidence locator+excerpt`) so decisions carry forward across rescans.
- Decisions append-only in new `decision_records`; staleness = stored fingerprint of sorted `(fileId, sha256)` (+ requirements hash) vs current — mismatch ⇒ decision no longer current, and READY requires a fresh settled run after any change.
- Restricted terms: only text the engine genuinely extracts may be scanned (PDF page text via pdfjs within the existing 300-page cap; OOXML XML text parts; images ⇒ recorded limitation, never "clean").
- Audit trail gets explicit decision/waiver actions; `AuditEvent` type should move toward shared for the web API contract (noted, not done in this checkpoint).
- The seven `ReleaseState`/`VerdictBadge` pieces are kept and wired to the new engine — not replaced blindly.

## Non-goals / constraints honored

- No AI in the decision path; deterministic only.
- Inspection, coverage, triage, requirement verification and release decisions stay distinct concepts.
- Legacy M1 behaviors that remain valid (CREATE/IMPORT, audit, ingest limits) are preserved; no stable component is rewritten for its own sake.
