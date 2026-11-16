/**
 * Package anomalies — `package.anomaly.*`.
 *
 * Purely informational signals about the *shape* of the package. Nothing
 * here claims a file is wrong, and nothing here touches security: the
 * per-file inspectors own format risk and the hard-block rules stay exactly
 * where they are. These findings exist so an operator can see "this delivery
 * contains something nobody has accounted for" without CAST manufacturing a
 * critical finding out of it.
 *
 * Two rules, both low severity:
 *   - `unmapped_file`    — requirements exist and a file maps to none;
 *   - `unexpected_type`  — a format outside the expected document set.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import { tokenSet, tokenize } from "../tokens.js";
import {
  PackageRuleId,
  declarationFor,
  makePackageFinding,
  type PackageFileView,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "../types.js";

/** Formats a document delivery is expected to contain. */
const EXPECTED_EXTENSIONS = new Set([
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf", "odt", "ods",
  "odp", "csv", "txt", "md",
  "svg", "png", "jpg", "jpeg", "gif", "webp", "tif", "tiff", "bmp", "eps",
  "psd", "ai", "indd", "sketch", "fig",
  "mp4", "mov", "wav", "mp3",
]);

/** Name-token recall needed before a file counts as "probably mapped". */
const SUGGESTION_SCORE = 0.5;

function consideredFiles(ctx: PackageRuleContext): PackageFileView[] {
  return ctx.files.filter((view) => !view.rejected);
}

/* ------------------------------------------------------------------ */
/* package.anomaly.unmapped_file                                       */
/* ------------------------------------------------------------------ */

const unmappedFile: PackageRule = {
  declaration: declarationFor(PackageRuleId.AnomalyUnmappedFile),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    if (ctx.requirements.length === 0) {
      return {
        status: CheckStatus.Skipped,
        findings: [],
        detail:
          "no requirements are recorded on this delivery, so there is nothing to map files against",
        limitations: [
          "unmapped-file check was skipped: the delivery has no requirements",
        ],
      };
    }

    const confirmed = new Set<string>();
    for (const requirement of ctx.requirements) {
      for (const fileId of requirement.matchedFileIds) confirmed.add(fileId);
    }

    // Name-level suggestions mirror @cast/core's requirement matcher: recall
    // of requirement tokens in the file's path/name.
    const requirementTokens = ctx.requirements.map((requirement) => ({
      id: requirement.id,
      tokens: tokenize(`${requirement.label} ${requirement.description}`),
    }));

    const findings: FindingInput[] = [];
    for (const view of consideredFiles(ctx)) {
      if (confirmed.has(view.file.id)) continue;

      const fileTokens = new Set(view.nameTokens);
      const suggested = requirementTokens.some((requirement) => {
        if (requirement.tokens.length === 0) return false;
        const matched = requirement.tokens.filter((token) => fileTokens.has(token));
        return matched.length / requirement.tokens.length >= SUGGESTION_SCORE;
      });
      if (suggested) continue;

      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.AnomalyUnmappedFile,
          category: FindingCategory.Scope,
          severity: Severity.Low,
          confidence: 0.6,
          title: "Unmapped file",
          explanation: `"${view.file.name}" is not mapped to any of the ${ctx.requirements.length} recorded requirement(s), and its name does not suggest one. This is not a claim that the file is wrong — it means nothing in the delivery record accounts for it.`,
          evidence: [
            {
              fileId: view.file.id,
              locator: "file name",
              excerpt: view.file.name,
            },
          ],
          recommendedAction:
            "Map the file to the requirement it satisfies, or confirm it does not belong in this delivery.",
          limitation:
            "Mapping is by operator-confirmed matches and filename suggestions only; a file that belongs but was never mapped is reported for review, not as a failure.",
        }),
      );
    }

    const uncapped = findings;
    const capped = findings.slice(0, ctx.limits.maxFindingsPerRule);
    return {
      status: capped.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings: capped,
      detail: `${consideredFiles(ctx).length} file(s) checked against ${ctx.requirements.length} requirement(s); ${capped.length} mapped to none`,
      limitations:
        uncapped.length > capped.length
          ? [
              `${uncapped.length - capped.length} further unmapped file(s) not recorded because of the per-rule finding cap`,
            ]
          : [],
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.anomaly.unexpected_type                                     */
/* ------------------------------------------------------------------ */

const unexpectedType: PackageRule = {
  declaration: declarationFor(PackageRuleId.AnomalyUnexpectedType),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const findings: FindingInput[] = [];
    const limitations: string[] = [];

    for (const view of consideredFiles(ctx)) {
      const extension = view.file.extension?.toLowerCase() ?? null;
      if (extension !== null && EXPECTED_EXTENSIONS.has(extension)) continue;

      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.AnomalyUnexpectedType,
          category: FindingCategory.Anomaly,
          severity: Severity.Low,
          confidence: 0.7,
          title: "Unusual file type",
          explanation:
            extension === null
              ? `"${view.file.name}" has no file extension, so its type cannot be told from its name. Scope requires review by the operator.`
              : `"${view.file.name}" uses the extension ".${extension}", which is outside the document and creative-asset formats this delivery is expected to contain. Scope requires review by the operator.`,
          evidence: [
            {
              fileId: view.file.id,
              locator: "file name",
              excerpt: view.file.name,
            },
          ],
          recommendedAction:
            "Confirm this file type is expected in the delivery; remove it if it is not.",
          limitation:
            "Extension allowlist only; whether the file is actually dangerous is the per-file inspectors' question, and this rule never blocks a release.",
        }),
      );
    }

    const capped = findings.slice(0, ctx.limits.maxFindingsPerRule);
    if (findings.length > capped.length) {
      limitations.push(
        `${findings.length - capped.length} further unusual file type(s) not recorded because of the per-rule finding cap`,
      );
    }
    if (findings.some((finding) => finding.explanation.includes("no file extension"))) {
      limitations.push(
        "files without an extension were reported as unusual; CAST does not guess their type from content here",
      );
    }

    return {
      status: capped.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings: capped,
      detail: `${consideredFiles(ctx).length} file(s) checked against the expected document format set; ${capped.length} outside it`,
      limitations,
    };
  },
};

export const ANOMALY_RULES: readonly PackageRule[] = [
  unmappedFile,
  unexpectedType,
];
