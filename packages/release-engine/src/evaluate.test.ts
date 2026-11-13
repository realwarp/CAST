/**
 * Checkpoint C — the release-decision test matrix.
 *
 * Every row of the required matrix is covered here, plus adversarial cases.
 * These tests pin the precedence documented in docs/RELEASE_POLICY.md.
 */
import { describe, expect, test } from "bun:test";
import { Severity, ScanLifecycle } from "@cast/shared";
import {
  DEFAULT_RELEASE_POLICY,
  ReleaseStatus,
  ReasonCode,
  evaluateReleaseDecision,
} from "./index.js";
import type { ReleasePolicy } from "./policy.js";
import {
  AT,
  BASE_POLICY,
  decisionOf,
  finding,
  requirement,
  settledRun,
  snapshot,
} from "./fixtures.js";

const SECURITY_GAP = {
  fileId: "file-1",
  fileName: "file-1.pdf",
  capability: "pdf.pages",
  status: "UNSUPPORTED",
  detail: "encrypted",
};

function decide(overrides = {}, policy: ReleasePolicy = BASE_POLICY) {
  return evaluateReleaseDecision(snapshot(overrides), policy);
}

describe("not evaluated", () => {
  test("no inspection performed -> not evaluated", () => {
    const d = decide({ run: null });
    expect(d.status).toBe(ReleaseStatus.NotEvaluated);
    expect(d.reasons[0]!.code).toBe(ReasonCode.NoInspection);
    expect(d.runId).toBeNull();
    expect(d.blockingConditions).toEqual([]);
    expect(d.policyVersion).toBe(DEFAULT_RELEASE_POLICY.version);
  });

  test("inspection currently running -> not evaluated", () => {
    const d = decide({ runInProgress: true, run: null });
    expect(d.status).toBe(ReleaseStatus.NotEvaluated);
    expect(d.reasons[0]!.code).toBe(ReasonCode.InspectionInProgress);
  });

  test("inspection running with an older settled run -> still not evaluated", () => {
    const d = decide({ runInProgress: true, run: settledRun() });
    expect(d.status).toBe(ReleaseStatus.NotEvaluated);
    expect(d.reasons[0]!.code).toBe(ReasonCode.InspectionInProgress);
  });
});

describe("ready", () => {
  test("complete scan, no findings, requirements met -> ready", () => {
    const d = decide();
    expect(d.status).toBe(ReleaseStatus.Ready);
    expect(d.reasons[0]!.code).toBe(ReasonCode.Ready);
    expect(d.runId).toBe("run-1");
    expect(d.runNumber).toBe(1);
    expect(d.runStatus).toBe(ScanLifecycle.Completed);
    expect(d.requirementCompletion.required.satisfied).toBe(1);
  });

  test("delivery with no requirements defined -> ready when coverage complete", () => {
    const d = decide({ requirements: [] });
    expect(d.status).toBe(ReleaseStatus.Ready);
    expect(d.requirementCompletion.total).toBe(0);
  });

  test("optional requirement missing -> not a blocker", () => {
    const d = decide({
      requirements: [
        requirement(),
        requirement({ id: "req-2", required: false, status: "missing", matchedFileIds: [], confirmed: false }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
  });

  test("optional requirement uncertain -> still ready", () => {
    const d = decide({
      requirements: [
        requirement(),
        requirement({ id: "req-2", required: false, status: "needs_review" }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
  });

  test("waived mandatory requirement -> ready under default policy", () => {
    const d = decide({
      requirements: [
        requirement({
          status: "waived",
          matchedFileIds: [],
          confirmed: false,
          waiver: { reason: "superseded by amendment", actor: "op-1", waivedAt: AT },
        }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
    expect(d.requirementCompletion.required.waived).toBe(1);
    expect(d.requirementCompletion.required.satisfied).toBe(1);
  });

  test("waived mandatory requirement -> needs review when policy forbids waivers", () => {
    const strict: ReleasePolicy = { ...BASE_POLICY, allowWaivedMandatory: false };
    const d = decide(
      {
        requirements: [
          requirement({
            status: "waived",
            waiver: { reason: "superseded", actor: "op-1", waivedAt: AT },
          }),
        ],
      },
      strict,
    );
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.MandatoryWaiverNotPermitted);
    expect(d.requirementCompletion.required.satisfied).toBe(0);
  });

  test("dismissed non-blocking finding -> recorded, ready permitted", () => {
    const d = decide({
      findings: [finding({ decision: decisionOf("dismissed", { reason: "not relevant to this client" }) })],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
  });

  test("accepted risk on non-blocking finding -> recorded as exception", () => {
    const d = decide({
      findings: [finding({ decision: decisionOf("accepted_risk") })],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
    expect(d.exceptions).toHaveLength(1);
    expect(d.exceptions[0]!.ruleId).toBe("pdf.metadata.author");
    expect(d.exceptions[0]!.hardBlock).toBe(false);
  });

  test("resolved finding -> ready", () => {
    const d = decide({
      findings: [finding({ decision: decisionOf("resolved", { reason: "author removed from metadata" }) })],
    });
    expect(d.status).toBe(ReleaseStatus.Ready);
  });
});

describe("blocked", () => {
  test("unresolved Critical finding on a hard-block rule -> blocked", () => {
    const d = decide({
      findings: [finding({ severity: Severity.Critical, ruleId: "pdf.javascript.document" })],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions.length).toBeGreaterThan(0);
  });

  test("unresolved Critical finding on a non-hard-block rule -> blocked as unresolved_critical", () => {
    const d = decide({
      findings: [finding({ severity: Severity.Critical, ruleId: "pdf.metadata.author" })],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions[0]!.code).toBe(ReasonCode.UnresolvedCritical);
  });

  test("hard-blocking finding unresolved -> blocked with hard_block_unresolved", () => {
    const d = decide({
      findings: [finding({ ruleId: "xlsx.macros.vba_project", severity: Severity.High })],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions[0]!.code).toBe(ReasonCode.HardBlockUnresolved);
  });

  test("hard-blocking finding dismissed -> remains blocked", () => {
    const d = decide({
      findings: [
        finding({
          ruleId: "docx.macros.vba_project",
          severity: Severity.High,
          decision: decisionOf("dismissed", { reason: "not relevant" }),
        }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions[0]!.code).toBe(ReasonCode.HardBlockDismissed);
  });

  test("hard-blocking finding accepted as risk -> blocked when policy permits no exception", () => {
    const d = decide({
      findings: [
        finding({
          ruleId: "pptx.macros.active_x",
          decision: decisionOf("accepted_risk", { reason: "we accept it" }),
        }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions[0]!.code).toBe(ReasonCode.ExceptionNotPermitted);
    expect(d.exceptions[0]!.policyPermits).toBe(false);
  });

  test("hard-blocking finding accepted as risk -> not blocked when policy approves exception", () => {
    const permissive: ReleasePolicy = {
      ...BASE_POLICY,
      exceptionApprovableRules: ["pptx.macros.active_x"],
    };
    const d = decide(
      {
        findings: [
          finding({
            ruleId: "pptx.macros.active_x",
            decision: decisionOf("accepted_risk", { reason: "vendor file, sandboxed use approved" }),
          }),
        ],
      },
      permissive,
    );
    expect(d.status).toBe(ReleaseStatus.Ready);
    expect(d.exceptions[0]!.policyPermits).toBe(true);
    expect(d.exceptions[0]!.hardBlock).toBe(true);
  });

  test("confirmed missing mandatory requirement -> blocked", () => {
    const d = decide({
      requirements: [requirement({ status: "missing", matchedFileIds: [], confirmed: false })],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions[0]!.code).toBe(ReasonCode.MandatoryRequirementMissing);
  });

  test("multiple blocking conditions accumulate", () => {
    const d = decide({
      requirements: [requirement({ id: "req-missing", status: "missing" })],
      findings: [finding({ severity: Severity.Critical, ruleId: "pdf.metadata.author" })],
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
    expect(d.blockingConditions.map((r) => r.code)).toEqual([
      ReasonCode.UnresolvedCritical,
      ReasonCode.MandatoryRequirementMissing,
    ]);
  });

  test("hard block beats incomplete security coverage (precedence)", () => {
    const d = decide({
      findings: [finding({ ruleId: "docx.macros.vba_project" })],
      run: settledRun({
        complete: false,
        filesPartial: 1,
        unverifiedSecurityFiles: 1,
        securityGaps: [SECURITY_GAP],
      }),
    });
    expect(d.status).toBe(ReleaseStatus.Blocked);
  });
});

describe("needs review", () => {
  test("unsupported security-relevant check -> needs review", () => {
    const d = decide({
      run: settledRun({
        complete: false,
        filesPartial: 1,
        unverifiedSecurityFiles: 1,
        securityGaps: [SECURITY_GAP],
      }),
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.IncompleteSecurityCoverage);
    expect(d.unverifiedAreas).toHaveLength(1);
    expect(d.unverifiedAreas[0]!.capability).toBe("pdf.pages");
  });

  test("zero findings but incomplete coverage -> cannot be ready", () => {
    const d = decide({
      run: settledRun({
        complete: false,
        filesPartial: 1,
        unverifiedSecurityFiles: 1,
        securityGaps: [SECURITY_GAP],
      }),
      findings: [],
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
  });

  test("failed inspection -> needs review", () => {
    const d = decide({
      run: settledRun({ id: "run-f", status: "FAILED", filesTotal: 1, filesVerified: 0, complete: false, limitations: ["out of memory"] }),
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.RunFailed);
    expect(d.unverifiedAreas.some((a) => a.status === "FAILED")).toBe(true);
  });

  test("coverage incomplete with no security gaps -> needs review", () => {
    const d = decide({
      run: settledRun({ complete: false, filesPartial: 1, unverifiedSecurityFiles: 0 }),
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.CoverageIncomplete);
  });

  test("unresolved non-blocking finding -> needs review", () => {
    const d = decide({
      findings: [finding({ severity: Severity.High, ruleId: "pdf.metadata.author" })],
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.FindingNeedsDecision);
  });

  test("uncertain requirement match -> needs review", () => {
    const d = decide({
      requirements: [requirement({ status: "needs_review", confirmed: false })],
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.MandatoryRequirementNeedsReview);
  });

  test("mandatory requirement not yet verified -> needs review", () => {
    const d = decide({
      requirements: [requirement({ status: "unverified", matchedFileIds: [], confirmed: false })],
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.MandatoryRequirementUnverified);
  });

  test("empty delivery -> cannot be ready", () => {
    const d = decide({
      files: [],
      run: settledRun({ filesTotal: 0, filesVerified: 0, complete: false }),
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.EmptyDelivery);
  });

  test("non-security-relevant gap listed as coverage_incomplete, not security", () => {
    const d = decide({
      run: settledRun({ complete: false, filesPartial: 1, unverifiedSecurityFiles: 0 }),
    });
    expect(d.reviewItems[0]!.code).toBe(ReasonCode.CoverageIncomplete);
    expect(d.reviewItems.map((r) => r.code)).not.toContain(ReasonCode.IncompleteSecurityCoverage);
  });
});

describe("determinism & structure", () => {
  test("input ordering of findings does not change the decision", () => {
    const a = decide({
      findings: [
        finding({ id: "f-b", fingerprint: "fp-b", ruleId: "pdf.metadata.author" }),
        finding({ id: "f-a", fingerprint: "fp-a", ruleId: "pdf.metadata.author" }),
      ],
    });
    const b = decide({
      findings: [
        finding({ id: "f-a", fingerprint: "fp-a", ruleId: "pdf.metadata.author" }),
        finding({ id: "f-b", fingerprint: "fp-b", ruleId: "pdf.metadata.author" }),
      ],
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("input ordering of requirements does not change the decision", () => {
    const a = decide({
      requirements: [
        requirement({ id: "req-b" }),
        requirement({ id: "req-a", status: "unverified" }),
      ],
    });
    const b = decide({
      requirements: [
        requirement({ id: "req-a", status: "unverified" }),
        requirement({ id: "req-b" }),
      ],
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("decision carries run reference, policy version, timestamp and fingerprint", () => {
    const d = decide();
    expect(d.evaluatedAt).toBe(AT);
    expect(d.policyVersion).toBe("1.0.0");
    expect(d.runId).toBe("run-1");
    expect(d.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(d.requirementCompletion.total).toBe(1);
  });

  test("finding with limitation surfaces the limitation in the review item", () => {
    const d = decide({
      findings: [
        finding({ limitation: "pdf.pages: page count exceeded 300", severity: Severity.Low }),
      ],
    });
    expect(d.status).toBe(ReleaseStatus.NeedsReview);
    expect(d.reviewItems[0]!.message).toContain("pdf.pages: page count exceeded 300");
  });
});
