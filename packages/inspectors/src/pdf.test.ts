import { describe, expect, test } from "bun:test";
import { CheckStatus } from "@cast/shared";
import { buildPdf, buildSimplePdf, type PdfSpec } from "@cast/synth";
import { BufferFile, type FileInspection } from "./framework.js";
import { PDF_RULES, pdfInspector } from "./pdf.js";

/**
 * Adversarial PDF inspector tests.
 *
 * Every fixture is generated in code by `@cast/synth`. The suite pins three
 * properties that matter for a release decision:
 *
 * 1. A clean document is fully verified (every declared check PASSED).
 * 2. Every risky construct is found deterministically, with evidence.
 * 3. Whenever the parser cannot establish a property, the responsible check is
 *    UNSUPPORTED / SKIPPED / FAILED and the coverage is incomplete - a file is
 *    never reported clean because a limitation was ignored.
 */

const CAP = {
  parse: "pdf.parse",
  structure: "pdf.structure",
  encryption: "pdf.encryption",
  pages: "pdf.pages",
  annotations: "pdf.annotations",
  javascript: "pdf.javascript",
  autoActions: "pdf.auto_actions",
  embeddedFiles: "pdf.embedded_files",
  forms: "pdf.forms",
  metadata: "pdf.metadata",
  xmp: "pdf.xmp",
} as const;

async function inspect(buffer: Buffer, fileName = "fixture.pdf"): Promise<FileInspection> {
  const file = new BufferFile(
    { fileId: "file-1", fileName, extension: "pdf", size: buffer.length },
    new Uint8Array(buffer),
  );
  return pdfInspector.inspect(file);
}

async function inspectSpec(spec: PdfSpec): Promise<FileInspection> {
  return inspect(buildPdf(spec));
}

function status(result: FileInspection, capability: string): CheckStatus {
  const check = result.checks.find((entry) => entry.capability === capability);
  if (!check) throw new Error(`no check result for ${capability}`);
  return check.status;
}

function detail(result: FileInspection, capability: string): string {
  const check = result.checks.find((entry) => entry.capability === capability);
  return check?.detail ?? "";
}

function rules(result: FileInspection): string[] {
  return result.findings.map((finding) => finding.ruleId);
}

function finding(result: FileInspection, ruleId: string) {
  const match = result.findings.find((entry) => entry.ruleId === ruleId);
  if (!match) throw new Error(`no finding ${ruleId}; got ${rules(result).join(", ") || "(none)"}`);
  return match;
}

const ALL_CAPABILITIES = Object.values(CAP);

describe("clean document", () => {
  test("every declared capability is verified, with no findings", async () => {
    const result = await inspectSpec({ text: "Hello from CAST", info: {} });

    expect(result.verifiedFormat).toBe("pdf");
    expect(result.checks).toHaveLength(ALL_CAPABILITIES.length);
    for (const capability of ALL_CAPABILITIES) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expect(result.findings).toEqual([]);
    expect(result.coverage).toEqual({
      declared: ALL_CAPABILITIES.length,
      counts: {
        [CheckStatus.Passed]: ALL_CAPABILITIES.length,
        [CheckStatus.Findings]: 0,
        [CheckStatus.Unsupported]: 0,
        [CheckStatus.Skipped]: 0,
        [CheckStatus.Failed]: 0,
      },
      unverified: [],
      complete: true,
    });
  });

  test("buildSimplePdf still produces a parseable single-page document", async () => {
    const result = await inspect(
      buildSimplePdf("Backwards compatible", { title: "Fixture", producer: "cast-synth" }),
    );
    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.pages)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.metadataSoftware);
  });
});

describe("metadata and XMP", () => {
  test("reports author, software and timestamps from the Info dictionary", async () => {
    const result = await inspectSpec({
      text: "Meta",
      info: {
        author: "Ada Lovelace",
        creator: "Authoring Suite",
        producer: "Export Engine",
        creationDate: "D:20260101120000Z",
      },
    });

    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([
        PDF_RULES.metadataAuthor,
        PDF_RULES.metadataSoftware,
        PDF_RULES.metadataDates,
      ]),
    );
    expect(finding(result, PDF_RULES.metadataAuthor).evidence[0]?.excerpt).toBe("Ada Lovelace");
    expect(result.coverage.complete).toBe(true);
  });

  test("a document without an Info dictionary passes metadata", async () => {
    const result = await inspectSpec({ text: "No info" });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.xmp)).toBe(CheckStatus.Passed);
  });

  test("a dangling trailer /Info reference is SKIPPED, never reported clean", async () => {
    const result = await inspectSpec({ text: "Broken info", info: { title: "T" }, brokenInfo: true });

    expect(status(result, CAP.metadata)).toBe(CheckStatus.Skipped);
    expect(detail(result, CAP.metadata)).toContain("not present");
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toContain(CAP.metadata);
  });

  test("XMP creator, toolchain and geolocation fields are reported", async () => {
    const xmp = [
      '<?xpacket begin=""?>',
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:exif="http://ns.adobe.com/exif/1.0/">',
      "<dc:creator><rdf:Seq><rdf:li>Ada Lovelace</rdf:li></rdf:Seq></dc:creator>",
      "<xmp:CreatorTool>Fixture Tool</xmp:CreatorTool>",
      "<exif:GPSLatitude>51,30.0N</exif:GPSLatitude>",
      "</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end=\"w\"?>",
    ].join("");

    const result = await inspectSpec({ text: "XMP", xmp });
    expect(status(result, CAP.xmp)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([PDF_RULES.xmpCreator, PDF_RULES.xmpSoftware, PDF_RULES.xmpGeolocation]),
    );
    expect(finding(result, PDF_RULES.xmpCreator).evidence[0]?.excerpt).toContain("Ada Lovelace");
  });

  test("an XMP packet without personal fields passes", async () => {
    const xmp =
      '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
    const result = await inspectSpec({ text: "XMP clean", xmp });
    expect(status(result, CAP.xmp)).toBe(CheckStatus.Passed);
  });
});

describe("annotations and embedded files", () => {
  test("comments, hidden flags and media annotations are reported with evidence", async () => {
    const result = await inspectSpec({
      text: "Annotated",
      annotations: [
        { subtype: "Text", contents: "Please remove before sending", title: "Reviewer" },
        { subtype: "Square", hidden: true },
        { subtype: "Screen" },
      ],
    });

    expect(status(result, CAP.annotations)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([
        PDF_RULES.annotationsComment,
        PDF_RULES.annotationsHidden,
        PDF_RULES.annotationsMedia,
      ]),
    );
    const comment = finding(result, PDF_RULES.annotationsComment);
    expect(comment.evidence[0]?.excerpt).toContain("Please remove");
    expect(comment.evidence.some((entry) => entry.excerpt === "Reviewer")).toBe(true);
  });

  test("report-only annotations pass the annotations check", async () => {
    const result = await inspectSpec({ text: "Quiet", annotations: [{ subtype: "Link" }] });
    expect(status(result, CAP.annotations)).toBe(CheckStatus.Passed);
  });

  test("a FileAttachment annotation is reported separately from the name-tree attachments", async () => {
    const result = await inspectSpec({
      text: "Attached",
      annotations: [
        {
          subtype: "FileAttachment",
          attachment: { name: "inside.bin", content: "payload", description: "inner file" },
        },
      ],
    });

    expect(status(result, CAP.embeddedFiles)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.embeddedAnnotation);
    expect(rules(result)).not.toContain(PDF_RULES.embeddedNamed);
    expect(finding(result, PDF_RULES.embeddedAnnotation).evidence[0]?.excerpt).toBe("inside.bin");
  });

  test("name-tree attachments are reported with their file names", async () => {
    const result = await inspectSpec({
      text: "Named attachment",
      embeddedFiles: [{ name: "appendix.csv", content: "a,b\n1,2\n", description: "data" }],
    });

    expect(status(result, CAP.embeddedFiles)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.embeddedNamed);
    expect(finding(result, PDF_RULES.embeddedNamed).evidence[0]?.excerpt).toBe("appendix.csv");
  });

  test("an embedded-file stream the parser cannot account for is reported", async () => {
    const result = await inspectSpec({ text: "Orphan stream", orphanEmbeddedFile: {} });

    expect(status(result, CAP.embeddedFiles)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.embeddedUnaccounted);
    expect(result.limitations.join(" ")).toContain("not enumerated");
  });
});

describe("JavaScript", () => {
  test("OpenAction JavaScript is reported by both the script and auto-action checks", async () => {
    const result = await inspectSpec({
      text: "Scripted",
      openAction: { kind: "javascript", js: "app.alert('opened');" },
    });

    expect(status(result, CAP.javascript)).toBe(CheckStatus.Findings);
    expect(status(result, CAP.autoActions)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([
        PDF_RULES.javascriptOpenAction,
        PDF_RULES.autoActionOpenJavascript,
      ]),
    );
    expect(finding(result, PDF_RULES.javascriptOpenAction).evidence[0]?.excerpt).toContain(
      "app.alert",
    );
    expect(result.coverage.complete).toBe(true);
  });

  test("catalog additional actions and named scripts are found", async () => {
    const result = await inspectSpec({
      text: "Catalog script",
      catalogJs: "this.print();",
      javascriptNames: [{ name: "docScript", js: "var secret = 1;" }],
    });

    expect(status(result, CAP.javascript)).toBe(CheckStatus.Findings);
    expect(status(result, CAP.autoActions)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([
        PDF_RULES.javascriptDocument,
        PDF_RULES.autoActionCatalog,
      ]),
    );
    expect(finding(result, PDF_RULES.autoActionCatalog).evidence[0]?.excerpt).toBe("this.print();");
  });

  test("page open/close actions are found", async () => {
    const result = await inspectSpec({
      text: "Page script",
      pageAction: { event: "O", js: "app.alert('page');" },
    });

    expect(status(result, CAP.javascript)).toBe(CheckStatus.Findings);
    expect(status(result, CAP.autoActions)).toBe(CheckStatus.Findings);
    expect(rules(result)).toEqual(
      expect.arrayContaining([PDF_RULES.javascriptPageAction, PDF_RULES.autoActionPage]),
    );
  });

  test("form field JavaScript is found through the widget annotation", async () => {
    const result = await inspectSpec({
      text: "Form script",
      formFields: [{ name: "customer", value: "ACME", keystrokeJs: "AFNumber_Keystroke();" }],
    });

    expect(status(result, CAP.javascript)).toBe(CheckStatus.Findings);
    expect(status(result, CAP.forms)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.javascriptAnnotation);
    expect(result.coverage.complete).toBe(true);
  });

  test("JavaScript on a non-widget annotation is found lexically but left unverified", async () => {
    const result = await inspectSpec({
      text: "Annotation script",
      annotations: [{ subtype: "Text", javascript: "app.alert('annot');" }],
    });

    // pdf.js does not surface /AA on plain annotations; the raw-byte check finds
    // the action but cannot attribute it to a specific annotation event.
    expect(status(result, CAP.javascript)).toBe(CheckStatus.Skipped);
    expect(rules(result)).toContain(PDF_RULES.javascriptUnexposedAction);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toContain(CAP.javascript);
  });
});

describe("automatic actions", () => {
  test("Launch, URI and unresolvable OpenActions are reported", async () => {
    for (const openAction of [
      { kind: "launch" as const, file: "calc.exe" },
      { kind: "uri" as const, uri: "https://example.invalid/payload" },
    ]) {
      const result = await inspectSpec({ text: "Open action", openAction });
      expect(status(result, CAP.autoActions)).toBe(CheckStatus.Findings);
      expect(rules(result)).toContain(PDF_RULES.autoActionOpenUnresolved);
      expect(status(result, CAP.javascript)).toBe(CheckStatus.Passed);
    }
  });

  test("a named OpenAction is reported as a low-severity automatic action", async () => {
    const result = await inspectSpec({
      text: "Named action",
      openAction: { kind: "named", name: "Print" },
    });
    expect(status(result, CAP.autoActions)).toBe(CheckStatus.Findings);
    const named = finding(result, PDF_RULES.autoActionOpenNamed);
    expect(named.severity).toBe("low");
    expect(named.evidence[0]?.excerpt).toBe("Print");
  });

  test("a destination-only OpenAction passes with a recorded limitation", async () => {
    const result = await inspectSpec({
      text: "Destination",
      openAction: { kind: "destination", page: 1 },
    });
    expect(status(result, CAP.autoActions)).toBe(CheckStatus.Passed);
    expect(result.limitations.join(" ")).toContain("destination");
  });
});

describe("forms", () => {
  test("interactive fields and calculated widgets are reported", async () => {
    const result = await inspectSpec({
      text: "Form",
      formFields: [{ name: "customer", value: "ACME" }],
    });
    expect(status(result, CAP.forms)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.formsAcroForm);
    expect(finding(result, PDF_RULES.formsAcroForm).evidence[0]?.excerpt).toContain("field object");
  });

  test("XFA forms are UNSUPPORTED and never count as inspected", async () => {
    const result = await inspectSpec({
      text: "XFA",
      xfa: '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template/><script>app.alert(1)</script></xdp:xdp>',
    });

    expect(status(result, CAP.forms)).toBe(CheckStatus.Unsupported);
    expect(rules(result)).toContain(PDF_RULES.formsXfa);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toContain(CAP.forms);
  });
});

describe("structure", () => {
  test("a damaged startxref is reported while the parser recovers the document", async () => {
    const result = await inspectSpec({ text: "Recovered", corruptStartXref: true });

    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    const findingResult = finding(result, PDF_RULES.structureStartxref);
    expect(findingResult.limitation).toContain("reconstructed");
    expect(result.limitations.join(" ")).toContain("reconstructed");
  });

  test("a missing %%EOF is reported", async () => {
    const result = await inspectSpec({ text: "Truncated", omitEof: true });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureNoEof);
  });

  test("a missing startxref is reported", async () => {
    const result = await inspectSpec({ text: "No xref", omitStartxref: true });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureStartxref);
  });

  test("bytes after the final %%EOF are reported", async () => {
    const result = await inspectSpec({ text: "Trailing", trailingGarbage: "HIDDEN PAYLOAD" });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureTrailingData);
  });

  test("a header that is not at byte zero is reported", async () => {
    const result = await inspectSpec({ text: "Leading", leadingGarbage: "JUNK-BEFORE-HEADER\n" });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureHeaderOffset);
  });

  test("incremental revisions are reported", async () => {
    const result = await inspectSpec({ text: "Revisions", incrementalRevision: true });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureRevisions);
  });

  test("an orphan object stream alongside a classic xref is reported and limited", async () => {
    const result = await inspectSpec({ text: "ObjStm", orphanObjStm: true });
    expect(status(result, CAP.structure)).toBe(CheckStatus.Findings);
    expect(rules(result)).toContain(PDF_RULES.structureOrphanObjectStream);
    expect(detail(result, CAP.structure)).toContain("structural finding");
    expect(result.limitations.join(" ")).toContain("object stream");
  });
});

describe("page and annotation coverage", () => {
  test("multi-page documents walk every page", async () => {
    const result = await inspectSpec({ text: "Many pages", pages: 3 });
    expect(status(result, CAP.pages)).toBe(CheckStatus.Passed);
    expect(detail(result, CAP.pages)).toContain("3 page");
  });

  test("documents above the page cap are SKIPPED, not reported clean", async () => {
    const result = await inspectSpec({ pages: 301, content: false });

    expect(status(result, CAP.pages)).toBe(CheckStatus.Skipped);
    expect(detail(result, CAP.pages)).toContain("cap");
    for (const capability of [
      CAP.annotations,
      CAP.javascript,
      CAP.autoActions,
      CAP.embeddedFiles,
      CAP.forms,
    ]) {
      expect(status(result, capability)).toBe(CheckStatus.Skipped);
    }
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.length).toBeGreaterThanOrEqual(5);
  });
});

describe("encryption", () => {
  test("an unresolvable encryption dictionary fails closed", async () => {
    const result = await inspectSpec({ text: "Locked", fakeEncrypt: true });

    expect(status(result, CAP.encryption)).toBe(CheckStatus.Findings);
    expect(status(result, CAP.parse)).toBe(CheckStatus.Unsupported);
    expect(status(result, CAP.structure)).toBe(CheckStatus.Passed);
    const protectedFinding = finding(result, PDF_RULES.encryptionPasswordProtected);
    expect(protectedFinding.severity).toBe("high");
    expect(protectedFinding.reviewRequired).toBe(true);

    // Every content check is a coverage gap, not a pass.
    for (const capability of Object.values(CAP)) {
      if (capability === CAP.encryption || capability === CAP.structure) continue;
      const checkStatus = status(result, capability);
      expect(checkStatus === CheckStatus.Unsupported || checkStatus === CheckStatus.Failed).toBe(true);
    }
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.length).toBeGreaterThanOrEqual(8);
  });

  test("a document with a real empty user password opens and is reported", async () => {
    const result = await inspect(
      buildPdf({ content: false, pages: 1, encryption: { userPassword: "" } }),
    );

    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.encryption)).toBe(CheckStatus.Findings);
    const encrypted = finding(result, PDF_RULES.encryptionEmptyUserPassword);
    expect(encrypted.severity).toBe("medium");
    expect(encrypted.evidence[0]?.excerpt).toContain("permission flags");
    expect(result.coverage.complete).toBe(true);
  });

  test("a real user password makes content unverified", async () => {
    const result = await inspect(
      buildPdf({ content: false, pages: 1, encryption: { userPassword: "not-known" } }),
    );

    expect(status(result, CAP.encryption)).toBe(CheckStatus.Findings);
    expect(finding(result, PDF_RULES.encryptionPasswordProtected).severity).toBe("high");
    expect(status(result, CAP.parse)).toBe(CheckStatus.Unsupported);
    expect(result.coverage.complete).toBe(false);
  });
});

describe("format verification", () => {
  test("non-PDF bytes with a .pdf name fail parsing and leave everything unverified", async () => {
    const result = await inspect(Buffer.from("This is definitely not a PDF file.\n"), "fake.pdf");

    expect(result.verifiedFormat).toBeNull();
    expect(status(result, CAP.parse)).toBe(CheckStatus.Failed);
    expect(rules(result)).toContain(PDF_RULES.parseNotPdf);
    for (const capability of Object.values(CAP)) {
      if (capability === CAP.parse) continue;
      expect(status(result, capability)).toBe(CheckStatus.Unsupported);
    }
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified).toHaveLength(Object.values(CAP).length);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toContain(CAP.parse);
  });

  test("accepts bytes with a PDF header even when the extension is missing", async () => {
    const file = new BufferFile(
      { fileId: "file-1", fileName: "no-extension", extension: null, size: 0 },
      new Uint8Array(buildPdf({ text: "Header sniff" })),
    );
    expect(await pdfInspector.accepts(file)).toBe(true);
  });
});
