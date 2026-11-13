/**
 * Checkpoint D — persisted decision history and stale-decision detection.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { DeliveryRepository, deriveRequirementStatus } from "./repository";
import type { ReleaseDecision } from "@cast/release-engine";
import { ReleaseState, ScanLifecycle } from "@cast/shared";

let repo: DeliveryRepository;

beforeEach(async () => {
  repo = await DeliveryRepository.memory();
});

afterEach(() => {
  repo.close();
});

function decision(deliveryId: string, overrides: Partial<ReleaseDecision> = {}): ReleaseDecision {
  return {
    deliveryId,
    status: "ready",
    reasons: [
      {
        code: "ready",
        message: "all satisfied",
        refs: { findingIds: [], requirementIds: [], fileIds: [] },
      },
    ],
    blockingConditions: [],
    reviewItems: [],
    unverifiedAreas: [],
    requirementCompletion: {
      total: 1,
      required: { total: 1, matched: 1, waived: 0, missing: 0, needsReview: 0, unverified: 0, satisfied: 1 },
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

function seedDeliveryWithRequirement() {
  const d = repo.createDelivery({ name: "D", recipient: "r" });
  repo.addFile(d.id, {
    name: "proposal.pdf",
    path: "proposal.pdf",
    format: "application/pdf",
    extension: "pdf",
    size: 10,
    sha256: "a".repeat(64),
    status: "stored",
    error: null,
    importedAt: new Date().toISOString(),
  });
  repo.addRequirements(d.id, [{ label: "Final proposal", description: "", required: true }]);
  return d;
}

describe("decision history", () => {
  test("recording a decision persists it and writes an audit event", () => {
    const d = seedDeliveryWithRequirement();
    const [req] = repo.listRequirements(d.id);
    repo.updateRequirement(req!.id, { matchedFileIds: ["file-1"], confirmed: true });
    const fp = repo.getDeliveryContentFingerprint(d.id);
    const rec = repo.recordDecision(decision(d.id, { fingerprint: fp }));
    expect(rec.id).toBeTruthy();
    expect(rec.status).toBe("ready");
    const history = repo.listDecisionHistory(d.id);
    expect(history).toHaveLength(1);
    expect(history[0]?.policyVersion).toBe("1.0.0");
    const audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("release_decision_recorded");
  });

  test("history is chronological and includes earlier decisions after new evaluation", () => {
    const d = seedDeliveryWithRequirement();
    const fp = repo.getDeliveryContentFingerprint(d.id);
    repo.recordDecision(decision(d.id, { fingerprint: fp, evaluatedAt: "2026-11-12T00:00:00.000Z" }));
    repo.recordDecision(
      decision(d.id, {
        fingerprint: fp,
        evaluatedAt: "2026-11-12T01:00:00.000Z",
        status: "needs_review",
      }),
    );
    const history = repo.listDecisionHistory(d.id);
    expect(history).toHaveLength(2);
    expect(history[0]?.evaluatedAt).toBe("2026-11-12T00:00:00.000Z");
    expect(history[1]?.status).toBe("needs_review");
    // Historical READY decision remains in history forever.
    expect(history[0]?.status).toBe("ready");
  });

  test("not_evaluated decision records run reference as null", () => {
    const d = seedDeliveryWithRequirement();
    const fp = repo.getDeliveryContentFingerprint(d.id);
    repo.recordDecision(
      decision(d.id, {
        fingerprint: fp,
        status: "not_evaluated",
        runId: null,
        runNumber: null,
        runStatus: null,
        reasons: [
          {
            code: "no_inspection",
            message: "no settled run",
            refs: { findingIds: [], requirementIds: [], fileIds: [] },
          },
        ],
      }),
    );
    const latest = repo.getLatestDecisionRecord(d.id);
    expect(latest?.status).toBe("not_evaluated");
    expect(latest?.runId).toBeNull();
  });
});

describe("stale detection", () => {
  test("fingerprint changes when a file is added or removed", () => {
    const d = seedDeliveryWithRequirement();
    const before = repo.getDeliveryContentFingerprint(d.id);
    repo.addFile(d.id, {
      name: "second.pdf",
      path: "second.pdf",
      format: "application/pdf",
      extension: "pdf",
      size: 10,
      sha256: "b".repeat(64),
      status: "stored",
      error: null,
      importedAt: new Date().toISOString(),
    });
    const after = repo.getDeliveryContentFingerprint(d.id);
    expect(after).not.toBe(before);
  });

  test("fingerprint changes when requirement association changes", () => {
    const d = seedDeliveryWithRequirement();
    const [req] = repo.listRequirements(d.id);
    const before = repo.getDeliveryContentFingerprint(d.id);
    repo.updateRequirement(req!.id, { matchedFileIds: ["file-1"], confirmed: true });
    const after = repo.getDeliveryContentFingerprint(d.id);
    expect(after).not.toBe(before);
  });

  test("delivery metadata edit does not change the fingerprint", () => {
    const d = seedDeliveryWithRequirement();
    const before = repo.getDeliveryContentFingerprint(d.id);
    repo.updateDelivery(d.id, { name: "Renamed delivery" });
    expect(repo.getDeliveryContentFingerprint(d.id)).toBe(before);
  });

  test("freshness is false after content change even if a READY decision exists", () => {
    const d = seedDeliveryWithRequirement();
    repo.setReleaseState(d.id, ReleaseState.Ready);
    const fp = repo.getDeliveryContentFingerprint(d.id);
    const run = repo.createScanRun(d.id, 1);
    repo.beginScanRun(run.id);
    repo.finishScanRun(run.id, ScanLifecycle.Completed);
    const settled = repo.getLatestScanRun(d.id)!;
    repo.recordDecision(decision(d.id, { fingerprint: fp, runId: settled.id }));

    expect(repo.getDecisionFreshness(d.id).current).toBe(true);

    // Delivery changes after the READY decision.
    repo.addFile(d.id, {
      name: "late.pdf",
      path: "late.pdf",
      format: "application/pdf",
      extension: "pdf",
      size: 10,
      sha256: "c".repeat(64),
      status: "stored",
      error: null,
      importedAt: new Date().toISOString(),
    });

    const fresh = repo.getDecisionFreshness(d.id);
    expect(fresh.latest).not.toBeNull();
    expect(fresh.latest!.status).toBe("ready"); // history is immutable
    expect(fresh.current).toBe(false); // but no longer presented as current
    expect(repo.getDelivery(d.id)?.releaseState).toBeNull(); // delivery no longer READY
  });

  test("new settled inspection invalidates the previous decision as current", () => {
    const d = seedDeliveryWithRequirement();
    repo.setReleaseState(d.id, ReleaseState.Ready);
    const fp = repo.getDeliveryContentFingerprint(d.id);
    // Settle a first inspection run.
    const run = repo.createScanRun(d.id, 1);
    repo.beginScanRun(run.id);
    repo.finishScanRun(run.id, ScanLifecycle.Completed);
    const settled = repo.getLatestScanRun(d.id)!;
    repo.recordDecision(decision(d.id, { fingerprint: fp, runId: settled.id }));
    expect(repo.getDecisionFreshness(d.id).current).toBe(true);

    // A second settled inspection exists that the decision did not use.
    const run2 = repo.createScanRun(d.id, 1);
    repo.beginScanRun(run2.id);
    repo.finishScanRun(run2.id, ScanLifecycle.Completed);
    expect(repo.getDecisionFreshness(d.id).current).toBe(false);
    // The READY decision itself remains in history untouched.
    const history = repo.listDecisionHistory(d.id);
    expect(history[0]?.status).toBe("ready");
  });

  test("freshness without any decision record reports current=false", () => {
    const d = seedDeliveryWithRequirement();
    const fresh = repo.getDecisionFreshness(d.id);
    expect(fresh.latest).toBeNull();
    expect(fresh.current).toBe(false);
  });

  test("content change invalidates release_state and audits it", () => {
    const d = seedDeliveryWithRequirement();
    repo.setReleaseState(d.id, ReleaseState.Ready);
    repo.addFile(d.id, {
      name: "late.pdf",
      path: "late.pdf",
      format: "application/pdf",
      extension: "pdf",
      size: 10,
      sha256: "d".repeat(64),
      status: "stored",
      error: null,
      importedAt: new Date().toISOString(),
    });
    expect(repo.getDelivery(d.id)?.releaseState).toBeNull();
    const audit = repo.listAudit(d.id).map((e) => e.action);
    expect(audit).toContain("release_decision_invalidated");
  });
});

describe("deriveRequirementStatus", () => {
  const base = {
    id: "r1",
    label: "L",
    description: "",
    required: true,
    matchedFileIds: [] as string[],
    confirmed: false,
    status: "unverified" as const,
    notes: "",
    method: "manual" as const,
    waiverReason: null,
    waiverActor: null,
    waivedAt: null,
    waiverPolicyVersion: null,
  };

  test("confirmed with association -> matched", () => {
    expect(deriveRequirementStatus({ ...base, matchedFileIds: ["f1"], confirmed: true })).toBe("matched");
  });

  test("suggested but unconfirmed -> needs_review", () => {
    expect(deriveRequirementStatus({ ...base, matchedFileIds: ["f1"] })).toBe("needs_review");
  });

  test("confirmed without association -> needs_review", () => {
    expect(deriveRequirementStatus({ ...base, confirmed: true })).toBe("needs_review");
  });

  test("no association, no confirmation -> unverified", () => {
    expect(deriveRequirementStatus(base)).toBe("unverified");
  });
});
