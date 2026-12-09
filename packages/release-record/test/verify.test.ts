import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  buildManifest,
  sha256Hex,
  verifyFiles,
  verifyManifest,
} from "../src/index.js";
import { blockedInput, file, needsReviewInput, readyInput } from "./fixtures.js";

const PKG = join(import.meta.dir, "..");
const SCRIPT = join(PKG, "verify.mjs");
const GOLDEN = join(import.meta.dir, "golden");
const SCRATCH = join(import.meta.dir, `tmp-verify-${process.pid}`);
mkdirSync(SCRATCH, { recursive: true });
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

function run(args: string[]): { code: number | null; out: string } {
  const r = spawnSync("node", [SCRIPT, ...args], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
function put(name: string, text: string): string {
  const path = join(SCRATCH, name);
  writeFileSync(path, text);
  return path;
}

const goldenNames = readdirSync(GOLDEN).filter((n) => n.endsWith(".manifest.json"));

describe("verifyManifest", () => {
  const good = buildManifest(readyInput()).manifestJson;

  test("accepts every golden file", () => {
    expect(goldenNames.length).toBe(5);
    for (const name of goldenNames) {
      const r = verifyManifest(readFileSync(join(GOLDEN, name), "utf8"));
      expect(r.problems).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  test("rejects a changed field", () => {
    const o = JSON.parse(good);
    o.decision.status = "blocked";
    const r = verifyManifest(JSON.stringify(o));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain("Digest mismatch");
    expect(r.expectedDigest).not.toBe(r.actualDigest);
  });

  test("rejects truncated, non-object, wrong major version, missing integrity", () => {
    expect(verifyManifest(good.slice(0, 100)).ok).toBe(false);
    expect(verifyManifest("[]").ok).toBe(false);
    expect(verifyManifest("null").ok).toBe(false);
    const v2 = JSON.parse(good);
    v2.schemaVersion = "2.0.0";
    expect(verifyManifest(JSON.stringify(v2)).problems.join()).toContain("schemaVersion");
    const none = JSON.parse(good);
    delete none.integrity;
    expect(verifyManifest(JSON.stringify(none)).problems.join()).toContain("integrity");
  });

  test("accepts a 1.y minor version when the digest matches", () => {
    const o = JSON.parse(good);
    const { integrity, ...rest } = o;
    rest.schemaVersion = "1.7.0";
    rest.futureField = { a: 1 };
    const digest = buildManifestDigest(rest);
    const r = verifyManifest(JSON.stringify({ ...rest, integrity: { ...integrity, digest } }));
    expect(r.problems).toEqual([]);
  });

  test("rejects duplicate keys (JSON.parse would keep the last)", () => {
    const dup = good.replace('"sequence": 1,', '"sequence": 1,\n  "sequence": 1,');
    expect(dup).not.toBe(good);
    const r = verifyManifest(dup);
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain("Duplicate key");
  });

  test("rejects integers beyond 2^53 and -0", () => {
    expect(verifyManifest(good.replace('"sequence": 1,', '"sequence": 9007199254740993,')).ok).toBe(false);
    expect(verifyManifest(good.replace('"sequence": 1,', '"sequence": -0,')).ok).toBe(false);
  });
});

function buildManifestDigest(rest: unknown): string {
  // Same rule as the library: sha256 over canonical JSON.
  return verifyManifest(JSON.stringify({ ...(rest as object), integrity: { algorithm: "sha256", canonicalization: "cast-c14n-1", digest: "0".repeat(64) } }))
    .actualDigest as string;
}

describe("verifyFiles", () => {
  const m = { files: [
    { path: "a.pdf", size: 3, sha256: "a".repeat(64) },
    { path: "b.png", size: 4, sha256: "b".repeat(64) },
    { path: "c.txt", size: 5, sha256: "c".repeat(64) },
    { path: "d.txt", size: 6, sha256: "d".repeat(64) },
  ] };
  test("reports match, hash_mismatch, size_mismatch, missing and unlisted", () => {
    const r = verifyFiles(m, [
      { path: "a.pdf", size: 3, sha256: "a".repeat(64) },
      { path: "b.png", size: 4, sha256: "0".repeat(64) },
      { path: "c.txt", size: 9, sha256: "c".repeat(64) },
      { path: "z.txt", size: 1, sha256: "z" },
    ]);
    expect(r.results.map((x) => x.status)).toEqual(["match", "hash_mismatch", "size_mismatch", "missing"]);
    expect(r.unlisted).toEqual(["z.txt"]);
  });
});

describe("verify.mjs", () => {
  test("agrees with verifyManifest on every golden file (exit 0)", () => {
    for (const name of goldenNames) {
      const r = run([join(GOLDEN, name)]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("OK");
    }
  });

  test("agrees on tampered variants (exit 1)", () => {
    const good = buildManifest(blockedInput()).manifestJson;
    const o = JSON.parse(good);
    o.delivery.name = "other";
    const dup = good.replace('"sequence": 1,', '"sequence": 1,\n  "sequence": 1,');
    const variants = {
      changed: JSON.stringify(o),
      truncated: good.slice(0, 200),
      duplicate: dup,
      bigint: good.replace('"sequence": 1,', '"sequence": 9007199254740993,'),
      major: good.replace('"schemaVersion": "1.0.0"', '"schemaVersion": "2.0.0"'),
    };
    for (const [name, text] of Object.entries(variants)) {
      const path = put(`${name}.json`, text);
      expect(verifyManifest(text).ok).toBe(false);
      expect(run([path]).code).toBe(1);
    }
  });

  test("unreadable input and bad usage exit 2", () => {
    expect(run([join(SCRATCH, "nope.json")]).code).toBe(2);
    expect(run([]).code).toBe(2);
    expect(run([join(GOLDEN, goldenNames[0]!), "--files"]).code).toBe(2);
  });
});

/** Build a manifest whose inventory has the given files, written under SCRATCH. */
function manifestWith(name: string, files: { path: string; content?: string }[]): string {
  const stored = files.map((f, i) =>
    file(`g${i}`, f.path, {
      name: "x",
      size: Buffer.byteLength(f.content ?? "hello"),
      sha256: sha256Hex(f.content ?? "hello"),
    }),
  );
  const base = needsReviewInput();
  const input = { ...base, files: stored, run: { ...base.run, files: [] } };
  return put(`${name}.manifest.json`, buildManifest(input).manifestJson);
}

describe("verify.mjs --files path safety (R5)", () => {
  const folder = join(SCRATCH, "delivered");
  mkdirSync(join(folder, "docs"), { recursive: true });
  writeFileSync(join(folder, "docs", "ok.txt"), "hello");
  writeFileSync(join(folder, "other.txt"), "hello");
  const outside = join(SCRATCH, "outside.txt");
  writeFileSync(outside, "hello");

  test("matching files exit 0; listed and unlisted are reported", () => {
    const m = manifestWith("good", [{ path: "docs/ok.txt" }]);
    const r = run([m, "--files", folder]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("match    docs/ok.txt");
    expect(r.out).toContain("unlisted other.txt");
  });

  test("wrong bytes and missing files exit 2", () => {
    const m = manifestWith("bad", [{ path: "docs/ok.txt", content: "different" }, { path: "gone.txt" }]);
    const r = run([m, "--files", folder]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("MISMATCH docs/ok.txt");
    expect(r.out).toContain("missing  gone.txt");
  });

  const unsafe: [string, string][] = [
    ["parent segment", "../outside.txt"],
    ["nested parent segment", "docs/../../outside.txt"],
    ["backslash parent segment", "docs\\..\\..\\outside.txt"],
    ["absolute posix path", outside.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "")],
    ["absolute path", outside],
    ["drive letter", "C:\\Windows\\win.ini"],
    ["drive letter relative", "C:win.ini"],
    ["leading backslash", "\\outside.txt"],
    ["NUL byte", "docs/ok.txt\u0000.png"],
  ];
  for (const [label, path] of unsafe) {
    test(`rejects ${label} and never reports a match`, () => {
      const m = manifestWith(`unsafe-${label.replace(/\W+/g, "-")}`, [{ path }]);
      const r = run([m, "--files", folder]);
      expect(r.code).toBe(2);
      expect(r.out).toContain("UNSAFE");
      expect(r.out).not.toMatch(/^match/m);
    });
  }

  test("strips control characters from printed output", () => {
    const m = manifestWith("ansi", [{ path: "\u001b[31mred\u001b[0m\u202E.txt" }]);
    const r = run([m, "--files", folder]);
    expect(r.out).not.toContain("\u001b");
    expect(r.out).not.toContain("\u202E");
    expect(r.out).toContain("missing  ?[31mred?[0m?.txt");
  });

  test("skips symbolic links (skipped when the OS refuses to create one)", () => {
    const link = join(folder, "link.txt");
    try {
      symlinkSync(outside, link);
    } catch {
      return; // Windows without developer mode cannot create symlinks.
    }
    const m = manifestWith("symlink", [{ path: "link.txt" }]);
    const r = run([m, "--files", folder]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("SKIPPED  link.txt");
    expect(r.out).not.toMatch(/^match/m);
    expect(r.out).not.toContain("unlisted link.txt");
  });
});
