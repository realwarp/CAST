import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository, FileStore, findingFingerprint } from "@cast/core";
import {
  FileStatus,
  type DecisionRecord,
  type Finding,
  type ScanRun,
} from "@cast/shared";
import { buildDocx, buildScenario, type SynthScenarioId } from "@cast/synth";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateDelivery } from "./evaluate";
import { ScanService } from "./scan";

/**
 * Checkpoint G — package intelligence inside the release decision.
 *
 * Pins the release-integration contract for package findings:
 *
 *   1. An open package finding makes the delivery NEEDS REVIEW (via
 *      `finding_needs_decision`) — never silent, never BLOCKED (package
 *      rules are not hard blocks, and none is critical).
 *   2. Triage on a package finding carries across rescans by content
 *      fingerprint, exactly like file findings — so a re-scan of unchanged
 *      content inherits the operator's decision.
 *   3. Changed content (new bytes in a cited file) changes the fingerprint,
 *      so an old decision never silently applies to new evidence.
 *   4. Hard blocks and policy are untouched: a package-finding-only delivery
 *      never produces BLOCKED, and a dismissed package finding returns to
 *      READY when coverage is otherwise complete.
 */

let dir: string;
let repo: DeliveryRepository;
let store: FileStore;
let scan: ScanService;
let deliveryId: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-release-"));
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

async function seedAndScan(id: SynthScenarioId): Promise<ScanRun> {
  const scenario = buildScenario(id);
  const delivery = repo.createDelivery({
    name: scenario.delivery.name,
    recipient: scenario.delivery.recipient,
    brief: scenario.delivery.brief,
  });
  deliveryId = delivery.id;
  for (const fixture of scenario.files) {
    const info = await store.writeBuffer(`${delivery.id}/${fixture.path}`, fixture.bytes);
    repo.addFile(delivery.id, {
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
  }
  const files = scan.scannableFiles(delivery.id);
  const queued = repo.createScanRun(delivery.id, files.length);
  return scan.execute(delivery.id, queued.id, files);
}

function packageFindings(runId: string): Finding[] {
  return repo
    .listFindingsByRun(runId)
    .filter((finding) => finding.ruleId.startsWith("package."));
}

function evaluate(): DecisionRecord {
  const result = evaluateDelivery(repo, deliveryId);
  if (result.kind !== "evaluated") throw new Error("expected evaluation");
  return result.record;
}

/**
 * The synth scenarios intentionally carry studio metadata, so per-file rules
 * produce open findings that are unrelated to package intelligence. Those are
 * resolved here so a test can isolate the package-level effect on the verdict.
 */
function resolveFileFindings(runId: string): void {
  for (const finding of repo.listFindingsByRun(runId)) {
    if (finding.ruleId.startsWith("package.")) continue;
    repo.recordFindingDecision({
      deliveryId,
      findingId: finding.id,
      kind: "resolved",
      reason: "studio metadata reviewed before release",
      actor: "operator-1",
      policyVersion: "1.0.0",
    });
  }
}

/* ------------------------------- tests -------------------------------- */

describe("package findings in the release decision", () => {
  test("an open package finding yields NEEDS REVIEW with finding_needs_decision", async () => {
    await seedAndScan("client-mismatch");
    const run = repo.getLatestScanRun(deliveryId)!;
    const findings = packageFindings(run.id);
    expect(findings.length).toBeGreaterThan(0);

    const decision = evaluate();
    expect(decision.status).toBe("needs_review");
    expect(decision.runId).toBe(run.id);

    const codes = decision.reasons.map((reason) => reason.code);
    expect(codes).toContain("finding_needs_decision");
    // Every package finding is cited by id in some reason's refs.
    const cited = decision.reasons.flatMap(
      (reason) => reason.refs.findingIds,
    );
    for (const finding of findings) {
      expect(cited).toContain(finding.id);
    }

    // No package rule ever blocks: the delivery is not BLOCKED.
    expect(decision.blockingConditions).toEqual([]);

    // The verdict is recorded in the delivery state too.
    expect(repo.getDelivery(deliveryId)!.releaseState).toBe("needs_review");
  });

  test("a consistent package stays on the READY path", async () => {
    await seedAndScan("consistent");
    const run = repo.getLatestScanRun(deliveryId)!;
    expect(packageFindings(run.id)).toEqual([]);

    // Per-file metadata findings are unrelated to the package layer: once they
    // are triaged, a package-consistent delivery is READY.
    resolveFileFindings(run.id);
    const decision = evaluate();
    expect(decision.status).toBe("ready");
    expect(decision.reasons[0]!.code).toBe("ready");
  });

  test("triage on a package finding carries across a rescan by fingerprint", async () => {
    await seedAndScan("client-mismatch");
    const firstRun = repo.getLatestScanRun(deliveryId)!;
    const first = packageFindings(firstRun.id);
    expect(first.length).toBeGreaterThan(0);

    // The operator resolves every package finding with a recorded reason.
    for (const finding of first) {
      repo.recordFindingDecision({
        deliveryId,
        findingId: finding.id,
        kind: "resolved",
        reason: "confirmed with the client: both names refer to the same account",
        actor: "operator-1",
        policyVersion: "1.0.0",
      });
    }
    resolveFileFindings(firstRun.id);

    // The very next evaluation (same run) already reflects the triage.
    const afterTriage = evaluate();
    expect(afterTriage.status).toBe("ready");

    // A rescan of unchanged content inherits the decisions by fingerprint.
    const files = scan.scannableFiles(deliveryId);
    const queued = repo.createScanRun(deliveryId, files.length);
    const second = await scan.execute(deliveryId, queued.id, files);
    expect(second.id).not.toBe(firstRun.id);

    const secondFindings = packageFindings(second.id);
    expect(secondFindings.length).toBe(first.length);

    // Each re-produced package finding resolves to the operator's decision.
    const resolved = repo.resolveFindingDecisions(deliveryId);
    for (const finding of secondFindings) {
      const fingerprint = findingFingerprint(finding, null);
      expect(resolved.get(fingerprint)?.kind).toBe("resolved");
    }

    const decision = evaluate();
    expect(decision.status).toBe("ready");
    expect(decision.reasons[0]!.code).toBe("ready");
  });

  test("changed evidence changes the fingerprint: old triage does not carry", async () => {
    await seedAndScan("client-mismatch");
    const firstRun = repo.getLatestScanRun(deliveryId)!;
    const first = packageFindings(firstRun.id);
    expect(first.length).toBeGreaterThan(0);

    for (const finding of first) {
      repo.recordFindingDecision({
        deliveryId,
        findingId: finding.id,
        kind: "resolved",
        reason: "resolved against the old evidence",
        actor: "operator-1",
        policyVersion: "1.0.0",
      });
    }
    resolveFileFindings(firstRun.id);
    expect(evaluate().status).toBe("ready");

    // Rewrite the cited file with a different client name. It is still a valid
    // document that still conflicts with the proposal, but the evidence text
    // (and therefore the fingerprint) is new, so the old decision cannot apply.
    const replaced = buildDocx({
      text: [
        "Client: Contoso Holdings",
        "Project: Aurora Refresh",
        "Total: $9,800.00",
        "Email: studio@contoso.example",
        "",
        "This cost summary sets out production hours, licensing charges, and delivery dates for the Contoso Holdings refresh programme, prepared by the studio finance team.",
      ].join("\n"),
      core: null,
      app: null,
    });
    const stored = repo
      .listFiles(deliveryId)
      .find((file) => file.path === "cost-summary.docx")!;
    const info = await store.writeBuffer(`${deliveryId}/cost-summary.docx`, replaced);
    expect(info.sha256).not.toBe(stored.sha256);

    const files = scan.scannableFiles(deliveryId);
    const queued = repo.createScanRun(deliveryId, files.length);
    const secondRun = await scan.execute(deliveryId, queued.id, files);

    // The conflict is produced again, but as a new finding with fresh evidence.
    const fresh = packageFindings(secondRun.id);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((finding) => finding.status === "open")).toBe(true);
    expect(fresh.map((finding) => finding.id)).not.toEqual(
      first.map((finding) => finding.id),
    );
    expect(
      fresh.some((finding) =>
        finding.evidence.some((entry) =>
          entry.excerpt?.includes("Contoso Holdings"),
        ),
      ),
    ).toBe(true);

    // No decision has been recorded against the new fingerprints, so the
    // delivery returns to NEEDS REVIEW rather than inheriting old triage.
    const decision = evaluate();
    expect(decision.status).toBe("needs_review");
    expect(decision.reasons.map((reason) => reason.code)).toContain(
      "finding_needs_decision",
    );
    expect(decision.blockingConditions).toEqual([]);
  });

  test("dismissing package findings returns the delivery to READY under policy", async () => {
    await seedAndScan("client-mismatch");
    const run = repo.getLatestScanRun(deliveryId)!;
    const findings = packageFindings(run.id);
    expect(findings.length).toBeGreaterThan(0);

    // Even before any triage, package findings can only ever ask for review —
    // the blocking list stays empty because no package rule is a hard block.
    expect(evaluate().blockingConditions).toEqual([]);

    // Dismissal is permitted for every package rule: they are review items,
    // not hard blocks, so an operator can clear them with a recorded reason.
    for (const finding of findings) {
      repo.recordFindingDecision({
        deliveryId,
        findingId: finding.id,
        kind: "dismissed",
        reason: "confirmed with the client: both names refer to the same account",
        actor: "operator-1",
        policyVersion: "1.0.0",
      });
    }
    resolveFileFindings(run.id);
    const decision = evaluate();
    expect(decision.status).toBe("ready");
    expect(decision.blockingConditions).toEqual([]);
  });
});
