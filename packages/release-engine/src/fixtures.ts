/**
 * Checkpoint C — deterministic synthetic fixtures for decision-engine tests.
 * No live model calls, no I/O; every fixture is constructed in code.
 */
import { Severity } from "@cast/shared";
import type {
  ReleaseSnapshot,
  SettledRun,
  SnapshotFinding,
  SnapshotRequirement,
} from "./types.js";
import type { ReleasePolicy } from "./policy.js";
import { DEFAULT_RELEASE_POLICY } from "./policy.js";

export const AT = "2026-11-12T00:00:00.000Z";
export const AT_LATER = "2026-11-12T01:00:00.000Z";

export const BASE_POLICY: ReleasePolicy = DEFAULT_RELEASE_POLICY;

export function file(id: string, sha256 = `sha-${id}`) {
  return { id, name: `${id}.pdf`, path: `${id}.pdf`, sha256 };
}

export function requirement(
  overrides: Partial<SnapshotRequirement> = {},
): SnapshotRequirement {
  return {
    id: "req-1",
    label: "Final proposal",
    description: "The signed final proposal PDF",
    required: true,
    status: "matched",
    matchedFileIds: ["file-1"],
    confirmed: true,
    waiver: null,
    ...overrides,
  };
}

export function finding(
  overrides: Partial<SnapshotFinding> = {},
): SnapshotFinding {
  return {
    id: "finding-1",
    fingerprint: "fp-finding-1",
    ruleId: "pdf.metadata.author",
    severity: Severity.Medium,
    reviewRequired: false,
    limitation: null,
    fileId: "file-1",
    decision: null,
    ...overrides,
  };
}

export function settledRun(
  overrides: Partial<SettledRun> = {},
): SettledRun {
  return {
    id: "run-1",
    number: 1,
    status: "COMPLETED",
    filesTotal: 1,
    filesVerified: 1,
    filesPartial: 0,
    filesUnsupported: 0,
    filesFailed: 0,
    unverifiedSecurityFiles: 0,
    complete: true,
    limitations: [],
    securityGaps: [],
    ...overrides,
  };
}

export function snapshot(
  overrides: Partial<ReleaseSnapshot> = {},
): ReleaseSnapshot {
  return {
    deliveryId: "delivery-1",
    files: [file("file-1")],
    run: settledRun(),
    runInProgress: false,
    requirements: [requirement()],
    findings: [],
    evaluatedAt: AT,
    ...overrides,
  };
}

export function decisionOf(
  kind: "resolved" | "dismissed" | "accepted_risk",
  overrides: Partial<NonNullable<SnapshotFinding["decision"]>> = {},
): NonNullable<SnapshotFinding["decision"]> {
  return {
    kind,
    reason: `operator ${kind}`,
    actor: "operator-1",
    decidedAt: AT,
    policyVersion: "1.0.0",
    ...overrides,
  };
}
