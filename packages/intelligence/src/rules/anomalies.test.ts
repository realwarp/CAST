/**
 * Package anomaly tests (Checkpoint E).
 *
 * Anomaly rules must be useful without ever becoming an accusation:
 *   - unmapped files are reported only when requirements exist, and only
 *     when neither a confirmed match nor a name suggestion covers them;
 *   - unexpected types are an extension allowlist signal, never a security
 *     claim and never critical;
 *   - nothing here can produce a hard block.
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, Severity } from "@cast/shared";
import { analyzePackage, type PackageAnalysisResult } from "../index.js";
import { pkgInput } from "../testing.js";

const UNMAPPED = "package.anomaly.unmapped_file";
const TYPE = "package.anomaly.unexpected_type";

function analyze(
  files: Array<{ id: string; name: string; extension?: string | null }>,
  requirements: Parameters<typeof pkgInput>[0]["requirements"] = [],
): PackageAnalysisResult {
  return analyzePackage(
    pkgInput({
      requirements,
      files: files.map((file, index) => ({
        id: file.id,
        name: file.name,
        position: index,
        extension: file.extension,
      })),
    }),
  );
}

function findingsOf(result: PackageAnalysisResult, ruleId: string) {
  return result.findings.filter((finding) => finding.ruleId === ruleId);
}

function checkOf(result: PackageAnalysisResult, ruleId: string) {
  return result.checks.find((entry) => entry.checkId === ruleId)!;
}

const REQUIREMENT = {
  id: "req-brand",
  label: "Brand guidelines",
  description: "",
  required: true,
  matchedFileIds: [] as string[],
  confirmed: false,
  status: "unverified" as const,
};

describe("package.anomaly.unmapped_file", () => {
  test("a file matched to nothing is reported as unmapped", () => {
    const result = analyze(
      [
        { id: "f1", name: "brand-guidelines-final.docx" },
        { id: "f2", name: "zzz-archive-notes.pdf" },
      ],
      [REQUIREMENT],
    );
    const findings = findingsOf(result, UNMAPPED);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.title).toBe("Unmapped file");
    expect(findings[0]!.severity).toBe(Severity.Low);
    expect(findings[0]!.evidence[0]!.fileId).toBe("f2");
    expect(findings[0]!.explanation).toContain("not a claim that the file is wrong");
    expect(checkOf(result, UNMAPPED).status).toBe(CheckStatus.Findings);
  });

  test("trap: a filename suggestion counts as mapped", () => {
    const result = analyze(
      [{ id: "f1", name: "brand-guidelines-v2.docx" }],
      [REQUIREMENT],
    );
    expect(findingsOf(result, UNMAPPED)).toEqual([]);
  });

  test("trap: an operator-confirmed match counts as mapped", () => {
    const result = analyze([{ id: "f1", name: "zzz.pdf" }], [
      { ...REQUIREMENT, matchedFileIds: ["f1"], confirmed: true, status: "matched" },
    ]);
    expect(findingsOf(result, UNMAPPED)).toEqual([]);
  });

  test("no requirements is SKIPPED, never a pass or a finding", () => {
    const result = analyze([{ id: "f1", name: "anything.pdf" }], []);
    const check = checkOf(result, UNMAPPED);
    expect(check.status).toBe(CheckStatus.Skipped);
    expect(check.detail).toContain("no requirements are recorded");
    expect(findingsOf(result, UNMAPPED)).toEqual([]);
  });
});

describe("package.anomaly.unexpected_type", () => {
  test("an executable is reported at low severity, not critical", () => {
    const result = analyze([{ id: "f1", name: "setup.exe" }]);
    const findings = findingsOf(result, TYPE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.title).toBe("Unusual file type");
    expect(findings[0]!.severity).toBe(Severity.Low);
    expect(findings[0]!.reviewRequired).toBe(true);
    expect(findings[0]!.explanation).toContain("Scope requires review");
    expect(findings[0]!.limitation).toContain("never blocks a release");
  });

  test("trap: ordinary document and asset formats are not flagged", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf" },
      { id: "f2", name: "b.docx" },
      { id: "f3", name: "c.xlsx" },
      { id: "f4", name: "d.svg" },
      { id: "f5", name: "e.png" },
    ]);
    expect(findingsOf(result, TYPE)).toEqual([]);
    expect(checkOf(result, TYPE).status).toBe(CheckStatus.Passed);
  });

  test("an extension-less file is unusual but never guessed", () => {
    const result = analyze([{ id: "f1", name: "README", extension: null }]);
    const findings = findingsOf(result, TYPE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.explanation).toContain("no file extension");
    expect(
      result.limitations.some((note) => note.includes("does not guess their type")),
    ).toBe(true);
  });

  test("rejected duplicates are not re-flagged", () => {
    const result = analyzePackage(
      pkgInput({
        files: [
          { id: "f1", name: "invoice.pdf", position: 0, sha256: "sha-1" },
          {
            id: "f2",
            name: "invoice.exe",
            position: 1,
            sha256: "sha-1",
            status: "rejected" as never,
          },
        ],
      }),
    );
    expect(findingsOf(result, TYPE)).toEqual([]);
  });
});
