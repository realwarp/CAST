/**
 * Filename and path sanitization for untrusted imported content.
 *
 * Handles names coming from uploads, folder trees and ZIP entries. The goal is a safe,
 * portable, displayable relative path that can never escape a destination directory and
 * never triggers OS-specific hazards.
 */

/** Windows reserved device names (case-insensitive, checked against the base name). */
const WINDOWS_RESERVED = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/** Platform-forbidden filename punctuation: replaced with '_' to preserve intent. */
const PUNCT_CHARS = /[<>:"/\\|?*]/g;

/**
 * ASCII control characters (0x00-0x1F): removed entirely rather than replaced, so a
 * name like "file\u0000name" becomes "filename" and a name of only control chars
 * collapses to the "unnamed" fallback instead of "__".
 */
const CONTROL_CHARS = /[\u0000-\u001F]/g;

/** Unicode direction-override / bidi exploit characters often used for spoofing. */
const BIDI_CHARS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g;

export const MAX_SEGMENT_LENGTH = 120;
export const MAX_PATH_LENGTH = 400;

export interface SanitizedSegment {
  name: string;
  /** True if the original had to be altered to be safe. */
  modified: boolean;
}

/**
 * Sanitize a single path segment (a filename or folder name). Never returns empty.
 */
export function sanitizeSegment(raw: string): SanitizedSegment {
  let name = String(raw ?? "");
  const original = name;

  // Strip bidi control characters (spoofing).
  name = name.replace(BIDI_CHARS, "");

  // Remove ASCII control characters entirely (never replace with '_').
  name = name.replace(CONTROL_CHARS, "");

  // Replace platform-forbidden punctuation with '_' to preserve readable intent.
  name = name.replace(PUNCT_CHARS, "_");

  // Collapse whitespace runs.
  name = name.replace(/\s+/g, " ").trim();

  // Remove leading/trailing dots and spaces (protects against "..", "name.", " name ").
  name = name.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");

  // Windows reserved device names (check the base before the first extension dot).
  const base = (name.split(".")[0] ?? "").toLowerCase();
  if (WINDOWS_RESERVED.has(base)) {
    name = `_${name}`;
  }

  // Cap length while preserving the extension when possible.
  if (name.length > MAX_SEGMENT_LENGTH) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
    const stem = ext ? name.slice(0, dot) : name;
    name = stem.slice(0, MAX_SEGMENT_LENGTH - ext.length) + ext;
  }

  // Fallback if everything was stripped.
  if (name.length === 0) {
    name = "unnamed";
  }

  return { name, modified: name !== original };
}

export interface SanitizedPath {
  /** Normalized relative path using '/' separators, no leading '/'. */
  path: string;
  /** Segments that were rejected outright (traversal attempts etc.). */
  rejectedSegments: string[];
  modified: boolean;
}

/**
 * Sanitize a relative path from an untrusted source (ZIP entry, folder import).
 *
 * Rejects traversal (`..`), absolute paths, drive letters and UNC prefixes by dropping
 * those segments. The result is always a safe relative path.
 */
export function sanitizeRelativePath(raw: string): SanitizedPath {
  const rejected: string[] = [];
  let modified = false;

  let input = String(raw ?? "");

  // Normalize backslashes to forward slashes (ZIP on Windows may use either).
  input = input.replace(/\\/g, "/");

  // Strip drive letters like "C:" or "/C:" (keep the rest of the path).
  input = input.replace(/^\/?([A-Za-z]):/, (_m, drive: string) => {
    rejected.push(`${drive}:`);
    modified = true;
    return "";
  });

  // Strip UNC leading slashes ("//server/share" -> "server/share").
  if (input.startsWith("//")) {
    input = input.slice(1);
    modified = true;
  }

  const parts = input.split("/");
  const out: string[] = [];

  for (const part of parts) {
    if (part === "") {
      // Empty segment from duplicate/trailing slashes; drop it and mark modification.
      modified = true;
      continue;
    }
    if (part === ".") {
      modified = true;
      continue;
    }
    if (part === "..") {
      rejected.push("..");
      modified = true;
      continue;
    }
    const seg = sanitizeSegment(part);
    if (seg.modified) modified = true;
    out.push(seg.name);
  }

  let path = out.join("/");
  if (path.length > MAX_PATH_LENGTH) {
    path = path.slice(0, MAX_PATH_LENGTH);
    modified = true;
  }

  if (path.length === 0) {
    path = "unnamed";
    modified = true;
  }

  return { path, rejectedSegments: rejected, modified };
}