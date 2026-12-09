/**
 * Inspection record assembly.
 *
 * Reads persisted state only, runs the pure record builder, self-checks the
 * bytes, then inserts the row and writes the audit event. One synchronous
 * function with no await, so no scan or triage write can interleave.
 * Nothing about the verdict comes from the client.
 */
import { randomUUID } from "node:crypto";
import { findingFingerprint, type DeliveryRepository } from "@cast/core";
import {
  buildManifest,
  exportEligibility,
  renderReportHtml,
  sha256Hex,
  verifyManifest,
  type RecordFinding,
} from "@cast/release-record";
import {
  ReleaseRecordManifestSchema,
  type EvidenceDetail,
  type FindingDecisionRecord,
} from "@cast/shared";
import type { ReleaseExportMeta } from "@cast/core";
import { HttpError } from "./config";

/** R11: caps, measured in bytes. */
export const MAX_RECORD_BYTES = 16 * 1024 * 1024;
export const MAX_RECORDS_PER_DELIVERY = 50;

export interface CreateExportOptions {
  evidenceDetail: EvidenceDetail;
  actor: string;
}

export function createReleaseExport(
  repo: DeliveryRepository,
  deliveryId: string,
  options: CreateExportOptions,
  now: Date = new Date(),
): ReleaseExportMeta {
  const delivery = repo.getDelivery(deliveryId);
  const decision = repo.getLatestDecisionRecord(deliveryId);
  const eligibility = exportEligibility({
    deliveryExists: delivery !== null,
    scanActive: repo.getActiveScanRun(deliveryId) !== null,
    decision,
    decisionFresh: delivery !== null && repo.getDecisionFreshness(deliveryId).current,
  });
  if (!eligibility.ok) {
    throw new HttpError(eligibility.httpStatus, eligibility.code, eligibility.message);
  }
  if (!delivery || !decision || decision.runId === null) {
    throw new HttpError(422, "export_not_available", "No inspection run backs this decision.");
  }
  const run = repo.getScanRun(decision.runId);
  if (!run) {
    throw new HttpError(422, "export_not_available", "The decision's inspection run is missing.");
  }
  if (repo.exports.countByDelivery(deliveryId) >= MAX_RECORDS_PER_DELIVERY) {
    throw new HttpError(
      409,
      "export_limit_reached",
      `A delivery can hold at most ${MAX_RECORDS_PER_DELIVERY} records.`,
    );
  }

  const files = repo.listFiles(deliveryId);
  const shaById = new Map(files.map((f) => [f.id, f.sha256]));
  const effective = repo.resolveFindingDecisions(deliveryId);
  const findings: RecordFinding[] = [];
  const triage: FindingDecisionRecord[] = [];
  for (const finding of repo.listFindingsByRun(run.id)) {
    const fingerprint = findingFingerprint(
      finding,
      finding.fileId ? shaById.get(finding.fileId) ?? null : null,
    );
    findings.push({ ...finding, fingerprint });
    const record = effective.get(fingerprint);
    // A decision carried over from an earlier run points at this run's finding.
    if (record) triage.push({ ...record, findingId: finding.id });
  }

  const recordId = randomUUID();
  const sequence = repo.exports.nextSeq(deliveryId);
  const createdAt = now.toISOString();

  let built;
  let html: string;
  try {
    built = buildManifest({
      recordId,
      sequence,
      createdAt,
      createdBy: options.actor,
      evidenceDetail: options.evidenceDetail,
      delivery,
      decision,
      run,
      files,
      requirements: repo.listRequirements(deliveryId),
      findings,
      triage,
    });
    html = renderReportHtml(built.manifest);
  } catch (error) {
    throw new HttpError(
      500,
      "export_build_failed",
      error instanceof Error ? error.message : "The record could not be built.",
    );
  }

  // Self-check before anything is stored.
  const check = verifyManifest(built.manifestJson);
  if (
    !check.ok ||
    check.actualDigest !== built.digest ||
    !ReleaseRecordManifestSchema.safeParse(JSON.parse(built.manifestJson)).success
  ) {
    throw new HttpError(500, "export_self_check_failed", "The record failed its own integrity check.");
  }

  const bytes =
    Buffer.byteLength(built.manifestJson, "utf8") + Buffer.byteLength(html, "utf8");
  if (bytes > MAX_RECORD_BYTES) {
    throw new HttpError(413, "export_too_large", "The record would exceed 16 MiB.");
  }

  const status = decision.status as "ready" | "needs_review" | "blocked";
  repo.exports.insert({
    id: recordId,
    deliveryId,
    seq: sequence,
    createdAt,
    createdBy: options.actor,
    schemaVersion: built.manifest.schemaVersion,
    decisionId: decision.id,
    decisionStatus: status,
    runId: run.id,
    policyVersion: decision.policyVersion,
    evidenceDetail: options.evidenceDetail,
    digest: built.digest,
    reportSha256: sha256Hex(html),
    flags: built.manifest.banner.flags,
    deliveryName: delivery.name,
    manifestJson: built.manifestJson,
    reportHtml: html,
  });
  repo.recordAudit(
    deliveryId,
    "release_export_created",
    `record=${recordId} r${sequence} status=${status} detail=${options.evidenceDetail} digest=${built.digest.slice(0, 12)}`,
    options.actor,
  );
  return repo.exports.get(recordId)!;
}
