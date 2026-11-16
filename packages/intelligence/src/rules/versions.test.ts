/**
 * Version intelligence tests (Checkpoint C).
 *
 * What these pin down:
 *   - exactly one finding per shared base, with stable wording;
 *   - evidence cites every participating file by name + fileId (never a
 *     guessed "winner");
 *   - nothing is inferred from content, so different bases never combine;
 *   - the false-positive traps stay quiet: generic names, bare "final.pdf",
 *     revision-only pairs, rejected duplicates, and single files;
 *   - a base with several finals is not double-reported as draft-alongside.
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, FileStatus, Severity } from "@cast/shared";
import {
  PACKAGE_CHECKS,
  analyzePackage,
  type PackageAnalysisResult,
} from "../index.js";
import { pkgInput } from "../testing.js";

const NAME_CHECKS = [
  "package.version.competing_finals",
  "package.version.draft_alongside_final",
] as const;

function check(result: PackageAnalysisResult, id: string) {
  const found = result.checks.find((entry) => entry.checkId === id);
  if (!found) throw new Error(`missing check ${id}`);
  return found;
}

function namesInput(names: string[], limits?: Record<string, number>) {
  return pkgInput({
    files: names.map((name, index) => ({
      id: `f${index + 1}`,
      name,
      position: index,
    })),
    limits,
  });
}

describe("package.version.competing_finals", () => {
  test("two finals on the same base produce one reviewable finding", () => {
    const result = analyzePackage(
      namesInput(["brand-guidelines-final.docx", "brand-guidelines-final-v2.pdf"]),
    );
    const findings = result.findings.filter(
      (finding) => finding.ruleId === "package.version.competing_finals",
    );
    expect(findings).toHaveLength(1);

    const finding = findings[0]!;
    expect(finding.title).toBe("Multiple potential final versions detected");
    expect(finding.fileId).toBeNull();
    expect(finding.severity).toBe(Severity.Medium);
    expect(finding.reviewRequired).toBe(true);
    expect(finding.kind).toBe("verified");
    expect(finding.evidence).toHaveLength(2);
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual(["f1", "f2"]);
    expect(finding.evidence.every((entry) => entry.locator === "file name")).toBe(true);
    expect(finding.evidence.map((entry) => entry.excerpt)).toEqual([
      "brand-guidelines-final.docx",
      "brand-guidelines-final-v2.pdf",
    ]);
    expect(finding.explanation).toContain("has not chosen between them");
    expect(finding.limitation).toContain("filename base");

    expect(check(result, "package.version.competing_finals").status).toBe(
      CheckStatus.Findings,
    );
  });

  test("case, separators and revision markers do not hide a shared base", () => {
    const result = analyzePackage(
      namesInput(["Northwind Proposal FINAL.docx", "northwind_proposal_final_v3.pdf"]),
    );
    expect(
      result.findings.filter((f) => f.ruleId === "package.version.competing_finals"),
    ).toHaveLength(1);
  });

  test("different bases are never combined", () => {
    const result = analyzePackage(
      namesInput(["brand-guidelines-final.docx", "proposal-final.pdf"]),
    );
    expect(result.findings).toEqual([]);
    expect(check(result, "package.version.competing_finals").status).toBe(
      CheckStatus.Passed,
    );
    expect(check(result, "package.version.competing_finals").detail).toContain(
      "no filename base is shared",
    );
  });

  test("revision-only siblings are not competing finals", () => {
    const result = analyzePackage(namesInput(["proposal-v1.docx", "proposal-v2.docx"]));
    expect(result.findings).toEqual([]);
    // Draft/final check also stays quiet: neither name claims to be final.
    expect(check(result, "package.version.draft_alongside_final").status).toBe(
      CheckStatus.Passed,
    );
  });

  test("trap: generic bases and marker-only names are never grouped", () => {
    const result = analyzePackage(
      namesInput([
        "document-final.pdf",
        "document-final-v2.pdf",
        "final.pdf",
        "final (1).pdf",
      ]),
    );
    expect(result.findings).toEqual([]);
    expect(check(result, "package.version.competing_finals").status).toBe(
      CheckStatus.Passed,
    );
  });

  test("trap: rejected duplicates are evidence, never competitors", () => {
    const result = analyzePackage(
      pkgInput({
        files: [
          { id: "f1", name: "proposal-final.pdf", position: 0 },
          {
            id: "f2",
            name: "proposal-final (1).pdf",
            position: 1,
            status: FileStatus.Rejected,
            sha256: "sha-f1",
          },
        ],
      }),
    );
    expect(
      result.findings.filter((f) => f.ruleId === "package.version.competing_finals"),
    ).toHaveLength(0);
  });

  test("evidence is capped and the cap is recorded, never silent", () => {
    const names = Array.from(
      { length: 6 },
      (_, index) => `deck-final-v${index + 1}.pptx`,
    );
    const result = analyzePackage(
      namesInput(names, { maxEvidencePerFinding: 3 }),
    );
    const finding = result.findings.find(
      (entry) => entry.ruleId === "package.version.competing_finals",
    )!;
    expect(finding.evidence).toHaveLength(3);
    expect(
      result.limitations.some(
        (note) => note.includes("evidence cap") && note.includes("deck"),
      ),
    ).toBe(true);
  });

  test("same input twice yields identical findings (triage fingerprints stay stable)", () => {
    const input = namesInput(["deck-final.pptx", "deck-final-v2.pptx"]);
    expect(JSON.stringify(analyzePackage(input).findings)).toBe(
      JSON.stringify(analyzePackage(input).findings),
    );
  });
});

describe("package.version.draft_alongside_final", () => {
  test("a draft and a final on one base are reported at low severity", () => {
    const result = analyzePackage(
      namesInput(["proposal-draft.docx", "proposal-final.docx"]),
    );
    const findings = result.findings.filter(
      (f) => f.ruleId === "package.version.draft_alongside_final",
    );
    expect(findings).toHaveLength(1);

    const finding = findings[0]!;
    expect(finding.severity).toBe(Severity.Low);
    expect(finding.title).toBe("Draft delivered alongside its final");
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual(["f2", "f1"]);
    expect(finding.recommendedAction).toContain("Remove the draft");
    // Competing finals stays quiet: only one final exists.
    expect(check(result, "package.version.competing_finals").status).toBe(
      CheckStatus.Passed,
    );
  });

  test("one base with several finals reports only the stronger finding", () => {
    const result = analyzePackage(
      namesInput([
        "proposal-draft.docx",
        "proposal-final.docx",
        "proposal-final-v2.docx",
      ]),
    );
    expect(
      result.findings.filter(
        (f) => f.ruleId === "package.version.draft_alongside_final",
      ),
    ).toHaveLength(0);
    expect(
      result.findings.filter(
        (f) => f.ruleId === "package.version.competing_finals",
      ),
    ).toHaveLength(1);
    expect(check(result, "package.version.draft_alongside_final").detail).toContain(
      "reported under competing finals instead",
    );
  });

  test("trap: drafts on different bases never pair up", () => {
    const result = analyzePackage(
      namesInput(["proposal-draft.docx", "budget-final.xlsx"]),
    );
    expect(
      result.findings.filter((f) => f.ruleId.startsWith("package.version.")),
    ).toEqual([]);
  });

  test("every version check declares filename inputs only", () => {
    for (const id of NAME_CHECKS) {
      const declaration = PACKAGE_CHECKS.find((entry) => entry.id === id)!;
      expect(declaration.inputs).toEqual(["file_names"]);
      expect(declaration.securityRelevant).toBe(false);
      expect(declaration.limitation.length).toBeGreaterThan(20);
    }
  });
});
