/**
 * Release evaluation — Checkpoint G.
 *
 * Assembles the deterministic input snapshot for the release engine from
 * persisted state only, runs the pure decision engine, and persists the
 * resulting record (append-only decision history). No client input reaches
 * the decision: the operator's persisted triage/verification positions are
 * read fresh from the repository, and the engine is the only thing that
 * derives the verdict.
 *
 * A delivery whose inspection is currently QUEUED or SCANNING has no final
 * decision: evaluation refuses with `in_progress` until the run settles.
 */
import {
  DEFAULT_RELEASE_POLICY,
  evaluateReleaseDecision,
  type ReleaseSnapshot,
  type SecurityGap,
} from "@cast/release-engine";
import { CheckStatus, type DecisionRecord } from "@cast/shared";
import {
  findingFingerprint,
  type DecisionFreshness,
  type DeliveryRepository,
} from "@cast/core";

export type EvaluateResult =
  | { kind: "in_progress" }
  | {
      kind: "evaluated";
      record: DecisionRecord;
      freshness: DecisionFreshness;
    };

/**
 * Evaluate one delivery right now.
 *
 * NOT_EVALUATED decisions are persisted too: the history records that an
 * evaluation was attempted and why it could not decide (no settled run, or a
 * failed one) — an attempt that produced nothing is different from silence.
 */
export function evaluateDelivery(
  repo: DeliveryRepository,
  deliveryId: string,
): EvaluateResult {
  if (repo.getActiveScanRun(deliveryId)) {
    return { kind: "in_progress" };
  }

  const files = repo.listFiles(deliveryId);
  const filesById = new Map(files.map((file) => [file.id, file]));
  const requirements = repo.listRequirements(deliveryId);
  const settled = repo.getLatestSettledRun(deliveryId);

  // Security gaps feed display and reason refs only. The verdict driver is
  // `run.unverifiedSecurityFiles` (persisted on the run by the pipeline);
  // gaps explain *which* capabilities could not be verified and on which
  // files. Verdict-neutral by design, same as the engine expects.
  let securityGaps: SecurityGap[] = [];
  if (settled) {
    securityGaps = settled.files.flatMap((file) =>
      file.checks
        .filter(
          (check) =>
            check.status !== CheckStatus.Passed &&
            check.status !== CheckStatus.Findings,
        )
        .map((check) => ({
          fileId: file.fileId,
          fileName: file.fileName,
          capability: check.capability,
          status: check.status,
          detail: check.detail,
        })),
    );
  }

  // Triage decisions carry across runs by content fingerprint. Attach the
  // effective decision to each finding of the evaluated run so the engine
  // sees exactly what the operator recorded.
  const effective = repo.resolveFindingDecisions(deliveryId);
  const findings = settled
    ? repo.listFindingsByRun(settled.id).map((finding) => {
        const fileSha256 = finding.fileId
          ? filesById.get(finding.fileId)?.sha256 ?? null
          : null;
        const fingerprint = findingFingerprint(finding, fileSha256);
        const record = effective.get(fingerprint);
        return {
          id: finding.id,
          fingerprint,
          ruleId: finding.ruleId,
          severity: finding.severity,
          reviewRequired: finding.reviewRequired,
          limitation: finding.limitation ?? null,
          fileId: finding.fileId,
          decision: record
            ? {
                kind: record.kind,
                reason: record.reason,
                actor: record.actor,
                decidedAt: record.decidedAt,
                policyVersion: record.policyVersion,
              }
            : null,
        };
      })
    : [];

  const snapshot: ReleaseSnapshot = {
    deliveryId,
    files: files.map((file) => ({
      id: file.id,
      name: file.name,
      path: file.path,
      sha256: file.sha256,
    })),
    run: settled
      ? {
          id: settled.id,
          number: settled.number,
          status: settled.status as "COMPLETED" | "COMPLETED_WITH_ERRORS" | "FAILED",
          filesTotal: settled.filesTotal,
          filesVerified: settled.filesVerified,
          filesPartial: settled.filesPartial,
          filesUnsupported: settled.filesUnsupported,
          filesFailed: settled.filesFailed,
          unverifiedSecurityFiles: settled.unverifiedSecurityFiles,
          complete: settled.complete,
          limitations: settled.limitations,
          securityGaps,
        }
      : null,
    runInProgress: false,
    requirements: requirements.map((requirement) => ({
      id: requirement.id,
      label: requirement.label,
      description: requirement.description,
      required: requirement.required,
      status: requirement.status,
      matchedFileIds: requirement.matchedFileIds,
      confirmed: requirement.confirmed,
      waiver:
        requirement.status === "waived"
          ? {
              reason: requirement.waiverReason ?? "",
              actor: requirement.waiverActor ?? "",
              waivedAt: requirement.waivedAt ?? "",
            }
          : null,
    })),
    findings,
    evaluatedAt: new Date().toISOString(),
  };

  const decision = evaluateReleaseDecision(snapshot, DEFAULT_RELEASE_POLICY);
  const record = repo.recordDecision(decision);
  const freshness = repo.getDecisionFreshness(deliveryId);
  return { kind: "evaluated", record, freshness };
}
