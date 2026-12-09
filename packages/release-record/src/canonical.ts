/**
 * Canonical serialization `cast-c14n-1` and SHA-256.
 *
 * Compact JSON, keys sorted by UTF-16 code unit order, arrays keep order.
 * For finite values this matches the release engine's private `canonicalize`
 * (packages/release-engine/src/fingerprint.ts). Differences, on purpose:
 * NaN, Infinity, -0, integers beyond +/-2^53, lone surrogates and values that
 * are not JSON types throw instead of being hidden.
 */
import { createHash } from "node:crypto";

const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const MAX_SAFE = 2 ** 53;

function checkString(value: string): string {
  if (LONE_SURROGATE.test(value)) {
    throw new Error("canonicalize: string contains a lone surrogate");
  }
  return JSON.stringify(value);
}

export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return checkString(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new Error("canonicalize: number is not finite");
      }
      if (Object.is(value, -0)) {
        throw new Error("canonicalize: negative zero is not allowed");
      }
      if (Number.isInteger(value) && Math.abs(value) > MAX_SAFE) {
        throw new Error("canonicalize: integer is beyond 2^53");
      }
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map(canonicalize).join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const members = Object.keys(record)
        .sort()
        .filter((key) => record[key] !== undefined)
        .map((key) => `${checkString(key)}:${canonicalize(record[key])}`);
      return `{${members.join(",")}}`;
    }
    default:
      throw new Error(`canonicalize: unsupported value type ${typeof value}`);
  }
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Digest of the canonical JSON of `value`. Not the SHA-256 of any file. */
export function canonicalDigest(value: unknown): string {
  return sha256Hex(canonicalize(value));
}

/** Deep copy with object keys in sorted order (own data properties only). */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, sortKeysDeep(record[key])]),
    );
  }
  return value;
}

/** The bytes stored and downloaded: sorted keys, 2-space indent, trailing newline. */
export function toManifestJson(manifest: unknown): string {
  return JSON.stringify(sortKeysDeep(manifest), null, 2) + "\n";
}

/**
 * Scan JSON text (already known to parse) for duplicate object keys and for
 * integer tokens beyond +/-2^53, which JSON.parse would silently round.
 */
export function scanJsonText(text: string): {
  duplicateKeys: string[];
  unsafeNumbers: string[];
} {
  const duplicateKeys: string[] = [];
  const unsafeNumbers: string[] = [];
  let i = 0;
  const skipWs = () => {
    while (" \t\n\r".includes(text[i] ?? "x")) i++;
  };
  const readString = (): string => {
    const start = i;
    i++;
    while (text[i] !== '"') {
      if (text[i] === "\\") i++;
      i++;
    }
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const readValue = (path: string): void => {
    skipWs();
    const c = text[i];
    if (c === "{") {
      i++;
      skipWs();
      if (text[i] === "}") {
        i++;
        return;
      }
      const seen = new Set<string>();
      for (;;) {
        skipWs();
        const key = readString();
        if (seen.has(key)) duplicateKeys.push(`${path}/${key}`);
        seen.add(key);
        skipWs();
        i++; // ':'
        readValue(`${path}/${key}`);
        skipWs();
        if (text[i] === ",") {
          i++;
          continue;
        }
        i++; // '}'
        return;
      }
    }
    if (c === "[") {
      i++;
      skipWs();
      if (text[i] === "]") {
        i++;
        return;
      }
      let n = 0;
      for (;;) {
        readValue(`${path}[${n++}]`);
        skipWs();
        if (text[i] === ",") {
          i++;
          continue;
        }
        i++; // ']'
        return;
      }
    }
    if (c === '"') {
      readString();
      return;
    }
    const start = i;
    while (i < text.length && !",}] \t\n\r".includes(text[i] ?? "x")) i++;
    const token = text.slice(start, i);
    if (/^-?\d{16,}$/.test(token)) {
      const big = BigInt(token);
      if (big > 2n ** 53n || big < -(2n ** 53n)) unsafeNumbers.push(`${path}`);
    }
  };
  readValue("");
  return { duplicateKeys, unsafeNumbers };
}
