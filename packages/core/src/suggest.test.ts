/**
 * Checkpoint E — deterministic requirement-match suggestions.
 * Suggestions are never proof: they rank files so the operator confirms.
 */
import { describe, expect, test } from "bun:test";
import { tokenize, suggestRequirementMatches } from "./suggest";

describe("tokenize", () => {
  test("strips diacritics via NFKD and lowercases", () => {
    expect(tokenize("Café Résumé NAIVE")).toEqual(["cafe", "resume", "naive"]);
  });

  test("drops stopwords", () => {
    expect(tokenize("the and for with into your brand guidelines")).toEqual([
      "brand",
      "guidelines",
    ]);
  });

  test("drops tokens shorter than 3 characters", () => {
    expect(tokenize("a ab abc be go logo")).toEqual(["abc", "logo"]);
  });

  test("splits on non-alphanumerics and deduplicates", () => {
    expect(tokenize("logo_logo logo (final) v2 logo")).toEqual(["logo", "final"]);
  });
});

describe("suggestRequirementMatches", () => {
  const files = [
    { id: "f_b", name: "brand_guidelines_final.pdf", path: "brand_guidelines_final.pdf" },
    { id: "f_a", name: "brand guidelines.pdf", path: "docs/brand guidelines.pdf" },
    { id: "f_c", name: "logo.png", path: "assets/logo.png" },
    { id: "f_d", name: "unrelated.docx", path: "unrelated.docx" },
  ];

  test("is deterministic: same inputs produce byte-identical output", () => {
    const reqs = [
      { id: "r1", label: "Brand guidelines", description: "" },
      { id: "r2", label: "Logo assets", description: "" },
    ];
    const first = suggestRequirementMatches(reqs, files);
    const second = suggestRequirementMatches(reqs, files);
    expect(second).toEqual(first);
  });

  test("scores by recall of requirement tokens and sorts by score", () => {
    const [s] = suggestRequirementMatches(
      [{ id: "r1", label: "Brand guidelines", description: "" }],
      files,
    );
    expect(s?.suggestions.length).toBeGreaterThan(0);
    // Both brand-guideline files match both tokens.
    for (const cand of s!.suggestions) {
      expect(cand.score).toBe(1);
      expect(cand.matchedTokens).toEqual(["brand", "guidelines"]);
    }
    // Scores are non-increasing.
    const scores = s!.suggestions.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  test("tie-breaks equal scores by file id ascending", () => {
    const [s] = suggestRequirementMatches(
      [{ id: "r1", label: "Brand guidelines", description: "" }],
      files,
    );
    const ids = s!.suggestions.map((c) => c.fileId);
    expect(ids).toEqual([...ids].sort((a, b) => a.localeCompare(b)));
  });

  test("minScore filters out weak matches", () => {
    const dedicated = [
      { id: "f_full", name: "logo brand assets guidelines.pdf", path: "logo brand assets guidelines.pdf" },
      { id: "f_half", name: "logo.png", path: "assets/logo.png" },
    ];
    // tokens(f_half) = {assets, logo, png} -> 2 of 4 requirement tokens.
    const strict = suggestRequirementMatches(
      [{ id: "r1", label: "Logo brand assets guidelines", description: "" }],
      dedicated,
      { minScore: 0.75 },
    );
    expect(strict[0]?.suggestions.map((s) => s.fileId)).toEqual(["f_full"]);
    const lenient = suggestRequirementMatches(
      [{ id: "r1", label: "Logo brand assets guidelines", description: "" }],
      dedicated,
      { minScore: 0.5 },
    );
    expect(lenient[0]?.suggestions.map((s) => s.fileId)).toEqual([
      "f_full",
      "f_half",
    ]);
  });

  test("maxSuggestions truncates the tail", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `f_${String(i).padStart(2, "0")}`,
      name: "brand assets.pdf",
      path: `brand assets ${i}.pdf`,
    }));
    const [s] = suggestRequirementMatches(
      [{ id: "r1", label: "Brand assets", description: "" }],
      many,
      { maxSuggestions: 3 },
    );
    expect(s?.suggestions).toHaveLength(3);
  });

  test("a requirement whose tokens are all stopwords yields no suggestions", () => {
    const [s] = suggestRequirementMatches(
      [{ id: "r1", label: "the and for", description: "" }],
      files,
    );
    expect(s?.suggestions).toEqual([]);
  });

  test("no files yields no suggestions", () => {
    const [s] = suggestRequirementMatches(
      [{ id: "r1", label: "Brand guidelines", description: "" }],
      [],
    );
    expect(s?.suggestions).toEqual([]);
  });
});
