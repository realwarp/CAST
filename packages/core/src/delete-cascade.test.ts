import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DeliveryRepository } from "./repository.js";

type RawDb = {
  run(sql: string, p?: unknown[]): void;
  get<T>(sql: string, p?: unknown[]): T | undefined;
};

let repo: DeliveryRepository;
const raw = () => (repo as unknown as { db: RawDb }).db;
const count = (table: string, where = "1=1", p: unknown[] = []) =>
  raw().get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, p)!.n;

beforeEach(async () => {
  repo = await DeliveryRepository.memory();
});
afterEach(() => repo.close());

const TS = "2026-12-09T10:00:00.000Z";
const CHILD_TABLES = [
  "files",
  "requirements",
  "findings",
  "scan_runs",
  "package_analysis",
  "decision_records",
  "finding_decisions",
  "audit_events",
];

function seed(deliveryId: string, tag: string): void {
  const d = raw();
  d.run(
    `INSERT INTO files (id, delivery_id, name, path, size, sha256, status, imported_at)
     VALUES (?, ?, 'a.txt', 'a.txt', 1, 'x', 'ok', ?)`,
    [`f-${tag}`, deliveryId, TS],
  );
  d.run(`INSERT INTO requirements (id, delivery_id, label) VALUES (?, ?, 'r')`, [`q-${tag}`, deliveryId]);
  d.run(
    `INSERT INTO findings (id, delivery_id, rule_id, category, severity, confidence, title,
       explanation, evidence, kind, created_at, updated_at)
     VALUES (?, ?, 'R', 'c', 'high', 1, 't', 'e', '["SECRET EXCERPT"]', 'k', ?, ?)`,
    [`n-${tag}`, deliveryId, TS, TS],
  );
  d.run(
    `INSERT INTO scan_runs (id, delivery_id, run_number, status, queued_at) VALUES (?, ?, 1, 'done', ?)`,
    [`s-${tag}`, deliveryId, TS],
  );
  d.run(
    `INSERT INTO scan_file_results (run_id, file_id, file_name, path, position, status, coverage)
     VALUES (?, ?, 'a.txt', 'a.txt', 0, 'ok', 'full')`,
    [`s-${tag}`, `f-${tag}`],
  );
  d.run(`INSERT INTO package_analysis (run_id, delivery_id, recorded_at) VALUES (?, ?, ?)`, [
    `s-${tag}`,
    deliveryId,
    TS,
  ]);
  d.run(
    `INSERT INTO decision_records (id, delivery_id, status, evaluated_at, policy_version, fingerprint)
     VALUES (?, ?, 'needs_review', ?, '1', 'fp')`,
    [`d-${tag}`, deliveryId, TS],
  );
  d.run(
    `INSERT INTO finding_decisions (id, delivery_id, finding_id, fingerprint, rule_id, kind, decided_at, policy_version)
     VALUES (?, ?, ?, 'fp', 'R', 'waive', ?, '1')`,
    [`fd-${tag}`, deliveryId, `n-${tag}`, TS],
  );
  repo.recordAudit(deliveryId, "test", "detail", "user");
}

describe("deleteDelivery cascade", () => {
  test("removes every child row of the delivery, keeps others and release_exports", () => {
    const a = repo.createDelivery({ name: "A", recipient: "r" });
    const b = repo.createDelivery({ name: "B", recipient: "r" });
    seed(a.id, "a");
    seed(b.id, "b");
    raw().run(
      `INSERT INTO release_exports (id, delivery_id, seq, created_at, created_by, schema_version,
         decision_id, decision_status, run_id, policy_version, evidence_detail, digest,
         report_sha256, flags, delivery_name, manifest_json, report_html)
       VALUES ('e1', ?, 1, ?, 'user', '1', 'd', 'needs_review', 'r', '1', 'masked', 'a', 'b', '[]', 'A', '{}', '')`,
      [a.id, TS],
    );

    expect(repo.deleteDelivery(a.id)).toBe(true);

    for (const t of CHILD_TABLES) expect(count(t, "delivery_id = ?", [a.id])).toBe(0);
    expect(count("scan_file_results", "run_id = 's-a'")).toBe(0);
    expect(count("findings", "evidence LIKE '%SECRET%' AND delivery_id = ?", [a.id])).toBe(0);
    // other delivery untouched
    for (const t of CHILD_TABLES) expect(count(t, "delivery_id = ?", [b.id])).toBe(1);
    expect(count("scan_file_results", "run_id = 's-b'")).toBe(1);
    // release records survive
    expect(count("release_exports", "id = 'e1'")).toBe(1);
  });
});
