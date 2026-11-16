/**
 * Brief consistency — `package.brief.*`.
 *
 * The brief is the only statement of intent CAST has, so these rules compare
 * the package to it in the most literal way available:
 *
 *   - `unrelated_file`: a file shares **no** meaningful term with the brief,
 *     the declared recipient, or any requirement. Zero overlap is weak
 *     evidence, so the severity is low, the wording is "potentially
 *     unrelated", and assets with no text are reported as not assessed
 *     rather than as unrelated.
 *   - `draft_deliverable`: the brief (or a requirement) states a *final*
 *     deliverable and a draft-named file is present without a final-named
 *     sibling — i.e. the final was never delivered.
 *
 * Neither rule marks a requirement missing or confirms a match. The
 * requirement workflow stays the only authority on that.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import { capEvidence, nameEvidence } from "../evidence.js";
import { groupByBaseKey, isDraftNamed, isFinalNamed } from "../names.js";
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

/** Formats with no meaningful text; "unrelated" would be a false claim. */
const TEXT_FREE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "ico", "svg",
  "mp4", "mov", "avi", "wav", "mp3", "psd", "ai", "indd", "sketch", "fig",
  "ttf", "otf", "woff", "woff2", "zip",
]);

const MIN_CORPUS_TOKENS = 5;

function consideredFiles(ctx: PackageRuleContext): PackageFileView[] {
  return ctx.files.filter((view) => !view.rejected);
}

/** Terms the brief, recipient and requirements use, as one token set. */
function intentTokens(ctx: PackageRuleContext): Set<string> {
  const parts = [
    ctx.delivery.name,
    ctx.delivery.recipient,
    ctx.delivery.brief,
    ...ctx.requirements.map(
      (requirement) => `${requirement.label} ${requirement.description}`,
    ),
  ];
  return tokenSet(parts.join("\n"));
}

/** Files an operator already tied to a requirement, by id. */
function requirementMatchedFileIds(ctx: PackageRuleContext): Set<string> {
  const ids = new Set<string>();
  for (const requirement of ctx.requirements) {
    for (const fileId of requirement.matchedFileIds) ids.add(fileId);
  }
  return ids;
}

/* ------------------------------------------------------------------ */
/* package.brief.unrelated_file                                        */
/* ------------------------------------------------------------------ */

const unrelatedFile: PackageRule = {
  declaration: declarationFor(PackageRuleId.BriefUnrelatedFile),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const intent = intentTokens(ctx);
    if (intent.size < MIN_CORPUS_TOKENS) {
      return {
        status: CheckStatus.Skipped,
        findings: [],
        detail:
          "the delivery has no brief, recipient or requirement text with enough terms to judge relevance",
        limitations: [
          "relevance to the brief was not assessed: fewer than 5 meaningful terms are available",
        ],
      };
    }

    const matched = requirementMatchedFileIds(ctx);
    const limitations: string[] = [];
    let notAssessed = 0;
    let compared = 0;
    const findings: FindingInput[] = [];

    for (const view of consideredFiles(ctx)) {
      if (matched.has(view.file.id)) continue;

      // No text to compare: say so instead of calling the file unrelated.
      if (view.text === null) {
        const extension = view.file.extension ?? "";
        if (TEXT_FREE_EXTENSIONS.has(extension)) notAssessed += 1;
        else {
          limitations.push(
            `file "${view.file.name}" has no extractable text, so relevance to the brief was not assessed`,
          );
        }
        continue;
      }

      const fileTokens = new Set([
        ...view.nameTokens,
        ...tokenize(view.text.slice(0, 20_000)),
      ]);
      if (fileTokens.size < 3) continue;
      compared += 1;

      const shared = [...fileTokens].filter((token) => intent.has(token));
      if (shared.length > 0) continue;

      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.BriefUnrelatedFile,
          category: FindingCategory.Scope,
          severity: Severity.Low,
          confidence: 0.6,
          title: "Potentially unrelated file",
          explanation: `"${view.file.name}" shares no meaningful term with the brief, the declared recipient ("${ctx.delivery.recipient}"), or any requirement. It may still belong — this is a prompt to check scope, not a verdict.`,
          evidence: [
            {
              fileId: view.file.id,
              locator: "file name and extracted text",
              excerpt: view.text ? view.text.slice(0, 140) : view.file.name,
            },
          ],
          recommendedAction:
            "Confirm this file belongs in the delivery; if it does, map it to a requirement so the intent is recorded.",
          limitation:
            "Shared-term comparison only; a genuinely relevant file that uses none of the brief's vocabulary is reported for review.",
        }),
      );
    }

    const capped = findings.slice(0, ctx.limits.maxFindingsPerRule);
    const suppressed = findings.length - capped.length;

    return {
      status: capped.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings: capped,
      detail:
        notAssessed > 0
          ? `compared ${compared} file(s) against ${intent.size} brief/requirement term(s); ${capped.length} share no term; ${notAssessed} text-free asset(s) not assessed`
          : `compared ${compared} file(s) against ${intent.size} brief/requirement term(s); ${capped.length} share no term`,
      limitations: [
        ...limitations,
        ...(suppressed > 0
          ? [
              `${suppressed} further potentially-unrelated file(s) not recorded because of the per-rule finding cap`,
            ]
          : []),
        ...(notAssessed > 0
          ? [
              `${notAssessed} asset(s) without extractable text (images, fonts, archives) were not assessed for relevance`,
            ]
          : []),
      ],
    };
  },
};

/* ------------------------------------------------------------------ */
/* package.brief.draft_deliverable                                     */
/* ------------------------------------------------------------------ */

const FINAL_CLAIM = /\bfinals?\b/i;

function statesFinal(ctx: PackageRuleContext): { stated: boolean; source: string } {
  if (FINAL_CLAIM.test(ctx.delivery.brief)) {
    return { stated: true, source: "the brief" };
  }
  for (const requirement of ctx.requirements) {
    if (FINAL_CLAIM.test(`${requirement.label} ${requirement.description}`)) {
      return { stated: true, source: `the requirement "${requirement.label}"` };
    }
  }
  return { stated: false, source: "" };
}

const draftDeliverable: PackageRule = {
  declaration: declarationFor(PackageRuleId.BriefDraftDeliverable),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const claim = statesFinal(ctx);
    if (!claim.stated) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail:
          "neither the brief nor any requirement states a final deliverable, so draft names are not a mismatch",
        limitations: [],
      };
    }

    const files = consideredFiles(ctx);
    // Bases that already have a final: version.draft_alongside_final owns them.
    const basesWithFinal = new Set(
      groupByBaseKey(files.filter((view) => isFinalNamed(view.parsedName))).map(
        (group) => group.baseKey,
      ),
    );

    const drafts = files.filter(
      (view) =>
        isDraftNamed(view.parsedName) &&
        view.parsedName.baseKey !== null &&
        !basesWithFinal.has(view.parsedName.baseKey),
    );

    if (drafts.length === 0) {
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: `${claim.source} states a final deliverable and no unmatched draft-named file is present`,
        limitations: [],
      };
    }

    const capped = capEvidence(
      drafts.map((view) => nameEvidence(view.file.id, view.file.name)),
      ctx.limits,
    );

    return {
      status: CheckStatus.Findings,
      findings: [
        makePackageFinding({
          ruleId: PackageRuleId.BriefDraftDeliverable,
          category: FindingCategory.Scope,
          severity: Severity.Low,
          confidence: 0.7,
          title: "Draft delivered for a final deliverable",
          explanation: `${claim.source} asks for a final deliverable, but this package contains ${drafts.length} draft-named file(s) with no final of the same name: ${drafts.map((view) => `"${view.file.name}"`).join(", ")}. The requirement workflow stays authoritative — this is a prompt to confirm what was delivered.`,
          evidence: capped.evidence,
          recommendedAction:
            "Confirm whether the final version was delivered; if this draft is intentional, record why.",
          limitation:
            "Draft detection is filename-token based; a draft named without a draft token is not detected.",
        }),
      ],
      detail: `${claim.source} states a final deliverable; ${drafts.length} draft-named file(s) have no final sibling${
        capped.dropped > 0 ? ` (${capped.dropped} not cited)` : ""
      }`,
      limitations:
        capped.dropped > 0
          ? [
              `${capped.dropped} further draft file(s) not cited because of the evidence cap`,
            ]
          : [],
    };
  },
};

export const BRIEF_RULES: readonly PackageRule[] = [
  unrelatedFile,
  draftDeliverable,
];
