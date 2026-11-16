/**
 * Contact consistency — `package.contacts.*`.
 *
 * Contact details are the noisiest thing in a document package: a proposal
 * legitimately lists a designer, an account manager and a support line. So
 * these rules only report what is hard to explain away:
 *
 *   - **email**: files whose labeled contact address belongs to *different
 *     domains*. Two people at one company is normal; two companies is not.
 *   - **phone**: labeled numbers whose comparable part (last eight digits)
 *     differs — the same switchboard written four ways is one number.
 *
 * Both are low severity, both cite the exact line, both are questions.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import {
  collectMentions,
  emailDomain,
  groupMentions,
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
  filesInGroups,
} from "./shared.js";

function consideredFiles(ctx: PackageRuleContext): PackageFileView[] {
  return ctx.files.filter((view) => !view.rejected);
}

function fileNames(ctx: PackageRuleContext): Map<string, string> {
  return new Map(ctx.files.map((view) => [view.file.id, view.file.name]));
}

/** Stable key for a phone number: the last 8 digits, leading zeros ignored. */
function phoneKey(mentionKey: string): string {
  const digits = mentionKey.replace(/\D/g, "").replace(/^0+/, "");
  return digits.slice(-8);
}

/* ------------------------------------------------------------------ */
/* package.contacts.email_conflict                                     */
/* ------------------------------------------------------------------ */

const emailConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.ContactsEmailConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "email");

    if (groups.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: "no labeled contact email address was found in any file",
        limitations,
      };
    }

    // Compare by domain: different people at one company are not a conflict.
    const byDomain = new Map<string, typeof groups>();
    for (const group of groups) {
      const domain = emailDomain(group.key);
      const existing = byDomain.get(domain);
      if (existing) existing.push(group);
      else byDomain.set(domain, [group]);
    }

    if (byDomain.size < 2) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `all labeled contact emails share the domain "${[...byDomain.keys()][0]}" (${groups.length} address(es))`,
        limitations,
      };
    }

    const domainGroups = [...byDomain.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, sameDomain]) => sameDomain[0]!);

    const { evidence, dropped } = conflictEvidence(domainGroups, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further contact domain(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.ContactsEmailConflict,
          category: FindingCategory.Consistency,
          severity: Severity.Low,
          confidence: 0.7,
          title: "Contact email addresses point at different organizations",
          explanation: `Labeled contact addresses in this delivery come from ${byDomain.size} different domains: ${describeGroupFiles(domainGroups, fileNames(ctx))}. One package normally speaks for one organization.`,
          evidence,
          recommendedAction:
            "Confirm the correct contact and update the file that carries an outdated address.",
          limitation:
            "Domain-level comparison only: several people at the same company are never reported.",
        }),
      ],
      detail: `${byDomain.size} distinct contact domain(s) across ${filesInGroups(domainGroups).length} file(s)`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.contacts.phone_conflict                                     */
/* ------------------------------------------------------------------ */

const phoneConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.ContactsPhoneConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "phone");

    if (groups.length < 2) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          groups.length === 0
            ? "no labeled phone number was found in any file"
            : "only one labeled phone number was found, so there is nothing to conflict",
        limitations,
      };
    }

    // Fold the same number written with different spacing/punctuation.
    const byComparable = new Map<string, (typeof groups)[number]>();
    for (const group of groups) {
      const key = phoneKey(group.key);
      if (!byComparable.has(key)) byComparable.set(key, group);
    }

    if (byComparable.size < 2) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `all labeled phone numbers resolve to one number (${groups.length} spelling(s))`,
        limitations,
      };
    }

    const distinct = [...byComparable.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, group]) => group);

    const { evidence, dropped } = conflictEvidence(distinct, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further phone number(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.ContactsPhoneConflict,
          category: FindingCategory.Consistency,
          severity: Severity.Low,
          confidence: 0.65,
          title: "Phone numbers conflict across files",
          explanation: `Labeled phone numbers in this delivery disagree: ${describeGroupFiles(distinct, fileNames(ctx))}.`,
          evidence,
          recommendedAction:
            "Confirm which number is current and update the file that carries the other one.",
          limitation:
            "Numbers are compared on their last eight digits; national and international forms of one number are treated as equal.",
        }),
      ],
      detail: `${distinct.length} distinct labeled phone number(s) across ${filesInGroups(distinct).length} file(s)`,
      limitations,
    };
  },
};

export const CONTACT_RULES: readonly PackageRule[] = [
  emailConflict,
  phoneConflict,
];
