/**
 * Deterministic requirement → file match suggestions.
 *
 * Suggests likely associations from filenames only — never AI, never proof.
 * Similarity ranking exists so the operator confirms from a short list; a
 * suggestion is not verification. The operator confirms or rejects.
 *
 * Algorithm: normalize both sides (NFKD, diacritic strip, lowercase, tokenize
 * on non-alphanumerics, drop stopwords and 1-character tokens), score by
 * recall of requirement tokens found in the file name/path, keep scores ≥
 * threshold, stable tie-breaks so the same input always suggests the same
 * list in the same order.
 */

export interface SuggestionCandidate {
  fileId: string;
  fileName: string;
  /** Share of requirement tokens found in the filename (0..1). */
  score: number;
  matchedTokens: string[];
}

export interface RequirementSuggestion {
  requirementId: string;
  suggestions: SuggestionCandidate[];
}

const STOPWORDS = new Set([
  "the", "and", "for", "are", "with", "from", "that", "this", "into",
  "your", "ours", "must", "have", "has", "all", "any", "not", "its",
]);

export function tokenize(text: string): string[] {
  return [
    ...new Set(
      text
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")

        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token)),
    ),
  ];
}

export function suggestRequirementMatches(
  requirements: readonly { id: string; label: string; description: string }[],
  files: readonly { id: string; name: string; path: string }[],
  options: { minScore?: number; maxSuggestions?: number } = {},
): RequirementSuggestion[] {
  const minScore = options.minScore ?? 0.5;
  const maxSuggestions = options.maxSuggestions ?? 3;

  const fileSide = files.map((file) => ({
    file,
    tokens: new Set(tokenize(`${file.path} ${file.name}`)),
  }));

  const out: RequirementSuggestion[] = [];
  for (const requirement of requirements) {
    const labelTokens = tokenize(`${requirement.label} ${requirement.description}`);
    const suggestions: SuggestionCandidate[] = [];
    if (labelTokens.length > 0) {
      for (const { file, tokens } of fileSide) {
        const matched = labelTokens.filter((token) => tokens.has(token));
        if (matched.length === 0) continue;
        const score = matched.length / labelTokens.length;
        if (score < minScore) continue;
        suggestions.push({
          fileId: file.id,
          fileName: file.name,
          score: Math.round(score * 1000) / 1000,
          matchedTokens: [...matched].sort(),
        });
      }
    }
    suggestions.sort(
      (a, b) => b.score - a.score || a.fileId.localeCompare(b.fileId),
    );
    out.push({
      requirementId: requirement.id,
      suggestions: suggestions.slice(0, maxSuggestions),
    });
  }
  return out;
}
