/**
 * Checkpoint E — finding triage (append-only decisions) and requirement
 * verification transitions: audit, fingerprint carry-forward and freshness
 * invalidation.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import {
  DeliveryRepository,
  findingFingerprint,
} from "./repository";
import type { ReleaseDecision } from "@cast/release-engine";
import {
  FindingCategory,
  InspectionKind,
  ReleaseState,
  ScanLifecycle,
  Severity,
} from "@cast/shared";

let repo: DeliveryRepository;

beforeEach(async () => {
  repo = await DeliveryRepository.memory();
});

afterEach(() => {
  repo.close();
});

function seedFile(sha = "a".repeat(64)) {
  const d = repo.createDelivery({ name: "D", recipient: "r" });
  const f = repo.addFile(d.id, {
    name: "proposal.pdf",
    path: "proposal.pdf",
    format: "application/pdf",
    extension: "pdf",
    size: 10,
    sha256: sha,
    status: "inspected",
    error: null,
    importedAt: new Date().toISOString(),
  });
  return { d, f };
}

function makeFinding(fileId: string, title = "Author metadata present") {
  return {
    ruleId: "pdf.metadata.author",
    fileId,
    fileName: fileId ? "proposal.pdf" : null,
    category: FindingCategory.Metadata,
    severity: Severity.Medium,
    confidence: 1,
    title,
    explanation: "The PDF declares an author.",
    evidence: [
      {
        fileId,
        source: "pdf-info",
        locator: "/Info /Author",
        excerpt: "Dana",
      },
    ],
    recommendedAction: "Confirm the author should be visible.",
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: null,
  };
}

/** Settle a run (COMPLETED) carrying the given findings; returns it. */
function settleRun(deliveryId: string, findings: ReturnType<typeof makeFinding>[]) {
  const summary = repo.createScanRun(deliveryId, 1);
  repo.beginScanRun(summary.id);
  const appended = repo.appendFindings(deliveryId, findings, summary.id);
  repo.finishScanRun(summary.id, ScanLifecycle.Completed);
  const run = repo.getScanRun(summary.id)!;
  return { run, findings: appended };
}

describe("findingFingerprint", () => {
  const f = {
    ruleId: "pdf.metadata.author",
    fileId: "file-1",
    evidence: [{ fileId: "file-1", source: "pdf-info", locator: "/Info /Author", excerpt: "Dana" }],
  };

  test("changes when the file content hash changes", () => {
    expect(findingFingerprint(f, "a".repeat(64))).not.toBe(
      findingFingerprint(f, "b".repeat(64)),
    );
  });

  test("changes when the evidence excerpt changes", () => {
    const other = {
      ...f,
      evidence: [{ ...f.evidence[0]!, excerpt: "Other" }],
    };
    expect(findingFingerprint(f, "a".repeat(64))).not.toBe(
      findingFingerprint(other, "a".repeat(64)),
    );
  });

  test("evidence ordering does not affect the fingerprint", () => {
    const first = {
      ...f,
      evidence: [
        { fileId: "file-1", source: "a", locator: "/A", excerpt: "1" },
        { fileId: "file-1", source: "b", locator: "/B", excerpt: "2" },
      ],
    };
    const swapped = { ...first, evidence: [...first.evidence].reverse() };
    expect(findingFingerprint(first, "a".repeat(64))).toBe(
      findingFingerprint(swapped, "a".repeat(64)),
    );
  });
});

describe("recordFindingDecision", () => {
  test("appends the decision, audits it and never mutates the finding row", () => {
    const { d, f } = seedFile();
    const { findings } = settleRun(d.id, [makeFinding(f.id)]);
    const before = repo.getFinding(findings[0]!.id)!;

    const record = repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: findings[0]!.id,
      kind: "resolved",
      reason: "client confirmed",
      actor: "operator",
      policyVersion: "1.0.0",
    });

    expect(record.kind).toBe("resolved");
    expect(record.runId).toBe(before.runId);
    expect(record.fingerprint).toBe(
      findingFingerprint(before, "a".repeat(64)),
    );
    expect(repo.getFinding(findings[0]!.id)?.status).toBe(before.status);
    expect(repo.listFindingDecisions(d.id)).toHaveLength(1);
    const audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("finding_decision_recorded");
  });

  test("rejects an unknown finding", () => {
    const { d } = seedFile();
    expect(() =>
      repo.recordFindingDecision({
        deliveryId: d.id,
        findingId: "nope",
        kind: "resolved",
        reason: "x",
        actor: "a",
        policyVersion: "1.0.0",
      }),
    ).toThrow();
  });

  test("rejects a finding that belongs to another delivery", () => {
    const first = seedFile();
    const second = repo.createDelivery({ name: "Other", recipient: "r" });
    const { findings } = settleRun(first.d.id, [makeFinding(first.f.id)]);
    expect(() =>
      repo.recordFindingDecision({
        deliveryId: second.id,
        findingId: findings[0]!.id,
        kind: "resolved",
        reason: "x",
        actor: "a",
        policyVersion: "1.0.0",
      }),
    ).toThrow(/belong/);
  });

  test("rejects an empty reason", () => {
    const { d, f } = seedFile();
    const { findings } = settleRun(d.id, [makeFinding(f.id)]);
    expect(() =>
      repo.recordFindingDecision({
        deliveryId: d.id,
        findingId: findings[0]!.id,
        kind: "dismissed",
        reason: "   ",
        actor: "a",
        policyVersion: "1.0.0",
      }),
    ).toThrow(/reason/);
  });

  test("re-deciding a finding: the latest decision for the fingerprint wins", () => {
    const { d, f } = seedFile();
    const { findings } = settleRun(d.id, [makeFinding(f.id)]);
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: findings[0]!.id,
      kind: "resolved",
      reason: "first pass",
      actor: "a",
      policyVersion: "1.0.0",
    });
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: findings[0]!.id,
      kind: "accepted_risk",
      reason: "client accepted",
      actor: "b",
      policyVersion: "1.0.0",
    });
    expect(repo.listFindingDecisions(d.id)).toHaveLength(2);
    expect(repo.getEffectiveFindingDecision(findings[0]!.id)?.kind).toBe(
      "accepted_risk",
    );
  });

  test("decisions carry forward across rescans by fingerprint", () => {
    const { d, f } = seedFile();
    const first = settleRun(d.id, [makeFinding(f.id, "same")]);
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: first.findings[0]!.id,
      kind: "resolved",
      reason: "handled",
      actor: "a",
      policyVersion: "1.0.0",
    });
    // A rescan of unchanged content produces a finding with the same fingerprint.
    const second = settleRun(d.id, [makeFinding(f.id, "same")]);
    expect(second.findings[0]!.id).not.toBe(first.findings[0]!.id);
    expect(repo.getEffectiveFindingDecision(second.findings[0]!.id)?.kind).toBe(
      "resolved",
    );
  });

  test("a decision recorded for one file does not leak onto another file's finding", () => {
    const { d, f } = seedFile();
    const first = settleRun(d.id, [makeFinding(f.id)]);
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: first.findings[0]!.id,
      kind: "resolved",
      reason: "handled",
      actor: "a",
      policyVersion: "1.0.0",
    });
    // Same rule and evidence text, but a different file identity.
    const f2 = repo.addFile(d.id, {
      name: "other.pdf",
      path: "other.pdf",
      format: "application/pdf",
      extension: "pdf",
      size: 10,
      sha256: "b".repeat(64),
      status: "inspected",
      error: null,
      importedAt: new Date().toISOString(),
    });
    const second = settleRun(d.id, [makeFinding(f2.id)]);
    expect(
      repo.getEffectiveFindingDecision(second.findings[0]!.id),
    ).toBeNull();
  });

  test("recording a decision invalidates the stored release state and audits it", () => {
    const { d, f } = seedFile();
    const { findings } = settleRun(d.id, [makeFinding(f.id)]);
    repo.setReleaseState(d.id, ReleaseState.NeedsReview);
    expect(repo.getDelivery(d.id)?.releaseState).toBe("needs_review");
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: findings[0]!.id,
      kind: "dismissed",
      reason: "not applicable to this delivery",
      actor: "a",
      policyVersion: "1.0.0",
    });
    expect(repo.getDelivery(d.id)?.releaseState).toBeNull();
    const audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("release_decision_invalidated");
  });

  test("a recorded decision flips the freshness fingerprint: current -> stale", () => {
    const { d, f } = seedFile();
    const { run, findings } = settleRun(d.id, [makeFinding(f.id)]);
    const fp = repo.getDeliveryContentFingerprint(d.id);
    repo.recordDecision(
      decisionRecord(d.id, {
        fingerprint: fp,
        runId: run.id,
        runNumber: run.number,
        runStatus: run.status,
      }),
    );
    expect(repo.getDecisionFreshness(d.id).current).toBe(true);
    repo.recordFindingDecision({
      deliveryId: d.id,
      findingId: findings[0]!.id,
      kind: "resolved",
      reason: "handled",
      actor: "a",
      policyVersion: "1.0.0",
    });
    expect(repo.getDecisionFreshness(d.id).current).toBe(false);
  });
});

function decisionRecord(
  deliveryId: string,
  overrides: Partial<ReleaseDecision> = {},
): ReleaseDecision {
  return {
    deliveryId,
    status: "ready",
    reasons: [
      { code: "ready", message: "all satisfied", refs: { findingIds: [], requirementIds: [], fileIds: [] } },
    ],
    blockingConditions: [],
    reviewItems: [],
    unverifiedAreas: [],
    requirementCompletion: {
      total: 0,
      required: { total: 0, matched: 0, waived: 0, missing: 0, needsReview: 0, unverified: 0, satisfied: 0 },
      optional: { total: 0, matched: 0, waived: 0, missing: 0, needsReview: 0, unverified: 0, satisfied: 0 },
    },
    exceptions: [],
    evaluatedAt: "2026-11-12T00:00:00.000Z",
    runId: "run-1",
    runNumber: 1,
    runStatus: "COMPLETED",
    policyVersion: "1.0.0",
    fingerprint: "fingerprint-at-evaluation",
    ...overrides,
  };
}

describe("requirement verification transitions", () => {
  test("waiveRequirement requires an explicit reason", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const [req] = repo.addRequirements(d.id, [
      { label: "Brand guidelines", description: "", required: true },
    ]);
    expect(() =>
      repo.waiveRequirement(req!.id, {
        reason: "   ",
        actor: "a",
        policyVersion: "1.0.0",
      }),
    ).toThrow(/reason/);
  });

  test("waiveRequirement records reason, actor, policy version and audits it", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const [req] = repo.addRequirements(d.id, [
      { label: "Brand guidelines", description: "", required: true },
    ]);
    repo.setReleaseState(d.id, ReleaseState.Ready);
    const waived = repo.waiveRequirement(req!.id, {
      reason: "client supplied final assets verbally",
      actor: "op",
      policyVersion: "1.0.0",
    });
    expect(waived?.status).toBe("waived");
    expect(waived?.method).toBe("waiver");
    expect(waived?.waiverReason).toBe("client supplied final assets verbally");
    expect(waived?.waiverActor).toBe("op");
    expect(waived?.waiverPolicyVersion).toBe("1.0.0");
    expect(waived?.waivedAt).toBeTruthy();
    const audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("requirement_waived");
    expect(repo.getDelivery(d.id)?.releaseState).toBeNull();
  });

  test("match/missing/review transitions are audited and invalidate release state", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const [req] = repo.addRequirements(d.id, [
      { label: "Logo", description: "", required: true },
    ]);
    repo.setReleaseState(d.id, ReleaseState.Blocked);
    repo.setRequirementMatched(req!.id, ["file-1"], "suggestion", "op");
    let audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("requirement_matched");
    expect(repo.getDelivery(d.id)?.releaseState).toBeNull();

    repo.setReleaseState(d.id, ReleaseState.Blocked);
    repo.setRequirementMissing(req!.id, "op");
    audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("requirement_missing");

    repo.setReleaseState(d.id, ReleaseState.Blocked);
    repo.setRequirementNeedsReview(req!.id, "op");
    audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("requirement_needs_review");

    repo.setReleaseState(d.id, ReleaseState.Blocked);
    repo.resetRequirementToUnverified(req!.id, "op");
    audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("requirement_unverified");
    expect(repo.getRequirementWithDelivery(req!.id)?.requirement.status).toBe(
      "unverified",
    );
  });

  test("match confirmation is not proof of content: matched state carries the association", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const [req] = repo.addRequirements(d.id, [
      { label: "Guidelines", description: "", required: true },
    ]);
    const matched = repo.setRequirementMatched(req!.id, ["f1", "f2"], "manual", "op");
    expect(matched?.status).toBe("matched");
    expect(matched?.matchedFileIds).toEqual(["f1", "f2"]);
    // duplicate ids collapse
    const deduped = repo.setRequirementMatched(req!.id, ["f1", "f1", "f3"], "manual", "op");
    expect(deduped?.matchedFileIds).toEqual(["f1", "f3"]);
    expect(() => repo.setRequirementMatched(req!.id, [], "manual", "op")).toThrow(
      /at least one/,
    );
  });
});
