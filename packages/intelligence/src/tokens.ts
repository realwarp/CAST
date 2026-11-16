/**
 * Deterministic text utilities for package rules.
 *
 * Normalization matches the restricted-term scan exactly (NFKD → strip
 * combining marks → lowercase → collapse whitespace) so both consumers of
 * extracted text see the same surface. Everything here is pure and
 * deterministic: same input, same output, no clock, no randomness.
 */
import { normalizeForRestrictedScan } from "@cast/inspectors";

/** Stopwords mirrored from @cast/core's requirement matcher for consistency. */
const STOPWORDS = new Set([
  "the", "and", "for", "are", "with", "from", "that", "this", "into",
  "your", "ours", "must", "have", "has", "all", "any", "not", "its",
]);

/**
 * Normalize a value for comparison: NFKD, strip marks, lowercase,
 * collapse whitespace, trim. Used for every equality comparison
 * (client names, dates, emails...).
 */
export function normalizeValue(text: string): string {
  return normalizeForRestrictedScan(text);
}

/**
 * Tokenize normalized text into comparable tokens (length ≥ 3,
 * stopwords dropped, order preserved, de-duplicated). Used for
 * overlap/relatedness checks, never for semantics.
 */
export function tokenize(text: string): string[] {
  return [
    ...new Set(
      normalizeForRestrictedScan(text)
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token)),
    ),
  ];
}

/** Token set of a value (for fast membership tests). */
export function tokenSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

/**
 * Jaccard overlap of two token sets (0..1). Deterministic; empty ∩ empty
 * is 0 (no shared evidence is never treated as agreement).
 */
export function tokenOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** Stable sort of a string list for deterministic evidence/excerpt ordering. */
export function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

/** Extract a bounded excerpt around the first occurrence of `needle`. */
export function excerptAround(
  text: string,
  needle: string,
  window = 60,
  maxLen = 200,
): string {
  const normalized = normalizeForRestrictedScan(text);
  const at = normalized.indexOf(normalizeForRestrictedScan(needle));
  if (at < 0) return normalized.slice(0, maxLen);
  const start = Math.max(0, at - window);
  const end = Math.min(normalized.length, at + needle.length + window);
  let excerpt = normalized.slice(start, end).trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < normalized.length) excerpt = `${excerpt}…`;
  return excerpt.slice(0, maxLen);
}
