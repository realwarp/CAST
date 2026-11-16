/**
 * Evidence helpers shared by package rules.
 *
 * Every package finding must cite each participating file with its own
 * locator and excerpt. Evidence is capped by `maxEvidencePerFinding`; the
 * cap is reported back so the rule can record a limitation instead of
 * silently dropping participating files.
 */
import type { PackageLimits } from "./types.js";

export interface EvidenceEntry {
  fileId: string;
  locator?: string;
  excerpt?: string;
}

export interface CappedEvidence {
  evidence: EvidenceEntry[];
  /** Number of entries that did not fit under the evidence cap. */
  dropped: number;
}

/** Cap an evidence list, keeping the first `maxEvidencePerFinding` entries. */
export function capEvidence(
  entries: readonly EvidenceEntry[],
  limits: PackageLimits,
): CappedEvidence {
  if (entries.length <= limits.maxEvidencePerFinding) {
    return { evidence: [...entries], dropped: 0 };
  }
  return {
    evidence: entries.slice(0, limits.maxEvidencePerFinding),
    dropped: entries.length - limits.maxEvidencePerFinding,
  };
}

/** Deterministic evidence entry for a filename-based observation. */
export function nameEvidence(fileId: string, name: string): EvidenceEntry {
  return { fileId, locator: "file name", excerpt: name };
}
