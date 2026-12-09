import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { CheckStatus } from "@cast/shared";
import { buildPdf } from "@cast/synth";
import { BufferFile } from "./framework.js";
import { PDF_INFLATE_CAP_BYTES, PDF_RULES, pdfInspector } from "./pdf.js";

/**
 * F1 (docs/SECURITY-REVIEW.md): PDF stream decompression had no output cap.
 * A small file may expand to hundreds of MB. The inspector must stop before
 * parsing, say so, and never report the file as fully inspected.
 */

function pdfWithFlateStream(expandedBytes: number): Buffer {
  const data = deflateSync(Buffer.alloc(expandedBytes));
  const head = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`,
    "latin1",
  );
  const tail = Buffer.from(
    "\nendstream\nendobj\ntrailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n0\n%%EOF\n",
    "latin1",
  );
  return Buffer.concat([head, data, tail]);
}

async function inspect(buffer: Buffer) {
  return pdfInspector.inspect(
    new BufferFile(
      { fileId: "f", fileName: "bomb.pdf", extension: "pdf", size: buffer.length },
      new Uint8Array(buffer),
    ),
  );
}

describe("PDF inflate cap", () => {
  test("a stream expanding past the cap is not parsed and is reported honestly", async () => {
    const pdf = pdfWithFlateStream(PDF_INFLATE_CAP_BYTES + 1024 * 1024);
    expect(pdf.length).toBeLessThan(200 * 1024);
    const before = process.memoryUsage().rss;
    const result = await inspect(pdf);
    const grown = process.memoryUsage().rss - before;

    expect(result.coverage.complete).toBe(false);
    expect(result.checks.find((c) => c.capability === "pdf.parse")?.status).not.toBe(CheckStatus.Passed);
    const found = result.findings.find((f) => f.ruleId === PDF_RULES.parseInvalid);
    expect(found).toBeDefined();
    expect(found?.reviewRequired).toBe(true);
    expect(found?.limitation).toContain("not fully inspected");
    // Parser-dependent checks are never passed.
    for (const c of result.checks) {
      if (c.capability !== "pdf.structure") expect(c.status).not.toBe(CheckStatus.Passed);
    }
    // Memory stays well below the cost of expanding the whole stream.
    expect(grown).toBeLessThan(PDF_INFLATE_CAP_BYTES * 2);
  });

  test("a stream under the cap is still parsed normally", async () => {
    const result = await inspect(pdfWithFlateStream(1024 * 1024));
    expect(result.findings.find((f) => f.limitation?.includes("not fully inspected"))).toBeUndefined();
  });

  test("an ordinary generated PDF is unaffected", async () => {
    const buffer = buildPdf({ text: "Hello", info: {} });
    const result = await inspect(buffer);
    expect(result.findings).toEqual([]);
    expect(result.coverage.complete).toBe(true);
  });
});
