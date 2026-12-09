/**
 * CAST shared domain model.
 *
 * These types and schemas are the contract between every CAST package and the API.
 * Anything persisted, returned over HTTP, or written into a report passes through here.
 */
import { z } from "zod";
import {
  RequirementVerificationStatus,
  RequirementMethod,
} from "./decision.js";

/* ------------------------------------------------------------------ */
/* Enums                                                               */
/* ------------------------------------------------------------------ */

export const Severity = {
  Critical: "critical",
  High: "high",
  Medium: "medium",
  Low: "low",
  Informational: "informational",
} as const;
export type Severity = (typeof Severity)[keyof typeof Severity];
export const SEVERITY_ORDER: Severity[] = [
  Severity.Critical,
  Severity.High,
  Severity.Medium,
  Severity.Low,
  Severity.Informational,
];

export const FindingCategory = {
  Metadata: "metadata",
  HiddenContent: "hidden_content",
  Comments: "comments",
  TrackedChanges: "tracked_changes",
  PersonalData: "personal_data",
  Geolocation: "geolocation",
  Version: "version",
  Requirement: "requirement",
  Consistency: "consistency",
  Anomaly: "anomaly",
  Archive: "archive",
  Format: "format",
  Integrity: "integrity",
  Scope: "scope",
  Limitation: "limitation",
} as const;
export type FindingCategory =
  (typeof FindingCategory)[keyof typeof FindingCategory];

export const FindingStatus = {
  Open: "open",
  Resolved: "resolved",
  Dismissed: "dismissed",
  Accepted: "accepted",
} as const;
export type FindingStatus = (typeof FindingStatus)[keyof typeof FindingStatus];

export const ReleaseState = {
  Ready: "ready",
  NeedsReview: "needs_review",
  Blocked: "blocked",
  NotScanned: "not_scanned",
} as const;
export type ReleaseState = (typeof ReleaseState)[keyof typeof ReleaseState];

export const InspectionKind = {
  Verified: "verified",
  Inferred: "inferred",
} as const;
export type InspectionKind =
  (typeof InspectionKind)[keyof typeof InspectionKind];

export const DeliveryState = {
  Draft: "draft",
  Imported: "imported",
  Inspecting: "inspecting",
  Inspected: "inspected",
  Released: "released",
} as const;
export type DeliveryState = (typeof DeliveryState)[keyof typeof DeliveryState];

/* ------------------------------------------------------------------ */
/* Finding model                                                       */
/* ------------------------------------------------------------------ */

/**
 * A single piece of evidence supporting a finding. Evidence is always tied to a file
 * and a location within it (or a whole-file property such as a hash).
 */
export const EvidenceSchema = z.object({
  /** Delivery-relative file id this evidence came from. */
  fileId: z.string(),
  /** Optional location inside the file (XML part, page, cell, metadata key...). */
  locator: z.string().optional(),
  /** Short excerpt of the actual observed value. Treated as untrusted display text. */
  excerpt: z.string().optional(),
  /** How this evidence was obtained (parser / rule name). */
  source: z.string(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const FindingSchema = z.object({
  /** Stable id (uuid) for this finding within a scan. */
  id: z.string(),
  /** Rule id from the shared rule catalog, e.g. "pdf.metadata.author". */
  ruleId: z.string(),
  /** File this finding concerns, or null for package-level findings. */
  fileId: z.string().nullable(),
  /** Original filename (delivery-relative) for display. */
  fileName: z.string().nullable(),
  category: z.nativeEnum(FindingCategory),
  severity: z.nativeEnum(Severity),
  /** 0..1 — confidence in the *observation* (not in the AI's interpretation). */
  confidence: z.number().min(0).max(1),
  title: z.string(),
  explanation: z.string(),
  evidence: z.array(EvidenceSchema),
  recommendedAction: z.string(),
  /** True when a human must look at the source file to settle the question. */
  reviewRequired: z.boolean(),
  /** verified = deterministic parser output; inferred = AI-assisted interpretation. */
  kind: z.nativeEnum(InspectionKind),
  status: z.nativeEnum(FindingStatus).default(FindingStatus.Open),
  /** Populated when the inspector could not complete a check. */
  limitation: z.string().nullable().default(null),
  /** Run that produced this finding; null only for pre-Phase-3 legacy findings. */
  runId: z.string().nullable().default(null),
});
export type Finding = z.infer<typeof FindingSchema>;

export const FindingInputSchema = FindingSchema.omit({
  id: true,
  status: true,
  runId: true,
});
export type FindingInput = z.input<typeof FindingInputSchema>;

/* ------------------------------------------------------------------ */
/* Requirements & brief                                                */
/* ------------------------------------------------------------------ */

export const RequirementSchema = z.object({
  id: z.string(),
  /** Human label, e.g. "Brand guidelines". */
  label: z.string().min(1).max(200),
  /** Free-text description of what satisfies this requirement. */
  description: z.string().default(""),
  /** Operator notes on this requirement. */
  notes: z.string().default(""),
  /** true = required for release; false = optional / nice-to-have. */
  required: z.boolean().default(true),
  /**
   * File ids (delivery-relative) believed to satisfy this requirement.
   * Determined by package intelligence and confirmed/edited by the user.
   */
  matchedFileIds: z.array(z.string()).default([]),
  /** Whether the user has explicitly confirmed the match. */
  confirmed: z.boolean().default(false),
  /** Verification status. The engine reads this persisted status, never guesses. */
  status: z.nativeEnum(RequirementVerificationStatus).default(
    RequirementVerificationStatus.Unverified,
  ),
  /** How the current status was reached: manual operator action, accepted suggestion, waiver. */
  method: z.nativeEnum(RequirementMethod).default(RequirementMethod.Manual),
  /** Waiver metadata — populated only while status = waived. */
  waiverReason: z.string().nullable().default(null),
  waiverActor: z.string().nullable().default(null),
  waivedAt: z.string().nullable().default(null),
  waiverPolicyVersion: z.string().nullable().default(null),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const RequirementInputSchema = RequirementSchema.omit({
  id: true,
  matchedFileIds: true,
  confirmed: true,
});
export type RequirementInput = z.input<typeof RequirementInputSchema>;

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

export const FileStatus = {
  Pending: "pending",
  Stored: "stored",
  Rejected: "rejected",
  Inspected: "inspected",
  Unsupported: "unsupported",
} as const;
export type FileStatus = (typeof FileStatus)[keyof typeof FileStatus];

export const StoredFileSchema = z.object({
  /** Stable id assigned at ingestion. */
  id: z.string(),
  /** Sanitized, delivery-relative display name. */
  name: z.string(),
  /** Path within the delivery (folders preserved from ZIP / folder import). */
  path: z.string(),
  /** Detected MIME/format, null until format detection runs. */
  format: z.string().nullable(),
  /** Declared extension (lowercase, no dot). */
  extension: z.string().nullable(),
  size: z.number().int().nonnegative(),
  sha256: z.string(),
  status: z.nativeEnum(FileStatus),
  /** Populated when status = rejected/unsupported. */
  error: z.string().nullable().default(null),
  importedAt: z.string(),
});
export type StoredFile = z.infer<typeof StoredFileSchema>;

/* ------------------------------------------------------------------ */
/* Deliveries                                                          */
/* ------------------------------------------------------------------ */

export const DeliverySchema = z.object({
  id: z.string(),
  name: z.string(),
  recipient: z.string(),
  description: z.string().default(""),
  purpose: z.string().default(""),
  /** Raw natural-language brief as entered by the user. */
  brief: z.string().default(""),
  /** Terms/content the user explicitly said must NOT appear. */
  restrictedTerms: z.array(z.string()).default([]),
  /** Free-form special instructions. */
  notes: z.string().default(""),
  state: z.nativeEnum(DeliveryState),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set by the release engine; null until first evaluation. */
  releaseState: z.nativeEnum(ReleaseState).nullable().default(null),
  /** True when this delivery was created by the built-in demo generator. */
  demo: z.boolean().default(false),
});
export type Delivery = z.infer<typeof DeliverySchema>;

export const CreateDeliveryInputSchema = z.object({
  name: z.string().min(1).max(200),
  recipient: z.string().min(1).max(200),
  description: z.string().max(4000).default(""),
  purpose: z.string().max(1000).default(""),
  brief: z.string().max(8000).default(""),
  restrictedTerms: z.array(z.string().max(120)).max(100).default([]),
  notes: z.string().max(4000).default(""),
  demo: z.boolean().default(false),
});
export type CreateDeliveryInput = z.infer<typeof CreateDeliveryInputSchema>;
/**
 * Raw (pre-parse) shape: fields with `.default()` are optional. Use this for function
 * signatures that accept author input directly (e.g. repository.createDelivery).
 */
export type CreateDeliveryFields = z.input<typeof CreateDeliveryInputSchema>;

export const UpdateDeliveryInputSchema = CreateDeliveryInputSchema.partial();
export type UpdateDeliveryInput = z.infer<typeof UpdateDeliveryInputSchema>;

/* ------------------------------------------------------------------ */
/* Scan / inspection bookkeeping                                       */
/* ------------------------------------------------------------------ */

export const ScanSummarySchema = z.object({
  deliveryId: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  filesInspected: z.number().int().nonnegative(),
  filesTotal: z.number().int().nonnegative(),
  findingsTotal: z.number().int().nonnegative(),
  /** Limitations encountered during the scan (unresolved by design). */
  limitations: z.array(z.string()).default([]),
  /** Rules that actually executed during this scan. */
  rulesApplied: z.array(z.string()).default([]),
});
export type ScanSummary = z.infer<typeof ScanSummarySchema>;

/* ------------------------------------------------------------------ */
/* API error envelope                                                  */
/* ------------------------------------------------------------------ */

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/* ------------------------------------------------------------------ */
/* Inspection coverage                                                 */
/* ------------------------------------------------------------------ */

export * from "./coverage.js";
export * from "./scan.js";
export * from "./decision.js";
export * from "./package.js";
export * from "./release-record.js";
