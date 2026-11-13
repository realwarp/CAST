/**
 * CAST release-decision records.
 *
 * A release decision is the output of the deterministic engine: the operator
 * sees it, the delivery stores it, and history keeps it forever. Records are
 * append-only — no update, no delete. `status` mirrors the engine exactly:
 * three primary states plus NOT_EVALUATED (never presented as a verdict).
 */
import { z } from "zod";

export const ReleaseDecisionStatus = {
  Ready: "ready",
  NeedsReview: "needs_review",
  Blocked: "blocked",
  NotEvaluated: "not_evaluated",
} as const;
export type ReleaseDecisionStatus =
  (typeof ReleaseDecisionStatus)[keyof typeof ReleaseDecisionStatus];
export const ReleaseDecisionStatusSchema = z.nativeEnum(ReleaseDecisionStatus);

export const DecisionReasonRefsSchema = z.object({
  findingIds: z.array(z.string()),
  requirementIds: z.array(z.string()),
  fileIds: z.array(z.string()),
});
export type DecisionReasonRefs = z.infer<typeof DecisionReasonRefsSchema>;

export const DecisionReasonSchema = z.object({
  /** Stable machine code, e.g. "unresolved_critical". See docs/RELEASE_POLICY.md. */
  code: z.string(),
  /** Operator-facing explanation of exactly what must happen. */
  message: z.string(),
  refs: DecisionReasonRefsSchema,
});
export type DecisionReason = z.infer<typeof DecisionReasonSchema>;

export const RequirementGroupCompletionSchema = z.object({
  total: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
  waived: z.number().int().nonnegative(),
  missing: z.number().int().nonnegative(),
  needsReview: z.number().int().nonnegative(),
  unverified: z.number().int().nonnegative(),
  satisfied: z.number().int().nonnegative(),
});
export type RequirementGroupCompletion = z.infer<
  typeof RequirementGroupCompletionSchema
>;

export const RequirementCompletionSchema = z.object({
  total: z.number().int().nonnegative(),
  required: RequirementGroupCompletionSchema,
  optional: RequirementGroupCompletionSchema,
});
export type RequirementCompletion = z.infer<typeof RequirementCompletionSchema>;

export const UnverifiedAreaSchema = z.object({
  fileId: z.string().nullable(),
  fileName: z.string().nullable(),
  capability: z.string().nullable(),
  status: z.string().nullable(),
  detail: z.string().optional(),
  message: z.string(),
});
export type UnverifiedArea = z.infer<typeof UnverifiedAreaSchema>;

export const AcceptedExceptionSchema = z.object({
  findingId: z.string(),
  fingerprint: z.string(),
  ruleId: z.string(),
  hardBlock: z.boolean(),
  policyPermits: z.boolean(),
  reason: z.string(),
  actor: z.string(),
  decidedAt: z.string(),
});
export type AcceptedException = z.infer<typeof AcceptedExceptionSchema>;

export const DecisionRecordSchema = z.object({
  id: z.string(),
  deliveryId: z.string(),
  /** Inspection run this decision used, or null when none was settled. */
  runId: z.string().nullable(),
  runNumber: z.number().int().positive().nullable(),
  runStatus: z.string().nullable(),
  status: ReleaseDecisionStatusSchema,
  evaluatedAt: z.string(),
  policyVersion: z.string(),
  /** Canonical content fingerprint at evaluation time (files + requirements). */
  fingerprint: z.string(),
  reasons: z.array(DecisionReasonSchema),
  blockingConditions: z.array(DecisionReasonSchema),
  reviewItems: z.array(DecisionReasonSchema),
  unverifiedAreas: z.array(UnverifiedAreaSchema),
  requirementCompletion: RequirementCompletionSchema,
  exceptions: z.array(AcceptedExceptionSchema),
});
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;

/* ------------------------------------------------------------------ */
/* Finding triage decisions (append-only)                               */
/* ------------------------------------------------------------------ */

export const FindingDecisionKind = {
  Resolved: "resolved",
  Dismissed: "dismissed",
  AcceptedRisk: "accepted_risk",
} as const;
export type FindingDecisionKind =
  (typeof FindingDecisionKind)[keyof typeof FindingDecisionKind];
export const FindingDecisionKindSchema = z.nativeEnum(FindingDecisionKind);

export const FindingDecisionRecordSchema = z.object({
  id: z.string(),
  deliveryId: z.string(),
  /** Finding being decided. The finding itself is never mutated. */
  findingId: z.string(),
  /** Run that produced the finding (null only for pre-Phase-3 legacy findings). */
  runId: z.string().nullable(),
  /** Stable cross-run identity of the finding (ruleId|fileId|evidence). */
  fingerprint: z.string(),
  ruleId: z.string(),
  kind: FindingDecisionKindSchema,
  /** Mandatory for every triage action. */
  reason: z.string(),
  actor: z.string(),
  decidedAt: z.string(),
  /** Policy version in effect when the decision was recorded. */
  policyVersion: z.string(),
});
export type FindingDecisionRecord = z.infer<typeof FindingDecisionRecordSchema>;

/* ------------------------------------------------------------------ */
/* Requirement verification                                             */
/* ------------------------------------------------------------------ */

export const RequirementVerificationStatus = {
  Unverified: "unverified",
  Matched: "matched",
  Missing: "missing",
  NeedsReview: "needs_review",
  Waived: "waived",
} as const;
export type RequirementVerificationStatus =
  (typeof RequirementVerificationStatus)[keyof typeof RequirementVerificationStatus];
export const RequirementVerificationStatusSchema = z.nativeEnum(
  RequirementVerificationStatus,
);

export const RequirementMethod = {
  Manual: "manual",
  Suggestion: "suggestion",
  Waiver: "waiver",
} as const;
export type RequirementMethod =
  (typeof RequirementMethod)[keyof typeof RequirementMethod];
export const RequirementMethodSchema = z.nativeEnum(RequirementMethod);
