/**
 * CAST inspection record - manifest contract (schema version 1.0.0).
 *
 * A record is a snapshot of inspection evidence and operator decisions at one
 * moment. It is not a certification and never an approval. The writer-side
 * schema is `.strict()`; the standalone verifier does not use Zod.
 *
 * Free-text fields are `string | null`: `null` means "withheld at export"
 * (masked mode) or "not recorded". Counts beside masked arrays keep the record
 * honest about how much text exists.
 */
import { z } from "zod";
import { CheckStatusSchema } from "./coverage.js";
import { PackageCheckGroupSchema } from "./package.js";
import { ScanLifecycleSchema } from "./scan.js";
import {
  FindingDecisionKindSchema,
  RequirementMethodSchema,
  RequirementVerificationStatusSchema,
  RequirementCompletionSchema,
} from "./decision.js";

export const RELEASE_RECORD_SCHEMA_VERSION = "1.0.0" as const;
export const RELEASE_RECORD_CANONICALIZATION = "cast-c14n-1" as const;

export const EvidenceDetail = {
  Full: "full",
  Masked: "masked",
} as const;
export type EvidenceDetail = (typeof EvidenceDetail)[keyof typeof EvidenceDetail];
export const EvidenceDetailSchema = z.nativeEnum(EvidenceDetail);

export const ExportCurrentness = {
  MatchesCurrent: "matches_current",
  Superseded: "superseded",
  DeliveryRemoved: "delivery_removed",
} as const;
export type ExportCurrentness =
  (typeof ExportCurrentness)[keyof typeof ExportCurrentness];
export const ExportCurrentnessSchema = z.nativeEnum(ExportCurrentness);

/** The three states a record can describe. `not_evaluated` is never exported. */
export const RecordDecisionStatusSchema = z.enum([
  "ready",
  "needs_review",
  "blocked",
]);
export type RecordDecisionStatus = z.infer<typeof RecordDecisionStatusSchema>;

export const RecordBannerCodeSchema = z.enum([
  "INSPECTION_READY",
  "INSPECTION_NEEDS_REVIEW",
  "INSPECTION_BLOCKED",
]);
export type RecordBannerCode = z.infer<typeof RecordBannerCodeSchema>;

export const RecordFlagSchema = z.enum([
  "run_failed",
  "coverage_incomplete",
  "unverified_security_content",
  "package_analysis_absent",
  "package_analysis_incomplete",
  "waivers_present",
  "exceptions_present",
  "evidence_masked",
]);
export type RecordFlag = z.infer<typeof RecordFlagSchema>;

// These mirror the enums in index.ts. index.ts re-exports this module, so
// importing them here would be a circular import evaluated too early.
// The test in packages/release-record/test/contract.test.ts keeps them equal.
export const RECORD_SEVERITY_VALUES = [
  "critical",
  "high",
  "medium",
  "low",
  "informational",
] as const;
export const RECORD_FINDING_CATEGORY_VALUES = [
  "metadata",
  "hidden_content",
  "comments",
  "tracked_changes",
  "personal_data",
  "geolocation",
  "version",
  "requirement",
  "consistency",
  "anomaly",
  "archive",
  "format",
  "integrity",
  "scope",
  "limitation",
] as const;
export const RECORD_INSPECTION_KIND_VALUES = ["verified", "inferred"] as const;
export const RECORD_FILE_STATUS_VALUES = [
  "pending",
  "stored",
  "rejected",
  "inspected",
  "unsupported",
] as const;
const SeverityLiteral = z.enum(RECORD_SEVERITY_VALUES);
const FindingCategoryLiteral = z.enum(RECORD_FINDING_CATEGORY_VALUES);
const InspectionKindLiteral = z.enum(RECORD_INSPECTION_KIND_VALUES);
const FileStatusLiteral = z.enum(RECORD_FILE_STATUS_VALUES);

const nText = z.string().nullable();
const count = z.number().int().nonnegative();

/* ------------------------------------------------------------------ */
/* Manifest parts                                                      */
/* ------------------------------------------------------------------ */

const ReasonSchema = z
  .object({
    code: z.string(),
    message: nText,
    refs: z
      .object({
        findingIds: z.array(z.string()),
        requirementIds: z.array(z.string()),
        fileIds: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

const UnverifiedAreaRecordSchema = z
  .object({
    fileId: z.string().nullable(),
    fileName: z.string().nullable(),
    capability: z.string().nullable(),
    status: z.string().nullable(),
    detail: nText,
    message: nText,
  })
  .strict();

const ExceptionRecordSchema = z
  .object({
    findingId: z.string(),
    fingerprint: nText,
    ruleId: z.string(),
    hardBlock: z.boolean(),
    policyPermits: z.boolean(),
    reason: z.string(),
    actor: z.string(),
    decidedAt: z.string(),
  })
  .strict();

const DecisionBlockSchema = z
  .object({
    id: z.string(),
    status: RecordDecisionStatusSchema,
    evaluatedAt: z.string(),
    policyVersion: z.string(),
    fingerprint: z.string(),
    runId: z.string().nullable(),
    runNumber: z.number().int().positive().nullable(),
    runStatus: z.string().nullable(),
    reasons: z.array(ReasonSchema),
    blockingConditions: z.array(ReasonSchema),
    reviewItems: z.array(ReasonSchema),
    unverifiedAreas: z.array(UnverifiedAreaRecordSchema),
    requirementCompletion: RequirementCompletionSchema,
    exceptions: z.array(ExceptionRecordSchema),
  })
  .strict();

const DeliveryBlockSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    recipient: z.string(),
    createdAt: z.string(),
    demo: z.boolean(),
    restrictedTermsCount: count,
    purpose: nText,
    description: nText,
    brief: nText,
    notes: nText,
    restrictedTerms: z.array(z.string()).nullable(),
  })
  .strict();

const ProvenanceSchema = z
  .object({
    deliveryId: z.string(),
    runId: z.string(),
    runNumber: z.number().int().positive(),
    decisionId: z.string(),
    decisionEvaluatedAt: z.string(),
    policyVersion: z.string(),
    deliveryFingerprint: z.string(),
    freshAtCreation: z.literal(true),
  })
  .strict();

const CoverageBlockSchema = z
  .object({
    runComplete: z.boolean(),
    filesTotal: count,
    filesVerified: count,
    filesPartial: count,
    filesUnsupported: count,
    filesFailed: count,
    unverifiedSecurityFiles: count,
    fileCheckStatusCounts: z.record(z.string(), count),
    packageCheckStatusCounts: z.record(z.string(), count).nullable(),
  })
  .strict();

const RunBlockSchema = z
  .object({
    id: z.string(),
    number: z.number().int().positive(),
    status: ScanLifecycleSchema,
    queuedAt: z.string(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    filesInspected: count,
    findingsTotal: count,
    rulesApplied: z.array(z.string()),
    limitations: z.array(z.string()).nullable(),
    limitationCount: count,
    error: nText,
  })
  .strict();

const FileCheckSchema = z
  .object({
    capability: z.string(),
    status: CheckStatusSchema,
    detail: nText,
    findingRules: z.array(z.string()),
  })
  .strict();

const FileScanSchema = z
  .object({
    status: ScanLifecycleSchema,
    inspectorId: z.string().nullable(),
    verifiedFormat: z.string().nullable(),
    coverage: z
      .object({
        declared: count,
        counts: z.record(z.string(), count),
        complete: z.boolean(),
        unverified: z.array(
          z
            .object({
              capability: z.string(),
              status: CheckStatusSchema,
              detail: nText,
            })
            .strict(),
        ),
      })
      .strict(),
    checks: z.array(FileCheckSchema),
    findingCount: count,
    limitations: z.array(z.string()).nullable(),
    limitationCount: count,
    error: nText,
  })
  .strict();

const FileRecordSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    path: z.string(),
    format: z.string().nullable(),
    extension: z.string().nullable(),
    size: count,
    sha256: z.string(),
    status: FileStatusLiteral,
    error: nText,
    importedAt: z.string(),
    scan: FileScanSchema.nullable(),
  })
  .strict();

const PackageAnalysisRecordSchema = z
  .object({
    runId: z.string(),
    checks: z.array(
      z
        .object({
          checkId: z.string(),
          label: z.string(),
          group: PackageCheckGroupSchema,
          status: CheckStatusSchema,
          findingRules: z.array(z.string()),
          detail: nText,
          filesConsidered: count,
          filesExcluded: count,
        })
        .strict(),
    ),
    rulesApplied: z.array(z.string()),
    limitations: z.array(z.string()).nullable(),
    limitationCount: count,
    complete: z.boolean(),
    findingsTotal: count,
    recordedAt: z.string(),
  })
  .strict();

const FindingRecordSchema = z
  .object({
    id: z.string(),
    ruleId: z.string(),
    fileId: z.string().nullable(),
    fileName: z.string().nullable(),
    category: FindingCategoryLiteral,
    severity: SeverityLiteral,
    confidence: z.number().min(0).max(1),
    reviewRequired: z.boolean(),
    kind: InspectionKindLiteral,
    runId: z.string().nullable(),
    /** Present in full mode only (a hash of the excerpt is guessable). */
    fingerprint: nText,
    title: nText,
    explanation: nText,
    recommendedAction: nText,
    limitationRecorded: z.boolean(),
    limitation: nText,
    evidence: z.array(
      z
        .object({
          fileId: z.string(),
          locator: z.string().nullable(),
          source: z.string(),
          excerpt: nText,
        })
        .strict(),
    ),
  })
  .strict();

const OperatorSchema = z
  .object({
    requirements: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          required: z.boolean(),
          status: RequirementVerificationStatusSchema,
          method: RequirementMethodSchema,
          confirmed: z.boolean(),
          matchedFileIds: z.array(z.string()),
          description: nText,
          notes: nText,
          waiverReason: z.string().nullable(),
          waiverActor: z.string().nullable(),
          waivedAt: z.string().nullable(),
          waiverPolicyVersion: z.string().nullable(),
        })
        .strict(),
    ),
    triage: z.array(
      z
        .object({
          recordId: z.string(),
          findingId: z.string(),
          fingerprint: nText,
          ruleId: z.string(),
          kind: FindingDecisionKindSchema,
          reason: z.string(),
          actor: z.string(),
          decidedAt: z.string(),
          policyVersion: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export const ReleaseRecordManifestSchema = z
  .object({
    schemaVersion: z.literal(RELEASE_RECORD_SCHEMA_VERSION),
    recordId: z.string().min(1),
    sequence: z.number().int().positive(),
    createdAt: z.string(),
    generator: z
      .object({ name: z.literal("cast"), version: z.string() })
      .strict(),
    options: z
      .object({
        evidenceDetail: EvidenceDetailSchema,
        createdBy: z.string(),
      })
      .strict(),
    masking: z
      .object({
        applied: z.array(z.string()),
        notApplied: z.array(z.string()),
        warning: z.string(),
      })
      .strict()
      .nullable(),
    banner: z
      .object({
        code: RecordBannerCodeSchema,
        title: z.string(),
        text: z.string(),
        flags: z.array(RecordFlagSchema),
      })
      .strict(),
    statement: z.string(),
    delivery: DeliveryBlockSchema,
    provenance: ProvenanceSchema,
    decision: DecisionBlockSchema,
    coverage: CoverageBlockSchema,
    run: RunBlockSchema,
    files: z.array(FileRecordSchema),
    packageAnalysis: PackageAnalysisRecordSchema.nullable(),
    findings: z.array(FindingRecordSchema),
    operator: OperatorSchema,
    integrity: z
      .object({
        algorithm: z.literal("sha256"),
        canonicalization: z.literal(RELEASE_RECORD_CANONICALIZATION),
        covers: z.string(),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
        statement: z.string(),
      })
      .strict(),
  })
  .strict();
export type ReleaseRecordManifest = z.infer<typeof ReleaseRecordManifestSchema>;

/* ------------------------------------------------------------------ */
/* Export summary (list / history rows)                                */
/* ------------------------------------------------------------------ */

export const ExportSummarySchema = z
  .object({
    id: z.string(),
    deliveryId: z.string(),
    deliveryName: z.string(),
    deliveryExists: z.boolean(),
    sequence: z.number().int().positive(),
    createdAt: z.string(),
    createdBy: z.string(),
    decisionStatus: RecordDecisionStatusSchema,
    policyVersion: z.string(),
    evidenceDetail: EvidenceDetailSchema,
    /** Digest of the canonical manifest JSON (not the file's SHA-256). */
    digest: z.string(),
    /** SHA-256 of the HTML bytes. The HTML is derived from the manifest. */
    reportSha256: z.string(),
    flags: z.array(RecordFlagSchema),
    currentness: ExportCurrentnessSchema,
    manifestBytes: count,
    reportBytes: count,
  })
  .strict();
export type ExportSummary = z.infer<typeof ExportSummarySchema>;
