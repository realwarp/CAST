import { describe, expect, test } from "bun:test";
import { buildDocx } from "@cast/synth";
import { extractText } from "./text.js";

describe("extractText OOXML metadata (DEF-1)", () => {
  test("reads the Company property as Word writes it (<Company>, capitalised)", async () => {
    const bytes = new Uint8Array(buildDocx({ app: { company: "Contoso Ltd" } }));
    const result = await extractText(bytes, { extension: "docx" });
    expect(result.metadata?.company).toBe("Contoso Ltd");
  });

  test("reads a namespace-prefixed <ap:Company>", async () => {
    const bytes = new Uint8Array(
      buildDocx({
        app: null,
        parts: [
          {
            name: "docProps/app.xml",
            data:
              '<?xml version="1.0" encoding="UTF-8"?><ap:Properties xmlns:ap="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><ap:Company>Cabinet Office</ap:Company></ap:Properties>',
          },
        ],
      }),
    );
    const result = await extractText(bytes, { extension: "docx" });
    expect(result.metadata?.company).toBe("Cabinet Office");
  });
});
