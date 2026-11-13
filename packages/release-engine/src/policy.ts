/**
 * CAST release policy model.
 *
 * The release policy is the single, explicit place where blocking behavior is
 * declared. Nothing in the engine compares severities or decides what blocks
 * outside of this policy. The policy is versioned: every release decision
 * records the version of the policy that produced it, so a historical decision
 * remains reproducible under the rules that were in effect at the time.
 *
 * Policy v1 assumptions and limitations (see docs/RELEASE_POLICY.md):
 * - "Hard block" is a property of the *rule id*, declared here. It can never
 *   be derived from severity alone, and a human decision never changes it.
 * - Dismissing a hard-blocking finding never satisfies release requirements.
 *   The only escape is an ACCEPTED_RISK decision on a rule listed in
 *   `exceptionApprovableRules`. The default list is empty: no hard block may
 *   be waived under policy v1.
 * - A waived mandatory requirement counts toward READY only when
 *   `allowWaivedMandatory` is true (the v1 default). The waiver itself always
 *   requires an explicit reason, actor, timestamp and policy version, and an
 *   audit event. Filename similarity alone is never proof of anything.
 */

export const RELEASE_POLICY_VERSION = "1.0.0";

export interface ReleasePolicy {
  /** Semantic version of this policy. Recorded on every decision. */
  version: string;
  /**
   * Rule ids whose unresolved findings block release regardless of severity,
   * and whose dismissal never satisfies release. Only an ACCEPTED_RISK
   * decision on a rule in `exceptionApprovableRules` clears the block.
   */
  readonly hardBlockRules: readonly string[];
  /**
   * Rule ids for which an ACCEPTED_RISK decision is permitted to clear a hard
   * block. Empty by default: no hard block may be waived under policy v1.
   */
  readonly exceptionApprovableRules: readonly string[];
  /**
   * When true, an unresolved Critical-severity finding blocks release.
   * (An ACCEPTED_RISK decision on a non-hard-block Critical finding is a
   * handled risk and does not block; a DISMISSED one is handled only when
   * the rule is not a hard block.)
   */
  readonly criticalFindingsBlock: boolean;
  /**
   * When true, READY requires every security-relevant capability to be
   * verified (PASSED or FINDINGS). Incomplete security coverage yields
   * NEEDS REVIEW, never READY — unless a hard block forces BLOCKED first.
   */
  readonly requireSecurityCoverageComplete: boolean;
  /**
   * When true, a mandatory requirement explicitly waived (reason + actor +
   * timestamp + audit event) counts toward satisfaction for READY.
   */
  readonly allowWaivedMandatory: boolean;
}

/**
 * Default release policy, version 1.0.0.
 *
 * Hard blocks are deliberately narrow: content that can execute in the
 * recipient's environment when opened. Detection and handling of everything
 * else is the inspector's job; blocking on it is this policy's job.
 */
export const DEFAULT_RELEASE_POLICY: ReleasePolicy = {
  version: RELEASE_POLICY_VERSION,
  hardBlockRules: [
    // Executable macro content (OOXML).
    "docx.macros.vba_project",
    "docx.macros.vba_data",
    "docx.macros.active_x",
    "xlsx.macros.vba_project",
    "xlsx.macros.vba_data",
    "xlsx.macros.active_x",
    "pptx.macros.vba_project",
    "pptx.macros.vba_data",
    "pptx.macros.active_x",
    // Executable JavaScript actions embedded in PDFs (runs on open/action).
    "pdf.javascript.open_action",
    "pdf.javascript.document",
    "pdf.javascript.page_action",
    "pdf.auto_actions.open_javascript",
  ],
  exceptionApprovableRules: [],
  criticalFindingsBlock: true,
  requireSecurityCoverageComplete: true,
  allowWaivedMandatory: true,
};
