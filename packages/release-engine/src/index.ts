/**
 * @cast/release-engine — deterministic release decision engine for CAST.
 *
 * Inspection establishes what was found. Coverage establishes what was
 * verified. Human review establishes what is accepted. This package decides
 * what can happen next — deterministically, from persisted evidence only.
 */
export { RELEASE_POLICY_VERSION, DEFAULT_RELEASE_POLICY } from "./policy.js";
export type { ReleasePolicy } from "./policy.js";
export {
  ReleaseStatus,
  ReasonCode,
} from "./types.js";
export type {
  ReleaseSnapshot,
  ReleaseDecision,
  SettledRun,
  SnapshotFile,
  SnapshotFinding,
  SnapshotFindingDecision,
  SnapshotRequirement,
  RequirementStatus,
  RequirementWaiver,
  RequirementCompletion,
  RequirementGroupCompletion,
  DecisionReason,
  ReasonRefs,
  UnverifiedArea,
  AcceptedException,
  SecurityGap,
  FindingDecisionKind,
} from "./types.js";
export {
  evaluateReleaseDecision,
  snapshotFingerprint,
  contentFingerprint,
} from "./evaluate.js";
export type { FingerprintRequirement } from "./evaluate.js";
export { requirementCompletionOf } from "./completion.js";
export { fingerprintOf } from "./fingerprint.js";
