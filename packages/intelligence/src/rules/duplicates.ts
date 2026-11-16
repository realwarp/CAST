/**
 * Duplicate content — `package.duplicate.near_content`.
 *
 * Two deterministic signals, strongest first:
 *
 *   1. **Identical bytes.** Ingest already rejects a second import of the
 *      same SHA-256, so the pair survives as one stored file plus one
 *      `rejected` record. The rejected record is cited as evidence (it is
 *      visible and real) but never used as a rule target.
 *   2. **Near-identical extracted text.** Two stored, extractable files whose
 *      token sets overlap at ≥ 0.9 Jaccard. Short documents are excluded
 *      (shared boilerplate is not duplication), and the pairwise search is
 *      capped — running out of budget is recorded, never silent.
 *
 * Name similarity is never treated as identity, and the rule never deletes
 * anything: it reports and asks the operator.
 */
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import type { FindingInput } from "@cast/shared";
import { capEvidence } from "../evidence.js";
import { normalizeValue, tokenOverlap, tokenSet } from "../tokens.js";
import {
  PackageRuleId,
  declarationFor,
  makePackageFinding,
  type PackageFileView,
  type PackageRule,
  type PackageRuleContext,
  type PackageRuleOutcome,
} from "../types.js";

/** Jaccard threshold for "near-identical text" (catalogued at ≥ 0.9). */
export const DUPLICATE_OVERLAP_THRESHOLD = 0.9;

/**
 * Documents smaller than this are not compared: a 15-word fax cover sheet
 * and another 15-word fax cover sheet are not duplicate deliverables.
 */
export const DUPLICATE_MIN_TOKENS = 40;

function excerptOf(text: string): string {
  const normalized = normalizeValue(text);
  return normalized.length > 160 ? `${normalized.slice(0, 160)}…` : normalized;
}

interface Candidate {
  view: PackageFileView;
  tokens: Set<string>;
}

/** Extractable, non-rejected files with enough text to be worth comparing. */
function candidates(ctx: PackageRuleContext): Candidate[] {
  const result: Candidate[] = [];
  for (const view of ctx.files) {
    if (view.rejected || view.text === null) continue;
    const tokens = tokenSet(view.text);
    if (tokens.size < DUPLICATE_MIN_TOKENS) continue;
    result.push({ view, tokens });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* rule                                                                */
/* ------------------------------------------------------------------ */

const nearContent: PackageRule = {
  declaration: declarationFor(PackageRuleId.DuplicateNearContent),
  evaluate(ctx: PackageRuleContext): PackageRuleOutcome {
    const findings: FindingInput[] = [];
    const limitations: string[] = [];

    /* --- 1. identical bytes (stored + rejected import of the same file) --- */
    const byHash = new Map<string, PackageFileView[]>();
    for (const view of ctx.files) {
      const existing = byHash.get(view.file.sha256);
      if (existing) existing.push(view);
      else byHash.set(view.file.sha256, [view]);
    }
    const identicalPairs = [...byHash.entries()]
      .filter(([, files]) => files.length > 1)
      .sort(([a], [b]) => a.localeCompare(b));

    for (const [sha256, files] of identicalPairs) {
      const ordered = [...files].sort((a, b) => {
        if (a.rejected !== b.rejected) return a.rejected ? 1 : -1;
        return a.file.position - b.file.position;
      });
      const capped = capEvidence(
        ordered.map((view) => ({
          fileId: view.file.id,
          locator: "content hash",
          excerpt: `sha256 ${sha256.slice(0, 16)}… (${view.file.name}${view.rejected ? ", rejected at import" : ""})`,
        })),
        ctx.limits,
      );
      if (capped.dropped > 0) {
        limitations.push(
          `identical-content group ${sha256.slice(0, 12)}…: ${capped.dropped} further copy/copies not cited because of the evidence cap`,
        );
      }
      findings.push(
        makePackageFinding({
          ruleId: PackageRuleId.DuplicateNearContent,
          category: FindingCategory.Version,
          severity: Severity.Medium,
          confidence: 1,
          title: "Duplicate content detected",
          explanation: `${ordered.length} files in this package have identical content (SHA-256 ${sha256.slice(0, 16)}…): ${ordered.map((view) => `"${view.file.name}"`).join(" and ")}. Identical bytes were rejected at import rather than stored twice, so the duplicate is visible here as a rejection record.`,
          evidence: capped.evidence,
          recommendedAction:
            "Decide which copy belongs in the delivery and confirm the rejected duplicate can stay excluded.",
          limitation:
            "Byte-identity only: identical copies are detected by SHA-256, never by filename.",
        }),
      );
    }

    /* --- 2. near-identical extracted text --- */
    const pool = candidates(ctx);
    if (pool.length === 0 && findings.length === 0) {
      return {
        status: CheckStatus.Unsupported,
        findings: [],
        detail:
          "no file in this package had enough extractable text to compare; duplicate content cannot be assessed",
        limitations: [
          ...limitations,
          `no file had at least ${DUPLICATE_MIN_TOKENS} extractable text tokens, so textual duplication was not assessed`,
        ],
      };
    }

    const totalPairs = (pool.length * (pool.length - 1)) / 2;
    const budget = ctx.limits.maxCandidatePairs;
    const comparedPairs = Math.min(totalPairs, budget);
    if (totalPairs > budget) {
      limitations.push(
        `${totalPairs - budget} of ${totalPairs} candidate file pair(s) were not compared because of the ${budget}-pair cap; duplicate content may exist among them`,
      );
    }

    let pairsSeen = 0;
    for (let i = 0; i < pool.length && pairsSeen < comparedPairs; i += 1) {
      for (let j = i + 1; j < pool.length && pairsSeen < comparedPairs; j += 1) {
        pairsSeen += 1;
        const a = pool[i]!;
        const b = pool[j]!;

        // Identical bytes were already reported above; do not report twice.
        if (a.view.file.sha256 === b.view.file.sha256) continue;

        const overlap = tokenOverlap(a.tokens, b.tokens);
        if (overlap < DUPLICATE_OVERLAP_THRESHOLD) continue;

        const percent = Math.round(overlap * 100);
        findings.push(
          makePackageFinding({
            ruleId: PackageRuleId.DuplicateNearContent,
            category: FindingCategory.Version,
            severity: Severity.Medium,
            confidence: overlap >= 0.97 ? 0.9 : 0.75,
            title: "Duplicate content detected",
            explanation: `"${a.view.file.name}" and "${b.view.file.name}" contain near-identical text (${percent}% token overlap). Both are stored in this delivery.`,
            evidence: [
              {
                fileId: a.view.file.id,
                locator: "extracted text",
                excerpt: excerptOf(a.view.text!),
              },
              {
                fileId: b.view.file.id,
                locator: "extracted text",
                excerpt: excerptOf(b.view.text!),
              },
            ],
            recommendedAction:
              "Confirm which file is the intended deliverable and remove or replace the duplicate copy.",
            limitation:
              "Token overlap of extracted text only; files whose text could not be extracted are compared by hash alone.",
          }),
        );
      }
    }

    return {
      status:
        findings.length > 0 ? CheckStatus.Findings : CheckStatus.Passed,
      findings,
      detail: `${pool.length} file(s) had enough extractable text; compared ${comparedPairs} of ${totalPairs} candidate pair(s); ${findings.length} duplicate(s) found`,
      limitations,
    };
  },
};

export const DUPLICATE_RULES: readonly PackageRule[] = [nearContent];
