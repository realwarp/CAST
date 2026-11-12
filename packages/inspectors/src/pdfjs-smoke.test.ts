import { describe, expect, test } from "bun:test";
import { buildSimplePdf } from "@cast/synth";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * pdfjs-dist canary. Before the PDF inspector is built on this library, this
 * test proves the pinned build parses a real (synthetic) PDF under Bun —
 * loading, metadata, text extraction, and fail-closed rejection of non-PDF
 * bytes. If this starts failing after a Bun or pdfjs upgrade, the inspector's
 * parser choice must be revisited (fallback: bounded lexical scanner).
 *
 * Hardened configuration, kept identical to what the inspector will use:
 *   isEvalSupported: false  — pdf.js never evaluates PostScript expressions
 *   disableFontFace: true   — no font rendering, we never draw
 *   no workerSrc            — pdf.js runs a fake worker on the main thread
 *   data passed as a copy   — pdf.js may take ownership of the buffer
 */

const FIXTURE = buildSimplePdf("Hello from synth", {
  title: "Cast Fixture",
  producer: "cast-synth",
});

const LOAD_PARAMS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
} as const;

describe("pdfjs-dist under Bun (smoke)", () => {
  test("loads a synthetic PDF and extracts text and metadata", async () => {
    const task = getDocument({
      data: Uint8Array.from(FIXTURE),
      ...LOAD_PARAMS,
    });
    const doc = await task.promise;

    expect(doc.numPages).toBe(1);

    const meta = await doc.getMetadata();
    // Info dictionaries are arbitrary key/value maps; read them as untrusted
    // records, exactly as the inspector will.
    const info = meta.info as Record<string, unknown>;
    expect(info["Producer"]).toBe("cast-synth");
    expect(info["Title"]).toBe("Cast Fixture");

    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join("");
    expect(text).toContain("Hello from synth");

    await task.destroy();
  });

  test("rejects non-PDF bytes with an error, not a crash or hang", async () => {
    await expect(
      getDocument({
        data: Uint8Array.from(Buffer.from("this is not a pdf at all")),
        ...LOAD_PARAMS,
      }).promise,
    ).rejects.toThrow();
  });
});
