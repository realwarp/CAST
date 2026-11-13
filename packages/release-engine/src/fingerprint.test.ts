/**
 * Checkpoint C — fingerprint / staleness / policy-variation tests.
 *
 * The fingerprint identifies the delivery content at evaluation time; these
 * tests pin what counts as "the same delivery" and what invalidates a
 * historical READY decision.
 */
import { describe, expect, test } from "bun:test";
import {
  ReleaseStatus,
  ReasonCode,
  snapshotFingerprint,
  evaluateReleaseDecision,
} from "./index.js";
import type { ReleasePolicy } from "./policy.js";
import {
  AT,
  AT_LATER,
  BASE_POLICY,
  file,
  requirement,
  snapshot,
} from "./fixtures.js";

describe("fingerprint", () => {
  test("identical content produces identical fingerprints", () => {
    const a = snapshotFingerprint(snapshot());
    const b = snapshotFingerprint(snapshot());
    expect(a).toBe(b);
  });

  test("fingerprint does not depend on evaluatedAt", () => {
    const a = snapshotFingerprint(snapshot({ evaluatedAt: AT }));
    const b = snapshotFingerprint(snapshot({ evaluatedAt: AT_LATER }));
    expect(a).toBe(b);
  });

  test("changing a file sha256 changes the fingerprint", () => {
    const a = snapshotFingerprint(snapshot());
    const b = snapshotFingerprint(
      snapshot({ files: [file("file-1", "different-sha")] }),
    );
    expect(a).not.toBe(b);
  });

  test("adding a file changes the fingerprint", () => {
    const a = snapshotFingerprint(snapshot());
    const b = snapshotFingerprint(
      snapshot({ files: [file("file-1"), file("file-2", "sha-2")] }),
    );
    expect(a).not.toBe(b);
  });

  test("removing a file changes the fingerprint", () => {
    const a = snapshotFingerprint(
      snapshot({ files: [file("file-1"), file("file-2", "sha-2")] }),
    );
    const b = snapshotFingerprint(snapshot({ files: [file("file-1")] }));
    expect(a).not.toBe(b);
  });

  test("requirement status change changes the fingerprint", () => {
    const a = snapshotFingerprint(snapshot());
    const b = snapshotFingerprint(
      snapshot({ requirements: [requirement({ status: "missing" })] }),
    );
    expect(a).not.toBe(b);
  });

  test("requirement association set change changes the fingerprint", () => {
    const a = snapshotFingerprint(snapshot());
    const b = snapshotFingerprint(
      snapshot({ requirements: [requirement({ matchedFileIds: ["file-1", "file-2"] })] }),
    );
    expect(a).not.toBe(b);
  });

  test("waiver change changes the fingerprint", () => {
    const a = snapshotFingerprint(
      snapshot({
        requirements: [
          requirement({
            status: "waived",
            waiver: { reason: "x", actor: "a", waivedAt: AT },
          }),
        ],
      }),
    );
    const b = snapshotFingerprint(
      snapshot({
        requirements: [
          requirement({
            status: "waived",
            waiver: { reason: "y", actor: "a", waivedAt: AT },
          }),
        ],
      }),
    );
    expect(a).not.toBe(b);
  });

  test("file and requirement ordering does not affect the fingerprint", () => {
    const a = snapshotFingerprint(
      snapshot({
        files: [file("file-2", "sha-2"), file("file-1", "sha-1")],
        requirements: [requirement({ id: "req-b" }), requirement({ id: "req-a" })],
      }),
    );
    const b = snapshotFingerprint(
      snapshot({
        files: [file("file-1", "sha-1"), file("file-2", "sha-2")],
        requirements: [requirement({ id: "req-a" }), requirement({ id: "req-b" })],
      }),
    );
    expect(a).toBe(b);
  });

  test("historical decision recomputed from the old snapshot is identical (immutability by construction)", () => {
    const oldSnapshot = snapshot({ evaluatedAt: AT });
    const a = evaluateReleaseDecision(oldSnapshot, BASE_POLICY);
    const b = evaluateReleaseDecision({ ...oldSnapshot, evaluatedAt: AT_LATER }, BASE_POLICY);
    expect({ ...a, evaluatedAt: undefined }).toEqual({ ...b, evaluatedAt: undefined });
  });
});

describe("policy variation", () => {
  test("criticalFindingsBlock=false turns unresolved Critical into needs review", () => {
    const relaxed: ReleasePolicy = { ...BASE_POLICY, criticalFindingsBlock: false };
    const d = evaluateReleaseDecision(
      snapshot({ findings: [{ ...criticalFinding(), }] }),
      relaxed,
    );
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.FindingNeedsDecision);
  });

  test("requireSecurityCoverageComplete=false reports non-security coverage gap code", () => {
    const relaxed: ReleasePolicy = { ...BASE_POLICY, requireSecurityCoverageComplete: false };
    const d = evaluateReleaseDecision(
      snapshot({
        run: {
          ...gapRun(),
          complete: false,
          unverifiedSecurityFiles: 2,
          securityGaps: [
            { fileId: "file-1", fileName: "file-1.pdf", capability: "pdf.pages", status: "UNSUPPORTED" },
          ],
        },
      }),
      relaxed,
    );
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.CoverageIncomplete);
  });
});

function criticalFinding() {
  return {
    id: "finding-crit",
    fingerprint: "fp-crit",
    ruleId: "pdf.metadata.author",
    severity: "critical" as const,
    reviewRequired: true,
    limitation: null,
    fileId: "file-1",
    decision: null,
  };
}

function gapRun() {
  return {
    id: "run-1",
    number: 1,
    status: "COMPLETED_WITH_ERRORS" as const,
    filesTotal: 1,
    filesVerified: 0,
    filesPartial: 1,
    filesUnsupported: 0,
    filesFailed: 0,
    unverifiedSecurityFiles: 1,
    complete: false,
    limitations: [] as string[],
    securityGaps: [] as {
      fileId: string | null;
      fileName: string | null;
      capability: string;
      status: string;
      detail?: string | undefined;
    }[],
  };
}
