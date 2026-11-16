/**
 * Persisted package-analysis record (Phase 4).
 *
 * A package analysis is produced by `@cast/intelligence` after every file in a
 * run has settled, and stored against that run. It is deliberately *not* a
 * verdict: it records exactly which package checks ran, what each one could
 * examine, and what it could not — the same PASSED / FINDINGS / UNSUPPORTED /
 * SKIPPED / FAILED discipline the per-file inspectors use.
 *
 * The findings produced alongside this record are ordinary `Finding`s with
 * `fileId: null`; they live in the findings table so triage, release policy and
 * the audit trail treat them exactly like file findings.
 *
 * This schema is defined in `@cast/shared` (not in `@cast/intelligence`) so the
 * server, the release engine and the web client can read the persisted record
 * without importing the analysis package.
 */
import { z } from "zod";
import { CheckStatus, CheckStatusSchema } from "./coverage.js";

/** The four reading surfaces of package intelligence. */
export const PackageCheckGroupSchema = z.enum([
  "brief",
  "version",
  "consistency",
  "anomaly",
]);
export type PackageCheckGroup = z.infer<typeof PackageCheckGroupSchema>;

/** Result of one declared package check within one run. */
export const PackageCheckResultSchema = z.object({
  /** Stable rule id, e.g. `package.identity.client_conflict`. */
  checkId: z.string().min(1),
  /** Human label from the rule catalog (kept with the record so history reads correctly). */
  label: z.string(),
  group: PackageCheckGroupSchema,
  status: CheckStatusSchema,
  /** Rules that produced findings for this check (0 or 1 today). */
  findingRules: z.array(z.string()).default([]),
  /** What was actually compared, or why the check could not run. */
  detail: z.string(),
  /** Files whose declared inputs were available to this check. */
  filesConsidered: z.number().int().nonnegative(),
  /** Files excluded from this check (rejected duplicates, unsupported content). */
  filesExcluded: z.number().int().nonnegative(),
});
export type PackageCheckResult = z.infer<typeof PackageCheckResultSchema>;

/**
 * One run's package analysis. Immutable once the run has settled; a rescan
 * produces a new record with new findings.
 */
export const PackageAnalysisSchema = z.object({
  runId: z.string(),
  deliveryId: z.string(),
  /** One entry per declared check, in catalog order. */
  checks: z.array(PackageCheckResultSchema),
  /** Rules that ran to completion (PASSED or FINDINGS). */
  rulesApplied: z.array(z.string()).default([]),
  /** Package-level gaps: unextractable files, caps reached, extraction notes. */
  limitations: z.array(z.string()).default([]),
  /** True only when every declared check resolved to PASSED or FINDINGS. */
  complete: z.boolean(),
  /** Package findings recorded for this run (all `fileId: null`). */
  findingsTotal: z.number().int().nonnegative(),
  /** When the analysis was recorded. */
  recordedAt: z.string(),
});
export type PackageAnalysis = z.infer<typeof PackageAnalysisSchema>;

/**
 * Checks that did not run to completion. An empty list is not a claim of
 * safety — read the checks' own details — but it does mean nothing was
 * silently skipped.
 */
export function packageGaps(analysis: PackageAnalysis): PackageCheckResult[] {
  return analysis.checks.filter(
    (check) =>
      check.status !== CheckStatus.Passed &&
      check.status !== CheckStatus.Findings,
  );
}

/** Counts per status, for compact summaries. */
export function packageStatusCounts(
  analysis: PackageAnalysis,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const check of analysis.checks) {
    counts[check.status] = (counts[check.status] ?? 0) + 1;
  }
  return counts;
}
