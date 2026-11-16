/**
 * Filename parsing tests — the shared foundation of version intelligence.
 *
 * These are deliberately table-driven: the base/marker split is where false
 * positives come from, so every conservative exclusion is pinned by name.
 */
import { describe, expect, test } from "bun:test";
import {
  isDraftNamed,
  isFinalNamed,
  parseFileName,
  type NameMarker,
} from "../src/index.js";

function parse(name: string) {
  const extension = name.includes(".")
    ? name.split(".").pop()!.toLowerCase()
    : null;
  return parseFileName(name, extension);
}

describe("parseFileName", () => {
  const cases: Array<{
    name: string;
    baseKey: string | null;
    markers: NameMarker[];
  }> = [
    { name: "brand-guidelines-final.docx", baseKey: "brand-guidelines", markers: ["final"] },
    { name: "Brand Guidelines v2 FINAL.pdf", baseKey: "brand-guidelines", markers: ["final", "revision"] },
    { name: "Brand_Guidelines_FINAL_v2.PDF", baseKey: "brand-guidelines", markers: ["final", "revision"] },
    { name: "proposal-draft_v3.docx", baseKey: "proposal", markers: ["draft", "revision"] },
    { name: "proposal-v1.2.docx", baseKey: "proposal", markers: ["revision"] },
    { name: "proposal version 3 notes.docx", baseKey: "proposal-notes", markers: ["revision"] },
    { name: "report (1).pdf", baseKey: "report", markers: ["counter"] },
    { name: "report (copy 2).pdf", baseKey: "report", markers: ["counter"] },
    { name: "report 2.pdf", baseKey: "report", markers: ["counter"] },
    { name: "final.pdf", baseKey: null, markers: ["final"] },
    { name: "document-final.pdf", baseKey: null, markers: ["final"] },
    { name: "scan-1.pdf", baseKey: null, markers: ["counter"] },
    { name: "untitled.docx", baseKey: null, markers: [] },
    { name: "logo.png", baseKey: "logo", markers: [] },
    { name: "contract-signed-copy.pdf", baseKey: "contract", markers: ["copy", "final"] },
    { name: "2024-report-final.pdf", baseKey: "2024-report", markers: ["final"] },
    { name: "no-extension", baseKey: "no-extension", markers: [] },
    { name: "brand/guidelines/final.pdf", baseKey: null, markers: ["final"] },
  ];

  for (const entry of cases) {
    test(`${entry.name} → base ${entry.baseKey ?? "(none)"}`, () => {
      const parsed = parse(entry.name);
      expect(parsed.baseKey).toBe(entry.baseKey);
      expect(parsed.markers).toEqual(entry.markers);
    });
  }

  test("isFinalNamed / isDraftNamed are exclusive for ambiguous names", () => {
    expect(isFinalNamed(parse("proposal-final.docx"))).toBe(true);
    expect(isDraftNamed(parse("proposal-final.docx"))).toBe(false);
    expect(isDraftNamed(parse("proposal-draft.docx"))).toBe(true);
    expect(isFinalNamed(parse("proposal-draft.docx"))).toBe(false);
    // "final draft" claims both: treated as a final, never as a draft.
    const both = parse("proposal-final-draft.docx");
    expect(isFinalNamed(both)).toBe(true);
    expect(isDraftNamed(both)).toBe(false);
  });

  test("parsing is deterministic", () => {
    const once = JSON.stringify(parse("Northwind Proposal FINAL v3 (2).docx"));
    const twice = JSON.stringify(parse("Northwind Proposal FINAL v3 (2).docx"));
    expect(once).toBe(twice);
  });
});
