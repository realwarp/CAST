/**
 * Deterministic filename analysis for package rules.
 *
 * Version intelligence is name-based and deliberately narrow: CAST splits a
 * filename into a *base* (what the deliverable is) and *markers* (what the
 * name claims about that deliverable — final, draft, revision, copy). It
 * never infers the base from content and never ranks versions.
 *
 * Conservative choices, all pinned by tests:
 *   - a base with no tokens left (`final.pdf`) relates to nothing, so it is
 *     never grouped;
 *   - generic bases (`document.pdf`, `scan-1.pdf`) are excluded, because two
 *     unrelated generics must not be read as two versions of one thing;
 *   - parenthesised counters (`report (1).pdf`) and trailing bare numbers
 *     (`report 2.docx`) are copy markers, not part of the base.
 */
import { normalizeValue } from "./tokens.js";

/** What a filename claims about a deliverable. */
export type NameMarker = "final" | "draft" | "revision" | "copy" | "counter";

export interface ParsedName {
  /** Basename without extension, original case. */
  stem: string;
  /** Normalized tokens of the stem, in order. */
  tokens: readonly string[];
  /** Tokens that describe the deliverable, with markers removed. */
  baseTokens: readonly string[];
  /**
   * Stable grouping key for the base (`"brand guidelines"` → `"brand-guidelines"`),
   * or null when the base is empty / generic and therefore must not be grouped.
   */
  baseKey: string | null;
  /** Markers present in the name, in canonical order. */
  markers: readonly NameMarker[];
}

const FINAL_TOKENS = new Set([
  "final",
  "finals",
  "finalised",
  "finalized",
  "approved",
  "signed",
  "issued",
  "revised",
  "updated",
  "latest",
]);

const DRAFT_TOKENS = new Set([
  "draft",
  "drafts",
  "wip",
  "rough",
  "provisional",
]);

const COPY_TOKENS = new Set(["copy", "copie", "kopie", "duplicate", "dup"]);

/** Revision markers: `v2`, `v2.1`, `rev3`, `r4`, `version5`. */
const REVISION_TOKEN = /^(?:v|rev|r|version|revision)\d+(?:[._-]\d+)*$/;

/**
 * Bases too generic to relate two files. Chosen narrowly: these are names
 * people give to unnamed exports, not deliverables. Excluding them means a
 * real pair like `report-draft` / `report-final` is still reported.
 */
const GENERIC_BASE_TOKENS = new Set([
  "document",
  "doc",
  "file",
  "untitled",
  "scan",
  "image",
  "img",
  "output",
  "export",
  "temp",
  "tmp",
  "test",
  "sample",
  "template",
  "copy",
]);

/** Remove an extension from a display name (uses the declared extension when present). */
function stemOf(name: string, extension: string | null): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return base;
  const suffix = base.slice(dot + 1).toLowerCase();
  if (extension !== null) {
    return suffix === extension.toLowerCase() ? base.slice(0, dot) : base;
  }
  return /^[a-z0-9]{1,6}$/.test(suffix) ? base.slice(0, dot) : base;
}

/** Analyze a filename into base + markers. Pure and deterministic. */
export function parseFileName(name: string, extension: string | null): ParsedName {
  let stem = stemOf(name, extension);

  // Explicit copy counters: "(1)", "(copy 2)", "[3]".
  let counter = false;
  stem = stem.replace(/\((?:copy\s*)?\d+\)|\[\d+\]/gi, () => {
    counter = true;
    return " ";
  });

  const tokens = normalizeValue(stem)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);

  const markers = new Set<NameMarker>();
  if (counter) markers.add("counter");

  const baseTokens: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (FINAL_TOKENS.has(token)) {
      markers.add("final");
      continue;
    }
    if (DRAFT_TOKENS.has(token)) {
      markers.add("draft");
      continue;
    }
    if (COPY_TOKENS.has(token)) {
      markers.add("copy");
      continue;
    }
    if (REVISION_TOKEN.test(token)) {
      markers.add("revision");
      // "v1.2" normalizes to tokens "v1" + "2"; consume the minor part.
      if (/^\d{1,2}$/.test(tokens[index + 1] ?? "")) index += 1;
      continue;
    }
    // "version 3" / "revision 2": marker word consumed together with its number.
    if (
      (token === "version" || token === "revision" || token === "ver") &&
      /^\d+$/.test(tokens[index + 1] ?? "")
    ) {
      markers.add("revision");
      index += 1;
      continue;
    }
    baseTokens.push(token);
  }

  // A trailing bare number in a multi-token name is a copy counter.
  if (baseTokens.length > 1) {
    const last = baseTokens[baseTokens.length - 1]!;
    if (/^\d{1,2}$/.test(last)) {
      baseTokens.pop();
      markers.add("counter");
    }
  }

  const meaningful = baseTokens.filter((token) => token.length >= 2);
  const generic = meaningful.every(
    (token) => GENERIC_BASE_TOKENS.has(token) || /^\d+$/.test(token),
  );

  const baseKey =
    meaningful.length === 0 || generic ? null : meaningful.join("-");

  return {
    stem,
    tokens,
    baseTokens: meaningful,
    baseKey,
    markers: [...markers].sort(),
  };
}

/** Whether the name claims this file is a final version. */
export function isFinalNamed(parsed: ParsedName): boolean {
  return parsed.markers.includes("final");
}

/** Whether the name claims this file is a draft (and not also a final). */
export function isDraftNamed(parsed: ParsedName): boolean {
  return parsed.markers.includes("draft") && !parsed.markers.includes("final");
}

/**
 * Group items by parsed filename base, in sorted base order. Items without a
 * usable base (generic or marker-only names) are left out: they cannot be
 * related to anything by name.
 */
export function groupByBaseKey<T extends { parsedName: ParsedName }>(
  items: readonly T[],
): Array<{ baseKey: string; items: T[] }> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.parsedName.baseKey;
    if (key === null) continue;
    const existing = groups.get(key);
    if (existing) existing.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()]
    .map(([baseKey, grouped]) => ({ baseKey, items: grouped }))
    .sort((a, b) => a.baseKey.localeCompare(b.baseKey));
}
