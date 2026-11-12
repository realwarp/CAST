import { describe, expect, test } from "bun:test";
import {
  CreateDeliveryInputSchema,
  EvidenceSchema,
  FindingInputSchema,
  FindingSchema,
  RequirementSchema,
  Severity,
  FindingCategory,
  InspectionKind,
} from "./index";

describe("FindingSchema", () => {
  test("accepts a well-formed verified finding and defaults status to open", () => {
    const parsed = FindingInputSchema.parse({
      ruleId: "pdf.metadata.author",
      fileId: "f_1",
      fileName: "proposal.pdf",
      category: FindingCategory.Metadata,
      severity: Severity.Medium,
      confidence: 0.95,
      title: "Author metadata present",
      explanation: "The PDF declares author 'John Doe'.",
      evidence: [
        {
          fileId: "f_1",
          locator: "/Info /Author",
          excerpt: "John Doe",
          source: "pdf-info",
        },
      ],
      recommendedAction: "Confirm the author should be visible to the client.",
      reviewRequired: true,
      kind: InspectionKind.Verified,
      limitation: null,
    });
    const finding = FindingSchema.parse({ id: "finding_1", ...parsed });
    expect(finding.status).toBe("open");
    expect(finding.kind).toBe("verified");
  });

  test("rejects confidence outside 0..1", () => {
    expect(() =>
      FindingInputSchema.parse({
        ruleId: "x",
        fileId: null,
        fileName: null,
        category: FindingCategory.Anomaly,
        severity: Severity.Low,
        confidence: 1.5,
        title: "t",
        explanation: "e",
        evidence: [],
        recommendedAction: "a",
        reviewRequired: false,
        kind: InspectionKind.Verified,
      }),
    ).toThrow();
  });

  test("rejects an unknown severity", () => {
    expect(() =>
      FindingInputSchema.parse({
        ruleId: "x",
        fileId: null,
        fileName: null,
        category: FindingCategory.Anomaly,
        severity: "catastrophic",
        confidence: 0.5,
        title: "t",
        explanation: "e",
        evidence: [],
        recommendedAction: "a",
        reviewRequired: false,
        kind: InspectionKind.Verified,
      }),
    ).toThrow();
  });
});

describe("EvidenceSchema", () => {
  test("requires a source", () => {
    expect(() => EvidenceSchema.parse({ fileId: "f" })).toThrow();
    expect(
      EvidenceSchema.parse({ fileId: "f", source: "xlsx-sheet-visibility" })
        .source,
    ).toBe("xlsx-sheet-visibility");
  });
});

describe("RequirementSchema", () => {
  test("defaults required=true and empty matches", () => {
    const r = RequirementSchema.parse({ id: "r1", label: "Logo assets" });
    expect(r.required).toBe(true);
    expect(r.matchedFileIds).toEqual([]);
    expect(r.confirmed).toBe(false);
  });
});

describe("CreateDeliveryInputSchema", () => {
  test("requires name and recipient", () => {
    expect(() => CreateDeliveryInputSchema.parse({})).toThrow();
    const ok = CreateDeliveryInputSchema.parse({
      name: "ACME branding",
      recipient: "ACME Corp",
    });
    expect(ok.demo).toBe(false);
    expect(ok.restrictedTerms).toEqual([]);
  });

  test("rejects empty name", () => {
    expect(() =>
      CreateDeliveryInputSchema.parse({ name: "", recipient: "x" }),
    ).toThrow();
  });
});
