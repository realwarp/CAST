/**
 * Cross-file consistency tests (Checkpoint D).
 *
 * Each rule is exercised twice: once on evidence that should produce exactly
 * one finding (with both file ids in the evidence), and once on a
 * false-positive trap that must stay quiet — legal-suffix variants, one
 * company with two contacts, one number written two ways, ambiguous dates,
 * placeholders, and free prose.
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, Severity } from "@cast/shared";
import { analyzePackage, type PackageAnalysisResult } from "../index.js";
import { pkgInput } from "../testing.js";

interface TextFile {
  id: string;
  name: string;
  text: string;
  metadata?: Record<string, string> | null;
}

function analyze(
  files: TextFile[],
  options: {
    recipient?: string;
    brief?: string;
    limits?: Record<string, number>;
  } = {},
): PackageAnalysisResult {
  return analyzePackage(
    pkgInput({
      files: files.map((file, index) => ({
        id: file.id,
        name: file.name,
        position: index,
      })),
      extracted: files.map((file) => ({
        fileId: file.id,
        text: file.text,
        metadata: file.metadata as never,
      })),
      recipient: options.recipient,
      brief: options.brief,
      limits: options.limits,
    }),
  );
}

function findingsOf(result: PackageAnalysisResult, ruleId: string) {
  return result.findings.filter((finding) => finding.ruleId === ruleId);
}

function checkOf(result: PackageAnalysisResult, ruleId: string) {
  const check = result.checks.find((entry) => entry.checkId === ruleId);
  if (!check) throw new Error(`missing check ${ruleId}`);
  return check;
}

/* ------------------------------------------------------------------ */
/* identity                                                            */
/* ------------------------------------------------------------------ */

describe("package.identity.client_conflict", () => {
  const RULE = "package.identity.client_conflict";

  test("two files naming different clients produce one high finding", () => {
    const result = analyze([
      { id: "f1", name: "proposal.pdf", text: "Client: Northwind Traders" },
      { id: "f2", name: "budget.xlsx", text: "Prepared for: Contoso Design" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);

    const finding = findings[0]!;
    expect(finding.severity).toBe(Severity.High);
    expect(finding.fileId).toBeNull();
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual(["f2", "f1"]);
    expect(finding.evidence.map((entry) => entry.locator)).toEqual([
      "page 1, line 1",
      "page 1, line 1",
    ]);
    expect(finding.evidence[0]!.excerpt).toContain("Contoso Design");
    expect(finding.evidence[1]!.excerpt).toContain("Northwind Traders");
    expect(finding.explanation).toContain("different clients");
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Findings);
  });

  test("trap: legal suffixes and address tails are the same client", () => {
    const result = analyze([
      { id: "f1", name: "proposal.pdf", text: "Client: Northwind Traders Ltd." },
      {
        id: "f2",
        name: "budget.xlsx",
        text: "Prepared for: NORTHWIND TRADERS, 1 Main Street",
      },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Passed);
  });

  test("document properties participate as a client statement", () => {
    const result = analyze([
      {
        id: "f1",
        name: "proposal.docx",
        text: "Body text without labels.",
        metadata: { company: "Contoso" },
      },
      { id: "f2", name: "budget.xlsx", text: "Client: Northwind Traders" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(
      findings[0]!.evidence.some(
        (entry) => entry.locator === "document properties (company)",
      ),
    ).toBe(true);
  });

  test("Company property vs Company property across files is not a conflict (weak evidence)", () => {
    const result = analyze([
      { id: "f1", name: "a.docx", text: "Body.", metadata: { company: "Cabinet Office" } },
      { id: "f2", name: "b.docx", text: "Body.", metadata: { company: "Defra" } },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Passed);
  });

  test("Company property vs a labelled client in the SAME file is not a conflict", () => {
    const result = analyze([
      {
        id: "f1",
        name: "a.docx",
        text: "Client: Northwind Traders",
        metadata: { company: "Contoso" },
      },
      { id: "f2", name: "b.docx", text: "Body." },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });

  test("a labelled client is kept even when the same file's Company property has the same name", () => {
    const result = analyze([
      {
        id: "f1",
        name: "a.docx",
        text: "Client: Northwind Traders",
        metadata: { company: "Northwind Traders" },
      },
      { id: "f2", name: "b.docx", text: "Client: Contoso" },
    ]);
    expect(findingsOf(result, RULE)).toHaveLength(1);
  });

  test("trap: placeholders and free prose never create a client", () => {
    const result = analyze([
      { id: "f1", name: "template.docx", text: "Client: [Client name]" },
      {
        id: "f2",
        name: "notes.pdf",
        text: "Northwind Traders asked about Contoso last week.",
      },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(checkOf(result, RULE).detail).toContain("no labeled client");
  });
});

describe("package.identity.recipient_mismatch", () => {
  const RULE = "package.identity.recipient_mismatch";

  test("a stated client that contradicts the delivery recipient is reported", () => {
    const result = analyze(
      [{ id: "f1", name: "proposal.pdf", text: "Client: Contoso Design" }],
      { recipient: "Northwind Traders" },
    );
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe(Severity.Medium);
    expect(findings[0]!.explanation).toContain("Northwind Traders");
    expect(findings[0]!.evidence[0]!.fileId).toBe("f1");
  });

  test("trap: the declared recipient's own name is not a mismatch", () => {
    const result = analyze(
      [{ id: "f1", name: "proposal.pdf", text: "Addressed to: northwind traders" }],
      { recipient: "Northwind Traders Ltd" },
    );
    expect(findingsOf(result, RULE)).toEqual([]);
  });

  test("a Company property alone never mismatches the recipient (weak evidence)", () => {
    const result = analyze(
      [{ id: "f1", name: "a.docx", text: "Body.", metadata: { company: "Cabinet Office" } }],
      { recipient: "Northwind Traders" },
    );
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Passed);
  });

  test("a labelled client still mismatches when a Company property is also present", () => {
    const result = analyze(
      [
        { id: "f1", name: "a.docx", text: "Client: Contoso Design", metadata: { company: "Cabinet Office" } },
      ],
      { recipient: "Northwind Traders" },
    );
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(
      findings[0]!.evidence.some((e) => e.locator === "document properties (company)"),
    ).toBe(false);
  });

  test("no declared recipient is SKIPPED, never silently passed", () => {
    const result = analyze(
      [{ id: "f1", name: "proposal.pdf", text: "Client: Contoso" }],
      { recipient: "" },
    );
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Skipped);
    expect(checkOf(result, RULE).detail).toContain("no declared recipient");
    expect(findingsOf(result, RULE)).toEqual([]);
  });
});

describe("package.identity.project_conflict", () => {
  const RULE = "package.identity.project_conflict";

  test("different labeled projects conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Project: Atlas Rebrand" },
      { id: "f2", name: "b.pdf", text: "Project name: Beacon Website" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence).toHaveLength(2);
  });

  test("trap: one project stated twice is not a conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Project: Atlas Rebrand" },
      { id: "f2", name: "b.pdf", text: "Project: atlas rebrand" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* dates                                                               */
/* ------------------------------------------------------------------ */

describe("package.dates.deadline_conflict", () => {
  const RULE = "package.dates.deadline_conflict";

  test("different labeled deadlines conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Deadline: 15 November 2026" },
      { id: "f2", name: "b.xlsx", text: "Delivery date: 2026-12-01" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe(Severity.Medium);
    expect(findings[0]!.evidence.map((entry) => entry.fileId)).toEqual(["f1", "f2"]);
  });

  test("trap: the same day written differently is not a conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Deadline: 15 November 2026" },
      { id: "f2", name: "b.xlsx", text: "Due date: 2026-11-15" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });

  test("ambiguous dates are reported as a limitation, not compared", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Deadline: 03/04/2026" },
      { id: "f2", name: "b.xlsx", text: "Deadline: 05/06/2026" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(
      result.limitations.filter((note) => note.includes("ambiguous")).length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("package.dates.metadata_conflict", () => {
  const RULE = "package.dates.metadata_conflict";

  test("a final older than its draft is reported at low severity", () => {
    const result = analyze([
      {
        id: "f1",
        name: "proposal-final.docx",
        text: "Body.",
        metadata: { modified: "2026-10-01T09:00:00Z" },
      },
      {
        id: "f2",
        name: "proposal-draft.docx",
        text: "Body.",
        metadata: { modified: "2026-10-20T09:00:00Z" },
      },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe(Severity.Low);
    expect(findings[0]!.title).toBe(
      "Metadata dates are inconsistent with the stated revision order",
    );
    expect(findings[0]!.evidence.map((entry) => entry.locator)).toEqual([
      "document properties (modified)",
      "document properties (modified)",
    ]);
  });

  test("the expected order is not a finding", () => {
    const result = analyze([
      {
        id: "f1",
        name: "proposal-final.docx",
        text: "Body.",
        metadata: { modified: "2026-10-20T09:00:00Z" },
      },
      {
        id: "f2",
        name: "proposal-draft.docx",
        text: "Body.",
        metadata: { modified: "2026-10-01T09:00:00Z" },
      },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });

  test("no readable metadata is UNSUPPORTED, never a pass", () => {
    const result = analyze([{ id: "f1", name: "a.pdf", text: "Body." }]);
    expect(checkOf(result, RULE).status).toBe(CheckStatus.Unsupported);
  });
});

/* ------------------------------------------------------------------ */
/* contacts                                                            */
/* ------------------------------------------------------------------ */

describe("package.contacts.email_conflict", () => {
  const RULE = "package.contacts.email_conflict";

  test("contact addresses at different organizations conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Email: alex@northwind.example" },
      { id: "f2", name: "b.pdf", text: "Contact email: sam@contoso.example" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence).toHaveLength(2);
    expect(findings[0]!.explanation).toContain("2 different domains");
  });

  test("trap: two people at one company are not a conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Email: alex@northwind.example" },
      { id: "f2", name: "b.pdf", text: "Email: sam@northwind.example" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });
});

describe("package.contacts.phone_conflict", () => {
  const RULE = "package.contacts.phone_conflict";

  test("different labeled numbers conflict", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Phone: +44 20 7946 0011" },
      { id: "f2", name: "b.pdf", text: "Tel: +44 161 496 0000" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
  });

  test("trap: one number written two ways is one number", () => {
    const result = analyze([
      { id: "f1", name: "a.pdf", text: "Phone: +44 (0)20 7946 0011" },
      { id: "f2", name: "b.pdf", text: "Tel: 020 7946 0011" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* financial                                                           */
/* ------------------------------------------------------------------ */

describe("package.financial.total_conflict", () => {
  const RULE = "package.financial.total_conflict";

  test("different totals in one currency conflict", () => {
    const result = analyze([
      { id: "f1", name: "quote.pdf", text: "Total: $12,500.00" },
      { id: "f2", name: "budget.xlsx", text: "Grand total: $11,900.00" },
    ]);
    const findings = findingsOf(result, RULE);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe(Severity.Medium);
  });

  test("trap: the same total written differently agrees", () => {
    const result = analyze([
      { id: "f1", name: "quote.pdf", text: "Total: $12,500.00" },
      { id: "f2", name: "budget.xlsx", text: "Amount due: USD 12,500" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
  });

  test("different currencies are not a total conflict", () => {
    const result = analyze([
      { id: "f1", name: "quote.pdf", text: "Total: $12,500.00" },
      { id: "f2", name: "budget.xlsx", text: "Total: €12,500.00" },
    ]);
    expect(findingsOf(result, RULE)).toEqual([]);
    expect(findingsOf(result, "package.financial.currency_mismatch")).toHaveLength(
      1,
    );
  });
});
