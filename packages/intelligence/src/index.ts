/**
 * @cast/intelligence — deterministic package-level analysis for CAST
 * (Phase 4, "Package Intelligence").
 *
 * Answers one question the file inspectors cannot: do these files make
 * sense *together*? Every check is deterministic, evidence-grounded and
 * bounded; nothing here consults an AI provider, and no package rule may
 * ever hard-block a release on its own.
 *
 * Public surface:
 *   analyzePackage(input) — run every registered rule, return findings +
 *                           per-check coverage + limitations.
 *   PACKAGE_RULE_LIST     — the implemented rules, in catalog order.
 *   PACKAGE_CHECKS        — capability declarations (inputs, formats,
 *                           security relevance, inherent limitation).
 *
 * See docs/PACKAGE_INTELLIGENCE_RULES.md for the normative rule catalog.
 */
export const INTELLIGENCE_PACKAGE_VERSION = "0.1.0";

export {
  PACKAGE_CHECKS,
  PACKAGE_INTELLIGENCE_SOURCE,
  MAX_PACKAGE_SEVERITY,
  PackageLimitsSchema,
  PackageAnalysisInputSchema,
  DEFAULT_PACKAGE_LIMITS,
  PackageRuleId,
  makePackageFinding,
  assertPackageFinding,
  parsePackageAnalysisInput,
  ruleNamespace,
  type PackageAnalysisInput,
  type PackageAnalysisInputRaw,
  type PackageAnalysisResult,
  type PackageCheckDeclaration,
  type PackageCheckInputs,
  type PackageCheckResult,
  type PackageExtractedFile,
  type PackageFile,
  type PackageFileView,
  type PackageLimits,
  type PackageLimitsInput,
  type PackageMetadata,
  type PackageRequirement,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "./types.js";

export {
  analyzePackage,
  type AnalyzePackageOptions,
} from "./engine.js";

export { PACKAGE_RULE_LIST, packageRulesById } from "./rules/index.js";

export {
  parseFileName,
  isFinalNamed,
  isDraftNamed,
  type NameMarker,
  type ParsedName,
} from "./names.js";

export {
  DUPLICATE_MIN_TOKENS,
  DUPLICATE_OVERLAP_THRESHOLD,
} from "./rules/duplicates.js";

export {
  normalizeValue,
  tokenize,
  tokenSet,
  tokenOverlap,
  sortedUnique,
  excerptAround,
} from "./tokens.js";
