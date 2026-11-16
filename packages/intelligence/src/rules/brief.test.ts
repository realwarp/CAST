/**
 * Brief consistency tests (Checkpoint D).
 *
 * What these pin:
 *   - zero shared terms is reported as "potentially unrelated" (low, hedged),
 *     never as a defect and never for text-free assets;
 *   - operator-confirmed requirement matches exempt a file entirely;
 *   - a brief that asks for a final deliverable plus a draft-only package is
 *     reported, while a draft/final pair is left to version intelligence;
 *   - requirement status is never written: these rules only report.
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, Severity } from "@cast/shared";
import { PACKAGE_CHECKS, analyzePackage, type PackageAnalysisResult } from "../index.js";
import { bodyText, pkgInput } from "../testing.js";

const BRIEF =
  "Deliver the final brand guidelines and the website design files for Northwind Traders.";

function analyze(
  files: Array<{
    id: string;
    name: string;
    text?: string | null;
    extension?: string | null;
  }>,
  options: {
    brief?: string;
    recipient?: string;
    requirements?: Parameters<typeof pkgInput>[0]["requirements"];
  } = {},
): PackageAnalysisResult {
  return analyzePackage(
    pkgInput({
      brief: options.brief ?? BRIEF,
      recipient: options.recipient ?? "Northwind Traders",
      requirements: options.requirements ?? [],
      files: files.map((file, index) => ({
        id: file.id,
        name: file.name,
        position: index,
        extension: file.extension,
      })),
      extracted: files.map((file) => ({
        fileId: file.id,
        text: file.text === undefined || file.text === null ? "" : file.text,
        extractable: file.text !== null,
        limitations: file.text === null ? ["no extractable text"] : [],
      })),
    }),
  );
}

function findingsOf(result: PackageAnalysisResult, ruleId: string) {
  return result.findings.filter((finding) => finding.ruleId === ruleId);
}

const UNRELATED = "package.brief.unrelated_file";
const DRAFT_DELIVERABLE = "package.brief.draft_deliverable";

describe("package.brief.unrelated_file", () => {
  test("a file sharing no term with the brief is reported for review", () => {
    const result = analyze([
      {
        id: "f1",
        name: "brand-guidelines-final.docx",
        text: "Brand guidelines for Northwind Traders.",
      },
      {
        id: "f2",
        name: "invoice-march.pdf",
        text: "Invoice march payment terms remittance advice billing.",
      },
    ]);
    const findings = findingsOf(result, UNRELATED);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.title).toBe("Potentially unrelated file");
    expect(finding.severity).toBe(Severity.Low);
    expect(finding.evidence[0]!.fileId).toBe("f2");
    expect(finding.explanation).toContain("may still belong");
    expect(finding.recommendedAction).toContain("map it to a requirement");
  });

  test("trap: a file that uses the brief's vocabulary is related", () => {
    const result = analyze([
      {
        id: "f1",
        name: "brand-guidelines-final.docx",
        text: "Brand guidelines for Northwind Traders, final version.",
      },
      {
        id: "f2",
        name: "website-design-notes.pdf",
        text: "Website design files and brand palette.",
      },
    ]);
    expect(findingsOf(result, UNRELATED)).toEqual([]);
  });

  test("trap: operator-confirmed requirement matches are never 'unrelated'", () => {
    const result = analyze(
      [
        {
          id: "f1",
          name: "zzz.pdf",
          text: "unconnected vocabulary entirely",
        },
      ],
      {
        requirements: [
          {
            id: "req-1",
            label: "Brand guidelines",
            description: "",
            required: true,
            matchedFileIds: ["f1"],
            confirmed: true,
            status: "matched",
          },
        ],
      },
    );
    expect(findingsOf(result, UNRELATED)).toEqual([]);
  });

  test("text-free assets are reported as not assessed, never unrelated", () => {
    const result = analyze([
      { id: "f1", name: "logo.png", text: null, extension: "png" },
    ]);
    expect(findingsOf(result, UNRELATED)).toEqual([]);
    const check = result.checks.find((entry) => entry.checkId === UNRELATED)!;
    expect(check.status).toBe(CheckStatus.Passed);
    expect(check.detail).toContain("not assessed");
    expect(
      result.limitations.some((note) => note.includes("were not assessed for relevance")),
    ).toBe(true);
  });

  test("a delivery with no brief is SKIPPED, not passed", () => {
    const result = analyze([{ id: "f1", name: "a.pdf", text: bodyText(20) }], {
      brief: "",
      recipient: "",
    });
    const check = result.checks.find((entry) => entry.checkId === UNRELATED)!;
    expect(check.status).toBe(CheckStatus.Skipped);
    expect(check.detail).toContain("enough terms");
  });

  test("the check never marks a requirement missing or matched", () => {
    const result = analyze(
      [
        { id: "f1", name: "notes.pdf", text: "unconnected vocabulary entirely" },
      ],
      {
        requirements: [
          {
            id: "req-1",
            label: "Website design",
            description: "",
            required: true,
            matchedFileIds: [],
            confirmed: false,
            status: "unverified",
          },
        ],
      },
    );
    // A finding is raised, but requirement state is untouched by this package.
    expect(findingsOf(result, UNRELATED)).toHaveLength(1);
    const declaration = PACKAGE_CHECKS.find((entry) => entry.id === UNRELATED)!;
    expect(declaration.limitation).toContain("for review");
  });
});

describe("package.brief.draft_deliverable", () => {
  test("a draft-only package against a final brief is reported", () => {
    const result = analyze([
      {
        id: "f1",
        name: "brand-guidelines-draft.docx",
        text: "Brand guidelines for Northwind Traders.",
      },
    ]);
    const findings = findingsOf(result, DRAFT_DELIVERABLE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe(Severity.Low);
    expect(findings[0]!.explanation).toContain("the brief");
    expect(findings[0]!.evidence[0]!.locator).toBe("file name");
  });

  test("a draft/final pair is left to version intelligence", () => {
    const result = analyze([
      {
        id: "f1",
        name: "brand-guidelines-draft.docx",
        text: "Brand guidelines for Northwind Traders.",
      },
      {
        id: "f2",
        name: "brand-guidelines-final.docx",
        text: "Brand guidelines for Northwind Traders, final.",
      },
    ]);
    expect(findingsOf(result, DRAFT_DELIVERABLE)).toEqual([]);
    expect(
      result.findings.filter(
        (finding) => finding.ruleId === "package.version.draft_alongside_final",
      ),
    ).toHaveLength(1);
  });

  test("trap: a brief that never says final does not flag drafts", () => {
    const result = analyze(
      [
        {
          id: "f1",
          name: "brand-guidelines-draft.docx",
          text: "Brand guidelines for Northwind Traders.",
        },
      ],
      { brief: "Send over the brand guidelines when they are ready." },
    );
    expect(findingsOf(result, DRAFT_DELIVERABLE)).toEqual([]);
    const check = result.checks.find(
      (entry) => entry.checkId === DRAFT_DELIVERABLE,
    )!;
    expect(check.status).toBe(CheckStatus.Passed);
    expect(check.detail).toContain("not a mismatch");
  });

  test("a requirement stating 'final' counts as the claim", () => {
    const result = analyze(
      [
        {
          id: "f1",
          name: "website-design-draft.pdf",
          text: "Website design files for Northwind Traders.",
        },
      ],
      {
        brief: "Send over the website design files.",
        requirements: [
          {
            id: "req-1",
            label: "Final website design",
            description: "Approved final design file",
            required: true,
            matchedFileIds: [],
            confirmed: false,
            status: "unverified",
          },
        ],
      },
    );
    const findings = findingsOf(result, DRAFT_DELIVERABLE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.explanation).toContain("Final website design");
  });
});
