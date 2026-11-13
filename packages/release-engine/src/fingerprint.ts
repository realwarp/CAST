/**
 * Canonical fingerprint of delivery content at evaluation time.
 *
 * Two decisions can only be compared for staleness when their inputs are
 * serialized the same way every time. This module does that: object keys are
 * sorted recursively, arrays keep their order (callers sort before hashing),
 * and the digest is SHA-256 over the canonical JSON.
 */
import { createHash } from "node:crypto";

function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) return "null";
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map(canonicalize).join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const members = keys
        .filter((key) => record[key] !== undefined)
        .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`);
      return `{${members.join(",")}}`;
    }
    default:
      return "null";
  }
}

/** SHA-256 hex digest of the canonical JSON encoding of `value`. */
export function fingerprintOf(value: unknown): string {
  return createHash("sha256").update(canonicalize(value), "utf8").digest("hex");
}
