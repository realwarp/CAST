/**
 * Duplicate-content tests (Checkpoint C).
 *
 * Pinned behaviour:
 *   - identical bytes (stored + import-rejected copy) are reported once with
 *     hash evidence, and the rejected copy is never a comparison target;
 *   - near-identical text is reported at ≥ 0.9 token overlap with an excerpt
 *     from each file;
 *   - shared boilerplate, short documents, and same-name/different-content
 *     pairs are NOT duplicate findings;
 *   - the pair budget and text budgets record limitations instead of
 *     silently truncating the search.
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, FileStatus, Severity } from "@cast/shared";
import {
  DUPLICATE_MIN_TOKENS,
  analyzePackage,
  type PackageAnalysisResult,
} from "../index.js";
import { bodyText, pkgInput } from "../testing.js";

const RULE = "package.duplicate.near_content";

function duplicateCheck(result: PackageAnalysisResult) {
  const found = result.checks.find((entry) => entry.checkId === RULE);
  if (!found) throw new Error("missing duplicate check");
  return found;
}

function pairInput(
  first: { name: string; text: string; sha256?: string },
  second: { name: string; text: string; sha256?: string },
  limits?: Record<string, number>,
) {
  return pkgInput({
    files: [
      { id: "f1", name: first.name, position: 0, sha256: first.sha256 },
      { id: "f2", name: second.name, position: 1, sha256: second.sha256 },
    ],
    extracted: [
      { fileId: "f1", text: first.text },
      { fileId: "f2", text: second.text },
    ],
    limits,
  });
}

describe("package.duplicate.near_content", () => {
  test("near-identical text is reported with an excerpt from both files", () => {
    const text = bodyText(120, "clause");
    const result = analyzePackage(
      pairInput(
        { name: "proposal.pdf", text },
        { name: "proposal-copy.docx", text: `${text} addendum` },
      ),
    );
    const findings = result.findings.filter((f) => f.ruleId === RULE);
    expect(findings).toHaveLength(1);

    const finding = findings[0]!;
    expect(finding.title).toBe("Duplicate content detected");
    expect(finding.severity).toBe(Severity.Medium);
    expect(finding.reviewRequired).toBe(true);
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual(["f1", "f2"]);
    expect(finding.evidence.every((entry) => entry.locator === "extracted text")).toBe(
      true,
    );
    for (const entry of finding.evidence) {
      expect((entry.excerpt ?? "").length).toBeGreaterThan(30);
    }
    expect(finding.explanation).toContain("token overlap");
    expect(duplicateCheck(result).status).toBe(CheckStatus.Findings);
  });

  test("shared boilerplate with different bodies is not duplication", () => {
    const shared = bodyText(60, "boilerplate");
    const result = analyzePackage(
      pairInput(
        { name: "alpha.pdf", text: `${shared} ${bodyText(80, "alpha")}` },
        { name: "beta.pdf", text: `${shared} ${bodyText(80, "beta")}` },
      ),
    );
    expect(result.findings.filter((f) => f.ruleId === RULE)).toEqual([]);
    expect(duplicateCheck(result).status).toBe(CheckStatus.Passed);
  });

  test("same filename base but different content is not duplication", () => {
    const result = analyzePackage(
      pairInput(
        { name: "proposal-final.pdf", text: bodyText(120, "version") },
        { name: "proposal-draft.docx", text: bodyText(120, "other") },
      ),
    );
    expect(result.findings.filter((f) => f.ruleId === RULE)).toEqual([]);
  });

  test("trap: short identical documents are not compared, and the gap is stated", () => {
    const result = analyzePackage(
      pairInput(
        { name: "fax-cover.pdf", text: "Please find attached the signed pages." },
        { name: "fax-cover-2.pdf", text: "Please find attached the signed pages." },
      ),
    );
    expect(result.findings.filter((f) => f.ruleId === RULE)).toEqual([]);
    const duplicate = duplicateCheck(result);
    expect(duplicate.status).toBe(CheckStatus.Unsupported);
    expect(duplicate.detail).toContain("cannot be assessed");
    expect(
      result.limitations.some((note) =>
        note.includes(String(DUPLICATE_MIN_TOKENS)),
      ),
    ).toBe(true);
  });

  test("identical bytes are reported once, citing the rejected import", () => {
    const text = bodyText(120, "shared");
    const result = analyzePackage(
      pkgInput({
        files: [
          { id: "f1", name: "proposal-final.pdf", position: 0, sha256: "sha-same" },
          {
            id: "f2",
            name: "proposal-final (1).pdf",
            position: 1,
            sha256: "sha-same",
            status: FileStatus.Rejected,
          },
        ],
        extracted: [
          { fileId: "f1", text },
          { fileId: "f2", text },
        ],
      }),
    );
    const findings = result.findings.filter((f) => f.ruleId === RULE);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.confidence).toBe(1);
    expect(finding.explanation).toContain("identical content");
    expect(finding.explanation).toContain("rejected at import");
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual(["f1", "f2"]);
    expect(finding.evidence[0]!.locator).toBe("content hash");
    expect(finding.evidence[0]!.excerpt).toContain("sha-same");
  });

  test("the pair budget is honoured and reported", () => {
    const text = bodyText(120, "page");
    const result = analyzePackage(
      pkgInput({
        files: Array.from({ length: 5 }, (_, index) => ({
          id: `f${index + 1}`,
          name: `row-${index + 1}.pdf`,
          position: index,
        })),
        extracted: Array.from({ length: 5 }, (_, index) => ({
          fileId: `f${index + 1}`,
          text,
        })),
        limits: { maxCandidatePairs: 3 },
      }),
    );
    expect(result.findings.filter((f) => f.ruleId === RULE)).toHaveLength(3);
    expect(
      result.limitations.some(
        (note) => note.includes("7 of 10 candidate file pair(s)") && note.includes("pair cap"),
      ),
    ).toBe(true);
  });

  test("one extractable file is a pass with an explicit 'nothing to compare' detail", () => {
    const result = analyzePackage(
      pkgInput({
        files: [{ id: "f1", name: "proposal.pdf", position: 0 }],
        extracted: [{ fileId: "f1", text: bodyText(120, "only") }],
      }),
    );
    const duplicate = duplicateCheck(result);
    expect(duplicate.status).toBe(CheckStatus.Passed);
    expect(duplicate.detail).toContain("compared 0 of 0");
  });

  test("the aggregate text budget is recorded, not silently applied", () => {
    const result = analyzePackage(
      pkgInput({
        files: [
          { id: "f1", name: "one.pdf", position: 0 },
          { id: "f2", name: "two.pdf", position: 1 },
        ],
        extracted: [
          { fileId: "f1", text: bodyText(400, "one") },
          { fileId: "f2", text: bodyText(400, "two") },
        ],
        limits: { maxTextCharsTotal: 500 },
      }),
    );
    expect(
      result.limitations.some((note) => note.includes("aggregate package text budget")),
    ).toBe(true);
  });
});
