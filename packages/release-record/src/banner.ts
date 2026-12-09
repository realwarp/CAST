import type {
  DecisionRecord,
  Requirement,
  RecordBannerCode,
  RecordDecisionStatus,
  RecordFlag,
  ScanRun,
  EvidenceDetail,
} from "@cast/shared";

/** Generator version written into every manifest. Not tied to /api/health. */
export const GENERATOR_VERSION = "0.1.0";

export const RECORD_STATEMENT =
  "CAST record of inspection evidence and operator decisions at one moment. It is not a certification, guarantee, audit or compliance statement. A READY result means only that the stated policy's conditions were met against the stated run. CAST cannot see unrendered pixels, encrypted content, or intent, and anything listed under \"What could not be checked\" was not verified.";

export const INTEGRITY_COVERS =
  "Canonical JSON (cast-c14n-1) of this manifest without the integrity member. It is not the SHA-256 of the file.";

export const INTEGRITY_STATEMENT =
  "This digest detects accidental change to this manifest. It does not prove who made the manifest or that it is unmodified: anyone who edits it can recompute the digest. CAST does not sign records. The digest is over canonical JSON, so sha256sum of the file will not equal it.";

export interface Banner {
  code: RecordBannerCode;
  title: string;
  text: string;
  flags: RecordFlag[];
}

const FLAG_ORDER: RecordFlag[] = [
  "run_failed",
  "coverage_incomplete",
  "unverified_security_content",
  "package_analysis_absent",
  "package_analysis_incomplete",
  "waivers_present",
  "exceptions_present",
  "evidence_masked",
];

export const FLAG_TEXT: Record<RecordFlag, string> = {
  run_failed: "Inspection run failed - no coverage claim",
  coverage_incomplete: "Inspection coverage incomplete",
  unverified_security_content: "Security-relevant content not verified",
  package_analysis_absent: "No package analysis recorded",
  package_analysis_incomplete: "Package analysis incomplete",
  waivers_present: "Requirement waivers recorded by operator",
  exceptions_present: "Accepted risks recorded by operator",
  evidence_masked: "Evidence details withheld",
};

export function deriveFlags(
  run: ScanRun,
  decision: DecisionRecord,
  requirements: Requirement[],
  evidenceDetail: EvidenceDetail,
): RecordFlag[] {
  const on = new Set<RecordFlag>();
  if (run.status === "FAILED") on.add("run_failed");
  if (!run.complete) on.add("coverage_incomplete");
  if (run.unverifiedSecurityFiles > 0) on.add("unverified_security_content");
  if (run.packageAnalysis === null) on.add("package_analysis_absent");
  else if (!run.packageAnalysis.complete) on.add("package_analysis_incomplete");
  if (requirements.some((r) => r.status === "waived")) on.add("waivers_present");
  if (decision.exceptions.length > 0) on.add("exceptions_present");
  if (evidenceDetail === "masked") on.add("evidence_masked");
  return FLAG_ORDER.filter((flag) => on.has(flag));
}

export function buildBanner(
  status: RecordDecisionStatus,
  decision: DecisionRecord,
  runNumber: number,
  flags: RecordFlag[],
): Banner {
  const v = decision.policyVersion;
  switch (status) {
    case "ready":
      return {
        code: "INSPECTION_READY",
        title: "Inspection record - READY",
        text: `CAST found no blocking condition and no open review item under policy ${v} against inspection run #${runNumber}. Operator waivers and accepted risks are listed below.`,
        flags,
      };
    case "needs_review":
      return {
        code: "INSPECTION_NEEDS_REVIEW",
        title: "Inspection record - NEEDS REVIEW - NOT A RELEASE APPROVAL",
        text: `CAST has not cleared this delivery. ${decision.reviewItems.length} item(s) need a human decision or check. This document records the open items. It does not approve release.`,
        flags,
      };
    case "blocked":
      return {
        code: "INSPECTION_BLOCKED",
        title: "Inspection record - BLOCKED - NOT A RELEASE APPROVAL",
        text: `A condition of CAST release policy ${v} is not met (${decision.blockingConditions.length} blocking condition(s)). This document records why. It does not approve release.`,
        flags,
      };
  }
}
