/**
 * @cast/release-record - pure inspection-record builder for CAST.
 *
 * No filesystem, network, database or clock access. The server assembles the
 * input from persisted state and stores the bytes this package returns.
 */
export { exportEligibility } from "./eligibility.js";
export {
  GENERATOR_VERSION,
  RECORD_STATEMENT,
  buildBanner,
  deriveFlags,
  FLAG_TEXT,
} from "./banner.js";
export {
  canonicalize,
  canonicalDigest,
  sha256Hex,
  toManifestJson,
  scanJsonText,
} from "./canonical.js";
export { MASKING_APPLIED, MASKING_NOT_APPLIED } from "./mask.js";
export { buildManifest } from "./manifest.js";
export type { BuiltRecord } from "./manifest.js";
export { renderReportHtml, escapeHtml, neutralizeForDisplay } from "./html.js";
export { verifyManifest, verifyFiles } from "./verify.js";
export type {
  ManifestVerification,
  ObservedFile,
  FileVerificationStatus,
} from "./verify.js";
export { ReleaseRecordError } from "./types.js";
export type {
  ReleaseRecordInput,
  RecordFinding,
  EligibilityContext,
  EligibilityResult,
} from "./types.js";
