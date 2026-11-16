/**
 * CAST scan lifecycle and run history.
 *
 * A scan is a deterministic engine run over one delivery. Its lifecycle is
 * explicit and persisted, so a delivery can never appear "clean" merely
 * because a scan crashed or never ran:
 *
 * - NOT_SCANNED            no run exists for the delivery.
 * - QUEUED                 a run record exists; no file has been inspected.
 * - SCANNING               the engine is working; counters reflect finished files only.
 * - COMPLETED              every file was inspected and every check verified.
 * - COMPLETED_WITH_ERRORS  the run finished, but at least one file could not be
 *                          fully verified (unsupported format, capability gap,
 *                          failed inspection). `complete` is false.
 * - FAILED                 the run itself aborted before finishing.
 *
 * `complete` is deliberately strict: it is true only when the delivery had at
 * least one file and every file's inspector verified every declared capability
 * (PASSED or FINDINGS). A run with unverified security-relevant content always
 * reports `complete: false` and a non-zero `unverifiedSecurityFiles`.
 *
 * Coverage is produced by `@cast/inspectors` from deterministic declarations and
 * check results. Nothing in this model is AI-derived.
 */
import { z } from "zod";
import {
  CheckResultSchema,
  CoverageSummarySchema,
} from "./coverage.js";
import { PackageAnalysisSchema } from "./package.js";

export const ScanLifecycle = {
  NotScanned: "NOT_SCANNED",
  Queued: "QUEUED",
  Scanning: "SCANNING",
  Completed: "COMPLETED",
  CompletedWithErrors: "COMPLETED_WITH_ERRORS",
  Failed: "FAILED",
} as const;
export type ScanLifecycle = (typeof ScanLifecycle)[keyof typeof ScanLifecycle];

export const ScanLifecycleSchema = z.nativeEnum(ScanLifecycle);

/** The statuses a single file can hold within a run. */
export const FileScanStatus = {
  NotScanned: ScanLifecycle.NotScanned,
  Completed: ScanLifecycle.Completed,
  CompletedWithErrors: ScanLifecycle.CompletedWithErrors,
  Failed: ScanLifecycle.Failed,
} as const;
export type FileScanStatus =
  (typeof FileScanStatus)[keyof typeof FileScanStatus];

/** True for statuses that mean the run has settled and will not change again. */
export function isTerminalScanStatus(status: ScanLifecycle): boolean {
  return (
    status === ScanLifecycle.Completed ||
    status === ScanLifecycle.CompletedWithErrors ||
    status === ScanLifecycle.Failed
  );
}

/** Result of inspecting one file within a run. */
export const ScannedFileSchema = z.object({
  fileId: z.string(),
  fileName: z.string(),
  /** Delivery-relative path, for display. */
  path: z.string(),
  /** Stable order within the run (upload order). */
  position: z.number().int().nonnegative(),
  status: ScanLifecycleSchema,
  /** Inspector that claimed the file, or null when none did / it crashed early. */
  inspectorId: z.string().nullable(),
  /** Format verified by parsing, or null when it could not be established. */
  verifiedFormat: z.string().nullable(),
  coverage: CoverageSummarySchema,
  /** One result per declared capability, in declaration order. */
  checks: z.array(CheckResultSchema),
  findingCount: z.number().int().nonnegative(),
  limitations: z.array(z.string()).default([]),
  /** Error text when the inspection itself failed. */
  error: z.string().nullable().default(null),
});
export type ScannedFile = z.infer<typeof ScannedFileSchema>;

const ScanRunFields = {
  id: z.string(),
  deliveryId: z.string(),
  /** 1-based sequence within the delivery. */
  number: z.number().int().positive(),
  status: ScanLifecycleSchema,
  queuedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  filesTotal: z.number().int().nonnegative(),
  filesInspected: z.number().int().nonnegative(),
  findingsTotal: z.number().int().nonnegative(),
  /** Files whose every declared capability verified. */
  filesVerified: z.number().int().nonnegative(),
  /** Files inspected with a coverage gap. */
  filesPartial: z.number().int().nonnegative(),
  /** Files no inspector could claim. */
  filesUnsupported: z.number().int().nonnegative(),
  /** Files whose inspection errored. */
  filesFailed: z.number().int().nonnegative(),
  /** Files with unverified security-relevant content (partial + unsupported + failed). */
  unverifiedSecurityFiles: z.number().int().nonnegative(),
  /** Strict: filesTotal > 0 and every file fully verified. */
  complete: z.boolean(),
  limitations: z.array(z.string()).default([]),
  rulesApplied: z.array(z.string()).default([]),
  /** Run-level failure message, or null. */
  error: z.string().nullable().default(null),
};

export const ScanRunSummarySchema = z.object(ScanRunFields);
export type ScanRunSummary = z.infer<typeof ScanRunSummarySchema>;

export const ScanRunSchema = z.object({
  ...ScanRunFields,
  files: z.array(ScannedFileSchema).default([]),
  /**
   * Package-level analysis for this run, or null when none was recorded
   * (a FAILED run, or a run recorded before Phase 4). Null is never
   * "the package is consistent".
   */
  packageAnalysis: PackageAnalysisSchema.nullable().default(null),
});
export type ScanRun = z.infer<typeof ScanRunSchema>;
