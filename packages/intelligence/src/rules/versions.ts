/**
 * Version intelligence — `package.version.*`.
 *
 * The only question these rules answer is whether the package contains
 * *competing claims about which file is the deliverable*. They read
 * filenames and nothing else, and they never pick a winner: the finding says
 * "multiple potential final versions detected" and the operator decides.
 *
 * Detection is intentionally narrow:
 *   - files are grouped by the parsed base of their name (`parseFileName`);
 *   - a group with two or more final-marked files → competing finals;
 *   - a group with one final and at least one draft → draft alongside final;
 *   - a group that already has competing finals does not additionally report
 *     the draft, so one base produces at most one version finding per run.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import { capEvidence, nameEvidence } from "../evidence.js";
import { isDraftNamed, isFinalNamed } from "../names.js";
import {
  PackageRuleId,
  declarationFor,
  makePackageFinding,
  type PackageFileView,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "../types.js";

interface NameGroup {
  baseKey: string;
  files: PackageFileView[];
}

/** Group non-rejected files by normalized name base, in deterministic order. */
function groupByBase(files: readonly PackageFileView[]): NameGroup[] {
  const groups = new Map<string, PackageFileView[]>();
  for (const view of files) {
    if (view.rejected) continue;
    const key = view.parsedName.baseKey;
    if (key === null) continue;
    const existing = groups.get(key);
    if (existing) existing.push(view);
    else groups.set(key, [view]);
  }
  return [...groups.entries()]
    .map(([baseKey, groupFiles]) => ({ baseKey, files: groupFiles }))
    .sort((a, b) => a.baseKey.localeCompare(b.baseKey));
}

function namesOf(views: readonly PackageFileView[]): string {
  return views.map((view) => `"${view.file.name}"`).join(" and ");
}

/* ------------------------------------------------------------------ */
/* package.version.competing_finals                                    */
/* ------------------------------------------------------------------ */

const competingFinals: PackageRule = {
  declaration: declarationFor(PackageRuleId.VersionCompetingFinals),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const findings: FindingInput[] = [];
    const limitations: string[] = [];
    const groups = groupByBase(ctx.files);
    const grouped = groups.filter((group) => group.files.length > 1);

    for (const group of grouped) {
      const finals = group.files.filter((view) => isFinalNamed(view.parsedName));
      if (finals.length < 2) continue;

      const capped = capEvidence(
        finals.map((view) => nameEvidence(view.file.id, view.file.name)),
        ctx.limits,
      );
      if (capped.dropped > 0) {
        limitations.push(
          `competing finals for base "${group.baseKey}": ${capped.dropped} further file(s) not cited because of the evidence cap`,
        );
      }

      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.VersionCompetingFinals,
          category: FindingCategory.Version,
          severity: Severity.Medium,
          confidence: 0.7,
          title: "Multiple potential final versions detected",
          explanation: `${finals.length} files claim to be the final version of the same deliverable (base name "${group.baseKey}"): ${namesOf(finals)}. CAST has not chosen between them.`,
          evidence: capped.evidence,
          recommendedAction:
            "Confirm which file is the delivered final version, then remove or rename the other candidates.",
          limitation:
            "Grouped by filename base and final markers only; content was not compared to decide which file is newer.",
        }),
      );
    }

    return {
      status:
        findings.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings,
      detail:
        grouped.length === 0
          ? `no filename base is shared by more than one file (${ctx.files.length} file(s) examined)`
          : `compared ${grouped.length} shared filename base(s) across ${ctx.files.length} file(s); ${findings.length} with more than one final candidate`,
      limitations,
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.version.draft_alongside_final                               */
/* ------------------------------------------------------------------ */

const draftAlongsideFinal: PackageRule = {
  declaration: declarationFor(PackageRuleId.VersionDraftAlongsideFinal),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const findings: FindingInput[] = [];
    const limitations: string[] = [];
    let supersededByFinals = 0;

    for (const group of groupByBase(ctx.files)) {
      if (group.files.length < 2) continue;

      const finals = group.files.filter((view) => isFinalNamed(view.parsedName));
      // A base with several finals is already reported as competing finals;
      // repeating it as "draft alongside final" would double-report one base.
      if (finals.length > 1) {
        supersededByFinals += 1;
        continue;
      }
      const drafts = group.files.filter((view) => isDraftNamed(view.parsedName));
      if (finals.length !== 1 || drafts.length === 0) continue;

      const final = finals[0]!;
      const cited = [final, ...drafts];
      const capped = capEvidence(
        cited.map((view) => nameEvidence(view.file.id, view.file.name)),
        ctx.limits,
      );
      if (capped.dropped > 0) {
        limitations.push(
          `draft/final pair for base "${group.baseKey}": ${capped.dropped} further file(s) not cited because of the evidence cap`,
        );
      }

      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.VersionDraftAlongsideFinal,
          category: FindingCategory.Version,
          severity: Severity.Low,
          confidence: 0.7,
          title: "Draft delivered alongside its final",
          explanation: `A draft and a final share the deliverable name "${group.baseKey}": ${namesOf(cited)}. Shipping both leaves the recipient to guess which one is authoritative.`,
          evidence: capped.evidence,
          recommendedAction:
            "Remove the draft from the delivery, or confirm it is meant to be included.",
          limitation:
            "Filename markers only; a draft named without a draft token (for example \"v2\") is not detected.",
        }),
      );
    }

    const suppressed =
      supersededByFinals > 0
        ? `; ${supersededByFinals} base(s) with several finals were reported under competing finals instead`
        : "";

    return {
      status:
        findings.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings,
      detail: `examined the filename base of ${ctx.files.length} file(s); ${findings.length} draft/final pair(s)${suppressed}`,
      limitations,
    };
  },
};

export const VERSION_RULES: readonly PackageRule[] = [
  competingFinals,
  draftAlongsideFinal,
];
