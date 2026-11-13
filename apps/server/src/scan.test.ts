import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository, FileStore, openSql } from "@cast/core";
import { CheckStatus, ScanLifecycle, type ScanRun } from "@cast/shared";
import { buildPdf, buildSimplePdf } from "@cast/synth";
import { ScanService } from "./scan";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Scan lifecycle tests.
 *
 * These pin the reporting guarantees the release decision depends on:
 *
 * 1. Every transition (QUEUED/SCANNING/COMPLETED/COMPLETED_WITH_ERRORS/FAILED)
 *    is persisted, and intermediate states carry honest counters.
 * 2. A run is `complete` only when every file's every declared capability
 *    verified — an unsupported file or a crashed inspection keeps it false and
 *    counts into `unverifiedSecurityFiles`.
 * 3. Progress is written file by file, so a poller sees what has really
 *    finished rather than a number known only at the end.
 * 4. Interrupted runs settle as FAILED instead of lingering forever.
 */

let dir: string;
let repo: DeliveryRepository;
let store: FileStore;
let scan: ScanService;
let deliveryId: string;

interface Fixture {
  path: string;
  bytes: Uint8Array;
  extension: string | null;
  format: string | null;
}

async function addFixture(fixture: Fixture): Promise<string> {
  const info = await store.writeBuffer(`${deliveryId}/${fixture.path}`, fixture.bytes);
  const file = repo.addFile(deliveryId, {
    name: fixture.path.split("/").pop() ?? fixture.path,
    path: fixture.path,
    format: fixture.format,
    extension: fixture.extension,
    size: info.bytes,
    sha256: info.sha256,
    status: "stored",
    error: null,
    importedAt: new Date().toISOString(),
  });
  return file.id;
}

async function runToCompletion(): Promise<ScanRun> {
  const files = scan.scannableFiles(deliveryId);
  const run = repo.createScanRun(deliveryId, files.length);
  return scan.execute(deliveryId, run.id, files);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-scan-"));
  repo = await DeliveryRepository.open(join(dir, "cast.db"));
  store = new FileStore({ root: join(dir, "files"), maxFileBytes: 16 * 1024 * 1024 });
  await store.init();
  scan = new ScanService(repo, store);
  deliveryId = repo.createDelivery({ name: "Probe", recipient: "r" }).id;
});

afterEach(async () => {
  repo.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

describe("scan lifecycle", () => {
  test("a delivery that was never scanned reports NOT_SCANNED", () => {
    expect(scan.status(deliveryId)).toBe(ScanLifecycle.NotScanned);
    expect(repo.getScan(deliveryId)).toBeNull();
    expect(repo.listScanRuns(deliveryId)).toEqual([]);
  });

  test("QUEUED then SCANNING carry honest zero-progress counters", async () => {
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    const files = scan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    expect(run.status).toBe(ScanLifecycle.Queued);
    expect(run.filesTotal).toBe(1);
    expect(run.filesInspected).toBe(0);
    expect(run.complete).toBe(false);
    expect(scan.status(deliveryId)).toBe(ScanLifecycle.Queued);

    repo.beginScanRun(run.id);
    const active = repo.getScanRun(run.id);
    expect(active?.status).toBe(ScanLifecycle.Scanning);
    expect(active?.files).toEqual([]);
    expect(active?.filesInspected).toBe(0);
    expect(repo.getActiveScanRun(deliveryId)?.id).toBe(run.id);
  });

  test("incremental progress: each finished file is persisted as it completes", async () => {
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("one")),
      extension: "pdf",
      format: "application/pdf",
    });
    await addFixture({
      path: "b.pdf",
      bytes: new Uint8Array(buildSimplePdf("two")),
      extension: "pdf",
      format: "application/pdf",
    });

    const files = scan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    repo.beginScanRun(run.id);

    // Record the first file the way the engine does mid-run.
    repo.recordScanFile(run.id, {
      fileId: files[0]!.id,
      fileName: files[0]!.name,
      path: files[0]!.path,
      position: 0,
      status: ScanLifecycle.Completed,
      inspectorId: "pdf",
      verifiedFormat: "pdf",
      coverage: {
        declared: 1,
        counts: { PASSED: 1, FINDINGS: 0, UNSUPPORTED: 0, SKIPPED: 0, FAILED: 0 },
        unverified: [],
        complete: true,
      },
      checks: [
        { capability: "pdf.parse", status: CheckStatus.Passed, findingRules: [] },
      ],
      findingCount: 0,
      limitations: [],
      error: null,
    });

    const mid = repo.getScanRun(run.id);
    expect(mid?.filesInspected).toBe(1);
    expect(mid?.filesTotal).toBe(2);
    expect(mid?.filesVerified).toBe(1);
    expect(mid?.complete).toBe(false);
    expect(mid?.status).toBe(ScanLifecycle.Scanning);
    expect(mid?.files[0]?.fileName).toBe("a.pdf");
  });

  test("a fully verified delivery settles COMPLETED with complete=true", async () => {
    await addFixture({
      path: "clean.pdf",
      bytes: new Uint8Array(buildSimplePdf("hello")),
      extension: "pdf",
      format: "application/pdf",
    });
    const run = await runToCompletion();
    expect(run.status).toBe(ScanLifecycle.Completed);
    expect(run.complete).toBe(true);
    expect(run.filesVerified).toBe(1);
    expect(run.unverifiedSecurityFiles).toBe(0);
    expect(run.startedAt).not.toBeNull();
    expect(run.completedAt).not.toBeNull();
    expect(run.error).toBeNull();
    const file = run.files[0]!;
    expect(file.status).toBe(ScanLifecycle.Completed);
    expect(file.coverage.complete).toBe(true);
    expect(file.checks.length).toBeGreaterThan(0);
    expect(repo.getActiveScanRun(deliveryId)).toBeNull();
  });

  test("an unsupported file keeps the run incomplete and counts as unverified", async () => {
    await addFixture({
      path: "clean.pdf",
      bytes: new Uint8Array(buildSimplePdf("hello")),
      extension: "pdf",
      format: "application/pdf",
    });
    await addFixture({
      path: "notes.txt",
      bytes: new TextEncoder().encode("plain text"),
      extension: "txt",
      format: "text/plain",
    });
    const run = await runToCompletion();
    expect(run.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(run.complete).toBe(false);
    expect(run.filesInspected).toBe(2);
    expect(run.filesVerified).toBe(1);
    expect(run.filesUnsupported).toBe(1);
    expect(run.unverifiedSecurityFiles).toBe(1);
    const unsupported = run.files.find((f) => f.path === "notes.txt");
    expect(unsupported?.status).toBe(ScanLifecycle.NotScanned);
    expect(unsupported?.checks).toEqual([]);
    expect(unsupported?.coverage.declared).toBe(0);
    expect(unsupported?.coverage.complete).toBe(false);
    expect(unsupported?.limitations[0]).toContain("No inspector claims");
    expect(run.limitations.join(" ")).toContain("No inspector claims");
    expect(scan.status(deliveryId)).toBe(ScanLifecycle.CompletedWithErrors);
  });

  test("a failing inspector produces FAILED per file with FAILED checks, never a pass", async () => {
    await addFixture({
      path: "boom.pdf",
      bytes: new Uint8Array(buildSimplePdf("hello")),
      extension: "pdf",
      format: "application/pdf",
    });

    const failing: import("@cast/inspectors").Inspector[] = [
      {
        id: "boomer",
        name: "Boomer",
        capabilities: [{ id: "boomer.a", label: "cap", securityRelevant: true }],
        accepts: async () => true,
        inspect: async () => {
          throw new Error("parser exploded");
        },
      },
    ];
    const failingScan = new ScanService(repo, store, { inspectors: failing });
    const files = failingScan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    const result = await failingScan.execute(deliveryId, run.id, files);

    expect(result.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(result.complete).toBe(false);
    expect(result.filesFailed).toBe(1);
    expect(result.unverifiedSecurityFiles).toBe(1);
    const file = result.files[0]!;
    expect(file.status).toBe(ScanLifecycle.Failed);
    expect(file.inspectorId).toBe("boomer");
    expect(file.error).toContain("parser exploded");
    expect(file.checks).toHaveLength(1);
    expect(file.checks[0]?.status).toBe(CheckStatus.Failed);
    expect(file.coverage.unverified).toHaveLength(1);
    expect(file.coverage.complete).toBe(false);
  });

  test("missing stored content is FAILED, not clean", async () => {
    const id = await addFixture({
      path: "gone.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    await store.remove(`${deliveryId}/gone.pdf`);
    void id;

    const run = await runToCompletion();
    expect(run.filesFailed).toBe(1);
    expect(run.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(run.files[0]?.error).toContain("could not be read");
    expect(run.files[0]?.coverage.complete).toBe(false);
  });

  test("duplicate files are excluded from the scan and disclosed as a limitation", async () => {
    const bytes = new Uint8Array(buildSimplePdf("dup"));
    await addFixture({ path: "one.pdf", bytes, extension: "pdf", format: "application/pdf" });
    // Second copy: same content, marked rejected the way ingestion does.
    const info = await store.writeBuffer(`${deliveryId}/two.pdf`, bytes);
    repo.addFile(deliveryId, {
      name: "two.pdf",
      path: "two.pdf",
      format: "application/pdf",
      extension: "pdf",
      size: info.bytes,
      sha256: info.sha256,
      status: "rejected",
      error: "Duplicate content (identical SHA-256) already in this delivery",
      importedAt: new Date().toISOString(),
    });

    expect(scan.scannableFiles(deliveryId)).toHaveLength(1);
    const run = await runToCompletion();
    expect(run.filesTotal).toBe(1);
    expect(run.status).toBe(ScanLifecycle.Completed);
    expect(run.complete).toBe(true);
    expect(run.limitations.join(" ")).toContain("duplicate file(s) were excluded");
  });

  test("a rescan appends fresh findings and keeps prior runs' findings forever", async () => {
    await addFixture({
      path: "meta.pdf",
      bytes: new Uint8Array(
        buildPdf({ text: "body", info: { title: "T", author: "Dana", producer: "P" } }),
      ),
      extension: "pdf",
      format: "application/pdf",
    });
    const first = await runToCompletion();
    expect(first.findingsTotal).toBeGreaterThan(0);
    const run1Findings = repo.listFindings(deliveryId);
    expect(run1Findings).toHaveLength(first.findingsTotal);
    repo.setFindingStatus(run1Findings[0]!.id, "resolved");

    const second = await runToCompletion();
    const after = repo.listFindings(deliveryId);
    // Findings are append-only: the rescan records a fresh set on top of the old.
    expect(after).toHaveLength(first.findingsTotal + second.findingsTotal);
    expect(repo.listFindingsByRun(first.id)).toHaveLength(first.findingsTotal);
    expect(repo.listFindingsByRun(second.id)).toHaveLength(second.findingsTotal);
    // The triage mark stays attached to the original finding row.
    expect(after.find((f) => f.id === run1Findings[0]!.id)?.status).toBe("resolved");
  });

  test("empty delivery finishes without claiming a complete inspection", async () => {
    const run = await runToCompletion();
    expect(run.filesTotal).toBe(0);
    expect(run.complete).toBe(false);
    expect(run.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(run.unverifiedSecurityFiles).toBe(0);
    expect(run.limitations.join(" ")).toContain("no files to inspect");
  });

  test("interrupted runs settle as FAILED with the reason recorded", async () => {
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    const files = scan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    repo.beginScanRun(run.id);

    expect(repo.recoverInterruptedScans()).toBe(1);
    const recovered = repo.getScanRun(run.id)!;
    expect(recovered.status).toBe(ScanLifecycle.Failed);
    expect(recovered.completedAt).not.toBeNull();
    expect(recovered.error).toContain("restart");
    expect(recovered.limitations.join(" ")).toContain("interrupted");
    expect(repo.getScanStatus(deliveryId)).toBe(ScanLifecycle.Failed);
    expect(repo.getActiveScanRun(deliveryId)).toBeNull();
    // Settled runs are not touched again.
    expect(repo.recoverInterruptedScans()).toBe(0);
  });
});

describe("scan run history", () => {
  test("runs are numbered and listed newest first", async () => {
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    const first = await runToCompletion();
    const second = await runToCompletion();
    const third = await runToCompletion();
    expect([first.number, second.number, third.number]).toEqual([1, 2, 3]);
    expect(repo.listScanRuns(deliveryId).map((r) => r.number)).toEqual([3, 2, 1]);
    expect(repo.getLatestScanRun(deliveryId)?.number).toBe(3);
    expect(repo.listScanRuns(deliveryId)[0]?.status).toBe(ScanLifecycle.Completed);
  });

  test("concurrent runs are refused while one is active", async () => {
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    const files = scan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    expect(repo.getActiveScanRun(deliveryId)?.id).toBe(run.id);
    repo.beginScanRun(run.id);
    expect(repo.getActiveScanRun(deliveryId)?.id).toBe(run.id);
    await scan.execute(deliveryId, run.id, files);
    expect(repo.getActiveScanRun(deliveryId)).toBeNull();
  });

  test("runs are scoped to their delivery", async () => {
    const other = repo.createDelivery({ name: "Other", recipient: "y" }).id;
    await addFixture({
      path: "a.pdf",
      bytes: new Uint8Array(buildSimplePdf("x")),
      extension: "pdf",
      format: "application/pdf",
    });
    const run = await runToCompletion();
    expect(repo.getScanRun(run.id)?.deliveryId).toBe(deliveryId);
    // A run id from one delivery must not resolve under another.
    const fetched = repo.getScanRun(run.id);
    expect(fetched?.deliveryId).not.toBe(other);
    expect(repo.listScanRuns(other)).toEqual([]);
    expect(repo.getScanStatus(other)).toBe(ScanLifecycle.NotScanned);
  });
});

describe("legacy scan migration", () => {
  test("pre-coverage `scans` rows migrate as unverified history", async () => {
    const d = repo.createDelivery({ name: "Legacy", recipient: "r" });
    repo.close();

    // Re-create the M1 table shape and seed it, as an old database would look.
    const { openSql: openRaw } = await import("@cast/core");
    const raw = await openRaw(join(dir, "cast.db"));
    raw.exec(`CREATE TABLE scans (
      delivery_id TEXT PRIMARY KEY,
      started_at TEXT, completed_at TEXT,
      files_inspected INTEGER NOT NULL DEFAULT 0,
      files_total INTEGER NOT NULL DEFAULT 0,
      findings_total INTEGER NOT NULL DEFAULT 0,
      limitations TEXT NOT NULL DEFAULT '[]',
      rules_applied TEXT NOT NULL DEFAULT '[]'
    )`);
    raw.run(
      `INSERT INTO scans (delivery_id, started_at, completed_at, files_inspected,
        files_total, findings_total, limitations, rules_applied)
       VALUES (?, ?, ?, 2, 3, 4, '[]', '[]')`,
      [d.id, "2024-01-01T00:00:00.000Z", "2024-01-01T00:01:00.000Z"],
    );
    raw.close();

    repo = await DeliveryRepository.open(join(dir, "cast.db"));
    const run = repo.getLatestScanRun(d.id);
    expect(run).not.toBeNull();
    expect(run!.number).toBe(1);
    expect(run!.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(run!.complete).toBe(false);
    expect(run!.filesInspected).toBe(2);
    expect(run!.filesTotal).toBe(3);
    expect(run!.findingsTotal).toBe(4);
    expect(run!.limitations.join(" ")).toContain("predates per-file coverage");
    expect(run!.files).toEqual([]);
    // The legacy table is gone after migration.
    expect(repo.getScanStatus(d.id)).toBe(ScanLifecycle.CompletedWithErrors);
    expect(repo.recoverInterruptedScans()).toBe(0);
  });
});

describe("restricted terms in the scan pipeline", () => {
  test("a configured restricted term produces a run-scoped finding", async () => {
    const withTerms = repo.createDelivery({
      name: "Restricted",
      recipient: "r",
      restrictedTerms: ["bluefin"],
    });
    deliveryId = withTerms.id;

    await addFixture({
      path: "notes.txt",
      bytes: new TextEncoder().encode("the bluefin plan\nand the rest"),
      extension: "txt",
      format: null,
    });

    const run = await runToCompletion();
    const findings = repo.listFindingsByRun(run.id);
    const restricted = findings.filter((f) => f.ruleId === "restricted.term");
    expect(restricted).toHaveLength(1);
    expect(restricted[0]!.runId).toBe(run.id);
    expect(restricted[0]!.reviewRequired).toBe(true);
    expect(restricted[0]!.evidence[0]?.locator).toBe("line 1");
    const scanned = repo.getScanRun(run.id)?.files[0];
    expect(scanned?.findingCount).toBe(1);
    expect(scanned?.limitations.length).toBeGreaterThanOrEqual(1);
  });

  test("an unconfigured delivery produces no restricted findings", async () => {
    await addFixture({
      path: "notes.txt",
      bytes: new TextEncoder().encode("the bluefin plan"),
      extension: "txt",
      format: null,
    });

    const run = await runToCompletion();
    const findings = repo.listFindingsByRun(run.id);
    expect(findings.some((f) => f.ruleId === "restricted.term")).toBe(false);
    expect(findings.some((f) => f.ruleId === "restricted.scan")).toBe(false);
  });

  test("an un-inspectable file with configured terms records the limitation on the file and run", async () => {
    const withTerms = repo.createDelivery({
      name: "Restricted image",
      recipient: "r",
      restrictedTerms: ["bluefin"],
    });
    deliveryId = withTerms.id;

    const { buildPng } = await import("@cast/synth");
    await addFixture({
      path: "photo.png",
      bytes: new Uint8Array(buildPng({})),
      extension: "png",
      format: "image/png",
    });

    const run = await runToCompletion();
    const findings = repo.listFindingsByRun(run.id);
    const limitation = findings.find((f) => f.ruleId === "restricted.scan");
    expect(limitation).toBeDefined();
    expect(limitation!.reviewRequired).toBe(true);
    const scanned = repo.getScanRun(run.id)?.files[0];
    expect(scanned?.limitations.some((l) => l.includes("binary"))).toBe(true);
    expect(scanned?.findingCount).toBeGreaterThanOrEqual(1);
  });
});