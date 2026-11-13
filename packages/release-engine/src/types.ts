/**
 * Release engine snapshot types.
 *
 * The engine consumes a plain-data, immutable snapshot of the delivery and its
 * latest settled inspection. It never reads a database, the network, the
 * filesystem or an AI model. The caller (persistence layer) is responsible for
 * assembling the snapshot from committed state, and for injecting
 * `evaluatedAt` so the same snapshot always produces the same decision.
 */
import type { Severity } from "@cast/shared";

/* ------------------------------------------------------------------ */
/* Input snapshot                                                      */
/* ------------------------------------------------------------------ */

export interface SnapshotFile {
  id: string;
  name: string;
  path: string;
  sha256: string;
}

/**
 * Verification status of a single requirement. This is the *persisted
 * operator position* on the requirement — not a similarity guess. The engine
 * never invents these from filenames; matching suggestions are produced by the
 * requirement-verification workflow and confirmed by the operator.
 */
export type RequirementStatus =
  | "unverified"
  | "matched"
  | "missing"
  | "needs_review"
  | "waived";

export interface RequirementWaiver {
  reason: string;
  actor: string;
  waivedAt: string;
}

export interface SnapshotRequirement {
  id: string;
  label: string;
  description: string;
  required: boolean;
  status: RequirementStatus;
  matchedFileIds: string[];
  confirmed: boolean;
  waiver: RequirementWaiver | null;
}

export type FindingDecisionKind = "resolved" | "dismissed" | "accepted_risk";

/** A persisted human triage decision for a finding. */
export interface SnapshotFindingDecision {
  kind: FindingDecisionKind;
  reason: string;
  actor: string;
  decidedAt: string;
  /** Policy version in effect when the decision was recorded. */
  policyVersion: string;
}

export interface SnapshotFinding {
  /** Finding id within the run that produced it. */
  id: string;
  /** Stable cross-run identity (ruleId|fileId|locator+excerpt). */
  fingerprint: string;
  ruleId: string;
  severity: Severity;
  /** True when a human must look at the source to settle the question. */
  reviewRequired: boolean;
  /** Set when the inspector could not complete the relevant check. */
  limitation: string | null;
  fileId: string | null;
  /** Current effective triage decision, or null when undecided. */
  decision: SnapshotFindingDecision | null;
}

/** A security-relevant capability that could not be verified. */
export interface SecurityGap {
  fileId: string | null;
  fileName: string | null;
  capability: string;
  status: string;
  detail?: string | undefined;
}

/**
 * The latest settled inspection run. QUEUED/SCANNING runs are not settled and
 * are never passed here — the caller reports them via `runInProgress`.
 */
export interface SettledRun {
  id: string;
  number: number;
  status: "COMPLETED" | "COMPLETED_WITH_ERRORS" | "FAILED";
  filesTotal: number;
  filesVerified: number;
  filesPartial: number;
  filesUnsupported: number;
  filesFailed: number;
  /** Files with unverified security-relevant content (partial+unsupported+failed). */
  unverifiedSecurityFiles: number;
  /** Strict: filesTotal > 0 and every file verified every declared capability. */
  complete: boolean;
  /** Run-level limitations (unresolved by design). */
  limitations: string[];
  /** Security-relevant capability gaps, per file. Empty when none are known. */
  securityGaps: SecurityGap[];
}

export interface ReleaseSnapshot {
  deliveryId: string;
  /** Current delivery content (files present right now). */
  files: SnapshotFile[];
  /** Latest settled run, or null when none exists. */
  run: SettledRun | null;
  /** True when an inspection run is queued or scanning right now. */
  runInProgress: boolean;
  requirements: SnapshotRequirement[];
  findings: SnapshotFinding[];
  /** Injected by the caller (ISO-8601). Never generated inside the engine. */
  evaluatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Decision output                                                     */
/* ------------------------------------------------------------------ */

export const ReleaseStatus = {
  Ready: "ready",
  NeedsReview: "needs_review",
  Blocked: "blocked",
  NotEvaluated: "not_evaluated",
} as const;
export type ReleaseStatus = (typeof ReleaseStatus)[keyof typeof ReleaseStatus];

/** Stable machine-readable reason codes. See docs/RELEASE_POLICY.md. */
export const ReasonCode = {
  NoInspection: "no_inspection",
  InspectionInProgress: "inspection_in_progress",
  EmptyDelivery: "empty_delivery",
  RunFailed: "run_failed",
  HardBlockUnresolved: "hard_block_unresolved",
  HardBlockDismissed: "hard_block_dismissed",
  ExceptionNotPermitted: "exception_not_permitted",
  MandatoryRequirementMissing: "mandatory_requirement_missing",
  MandatoryRequirementUnverified: "mandatory_requirement_unverified",
  MandatoryRequirementNeedsReview: "mandatory_requirement_needs_review",
  MandatoryWaiverNotPermitted: "mandatory_waiver_not_permitted",
  IncompleteSecurityCoverage: "incomplete_security_coverage",
  CoverageIncomplete: "coverage_incomplete",
  UnresolvedCritical: "unresolved_critical",
  FindingNeedsDecision: "finding_needs_decision",
  Ready: "ready",
} as const;
export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

export interface ReasonRefs {
  findingIds: string[];
  requirementIds: string[];
  fileIds: string[];
}

export interface DecisionReason {
  code: ReasonCode;
  /** Operator-facing explanation of exactly what must happen. */
  message: string;
  refs: ReasonRefs;
}

export interface RequirementGroupCompletion {
  total: number;
  matched: number;
  waived: number;
  missing: number;
  needsReview: number;
  unverified: number;
  /** matched + (waived when the policy allows waivers to satisfy READY). */
  satisfied: number;
}

export interface RequirementCompletion {
  total: number;
  required: RequirementGroupCompletion;
  optional: RequirementGroupCompletion;
}

export interface UnverifiedArea {
  fileId: string | null;
  fileName: string | null;
  capability: string | null;
  status: string | null;
  detail?: string | undefined;
  message: string;
}

export interface AcceptedException {
  findingId: string;
  fingerprint: string;
  ruleId: string;
  hardBlock: boolean;
  /** True when the active policy permits this exception to clear a hard block. */
  policyPermits: boolean;
  reason: string;
  actor: string;
  decidedAt: string;
}

export interface ReleaseDecision {
  deliveryId: string;
  status: ReleaseStatus;
  /**
   * Triggering conditions for this status. For BLOCKED these are the blocking
   * conditions; for NEEDS REVIEW the review triggers; for READY a single
   * `ready` rationale; for NOT_EVALUATED why evaluation was impossible.
   */
  reasons: DecisionReason[];
  blockingConditions: DecisionReason[];
  reviewItems: DecisionReason[];
  /** What could not be verified — always stated, never implied away. */
  unverifiedAreas: UnverifiedArea[];
  requirementCompletion: RequirementCompletion;
  /** All accepted risks recorded on the findings of the evaluated run. */
  exceptions: AcceptedException[];
  evaluatedAt: string;
  runId: string | null;
  runNumber: number | null;
  runStatus: string | null;
  policyVersion: string;
  /**
   * Canonical fingerprint of the delivery content (files by id+sha256 and
   * requirement definitions/statuses) at evaluation time. Used for stale
   * detection: a later change produces a different fingerprint and the
   * historical decision is no longer presented as current.
   */
  fingerprint: string;
}
