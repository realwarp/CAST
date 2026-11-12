/**
 * CAST inspection coverage model.
 *
 * A file with zero findings must never be interpreted as a file that passed
 * every relevant inspection. This model makes inspection *coverage* an
 * explicit, deterministic artifact of the inspection engine:
 *
 * - Every inspector declares, up front, the capabilities it intends to
 *   establish for the files it accepts (`CapabilityDeclaration`).
 * - Every declared capability resolves to exactly one `CheckResult` with an
 *   explicit status. Silence is not success: a declared capability with no
 *   reported result is recorded as SKIPPED, never as a pass.
 * - `CoverageSummary` aggregates per-file coverage and separates
 *   "nothing was found" from "we could not look".
 *
 * Status semantics — fixed across every inspector, the API, and the UI:
 *
 * - PASSED       the check ran to completion over its full scope and found nothing.
 * - FINDINGS     the check ran to completion and produced findings.
 * - UNSUPPORTED  the inspector cannot perform this check on this file
 *                (capability gap: encrypted content, constructs the
 *                deterministic parser cannot resolve). Never a success.
 * - SKIPPED      the check was deliberately not run to completion (resource
 *                cap, blocked precondition, or an implementation that failed to
 *                report). May carry partial findings.
 * - FAILED       the check was attempted but errored.
 *
 * Only PASSED and FINDINGS mean "verified". Every other status is a coverage
 * gap, and gaps in security-relevant capabilities surface in
 * `CoverageSummary.unverified` so a release decision can refuse to treat an
 * incompletely inspected delivery as clean.
 *
 * Coverage is produced exclusively by deterministic engine code. AI-assisted
 * review may interpret findings, but it never establishes coverage.
 */
import { z } from "zod";

export const CheckStatus = {
  Passed: "PASSED",
  Findings: "FINDINGS",
  Unsupported: "UNSUPPORTED",
  Skipped: "SKIPPED",
  Failed: "FAILED",
} as const;
export type CheckStatus = (typeof CheckStatus)[keyof typeof CheckStatus];

/** Stable iteration order for counts and UI rendering. */
export const CHECK_STATUSES: readonly CheckStatus[] = [
  CheckStatus.Passed,
  CheckStatus.Findings,
  CheckStatus.Unsupported,
  CheckStatus.Skipped,
  CheckStatus.Failed,
];

export const CheckStatusSchema = z.nativeEnum(CheckStatus);

/**
 * What an inspector promises to establish for one file. Declared before any
 * inspection code runs, so coverage cannot be back-filled from whatever the
 * inspector happened to look at.
 */
export const CapabilityDeclarationSchema = z.object({
  /** Stable identifier, e.g. "pdf.javascript". */
  id: z.string().min(1),
  /** One-line human description of the property this check establishes. */
  label: z.string().min(1),
  /**
   * True when an unverified result is security-relevant: it must appear in
   * `CoverageSummary.unverified` and prevent `complete` from being reported.
   */
  securityRelevant: z.boolean(),
});
export type CapabilityDeclaration = z.infer<typeof CapabilityDeclarationSchema>;

/** Result of one declared capability for one file. */
export const CheckResultSchema = z.object({
  /** Capability id this result reports on (must match a declaration). */
  capability: z.string().min(1),
  status: CheckStatusSchema,
  /** Human-readable reason for the status, or extra context when verified. */
  detail: z.string().optional(),
  /** Rule ids of findings recorded against this check (stable, de-duplicated). */
  findingRules: z.array(z.string()).default([]),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

/** A security-relevant capability that was not established. */
export const UnverifiedCapabilitySchema = z.object({
  capability: z.string().min(1),
  status: CheckStatusSchema,
  detail: z.string().optional(),
});
export type UnverifiedCapability = z.infer<typeof UnverifiedCapabilitySchema>;

/**
 * Per-file coverage summary.
 *
 * Three distinguishable tiers for a release decision:
 * 1. `complete === true`                    — every declared check ran to completion.
 * 2. `complete === false`, `unverified` []  — gaps exist, none security-relevant.
 * 3. `complete === false`, `unverified` > 0 — security-relevant content is unverified.
 */
export const CoverageSummarySchema = z.object({
  /** Number of capabilities the inspector declared for this file. */
  declared: z.number().int().nonnegative(),
  /** One count per status. Every declared capability contributes exactly once. */
  counts: z.record(CheckStatusSchema, z.number().int().nonnegative()),
  /** Security-relevant capabilities not in {PASSED, FINDINGS}, in declaration order. */
  unverified: z.array(UnverifiedCapabilitySchema),
  /** True iff every declared capability ran to completion (PASSED or FINDINGS). */
  complete: z.boolean(),
});
export type CoverageSummary = z.infer<typeof CoverageSummarySchema>;
