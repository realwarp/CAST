/**
 * Store for inspection records (release exports).
 *
 * One row holds the exact manifest and HTML bytes that are handed out. The
 * class has no update and no delete method, and the table blocks UPDATE and
 * DELETE with triggers. There is no foreign key on purpose: deleting a
 * delivery must not be blocked by, or remove, its records.
 */
import type { SqlDb } from "./db.js";

export const RELEASE_EXPORTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS release_exports (
  id              TEXT PRIMARY KEY,
  delivery_id     TEXT NOT NULL,
  seq             INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  schema_version  TEXT NOT NULL,
  decision_id     TEXT NOT NULL,
  decision_status TEXT NOT NULL,
  run_id          TEXT,
  policy_version  TEXT NOT NULL,
  evidence_detail TEXT NOT NULL,
  digest          TEXT NOT NULL,
  report_sha256   TEXT NOT NULL,
  flags           TEXT NOT NULL DEFAULT '[]',
  delivery_name   TEXT NOT NULL,
  manifest_json   TEXT NOT NULL,
  report_html     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_release_exports_seq
  ON release_exports(delivery_id, seq);
CREATE INDEX IF NOT EXISTS idx_release_exports_created
  ON release_exports(created_at);
CREATE TRIGGER IF NOT EXISTS release_exports_no_update
  BEFORE UPDATE ON release_exports
  BEGIN SELECT RAISE(ABORT, 'release exports cannot be updated'); END;
CREATE TRIGGER IF NOT EXISTS release_exports_no_delete
  BEFORE DELETE ON release_exports
  BEGIN SELECT RAISE(ABORT, 'release exports cannot be deleted'); END;
`;

/** A record row without its bodies (list and summary use). */
export interface ReleaseExportMeta {
  id: string;
  deliveryId: string;
  seq: number;
  createdAt: string;
  createdBy: string;
  schemaVersion: string;
  decisionId: string;
  decisionStatus: "ready" | "needs_review" | "blocked";
  runId: string | null;
  policyVersion: string;
  evidenceDetail: "full" | "masked";
  digest: string;
  reportSha256: string;
  flags: string[];
  deliveryName: string;
  manifestBytes: number;
  reportBytes: number;
}

export interface ReleaseExportBodies {
  manifestJson: string;
  reportHtml: string;
}

export type NewReleaseExport = Omit<
  ReleaseExportMeta,
  "manifestBytes" | "reportBytes"
> &
  ReleaseExportBodies;

interface MetaRow {
  id: string;
  delivery_id: string;
  seq: number;
  created_at: string;
  created_by: string;
  schema_version: string;
  decision_id: string;
  decision_status: string;
  run_id: string | null;
  policy_version: string;
  evidence_detail: string;
  digest: string;
  report_sha256: string;
  flags: string;
  delivery_name: string;
  manifest_bytes: number;
  report_bytes: number;
}

// Sizes are computed in SQL so lists never load the bodies.
const META_COLUMNS = `id, delivery_id, seq, created_at, created_by, schema_version,
  decision_id, decision_status, run_id, policy_version, evidence_detail, digest,
  report_sha256, flags, delivery_name,
  length(CAST(manifest_json AS BLOB)) AS manifest_bytes,
  length(CAST(report_html AS BLOB)) AS report_bytes`;

function toMeta(row: MetaRow): ReleaseExportMeta {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    seq: row.seq,
    createdAt: row.created_at,
    createdBy: row.created_by,
    schemaVersion: row.schema_version,
    decisionId: row.decision_id,
    decisionStatus: row.decision_status as ReleaseExportMeta["decisionStatus"],
    runId: row.run_id,
    policyVersion: row.policy_version,
    evidenceDetail: row.evidence_detail as ReleaseExportMeta["evidenceDetail"],
    digest: row.digest,
    reportSha256: row.report_sha256,
    flags: JSON.parse(row.flags) as string[],
    deliveryName: row.delivery_name,
    manifestBytes: row.manifest_bytes,
    reportBytes: row.report_bytes,
  };
}

export class ReleaseExportStore {
  constructor(private readonly db: SqlDb) {}

  /** Next sequence for a delivery. Never reused: rows cannot be deleted. */
  nextSeq(deliveryId: string): number {
    const row = this.db.get<{ n: number | null }>(
      "SELECT MAX(seq) AS n FROM release_exports WHERE delivery_id = ?",
      [deliveryId],
    );
    return (row?.n ?? 0) + 1;
  }

  countByDelivery(deliveryId: string): number {
    const row = this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM release_exports WHERE delivery_id = ?",
      [deliveryId],
    );
    return row?.n ?? 0;
  }

  insert(record: NewReleaseExport): void {
    this.db.run(
      `INSERT INTO release_exports
       (id, delivery_id, seq, created_at, created_by, schema_version, decision_id,
        decision_status, run_id, policy_version, evidence_detail, digest,
        report_sha256, flags, delivery_name, manifest_json, report_html)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.deliveryId,
        record.seq,
        record.createdAt,
        record.createdBy,
        record.schemaVersion,
        record.decisionId,
        record.decisionStatus,
        record.runId,
        record.policyVersion,
        record.evidenceDetail,
        record.digest,
        record.reportSha256,
        JSON.stringify(record.flags),
        record.deliveryName,
        record.manifestJson,
        record.reportHtml,
      ],
    );
  }

  get(id: string): ReleaseExportMeta | null {
    const row = this.db.get<MetaRow>(
      `SELECT ${META_COLUMNS} FROM release_exports WHERE id = ?`,
      [id],
    );
    return row ? toMeta(row) : null;
  }

  /** The stored bytes, exactly as inserted. */
  getBodies(id: string): ReleaseExportBodies | null {
    const row = this.db.get<{ manifest_json: string; report_html: string }>(
      "SELECT manifest_json, report_html FROM release_exports WHERE id = ?",
      [id],
    );
    return row
      ? { manifestJson: row.manifest_json, reportHtml: row.report_html }
      : null;
  }

  /** All records, newest first. */
  list(): ReleaseExportMeta[] {
    return this.db
      .all<MetaRow>(
        `SELECT ${META_COLUMNS} FROM release_exports ORDER BY created_at DESC, rowid DESC`,
      )
      .map(toMeta);
  }

  /** Records of one delivery, newest first. */
  listByDelivery(deliveryId: string): ReleaseExportMeta[] {
    return this.db
      .all<MetaRow>(
        `SELECT ${META_COLUMNS} FROM release_exports WHERE delivery_id = ? ORDER BY seq DESC`,
        [deliveryId],
      )
      .map(toMeta);
  }
}
