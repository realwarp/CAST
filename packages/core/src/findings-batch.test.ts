import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FindingCategory, InspectionKind, Severity } from "@cast/shared";
import { DeliveryRepository } from "./repository";

/**
 * F2/F3 (docs/SECURITY-REVIEW.md): appendFindings used one autocommit per row,
 * which froze the synchronous server for ~4 ms per finding. The batch must be a
 * single transaction: fast, atomic, and identical in result and order.
 */

const makeFinding = (title: string) => ({
  ruleId: "test.rule",
  fileId: null,
  fileName: null,
  category: FindingCategory.Anomaly,
  severity: Severity.Low,
  confidence: 0.5,
  title,
  explanation: "ex",
  evidence: [],
  recommendedAction: "act",
  reviewRequired: false,
  kind: InspectionKind.Verified,
  limitation: null,
});

let dir: string | null = null;
let repo: DeliveryRepository | null = null;

afterEach(() => {
  repo?.close();
  repo = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("appendFindings batch", () => {
  test("a failing row rolls back the whole batch", async () => {
    repo = await DeliveryRepository.memory();
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const bad = { ...makeFinding("bad"), title: null as unknown as string };
    expect(() => repo!.appendFindings(d.id, [makeFinding("a"), makeFinding("b"), bad], "run-1")).toThrow();
    expect(repo.listFindings(d.id)).toHaveLength(0);
    // The connection is usable afterwards (no dangling transaction).
    repo.appendFindings(d.id, [makeFinding("c")], "run-2");
    expect(repo.listFindings(d.id)).toHaveLength(1);
  });

  test("returns findings in input order and lists them in the same order", async () => {
    repo = await DeliveryRepository.memory();
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const titles = Array.from({ length: 50 }, (_, i) => `f${i}`);
    const out = repo.appendFindings(d.id, titles.map(makeFinding), "run-1");
    expect(out.map((f) => f.title)).toEqual(titles);
    expect(out.every((f) => f.status === "open" && f.runId === "run-1")).toBe(true);
    expect(repo.listFindingsByRun("run-1").map((f) => f.title)).toEqual(titles);
    expect(repo.listFindingsByRun("run-1").map((f) => f.id)).toEqual(out.map((f) => f.id));
  });

  test("1,000 findings on a file-backed database commit in well under a second", async () => {
    dir = mkdtempSync(join(tmpdir(), "cast-fb-"));
    repo = await DeliveryRepository.open(join(dir, "t.db"));
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const findings = Array.from({ length: 1000 }, (_, i) => makeFinding(`f${i}`));
    const start = performance.now();
    repo.appendFindings(d.id, findings, "run-1");
    const ms = performance.now() - start;
    expect(repo.listFindingsByRun("run-1")).toHaveLength(1000);
    expect(ms).toBeLessThan(1000);
  });
});
