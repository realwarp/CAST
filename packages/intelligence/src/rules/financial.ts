/**
 * Financial consistency — `package.financial.*`.
 *
 * Only labeled money is read ("Total:", "Grand total:", "Amount due:"), and
 * every amount must carry a currency (symbol or ISO code) to be considered
 * at all. Numbers without a currency are not money, and are never mined.
 *
 * The two rules partition the problem instead of double-reporting it:
 *   - `total_conflict`   — different amounts **in the same currency**;
 *   - `currency_mismatch` — more than one currency among labeled totals.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import { collectMentions, groupMentions } from "../labels.js";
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

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  INR: "₹",
  KRW: "₩",
  BRL: "R$",
};

function formatAmount(mentionKey: string): string {
  const [currency = "", cents = "0"] = mentionKey.split(":");
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const amount = Number(cents) / 100;
  return `${symbol}${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function currencyOf(key: string): string {
  return key.split(":")[0] ?? key;
}

/* ------------------------------------------------------------------ */
/* package.financial.total_conflict                                    */
/* ------------------------------------------------------------------ */

const totalConflict: PackageRule = {
  declaration: declarationFor(PackageRuleId.FinancialTotalConflict),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "total");

    if (groups.length < 2) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          groups.length === 0
            ? "no labeled total amount with a readable currency was found in any file"
            : "only one labeled total was found, so there is nothing to conflict",
        limitations,
      };
    }

    // Only amounts sharing a currency can contradict each other on value.
    const byCommodity = new Map<string, Map<number, MentionGroup>>();
    for (const group of groups) {
      const currency = currencyOf(group.key);
      const cents = Number(group.key.split(":")[1] ?? "0");
      const sameCurrency = byCommodity.get(currency) ?? new Map<number, MentionGroup>();
      if (!sameCurrency.has(cents)) sameCurrency.set(cents, group);
      byCommodity.set(currency, sameCurrency);
    }

    const conflicting: MentionGroup[] = [];
    for (const [, amounts] of [...byCommodity.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      if (amounts.size < 2) continue;
      for (const [, group] of [...amounts.entries()].sort(([a], [b]) => a - b)) {
        conflicting.push(group);
      }
    }

    if (conflicting.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `labeled totals agree within their currency (${groups.map((group) => formatAmount(group.key)).join(", ")})`,
        limitations,
      };
    }

    const { evidence, dropped } = conflictEvidence(conflicting, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further total amount(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.FinancialTotalConflict,
          category: FindingCategory.Consistency,
          severity: Severity.Medium,
          confidence: 0.8,
          title: "Total amounts conflict across files",
          explanation: `Labeled totals in this delivery disagree: ${describeGroupFiles(conflicting, fileNames(ctx))}. CAST does not know which figure is correct.`,
          evidence,
          recommendedAction:
            "Confirm the authoritative figure and correct or withdraw the file that states another total.",
          limitation:
            "Labeled totals with an explicit currency only; unlabeled numbers (dates, quantities, line items) are never treated as money.",
        }),
      ],
      detail: `${conflicting.length} conflicting labeled total(s) across ${filesInGroups(conflicting).length} file(s)`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.financial.currency_mismatch                                 */
/* ------------------------------------------------------------------ */

const currencyMismatch: PackageRule = {
  declaration: declarationFor(PackageRuleId.FinancialCurrencyMismatch),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const { mentions, limitations } = collectMentions(consideredFiles(ctx));
    const groups = groupMentions(mentions, "total");

    const byCurrency = new Map<string, MentionGroup>();
    for (const group of groups) {
      const currency = currencyOf(group.key);
      if (!byCurrency.has(currency)) byCurrency.set(currency, group);
    }

    if (groups.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: "no labeled total amount with an explicit currency was found in any file",
        limitations,
      };
    }

    if (byCurrency.size < 2) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `every labeled total uses one currency (${[...byCurrency.keys()][0]}, ${groups.length} amount(s))`,
        limitations,
      };
    }

    const distinct = [...byCurrency.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, group]) => group);

    const { evidence, dropped } = conflictEvidence(distinct, ctx.limits);
    if (dropped > 0) {
      limitations.push(
        `${dropped} further currency value(s) not cited because of the evidence cap`,
      );
    }

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.FinancialCurrencyMismatch,
          category: FindingCategory.Consistency,
          severity: Severity.Low,
          confidence: 0.8,
          title: "Labeled amounts use different currencies",
          explanation: `Labeled totals in this delivery are stated in ${byCurrency.size} currencies: ${describeGroupFiles(distinct, fileNames(ctx))}.`,
          evidence,
          recommendedAction:
            "Confirm the intended currency (or add an explicit conversion note) and correct the file that uses another one.",
          limitation:
            "Currency symbols map to their most common ISO code ($ → USD); a symbol used for another dollar currency is not distinguishable here.",
        }),
      ],
      detail: `${byCurrency.size} distinct currencies among labeled totals`,
      limitations,
    };
  },
};

export const FINANCIAL_RULES: readonly PackageRule[] = [
  totalConflict,
  currencyMismatch,
];
