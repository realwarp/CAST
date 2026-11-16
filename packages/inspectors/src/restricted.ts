/**
 * Restricted-term content scanning (Phase 3, Checkpoint F).
 *
 * Given the bytes of one delivery file and the operator's restricted-term
 * list, this module reports where (if anywhere) those terms appear. It is a
 * deterministic, read-only text comparison — never AI, never fuzzy matching.
 *
 * Ground rules:
 *
 * - Only text genuinely extracted by the shared bounded extractor
 *   (`text.ts`) is scanned: PDF page text via pdf.js (within the existing
 *   page cap), OOXML text-bearing XML parts, SVG text/markup, and plain-text
 *   formats decoded as UTF-8. Package intelligence reuses the same extractor,
 *   so both consumers see exactly the same surface.
 * - Absence of evidence is never reported as a clean bill of health. When a
 *   file cannot be scanned — unknown type, legacy binary container, invalid
 *   UTF-8, unparsable part, over-cap content — the result carries a
 *   limitation finding (`restricted.scan`) with reviewRequired, and the
 *   limitation text is surfaced on the scanned-file record.
 * - Matching is case-insensitive on Unicode NFKD-normalized text with
 *   combining marks removed and whitespace collapsed. Evidence excerpts are
 *   drawn from the *normalized* text; that is disclosed in every explanation.
 * - A hit proves the term occurs, not why. Findings are flagged for review;
 *   the operator decides. Restricted findings are ordinary findings for the
 *   release engine — never auto-blocking, never auto-satisfied.
 */
import {
  FindingCategory,
  InspectionKind,
  Severity,
  type FindingInput,
} from "@cast/shared";
import { sanitizeExcerpt } from "./framework.js";
import {
  extractText,
  TEXT_EXTRACTION_PARSER_SOURCE,
} from "./text.js";

export const RESTRICTED_SCAN_SOURCE = "restricted-term-scan";
export const RESTRICTED_TERM_RULE = "restricted.term";
export const RESTRICTED_SCAN_RULE = "restricted.scan";
export const RESTRICTED_SCAN_PARSER_SOURCE = TEXT_EXTRACTION_PARSER_SOURCE;

const MAX_EVIDENCE_PER_FINDING = 5;
const MAX_FINDINGS_PER_FILE = 25;
const EVIDENCE_WINDOW = 60;

export interface RestrictedScanMeta {
  fileId: string;
  fileName: string;
  extension: string | null;
}

export interface RestrictedScanResult {
  findings: FindingInput[];
  /** Human-readable coverage limitations for the scanned-file record. */
  limitations: string[];
}

/** Strip combining marks, fold case, collapse whitespace. Applied to both sides. */
export function normalizeForRestrictedScan(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

interface PreparedTerm {
  display: string;
  normalized: string;
}

function prepareTerms(terms: readonly string[]): {
  terms: PreparedTerm[];
  skipped: string[];
} {
  const seen = new Set<string>();
  const prepared: PreparedTerm[] = [];
  const skipped: string[] = [];
  for (const raw of terms) {
    const display = raw.trim();
    if (display.length === 0) continue;
    const normalized = normalizeForRestrictedScan(display);
    if (normalized.length < 2) {
      skipped.push(display);
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    prepared.push({ display, normalized });
  }
  return { terms: prepared, skipped };
}

function makeLimitationFinding(
  meta: RestrictedScanMeta,
  detail: string,
): FindingInput {
  return {
    ruleId: RESTRICTED_SCAN_RULE,
    fileId: meta.fileId,
    fileName: meta.fileName,
    category: FindingCategory.Limitation,
    severity: Severity.Informational,
    confidence: 1,
    title: "Restricted-term check was not completed for this file",
    explanation:
      `${detail} The delivery's restricted terms were not verified against this content. ` +
      "This is a recorded limitation — never a clean bill of health for the uninspected text.",
    evidence: [
      {
        fileId: meta.fileId,
        source: RESTRICTED_SCAN_SOURCE,
        locator: "file",
        excerpt: sanitizeExcerpt(detail),
      },
    ],
    recommendedAction:
      "Open the file and check it for the restricted terms manually, or record this check as outstanding before release.",
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: detail,
  };
}

function excerptAround(hay: string, at: number, matchLength: number): string {
  const start = Math.max(0, at - EVIDENCE_WINDOW);
  const end = Math.min(hay.length, at + matchLength + EVIDENCE_WINDOW);
  let excerpt = hay.slice(start, end).trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < hay.length) excerpt = `${excerpt}…`;
  return sanitizeExcerpt(excerpt);
}

function makeTermFinding(
  meta: RestrictedScanMeta,
  term: PreparedTerm,
  total: number,
  evidence: { fileId: string; source: string; locator: string; excerpt: string }[],
): FindingInput {
  return {
    ruleId: RESTRICTED_TERM_RULE,
    fileId: meta.fileId,
    fileName: meta.fileName,
    category: FindingCategory.PersonalData,
    severity: Severity.High,
    confidence: 1,
    title: `Restricted term "${term.display}" found in content`,
    explanation:
      `The restricted term "${term.display}" (normalized: "${term.normalized}") appears ${total} time(s) in ${meta.fileName}. ` +
      "Excerpts are drawn from normalized text (Unicode NFKD, case-insensitive, combining marks removed); " +
      "they show how the term matched, not the original layout. This match does not by itself prove the content " +
      "is the restricted material — the operator must inspect the file to decide. " +
      `Evidence lists up to ${MAX_EVIDENCE_PER_FINDING} of ${total} occurrence(s).`,
    evidence,
    recommendedAction:
      "Inspect the matching locations in the file. If the content must not ship, replace or remove it and re-inspect; otherwise record an explicit decision with a reason.",
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: null,
  };
}

function scanSegments(
  meta: RestrictedScanMeta,
  segments: readonly { locator: string; text: string }[],
  terms: readonly PreparedTerm[],
): FindingInput[] {
  const findings: FindingInput[] = [];
  const suppressed: string[] = [];
  for (const term of terms) {
    let total = 0;
    const evidence: { fileId: string; source: string; locator: string; excerpt: string }[] = [];
    for (const segment of segments) {
      const hay = normalizeForRestrictedScan(segment.text);
      if (hay.length === 0) continue;
      let at = hay.indexOf(term.normalized);
      while (at !== -1) {
        total += 1;
        if (evidence.length < MAX_EVIDENCE_PER_FINDING) {
          evidence.push({
            fileId: meta.fileId,
            source: RESTRICTED_SCAN_SOURCE,
            locator: segment.locator,
            excerpt: excerptAround(hay, at, term.normalized.length),
          });
        }
        at = hay.indexOf(term.normalized, at + term.normalized.length);
      }
    }
    if (total === 0) continue;
    if (findings.length >= MAX_FINDINGS_PER_FILE) {
      suppressed.push(term.display);
      continue;
    }
    findings.push(makeTermFinding(meta, term, total, evidence));
  }
  if (suppressed.length > 0) {
    findings.push(
      makeLimitationFinding(
        meta,
        `${suppressed.length} further restricted term(s) matched but are not listed because of the ${MAX_FINDINGS_PER_FILE}-finding cap for this file: ${suppressed.join(", ")}.`,
      ),
    );
  }
  return findings;
}

/**
 * Scan one delivery file for the given restricted terms. Never throws: any
 * failure is reported as a limitation finding, never as a silent pass.
 */
export async function scanRestrictedTerms(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  terms: readonly string[],
): Promise<RestrictedScanResult> {
  if (terms.length === 0) {
    return { findings: [], limitations: [] };
  }
  const { terms: prepared, skipped } = prepareTerms(terms);
  const limitations: string[] = [];
  if (skipped.length > 0) {
    limitations.push(
      `${skipped.length} restricted term(s) are too short to check after normalization (minimum 2 characters): ${skipped.join(", ")}`,
    );
  }

  const extraction = await extractText(bytes, { extension: meta.extension });
  if (extraction.limitations.length > 0) {
    for (const limitation of extraction.limitations) {
      limitations.push(`restricted terms could not be checked: ${limitation}`);
    }
  }
  if (prepared.length === 0) {
    if (limitations.length > 0) {
      return {
        findings: [makeLimitationFinding(meta, limitations.join("; "))],
        limitations,
      };
    }
    return { findings: [], limitations: [] };
  }

  const findings = scanSegments(meta, extraction.segments, prepared);

  if (limitations.length > 0) {
    // Skipped-term and extraction notes belong on the file record; when no
    // other limitation finding exists they must also be a finding so the
    // limitation is visible in the decision workflow.
    const allLimitations =
      limitations.length > 0 ? [...limitations] : [...extraction.limitations];
    return {
      limitations: allLimitations,
      findings: findings.some((finding) => finding.ruleId === RESTRICTED_SCAN_RULE)
        ? findings
        : [...findings, makeLimitationFinding(meta, allLimitations.join("; "))],
    };
  }
  return { findings, limitations };
}
