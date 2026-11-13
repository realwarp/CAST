/**
 * Checkpoint F — restricted-term content scanning.
 *
 * The contract under test:
 *  - only genuinely extracted text is scanned, case-insensitively, with
 *    Unicode NFKD normalization and combining marks removed;
 *  - hits carry a finding (restricted.term) with evidence file+location;
 *  - anything that cannot be scanned produces a limitation finding
 *    (restricted.scan), never silence;
 *  - excerpts come from normalized text and say so.
 */
import { describe, expect, test } from "bun:test";
import {
  buildDocx,
  buildPdf,
  buildPng,
  buildPptx,
  buildXlsx,
} from "@cast/synth";
import { FindingCategory, InspectionKind, Severity } from "@cast/shared";
import {
  normalizeForRestrictedScan,
  RESTRICTED_SCAN_RULE,
  RESTRICTED_SCAN_SOURCE,
  RESTRICTED_TERM_RULE,
  scanRestrictedTerms,
} from "./restricted";

const META = { fileId: "file-1", fileName: "x.txt", extension: "txt" };

function metaFor(fileName: string, extension: string) {
  return { fileId: fileName, fileName, extension };
}

describe("normalizeForRestrictedScan", () => {
  test("lowercases and strips diacritics via NFKD", () => {
    expect(normalizeForRestrictedScan("Café Über NAÏVE")).toBe(
      "cafe uber naive",
    );
  });

  test("collapses all whitespace runs to single spaces", () => {
    expect(normalizeForRestrictedScan("a\t b\r\n\nc   d")).toBe("a b c d");
  });

  test("handles precomposed vs combining sequences identically", () => {
    expect(normalizeForRestrictedScan("é")).toBe(normalizeForRestrictedScan("e\u0301"));
  });
});

describe("scanRestrictedTerms — plain text", () => {
  test("finds a term case-insensitively across lines with line locators", async () => {
    const bytes = new TextEncoder().encode(
      "hello world\nthe BLUEFIN codename is sensitive\nbye",
    );
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("notes.txt", "txt"),
      ["bluefin"],
    );
    expect(limitations).toEqual([]);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.ruleId).toBe(RESTRICTED_TERM_RULE);
    expect(finding.category).toBe(FindingCategory.PersonalData);
    expect(finding.severity).toBe(Severity.High);
    expect(finding.reviewRequired).toBe(true);
    expect(finding.kind).toBe(InspectionKind.Verified);
    expect(finding.evidence[0]?.locator).toBe("line 2");
    expect(finding.evidence[0]?.source).toBe(RESTRICTED_SCAN_SOURCE);
    expect(finding.explanation).toContain("appears 1 time(s)");
    expect(finding.explanation).toContain("normalized text");
  });

  test("a clean file produces no findings and no limitations", async () => {
    const bytes = new TextEncoder().encode("nothing sensitive here");
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("clean.md", "md"),
      ["bluefin", "zenith"],
    );
    expect(findings).toEqual([]);
    expect(limitations).toEqual([]);
  });

  test("diacritic-insensitive matching: term matches accented content", async () => {
    const bytes = new TextEncoder().encode("le cafe bleu allergen");
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("doc.txt", "txt"),
      ["café"],
    );
    expect(findings).toHaveLength(1);
  });

  test("evidence is capped at 5 but the explanation records the true total", async () => {
    const line = "bluefin\n".repeat(9);
    const bytes = new TextEncoder().encode(line);
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("rep.txt", "txt"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence.length).toBe(5);
    expect(findings[0]!.explanation).toContain("appears 9 time(s)");
  });

  test("an empty term list is a no-op", async () => {
    const bytes = new TextEncoder().encode("bluefin");
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("rep.txt", "txt"),
      [],
    );
    expect(findings).toEqual([]);
    expect(limitations).toEqual([]);
  });

  test("terms shorter than 2 normalized characters are skipped with a limitation note", async () => {
    const bytes = new TextEncoder().encode("a b c bluefin");
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("rep.txt", "txt"),
      ["a", "bluefin"],
    );
    expect(limitations.some((l) => l.includes("too short"))).toBe(true);
    expect(findings.some((f) => f.ruleId === RESTRICTED_TERM_RULE)).toBe(true);
  });
});

describe("scanRestrictedTerms — office and pdf formats", () => {
  test("docx: paragraph text is extracted and located", async () => {
    const bytes = new Uint8Array(buildDocx({ text: "the bluefin plan" }));
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("plan.docx", "docx"),
      ["BLUEFIN"],
    );
    expect(limitations).toEqual([]);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence[0]?.locator).toContain("word/document.xml");
    expect(findings[0]!.evidence[0]?.locator).toContain("paragraph 1");
  });

  test("pptx: slide text is extracted and located", async () => {
    const bytes = new Uint8Array(
      buildPptx({ slides: [{ text: "launch the BLUEFIN initiative" }] }),
    );
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("deck.pptx", "pptx"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence[0]?.locator).toContain("ppt/slides/slide1.xml");
  });

  test("xlsx: inline string cells are extracted and located by cell reference", async () => {
    const bytes = new Uint8Array(buildXlsx({ sheets: [{ text: "bluefin budget" }] }));
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("budget.xlsx", "xlsx"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence[0]?.locator).toContain("xl/worksheets/sheet1.xml");
  });

  test("pdf: page text is extracted and located by page number", async () => {
    const bytes = new Uint8Array(buildPdf({ text: "Project BLUEFIN overview" }));
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("overview.pdf", "pdf"),
      ["bluefin"],
    );
    expect(limitations).toEqual([]);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence[0]?.locator).toBe("page 1");
  });

  test("an encrypted/unreadable pdf yields a limitation finding, never silence", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02]); // "%PDF" garbage
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("broken.pdf", "pdf"),
      ["bluefin"],
    );
    expect(findings.some((f) => f.ruleId === RESTRICTED_SCAN_RULE)).toBe(true);
    expect(limitations.length).toBeGreaterThan(0);
  });
});

describe("scanRestrictedTerms — un-inspectable content records limitations", () => {
  test("an image yields a limitation finding and no term findings", async () => {
    const bytes = new Uint8Array(buildPng({}));
    const { findings, limitations } = await scanRestrictedTerms(
      bytes,
      metaFor("photo.png", "png"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe(RESTRICTED_SCAN_RULE);
    expect(findings[0]!.reviewRequired).toBe(true);
    expect(findings[0]!.limitation).toBeTruthy();
    expect(limitations.length).toBeGreaterThan(0);
  });

  test("a legacy binary office file yields a limitation finding", async () => {
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("old.doc", "doc"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe(RESTRICTED_SCAN_RULE);
  });

  test("an unknown extension with binary bytes yields a limitation finding", async () => {
    const bytes = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x00, 0xff]);
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("mystery.xyz", "xyz"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe(RESTRICTED_SCAN_RULE);
    expect(findings[0]!.explanation).toContain("binary");
  });

  test("an unknown extension with no extension at all yields a limitation finding", async () => {
    const bytes = new TextEncoder().encode("plain text without a name hint");
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("noext", ""),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe(RESTRICTED_SCAN_RULE);
  });

  test("a corrupt docx (not a zip) yields a limitation finding", async () => {
    const bytes = new TextEncoder().encode("this is definitely not a zip package");
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("fake.docx", "docx"),
      ["bluefin"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe(RESTRICTED_SCAN_RULE);
  });

  test("invalid UTF-8 plain text yields a limitation finding", async () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0xfd, 0x80, 0x81, 0x82]);
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("bad.txt", "txt"),
      ["bluefin"],
    );
    expect(findings.some((f) => f.ruleId === RESTRICTED_SCAN_RULE)).toBe(true);
  });
});

describe("scanRestrictedTerms — svg", () => {
  test("svg text elements are extracted; raw markup scan catches attributes", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><title>bluefin assets</title><metadata>client=BLUEFIN</metadata></svg>`;
    const bytes = new TextEncoder().encode(svg);
    const { findings } = await scanRestrictedTerms(
      bytes,
      metaFor("logo.svg", "svg"),
      ["bluefin"],
    );
    expect(findings.length).toBeGreaterThanOrEqual(1);
    expect(findings.every((f) => f.ruleId === RESTRICTED_TERM_RULE)).toBe(true);
  });
});
