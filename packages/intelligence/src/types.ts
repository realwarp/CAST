/**
 * @cast/intelligence — input/output contract for deterministic package-level
 * analysis (Phase 4, "Package Intelligence").
 *
 * Ground rules encoded in these types:
 *
 * - The package is pure: no HTTP, no React, no SQLite, no filesystem, no AI.
 *   The caller hands in an already-normalized view of the delivery (files,
 *   requirements, brief, per-file bounded text extraction); this module hands
 *   back findings, per-check coverage and limitations.
 * - Every package check resolves to exactly one `CheckStatus` from the shared
 *   coverage model, and every status carries a human-readable detail. Silence
 *   is never success: a check that could not run reports UNSUPPORTED/SKIPPED/
 *   FAILED, never PASSED.
 * - Findings reuse the shared `FindingInput` contract with `fileId: null`
 *   (package-level) and an evidence array in which every entry cites its own
 *   `fileId`, locator and excerpt — cross-file findings are provably about
 *   both files.
 * - Zod validates the boundary: `parsePackageAnalysisInput` is the only way
 *   in. Malformed input is rejected loudly, never coerced into a plausible
 *   package.
 * - Nothing in this package consults an AI provider, and no rule may ever
 *   auto-block a release: severities are bounded by `MAX_PACKAGE_SEVERITY`
 *   (high) and every rule sets `reviewRequired`.
 */
import { z } from "zod";
import {
  CheckStatus,
  FileStatus,
  FindingCategory,
  InspectionKind,
  RequirementVerificationStatusSchema,
  Severity,
  type FindingInput,
} from "@cast/shared";
import type { ParsedName } from "./names.js";

export const INTELLIGENCE_PACKAGE_VERSION = "0.1.0";

/** Evidence source stamped on every piece of evidence this package produces. */
export const PACKAGE_INTELLIGENCE_SOURCE = "package-intelligence";

/**
 * Highest severity a package rule may declare. Package analysis is
 * deliberately never Critical: no package-level inconsistency is allowed to
 * hard-block a release on its own — it always lands as "needs a human
 * decision" through the existing review path.
 */
export const MAX_PACKAGE_SEVERITY = Severity.High;

/* ------------------------------------------------------------------ */
/* Rule namespace (stable IDs — see docs/PACKAGE_INTELLIGENCE_RULES.md) */
/* ------------------------------------------------------------------ */

export const PackageRuleId = {
  BriefUnrelatedFile: "package.brief.unrelated_file",
  BriefDraftDeliverable: "package.brief.draft_deliverable",
  VersionCompetingFinals: "package.version.competing_finals",
  VersionDraftAlongsideFinal: "package.version.draft_alongside_final",
  IdentityClientConflict: "package.identity.client_conflict",
  IdentityRecipientMismatch: "package.identity.recipient_mismatch",
  IdentityProjectConflict: "package.identity.project_conflict",
  DatesDeadlineConflict: "package.dates.deadline_conflict",
  DatesMetadataConflict: "package.dates.metadata_conflict",
  ContactsEmailConflict: "package.contacts.email_conflict",
  ContactsPhoneConflict: "package.contacts.phone_conflict",
  FinancialTotalConflict: "package.financial.total_conflict",
  FinancialCurrencyMismatch: "package.financial.currency_mismatch",
  DuplicateNearContent: "package.duplicate.near_content",
  AnomalyUnmappedFile: "package.anomaly.unmapped_file",
  AnomalyUnexpectedType: "package.anomaly.unexpected_type",
} as const;
export type PackageRuleId =
  (typeof PackageRuleId)[keyof typeof PackageRuleId];

/** Namespace of a rule id, e.g. "package.version.competing_finals" → "package.version". */
export function ruleNamespace(ruleId: string): string {
  const parts = ruleId.split(".");
  return parts.length > 2 ? parts.slice(0, 2).join(".") : ruleId;
}

/* ------------------------------------------------------------------ */
/* Capability declarations (package checks)                            */
/* ------------------------------------------------------------------ */

/** Which side of the delivery a check consumes. */
export const PackageCheckInputs = {
  Brief: "brief",
  Requirements: "requirements",
  FileNames: "file_names",
  ExtractedText: "extracted_text",
  DocumentMetadata: "document_metadata",
  FileHashes: "file_hashes",
} as const;
export type PackageCheckInputs =
  (typeof PackageCheckInputs)[keyof typeof PackageCheckInputs];

/**
 * A package check declaration. Declared before any rule evaluation runs, so
 * coverage cannot be back-filled from whatever the rules happened to touch.
 *
 * `securityRelevant` is false for every Phase 4 package check: package
 * analysis reads text and names, it never establishes security coverage.
 * Security relevance stays with the per-file inspectors (macros, JavaScript,
 * encryption), which is where release policy reads it.
 */
export interface PackageCheckDeclaration {
  /** Stable capability id — also the rule id this check reports findings for. */
  id: PackageRuleId;
  /** One-line description of the property this check establishes. */
  label: string;
  /** The four package-intelligence subsections (UI grouping). */
  group: "brief" | "version" | "consistency" | "anomaly";
  /** What the check consumes (documented for the coverage report). */
  inputs: readonly PackageCheckInputs[];
  /** File formats the check can actually examine (for coverage honesty). */
  formats: readonly string[];
  securityRelevant: boolean;
  /** Declared, inherent limitation of this check (stated up front, not after the fact). */
  limitation: string;
}

/** All 16 declared package checks, in catalog order (stable for UI + reports). */
export const PACKAGE_CHECKS: readonly PackageCheckDeclaration[] = [
  {
    id: PackageRuleId.BriefUnrelatedFile,
    label: "Files relate to the brief, recipient and requirements",
    group: "brief",
    inputs: [PackageCheckInputs.Brief, PackageCheckInputs.Requirements, PackageCheckInputs.ExtractedText, PackageCheckInputs.FileNames],
    formats: ["pdf", "docx", "xlsx", "pptx", "svg", "plain text"],
    securityRelevant: false,
    limitation:
      "Relates files by shared tokens only; a file that genuinely belongs but shares no tokens with the brief is reported for review, and files without extractable text are not assessed.",
  },
  {
    id: PackageRuleId.BriefDraftDeliverable,
    label: "Brief's final deliverables are not delivered as drafts",
    group: "brief",
    inputs: [PackageCheckInputs.Brief, PackageCheckInputs.Requirements, PackageCheckInputs.FileNames],
    formats: ["file names"],
    securityRelevant: false,
    limitation:
      "Detects draft-named files only; wording of briefs that imply 'final' without the literal token is not detected.",
  },
  {
    id: PackageRuleId.VersionCompetingFinals,
    label: "One unambiguous final version per deliverable",
    group: "version",
    inputs: [PackageCheckInputs.FileNames],
    formats: ["file names"],
    securityRelevant: false,
    limitation:
      "Groups by filename base only; a competing final renamed so its base no longer matches is not detected, and CAST never chooses between the candidates it does find.",
  },
  {
    id: PackageRuleId.VersionDraftAlongsideFinal,
    label: "Drafts are not shipped alongside their final",
    group: "version",
    inputs: [PackageCheckInputs.FileNames],
    formats: ["file names"],
    securityRelevant: false,
    limitation:
      "Filename-token comparison only; drafts named without the literal draft token are not detected.",
  },
  {
    id: PackageRuleId.IdentityClientConflict,
    label: "All files name the same client",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText, PackageCheckInputs.DocumentMetadata],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation:
      "Labeled mentions and document properties only; an unlabeled client name in prose is never attributed.",
  },
  {
    id: PackageRuleId.IdentityRecipientMismatch,
    label: "Files are addressed to the declared recipient",
    group: "consistency",
    inputs: [PackageCheckInputs.Brief, PackageCheckInputs.ExtractedText, PackageCheckInputs.DocumentMetadata],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation:
      "Labeled mentions and document properties only; absence of a recipient mention is not a mismatch.",
  },
  {
    id: PackageRuleId.IdentityProjectConflict,
    label: "All files name the same project",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Labeled project mentions only; project identity inferred from prose is never compared.",
  },
  {
    id: PackageRuleId.DatesDeadlineConflict,
    label: "One consistent deadline across files",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Explicit label + date pairs only; dates in tables without a label are not compared.",
  },
  {
    id: PackageRuleId.DatesMetadataConflict,
    label: "Document metadata dates match the stated revision order",
    group: "consistency",
    inputs: [PackageCheckInputs.DocumentMetadata, PackageCheckInputs.FileNames],
    formats: ["pdf", "docx", "xlsx", "pptx"],
    securityRelevant: false,
    limitation: "Metadata dates are compared only where the format exposes them; systems that strip metadata are not assessed by this check.",
  },
  {
    id: PackageRuleId.ContactsEmailConflict,
    label: "One email address per contact role",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Strict email pattern under a labeled field only; free-prose addresses are not compared.",
  },
  {
    id: PackageRuleId.ContactsPhoneConflict,
    label: "One phone number per contact role",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Strict phone pattern under a labeled field only; free-prose numbers are not compared.",
  },
  {
    id: PackageRuleId.FinancialTotalConflict,
    label: "One total amount across files",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Labeled amounts only; unlabeled numbers (dates, quantities) are never treated as money.",
  },
  {
    id: PackageRuleId.FinancialCurrencyMismatch,
    label: "One currency across labeled amounts",
    group: "consistency",
    inputs: [PackageCheckInputs.ExtractedText],
    formats: ["docx", "xlsx", "pptx", "pdf", "plain text"],
    securityRelevant: false,
    limitation: "Explicit currency symbols/codes only; amounts without a currency are not assessed.",
  },
  {
    id: PackageRuleId.DuplicateNearContent,
    label: "No duplicate content shipped",
    group: "version",
    inputs: [PackageCheckInputs.ExtractedText, PackageCheckInputs.FileHashes],
    formats: ["pdf", "docx", "xlsx", "pptx", "svg", "plain text"],
    securityRelevant: false,
    limitation:
      "Textual near-duplicate detection on extracted text; identical binaries rejected at import are cited from the visible rejection record, and files without extractable text are compared by hash only.",
  },
  {
    id: PackageRuleId.AnomalyUnmappedFile,
    label: "Every file maps to an expected deliverable",
    group: "anomaly",
    inputs: [PackageCheckInputs.Requirements, PackageCheckInputs.FileNames],
    formats: ["file names"],
    securityRelevant: false,
    limitation:
      "Mapping is by operator-confirmed matches and name-token suggestions only; a file that belongs but was never mapped is reported for review, not as a failure.",
  },
  {
    id: PackageRuleId.AnomalyUnexpectedType,
    label: "No unexpected file types in the package",
    group: "anomaly",
    inputs: [PackageCheckInputs.FileNames],
    formats: ["file names"],
    securityRelevant: false,
    limitation:
      "Extension allowlist only; a renamed executable with a document extension is the inspectors' security concern, not this check's.",
  },
];

/** Look up a check declaration by id (throws if the catalog and rule ids drift). */
export function declarationFor(id: PackageRuleId): PackageCheckDeclaration {
  const declaration = PACKAGE_CHECKS.find((check) => check.id === id);
  if (!declaration) {
    throw new Error(`package check ${id} is not declared in PACKAGE_CHECKS`);
  }
  return declaration;
}

/* ------------------------------------------------------------------ */
/* Resource limits (bounded processing — caps are recorded, never silent) */
/* ------------------------------------------------------------------ */

export const PackageLimitsSchema = z.object({
  /** Max characters of extracted text analyzed per file. */
  maxTextCharsPerFile: z.number().int().positive().default(200_000),
  /** Max aggregate characters analyzed across the whole package. */
  maxTextCharsTotal: z.number().int().positive().default(2_000_000),
  /** Max file pairs considered by pairwise (duplicate) rules. */
  maxCandidatePairs: z.number().int().positive().default(2_000),
  /** Max findings a single rule may emit (excess is recorded as a limitation). */
  maxFindingsPerRule: z.number().int().positive().default(10),
  /** Max evidence entries per finding (each entry cites one file). */
  maxEvidencePerFinding: z.number().int().positive().default(8),
});
export type PackageLimits = z.infer<typeof PackageLimitsSchema>;
export type PackageLimitsInput = z.input<typeof PackageLimitsSchema>;

export const DEFAULT_PACKAGE_LIMITS: PackageLimits =
  PackageLimitsSchema.parse({});

/* ------------------------------------------------------------------ */
/* Input contract                                                      */
/* ------------------------------------------------------------------ */

export const PackageFileSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  path: z.string(),
  /** Lowercased extension without dot, or null. */
  extension: z.string().nullable(),
  format: z.string().nullable(),
  size: z.number().int().nonnegative(),
  sha256: z.string().min(1),
  status: z.nativeEnum(FileStatus),
  /** Deterministic ordering position within the delivery. */
  position: z.number().int().nonnegative(),
});
export type PackageFile = z.infer<typeof PackageFileSchema>;

export const PackageRequirementSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  description: z.string().default(""),
  required: z.boolean().default(true),
  matchedFileIds: z.array(z.string()).default([]),
  confirmed: z.boolean().default(false),
  status: RequirementVerificationStatusSchema.default("unverified"),
});
export type PackageRequirement = z.infer<typeof PackageRequirementSchema>;

export const PackageTextSegmentSchema = z.object({
  locator: z.string(),
  text: z.string(),
});

export const PackageMetadataSchema = z.object({
  company: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  lastModifiedBy: z.string().nullable().default(null),
  created: z.string().nullable().default(null),
  modified: z.string().nullable().default(null),
});
export type PackageMetadata = z.infer<typeof PackageMetadataSchema>;

/**
 * One file's bounded extraction view. Produced by the caller from
 * `@cast/inspectors`'s shared `extractText`, never by this package.
 */
export const PackageExtractedFileSchema = z.object({
  fileId: z.string().min(1),
  extractable: z.boolean(),
  limitations: z.array(z.string()).default([]),
  segments: z.array(PackageTextSegmentSchema).default([]),
  metadata: PackageMetadataSchema.nullable().default(null),
});
export type PackageExtractedFile = z.infer<typeof PackageExtractedFileSchema>;

export const PackageAnalysisInputSchema = z.object({
  runId: z.string().min(1),
  delivery: z.object({
    id: z.string().min(1),
    name: z.string(),
    /** Declared recipient ("client") of the delivery. */
    recipient: z.string().default(""),
    brief: z.string().default(""),
  }),
  requirements: z.array(PackageRequirementSchema).default([]),
  /** Every file in the delivery, including rejected duplicates (for evidence). */
  files: z.array(PackageFileSchema),
  /** Bounded extraction view, one entry per file that was attempted. */
  extracted: z.array(PackageExtractedFileSchema).default([]),
  limits: z
    .object({
      maxTextCharsPerFile: z.number().int().positive().optional(),
      maxTextCharsTotal: z.number().int().positive().optional(),
      maxCandidatePairs: z.number().int().positive().optional(),
      maxFindingsPerRule: z.number().int().positive().optional(),
      maxEvidencePerFinding: z.number().int().positive().optional(),
    })
    .default({}),
});
export type PackageAnalysisInputRaw = z.input<typeof PackageAnalysisInputSchema>;
export type PackageAnalysisInput = z.output<typeof PackageAnalysisInputSchema>;

/** Validate and normalize the package-analysis boundary. Throws on malformed input. */
export function parsePackageAnalysisInput(
  input: PackageAnalysisInputRaw,
): PackageAnalysisInput {
  return PackageAnalysisInputSchema.parse(input);
}

/* ------------------------------------------------------------------ */
/* Output contract                                                     */
/* ------------------------------------------------------------------ */

/**
 * Result of one declared package check. Exactly one status per declared
 * check, in declaration order — silence is never success.
 */
export interface PackageCheckResult {
  checkId: PackageRuleId;
  label: string;
  group: "brief" | "version" | "consistency" | "anomaly";
  status: CheckStatus;
  /** Rule ids that produced findings for this check (0 or 1 today). */
  findingRules: string[];
  /** Human-readable reason for the status / what was actually compared. */
  detail: string;
  /** How many files this check could examine (inputs were available for). */
  filesConsidered: number;
  /** How many files were excluded (no extractable text, rejected, ...). */
  filesExcluded: number;
}

export interface PackageAnalysisResult {
  runId: string;
  deliveryId: string;
  /** Findings, ordered by (group, ruleId, evidence file order) — deterministic. */
  findings: FindingInput[];
  /** One result per declared check, in declaration order. */
  checks: PackageCheckResult[];
  /** Rule ids that ran to completion (produced a definite status). */
  rulesApplied: string[];
  /** Package-level limitations: unextractable files, caps reached, ... */
  limitations: string[];
  /** True only when every declared check resolved to PASSED or FINDINGS. */
  complete: boolean;
}

/* ------------------------------------------------------------------ */
/* Rule evaluation contract (internal to the package)                  */
/* ------------------------------------------------------------------ */

/** Shared view of one file handed to rules. */
export interface PackageFileView {
  file: PackageFile;
  /** Rejected duplicates are visible for evidence but never rule targets. */
  rejected: boolean;
  extracted: PackageExtractedFile | null;
  /** Normalized full text (joined segments), null when not extractable. */
  text: string | null;
  /** Normalized document metadata (null fields collapsed to null). */
  metadata: {
    company: string | null;
    author: string | null;
    lastModifiedBy: string | null;
    created: string | null;
    modified: string | null;
  } | null;
  /** Name tokens (normalized, for name-based rules). */
  nameTokens: string[];
  /** Structured filename view (base + markers) for version and anomaly rules. */
  parsedName: ParsedName;
}

export interface PackageRuleContext {
  delivery: PackageAnalysisInput["delivery"];
  requirements: readonly PackageRequirement[];
  files: readonly PackageFileView[];
  limits: PackageLimits;
  /** Aggregate limitation note observed while building the view (caps, ...). */
  observedLimitations: readonly string[];
}

export interface PackageRuleOutcome {
  status: CheckStatus;
  findings: FindingInput[];
  detail: string;
  limitations: string[];
}

/** A registered package rule: declaration + pure evaluator. */
export interface PackageRule {
  declaration: PackageCheckDeclaration;
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome;
}

/**
 * Build one package finding. Enforces the package invariants:
 * fileId is null (package-level), evidence cites each participating file,
 * kind is verified (deterministic parser output), reviewRequired is true.
 */
export function makePackageFinding(args: {
  ruleId: PackageRuleId;
  category: FindingCategory;
  severity: Severity;
  confidence?: number;
  title: string;
  explanation: string;
  evidence: {
    fileId: string;
    locator?: string;
    excerpt?: string;
  }[];
  recommendedAction: string;
  limitation?: string | null;
}): FindingInput {
  if (args.severity === Severity.Critical) {
    throw new Error(
      `package rule ${args.ruleId} declares critical severity; package analysis never hard-blocks`,
    );
  }
  return {
    ruleId: args.ruleId,
    fileId: null,
    fileName: null,
    category: args.category,
    severity: args.severity,
    confidence: args.confidence ?? 0.9,
    title: args.title,
    explanation: args.explanation,
    evidence: args.evidence.map((entry) => ({
      fileId: entry.fileId,
      ...(entry.locator !== undefined ? { locator: entry.locator } : {}),
      ...(entry.excerpt !== undefined ? { excerpt: entry.excerpt } : {}),
      source: PACKAGE_INTELLIGENCE_SOURCE,
    })),
    recommendedAction: args.recommendedAction,
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: args.limitation ?? null,
  };
}

/** Check that a finding obeys the package invariants (used by the engine + tests). */
export function assertPackageFinding(finding: FindingInput): void {
  if (finding.fileId !== null) {
    throw new Error(`package finding ${finding.ruleId} must have fileId null`);
  }
  if (finding.severity === Severity.Critical) {
    throw new Error(`package finding ${finding.ruleId} must not be critical`);
  }
  if (finding.reviewRequired !== true) {
    throw new Error(`package finding ${finding.ruleId} must require review`);
  }
  if (finding.evidence.length === 0) {
    throw new Error(`package finding ${finding.ruleId} must cite evidence`);
  }
  for (const entry of finding.evidence) {
    if (!entry.fileId) {
      throw new Error(`package finding ${finding.ruleId} evidence missing fileId`);
    }
  }
}
