/**
 * Runs @cast/intelligence over the evaluation packages, using the shipped text
 * extractor exactly as apps/server/src/scan.ts does (same per-file and total
 * character budgets, same input shape). No product code is changed, no server
 * is started, nothing leaves the machine.
 *
 *   bun docs/eval/run.ts <scratchRoot> [outJson]
 *
 * Expected values come from the JSON block in EXPECTED.md.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { extractText } from "../../packages/inspectors/src/index.ts";
import { DEFAULT_PACKAGE_LIMITS, analyzePackage } from "../../packages/intelligence/src/index.ts";
import { PACKAGES } from "./packages.ts";

const root = process.argv[2]!;
const outPath = process.argv[3] ?? join(root, "results.json");

const md = readFileSync(join(import.meta.dir, "EXPECTED.md"), "utf8");
const block = /```json\n([\s\S]*?)\n```/.exec(md)![1]!;
const EXPECTED = JSON.parse(block) as Record<string, { findings: Record<string, number>; status?: Record<string, string> }>;

type Row = { pkg: string; rule: string; expected: number; actual: number; tp: number; fp: number; miss: number };
const rows: Row[] = [];
const statusRows: { pkg: string; rule: string; expected: string; actual: string; ok: boolean }[] = [];
const checkStatus: Record<string, Record<string, number>> = {};
const pkgOut: unknown[] = [];

for (const p of PACKAGES) {
  const files = [];
  const extracted = [];
  const byId = new Map<string, string>();
  let budget = DEFAULT_PACKAGE_LIMITS.maxTextCharsTotal;
  const exFail: { file: string; reasons: string[] }[] = [];
  for (let i = 0; i < p.files.length; i++) {
    const f = p.files[i]!;
    const bytes = readFileSync(join(root, f.from));
    const id = `f${i + 1}`;
    byId.set(id, f.as);
    const ext = extname(f.as).replace(/^\./, "").toLowerCase() || null;
    files.push({
      id, name: f.as, path: f.as, extension: ext, format: ext ?? "unknown",
      size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      status: "inspected" as const, position: i,
    });
    const cap = Math.min(DEFAULT_PACKAGE_LIMITS.maxTextCharsPerFile, budget);
    const r = await extractText(new Uint8Array(bytes), { extension: ext }, { maxTextChars: cap });
    budget = Math.max(0, budget - r.segments.reduce((n, s) => n + s.text.length, 0));
    if (!r.extractable) exFail.push({ file: f.as, reasons: r.limitations });
    extracted.push({ fileId: id, extractable: r.extractable, segments: r.segments, metadata: r.metadata, limitations: r.limitations });
  }
  const input = {
    runId: `eval-${p.id}`,
    delivery: { id: `eval-${p.id}`, name: "", recipient: p.recipient, brief: p.brief },
    requirements: (p.requirements ?? []).map((r, i) => ({
      id: `q${i + 1}`, label: r.label, description: r.description ?? "", required: true,
      matchedFileIds: [] as string[], confirmed: false, status: "unverified",
    })),
    files, extracted,
  };
  // deno-lint-ignore no-explicit-any
  const a1 = analyzePackage(input as any);
  // deno-lint-ignore no-explicit-any
  const a2 = analyzePackage(input as any);
  const deterministic = JSON.stringify(a1) === JSON.stringify(a2);

  const exp = EXPECTED[p.id] ?? { findings: {} };
  const actual: Record<string, number> = {};
  for (const f of a1.findings) {
    const k = f.ruleId.replace(/^package\./, "");
    actual[k] = (actual[k] ?? 0) + 1;
  }
  const rules = new Set([...Object.keys(exp.findings), ...Object.keys(actual)]);
  for (const rule of rules) {
    const e = exp.findings[rule] ?? 0, g = actual[rule] ?? 0;
    rows.push({ pkg: p.id, rule, expected: e, actual: g, tp: Math.min(e, g), fp: Math.max(g - e, 0), miss: Math.max(e - g, 0) });
  }
  for (const c of a1.checks) {
    const k = c.checkId.replace(/^package\./, "");
    (checkStatus[k] ??= {})[c.status] = (checkStatus[k]![c.status] ?? 0) + 1;
  }
  for (const [rule, want] of Object.entries(exp.status ?? {})) {
    const got = a1.checks.find((c) => c.checkId === `package.${rule}`)?.status ?? "MISSING";
    statusRows.push({ pkg: p.id, rule, expected: want, actual: got, ok: got === want });
  }
  pkgOut.push({
    id: p.id, title: p.title, kind: p.kind, deterministic, complete: a1.complete,
    extractionFailures: exFail,
    checks: a1.checks.map((c) => ({ rule: c.checkId.replace(/^package\./, ""), status: c.status, considered: c.filesConsidered, excluded: c.filesExcluded, detail: c.detail })),
    findings: a1.findings.map((f) => ({
      rule: f.ruleId.replace(/^package\./, ""), severity: f.severity, title: f.title,
      evidence: f.evidence.map((e) => ({ file: byId.get(e.fileId ?? "") ?? e.fileId, locator: e.locator, excerpt: (e.excerpt ?? "").slice(0, 120) })),
    })),
    limitations: a1.limitations,
    expected: exp,
  });
  console.log(`${p.id}: findings=${a1.findings.length} complete=${a1.complete} det=${deterministic} exFail=${exFail.length}`);
}

writeFileSync(outPath, JSON.stringify({ rows, statusRows, checkStatus, packages: pkgOut }, null, 1));
console.log("wrote", outPath);
