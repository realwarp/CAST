/**
 * Deletion tombstone (DECISIONS D37): deleting a delivery purges its data but keeps one
 * minimal, append-only record: delivery id, time, actor, optional reason.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryRepository, SCHEMA_VERSION } from "./repository";

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-deletion-"));
  dbPath = join(dir, "cast.db");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

function raw<T>(sql: string): T[] {
  const db = new Database(dbPath);
  try {
    return db.query(sql).all() as T[];
  } finally {
    db.close();
  }
}

describe("deletion tombstone", () => {
  test("delete keeps one record with id, time, actor, reason and nothing else", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const d = repo.createDelivery({ name: "Secret Client Name", recipient: "ACME" });
    repo.recordAudit(d.id, "custom", "secret detail");
    expect(repo.deleteDelivery(d.id, { actor: "Dana", reason: "client asked" })).toBe(true);

    expect(repo.listAudit(d.id)).toHaveLength(0);
    const list = repo.listDeletions();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ deliveryId: d.id, actor: "Dana", reason: "client asked" });
    expect(Number.isNaN(Date.parse(list[0]!.deletedAt))).toBe(false);
    repo.close();

    const rows = raw<Record<string, unknown>>("SELECT * FROM deletion_records");
    expect(Object.keys(rows[0]!).sort()).toEqual(["actor", "deleted_at", "delivery_id", "id", "reason"]);
    expect(JSON.stringify(rows)).not.toMatch(/Secret|ACME|secret detail/);
    expect(raw<{ integrity_check: string }>("PRAGMA integrity_check")[0]!.integrity_check).toBe("ok");
  });

  test("actor defaults to 'user', reason to empty; a missing delivery writes nothing", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const d = repo.createDelivery({ name: "A", recipient: "r" });
    expect(repo.deleteDelivery("nope")).toBe(false);
    expect(repo.listDeletions()).toHaveLength(0);
    repo.deleteDelivery(d.id);
    expect(repo.listDeletions()[0]).toMatchObject({ actor: "user", reason: "" });
    repo.close();
  });

  test("UPDATE and DELETE on the table are refused, also after a later delete", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const a = repo.createDelivery({ name: "A", recipient: "r" });
    const b = repo.createDelivery({ name: "B", recipient: "r" });
    repo.deleteDelivery(a.id);
    repo.deleteDelivery(b.id);
    repo.close();
    const db = new Database(dbPath);
    expect(() => db.run("UPDATE deletion_records SET actor = 'x'")).toThrow(/cannot be updated/);
    expect(() => db.run("DELETE FROM deletion_records")).toThrow(/cannot be deleted/);
    db.close();
    expect(raw<{ n: number }>("SELECT count(*) AS n FROM deletion_records")[0]!.n).toBe(2);
  });

  test("a failed delete leaves no tombstone and keeps the delivery", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const d = repo.createDelivery({ name: "A", recipient: "r" });
    const db = (repo as unknown as { db: { exec(s: string): void } }).db;
    db.exec("CREATE TRIGGER boom BEFORE DELETE ON deliveries BEGIN SELECT RAISE(ABORT, 'boom'); END");
    expect(() => repo.deleteDelivery(d.id)).toThrow(/boom/);
    expect(repo.listDeletions()).toHaveLength(0);
    expect(repo.getDelivery(d.id)).toBeTruthy();
    repo.close();
  });

  test("release_exports rows are still kept", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const d = repo.createDelivery({ name: "A", recipient: "r" });
    const db = new Database(dbPath);
    db.run(
      `INSERT INTO release_exports (id, delivery_id, seq, created_at, created_by, schema_version,
        decision_id, decision_status, policy_version, evidence_detail, digest, report_sha256,
        delivery_name, manifest_json, report_html)
       VALUES ('e1', ?, 1, 't', 'u', '1.0.0', 'd', 'ready', 'p', 'masked', 'h', 'h', 'A', '{}', '<p/>')`,
      [d.id],
    );
    db.close();
    repo.deleteDelivery(d.id);
    repo.close();
    expect(raw<{ n: number }>("SELECT count(*) AS n FROM release_exports")[0]!.n).toBe(1);
  });
});

describe("migration", () => {
  test("a version-1 database with data opens unchanged, gains the table, is stamped", async () => {
    const first = await DeliveryRepository.open(dbPath);
    const d = first.createDelivery({ name: "Old", recipient: "ACME" });
    first.recordAudit(d.id, "custom", "kept");
    first.close();
    const old = new Database(dbPath);
    old.exec(
      "DROP TRIGGER deletion_records_no_update; DROP TRIGGER deletion_records_no_delete; DROP TABLE deletion_records; PRAGMA user_version = 1",
    );
    old.close();

    const repo = await DeliveryRepository.open(dbPath);
    expect(repo.getDelivery(d.id)?.name).toBe("Old");
    expect(repo.listAudit(d.id).some((e) => e.detail === "kept")).toBe(true);
    expect(repo.listDeletions()).toHaveLength(0);
    repo.deleteDelivery(d.id);
    expect(repo.listDeletions()).toHaveLength(1);
    repo.close();
    expect(SCHEMA_VERSION).toBe(2);
    expect(raw<{ user_version: number }>("PRAGMA user_version")[0]!.user_version).toBe(2);
  });
});
