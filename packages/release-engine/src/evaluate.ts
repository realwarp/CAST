/**
 * CAST release decision engine.
 *
 * Pure, deterministic: the same snapshot and policy always produce the same
 * decision. No database, network, filesystem, clock or AI model is consulted;
 * `evaluatedAt` is injected by the caller.
 *
 * Precedence (docs/RELEASE_POLICY.md):
 *   1. Hard blocking conditions            -> BLOCKED
 *   2. Confirmed missing mandatory         -> BLOCKED
 *   3. Unresolved Critical findings        -> BLOCKED
 *   4. Incomplete security coverage / run  -> NEEDS REVIEW
 *      failures / empty delivery
 *   5. Findings requiring human decision   -> NEEDS REVIEW
 *   6. Outstanding mandatory verification  -> NEEDS REVIEW (confirmed absence is step 2)
 *   7. Everything complete and satisfied   -> READY
 *
 * Confirmed absence vs insufficient evidence is deliberate: a MISSING
 * mandatory requirement blocks, an UNVERIFIED or NEEDS_REVIEW one asks for
 * review. Only a settled run is ever eligible for READY.
 */
import { Severity } from "@cast/shared";
import { fingerprintOf } from "./fingerprint.js";
import { requirementCompletionOf } from "./completion.js";
import {
  DEFAULT_RELEASE_POLICY,
  type ReleasePolicy,
} from "./policy.js";
import {
  ReleaseStatus,
  ReasonCode,
  type AcceptedException,
  type DecisionReason,
  type ReasonRefs,
  type ReleaseDecision,
  type ReleaseSnapshot,
  type SnapshotFinding,
  type UnverifiedArea,
} from "./types.js";

function noRefs(): ReasonRefs {
  return { findingIds: [], requirementIds: [], fileIds: [] };
}

function reason(
  code: DecisionReason["code"],
  message: string,
  refs: Partial<ReasonRefs> = {},
): DecisionReason {
  return {
    code,
    message,
    refs: { ...noRefs(), ...refs },
  };
}

/**
 * Fingerprint of the delivery content being decided on: files (id+sha256),
 * requirement definitions/statuses and the effective triage decisions (as
 * compact `fingerprint|kind|decidedAt` strings, sorted by the caller). It
 * deliberately excludes run metadata and other timestamps unrelated to
 * decision inputs.
 *
 * `requirements` may carry optional verification fields (`status`, `waiver`);
 * callers that do not track them simply omit them — hashing stays stable.
 * `decisions` defaults to empty; callers that track triage pass it so that
 * re-deciding a finding invalidates a previously recorded decision.
 */
export interface FingerprintRequirement {
  id: string;
  label: string;
  required: boolean;
  matchedFileIds: string[];
  confirmed: boolean;
  status?: string | undefined;
  waiver?: { reason: string; actor: string; waivedAt: string } | null | undefined;
}

export function contentFingerprint(
  files: { id: string; sha256: string }[],
  requirements: FingerprintRequirement[],
  decisions: string[] = [],
): string {
  const fileParts = files
    .map((file) => ({ id: file.id, sha256: file.sha256 }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const requirementParts = requirements
    .map((req) => ({
      id: req.id,
      label: req.label,
      required: req.required,
      status: req.status,
      confirmed: req.confirmed,
      matchedFileIds: [...req.matchedFileIds].sort(),
      waiver: req.waiver
        ? {
            reason: req.waiver.reason,
            actor: req.waiver.actor,
            waivedAt: req.waiver.waivedAt,
          }
        : null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return fingerprintOf({
    files: fileParts,
    requirements: requirementParts,
    decisions: [...decisions].sort(),
  });
}

/**
 * Fingerprint of the delivery content evaluated here: files (id+sha256),
 * requirement definitions/statuses and effective triage decisions.
 * Kept for engine-facing callers.
 */
export function snapshotFingerprint(snapshot: ReleaseSnapshot): string {
  const decisions = snapshot.findings
    .map((finding) =>
      finding.decision
        ? `${finding.fingerprint}|${finding.decision.kind}|${finding.decision.decidedAt}`
        : null,
    )
    .filter((entry): entry is string => entry !== null);
  return contentFingerprint(snapshot.files, snapshot.requirements, decisions);
}

export function evaluateReleaseDecision(
  snapshot: ReleaseSnapshot,
  policy: ReleasePolicy = DEFAULT_RELEASE_POLICY,
): ReleaseDecision {
  const fingerprint = snapshotFingerprint(snapshot);
  const requirementCompletion = requirementCompletionOf(
    snapshot.requirements,
    policy,
  );
  const base = {
    deliveryId: snapshot.deliveryId,
    evaluatedAt: snapshot.evaluatedAt,
    policyVersion: policy.version,
    fingerprint,
    requirementCompletion,
    exceptions: [] as AcceptedException[],
    blockingConditions: [] as DecisionReason[],
    reviewItems: [] as DecisionReason[],
    unverifiedAreas: [] as UnverifiedArea[],
  };

  const notEvaluated = (code: ReasonCode, message: string): ReleaseDecision => ({
    ...base,
    status: ReleaseStatus.NotEvaluated,
    reasons: [reason(code, message)],
    runId: null,
    runNumber: null,
    runStatus: null,
  });

  if (snapshot.runInProgress) {
    return notEvaluated(
      ReasonCode.InspectionInProgress,
      "An inspection is currently queued or scanning. Release evaluation uses only the latest settled run and produced no decision. Try again once the inspection finishes.",
    );
  }
  const run = snapshot.run;
  if (!run) {
    return notEvaluated(
      ReasonCode.NoInspection,
      "No settled inspection run exists for this delivery, so no release decision can be made. Run an inspection first.",
    );
  }

  const blocking: DecisionReason[] = [];
  const review: DecisionReason[] = [];
  const exceptions: AcceptedException[] = [];
  const unverifiedAreas: UnverifiedArea[] = [];
  const isHardBlock = (ruleId: string): boolean =>
    policy.hardBlockRules.includes(ruleId);

  /* ---- finding triage (ordered by fingerprint for determinism) ---- */
  const findings = [...snapshot.findings].sort((a, b) =>
    a.fingerprint.localeCompare(b.fingerprint),
  );
  for (const finding of findings) {
    const hardBlock = isHardBlock(finding.ruleId);
    const decision = finding.decision;
    let handled = false;
    let hardBlockReason: DecisionReason | null = null;

    if (decision?.kind === "resolved") {
      handled = true;
    } else if (decision?.kind === "dismissed") {
      if (hardBlock) {
        hardBlockReason = reason(
          ReasonCode.HardBlockDismissed,
          `Finding ${finding.id} (rule ${finding.ruleId}) was dismissed by ${decision.actor}, but policy ${policy.version} does not allow a dismissal to clear a hard block. The block stands until the finding is resolved or an approvable exception is recorded.`,
          { findingIds: [finding.id], fileIds: finding.fileId ? [finding.fileId] : [] },
        );
      } else {
        handled = true;
      }
    } else if (decision?.kind === "accepted_risk") {
      const policyPermits =
        hardBlock && policy.exceptionApprovableRules.includes(finding.ruleId);
      exceptions.push({
        findingId: finding.id,
        fingerprint: finding.fingerprint,
        ruleId: finding.ruleId,
        hardBlock,
        policyPermits,
        reason: decision.reason,
        actor: decision.actor,
        decidedAt: decision.decidedAt,
      });
      if (hardBlock && !policyPermits) {
        hardBlockReason = reason(
          ReasonCode.ExceptionNotPermitted,
          `Risk on hard-blocking finding ${finding.id} (rule ${finding.ruleId}) was accepted by ${decision.actor}, but policy ${policy.version} permits no exception for this rule. The block stands.`,
          { findingIds: [finding.id], fileIds: finding.fileId ? [finding.fileId] : [] },
        );
      } else {
        handled = true;
      }
    }

    if (!handled) {
      if (hardBlock) {
        blocking.push(
          hardBlockReason ??
            reason(
              ReasonCode.HardBlockUnresolved,
              `Hard-blocking finding ${finding.id} (rule ${finding.ruleId}) has not been handled. No human decision or severity handling clears it under policy ${policy.version}.`,
              { findingIds: [finding.id], fileIds: finding.fileId ? [finding.fileId] : [] },
            ),
        );
      } else if (
        policy.criticalFindingsBlock &&
        finding.severity === Severity.Critical
      ) {
        blocking.push(
          reason(
            ReasonCode.UnresolvedCritical,
            `Critical-severity finding ${finding.id} (rule ${finding.ruleId}) remains unresolved. Resolve it, or record an explicit risk decision if the policy permits, before release.`,
            { findingIds: [finding.id], fileIds: finding.fileId ? [finding.fileId] : [] },
          ),
        );
      } else {
        const limitationNote = finding.limitation
          ? ` Limitation: ${finding.limitation}`
          : "";
        review.push(
          reason(
            ReasonCode.FindingNeedsDecision,
            `Finding ${finding.id} (rule ${finding.ruleId}, severity ${finding.severity}) requires a human decision${finding.reviewRequired ? " — it was flagged for review at inspection time" : ""}.${limitationNote}`,
            { findingIds: [finding.id], fileIds: finding.fileId ? [finding.fileId] : [] },
          ),
        );
      }
    }
  }

  /* ---- requirements (ordered by id for determinism) ---- */
  const requirements = [...snapshot.requirements].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  for (const req of requirements) {
    if (!req.required) continue;
    const refs = {
      requirementIds: [req.id],
      fileIds: [...req.matchedFileIds].sort(),
    };
    switch (req.status) {
      case "missing":
        blocking.push(
          reason(
            ReasonCode.MandatoryRequirementMissing,
            `Mandatory requirement "${req.label}" was confirmed missing. It must be satisfied — or explicitly waived — before this delivery can be released.`,
            refs,
          ),
        );
        break;
      case "unverified":
        review.push(
          reason(
            ReasonCode.MandatoryRequirementUnverified,
            `Mandatory requirement "${req.label}" has not been verified yet. Confirm or reject a suggested file match, or mark it missing/waived with a reason.`,
            refs,
          ),
        );
        break;
      case "needs_review":
        review.push(
          reason(
            ReasonCode.MandatoryRequirementNeedsReview,
            `Mandatory requirement "${req.label}" has an uncertain file association. Inspect the candidate file and confirm or reject the match.`,
            refs,
          ),
        );
        break;
      case "waived":
        if (!policy.allowWaivedMandatory) {
          review.push(
            reason(
              ReasonCode.MandatoryWaiverNotPermitted,
              `Mandatory requirement "${req.label}" was waived by ${req.waiver?.actor ?? "unknown"}, but policy ${policy.version} does not accept waivers as satisfying release.`,
              refs,
            ),
          );
        }
        break;
      case "matched":
        break;
    }
  }

  /* ---- coverage / run health ---- */
  if (run.status === "FAILED") {
    const detail = run.limitations.length > 0 ? run.limitations.join("; ") : "no reason recorded";
    review.push(
      reason(
        ReasonCode.RunFailed,
        `Inspection run #${run.number} FAILED (${detail}). No coverage claim can be made for the uninspected files; re-run inspection before release.`,
      ),
    );
    unverifiedAreas.push({
      fileId: null,
      fileName: null,
      capability: null,
      status: "FAILED",
      message: `Inspection run #${run.number} failed: ${detail}`,
    });
  } else if (run.filesTotal === 0) {
    review.push(
      reason(
        ReasonCode.EmptyDelivery,
        "The delivery contains no files, so there is nothing to inspect. An empty delivery can never be READY.",
      ),
    );
  } else if (!run.complete) {
    if (policy.requireSecurityCoverageComplete && run.unverifiedSecurityFiles > 0) {
      review.push(
        reason(
          ReasonCode.IncompleteSecurityCoverage,
          `${run.unverifiedSecurityFiles} file(s) have security-relevant content that could not be verified (see unverified areas). Inspect it — or record an explicit, policy-permitted exception — before READY.`,
          { fileIds: uniqueFileIds(run.securityGaps) },
        ),
      );
    } else {
      review.push(
        reason(
          ReasonCode.CoverageIncomplete,
          `Inspection run #${run.number} did not verify every declared check. No security-relevant gap was recorded, but unverified areas remain and are listed as unverified areas; READY requires a fully verified run.`,
        ),
      );
    }
  }
  for (const gap of run.securityGaps) {
    unverifiedAreas.push({
      fileId: gap.fileId,
      fileName: gap.fileName,
      capability: gap.capability,
      status: gap.status,
      detail: gap.detail,
      message: `${gap.fileName ?? gap.fileId ?? "A file"}: ${gap.capability} — ${gap.status}${gap.detail ? ` (${gap.detail})` : ""}`,
    });
  }

  /* ---- precedence resolution ---- */
  const settled = {
    runId: run.id,
    runNumber: run.number,
    runStatus: run.status,
  };
  if (blocking.length > 0) {
    return {
      ...base,
      ...settled,
      status: ReleaseStatus.Blocked,
      reasons: blocking,
      blockingConditions: blocking,
      reviewItems: review,
      unverifiedAreas,
      exceptions,
    };
  }
  if (review.length > 0) {
    return {
      ...base,
      ...settled,
      status: ReleaseStatus.NeedsReview,
      reasons: review,
      blockingConditions: [],
      reviewItems: review,
      unverifiedAreas,
      exceptions,
    };
  }
  return {
    ...base,
    ...settled,
    status: ReleaseStatus.Ready,
    reasons: [
      reason(
        ReasonCode.Ready,
        `All mandatory requirements are satisfied, security-relevant coverage is complete, every declared check verified, and every finding has been handled (or explicitly accepted where policy ${policy.version} permits). Inspection run #${run.number}.`,
      ),
    ],
    blockingConditions: [],
    reviewItems: [],
    unverifiedAreas: [],
    exceptions,
  };
}

function uniqueFileIds(gaps: { fileId: string | null }[]): string[] {
  return [...new Set(gaps.map((gap) => gap.fileId).filter((id): id is string => id !== null))].sort();
}
