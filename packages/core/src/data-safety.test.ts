/**
 * G7 - audit immutability, startup integrity check, schema versioning.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryRepository, SCHEMA_VERSION } from "./repository";

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-datasafety-"));
  dbPath = join(dir, "cast.db");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

function rawGet<T>(sql: string): T | undefined {
  const db = new Database(dbPath);
  try {
    return db.query(sql).get() as T | undefined;
  } finally {
    db.close();
  }
}

describe("audit_events is append-only", () => {
  test("raw UPDATE and DELETE are refused, INSERT works", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const d = repo.createDelivery({ name: "A", recipient: "r" });
    repo.recordAudit(d.id, "custom", "x");
    repo.close();

    const db = new Database(dbPath);
    expect(() => db.run("UPDATE audit_events SET detail = 'y'")).toThrow(/cannot be updated/);
    expect(() => db.run("DELETE FROM audit_events")).toThrow(/cannot be deleted/);
    db.close();
    expect(rawGet<{ n: number }>("SELECT count(*) AS n FROM audit_events WHERE action = 'custom'")?.n).toBe(1);
  });

  test("deleteDelivery still removes only its own audit rows and leaves no guard row", async () => {
    const repo = await DeliveryRepository.open(dbPath);
    const a = repo.createDelivery({ name: "A", recipient: "r" });
    const b = repo.createDelivery({ name: "B", recipient: "r" });
    repo.recordAudit(a.id, "custom", "a");
    repo.recordAudit(b.id, "custom", "b");
    expect(repo.deleteDelivery(a.id)).toBe(true);
    expect(repo.listAudit(a.id)).toHaveLength(0);
    expect(repo.listAudit(b.id).length).toBeGreaterThan(0);
    repo.close();
    expect(rawGet<{ n: number }>("SELECT count(*) AS n FROM audit_delete_guard")?.n).toBe(0);
    const db = new Database(dbPath);
    expect(() => db.run("DELETE FROM audit_events")).toThrow(/cannot be deleted/);
    db.close();
  });
});

describe("schema version and existing data", () => {
  test("a pre-versioning database opens with data unchanged and is stamped", async () => {
    const first = await DeliveryRepository.open(dbPath);
    const d = first.createDelivery({ name: "Old", recipient: "ACME" });
    first.recordAudit(d.id, "custom", "kept");
    first.close();

    // Make it look like a database from before G7: no triggers, user_version 0.
    const raw = new Database(dbPath);
    raw.exec("DROP TRIGGER audit_events_no_update; DROP TRIGGER audit_events_no_delete; DROP TABLE audit_delete_guard; PRAGMA user_version = 0");
    raw.close();
    expect(rawGet<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(0);

    const repo = await DeliveryRepository.open(dbPath);
    expect(repo.getDelivery(d.id)?.name).toBe("Old");
    expect(repo.listAudit(d.id).some((e) => e.detail === "kept")).toBe(true);
    repo.close();
    expect(rawGet<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(SCHEMA_VERSION);
    const db = new Database(dbPath);
    expect(() => db.run("DELETE FROM audit_events")).toThrow(/cannot be deleted/);
    db.close();
  });

  test("a database from a newer build is refused", async () => {
    (await DeliveryRepository.open(dbPath)).close();
    const raw = new Database(dbPath);
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    raw.close();
    await expect(DeliveryRepository.open(dbPath)).rejects.toThrow(/schema version/);
  });
});

describe("startup integrity check", () => {
  test("a corrupt database file is refused with a clear message", async () => {
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));
    await expect(DeliveryRepository.open(dbPath)).rejects.toThrow(/integrity|BACKUP-RECOVERY|not a database/i);
  });
});
