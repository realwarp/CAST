/**
 * Package-analysis engine — deterministic orchestration.
 *
 * Pipeline (Checkpoint B skeleton; rules register in C–E):
 *
 *   1. Validate the boundary with Zod (loudly; never coerce).
 *   2. Normalize input: deterministic file order (position, then id),
 *      attach bounded extraction views, build `PackageFileView`s.
 *   3. Evaluate every registered rule in declaration order, catching
 *      per-rule errors so one broken rule can never fail the package run
 *      (the failure becomes a FAILED check with a recorded detail — never
 *      a silent pass, never a silent drop).
 *   4. Build coverage: exactly one `PackageCheckResult` per declared check
 *      (PASSED / FINDINGS / UNSUPPORTED / SKIPPED / FAILED), findings,
 *      package-level limitations and `complete`.
 *
 * Invariants:
 *   - No rule may be silently skipped: every declared check gets a result.
 *   - Findings are immutable-by-construction (built fresh each run) and
 *     ordered deterministically: declaration order, then evidence order.
 *   - Caps produce recorded limitations, never silent truncation.
 *   - Zero findings is never called "consistent": `complete` only means
 *     every check ran; the caller must read the checks + limitations.
 */
import { CheckStatus, type FindingInput } from "@cast/shared";
import {
  DEFAULT_PACKAGE_LIMITS,
  PACKAGE_CHECKS,
  assertPackageFinding,
  parsePackageAnalysisInput,
  type PackageAnalysisInput,
  type PackageAnalysisInputRaw,
  type PackageAnalysisResult,
  type PackageCheckDeclaration,
  type PackageCheckResult,
  type PackageCheckInputs,
  type PackageFileView,
  type PackageLimits,
  type PackageRequirement,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "./types.js";
import { tokenize } from "./tokens.js";
import { parseFileName } from "./names.js";
import { PACKAGE_RULE_LIST } from "./rules/index.js";

/* ------------------------------------------------------------------ */
/* Input normalization                                                 */
/* ------------------------------------------------------------------ */

function buildFileView(
  input: PackageAnalysisInput,
  file: PackageAnalysisInput["files"][number],
  limits: PackageLimits,
  budget: { remaining: number; notes: string[] },
): PackageFileView {
  const extracted =
    input.extracted.find((entry) => entry.fileId === file.id) ?? null;

  const rejected = file.status === "rejected";

  // Rejected duplicates keep their extraction view for evidence, but text
  // rules treat them as evidence-only (never rule targets) — see engine.
  const joined =
    extracted && extracted.extractable && extracted.segments.length > 0
      ? extracted.segments.map((segment) => segment.text).join("\n")
      : null;

  // Two budgets, both recorded when they bite: per-file characters, and the
  // aggregate budget for the whole package.
  let text = joined;
  if (text !== null) {
    const joinedChars = text.length;
    if (text.length > limits.maxTextCharsPerFile) {
      text = text.slice(0, limits.maxTextCharsPerFile);
      budget.notes.push(
        `file "${file.name}": analyzed the first ${limits.maxTextCharsPerFile} of ${joinedChars} extracted characters (per-file analysis cap)`,
      );
    }
    if (text.length > budget.remaining) {
      const allowed = Math.max(0, budget.remaining);
      text = text.slice(0, allowed);
      budget.notes.push(
        allowed === 0
          ? `file "${file.name}" was not analyzed: the aggregate package text budget was already exhausted`
          : `file "${file.name}": analyzed only ${allowed} of ${text.length + (joinedChars - text.length)} extracted characters because the aggregate package text budget was reached`,
      );
    }
    budget.remaining = Math.max(0, budget.remaining - text.length);
    if (text.length === 0) text = null;
  }

  const metadata = extracted?.metadata ?? null;
  // An all-null metadata block is not "metadata was read" — collapse it so
  // metadata checks report UNSUPPORTED instead of a vacuous pass.
  const hasMetadata =
    metadata !== null &&
    (metadata.company !== null ||
      metadata.author !== null ||
      metadata.lastModifiedBy !== null ||
      metadata.created !== null ||
      metadata.modified !== null);

  return {
    file,
    rejected,
    extracted,
    text,
    metadata: hasMetadata
      ? {
          company: metadata.company,
          author: metadata.author,
          lastModifiedBy: metadata.lastModifiedBy,
          created: metadata.created,
          modified: metadata.modified,
        }
      : null,
    nameTokens: tokenize(`${file.path} ${file.name}`),
    parsedName: parseFileName(file.name, file.extension),
  };
}

/** Deterministic file order: position, then id as tie-break. */
function sortedFiles(input: PackageAnalysisInput): PackageAnalysisInput["files"] {
  return [...input.files].sort((a, b) =>
    a.position !== b.position
      ? a.position - b.position
      : a.id.localeCompare(b.id),
  );
}

/**
 * Observed package-level limitations while normalizing: unextractable
 * files and extraction notes (caps, parse failures) already recorded by
 * the caller. Never a silent drop.
 */
function observedLimitations(
  input: PackageAnalysisInput,
  views: readonly PackageFileView[],
): string[] {
  const limitations: string[] = [];

  const seen = new Set<string>();
  for (const entry of input.extracted) {
    if (seen.has(entry.fileId)) {
      limitations.push(
        `file ${entry.fileId} has more than one extraction entry; only the first is used`,
      );
    }
    seen.add(entry.fileId);
  }

  for (const view of views) {
    if (view.rejected) continue;
    if (!view.extracted) {
      limitations.push(
        `file "${view.file.name}" has no extraction entry; package checks could not read it`,
      );
      continue;
    }
    if (!view.extracted.extractable) {
      const why =
        view.extracted.limitations.length > 0
          ? view.extracted.limitations.join("; ")
          : "no extractable text";
      limitations.push(
        `file "${view.file.name}" was not extractable for package analysis: ${why}`,
      );
      continue;
    }
    for (const note of view.extracted.limitations) {
      if (note.length > 0) {
        limitations.push(`file "${view.file.name}": ${note}`);
      }
    }
  }

  return [...new Set(limitations)];
}

/* ------------------------------------------------------------------ */
/* Coverage computation                                                */
/* ------------------------------------------------------------------ */

function resultFor(
  declaration: PackageCheckDeclaration,
  outcome: PackageRuleOutcome,
  filesConsidered: number,
  filesExcluded: number,
): PackageCheckResult {
  return {
    checkId: declaration.id,
    label: declaration.label,
    group: declaration.group,
    status: outcome.status,
    findingRules: outcome.findings.length > 0 ? [declaration.id] : [],
    detail: outcome.detail,
    filesConsidered,
    filesExcluded,
  };
}

/* ------------------------------------------------------------------ */
/* Engine options                                                      */
/* ------------------------------------------------------------------ */

export interface AnalyzePackageOptions {
  /**
   * Rules to evaluate. Defaults to the full catalog (`PACKAGE_RULE_LIST`).
   * Injectable so tests can pin engine behavior without the catalog.
   */
  rules?: readonly PackageRule[];
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

/**
 * Run deterministic package analysis over one settled (or settling) scan
 * input. Never throws on rule errors: a failing rule becomes a FAILED
 * check with the error recorded in `detail` and a package-level
 * limitation, so the caller can persist an honest, complete record.
 */
export function analyzePackage(
  rawInput: PackageAnalysisInputRaw,
  options: AnalyzePackageOptions = {},
): PackageAnalysisResult {
  const input = parsePackageAnalysisInput(rawInput);
  const rules = options.rules ?? PACKAGE_RULE_LIST;

  // Rules keyed by check id; a duplicate or undeclared rule is a
  // programming error and must fail loudly at analysis time.
  const ruleById = new Map<string, PackageRule>();
  for (const rule of rules) {
    const declared = PACKAGE_CHECKS.some(
      (check) => check.id === rule.declaration.id,
    );
    if (!declared) {
      throw new Error(
        `rule ${rule.declaration.id} has no matching declaration in PACKAGE_CHECKS`,
      );
    }
    if (ruleById.has(rule.declaration.id)) {
      throw new Error(`rule ${rule.declaration.id} is registered twice`);
    }
    ruleById.set(rule.declaration.id, rule);
  }

  const limits: PackageLimits = {
    ...DEFAULT_PACKAGE_LIMITS,
    ...input.limits,
  };

  /** Aggregate character budget, spent in deterministic file order. */
  const textBudget = { remaining: limits.maxTextCharsTotal, notes: [] as string[] };

  const files = sortedFiles(input).map((file) =>
    buildFileView(input, file, limits, textBudget),
  );
  const views: readonly PackageFileView[] = files;
  const limitations = [...observedLimitations(input, views), ...textBudget.notes];

  const requirements: PackageRequirement[] = input.requirements.map((req) => ({
    ...req,
  }));

  const ctx: PackageRuleContext = {
    delivery: input.delivery,
    requirements,
    files: views,
    limits,
    observedLimitations: limitations,
  };

  const findings: FindingInput[] = [];
  const checks: PackageCheckResult[] = [];
  const rulesApplied: string[] = [];
  const engineLimitations: string[] = [...limitations];

  for (const declaration of PACKAGE_CHECKS) {
    const rule = ruleById.get(declaration.id);
    let outcome: PackageRuleOutcome;

    if (!rule) {
      // Declared but not implemented: coverage reports UNSUPPORTED with the
      // reason, never a silent pass.
      outcome = {
        status: CheckStatus.Unsupported,
        findings: [],
        detail: `check ${declaration.id} is declared but has no implemented rule yet`,
        limitations: [],
      };
    } else {
      try {
        outcome = rule.evaluate(ctx);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        outcome = {
          status: CheckStatus.Failed,
          findings: [],
          detail: `rule ${declaration.id} failed to evaluate: ${message}`,
          limitations: [`package rule ${declaration.id} failed: ${message}`],
        };
      }
    }

    // Enforce package invariants on every finding this rule produced.
    const validFindings: FindingInput[] = [];
    for (const finding of outcome.findings) {
      try {
        assertPackageFinding(finding);
        validFindings.push(finding);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        engineLimitations.push(
          `finding from ${declaration.id} was rejected by package invariants: ${message}`,
        );
      }
    }

    // Per-rule finding cap: excess becomes a limitation, never a silent drop.
    if (
      rule &&
      validFindings.length > limits.maxFindingsPerRule
    ) {
      const excess = validFindings.length - limits.maxFindingsPerRule;
      validFindings.length = limits.maxFindingsPerRule;
      engineLimitations.push(
        `rule ${declaration.id} produced ${excess} additional finding(s) beyond the ${limits.maxFindingsPerRule}-finding cap; they were not recorded`,
      );
    }

    findings.push(...validFindings);
    for (const limitation of outcome.limitations) {
      engineLimitations.push(limitation);
    }

    const filesConsidered = countConsidered(declaration, views);
    const filesExcluded = views.filter(
      (view) => !view.rejected && !isConsidered(declaration, view),
    ).length;

    checks.push(
      resultFor(declaration, outcome, filesConsidered, filesExcluded),
    );
    if (
      outcome.status === CheckStatus.Passed ||
      outcome.status === CheckStatus.Findings
    ) {
      rulesApplied.push(declaration.id);
    }
  }

  findings.sort(compareFindings);

  const complete = checks.every(
    (check) =>
      check.status === CheckStatus.Passed ||
      check.status === CheckStatus.Findings,
  );

  return {
    runId: input.runId,
    deliveryId: input.delivery.id,
    findings,
    checks,
    rulesApplied,
    limitations: [...new Set(engineLimitations)],
    complete,
  };
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Whether a check had at least one of its declared inputs for this file.
 *
 * "Considered" means the check could examine the file at all — not that it
 * found text in it. A check that reads names or hashes can examine every
 * file; a text-only check cannot examine an un-extractable one. Per-check
 * details and limitations carry anything a considered check still could not
 * assess.
 */
function isConsidered(
  declaration: PackageCheckDeclaration,
  view: PackageFileView,
): boolean {
  if (view.rejected) return false;
  const inputs = declaration.inputs;
  if (
    inputs.includes("file_names" as PackageCheckInputs) ||
    inputs.includes("file_hashes" as PackageCheckInputs)
  ) {
    return true;
  }
  const usableText =
    inputs.includes("extracted_text" as PackageCheckInputs) && view.text !== null;
  const usableMetadata =
    inputs.includes("document_metadata" as PackageCheckInputs) &&
    view.metadata !== null;
  return usableText || usableMetadata;
}

function countConsidered(
  declaration: PackageCheckDeclaration,
  views: readonly PackageFileView[],
): number {
  return views.filter(
    (view) => !view.rejected && isConsidered(declaration, view),
  ).length;
}

/** Deterministic finding order: declaration index, then first evidence file. */
function compareFindings(a: FindingInput, b: FindingInput): number {
  const aIndex = PACKAGE_CHECKS.findIndex((check) => check.id === a.ruleId);
  const bIndex = PACKAGE_CHECKS.findIndex((check) => check.id === b.ruleId);
  if (aIndex !== bIndex) return aIndex - bIndex;
  const aFirst = a.evidence[0]?.fileId ?? "";
  const bFirst = b.evidence[0]?.fileId ?? "";
  return aFirst.localeCompare(bFirst);
}
