/**
 * Checkpoint G — evaluateDelivery: snapshot assembly + persistence.
 *
 * The engine itself is exhaustively tested in packages/release-engine.
 * These tests pin the server-side contract around it:
 *
 *  - evaluation refuses while a run is queued/scanning;
 *  - no settled run yields a persisted NOT_EVALUATED record, never silence;
 *  - after a settled run, the record is persisted, append-only and current;
 *  - NOT_EVALUATED leaves the deliverable's release_state null, a real
 *    verdict sets it;
 *  - a stale decision is detected once the delivery content changes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository, FileStore } from "@cast/core";
import { ReleaseState } from "@cast/shared";
import { DEFAULT_RELEASE_POLICY } from "@cast/release-engine";
import { buildSimplePdf } from "@cast/synth";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScanService } from "./scan";
import { evaluateDelivery } from "./evaluate";

let dir: string;
let repo: DeliveryRepository;
let store: FileStore;
let scan: ScanService;
let deliveryId: string;

async function addFixture(
  path: string,
  bytes: Uint8Array,
  extension: string,
  format: string | null,
): Promise<string> {
  const info = await store.writeBuffer(`${deliveryId}/${path}`, bytes);
  const file = repo.addFile(deliveryId, {
    name: path.split("/").pop() ?? path,
    path,
    format,
    extension,
    size: info.bytes,
    sha256: info.sha256,
    status: "stored",
    error: null,
    importedAt: new Date().toISOString(),
  });
  return file.id;
}

async function runToCompletion() {
  const files = scan.scannableFiles(deliveryId);
  const run = repo.createScanRun(deliveryId, files.length);
  return scan.execute(deliveryId, run.id, files);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-eval-"));
  repo = await DeliveryRepository.open(join(dir, "cast.db"));
  store = new FileStore({
    root: join(dir, "files"),
    maxFileBytes: 16 * 1024 * 1024,
  });
  await store.init();
  scan = new ScanService(repo, store);
  deliveryId = repo.createDelivery({ name: "Eval", recipient: "r" }).id;
});

afterEach(async () => {
  repo.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

describe("evaluateDelivery", () => {
  test("refuses with in_progress while a run is queued", () => {
    const files = scan.scannableFiles(deliveryId);
    expect(files).toHaveLength(0); // nothing stored yet, but force a QUEUED run
    void repo.createScanRun(deliveryId, 0);
    const result = evaluateDelivery(repo, deliveryId);
    expect(result.kind).toBe("in_progress");
    // No decision is recorded for an in-progress state.
    expect(repo.listDecisionHistory(deliveryId)).toHaveLength(0);
  });

  test("no settled run persists a NOT_EVALUATED record with null release_state", async () => {
    const result = evaluateDelivery(repo, deliveryId);
    expect(result.kind).toBe("evaluated");
    if (result.kind !== "evaluated") return;
    expect(result.record.status).toBe("not_evaluated");
    expect(result.record.runId).toBeNull();
    expect(result.record.runNumber).toBeNull();
    expect(result.record.reasons[0]?.code).toBe("no_inspection");
    expect(result.freshness.current).toBe(true);
    expect(repo.getDelivery(deliveryId)?.releaseState).toBeNull();
    // History records the attempt.
    const history = repo.listDecisionHistory(deliveryId);
    expect(history).toHaveLength(1);
    expect(history[0]?.status).toBe("not_evaluated");
  });

  test("after a settled run the record is persisted, current and policy-stamped", async () => {
    await addFixture(
      "a.pdf",
      new Uint8Array(buildSimplePdf("hello")),
      "pdf",
      "application/pdf",
    );
    const run = await runToCompletion();
    expect(["COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"] as string[]).toContain(
      run.status,
    );

    const result = evaluateDelivery(repo, deliveryId);
    expect(result.kind).toBe("evaluated");
    if (result.kind !== "evaluated") return;

    expect(result.record.runId).toBe(run.id);
    expect(result.record.runNumber).toBe(run.number);
    expect(result.record.policyVersion).toBe(DEFAULT_RELEASE_POLICY.version);
    expect(["ready", "needs_review", "blocked"]).toContain(result.record.status);
    expect(result.freshness.current).toBe(true);
    // The denormalized display cache mirrors the verdict.
    expect(repo.getDelivery(deliveryId)?.releaseState).toBe(
      result.record.status === "ready"
        ? ReleaseState.Ready
        : result.record.status === "needs_review"
          ? ReleaseState.NeedsReview
          : ReleaseState.Blocked,
    );
  });

  test("a second evaluation appends to the history, never replaces", async () => {
    const first = evaluateDelivery(repo, deliveryId);
    const second = evaluateDelivery(repo, deliveryId);
    expect(first.kind).toBe("evaluated");
    expect(second.kind).toBe("evaluated");
    if (first.kind !== "evaluated" || second.kind !== "evaluated") return;
    expect(second.record.id).not.toBe(first.record.id);
    const history = repo.listDecisionHistory(deliveryId);
    expect(history).toHaveLength(2);
    expect(history.map((record) => record.id)).toEqual([
      first.record.id,
      second.record.id,
    ]);
  });

  test("changing the delivery after evaluation makes the decision stale", async () => {
    await addFixture(
      "a.pdf",
      new Uint8Array(buildSimplePdf("hello")),
      "pdf",
      "application/pdf",
    );
    await runToCompletion();
    const result = evaluateDelivery(repo, deliveryId);
    expect(result.kind).toBe("evaluated");
    if (result.kind !== "evaluated") return;
    expect(repo.getDecisionFreshness(deliveryId).current).toBe(true);

    // Add another file: fingerprint changes, decision is no longer current,
    // and the display cache is cleared.
    await addFixture(
      "b.txt",
      new TextEncoder().encode("extra content"),
      "txt",
      null,
    );
    const freshness = repo.getDecisionFreshness(deliveryId);
    expect(freshness.current).toBe(false);
    expect(freshness.latest?.id).toBe(result.record.id);
    expect(repo.getDelivery(deliveryId)?.releaseState).toBeNull();
  });
});
