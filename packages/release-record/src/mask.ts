import type { EvidenceDetail } from "@cast/shared";

/**
 * Masked mode is an allow-list. Every free-text string in the manifest passes
 * through one of these helpers. In masked mode it becomes null.
 * Kept as written: ids, codes, enums, counts, statuses, file names, sizes,
 * SHA-256, rule ids, timestamps, and operator triage and waiver reasons.
 */
export const MASKING_APPLIED: string[] = [
  "decision.reasons[].message",
  "decision.blockingConditions[].message",
  "decision.reviewItems[].message",
  "decision.unverifiedAreas[].detail",
  "decision.unverifiedAreas[].message",
  "delivery.brief",
  "delivery.description",
  "delivery.notes",
  "delivery.purpose",
  "delivery.restrictedTerms",
  "files[].error",
  "files[].scan.checks[].detail",
  "files[].scan.coverage.unverified[].detail",
  "files[].scan.error",
  "files[].scan.limitations",
  "findings[].evidence[].excerpt",
  "findings[].explanation",
  "findings[].fingerprint",
  "findings[].limitation",
  "findings[].recommendedAction",
  "findings[].title",
  "operator.requirements[].description",
  "operator.requirements[].notes",
  "operator.triage[].fingerprint",
  "decision.exceptions[].fingerprint",
  "packageAnalysis.checks[].detail",
  "packageAnalysis.limitations",
  "run.error",
  "run.limitations",
];

export const MASKING_NOT_APPLIED: string[] = [
  "decision.exceptions[].reason",
  "decision.unverifiedAreas[].fileName",
  "delivery.name",
  "delivery.recipient",
  "files[].name",
  "files[].path",
  "files[].sha256",
  "findings[].evidence[].locator",
  "findings[].fileName",
  "operator.requirements[].label",
  "operator.requirements[].waiverReason",
  "operator.triage[].reason",
  "packageAnalysis.checks[].label",
];

export const MASKING_WARNING =
  "Masking withholds the fields listed under applied. It does not remove the fields listed under notApplied: file names and paths, file SHA-256 values, evidence locators, requirement labels, delivery name and recipient, and text typed by the operator (triage reasons, waiver reasons, accepted-risk reasons). Review the record before sharing it.";

export function maskText(mode: EvidenceDetail, value: string | null | undefined): string | null {
  if (mode === "masked") return null;
  return value ?? null;
}

export function maskList(mode: EvidenceDetail, value: string[]): string[] | null {
  if (mode === "masked") return null;
  return [...value];
}
