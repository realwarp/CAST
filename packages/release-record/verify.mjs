#!/usr/bin/env node
// Standalone verifier for a CAST inspection record. Needs Node 18+, nothing else.
//
//   node verify.mjs record.json [--files <folder>]
//
// Exit codes: 0 all good, 1 manifest invalid or digest mismatch,
//             2 file mismatch, missing/unsafe file, or unreadable input.
//
// The digest is over canonical JSON (cast-c14n-1), NOT the SHA-256 of the file.
// A match proves only that the bytes equal what the manifest lists. Anyone who
// edits a manifest can recompute its digest: CAST does not sign records.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const clean = (s) => String(s).replace(CONTROL, "?");

function str(s) {
  if (LONE.test(s)) throw new Error("lone surrogate in string");
  return JSON.stringify(s);
}
function canon(v) {
  if (v === null) return "null";
  switch (typeof v) {
    case "string":
      return str(v);
    case "number":
      if (!Number.isFinite(v)) throw new Error("number is not finite");
      if (Object.is(v, -0)) throw new Error("negative zero");
      if (Number.isInteger(v) && Math.abs(v) > 2 ** 53) throw new Error("integer beyond 2^53");
      return JSON.stringify(v);
    case "boolean":
      return v ? "true" : "false";
    case "object":
      if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
      return `{${Object.keys(v)
        .sort()
        .filter((k) => v[k] !== undefined)
        .map((k) => `${str(k)}:${canon(v[k])}`)
        .join(",")}}`;
    default:
      throw new Error(`unsupported type ${typeof v}`);
  }
}
const sha = (data) => createHash("sha256").update(data).digest("hex");

function scan(text) {
  const dup = [];
  const unsafe = [];
  let i = 0;
  const ws = () => {
    while (" \t\n\r".includes(text[i] ?? "x")) i++;
  };
  const rs = () => {
    const s = i;
    i++;
    while (text[i] !== '"') {
      if (text[i] === "\\") i++;
      i++;
    }
    i++;
    return JSON.parse(text.slice(s, i));
  };
  const val = (p) => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      ws();
      if (text[i] === "}") return void i++;
      const seen = new Set();
      for (;;) {
        ws();
        const k = rs();
        if (seen.has(k)) dup.push(`${p}/${k}`);
        seen.add(k);
        ws();
        i++;
        val(`${p}/${k}`);
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        return void i++;
      }
    }
    if (c === "[") {
      i++;
      ws();
      if (text[i] === "]") return void i++;
      let n = 0;
      for (;;) {
        val(`${p}[${n++}]`);
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        return void i++;
      }
    }
    if (c === '"') return void rs();
    const s = i;
    while (i < text.length && !",}] \t\n\r".includes(text[i])) i++;
    const t = text.slice(s, i);
    if (/^-?\d{16,}$/.test(t)) {
      const b = BigInt(t);
      if (b > 2n ** 53n || b < -(2n ** 53n)) unsafe.push(p || "/");
    }
  };
  val("");
  return { dup, unsafe };
}

function verifyManifest(text) {
  const problems = [];
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { problems: ["Not valid JSON."] };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { problems: ["Manifest must be a JSON object."] };
  }
  try {
    const s = scan(text);
    for (const k of s.dup) problems.push(`Duplicate key: ${k}`);
    for (const k of s.unsafe) problems.push(`Integer beyond 2^53 at ${k}`);
  } catch {
    return { problems: ["Could not scan the JSON text."] };
  }
  if (typeof value.schemaVersion !== "string" || !/^1\.\d+\.\d+$/.test(value.schemaVersion)) {
    problems.push("Unsupported schemaVersion (major version 1 only).");
  }
  const block = value.integrity;
  if (block === null || typeof block !== "object" || Array.isArray(block)) {
    problems.push("Missing integrity block.");
    return { problems, value };
  }
  if (block.algorithm !== "sha256") problems.push("Unsupported integrity algorithm.");
  if (block.canonicalization !== "cast-c14n-1") problems.push("Unsupported canonicalization.");
  if (typeof block.digest !== "string") problems.push("Missing integrity digest.");
  const { integrity: _omit, ...rest } = value;
  let actual = null;
  try {
    actual = sha(canon(rest));
  } catch (error) {
    problems.push(`Cannot canonicalize: ${error.message}`);
    return { problems, value };
  }
  if (typeof block.digest === "string" && block.digest !== actual) {
    problems.push("Digest mismatch: the manifest was changed.");
  }
  return { problems, value, expected: block.digest, actual };
}

/** Returns an error string, or null when the manifest path is safe to join. */
function unsafePath(p) {
  if (typeof p !== "string" || p === "") return "empty path";
  if (p.includes("\0")) return "NUL in path";
  if (/^[A-Za-z]:/.test(p)) return "drive letter";
  if (p.startsWith("/") || p.startsWith("\\") || path.isAbsolute(p)) return "absolute path";
  if (p.split(/[\\/]+/).includes("..")) return "parent segment";
  return null;
}

function walk(root, rel, out, limit) {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (out.length >= limit) return;
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(root, r, out, limit);
    else if (entry.isFile()) out.push(r);
  }
}

function verifyFiles(files, folder) {
  let bad = 0;
  const root = fs.realpathSync(path.resolve(folder));
  const listed = new Set();
  for (const f of files) {
    const label = clean(f && f.path);
    const why = unsafePath(f && f.path);
    if (why) {
      console.log(`UNSAFE   ${label} (${why})`);
      bad++;
      continue;
    }
    listed.add(String(f.path).replace(/\\/g, "/"));
    const full = path.resolve(root, f.path);
    if (full !== root && !full.startsWith(root + path.sep)) {
      console.log(`UNSAFE   ${label} (outside folder)`);
      bad++;
      continue;
    }
    let st;
    try {
      st = fs.lstatSync(full);
    } catch {
      console.log(`missing  ${label}`);
      bad++;
      continue;
    }
    if (st.isSymbolicLink()) {
      console.log(`SKIPPED  ${label} (symbolic link)`);
      bad++;
      continue;
    }
    let real;
    try {
      real = fs.realpathSync(full);
    } catch {
      console.log(`missing  ${label}`);
      bad++;
      continue;
    }
    if (!real.startsWith(root + path.sep) || !st.isFile()) {
      console.log(`UNSAFE   ${label} (not a plain file inside folder)`);
      bad++;
      continue;
    }
    const data = fs.readFileSync(real);
    if (data.length !== f.size) {
      console.log(`MISMATCH ${label} (size)`);
      bad++;
    } else if (sha(data) !== f.sha256) {
      console.log(`MISMATCH ${label} (sha256)`);
      bad++;
    } else {
      console.log(`match    ${label}`);
    }
  }
  const found = [];
  walk(root, "", found, 100000);
  for (const name of found.sort()) {
    if (!listed.has(name)) console.log(`unlisted ${clean(name)}`);
  }
  return bad;
}

function main(argv) {
  const manifestPath = argv[0];
  const filesIdx = argv.indexOf("--files");
  const folder = filesIdx >= 0 ? argv[filesIdx + 1] : null;
  if (!manifestPath || manifestPath.startsWith("--") || (filesIdx >= 0 && !folder)) {
    console.error("Usage: node verify.mjs record.json [--files <folder>]");
    return 2;
  }
  let text;
  try {
    text = fs.readFileSync(manifestPath, "utf8");
  } catch (error) {
    console.error(`Cannot read manifest: ${clean(error.message)}`);
    return 2;
  }
  const r = verifyManifest(text);
  if (r.problems.length) {
    for (const p of r.problems) console.log(`FAIL  ${clean(p)}`);
    return 1;
  }
  console.log(`OK    manifest digest ${r.actual}`);
  console.log("      (digest is over canonical JSON, not the SHA-256 of the file)");
  if (folder === null) return 0;
  if (!Array.isArray(r.value.files)) {
    console.log("FAIL  manifest has no files inventory");
    return 2;
  }
  let bad;
  try {
    bad = verifyFiles(r.value.files, folder);
  } catch (error) {
    console.error(`Cannot read folder: ${clean(error.message)}`);
    return 2;
  }
  console.log(
    bad === 0
      ? "OK    every listed file matches. This proves only that the bytes equal what the manifest lists."
      : `FAIL  ${bad} file problem(s).`,
  );
  return bad === 0 ? 0 : 2;
}

process.exitCode = main(process.argv.slice(2));
