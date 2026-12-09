import { canonicalDigest, scanJsonText } from "./canonical.js";

export interface ManifestVerification {
  ok: boolean;
  schemaVersion: string | null;
  expectedDigest: string | null;
  actualDigest: string | null;
  problems: string[];
}

/**
 * Check a manifest file's text. No Zod: unknown fields are still covered by the
 * digest. The digest is over canonical JSON, not over the file bytes.
 */
export function verifyManifest(text: string): ManifestVerification {
  const result: ManifestVerification = {
    ok: false,
    schemaVersion: null,
    expectedDigest: null,
    actualDigest: null,
    problems: [],
  };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    result.problems.push("Not valid JSON.");
    return result;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    result.problems.push("Manifest must be a JSON object.");
    return result;
  }
  try {
    const scan = scanJsonText(text);
    for (const key of scan.duplicateKeys) {
      result.problems.push(`Duplicate key: ${key}`);
    }
    for (const at of scan.unsafeNumbers) {
      result.problems.push(`Integer beyond 2^53 at ${at || "/"}`);
    }
  } catch {
    result.problems.push("Could not scan the JSON text.");
    return result;
  }
  const record = value as Record<string, unknown>;
  const version = record["schemaVersion"];
  if (typeof version === "string") result.schemaVersion = version;
  if (typeof version !== "string" || !/^1\.\d+\.\d+$/.test(version)) {
    result.problems.push("Unsupported schemaVersion (major version 1 only).");
  }
  const integrity = record["integrity"];
  if (integrity === null || typeof integrity !== "object" || Array.isArray(integrity)) {
    result.problems.push("Missing integrity block.");
    return result;
  }
  const block = integrity as Record<string, unknown>;
  if (block["algorithm"] !== "sha256") {
    result.problems.push("Unsupported integrity algorithm.");
  }
  if (block["canonicalization"] !== "cast-c14n-1") {
    result.problems.push("Unsupported canonicalization.");
  }
  if (typeof block["digest"] === "string") result.expectedDigest = block["digest"];
  else result.problems.push("Missing integrity digest.");

  const { integrity: _omit, ...rest } = record;
  void _omit;
  try {
    result.actualDigest = canonicalDigest(rest);
  } catch (error) {
    result.problems.push(
      `Cannot canonicalize: ${error instanceof Error ? error.message : "error"}`,
    );
    return result;
  }
  if (result.expectedDigest !== null && result.expectedDigest !== result.actualDigest) {
    result.problems.push("Digest mismatch: the manifest was changed.");
  }
  result.ok = result.problems.length === 0;
  return result;
}

export interface ObservedFile {
  path: string;
  sha256: string;
  size: number;
}
export type FileVerificationStatus =
  | "match"
  | "hash_mismatch"
  | "size_mismatch"
  | "missing";

/** Compare already-computed hashes to the manifest inventory. No I/O. */
export function verifyFiles(
  manifest: { files: { path: string; sha256: string; size: number }[] },
  observed: ObservedFile[],
): {
  results: { path: string; status: FileVerificationStatus }[];
  unlisted: string[];
} {
  const seen = new Map(observed.map((o) => [o.path, o]));
  const listed = new Set(manifest.files.map((f) => f.path));
  const results = manifest.files.map((f) => {
    const o = seen.get(f.path);
    let status: FileVerificationStatus = "match";
    if (!o) status = "missing";
    else if (o.size !== f.size) status = "size_mismatch";
    else if (o.sha256 !== f.sha256) status = "hash_mismatch";
    return { path: f.path, status };
  });
  const unlisted = observed.map((o) => o.path).filter((p) => !listed.has(p)).sort();
  return { results, unlisted };
}
