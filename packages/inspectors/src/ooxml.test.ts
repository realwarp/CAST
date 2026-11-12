import { describe, expect, test } from "bun:test";
import { CheckStatus } from "@cast/shared";
import {
  buildDocx,
  buildPptx,
  buildXlsx,
  REL,
  type DocxSpec,
  type PptxSpec,
  type XlsxSpec,
} from "@cast/synth";
import { BufferFile, type FileInspection } from "./framework.js";
import { DOCX_RULES, PPTX_RULES, XLSX_RULES, docxInspector, pptxInspector, xlsxInspector } from "./ooxml.js";

/**
 * Adversarial OOXML inspector tests.
 *
 * Fixtures are built by `@cast/synth` (docs/DECISIONS.md D10/D11): the package
 * really contains a comment, a tracked change, a hidden sheet, a macro project,
 * a malformed part. The inspector has to discover the condition itself.
 *
 * Pinned properties:
 * 1. A clean package verifies every declared capability.
 * 2. Each risky construct produces a finding with evidence from the part.
 * 3. Failure to establish a property (missing content types, duplicate entries,
 *    malformed XML, unreadable container) downgrades the affected checks and
 *    leaves coverage incomplete - never a silent pass.
 */

const DOCX_CAP = {
  parse: "docx.parse",
  structure: "docx.structure",
  metadata: "docx.metadata",
  comments: "docx.comments",
  revisions: "docx.revisions",
  hiddenContent: "docx.hidden_content",
  externalLinks: "docx.external_links",
  embeddedObjects: "docx.embedded_objects",
  macros: "docx.macros",
  xml: "docx.xml",
} as const;

const XLSX_CAP = {
  parse: "xlsx.parse",
  structure: "xlsx.structure",
  metadata: "xlsx.metadata",
  comments: "xlsx.comments",
  hiddenContent: "xlsx.hidden_content",
  externalLinks: "xlsx.external_links",
  embeddedObjects: "xlsx.embedded_objects",
  macros: "xlsx.macros",
  xml: "xlsx.xml",
} as const;

const PPTX_CAP = {
  parse: "pptx.parse",
  structure: "pptx.structure",
  metadata: "pptx.metadata",
  comments: "pptx.comments",
  hiddenContent: "pptx.hidden_content",
  notes: "pptx.notes",
  externalLinks: "pptx.external_links",
  embeddedObjects: "pptx.embedded_objects",
  macros: "pptx.macros",
  xml: "pptx.xml",
} as const;

async function inspectDocx(spec: DocxSpec): Promise<FileInspection> {
  const buffer = buildDocx(spec);
  return docxInspector.inspect(
    new BufferFile(
      { fileId: "docx-1", fileName: "fixture.docx", extension: "docx", size: buffer.length },
      new Uint8Array(buffer),
    ),
  );
}

async function inspectXlsx(spec: XlsxSpec): Promise<FileInspection> {
  const buffer = buildXlsx(spec);
  return xlsxInspector.inspect(
    new BufferFile(
      { fileId: "xlsx-1", fileName: "fixture.xlsx", extension: "xlsx", size: buffer.length },
      new Uint8Array(buffer),
    ),
  );
}

async function inspectPptx(spec: PptxSpec): Promise<FileInspection> {
  const buffer = buildPptx(spec);
  return pptxInspector.inspect(
    new BufferFile(
      { fileId: "pptx-1", fileName: "fixture.pptx", extension: "pptx", size: buffer.length },
      new Uint8Array(buffer),
    ),
  );
}

function status(result: FileInspection, capability: string): CheckStatus {
  const check = result.checks.find((entry) => entry.capability === capability);
  if (!check) throw new Error(`no check result for ${capability}`);
  return check.status;
}

function detail(result: FileInspection, capability: string): string {
  return result.checks.find((entry) => entry.capability === capability)?.detail ?? "";
}

function ruleIds(result: FileInspection): string[] {
  return result.findings.map((finding) => finding.ruleId);
}

function finding(result: FileInspection, ruleId: string) {
  const match = result.findings.find((entry) => entry.ruleId === ruleId);
  if (!match) throw new Error(`no finding ${ruleId}; got ${ruleIds(result).join(", ") || "(none)"}`);
  return match;
}

function expectComplete(result: FileInspection): void {
  expect(result.coverage.complete).toBe(true);
  expect(result.coverage.unverified).toEqual([]);
  expect((result.coverage.counts[CheckStatus.Passed] ?? 0) + (result.coverage.counts[CheckStatus.Findings] ?? 0)).toBe(
    result.coverage.declared,
  );
}

function expectNoFakePass(result: FileInspection, capabilities: readonly string[]): void {
  for (const capability of capabilities) {
    const value = status(result, capability);
    expect(value === CheckStatus.Passed).toBe(false);
  }
}

/** Content checks that must never pass when the package identity is unknown. */
const DOCX_CONTENT = [
  DOCX_CAP.metadata,
  DOCX_CAP.comments,
  DOCX_CAP.revisions,
  DOCX_CAP.hiddenContent,
  DOCX_CAP.externalLinks,
  DOCX_CAP.embeddedObjects,
  DOCX_CAP.macros,
] as const;

const PPTX_CONTENT = [
  PPTX_CAP.metadata,
  PPTX_CAP.comments,
  PPTX_CAP.hiddenContent,
  PPTX_CAP.notes,
  PPTX_CAP.externalLinks,
  PPTX_CAP.embeddedObjects,
  PPTX_CAP.macros,
] as const;

const CLEAN = { core: {}, app: {} } as const;

/* ------------------------------------------------------------------ */
/* DOCX                                                               */
/* ------------------------------------------------------------------ */

describe("DOCX inspector", () => {
  test("clean document: all ten capabilities verified", async () => {
    const result = await inspectDocx({ ...CLEAN, text: "Delivery scope" });
    expect(result.verifiedFormat).toBe("docx");
    expect(result.checks).toHaveLength(Object.values(DOCX_CAP).length);
    for (const capability of Object.values(DOCX_CAP)) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expect(result.findings).toHaveLength(0);
    expectComplete(result);
  });

  test("metadata: author, editor, company and manager become findings with evidence", async () => {
    const result = await inspectDocx({
      core: {
        creator: "Dana Scully",
        lastModifiedBy: "Fox Mulder",
        created: "2024-03-04T05:06:07Z",
        modified: "2024-03-05T05:06:07Z",
        revision: "7",
      },
      app: { company: "Acme Holdings", manager: "Walter Skinner", application: "Word", appVersion: "16" },
    });
    expect(status(result, DOCX_CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, DOCX_RULES.metadataAuthor).evidence[0]?.excerpt).toContain("Dana Scully");
    expect(finding(result, DOCX_RULES.metadataLastModifiedBy).evidence[0]?.excerpt).toContain("Fox Mulder");
    expect(finding(result, DOCX_RULES.metadataCompany).evidence[0]?.excerpt).toContain("Acme Holdings");
    expect(finding(result, DOCX_RULES.metadataManager).evidence[0]?.excerpt).toContain("Walter Skinner");
    expect(ruleIds(result)).toContain(DOCX_RULES.metadataTimestamps);
    expect(result.coverage.complete).toBe(true);
  });

  test("comments: text and author are reported verbatim from the comment part", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      comments: [
        { author: "Priya Nair", date: "2024-04-01T10:00:00Z", text: "Do not ship this price list" },
      ],
    });
    expect(status(result, DOCX_CAP.comments)).toBe(CheckStatus.Findings);
    const comment = finding(result, DOCX_RULES.commentsComment);
    expect(comment.title).toContain("Priya Nair");
    expect(comment.evidence.some((entry) => entry.excerpt === "Do not ship this price list")).toBe(true);
    expect(comment.evidence.some((entry) => entry.excerpt === "Priya Nair")).toBe(true);
    expect(result.coverage.complete).toBe(true);
  });

  test("tracked changes: deleted text stays recoverable and is used as evidence", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      trackedChange: { author: "Sam Okoro", deletedText: "old confidential total", insertedText: "new total" },
    });
    expect(status(result, DOCX_CAP.revisions)).toBe(CheckStatus.Findings);
    const revision = finding(result, DOCX_RULES.revisionsTrackedChanges);
    expect(revision.evidence[0]?.excerpt).toBe("deleted: old confidential total");
    expect(revision.evidence.some((entry) => entry.excerpt === "Sam Okoro")).toBe(true);
    expect(result.coverage.complete).toBe(true);
  });

  test("hidden text: runs marked vanish are reported with their text", async () => {
    const result = await inspectDocx({ ...CLEAN, hiddenText: "internal-only sentence" });
    expect(status(result, DOCX_CAP.hiddenContent)).toBe(CheckStatus.Findings);
    const hidden = finding(result, DOCX_RULES.hiddenText);
    expect(hidden.evidence[0]?.excerpt).toBe("internal-only sentence");
  });

  test("external relationships: URL is recorded but never fetched", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      mainRelationships: [
        { id: "rIdLink", type: REL.hyperlink, target: "https://intranet.acme.example/pricing", external: true },
      ],
    });
    expect(status(result, DOCX_CAP.externalLinks)).toBe(CheckStatus.Findings);
    const link = finding(result, DOCX_RULES.externalRelationship);
    expect(link.evidence[0]?.excerpt).toBe("https://intranet.acme.example/pricing");
    expect(link.explanation).toContain("not opened or fetched");
  });

  test("embedded object: reported as out-of-scope content, never opened", async () => {
    const result = await inspectDocx({ ...CLEAN, embeddedObject: true });
    expect(status(result, DOCX_CAP.embeddedObjects)).toBe(CheckStatus.Findings);
    expect(finding(result, DOCX_RULES.embeddedObject).evidence[0]?.locator).toBe(
      "word/embeddings/oleObject1.bin",
    );
    expect(status(result, DOCX_CAP.macros)).toBe(CheckStatus.Passed);
  });

  test("macros: vbaProject and ActiveX parts are findings", async () => {
    const result = await inspectDocx({ ...CLEAN, macros: true, activeX: true });
    expect(status(result, DOCX_CAP.macros)).toBe(CheckStatus.Findings);
    expect(ruleIds(result)).toContain(DOCX_RULES.macroVbaProject);
    expect(ruleIds(result)).toContain(DOCX_RULES.macroActiveX);
  });

  test("malformed part: xml check fails and coverage stays incomplete", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      parts: [{ name: "word/styles.xml", data: "<w:styles><w:style>" }],
    });
    expect(status(result, DOCX_CAP.xml)).toBe(CheckStatus.Failed);
    expect(finding(result, DOCX_RULES.xmlMalformed).evidence[0]?.locator).toBe("word/styles.xml");
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toContain(DOCX_CAP.xml);
  });

  test("non-ZIP bytes: parse fails, every content check is unsupported", async () => {
    const bytes = new TextEncoder().encode("this is not a docx at all");
    const result = await docxInspector.inspect(
      new BufferFile(
        { fileId: "docx-x", fileName: "fake.docx", extension: "docx", size: bytes.length },
        bytes,
      ),
    );
    expect(result.verifiedFormat).toBeNull();
    expect(status(result, DOCX_CAP.parse)).toBe(CheckStatus.Failed);
    expectNoFakePass(
      result,
      Object.values(DOCX_CAP).filter((capability) => capability !== DOCX_CAP.parse),
    );
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.length).toBeGreaterThan(0);
    expect(finding(result, DOCX_RULES.parseNotZip).evidence[0]?.excerpt).toContain("this is not a docx");
  });

  test("encrypted entry: container is refused and content stays unverified", async () => {
    const encrypted = buildDocx({
      ...CLEAN,
      zipEntryOverrides: { "word/document.xml": { encryptedFlag: true } },
    });
    const result = await docxInspector.inspect(
      new BufferFile(
        { fileId: "docx-e", fileName: "secret.docx", extension: "docx", size: encrypted.length },
        new Uint8Array(encrypted),
      ),
    );
    expect(status(result, DOCX_CAP.parse)).toBe(CheckStatus.Failed);
    expect(ruleIds(result)).toContain(DOCX_RULES.parseEncrypted);
    expect(result.coverage.complete).toBe(false);
    expectNoFakePass(result, Object.values(DOCX_CAP).filter((id) => id !== DOCX_CAP.parse));
  });

  test("missing [Content_Types].xml: format cannot be established", async () => {
    const result = await inspectDocx({ ...CLEAN, omitContentTypes: true });
    expect(status(result, DOCX_CAP.parse)).toBe(CheckStatus.Failed);
    expect(ruleIds(result)).toContain(DOCX_RULES.parseInvalidContentTypes);
    expectNoFakePass(result, DOCX_CONTENT);
  });

  test("wrong main content type: a spreadsheet body is not accepted as a Word document", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      mainContentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    });
    expect(status(result, DOCX_CAP.parse)).toBe(CheckStatus.Failed);
    expect(ruleIds(result)).toContain(DOCX_RULES.parseWrongContentType);
  });

  test("duplicate main part: ambiguity is a failure, not a pass", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      duplicateParts: [{ name: "word/document.xml", data: "<w:document/>" }],
    });
    expect(status(result, DOCX_CAP.parse)).toBe(CheckStatus.Failed);
    expect(ruleIds(result)).toContain(DOCX_RULES.parseAmbiguousMainPart);
    expect(result.coverage.complete).toBe(false);
  });

  test("dangling relationship target: structure reports it", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      mainRelationships: [{ id: "rIdGhost", type: REL.image, target: "media/missing.png" }],
    });
    expect(status(result, DOCX_CAP.structure)).toBe(CheckStatus.Findings);
    expect(ruleIds(result)).toContain(DOCX_RULES.structureMissingTarget);
    expect(finding(result, DOCX_RULES.structureMissingTarget).evidence[0]?.excerpt).toBe(
      "media/missing.png",
    );
  });

  test("relationship escaping the package is a high-severity structure finding", async () => {
    const result = await inspectDocx({
      ...CLEAN,
      mainRelationships: [{ id: "rIdEscape", type: REL.image, target: "../../etc/passwd" }],
    });
    const escape = finding(result, DOCX_RULES.structureRelationshipEscape);
    expect(escape.severity).toBe("high");
    expect(escape.evidence[0]?.excerpt).toBe("../../etc/passwd");
  });

  test("extensionless package: content types decide which inspector claims it", async () => {
    const buffer = buildDocx({ ...CLEAN, text: "hello" });
    const file = new BufferFile(
      { fileId: "docx-ext", fileName: "package.bin", extension: null, size: buffer.length },
      new Uint8Array(buffer),
    );
    expect(await docxInspector.accepts(file)).toBe(true);
    expect(await xlsxInspector.accepts(file)).toBe(false);
    expect(await pptxInspector.accepts(file)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* XLSX                                                               */
/* ------------------------------------------------------------------ */

describe("XLSX inspector", () => {
  test("clean workbook: all nine capabilities verified", async () => {
    const result = await inspectXlsx({ ...CLEAN, sheets: [{ name: "Summary", text: "Total" }] });
    expect(result.verifiedFormat).toBe("xlsx");
    expect(result.checks).toHaveLength(Object.values(XLSX_CAP).length);
    for (const capability of Object.values(XLSX_CAP)) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expect(result.findings).toHaveLength(0);
    expectComplete(result);
  });

  test("hidden and very hidden sheets are distinguished", async () => {
    const result = await inspectXlsx({
      ...CLEAN,
      sheets: [
        { name: "Public" },
        { name: "Cost model", state: "hidden" },
        { name: "Acquisition", state: "veryHidden" },
      ],
    });
    expect(status(result, XLSX_CAP.hiddenContent)).toBe(CheckStatus.Findings);
    const hidden = result.findings.filter((entry) => entry.ruleId === XLSX_RULES.hiddenSheet);
    expect(hidden).toHaveLength(2);
    const veryHidden = hidden.find((entry) => entry.title.includes("Acquisition"));
    expect(veryHidden?.severity).toBe("high");
    expect(veryHidden?.explanation).toContain("veryHidden");
  });

  test("hidden rows and columns are reported per worksheet", async () => {
    const result = await inspectXlsx({
      ...CLEAN,
      sheets: [{ name: "Data", hiddenRows: [2, 3], hiddenColumns: [{ min: 4, max: 6 }] }],
    });
    expect(ruleIds(result)).toContain(XLSX_RULES.hiddenRows);
    expect(ruleIds(result)).toContain(XLSX_RULES.hiddenColumns);
    expect(finding(result, XLSX_RULES.hiddenColumns).evidence[0]?.excerpt).toContain("4-6");
  });

  test("legacy comments: author lookup through the authors table", async () => {
    const result = await inspectXlsx({
      ...CLEAN,
      comments: [{ ref: "B7", author: "Ana Silva", text: "internal note" }],
    });
    expect(status(result, XLSX_CAP.comments)).toBe(CheckStatus.Findings);
    const comment = finding(result, XLSX_RULES.commentsComment);
    expect(comment.evidence[0]?.locator).toContain("B7");
    expect(comment.evidence[0]?.excerpt).toBe("internal note");
    expect(comment.evidence.some((entry) => entry.excerpt === "Ana Silva")).toBe(true);
  });

  test("threaded comments: person directory resolves the author", async () => {
    const result = await inspectXlsx({
      ...CLEAN,
      threadedComments: [{ ref: "C3", person: "Lee Chen", text: "please confirm margin" }],
    });
    expect(status(result, XLSX_CAP.comments)).toBe(CheckStatus.Findings);
    const comment = finding(result, XLSX_RULES.commentsComment);
    expect(comment.evidence.some((entry) => entry.excerpt === "Lee Chen")).toBe(true);
    expect(comment.evidence.some((entry) => entry.excerpt === "please confirm margin")).toBe(true);
  });

  test("malformed workbook XML: xml capability fails", async () => {
    const result = await inspectXlsx({ ...CLEAN, workbookXml: "<workbook><sheets>" });
    expect(status(result, XLSX_CAP.xml)).toBe(CheckStatus.Failed);
    expect(result.coverage.complete).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* PPTX                                                               */
/* ------------------------------------------------------------------ */

describe("PPTX inspector", () => {
  test("clean presentation: all ten capabilities verified", async () => {
    const result = await inspectPptx({ ...CLEAN, slides: [{ text: "Agenda" }] });
    expect(result.verifiedFormat).toBe("pptx");
    expect(result.checks).toHaveLength(Object.values(PPTX_CAP).length);
    for (const capability of Object.values(PPTX_CAP)) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expect(result.findings).toHaveLength(0);
    expectComplete(result);
  });

  test("hidden slide: recorded even though it is skipped in a show", async () => {
    const result = await inspectPptx({
      ...CLEAN,
      slides: [{ text: "Public" }, { text: "Internal pricing", hidden: true }],
    });
    expect(status(result, PPTX_CAP.hiddenContent)).toBe(CheckStatus.Findings);
    const hidden = finding(result, PPTX_RULES.hiddenSlide);
    expect(hidden.title).toBe("Hidden slide 2");
    expect(hidden.explanation).toContain("skipped in a slide show");
  });

  test("speaker notes: note text is reported, slide-number fields are ignored", async () => {
    const result = await inspectPptx({
      ...CLEAN,
      slides: [{ text: "Public", notes: "Mention the acquisition quietly" }],
    });
    expect(status(result, PPTX_CAP.notes)).toBe(CheckStatus.Findings);
    const notes = finding(result, PPTX_RULES.notesSpeakerNotes);
    expect(notes.evidence[0]?.excerpt).toBe("Mention the acquisition quietly");
  });

  test("comments: author names resolve through commentAuthors.xml", async () => {
    const result = await inspectPptx({
      ...CLEAN,
      slides: [{ text: "Public", comments: [{ author: "Ravi Patel", text: "cut before release" }] }],
    });
    expect(status(result, PPTX_CAP.comments)).toBe(CheckStatus.Findings);
    const comment = finding(result, PPTX_RULES.commentsComment);
    expect(comment.title).toBe("Comment by Ravi Patel");
    expect(comment.evidence[0]?.excerpt).toBe("cut before release");
  });

  test("macro-enabled presentation: vbaProject part is a finding", async () => {
    const result = await inspectPptx({ ...CLEAN, macros: true });
    expect(status(result, PPTX_CAP.macros)).toBe(CheckStatus.Findings);
    expect(ruleIds(result)).toContain(PPTX_RULES.macroVbaProject);
  });

  test("wrong content type: a Word package is not accepted as a presentation", async () => {
    const result = await inspectPptx({
      ...CLEAN,
      mainContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
    });
    expect(status(result, PPTX_CAP.parse)).toBe(CheckStatus.Failed);
    expect(ruleIds(result)).toContain(PPTX_RULES.parseWrongContentType);
    expectNoFakePass(result, PPTX_CONTENT);
  });
});
