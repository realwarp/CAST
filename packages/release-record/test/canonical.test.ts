import { describe, expect, test } from "bun:test";
import { fingerprintOf } from "@cast/release-engine";
import { canonicalDigest, canonicalize, sha256Hex, scanJsonText } from "../src/index.js";
import { buildManifest, verifyManifest } from "../src/index.js";
import { readyInput } from "./fixtures.js";

describe("canonicalize", () => {
  test("key order is irrelevant, array order is kept, output is compact", () => {
    expect(canonicalize({ b: 1, a: [2, 1], c: { z: null, y: true } })).toBe(
      '{"a":[2,1],"b":1,"c":{"y":true,"z":null}}',
    );
    expect(canonicalDigest({ a: 1, b: 2 })).toBe(canonicalDigest({ b: 2, a: 1 }));
    expect(canonicalDigest([1, 2])).not.toBe(canonicalDigest([2, 1]));
  });

  test("handles unicode and astral characters", () => {
    expect(canonicalize("é \u{1F600} \u2028")).toBe(JSON.stringify("é \u{1F600} \u2028"));
  });

  test("throws on values it would otherwise hide", () => {
    expect(() => canonicalize(Number.NaN)).toThrow();
    expect(() => canonicalize(Infinity)).toThrow();
    expect(() => canonicalize(-0)).toThrow();
    expect(() => canonicalize(2 ** 53 + 2)).toThrow();
    expect(() => canonicalize("a\uDC00")).toThrow();
    expect(() => canonicalize({ ["\uD800"]: 1 })).toThrow();
    expect(() => canonicalize(() => 1)).toThrow();
    expect(() => canonicalize(10n)).toThrow();
  });

  test("accepts 2^53 and ordinary floats", () => {
    expect(canonicalize(2 ** 53)).toBe("9007199254740992");
    expect(canonicalize(0.1)).toBe("0.1");
  });

  test("matches the release engine fingerprint for finite values", () => {
    const fixtures: unknown[] = [
      null, true, false, 0, 1, -1, 1.5, "", "a\nb", "é\u{1F600}",
      [], {}, [1, [2, [3]]], { a: { b: { c: [] } } },
      { z: 1, a: 2, m: [{ y: 1, x: 2 }] },
      { "": 1, " ": 2 }, { a: undefined, b: 1 },
      { n: [0.1, 1e15, 123456789012345] },
      { s: ['"', "\\", "</script>"] },
      JSON.parse(readyBytes()),
    ];
    expect(fixtures.length).toBeGreaterThanOrEqual(20);
    for (const value of fixtures) {
      expect(canonicalDigest(value)).toBe(fingerprintOf(value));
    }
  });
});

function readyBytes(): string {
  return buildManifest(readyInput()).manifestJson;
}

describe("digest", () => {
  test("whitespace changes do not change it; any value change does", () => {
    const { manifestJson, digest } = buildManifest(readyInput());
    const compact = JSON.stringify(JSON.parse(manifestJson));
    expect(verifyManifest(compact).actualDigest).toBe(digest);
    const obj = JSON.parse(manifestJson);
    obj.delivery.name += "!";
    expect(verifyManifest(JSON.stringify(obj)).actualDigest).not.toBe(digest);
  });

  test("the integrity member is excluded", () => {
    const { manifest, digest } = buildManifest(readyInput());
    const { integrity: _i, ...rest } = manifest;
    void _i;
    expect(sha256Hex(canonicalize(rest))).toBe(digest);
  });

  test("the digest is not the SHA-256 of the file", () => {
    const { manifestJson, digest } = buildManifest(readyInput());
    expect(sha256Hex(manifestJson)).not.toBe(digest);
  });
});

describe("scanJsonText", () => {
  test("finds duplicate keys at any depth and unsafe integers", () => {
    expect(scanJsonText('{"a":1,"a":2}').duplicateKeys).toEqual(["/a"]);
    expect(scanJsonText('{"x":[{"k":1,"k":2}]}').duplicateKeys).toEqual(["/x[0]/k"]);
    expect(scanJsonText('{"a":1,"\\u0061":2}').duplicateKeys).toEqual(["/a"]);
    expect(scanJsonText('{"a":{"b":1},"c":{"b":1}}').duplicateKeys).toEqual([]);
    expect(scanJsonText('{"n":9007199254740993}').unsafeNumbers).toEqual(["/n"]);
    expect(scanJsonText('{"n":9007199254740992}').unsafeNumbers).toEqual([]);
  });
});
