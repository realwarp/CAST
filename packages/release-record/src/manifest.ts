import {
  RELEASE_RECORD_CANONICALIZATION,
  RELEASE_RECORD_SCHEMA_VERSION,
  ReleaseRecordManifestSchema,
  type ReleaseRecordManifest,
} from "@cast/shared";
import {
  GENERATOR_VERSION,
  INTEGRITY_COVERS,
  INTEGRITY_STATEMENT,
  RECORD_STATEMENT,
  buildBanner,
  deriveFlags,
} from "./banner.js";
import { canonicalDigest, toManifestJson } from "./canonical.js";
import {
  MASKING_APPLIED,
  MASKING_NOT_APPLIED,
  MASKING_WARNING,
  maskList,
  maskText,
} from "./mask.js";
import { ReleaseRecordError, type ReleaseRecordInput } from "./types.js";

export interface BuiltRecord {
  manifest: ReleaseRecordManifest;
  /** Exact bytes to store and download. */
  manifestJson: string;
  /** Digest of the canonical manifest JSON (not the file's SHA-256). */
  digest: string;
}

const byKey =
  <T>(...keys: ((item: T) => string)[]) =>
  (a: T, b: T): number => {
    for (const key of keys) {
      const x = key(a);
      const y = key(b);
      if (x < y) return -1;
      if (x > y) return 1;
    }
    return 0;
  };

function checkInput(input: ReleaseRecordInput): void {
  const { decision, run } = input;
  if (decision.status === "not_evaluated") {
    throw new ReleaseRecordError("A not_evaluated decision cannot be recorded.");
  }
  if (decision.runId !== run.id) {
    throw new ReleaseRecordError("Decision and run do not match.");
  }
  if (run.deliveryId !== input.delivery.id || decision.deliveryId !== input.delivery.id) {
    throw new ReleaseRecordError("Run or decision belongs to another delivery.");
  }
  if (!Number.isInteger(input.sequence) || input.sequence < 1) {
    throw new ReleaseRecordError("Sequence must be an integer of at least 1.");
  }
  for (const finding of input.findings) {
    if (finding.runId !== null && finding.runId !== run.id) {
      throw new ReleaseRecordError("A finding belongs to another run.");
    }
  }
}

/** Pure: same input, same bytes. Never mutates or aliases the input. */
export function buildManifest(input: ReleaseRecordInput): BuiltRecord {
  checkInput(input);
  const mode = input.evidenceDetail;
  const full = mode === "full";
  const { delivery, decision, run } = input;
  const status = decision.status as "ready" | "needs_review" | "blocked";

  const reason = (r: (typeof decision.reasons)[number]) => ({
    code: r.code,
    message: maskText(mode, r.message),
    refs: {
      findingIds: [...r.refs.findingIds],
      requirementIds: [...r.refs.requirementIds],
      fileIds: [...r.refs.fileIds],
    },
  });

  const scanByFile = new Map(run.files.map((f) => [f.fileId, f]));
  const flags = deriveFlags(run, decision, input.requirements, mode);

  const fileCheckStatusCounts: Record<string, number> = {};
  for (const file of run.files) {
    for (const check of file.checks) {
      fileCheckStatusCounts[check.status] =
        (fileCheckStatusCounts[check.status] ?? 0) + 1;
    }
  }
  let packageCheckStatusCounts: Record<string, number> | null = null;
  if (run.packageAnalysis) {
    packageCheckStatusCounts = {};
    for (const check of run.packageAnalysis.checks) {
      packageCheckStatusCounts[check.status] =
        (packageCheckStatusCounts[check.status] ?? 0) + 1;
    }
  }

  const draft = {
    schemaVersion: RELEASE_RECORD_SCHEMA_VERSION,
    recordId: input.recordId,
    sequence: input.sequence,
    createdAt: input.createdAt,
    generator: { name: "cast" as const, version: GENERATOR_VERSION },
    options: { evidenceDetail: mode, createdBy: input.createdBy },
    masking: full
      ? null
      : {
          applied: [...MASKING_APPLIED],
          notApplied: [...MASKING_NOT_APPLIED],
          warning: MASKING_WARNING,
        },
    banner: buildBanner(status, decision, run.number, flags),
    statement: RECORD_STATEMENT,
    delivery: {
      id: delivery.id,
      name: delivery.name,
      recipient: delivery.recipient,
      createdAt: delivery.createdAt,
      demo: delivery.demo,
      restrictedTermsCount: delivery.restrictedTerms.length,
      purpose: maskText(mode, delivery.purpose),
      description: maskText(mode, delivery.description),
      brief: maskText(mode, delivery.brief),
      notes: maskText(mode, delivery.notes),
      restrictedTerms: maskList(mode, delivery.restrictedTerms),
    },
    provenance: {
      deliveryId: delivery.id,
      runId: run.id,
      runNumber: run.number,
      decisionId: decision.id,
      decisionEvaluatedAt: decision.evaluatedAt,
      policyVersion: decision.policyVersion,
      deliveryFingerprint: decision.fingerprint,
      freshAtCreation: true as const,
    },
    decision: {
      id: decision.id,
      status,
      evaluatedAt: decision.evaluatedAt,
      policyVersion: decision.policyVersion,
      fingerprint: decision.fingerprint,
      runId: decision.runId,
      runNumber: decision.runNumber,
      runStatus: decision.runStatus,
      reasons: decision.reasons.map(reason),
      blockingConditions: decision.blockingConditions.map(reason),
      reviewItems: decision.reviewItems.map(reason),
      unverifiedAreas: decision.unverifiedAreas.map((a) => ({
        fileId: a.fileId,
        fileName: a.fileName,
        capability: a.capability,
        status: a.status,
        detail: maskText(mode, a.detail),
        message: maskText(mode, a.message),
      })),
      requirementCompletion: structuredClone(decision.requirementCompletion),
      exceptions: decision.exceptions.map((e) => ({
        findingId: e.findingId,
        fingerprint: maskText(mode, e.fingerprint),
        ruleId: e.ruleId,
        hardBlock: e.hardBlock,
        policyPermits: e.policyPermits,
        reason: e.reason,
        actor: e.actor,
        decidedAt: e.decidedAt,
      })),
    },
    coverage: {
      runComplete: run.complete,
      filesTotal: run.filesTotal,
      filesVerified: run.filesVerified,
      filesPartial: run.filesPartial,
      filesUnsupported: run.filesUnsupported,
      filesFailed: run.filesFailed,
      unverifiedSecurityFiles: run.unverifiedSecurityFiles,
      fileCheckStatusCounts,
      packageCheckStatusCounts,
    },
    run: {
      id: run.id,
      number: run.number,
      status: run.status,
      queuedAt: run.queuedAt,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      filesInspected: run.filesInspected,
      findingsTotal: run.findingsTotal,
      rulesApplied: [...run.rulesApplied],
      limitations: maskList(mode, run.limitations),
      limitationCount: run.limitations.length,
      error: maskText(mode, run.error),
    },
    files: [...input.files].sort(byKey<{ path: string; id: string }>((f) => f.path, (f) => f.id)).map((file) => {
      const scan = scanByFile.get(file.id);
      return {
        id: file.id,
        name: file.name,
        path: file.path,
        format: file.format,
        extension: file.extension,
        size: file.size,
        sha256: file.sha256,
        status: file.status,
        error: maskText(mode, file.error),
        importedAt: file.importedAt,
        scan: scan
          ? {
              status: scan.status,
              inspectorId: scan.inspectorId,
              verifiedFormat: scan.verifiedFormat,
              coverage: {
                declared: scan.coverage.declared,
                counts: { ...scan.coverage.counts },
                complete: scan.coverage.complete,
                unverified: scan.coverage.unverified.map((u) => ({
                  capability: u.capability,
                  status: u.status,
                  detail: maskText(mode, u.detail),
                })),
              },
              checks: scan.checks.map((c) => ({
                capability: c.capability,
                status: c.status,
                detail: maskText(mode, c.detail),
                findingRules: [...c.findingRules],
              })),
              findingCount: scan.findingCount,
              limitations: maskList(mode, scan.limitations),
              limitationCount: scan.limitations.length,
              error: maskText(mode, scan.error),
            }
          : null,
      };
    }),
    packageAnalysis: run.packageAnalysis
      ? {
          runId: run.packageAnalysis.runId,
          checks: run.packageAnalysis.checks.map((c) => ({
            checkId: c.checkId,
            label: c.label,
            group: c.group,
            status: c.status,
            findingRules: [...c.findingRules],
            detail: maskText(mode, c.detail),
            filesConsidered: c.filesConsidered,
            filesExcluded: c.filesExcluded,
          })),
          rulesApplied: [...run.packageAnalysis.rulesApplied],
          limitations: maskList(mode, run.packageAnalysis.limitations),
          limitationCount: run.packageAnalysis.limitations.length,
          complete: run.packageAnalysis.complete,
          findingsTotal: run.packageAnalysis.findingsTotal,
          recordedAt: run.packageAnalysis.recordedAt,
        }
      : null,
    findings: [...input.findings]
      .sort(byKey<{ fingerprint: string; id: string }>((f) => f.fingerprint, (f) => f.id))
      .map((f) => ({
        id: f.id,
        ruleId: f.ruleId,
        fileId: f.fileId,
        fileName: f.fileName,
        category: f.category,
        severity: f.severity,
        confidence: f.confidence,
        reviewRequired: f.reviewRequired,
        kind: f.kind,
        runId: f.runId,
        fingerprint: maskText(mode, f.fingerprint),
        title: maskText(mode, f.title),
        explanation: maskText(mode, f.explanation),
        recommendedAction: maskText(mode, f.recommendedAction),
        limitationRecorded: f.limitation !== null,
        limitation: maskText(mode, f.limitation),
        evidence: f.evidence.map((e) => ({
          fileId: e.fileId,
          locator: e.locator ?? null,
          source: e.source,
          excerpt: maskText(mode, e.excerpt),
        })),
      })),
    operator: {
      requirements: [...input.requirements]
        .sort(byKey<{ id: string }>((r) => r.id))
        .map((r) => ({
          id: r.id,
          label: r.label,
          required: r.required,
          status: r.status,
          method: r.method,
          confirmed: r.confirmed,
          matchedFileIds: [...r.matchedFileIds],
          description: maskText(mode, r.description),
          notes: maskText(mode, r.notes),
          waiverReason: r.waiverReason,
          waiverActor: r.waiverActor,
          waivedAt: r.waivedAt,
          waiverPolicyVersion: r.waiverPolicyVersion,
        })),
      triage: [...input.triage]
        .sort(byKey<{ findingId: string; id: string }>((t) => t.findingId, (t) => t.id))
        .map((t) => ({
          recordId: t.id,
          findingId: t.findingId,
          fingerprint: maskText(mode, t.fingerprint),
          ruleId: t.ruleId,
          kind: t.kind,
          reason: t.reason,
          actor: t.actor,
          decidedAt: t.decidedAt,
          policyVersion: t.policyVersion,
        })),
    },
  };

  // Throws on NaN, Infinity, -0, integers beyond 2^53 and lone surrogates.
  const digest = canonicalDigest(draft);
  const manifest = ReleaseRecordManifestSchema.parse({
    ...draft,
    integrity: {
      algorithm: "sha256",
      canonicalization: RELEASE_RECORD_CANONICALIZATION,
      covers: INTEGRITY_COVERS,
      digest,
      statement: INTEGRITY_STATEMENT,
    },
  });
  return { manifest, manifestJson: toManifestJson(manifest), digest };
}
