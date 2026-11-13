/**
 * Checkpoint E — migrations for pre-Phase-3 databases.
 *
 * A legacy database (findings without run_id, requirements without
 * verification columns) must open cleanly and backfill honestly:
 *  - findings attach to the latest settled run (QUEUED/SCANNING runs are
 *    never chosen),
 *  - requirement verification status is derived from the legacy
 *    confirmed/matched columns, and never claims proof that is not there.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryRepository } from "./repository";

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-migration-"));
  dbPath = join(dir, "cast.db");
});

afterEach(async () => {
  // Windows keeps SQLite file handles briefly after close; drop the dir on a best-effort basis.
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

const LEGACY_DDL = `
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  recipient TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  brief TEXT NOT NULL DEFAULT '',
  restricted_terms TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  release_state TEXT,
  demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  format TEXT,
  extension TEXT,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  imported_at TEXT NOT NULL
);
CREATE TABLE requirements (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 1,
  matched_file_ids TEXT NOT NULL DEFAULT '[]',
  confirmed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE findings (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  file_id TEXT,
  file_name TEXT,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  confidence REAL NOT NULL,
  title TEXT NOT NULL,
  explanation TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  recommended_action TEXT NOT NULL DEFAULT '',
  review_required INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  limitation TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE scan_runs (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  run_number INTEGER NOT NULL,
  status TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  files_total INTEGER NOT NULL DEFAULT 0,
  files_inspected INTEGER NOT NULL DEFAULT 0,
  findings_total INTEGER NOT NULL DEFAULT 0,
  files_verified INTEGER NOT NULL DEFAULT 0,
  files_partial INTEGER NOT NULL DEFAULT 0,
  files_unsupported INTEGER NOT NULL DEFAULT 0,
  files_failed INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0,
  limitations TEXT NOT NULL DEFAULT '[]',
  rules_applied TEXT NOT NULL DEFAULT '[]',
  error TEXT
);
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
`;

function seedLegacyDatabase(): { settledRunId: string } {
  const db = new Database(dbPath);
  db.exec(LEGACY_DDL);
  const ts = "2026-10-01T00:00:00.000Z";
  db.run(
    "INSERT INTO deliveries (id, name, recipient, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ["d1", "Legacy delivery", "ACME", "inspected", ts, ts],
  );
  db.run(
    "INSERT INTO files (id, delivery_id, name, path, size, sha256, status, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ["f1", "d1", "a.pdf", "a.pdf", 10, "a".repeat(64), "inspected", ts],
  );
  const insertReq = db.prepare(
    "INSERT INTO requirements (id, delivery_id, label, required, matched_file_ids, confirmed) VALUES (?, ?, ?, ?, ?, ?)",
  );
  insertReq.run("r_matched", "d1", "Matched requirement", 1, '["f1"]', 1);
  insertReq.run("r_suggested", "d1", "Suggested requirement", 1, '["f1"]', 0);
  insertReq.run("r_confirmed_nomatch", "d1", "Confirmed but no file", 1, "[]", 1);
  insertReq.run("r_untouched", "d1", "Never verified", 0, "[]", 0);
  const insertFinding = db.prepare(
    `INSERT INTO findings (id, delivery_id, rule_id, file_id, file_name, category,
       severity, confidence, title, explanation, evidence, recommended_action,
       review_required, kind, status, limitation, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?)`,
  );
  insertFinding.run(
    "fin1", "d1", "pdf.metadata.author", "f1", "a.pdf", "metadata",
    "medium", 1, "Author metadata", "ex", '[{"fileId":"f1","source":"pdf-info","locator":"/Info","excerpt":"Dana"}]',
    "act", 1, "verified", ts, ts,
  );
  insertFinding.run(
    "fin2", "d1", "pdf.hidden.javascript", "f1", "a.pdf", "hidden_content",
    "high", 1, "Embedded JavaScript", "ex", '[{"fileId":"f1","source":"pdf-lex","locator":"/OpenAction","excerpt":"app.alert"}]',
    "act", 1, "verified", ts, ts,
  );
  const insertRun = db.prepare(
    `INSERT INTO scan_runs (id, delivery_id, run_number, status, queued_at,
       started_at, completed_at, files_total, files_inspected, findings_total,
       files_verified, files_partial, files_unsupported, files_failed, complete,
       limitations, rules_applied, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 2, 1, 0, 0, 0, 1, '[]', '[]', NULL)`,
  );
  insertRun.run("run-1", "d1", 1, "COMPLETED", ts, ts, ts);
  insertRun.run("run-2", "d1", 2, "FAILED", ts, ts, ts);
  // A queued run must never be treated as settled evidence.
  db.run(
    "INSERT INTO scan_runs (id, delivery_id, run_number, status, queued_at, files_total) VALUES (?, ?, ?, 'QUEUED', ?, 1)",
    ["run-3", "d1", 3, ts],
  );
  db.close();
  return { settledRunId: "run-2" };
}

describe("legacy database migration", () => {
  test("backfills findings to the latest settled run only", async () => {
    const { settledRunId } = seedLegacyDatabase();
    const repo = await DeliveryRepository.open(dbPath);
    try {
      const findings = repo.listFindings("d1");
      expect(findings).toHaveLength(2);
      for (const finding of findings) {
        expect(finding.runId).toBe(settledRunId);
      }
    } finally {
      repo.close();
    }
  });

  test("derives requirement verification status from legacy columns", async () => {
    seedLegacyDatabase();
    const repo = await DeliveryRepository.open(dbPath);
    try {
      const reqs = repo.listRequirements("d1");
      const byId = new Map(reqs.map((r) => [r.id, r]));
      expect(byId.get("r_matched")?.status).toBe("matched");
      expect(byId.get("r_matched")?.method).toBe("manual");
      expect(byId.get("r_suggested")?.status).toBe("needs_review");
      expect(byId.get("r_suggested")?.method).toBe("suggestion");
      expect(byId.get("r_confirmed_nomatch")?.status).toBe("needs_review");
      expect(byId.get("r_confirmed_nomatch")?.method).toBe("manual");
      expect(byId.get("r_untouched")?.status).toBe("unverified");
      expect(byId.get("r_untouched")?.waiverReason).toBeNull();
    } finally {
      repo.close();
    }
  });

  test("opening the same legacy database twice is idempotent", async () => {
    seedLegacyDatabase();
    const first = await DeliveryRepository.open(dbPath);
    first.close();
    const second = await DeliveryRepository.open(dbPath);
    try {
      expect(second.listFindings("d1").every((f) => f.runId === "run-2")).toBe(
        true,
      );
      expect(
        second.listRequirements("d1").map((r) => r.status).sort(),
      ).toEqual(["matched", "needs_review", "needs_review", "unverified"]);
    } finally {
      second.close();
    }
  });
});
