import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository } from "./repository.js";
import type { NewReleaseExport } from "./release-exports.js";

let repo: DeliveryRepository;

beforeEach(async () => {
  repo = await DeliveryRepository.memory();
});
afterEach(() => repo.close());

function record(id: string, deliveryId: string, seq: number): NewReleaseExport {
  return {
    id,
    deliveryId,
    seq,
    createdAt: `2026-12-09T10:00:0${seq}.000Z`,
    createdBy: "user",
    schemaVersion: "1.0.0",
    decisionId: "d1",
    decisionStatus: "needs_review",
    runId: "r1",
    policyVersion: "1.0.0",
    evidenceDetail: "masked",
    digest: "a".repeat(64),
    reportSha256: "b".repeat(64),
    flags: ["evidence_masked"],
    deliveryName: "Aurora",
    manifestJson: "{\"é\":1}",
    reportHtml: "<html></html>",
  };
}

// The store's own db handle, for raw-SQL assertions only.
const rawDb = () =>
  (repo as unknown as { db: { run(sql: string, p?: unknown[]): void } }).db;

describe("ReleaseExportStore", () => {
  test("inserts, reads back and lists newest first", () => {
    repo.exports.insert(record("e1", "dA", 1));
    repo.exports.insert(record("e2", "dA", 2));
    repo.exports.insert(record("e3", "dB", 1));

    const one = repo.exports.get("e1")!;
    expect(one).toMatchObject({
      id: "e1",
      seq: 1,
      flags: ["evidence_masked"],
      deliveryName: "Aurora",
      evidenceDetail: "masked",
    });
    // Sizes are bytes, not characters ("é" is two bytes in UTF-8).
    expect(one.manifestBytes).toBe(Buffer.byteLength("{\"é\":1}"));
    expect(repo.exports.getBodies("e1")).toEqual({
      manifestJson: "{\"é\":1}",
      reportHtml: "<html></html>",
    });
    expect(repo.exports.listByDelivery("dA").map((r) => r.id)).toEqual(["e2", "e1"]);
    expect(repo.exports.list().map((r) => r.id)).toEqual(["e2", "e3", "e1"]);
    expect(repo.exports.get("nope")).toBeNull();
  });

  test("nextSeq counts per delivery and counts records", () => {
    expect(repo.exports.nextSeq("dA")).toBe(1);
    repo.exports.insert(record("e1", "dA", 1));
    repo.exports.insert(record("e2", "dA", 2));
    expect(repo.exports.nextSeq("dA")).toBe(3);
    expect(repo.exports.nextSeq("dB")).toBe(1);
    expect(repo.exports.countByDelivery("dA")).toBe(2);
  });

  test("a duplicate (delivery, seq) is rejected", () => {
    repo.exports.insert(record("e1", "dA", 1));
    expect(() => repo.exports.insert(record("e2", "dA", 1))).toThrow();
  });

  test("UPDATE and DELETE are blocked by trigger; the class has neither method", () => {
    repo.exports.insert(record("e1", "dA", 1));
    expect(() => rawDb().run("UPDATE release_exports SET digest = 'x'")).toThrow(
      /cannot be updated/,
    );
    expect(() => rawDb().run("DELETE FROM release_exports")).toThrow(/cannot be deleted/);
    expect(repo.exports.get("e1")!.digest).toBe("a".repeat(64));
    const store = repo.exports as unknown as Record<string, unknown>;
    expect(store["update"]).toBeUndefined();
    expect(store["delete"]).toBeUndefined();
  });

  test("deleting a delivery does not touch its records (no foreign key)", () => {
    const delivery = repo.createDelivery({ name: "Aurora", recipient: "Northwind" });
    repo.exports.insert(record("e1", delivery.id, 1));
    expect(repo.deleteDelivery(delivery.id)).toBe(true);
    expect(repo.exports.get("e1")).not.toBeNull();
  });
});
