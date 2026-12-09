/**
 * Hand-built, frozen-clock fixtures. Small on purpose.
 * No scan pipeline is involved: the real-scan leak test belongs to the server.
 */
import type {
  DecisionRecord,
  Delivery,
  Finding,
  FindingDecisionRecord,
  Requirement,
  ScanRun,
  StoredFile,
} from "@cast/shared";
import type { RecordFinding, ReleaseRecordInput } from "../src/index.js";

export const T0 = "2026-12-01T09:00:00.000Z";
export const T1 = "2026-12-01T09:05:00.000Z";
export const T2 = "2026-12-01T09:10:00.000Z";
export const SHA_A = "a".repeat(64);
export const SHA_B = "b".repeat(64);
export const FP = "f".repeat(64);

export function delivery(over: Partial<Delivery> = {}): Delivery {
  return {
    id: "del-1",
    name: "Aurora website launch",
    recipient: "Northwind Ltd",
    description: "SECRET-description",
    purpose: "SECRET-purpose",
    brief: "SECRET-brief",
    restrictedTerms: ["SECRET-term-1", "SECRET-term-2"],
    notes: "SECRET-notes",
    state: "inspected",
    createdAt: T0,
    updatedAt: T0,
    releaseState: null,
    demo: false,
    ...over,
  };
}

export function file(id: string, path: string, over: Partial<StoredFile> = {}): StoredFile {
  return {
    id,
    name: path.split("/").pop() ?? path,
    path,
    format: "application/pdf",
    extension: "pdf",
    size: 1234,
    sha256: id === "f1" ? SHA_A : SHA_B,
    status: "inspected",
    error: null,
    importedAt: T0,
    ...over,
  };
}

export function finding(id: string, over: Partial<RecordFinding> = {}): RecordFinding {
  const base: Finding = {
    id,
    ruleId: "pdf.metadata.author",
    fileId: "f1",
    fileName: "brief.pdf",
    category: "metadata",
    severity: "medium",
    confidence: 0.9,
    title: "SECRET-title",
    explanation: "SECRET-explanation",
    evidence: [
      { fileId: "f1", locator: "/Info/Author", excerpt: "SECRET-excerpt", source: "pdf.metadata" },
    ],
    recommendedAction: "SECRET-action",
    reviewRequired: true,
    kind: "verified",
    status: "open",
    limitation: null,
    runId: "run-1",
  };
  return { ...base, fingerprint: FP.slice(0, 60) + id.padStart(4, "0"), ...over };
}

export function scanRun(over: Partial<ScanRun> = {}): ScanRun {
  return {
    id: "run-1",
    deliveryId: "del-1",
    number: 3,
    status: "COMPLETED",
    queuedAt: T0,
    startedAt: T0,
    completedAt: T1,
    filesTotal: 2,
    filesInspected: 2,
    findingsTotal: 0,
    filesVerified: 2,
    filesPartial: 0,
    filesUnsupported: 0,
    filesFailed: 0,
    unverifiedSecurityFiles: 0,
    complete: true,
    limitations: [],
    rulesApplied: ["pdf.metadata.author"],
    error: null,
    files: ["f1", "f2"].map((id, position) => ({
      fileId: id,
      fileName: id === "f1" ? "brief.pdf" : "logo.png",
      path: id === "f1" ? "docs/brief.pdf" : "logo.png",
      position,
      status: "COMPLETED" as const,
      inspectorId: id === "f1" ? "pdf" : "image",
      verifiedFormat: id === "f1" ? "application/pdf" : "image/png",
      coverage: {
        declared: 2,
        counts: { PASSED: 2 },
        unverified: [],
        complete: true,
      },
      checks: [
        { capability: "meta", status: "PASSED" as const, detail: "SECRET-check-detail", findingRules: [] },
        { capability: "text", status: "PASSED" as const, findingRules: [] },
      ],
      findingCount: 0,
      limitations: [],
      error: null,
    })),
    packageAnalysis: {
      runId: "run-1",
      deliveryId: "del-1",
      checks: [
        {
          checkId: "package.identity.client_conflict",
          label: "Client names agree",
          group: "consistency",
          status: "PASSED",
          findingRules: [],
          detail: "SECRET-package-detail",
          filesConsidered: 2,
          filesExcluded: 0,
        },
      ],
      rulesApplied: ["package.identity.client_conflict"],
      limitations: [],
      complete: true,
      findingsTotal: 0,
      recordedAt: T1,
    },
    ...over,
  };
}

export function decision(over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: "dec-1",
    deliveryId: "del-1",
    runId: "run-1",
    runNumber: 3,
    runStatus: "COMPLETED",
    status: "ready",
    evaluatedAt: T2,
    policyVersion: "1.0.0",
    fingerprint: "c".repeat(64),
    reasons: [],
    blockingConditions: [],
    reviewItems: [],
    unverifiedAreas: [],
    requirementCompletion: {
      total: 1,
      required: { total: 1, matched: 1, waived: 0, missing: 0, needsReview: 0, unverified: 0, satisfied: 1 },
      optional: { total: 0, matched: 0, waived: 0, missing: 0, needsReview: 0, unverified: 0, satisfied: 0 },
    },
    exceptions: [],
    ...over,
  };
}

export function requirement(id: string, over: Partial<Requirement> = {}): Requirement {
  return {
    id,
    label: "Brand guidelines",
    description: "SECRET-req-description",
    notes: "SECRET-req-notes",
    required: true,
    matchedFileIds: ["f1"],
    confirmed: true,
    status: "matched",
    method: "manual",
    waiverReason: null,
    waiverActor: null,
    waivedAt: null,
    waiverPolicyVersion: null,
    ...over,
  };
}

export function triage(id: string, findingId: string, over: Partial<FindingDecisionRecord> = {}): FindingDecisionRecord {
  return {
    id,
    deliveryId: "del-1",
    findingId,
    runId: "run-1",
    fingerprint: FP.slice(0, 60) + findingId.padStart(4, "0"),
    ruleId: "pdf.metadata.author",
    kind: "resolved",
    reason: "KEPT-operator-reason",
    actor: "alex",
    decidedAt: T1,
    policyVersion: "1.0.0",
    ...over,
  };
}

export function readyInput(over: Partial<ReleaseRecordInput> = {}): ReleaseRecordInput {
  return {
    recordId: "11111111-1111-4111-8111-111111111111",
    sequence: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    createdBy: "alex",
    evidenceDetail: "full",
    delivery: delivery(),
    decision: decision(),
    run: scanRun(),
    files: [file("f1", "docs/brief.pdf"), file("f2", "logo.png", { format: "image/png", extension: "png" })],
    requirements: [
      requirement("r1"),
      requirement("r2", {
        label: "Legal sign-off",
        status: "waived",
        method: "waiver",
        matchedFileIds: [],
        waiverReason: "KEPT-waiver-reason",
        waiverActor: "alex",
        waivedAt: T1,
        waiverPolicyVersion: "1.0.0",
      }),
    ],
    findings: [finding("1", { severity: "low" })],
    triage: [triage("t1", "1")],
    ...over,
  };
}

export function needsReviewInput(over: Partial<ReleaseRecordInput> = {}): ReleaseRecordInput {
  return readyInput({
    decision: decision({
      id: "dec-2",
      status: "needs_review",
      reviewItems: [
        { code: "open_review_finding", message: "SECRET-review-message", refs: { findingIds: ["2"], requirementIds: [], fileIds: ["f1"] } },
      ],
      reasons: [
        { code: "open_review_finding", message: "SECRET-review-message", refs: { findingIds: ["2"], requirementIds: [], fileIds: ["f1"] } },
      ],
      unverifiedAreas: [
        { fileId: "f2", fileName: "logo.png", capability: "image.text", status: "UNSUPPORTED", detail: "SECRET-gap-detail", message: "SECRET-gap-message" },
      ],
    }),
    findings: [finding("2", { severity: "medium" }), finding("1", { severity: "low" })],
    triage: [],
    ...over,
  });
}

export function blockedInput(over: Partial<ReleaseRecordInput> = {}): ReleaseRecordInput {
  return readyInput({
    decision: decision({
      id: "dec-3",
      status: "blocked",
      blockingConditions: [
        { code: "unresolved_critical", message: "SECRET-blocking-message", refs: { findingIds: ["3"], requirementIds: [], fileIds: ["f1"] } },
      ],
      reasons: [
        { code: "unresolved_critical", message: "SECRET-blocking-message", refs: { findingIds: ["3"], requirementIds: [], fileIds: ["f1"] } },
      ],
      exceptions: [
        { findingId: "1", fingerprint: FP, ruleId: "pdf.metadata.author", hardBlock: false, policyPermits: true, reason: "KEPT-risk-reason", actor: "alex", decidedAt: T1 },
      ],
    }),
    findings: [finding("3", { severity: "critical", ruleId: "pdf.javascript" })],
    triage: [],
    ...over,
  });
}

export function failedRunInput(over: Partial<ReleaseRecordInput> = {}): ReleaseRecordInput {
  return readyInput({
    decision: decision({
      id: "dec-4",
      status: "needs_review",
      runStatus: "FAILED",
      reviewItems: [{ code: "run_failed", message: "SECRET-run-failed", refs: { findingIds: [], requirementIds: [], fileIds: [] } }],
      reasons: [{ code: "run_failed", message: "SECRET-run-failed", refs: { findingIds: [], requirementIds: [], fileIds: [] } }],
    }),
    run: scanRun({
      status: "FAILED",
      complete: false,
      filesInspected: 0,
      filesVerified: 0,
      filesFailed: 0,
      unverifiedSecurityFiles: 0,
      files: [],
      packageAnalysis: null,
      error: "SECRET-run-error",
      limitations: ["SECRET-run-limitation"],
    }),
    findings: [],
    triage: [],
    ...over,
  });
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

/** Every string in a JSON-like value, including object keys. */
export function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) allStrings(v, out);
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allStrings(v, out);
    }
  }
  return out;
}
