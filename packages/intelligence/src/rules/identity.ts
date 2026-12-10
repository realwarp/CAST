/**
 * Identity consistency — `package.identity.*`.
 *
 * Compares only *labeled* statements: the document-properties company field,
 * "Client:", "Prepared for:", "Addressed to:" and "Project:". Free prose is
 * never attributed to a client or project, and a file that never names a
 * client is not evidence of disagreement.
 *
 * Legal suffixes and address tails are normalized (`Northwind Traders Ltd.`
 * = `northwind traders`), but nothing else: "Northwind" and "Contoso" are
 * always a conflict, never a near-match.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import {
  canonicalOrgKey,
  collectMentions,
  groupMentions,
  type LabelMention,
} from "../labels.js";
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
  describeGroups,
  filesInGroups,
  type MentionGroup,
} from "./shared.js";

/** Non-rejected files only: a rejected duplicate is evidence, not a party. */
function consideredFiles(ctx: PackageRuleContext): PackageFileView[] {
  return ctx.files.filter((view) => !view.rejected);
}

function fileNames(ctx: PackageRuleContext): Map<string, string> {
  return new Map(ctx.files.map((view) => [view.file.id, view.file.name]));
}

/**
 * Company property is weak evidence: it counts only when it contradicts an
 * explicit labelled client in ANOTHER file. Property vs property never counts.
 */
function usableClientMentions(mentions: readonly LabelMention[]): LabelMention[] {
  const strong = mentions.filter((m) => m.field === "client" && !m.weak);
  return mentions.filter(
    (m) =>
      !m.weak ||
      strong.some((s) => s.fileId !== m.fileId && s.key !== m.key),
  );
}

/**
 * Resolve conflicts where the *same* field carries different values in
 * different files. Returns the groups that disagree, or an empty list.
 */
function conflictingGroups(mentions: readonly LabelMention[]): MentionGroup[] {
  const groups = groupMentions(usableClientMentions(mentions), "client");
  return groups.length > 1 && filesInGroups(groups).length > 1 ? groups : [];
}

/* ------------------------------------------------------------------ */
/* package.identity.client_conflict                                    */
/* ------------------------------------------------------------------ */

const clientConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.IdentityClientConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = conflictingGroups(mentions);

    if (groups.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          mentions.length === 0
            ? "no labeled client or company statement was found in any file"
            : `labeled client statements agree (${describeGroups(groupMentions(mentions, "client"))})`,
        limitations,
      };
    }

    const { evidence, dropped } = conflictEvidence(groups, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further conflicting client value(s) not cited because of the evidence cap`,
      );
    }

    const finding: FindingInput = makePackageFinding({
      ruleId: PackageRuleId.IdentityClientConflict,
      category: FindingCategory.Consistency,
      severity: Severity.High,
      confidence: 0.85,
      title: "Client names conflict across files",
      explanation: `Files in this delivery name different clients: ${describeGroupFiles(groups, fileNames(ctx))}. A delivery addressed to two clients is a package-level inconsistency, not a per-file defect.`,
      evidence,
      recommendedAction:
        "Confirm which client this delivery is for, then remove or correct the file that names the other client.",
      limitation:
        "Only labeled client/company statements are compared; an unlabeled client name in prose is never attributed.",
    });

    return {
      status: CheckStatus.Findings,
      findings: [finding],
      detail: `${groups.length} distinct labeled client value(s) across ${filesInGroups(groups).length} file(s)`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.identity.recipient_mismatch                                 */
/* ------------------------------------------------------------------ */

const recipientMismatch: PackageRule = {
  declaration: declarationFor(PackageRuleId.IdentityRecipientMismatch),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const declared = ctx.delivery.recipient.trim();
    const declaredKey = canonicalOrgKey(declared);

    if (declaredKey.length === 0) {
      return {
        status: CheckStatus.Skipped,
        findings: [],
        detail:
          "the delivery has no declared recipient, so observed client statements cannot be compared to one",
        limitations: [
          "recipient consistency was not checked because the delivery record has no recipient",
        ],
      };
    }

    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    // Company property is weak evidence: never a source for recipient mismatch.
    const groups = groupMentions(
      mentions.filter((m) => !m.weak),
      "client",
    );

    if (groups.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `no file states a labeled client, so none contradicts the declared recipient "${declared}"`,
        limitations,
      };
    }

    const mismatched = groups.filter((group) => group.key !== declaredKey);
    if (mismatched.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `every labeled client statement matches the declared recipient "${declared}"`,
        limitations,
      };
    }

    const { evidence, dropped } = conflictEvidence(mismatched, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further mismatching value(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.IdentityRecipientMismatch,
          category: FindingCategory.Consistency,
          severity: Severity.Medium,
          confidence: 0.8,
          title: "Files name a different client than the declared recipient",
          explanation: `The delivery is addressed to "${declared}", but ${describeGroupFiles(mismatched, fileNames(ctx))} name something else. This compares an operator fact (the delivery recipient) with what the files say; it does not decide which is correct.`,
          evidence,
          recommendedAction:
            "Confirm the intended recipient; correct the delivery record or the file that names someone else.",
          limitation:
            "Absence of a labeled client statement is not a mismatch; only stated clients are compared.",
        }),
      ],
      detail: `${mismatched.length} labeled client value(s) differ from the declared recipient "${declared}"`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.identity.project_conflict                                   */
/* ------------------------------------------------------------------ */

const projectConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.IdentityProjectConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "project");
    const conflicting =
      groups.length > 1 && filesInGroups(groups).length > 1 ? groups : [];

    if (conflicting.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          groups.length === 0
            ? "no labeled project statement was found in any file"
            : `labeled project statements agree (${describeGroups(groups)})`,
        limitations,
      };
    }

    const { evidence, dropped } = conflictEvidence(conflicting, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further conflicting project value(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.IdentityProjectConflict,
          category: FindingCategory.Consistency,
          severity: Severity.Medium,
          confidence: 0.8,
          title: "Project names conflict across files",
          explanation: `Files in this delivery name different projects: ${describeGroupFiles(conflicting, fileNames(ctx))}.`,
          evidence,
          recommendedAction:
            "Confirm the project this delivery belongs to and correct the file that names another one.",
          limitation:
            "Labeled project statements only; a project inferred from prose is never compared.",
        }),
      ],
      detail: `${conflicting.length} distinct labeled project value(s) across ${filesInGroups(conflicting).length} file(s)`,
      limitations,
    };
  },
};

export const IDENTITY_RULES: readonly PackageRule[] = [
  clientConflict,
  recipientMismatch,
  projectConflict,
];
