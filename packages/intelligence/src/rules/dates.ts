/**
 * Date consistency — `package.dates.*`.
 *
 * Two different questions, deliberately kept apart:
 *
 * 1. **Deadline conflict.** Explicitly labeled dates ("Deadline:", "Due
 *    date:", "Delivery date:") normalize to different calendar days. Only
 *    unambiguous formats are read; `03/04/2026` produces a recorded
 *    limitation instead of a guess.
 * 2. **Metadata conflict.** A file whose name claims to be the final
 *    version has a modification timestamp *earlier* than the draft it claims
 *    to supersede. Wording stays hedged: "metadata dates are inconsistent
 *    with the stated revision order" — timestamps lie (copies, exports,
 *    time zones), so this is low severity and always for review.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import { collectMentions, groupMentions, parseTimestamp } from "../labels.js";
import { groupByBaseKey, isDraftNamed, isFinalNamed } from "../names.js";
import {
  PackageRuleId,
  declarationFor,
  makePackageFinding,
  type PackageFileView,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "../types.js";
import {
  conflictEvidence,
  describeGroupFiles,
  filesInGroups,
  type MentionGroup,
} from "./shared.js";

function consideredFiles(ctx: PackageRuleContext): PackageFileView[] {
  return ctx.files.filter((view) => !view.rejected);
}

function fileNames(ctx: PackageRuleContext): Map<string, string> {
  return new Map(ctx.files.map((view) => [view.file.id, view.file.name]));
}

function shortTimestamp(millis: number): string {
  return new Date(millis).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* package.dates.deadline_conflict                                     */
/* ------------------------------------------------------------------ */

const deadlineConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.DatesDeadlineConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "deadline");
    const conflicting: MentionGroup[] =
      groups.length > 1 && filesInGroups(groups).length > 1 ? groups : [];

    if (conflicting.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          groups.length === 0
            ? "no labeled deadline date was found in any file"
            : `labeled deadlines agree (${groups.map((group) => group.mentions[0]?.value).join(", ")})`,
        limitations,
      };
    }

    const { evidence, dropped } = conflictEvidence(conflicting, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further conflicting deadline value(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.DatesDeadlineConflict,
          category: FindingCategory.Consistency,
          severity: Severity.Medium,
          confidence: 0.8,
          title: "Deadlines conflict across files",
          explanation: `Labeled deadlines in this delivery disagree: ${describeGroupFiles(conflicting, fileNames(ctx))}.`,
          evidence,
          recommendedAction:
            "Confirm the real deadline and correct the file that states the other date.",
          limitation:
            "Explicit label + date pairs only; ambiguous numeric dates (day/month order) are reported as a limitation and never compared.",
        }),
      ],
      detail: `${conflicting.length} distinct labeled deadline(s) across ${filesInGroups(conflicting).length} file(s)`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.dates.metadata_conflict                                     */
/* ------------------------------------------------------------------ */

const metadataConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.DatesMetadataConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const files = consideredFiles(ctx).filter((view) => view.metadata !== null);
    if (files.length === 0) {
      return {
        status: CheckStatus.Unsupported,
        findings: [],
        detail:
          "no file exposed document metadata in a readable format, so metadata dates could not be compared",
        limitations: [
          "revision-order metadata check was not possible: no file exposed metadata timestamps",
        ],
      };
    }

    const limitations: string[] = [];
    const findings: FindingInput[] = [];

    for (const group of groupByBaseKey(files)) {
      if (group.items.length < 2) continue;
      const finals = group.items.filter((view) => isFinalNamed(view.parsedName));
      const drafts = group.items.filter((view) => isDraftNamed(view.parsedName));
      if (finals.length === 0 || drafts.length === 0) continue;

      for (const final of finals) {
        const finalModified = parseTimestamp(final.metadata?.modified ?? null);
        if (finalModified === null) {
          if (final.metadata?.modified) {
            limitations.push(
              `file "${final.file.name}": modification timestamp "${final.metadata.modified}" is not readable, so revision order was not compared`,
            );
          }
          continue;
        }

        for (const draft of drafts) {
          const draftModified = parseTimestamp(draft.metadata?.modified ?? null);
          if (draftModified === null) continue;
          if (finalModified >= draftModified) continue;

          findings.push(
            makePackageFinding({
              ruleId: PackageRuleId.DatesMetadataConflict,
              category: FindingCategory.Consistency,
              severity: Severity.Low,
              confidence: 0.6,
              title:
                "Metadata dates are inconsistent with the stated revision order",
              explanation: `"${final.file.name}" claims to be the final version but was last modified ${shortTimestamp(finalModified)} — before the draft "${draft.file.name}" (${shortTimestamp(draftModified)}) it is supposed to supersede. Timestamps can be rewritten by exports and copies, so this is a question, not a verdict.`,
              evidence: [
                {
                  fileId: final.file.id,
                  locator: "document properties (modified)",
                  excerpt: `modified ${final.metadata?.modified} (final by name)`,
                },
                {
                  fileId: draft.file.id,
                  locator: "document properties (modified)",
                  excerpt: `modified ${draft.metadata?.modified} (draft by name)`,
                },
              ],
              recommendedAction:
                "Confirm which file is actually the latest revision; do not rely on the modification timestamps alone.",
              limitation:
                "Depends on metadata timestamps that exports and copies can rewrite; compared only within one filename base.",
            }),
          );
        }
      }
    }

    const capped = findings.slice(0, ctx.limits.maxFindingsPerRule);
    if (findings.length > capped.length) {
      limitations.push(
        `${findings.length - capped.length} further metadata/revision conflict(s) not recorded because of the per-rule finding cap`,
      );
    }

    return {
      status: capped.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings: capped,
      detail:
        capped.length > 0
          ? `${capped.length} file(s) whose metadata dates contradict their stated revision order`
          : `compared metadata timestamps for ${files.length} file(s); no contradiction with the stated revision order`,
      limitations,
    };
  },
};

export const DATES_RULES: readonly PackageRule[] = [
  deadlineConflict,
  metadataConflict,
];
