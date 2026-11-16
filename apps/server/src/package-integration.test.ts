import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository, FileStore } from "@cast/core";
import {
  FileStatus,
  FindingStatus,
  ScanLifecycle,
  type Finding,
  type ScanRun,
} from "@cast/shared";
import { buildScenario, type SynthScenario, type SynthScenarioId } from "@cast/synth";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScanService } from "./scan";

/**
 * Phase 4 integration: package intelligence runs as part of a real scan.
 *
 * These tests use the synthetic scenarios in `@cast/synth` to pin the whole
 * path — stored bytes → individual inspection → package analysis → persisted
 * findings and package record → rescan behaviour — without stubbing the
 * engine. Every assertion is about real extracted evidence, never mock data.
 */

let dir: string;
let repo: DeliveryRepository;
let store: FileStore;
let scan: ScanService;
let deliveryId: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-package-"));
  repo = await DeliveryRepository.open(join(dir, "cast.db"));
  store = new FileStore({ root: join(dir, "files"), maxFileBytes: 64 * 1024 * 1024 });
  await store.init();
  scan = new ScanService(repo, store);
  deliveryId = "";
});

afterEach(async () => {
  repo.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

/* ------------------------------ helpers ------------------------------- */

async function seed(scenario: SynthScenario): Promise<Map<string, string>> {
  const delivery = repo.createDelivery({
    name: scenario.delivery.name,
    recipient: scenario.delivery.recipient,
    brief: scenario.delivery.brief,
  });
  deliveryId = delivery.id;

  const fileIds = new Map<string, string>();
  for (const fixture of scenario.files) {
    const info = await store.writeBuffer(`${delivery.id}/${fixture.path}`, fixture.bytes);
    const stored = repo.addFile(delivery.id, {
      name: fixture.path.split("/").pop() ?? fixture.path,
      path: fixture.path,
      format: fixture.format,
      extension: fixture.extension,
      size: info.bytes,
      sha256: info.sha256,
      status: FileStatus.Stored,
      error: null,
      importedAt: new Date().toISOString(),
    });
    fileIds.set(fixture.path, stored.id);
  }

  if (scenario.requirements.length > 0) {
    repo.addRequirements(
      delivery.id,
      scenario.requirements.map((requirement) => ({
        label: requirement.label,
        description: requirement.description ?? "",
        required: requirement.required ?? true,
      })),
    );
  }

  return fileIds;
}

async function scanScenario(id: SynthScenarioId): Promise<{
  run: ScanRun;
  scenario: SynthScenario;
  fileIds: Map<string, string>;
}> {
  const scenario = buildScenario(id);
  const fileIds = await seed(scenario);
  const run = await runScan();
  return { run, scenario, fileIds };
}

async function runScan(): Promise<ScanRun> {
  const files = scan.scannableFiles(deliveryId);
  const queued = repo.createScanRun(deliveryId, files.length);
  return scan.execute(deliveryId, queued.id, files);
}

function packageFindings(runId: string): Finding[] {
  return repo
    .listFindingsByRun(runId)
    .filter((finding) => finding.ruleId.startsWith("package."));
}

function ruleIds(findings: readonly Finding[]): string[] {
  return [...new Set(findings.map((finding) => finding.ruleId))].sort();
}

function checkStatus(run: ScanRun, checkId: string): string {
  const check = run.packageAnalysis?.checks.find(
    (candidate) => candidate.checkId === checkId,
  );
  expect(check).toBeDefined();
  return check!.status;
}

/** A stable, run-independent signature for rescan comparison. */
function signature(findings: readonly Finding[]): unknown {
  return findings.map((finding) => ({
    ruleId: finding.ruleId,
    category: finding.category,
    severity: finding.severity,
    confidence: finding.confidence,
    title: finding.title,
    explanation: finding.explanation,
    recommendedAction: finding.recommendedAction,
    limitation: finding.limitation,
    reviewRequired: finding.reviewRequired,
    fileId: finding.fileId,
    evidence: finding.evidence,
  }));
}

/* ------------------------------- tests -------------------------------- */

describe("package analysis inside a scan", () => {
  test("a consistent package produces no package findings and a complete analysis", async () => {
    const { run } = await scanScenario("consistent");

    expect(run.status).toBe(ScanLifecycle.Completed);
    expect(run.complete).toBe(true);

    const analysis = run.packageAnalysis;
    expect(analysis).not.toBeNull();
    expect(analysis!.runId).toBe(run.id);
    expect(analysis!.deliveryId).toBe(deliveryId);
    expect(analysis!.checks).toHaveLength(16);
    expect(analysis!.findingsTotal).toBe(0);
    expect(analysis!.complete).toBe(true);
    expect(packageFindings(run.id)).toEqual([]);
  });

  test("a client conflict is recorded as a high-severity, fileless package finding", async () => {
    const { run, fileIds } = await scanScenario("client-mismatch");

    const findings = packageFindings(run.id);
    expect(ruleIds(findings)).toEqual([
      "package.identity.client_conflict",
      "package.identity.recipient_mismatch",
    ]);

    const conflict = findings.find(
      (finding) => finding.ruleId === "package.identity.client_conflict",
    )!;
    expect(conflict.fileId).toBeNull();
    expect(conflict.runId).toBe(run.id);
    expect(conflict.severity).toBe("high");
    expect(conflict.reviewRequired).toBe(true);
    expect(conflict.evidence.length).toBeGreaterThanOrEqual(2);

    // Every cited file is a real file in this delivery, and both client values
    // appear in the evidence.
    const cited = conflict.evidence.map((entry) => entry.fileId);
    expect(cited).toContain(fileIds.get("proposal.docx")!);
    expect(cited).toContain(fileIds.get("cost-summary.docx")!);
    const excerpts = conflict.evidence.map((entry) => entry.excerpt).join(" ");
    expect(excerpts.toLowerCase()).toContain("northwind");
    expect(excerpts.toLowerCase()).toContain("contoso");

    // The run itself carries the rules that produced findings, and the package
    // analysis is part of the run's honest record.
    expect(run.rulesApplied).toContain("package.identity.client_conflict");
    expect(run.packageAnalysis!.complete).toBe(false);
    expect(run.packageAnalysis!.findingsTotal).toBe(findings.length);
  });

  test("conflicting deadlines are reported from labeled dates only", async () => {
    const { run } = await scanScenario("conflicting-dates");

    expect(ruleIds(packageFindings(run.id))).toEqual([
      "package.dates.deadline_conflict",
    ]);
    const finding = packageFindings(run.id)[0]!;
    expect(finding.severity).toBe("medium");
    const excerpts = finding.evidence.map((entry) => entry.excerpt).join(" ");
    expect(excerpts).toContain("2026-12-01");
    expect(excerpts).toContain("2026-12-15");
    expect(finding.evidence.map((entry) => entry.locator).join(" ")).toMatch(
      /line \d+/,
    );
    expect(checkStatus(run, "package.dates.deadline_conflict")).toBe("FINDINGS");
  });

  test("competing finals never select a winner", async () => {
    const { run } = await scanScenario("competing-finals");

    expect(ruleIds(packageFindings(run.id))).toEqual([
      "package.version.competing_finals",
    ]);
    const finding = packageFindings(run.id)[0]!;
    expect(finding.title).toBe("Multiple potential final versions detected");
    expect(finding.explanation).toContain("has not chosen");
    expect(finding.severity).toBe("medium");
    // One base with two finals is reported once, not additionally as a draft.
    expect(checkStatus(run, "package.version.draft_alongside_final")).toBe(
      "PASSED",
    );
  });

  test("duplicate content is detected between stored files", async () => {
    const { run, fileIds } = await scanScenario("duplicate-content");

    expect(ruleIds(packageFindings(run.id))).toEqual([
      "package.duplicate.near_content",
    ]);
    const finding = packageFindings(run.id)[0]!;
    expect(finding.title).toBe("Duplicate content detected");
    // Evidence follows the deterministic file order (by path).
    expect(finding.evidence.map((entry) => entry.fileId)).toEqual([
      fileIds.get("archive/summary-copy.docx")!,
      fileIds.get("summary.docx")!,
    ]);
    expect(finding.evidence[0]!.excerpt).toBe(finding.evidence[1]!.excerpt);
  });

  test("unmapped and unexpected files are informational, never critical", async () => {
    const { run } = await scanScenario("unexpected-file");

    const findings = packageFindings(run.id);
    expect(ruleIds(findings)).toEqual([
      "package.anomaly.unexpected_type",
      "package.anomaly.unmapped_file",
      "package.brief.unrelated_file",
    ]);
    for (const finding of findings) {
      expect(finding.severity).toBe("low");
      expect(finding.reviewRequired).toBe(true);
    }
    expect(
      findings
        .filter((finding) => finding.ruleId === "package.anomaly.unmapped_file")
        .map((finding) => finding.fileId),
    ).toHaveLength(2);
    const unexpected = findings.find(
      (finding) => finding.ruleId === "package.anomaly.unexpected_type",
    )!;
    expect(unexpected.explanation).toContain("Scope requires review");
  });

  test("an unreadable file is disclosed; the rest of the package is still analyzed", async () => {
    const { run } = await scanScenario("encrypted-gap");

    // The run itself is not complete: one file could not be verified.
    expect(run.status).toBe(ScanLifecycle.CompletedWithErrors);
    expect(run.complete).toBe(false);

    const analysis = run.packageAnalysis;
    expect(analysis).not.toBeNull();
    expect(analysis!.checks).toHaveLength(16);
    expect(
      analysis!.limitations.some((line) => line.includes("locked.pdf")),
    ).toBe(true);
    expect(
      analysis!.limitations.some((line) =>
        line.includes("not every file could be fully inspected"),
      ),
    ).toBe(true);

    // Analysis ran over the readable file: no manufactured finding, but the
    // coverage record shows the exclusion explicitly.
    expect(packageFindings(run.id)).toEqual([]);
    const documents = analysis!.checks.find(
      (check) => check.checkId === "package.identity.client_conflict",
    )!;
    expect(documents.filesExcluded).toBeGreaterThanOrEqual(1);
  });

  test("false-positive traps do not become findings", async () => {
    const { run } = await scanScenario("false-positive-traps");

    expect(packageFindings(run.id)).toEqual([]);

    // The ambiguous date and the currencyless amount are disclosed as
    // limitations instead of being guessed.
    const limitations = run.packageAnalysis!.limitations.join("\n");
    expect(limitations).toContain("ambiguous");
    expect(limitations).toContain("no readable currency");

    expect(checkStatus(run, "package.identity.client_conflict")).toBe("PASSED");
    expect(checkStatus(run, "package.contacts.email_conflict")).toBe("PASSED");
    expect(checkStatus(run, "package.contacts.phone_conflict")).toBe("PASSED");
    expect(checkStatus(run, "package.financial.total_conflict")).toBe("PASSED");
  });

  test("the aggregate text budget is enforced and recorded on a large package", async () => {
    const { run } = await scanScenario("large-package");

    const analysis = run.packageAnalysis!;
    expect(analysis.checks).toHaveLength(16);
    expect(packageFindings(run.id)).toEqual([]);

    const limitations = analysis.limitations.join("\n");
    // Every per-file cap hit is disclosed, and the last file was never read.
    expect(limitations).toContain("extraction capped at 200000 characters");
    expect(limitations).toContain(
      'file "volume-k.docx" was not extractable for package analysis',
    );
    // The package record is not allowed to look complete when part of it was
    // not analyzed.
    expect(analysis.complete).toBe(false);
  }, 60_000);

  test("a rescan produces stable findings and never mutates earlier runs", async () => {
    const scenario = buildScenario("client-mismatch");
    const fileIds = await seed(scenario);

    const first = await runScan();
    const firstPackage = packageFindings(first.id);
    const firstSignature = signature(firstPackage);
    expect(firstPackage.length).toBeGreaterThan(0);

    const second = await runScan();
    const secondPackage = packageFindings(second.id);

    expect(second.id).not.toBe(first.id);
    expect(signature(secondPackage)).toEqual(firstSignature);
    // File ids are delivery-relative and stable, so evidence still points at
    // the same files in the second run.
    expect(
      secondPackage.flatMap((finding) =>
        finding.evidence.map((entry) => entry.fileId),
      ),
    ).toContain(fileIds.get("cost-summary.docx")!);
    // The first run's findings were not rewritten by the rescan.
    expect(signature(packageFindings(first.id))).toEqual(firstSignature);
    expect(repo.listFindingsByRun(first.id)).toHaveLength(
      repo.listFindingsByRun(first.id).length,
    );
  });

  test("a FAILED run carries no package analysis", async () => {
    await seed(buildScenario("consistent"));
    const files = scan.scannableFiles(deliveryId);
    const run = repo.createScanRun(deliveryId, files.length);
    repo.finishScanRun(run.id, ScanLifecycle.Failed, { error: "engine aborted" });

    const stored = repo.getScanRun(run.id)!;
    expect(stored.status).toBe(ScanLifecycle.Failed);
    expect(stored.packageAnalysis).toBeNull();
  });

  test("run summaries stay lean: package analysis is only on the full run record", async () => {
    const { run } = await scanScenario("client-mismatch");

    const summary = repo
      .listScanRuns(deliveryId)
      .find((candidate) => candidate.id === run.id)!;
    expect("packageAnalysis" in summary).toBe(false);
    // Package limitations/rules still reach the run summary, because the run
    // record is the delivery's honest coverage statement.
    expect(summary.rulesApplied).toContain("package.identity.client_conflict");
    expect(repo.getScanRun(run.id)!.packageAnalysis).not.toBeNull();
  });

  test("the workspace bundle exposes the package analysis and package findings", async () => {
    const { run } = await scanScenario("client-mismatch");

    // Serialize the bundle the way the HTTP route does (getLatestScanRun is
    // the same call the route makes), so this pins the API surface the web
    // client reads.
    const latest = repo.getLatestScanRun(deliveryId)!;
    expect(latest.id).toBe(run.id);
    expect(latest.packageAnalysis).not.toBeNull();
    expect(latest.packageAnalysis!.checks).toHaveLength(16);
    expect(latest.packageAnalysis!.findingsTotal).toBe(2);

    const findings = repo.listFindingsByRun(run.id).filter((finding) =>
      finding.ruleId.startsWith("package."),
    );
    expect(findings).toHaveLength(2);
    expect(findings.every((finding) => finding.runId === run.id)).toBe(true);
    expect(findings.every((finding) => finding.fileId === null)).toBe(true);

    // The bundle's findings list contains the package findings too, so the
    // triage strip sees them without a new endpoint.
    const allFindings = repo.listFindings(deliveryId);
    for (const finding of findings) {
      expect(
        allFindings.some((candidate) => candidate.id === finding.id),
      ).toBe(true);
    }
  });

  test("package analysis survives a run-record recompute", async () => {
    const { run } = await scanScenario("client-mismatch");

    // Any later recompute (e.g. a decision or status change) must not wipe
    // the package limitations or rules from the run record.
    repo.setFindingStatus(
      repo.listFindingsByRun(run.id)[0]!.id,
      FindingStatus.Accepted,
    );
    const after = repo.getScanRun(run.id)!;
    expect(after.packageAnalysis).not.toBeNull();
    expect(after.packageAnalysis!.checks).toHaveLength(16);
    expect(after.rulesApplied).toContain("package.identity.client_conflict");
    // The package analysis's own limitations are still on the run record.
    expect(
      after.limitations.some((line) =>
        line.includes("revision-order metadata check"),
      ),
    ).toBe(true);
  });
});
