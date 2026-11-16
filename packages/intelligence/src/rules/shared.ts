/**
 * Helpers shared by the cross-file consistency rules.
 *
 * A "conflict" in package intelligence is always: one labeled field, two or
 * more distinct canonical values, and at least one file behind each value.
 * These helpers build the evidence set (one entry per distinct value, citing
 * the file and line it came from) and keep the rest of the rules short.
 */
import { capEvidence, type EvidenceEntry } from "../evidence.js";
import type { LabelMention } from "../labels.js";
import { firstMentionPerFile } from "../labels.js";
import type { PackageLimits } from "../types.js";

export interface MentionGroup {
  key: string;
  mentions: LabelMention[];
}

/** One evidence entry per distinct value group, capped, with the cap reported. */
export function conflictEvidence(
  groups: readonly MentionGroup[],
  limits: PackageLimits,
): { evidence: EvidenceEntry[]; dropped: number } {
  const entries: EvidenceEntry[] = [];
  for (const group of groups) {
    const representative = firstMentionPerFile(group.mentions)[0];
    if (!representative) continue;
    entries.push({
      fileId: representative.fileId,
      locator: representative.locator,
      excerpt: `${representative.label}: ${representative.value}`,
    });
  }
  return capEvidence(entries, limits);
}

/** All distinct file ids behind a set of mention groups, in first-seen order. */
export function filesInGroups(groups: readonly MentionGroup[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const group of groups) {
    for (const mention of group.mentions) {
      if (seen.has(mention.fileId)) continue;
      seen.add(mention.fileId);
      result.push(mention.fileId);
    }
  }
  return result;
}

/** Human list of "value" per group, e.g. `"Northwind Traders" and "Contoso"`. */
export function describeGroups(groups: readonly MentionGroup[]): string {
  const values = groups.map((group) => `"${group.mentions[0]?.value ?? group.key}"`);
  if (values.length <= 1) return values.join("");
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}`;
}

/** Which file names carry each group's value, for explanations. */
export function describeGroupFiles(
  groups: readonly MentionGroup[],
  fileNames: ReadonlyMap<string, string>,
): string {
  return groups
    .map((group) => {
      const names = firstMentionPerFile(group.mentions)
        .map((mention) => `"${fileNames.get(mention.fileId) ?? mention.fileId}"`)
        .join(", ");
      return `${group.mentions[0]?.value ?? group.key} (${names})`;
    })
    .join("; ");
}
