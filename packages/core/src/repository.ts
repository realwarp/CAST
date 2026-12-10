import { createHash, randomUUID } from "node:crypto";
import type {
  CreateDeliveryFields,
  Delivery,
  DecisionRecord,
  Finding,
  FindingStatus,
  PackageAnalysis,
  PackageCheckResult,
  Requirement,
  RequirementInput,
  ScanRun,
  ScanRunSummary,
  ScanSummary,
  ScannedFile,
  StoredFile,
} from "@cast/shared";
import {
  DeliveryState,
  ReleaseState,
  ScanLifecycle,
  RequirementVerificationStatus,
  RequirementMethod,
  type FindingDecisionRecord,
} from "@cast/shared";
import { contentFingerprint } from "@cast/release-engine";
import type { ReleaseDecision } from "@cast/release-engine";
import { openSql, type SqlDb } from "./db.js";
import { RELEASE_EXPORTS_SCHEMA, ReleaseExportStore } from "./release-exports.js";

/**
 * Delivery repository: durable storage for deliveries, their files, requirements,
 * findings, scan summaries and the release/audit decisions.
 *
 * Storage is a single local SQLite file (docs/DECISIONS.md D4). All access goes through
 * this class — no other module writes SQL.
 */

interface DeliveryRow {
  id: string;
  name: string;
  recipient: string;
  description: string;
  purpose: string;
  brief: string;
  restricted_terms: string;
  notes: string;
  state: string;
  created_at: string;
  updated_at: string;
  release_state: string | null;
  demo: number;
}

interface FileRow {
  id: string;
  delivery_id: string;
  name: string;
  path: string;
  format: string | null;
  extension: string | null;
  size: number;
  sha256: string;
  status: string;
  error: string | null;
  imported_at: string;
}

interface RequirementRow {
  id: string;
  delivery_id: string;
  label: string;
  description: string;
  required: number;
  matched_file_ids: string;
  confirmed: number;
  notes: string;
  status: string;
  method: string;
  waiver_reason: string | null;
  waiver_actor: string | null;
  waived_at: string | null;
  waiver_policy_version: string | null;
}

interface FindingRow {
  id: string;
  delivery_id: string;
  rule_id: string;
  file_id: string | null;
  file_name: string | null;
  category: string;
  severity: string;
  confidence: number;
  title: string;
  explanation: string;
  evidence: string;
  recommended_action: string;
  review_required: number;
  kind: string;
  status: string;
  limitation: string | null;
  created_at: string;
  updated_at: string;
  run_id: string | null;
}

interface FindingDecisionRow {
  id: string;
  delivery_id: string;
  finding_id: string;
  run_id: string | null;
  fingerprint: string;
  rule_id: string;
  kind: string;
  reason: string;
  actor: string;
  decided_at: string;
  policy_version: string;
}

interface ScanRunRow {
  id: string;
  delivery_id: string;
  run_number: number;
  status: string;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  files_total: number;
  files_inspected: number;
  findings_total: number;
  files_verified: number;
  files_partial: number;
  files_unsupported: number;
  files_failed: number;
  complete: number;
  limitations: string;
  rules_applied: string;
  error: string | null;
}

interface ScanFileRow {
  run_id: string;
  file_id: string;
  file_name: string;
  path: string;
  position: number;
  status: string;
  inspector_id: string | null;
  verified_format: string | null;
  coverage: string;
  checks: string;
  finding_count: number;
  limitations: string;
  error: string | null;
}

interface PackageAnalysisRow {
  run_id: string;
  delivery_id: string;
  checks: string;
  rules_applied: string;
  limitations: string;
  complete: number;
  findings_total: number;
  recorded_at: string;
}

interface DecisionRecordRow {
  id: string;
  delivery_id: string;
  run_id: string | null;
  run_number: number | null;
  run_status: string | null;
  status: string;
  evaluated_at: string;
  policy_version: string;
  fingerprint: string;
  reasons: string;
  blocking_conditions: string;
  review_items: string;
  unverified_areas: string;
  requirement_completion: string;
  exceptions: string;
}

/** What the delivery content looks like right now, for fingerprint comparison. */
export interface DecisionFreshness {
  /** Most recent recorded decision, if any. */
  latest: DecisionRecord | null;
  /** Fingerprint computed from the current delivery content. */
  currentFingerprint: string;
  /**
   * False when no decision exists, the delivery changed, or a new settled
   * inspection exists that the decision did not use.
   */
  current: boolean;
}

/**
 * Pre-verification derivation of requirement status from the legacy
 * matchedFileIds/confirmed columns. Used only for backfill and for the
 * legacy update path; the persisted `status` column is the source of truth.
 */
export function deriveRequirementStatus(
  requirement: Requirement,
): "unverified" | "matched" | "needs_review" {
  if (requirement.confirmed && requirement.matchedFileIds.length > 0) {
    return "matched";
  }
  if (requirement.matchedFileIds.length > 0) {
    // Suggested association that has not been confirmed - never proof.
    return "needs_review";
  }
  if (requirement.confirmed) {
    // Confirmed with no association: ambiguous, keep visible, never proof.
    return "needs_review";
  }
  return "unverified";
}

/**
 * Stable cross-run identity of a finding: rule, file, file content hash and
 * evidence location/excerpt. Used to carry triage decisions forward across
 * rescans without ever merging or deleting findings.
 */
export function findingFingerprint(
  finding: Pick<Finding, "ruleId" | "fileId" | "evidence">,
  fileSha256: string | null,
): string {
  const evidence = finding.evidence
    .map((entry) => ({
      f: entry.fileId,
      l: entry.locator ?? null,
      x: entry.excerpt ?? null,
    }))
    .sort((a, b) =>
      JSON.stringify([a.f, a.l, a.x]).localeCompare(JSON.stringify([b.f, b.l, b.x])),
    );
  return createHash("sha256")
    .update(
      JSON.stringify({ r: finding.ruleId, f: finding.fileId, s: fileSha256, e: evidence }),
      "utf8",
    )
    .digest("hex");
}

/** PRAGMA user_version of this build. 0 = database from before versioning. */
export const SCHEMA_VERSION = 2;

/** Refuse to run on a damaged database. `PRAGMA integrity_check` returns one row "ok" when sound. */
function checkIntegrity(db: SqlDb, path: string): void {
  let rows: { integrity_check: string }[];
  try {
    rows = db.all<{ integrity_check: string }>("PRAGMA integrity_check");
  } catch (e) {
    rows = [{ integrity_check: e instanceof Error ? e.message : String(e) }];
  }
  if (rows.length === 1 && rows[0]?.integrity_check === "ok") return;
  const detail = rows.slice(0, 5).map((r) => r.integrity_check).join("; ");
  throw new Error(
    `Database ${path} failed its integrity check (${detail}). CAST will not run on it. Restore a backup (docs/BACKUP-RECOVERY.md); do not delete the file.`,
  );
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS deliveries (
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

CREATE TABLE IF NOT EXISTS files (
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
CREATE INDEX IF NOT EXISTS idx_files_delivery ON files(delivery_id);

CREATE TABLE IF NOT EXISTS requirements (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 1,
  matched_file_ids TEXT NOT NULL DEFAULT '[]',
  confirmed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_requirements_delivery ON requirements(delivery_id);

CREATE TABLE IF NOT EXISTS findings (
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
CREATE INDEX IF NOT EXISTS idx_findings_delivery ON findings(delivery_id);

CREATE TABLE IF NOT EXISTS scan_runs (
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_runs_number
  ON scan_runs(delivery_id, run_number);

CREATE TABLE IF NOT EXISTS scan_file_results (
  run_id TEXT NOT NULL REFERENCES scan_runs(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  path TEXT NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL,
  inspector_id TEXT,
  verified_format TEXT,
  coverage TEXT NOT NULL,
  checks TEXT NOT NULL DEFAULT '[]',
  finding_count INTEGER NOT NULL DEFAULT 0,
  limitations TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  PRIMARY KEY (run_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_scan_file_results_run ON scan_file_results(run_id);

CREATE TABLE IF NOT EXISTS package_analysis (
  run_id TEXT PRIMARY KEY REFERENCES scan_runs(id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  checks TEXT NOT NULL DEFAULT '[]',
  rules_applied TEXT NOT NULL DEFAULT '[]',
  limitations TEXT NOT NULL DEFAULT '[]',
  complete INTEGER NOT NULL DEFAULT 0,
  findings_total INTEGER NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_records (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  run_id TEXT,
  run_number INTEGER,
  run_status TEXT,
  status TEXT NOT NULL,
  evaluated_at TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  reasons TEXT NOT NULL DEFAULT '[]',
  blocking_conditions TEXT NOT NULL DEFAULT '[]',
  review_items TEXT NOT NULL DEFAULT '[]',
  unverified_areas TEXT NOT NULL DEFAULT '[]',
  requirement_completion TEXT NOT NULL DEFAULT '{}',
  exceptions TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_decision_records_delivery
  ON decision_records(delivery_id, evaluated_at);

CREATE TABLE IF NOT EXISTS finding_decisions (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  run_id TEXT,
  fingerprint TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'user',
  decided_at TEXT NOT NULL,
  policy_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_finding_decisions_delivery ON finding_decisions(delivery_id);
CREATE INDEX IF NOT EXISTS idx_finding_decisions_fingerprint ON finding_decisions(fingerprint);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_delivery ON audit_events(delivery_id);

-- Audit rows are append-only (G7, DECISIONS D36). UPDATE is always blocked. DELETE is
-- blocked unless deleteDelivery has put the delivery id in audit_delete_guard, inside its
-- own transaction. The guard row is removed before COMMIT, so it never persists.
CREATE TABLE IF NOT EXISTS audit_delete_guard (delivery_id TEXT PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS audit_events_no_update
  BEFORE UPDATE ON audit_events
  BEGIN SELECT RAISE(ABORT, 'audit events cannot be updated'); END;
CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
  BEFORE DELETE ON audit_events
  WHEN NOT EXISTS (SELECT 1 FROM audit_delete_guard WHERE delivery_id = OLD.delivery_id)
  BEGIN SELECT RAISE(ABORT, 'audit events cannot be deleted'); END;
${RELEASE_EXPORTS_SCHEMA}

-- Deletion tombstone (DECISIONS D37). One row per deleted delivery, written in the same
-- transaction as the delete. No FK on purpose, no content, no names. Append-only by trigger.
CREATE TABLE IF NOT EXISTS deletion_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE TRIGGER IF NOT EXISTS deletion_records_no_update
  BEFORE UPDATE ON deletion_records
  BEGIN SELECT RAISE(ABORT, 'deletion records cannot be updated'); END;
CREATE TRIGGER IF NOT EXISTS deletion_records_no_delete
  BEFORE DELETE ON deletion_records
  BEGIN SELECT RAISE(ABORT, 'deletion records cannot be deleted'); END;
`;

/**
 * Copy pre-coverage scan rows (the M1 `scans` table, one row per delivery) into
 * `scan_runs`, then remove the legacy table.
 *
 * Legacy rows never recorded per-file coverage, so they are migrated as
 * COMPLETED_WITH_ERRORS with `complete = 0` and an explicit limitation. That is
 * honest: the scan finished, but nothing about its coverage is knowable now.
 */
function tableColumns(db: SqlDb, table: string): Set<string> {
  const rows = db.all<{ name: string }>(`PRAGMA table_info(${table})`);
  return new Set(rows.map((row) => row.name));
}

/**
 * Phase 3 finding scoping. Findings gain a nullable run_id; legacy findings
 * (created before run scoping existed) are attached to the latest settled
 * run so the current-findings view is honest for pre-Phase-3 deliveries.
 */
function migrateFindingRunIds(db: SqlDb): void {
  const columns = tableColumns(db, "findings");
  if (columns.has("run_id")) return;
  db.exec("ALTER TABLE findings ADD COLUMN run_id TEXT");
  const settled = db.get<{ id: string }>(
    "SELECT id FROM scan_runs WHERE status IN ('COMPLETED','COMPLETED_WITH_ERRORS','FAILED') ORDER BY run_number DESC LIMIT 1",
  );
  if (settled) {
    db.run("UPDATE findings SET run_id = ? WHERE run_id IS NULL", [settled.id]);
  }
}

/**
 * Phase 3 requirement verification. Adds the persisted verification columns
 * and backfills status from the legacy confirmed/matched_file_ids columns so
 * existing deliveries keep behaving the same until the operator re-verifies.
 */
function migrateRequirementVerification(db: SqlDb): void {
  const columns = tableColumns(db, "requirements");
  if (columns.has("status")) return;
  db.exec("ALTER TABLE requirements ADD COLUMN status TEXT NOT NULL DEFAULT 'unverified'");
  db.exec("ALTER TABLE requirements ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  db.exec("ALTER TABLE requirements ADD COLUMN method TEXT NOT NULL DEFAULT 'manual'");
  db.exec("ALTER TABLE requirements ADD COLUMN waiver_reason TEXT");
  db.exec("ALTER TABLE requirements ADD COLUMN waiver_actor TEXT");
  db.exec("ALTER TABLE requirements ADD COLUMN waived_at TEXT");
  db.exec("ALTER TABLE requirements ADD COLUMN waiver_policy_version TEXT");
  db.exec(`UPDATE requirements SET status = CASE
    WHEN confirmed = 1 AND matched_file_ids != '[]' THEN 'matched'
    WHEN matched_file_ids != '[]' OR confirmed = 1 THEN 'needs_review'
    ELSE 'unverified' END`);
  db.exec(`UPDATE requirements SET method = 'suggestion'
    WHERE status = 'needs_review' AND matched_file_ids != '[]'`);
}

function migrateLegacyScans(db: SqlDb): void {
  const legacy = db.get<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scans'",
  );
  if (!legacy) return;

  const rows = db.all<{
    delivery_id: string;
    started_at: string | null;
    completed_at: string | null;
    files_inspected: number;
    files_total: number;
    findings_total: number;
    limitations: string;
    rules_applied: string;
  }>("SELECT * FROM scans");

  for (const row of rows) {
    const already = db.get<{ id: string }>(
      "SELECT id FROM scan_runs WHERE delivery_id = ? AND run_number = 1",
      [row.delivery_id],
    );
    if (already) continue;
    const limitations = JSON.parse(row.limitations) as string[];
    limitations.push(
      "This scan predates per-file coverage recording, so its checks are unverified.",
    );
    db.run(
      `INSERT INTO scan_runs (id, delivery_id, run_number, status, queued_at,
        started_at, completed_at, files_total, files_inspected, findings_total,
        files_verified, files_partial, files_unsupported, files_failed, complete,
        limitations, rules_applied, error)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, ?, ?, NULL)`,
      [
        `legacy-${row.delivery_id}`,
        row.delivery_id,
        row.completed_at
          ? ScanLifecycle.CompletedWithErrors
          : ScanLifecycle.Failed,
        row.started_at ?? nowIso(),
        row.started_at,
        row.completed_at,
        row.files_total,
        row.files_inspected,
        row.findings_total,
        JSON.stringify(limitations),
        row.rules_applied,
      ],
    );
  }

  db.run("DROP TABLE scans");
}

function nowIso(): string {
  return new Date().toISOString();
}

function rowToDelivery(row: DeliveryRow): Delivery {
  return {
    id: row.id,
    name: row.name,
    recipient: row.recipient,
    description: row.description,
    purpose: row.purpose,
    brief: row.brief,
    restrictedTerms: JSON.parse(row.restricted_terms) as string[],
    notes: row.notes,
    state: row.state as Delivery["state"],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    releaseState: (row.release_state as ReleaseState | null) ?? null,
    demo: row.demo === 1,
  };
}

function rowToFile(row: FileRow): StoredFile {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    format: row.format,
    extension: row.extension,
    size: row.size,
    sha256: row.sha256,
    status: row.status as StoredFile["status"],
    error: row.error,
    importedAt: row.imported_at,
  };
}

function rowToRequirement(row: RequirementRow): Requirement {
  return {
    id: row.id,
    label: row.label,
    description: row.description,
    notes: row.notes,
    required: row.required === 1,
    matchedFileIds: JSON.parse(row.matched_file_ids) as string[],
    confirmed: row.confirmed === 1,
    status: row.status as Requirement["status"],
    method: row.method as Requirement["method"],
    waiverReason: row.waiver_reason,
    waiverActor: row.waiver_actor,
    waivedAt: row.waived_at,
    waiverPolicyVersion: row.waiver_policy_version,
  };
}

export function rowToFinding(row: FindingRow): Finding {
  return {
    id: row.id,
    ruleId: row.rule_id,
    fileId: row.file_id,
    fileName: row.file_name,
    category: row.category as Finding["category"],
    severity: row.severity as Finding["severity"],
    confidence: row.confidence,
    title: row.title,
    explanation: row.explanation,
    evidence: JSON.parse(row.evidence) as Finding["evidence"],
    recommendedAction: row.recommended_action,
    reviewRequired: row.review_required === 1,
    kind: row.kind as Finding["kind"],
    status: row.status as FindingStatus,
    limitation: row.limitation,
    runId: row.run_id,
  };
}

export interface AuditEvent {
  id: string;
  deliveryId: string;
  at: string;
  actor: string;
  action: string;
  detail: string;
}

function rowToScanSummary(row: ScanRunRow): ScanRunSummary {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    number: row.run_number,
    status: row.status as ScanRunSummary["status"],
    queuedAt: row.queued_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    filesTotal: row.files_total,
    filesInspected: row.files_inspected,
    findingsTotal: row.findings_total,
    filesVerified: row.files_verified,
    filesPartial: row.files_partial,
    filesUnsupported: row.files_unsupported,
    filesFailed: row.files_failed,
    unverifiedSecurityFiles:
      row.files_partial + row.files_unsupported + row.files_failed,
    complete: row.complete === 1,
    limitations: JSON.parse(row.limitations) as string[],
    rulesApplied: JSON.parse(row.rules_applied) as string[],
    error: row.error,
  };
}

function rowToScannedFile(row: ScanFileRow): ScannedFile {
  return {
    fileId: row.file_id,
    fileName: row.file_name,
    path: row.path,
    position: row.position,
    status: row.status as ScannedFile["status"],
    inspectorId: row.inspector_id,
    verifiedFormat: row.verified_format,
    coverage: JSON.parse(row.coverage) as ScannedFile["coverage"],
    checks: JSON.parse(row.checks) as ScannedFile["checks"],
    findingCount: row.finding_count,
    limitations: JSON.parse(row.limitations) as string[],
    error: row.error,
  };
}

function rowToPackageAnalysis(row: PackageAnalysisRow): PackageAnalysis {
  return {
    runId: row.run_id,
    deliveryId: row.delivery_id,
    checks: JSON.parse(row.checks) as PackageCheckResult[],
    rulesApplied: JSON.parse(row.rules_applied) as string[],
    limitations: JSON.parse(row.limitations) as string[],
    complete: row.complete === 1,
    findingsTotal: row.findings_total,
    recordedAt: row.recorded_at,
  };
}

function toSummary(run: ScanRun): ScanRunSummary {
  const { files: _files, packageAnalysis: _package, ...summary } = run;
  return summary;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

function parseJsonField<T>(label: string, raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(
      `decision_records.${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function rowToFindingDecision(row: FindingDecisionRow): FindingDecisionRecord {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    findingId: row.finding_id,
    runId: row.run_id,
    fingerprint: row.fingerprint,
    ruleId: row.rule_id,
    kind: row.kind as FindingDecisionRecord["kind"],
    reason: row.reason,
    actor: row.actor,
    decidedAt: row.decided_at,
    policyVersion: row.policy_version,
  };
}

function rowToDecisionRecord(row: DecisionRecordRow): DecisionRecord {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    runId: row.run_id,
    runNumber: row.run_number,
    runStatus: row.run_status,
    status: row.status as DecisionRecord["status"],
    evaluatedAt: row.evaluated_at,
    policyVersion: row.policy_version,
    fingerprint: row.fingerprint,
    reasons: parseJsonField("reasons", row.reasons),
    blockingConditions: parseJsonField("blocking_conditions", row.blocking_conditions),
    reviewItems: parseJsonField("review_items", row.review_items),
    unverifiedAreas: parseJsonField("unverified_areas", row.unverified_areas),
    requirementCompletion: parseJsonField(
      "requirement_completion",
      row.requirement_completion,
    ),
    exceptions: parseJsonField("exceptions", row.exceptions),
  };
}

export class DeliveryRepository {
  /** Inspection records. Insert and read only; UPDATE and DELETE are blocked by trigger. */
  readonly exports: ReleaseExportStore;

  private constructor(private db: SqlDb) {
    this.exports = new ReleaseExportStore(db);
  }

  static async open(path: string): Promise<DeliveryRepository> {
    const db = await openSql(path);
    try {
      checkIntegrity(db, path);
      const found = db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0;
      if (found > SCHEMA_VERSION) {
        throw new Error(
          `Database ${path} has schema version ${found}, but this CAST build supports up to ${SCHEMA_VERSION}. Refusing to open it. Use a newer CAST build, or restore a backup (docs/BACKUP-RECOVERY.md).`,
        );
      }
      // Every step is idempotent, so a version-0 (pre-versioning) database upgrades in place.
      db.exec(SCHEMA);
      migrateLegacyScans(db);
      migrateFindingRunIds(db);
      migrateRequirementVerification(db);
      if (found < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    } catch (e) {
      db.close();
      throw e;
    }
    return new DeliveryRepository(db);
  }

  /** Open an in-memory repository (tests). */
  static async memory(): Promise<DeliveryRepository> {
    return DeliveryRepository.open(":memory:");
  }

  close(): void {
    this.db.close();
  }

  /* ------------------------- deliveries ------------------------- */

  createDelivery(input: CreateDeliveryFields): Delivery {
    const id = randomUUID();
    const ts = nowIso();
    const delivery: Delivery = {
      id,
      name: input.name,
      recipient: input.recipient,
      description: input.description ?? "",
      purpose: input.purpose ?? "",
      brief: input.brief ?? "",
      restrictedTerms: input.restrictedTerms ?? [],
      notes: input.notes ?? "",
      state: DeliveryState.Draft,
      createdAt: ts,
      updatedAt: ts,
      releaseState: null,
      demo: input.demo ?? false,
    };
    this.db.run(
      `INSERT INTO deliveries
       (id, name, recipient, description, purpose, brief, restricted_terms, notes,
        state, created_at, updated_at, release_state, demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery.id,
        delivery.name,
        delivery.recipient,
        delivery.description,
        delivery.purpose,
        delivery.brief,
        JSON.stringify(delivery.restrictedTerms),
        delivery.notes,
        delivery.state,
        delivery.createdAt,
        delivery.updatedAt,
        delivery.releaseState,
        delivery.demo ? 1 : 0,
      ],
    );
    return delivery;
  }

  getDelivery(id: string): Delivery | null {
    const row = this.db.get<DeliveryRow>(
      "SELECT * FROM deliveries WHERE id = ?",
      [id],
    );
    return row ? rowToDelivery(row) : null;
  }

  listDeliveries(): Delivery[] {
    const rows = this.db.all<DeliveryRow>(
      "SELECT * FROM deliveries ORDER BY created_at DESC, rowid DESC",
    );
    return rows.map(rowToDelivery);
  }

  updateDelivery(
    id: string,
    patch: Partial<CreateDeliveryFields>,
  ): Delivery | null {
    const existing = this.getDelivery(id);
    if (!existing) return null;
    const merged = {
      name: patch.name ?? existing.name,
      recipient: patch.recipient ?? existing.recipient,
      description: patch.description ?? existing.description,
      purpose: patch.purpose ?? existing.purpose,
      brief: patch.brief ?? existing.brief,
      restrictedTerms: patch.restrictedTerms ?? existing.restrictedTerms,
      notes: patch.notes ?? existing.notes,
      demo: patch.demo ?? existing.demo,
    };
    const ts = nowIso();
    this.db.run(
      `UPDATE deliveries SET name=?, recipient=?, description=?, purpose=?, brief=?,
        restricted_terms=?, notes=?, demo=?, updated_at=? WHERE id=?`,
      [
        merged.name,
        merged.recipient,
        merged.description,
        merged.purpose,
        merged.brief,
        JSON.stringify(merged.restrictedTerms),
        merged.notes,
        merged.demo ? 1 : 0,
        ts,
        id,
      ],
    );
    return this.getDelivery(id);
  }

  setDeliveryState(id: string, state: DeliveryState): void {
    this.db.run(
      "UPDATE deliveries SET state = ?, updated_at = ? WHERE id = ?",
      [state, nowIso(), id],
    );
  }

  setReleaseState(id: string, state: ReleaseState): void {
    this.db.run(
      "UPDATE deliveries SET release_state = ?, updated_at = ? WHERE id = ?",
      [state, nowIso(), id],
    );
  }

  deleteDelivery(id: string, opts: { actor?: string; reason?: string } = {}): boolean {
    const before = this.getDelivery(id);
    if (!before) return false;
    // PRAGMA foreign_keys is never enabled, so the declared ON DELETE CASCADE does not
    // run. Delete children explicitly, in one transaction, children first. Audit rows
    // go too (that is what the declared cascade promised). release_exports is
    // deliberately NOT deleted: it has no FK and records are immutable.
    this.db.exec("BEGIN");
    try {
      // Lets the audit DELETE trigger pass for this delivery only, inside this transaction.
      this.db.run("INSERT OR IGNORE INTO audit_delete_guard (delivery_id) VALUES (?)", [id]);
      this.db.run(
        "DELETE FROM scan_file_results WHERE run_id IN (SELECT id FROM scan_runs WHERE delivery_id = ?)",
        [id],
      );
      for (const table of [
        "package_analysis",
        "finding_decisions",
        "decision_records",
        "findings",
        "scan_runs",
        "requirements",
        "files",
        "audit_events",
      ]) {
        this.db.run(`DELETE FROM ${table} WHERE delivery_id = ?`, [id]);
      }
      this.db.run("DELETE FROM deliveries WHERE id = ?", [id]);
      this.db.run("DELETE FROM audit_delete_guard WHERE delivery_id = ?", [id]);
      // Tombstone: id, time, actor, reason only. Survives the delivery; append-only by trigger.
      this.db.run(
        "INSERT INTO deletion_records (delivery_id, deleted_at, actor, reason) VALUES (?, ?, ?, ?)",
        [id, nowIso(), opts.actor ?? "user", opts.reason ?? ""],
      );
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    return true;
  }

  /** Deletion tombstones, oldest first. Read-only. */
  listDeletions(): { id: number; deliveryId: string; deletedAt: string; actor: string; reason: string }[] {
    return this.db
      .all<{ id: number; delivery_id: string; deleted_at: string; actor: string; reason: string }>(
        "SELECT id, delivery_id, deleted_at, actor, reason FROM deletion_records ORDER BY id",
      )
      .map((r) => ({ id: r.id, deliveryId: r.delivery_id, deletedAt: r.deleted_at, actor: r.actor, reason: r.reason }));
  }

  /* --------------------------- files ---------------------------- */

  addFile(deliveryId: string, file: Omit<StoredFile, "id"> & { id?: string }): StoredFile {
    const stored: StoredFile = {
      id: file.id ?? randomUUID(),
      name: file.name,
      path: file.path,
      format: file.format,
      extension: file.extension,
      size: file.size,
      sha256: file.sha256,
      status: file.status,
      error: file.error ?? null,
      importedAt: file.importedAt,
    };
    this.db.run(
      `INSERT INTO files (id, delivery_id, name, path, format, extension, size, sha256,
        status, error, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        stored.id,
        deliveryId,
        stored.name,
        stored.path,
        stored.format,
        stored.extension,
        stored.size,
        stored.sha256,
        stored.status,
        stored.error,
        stored.importedAt,
      ],
    );
    this.invalidateReleaseDecision(deliveryId, `file added: ${stored.name}`);
    return stored;
  }

  listFiles(deliveryId: string): StoredFile[] {
    const rows = this.db.all<FileRow>(
      "SELECT * FROM files WHERE delivery_id = ? ORDER BY path",
      [deliveryId],
    );
    return rows.map(rowToFile);
  }

  getFile(fileId: string): StoredFile | null {
    const row = this.db.get<FileRow>("SELECT * FROM files WHERE id = ?", [fileId]);
    return row ? rowToFile(row) : null;
  }

  updateFile(
    fileId: string,
    patch: Partial<Pick<StoredFile, "format" | "status" | "error" | "name" | "path">>,
  ): void {
    const existing = this.getFile(fileId);
    if (!existing) return;
    this.db.run(
      `UPDATE files SET format=?, status=?, error=?, name=?, path=? WHERE id=?`,
      [
        patch.format ?? existing.format,
        patch.status ?? existing.status,
        patch.error ?? existing.error,
        patch.name ?? existing.name,
        patch.path ?? existing.path,
        fileId,
      ],
    );
  }

  removeFile(fileId: string): void {
    const row = this.db.get<{ delivery_id: string; name: string }>(
      "SELECT delivery_id, name FROM files WHERE id = ?",
      [fileId],
    );
    this.db.run("DELETE FROM files WHERE id = ?", [fileId]);
    if (row) {
      this.invalidateReleaseDecision(row.delivery_id, `file removed: ${row.name}`);
    }
  }

  /** Files sharing the same SHA-256 (duplicate content) within a delivery. */
  findDuplicates(deliveryId: string): StoredFile[][] {
    const files = this.listFiles(deliveryId);
    const byHash = new Map<string, StoredFile[]>();
    for (const f of files) {
      const arr = byHash.get(f.sha256) ?? [];
      arr.push(f);
      byHash.set(f.sha256, arr);
    }
    return [...byHash.values()].filter((g) => g.length > 1);
  }

  /* ----------------------- requirements ------------------------- */

  addRequirements(deliveryId: string, inputs: RequirementInput[]): Requirement[] {
    const out: Requirement[] = [];
    for (const input of inputs) {
      const req: Requirement = {
        id: randomUUID(),
        label: input.label,
        description: input.description ?? "",
        required: input.required ?? true,
        matchedFileIds: [],
        confirmed: false,
        status: "unverified",
        notes: "",
        method: "manual",
        waiverReason: null,
        waiverActor: null,
        waivedAt: null,
        waiverPolicyVersion: null,
      };
      this.db.run(
        `INSERT INTO requirements (id, delivery_id, label, description, required,
          matched_file_ids, confirmed) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.id,
          deliveryId,
          req.label,
          req.description,
          req.required ? 1 : 0,
          JSON.stringify(req.matchedFileIds),
          req.confirmed ? 1 : 0,
        ],
      );
      out.push(req);
    }
    this.invalidateReleaseDecision(
      deliveryId,
      "requirements added or replaced",
    );
    return out;
  }

  /**
   * Ownership lookup for the findings routes: one finding together with the
   * delivery it belongs to, or null when the finding does not exist.
   */
  getFindingWithDelivery(
    findingId: string,
  ): { finding: Finding; deliveryId: string } | null {
    const row = this.db.get<{ delivery_id: string }>(
      "SELECT delivery_id FROM findings WHERE id = ?",
      [findingId],
    );
    if (!row) return null;
    const finding = this.getFinding(findingId);
    if (!finding) return null;
    return { finding, deliveryId: row.delivery_id };
  }

  /** Look up one requirement together with the delivery it belongs to. */
  getRequirementWithDelivery(
    reqId: string,
  ): { requirement: Requirement; deliveryId: string } | null {
    const row = this.db.get<RequirementRow>(
      "SELECT * FROM requirements WHERE id = ?",
      [reqId],
    );
    if (!row) return null;
    return { requirement: rowToRequirement(row), deliveryId: row.delivery_id };
  }

  listRequirements(deliveryId: string): Requirement[] {
    const rows = this.db.all<RequirementRow>(
      "SELECT * FROM requirements WHERE delivery_id = ? ORDER BY rowid",
      [deliveryId],
    );
    return rows.map(rowToRequirement);
  }

  updateRequirement(
    reqId: string,
    patch: Partial<
      Pick<
        Requirement,
        "label" | "description" | "notes" | "required" | "matchedFileIds" | "confirmed"
      >
    >,
  ): Requirement | null {
    const row = this.db.get<RequirementRow>(
      "SELECT * FROM requirements WHERE id = ?",
      [reqId],
    );
    if (!row) return null;
    const existing = rowToRequirement(row);
    const merged: Requirement = {
      ...existing,
      ...patch,
    };
    // Keep the persisted verification status consistent with the legacy
    // patch path: never derive it from patch-less edits, never resurrect a
    // waived/missing requirement into 'matched' without a fresh association.
    if (patch.matchedFileIds !== undefined || patch.confirmed !== undefined) {
      const derived = deriveRequirementStatus(merged);
      merged.status = derived as Requirement["status"];
      merged.method = "manual";
      merged.confirmed = derived === "matched";
      merged.waiverReason = null;
      merged.waiverActor = null;
      merged.waivedAt = null;
      merged.waiverPolicyVersion = null;
    }
    this.db.run(
      `UPDATE requirements SET label=?, description=?, notes=?, required=?, matched_file_ids=?,
        confirmed=?, status=?, method=?, waiver_reason=?, waiver_actor=?, waived_at=?,
        waiver_policy_version=? WHERE id=?`,
      [
        merged.label,
        merged.description,
        merged.notes,
        merged.required ? 1 : 0,
        JSON.stringify(merged.matchedFileIds),
        merged.confirmed ? 1 : 0,
        merged.status,
        merged.method,
        merged.waiverReason,
        merged.waiverActor,
        merged.waivedAt,
        merged.waiverPolicyVersion,
        reqId,
      ],
    );
    this.invalidateReleaseDecision(row.delivery_id, `requirement updated: ${merged.label}`);
    return merged;
  }

  removeRequirement(reqId: string): void {
    const row = this.db.get<{ delivery_id: string; label: string }>(
      "SELECT delivery_id, label FROM requirements WHERE id = ?",
      [reqId],
    );
    this.db.run("DELETE FROM requirements WHERE id = ?", [reqId]);
    if (row) {
      this.invalidateReleaseDecision(row.delivery_id, `requirement removed: ${row.label}`);
    }
  }

  clearRequirements(deliveryId: string): void {
    this.db.run("DELETE FROM requirements WHERE delivery_id = ?", [deliveryId]);
    this.invalidateReleaseDecision(deliveryId, "requirements cleared");
  }

  private getRequirementRow(reqId: string): RequirementRow | undefined {
    return this.db.get<RequirementRow>(
      "SELECT * FROM requirements WHERE id = ?",
      [reqId],
    );
  }

  private finishRequirementTransition(
    row: RequirementRow,
    auditAction: string,
    detail: string,
    actor: string,
  ): Requirement {
    this.invalidateReleaseDecision(row.delivery_id, detail);
    this.recordAudit(row.delivery_id, auditAction, detail, actor);
    const fresh = this.db.get<RequirementRow>(
      "SELECT * FROM requirements WHERE id = ?",
      [row.id],
    );
    if (!fresh) throw new Error("requirement disappeared during transition");
    return rowToRequirement(fresh);
  }

  /** Operator confirms a file association. Method records how it was reached. */
  setRequirementMatched(
    reqId: string,
    matchedFileIds: string[],
    method: "manual" | "suggestion",
    actor: string,
  ): Requirement | null {
    const row = this.getRequirementRow(reqId);
    if (!row) return null;
    const clean = [...new Set(matchedFileIds)];
    if (clean.length === 0) {
      throw new Error("a match requires at least one file association");
    }
    this.db.run(
      `UPDATE requirements SET matched_file_ids = ?, confirmed = 1,
        status = 'matched', method = ?,
        waiver_reason = NULL, waiver_actor = NULL, waived_at = NULL,
        waiver_policy_version = NULL
       WHERE id = ?`,
      [JSON.stringify(clean), method, reqId],
    );
    return this.finishRequirementTransition(
      row,
      "requirement_matched",
      `${row.label} -> ${clean.length} file(s) (${method})`,
      actor,
    );
  }

  /** Operator confirms the requirement cannot be met: absent, with reason via audit. */
  setRequirementMissing(reqId: string, actor: string): Requirement | null {
    const row = this.getRequirementRow(reqId);
    if (!row) return null;
    this.db.run(
      `UPDATE requirements SET matched_file_ids = '[]', confirmed = 0,
        status = 'missing', method = 'manual',
        waiver_reason = NULL, waiver_actor = NULL, waived_at = NULL,
        waiver_policy_version = NULL
       WHERE id = ?`,
      [reqId],
    );
    return this.finishRequirementTransition(
      row,
      "requirement_missing",
      `${row.label} confirmed missing`,
      actor,
    );
  }

  /** Operator keeps a candidate association flagged as uncertain. */
  setRequirementNeedsReview(reqId: string, actor: string): Requirement | null {
    const row = this.getRequirementRow(reqId);
    if (!row) return null;
    this.db.run(
      `UPDATE requirements SET confirmed = 0, status = 'needs_review', method = 'manual'
       WHERE id = ?`,
      [reqId],
    );
    return this.finishRequirementTransition(
      row,
      "requirement_needs_review",
      `${row.label} flagged as needing review`,
      actor,
    );
  }

  /**
   * Operator waives a mandatory requirement. Requires an explicit reason;
   * recorded with actor, timestamp and the policy version in effect. The
   * waiver is auditable and visible in every later decision.
   */
  waiveRequirement(
    reqId: string,
    input: { reason: string; actor: string; policyVersion: string },
  ): Requirement | null {
    const row = this.getRequirementRow(reqId);
    if (!row) return null;
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new Error("waiving a requirement requires an explicit reason");
    }
    const actor = input.actor.trim() || "user";
    this.db.run(
      `UPDATE requirements SET status = 'waived', method = 'waiver',
        confirmed = 0,
        waiver_reason = ?, waiver_actor = ?, waived_at = ?, waiver_policy_version = ?
       WHERE id = ?`,
      [reason, actor, nowIso(), input.policyVersion, reqId],
    );
    return this.finishRequirementTransition(
      row,
      "requirement_waived",
      `${row.label}: ${reason}`,
      actor,
    );
  }

  /** Operator returns a requirement to unverified (re-opens verification). */
  resetRequirementToUnverified(reqId: string, actor: string): Requirement | null {
    const row = this.getRequirementRow(reqId);
    if (!row) return null;
    this.db.run(
      `UPDATE requirements SET matched_file_ids = '[]', confirmed = 0,
        status = 'unverified', method = 'manual',
        waiver_reason = NULL, waiver_actor = NULL, waived_at = NULL,
        waiver_policy_version = NULL
       WHERE id = ?`,
      [reqId],
    );
    return this.finishRequirementTransition(
      row,
      "requirement_unverified",
      `${row.label} returned to unverified`,
      actor,
    );
  }

  /* -------------------------- findings -------------------------- */

  /**
   * Append findings from a scan for a specific run (or legacy null for
   * findings recorded before run scoping existed).
   */
  appendFindings(
    deliveryId: string,
    findings: (Omit<Finding, "id" | "status" | "runId"> & { runId?: string | null })[],
    runId: string | null = null,
  ): Finding[] {
    const out: Finding[] = [];
    const ts = nowIso();
    // One transaction: one disk sync instead of one per row, and all-or-nothing.
    this.db.exec("BEGIN");
    try {
      for (const f of findings) {
        const id = randomUUID();
        this.db.run(
          `INSERT INTO findings (id, delivery_id, rule_id, file_id, file_name, category,
            severity, confidence, title, explanation, evidence, recommended_action,
            review_required, kind, status, limitation, created_at, updated_at, run_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
          [
            id,
            deliveryId,
            f.ruleId,
            f.fileId,
            f.fileName,
            f.category,
            f.severity,
            f.confidence,
            f.title,
            f.explanation,
            JSON.stringify(f.evidence),
            f.recommendedAction,
            f.reviewRequired ? 1 : 0,
            f.kind,
            f.limitation,
            ts,
            ts,
            runId,
          ],
        );
        out.push({
          ...f,
          id,
          status: "open",
          runId,
        });
      }
    this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    return out;
  }

  /** Findings recorded for one run, in recording order. */
  listFindingsByRun(runId: string): Finding[] {
    const rows = this.db.all<FindingRow>(
      "SELECT * FROM findings WHERE run_id = ? ORDER BY rowid",
      [runId],
    );
    return rows.map(rowToFinding);
  }

  /**
   * The evidence set a release decision uses: findings of the latest settled
   * run. Null when no settled run exists yet (an empty delivery included).
   */
  getSettledFindings(
    deliveryId: string,
  ): { run: ScanRun; findings: Finding[] } | null {
    const run = this.getLatestSettledRun(deliveryId);
    if (!run) return null;
    return { run, findings: this.listFindingsByRun(run.id) };
  }

  listFindings(deliveryId: string): Finding[] {
    const rows = this.db.all<FindingRow>(
      "SELECT * FROM findings WHERE delivery_id = ? ORDER BY rowid",
      [deliveryId],
    );
    return rows.map(rowToFinding);
  }

  getFinding(findingId: string): Finding | null {
    const row = this.db.get<FindingRow>(
      "SELECT * FROM findings WHERE id = ?",
      [findingId],
    );
    return row ? rowToFinding(row) : null;
  }

  setFindingStatus(
    findingId: string,
    status: FindingStatus,
  ): Finding | null {
    const existing = this.getFinding(findingId);
    if (!existing) return null;
    this.db.run("UPDATE findings SET status = ?, updated_at = ? WHERE id = ?", [
      status,
      nowIso(),
      findingId,
    ]);
    return this.getFinding(findingId);
  }

  /** Hash of the file a finding concerns, or null for package-level findings. */
  private findingSha256(deliveryId: string, fileId: string | null): string | null {
    if (!fileId) return null;
    const row = this.db.get<{ sha256: string }>(
      "SELECT sha256 FROM files WHERE id = ? AND delivery_id = ?",
      [fileId, deliveryId],
    );
    return row?.sha256 ?? null;
  }

  /**
   * Record a triage decision. Append-only: the finding is never mutated and
   * this insert never updates or deletes a prior decision. Dismissal of a
   * hard-blocking finding does not clear its policy block — release policy is
   * the engine's concern, not this method's.
   */
  recordFindingDecision(input: {
    deliveryId: string;
    findingId: string;
    kind: FindingDecisionRecord["kind"];
    reason: string;
    actor: string;
    policyVersion: string;
  }): FindingDecisionRecord {
    const finding = this.getFinding(input.findingId);
    if (!finding) {
      throw new Error(`finding ${input.findingId} not found`);
    }
    const owner = this.db.get<{ delivery_id: string }>(
      "SELECT delivery_id FROM findings WHERE id = ?",
      [input.findingId],
    );
    if (owner?.delivery_id !== input.deliveryId) {
      throw new Error("finding does not belong to this delivery");
    }
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new Error("a triage decision requires a reason");
    }
    const actor = input.actor.trim() || "user";
    const record: FindingDecisionRecord = {
      id: randomUUID(),
      deliveryId: input.deliveryId,
      findingId: finding.id,
      runId: finding.runId,
      fingerprint: findingFingerprint(
        finding,
        this.findingSha256(input.deliveryId, finding.fileId),
      ),
      ruleId: finding.ruleId,
      kind: input.kind,
      reason,
      actor,
      decidedAt: nowIso(),
      policyVersion: input.policyVersion,
    };
    this.db.run(
      `INSERT INTO finding_decisions (id, delivery_id, finding_id, run_id,
        fingerprint, rule_id, kind, reason, actor, decided_at, policy_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.deliveryId,
        record.findingId,
        record.runId,
        record.fingerprint,
        record.ruleId,
        record.kind,
        record.reason,
        record.actor,
        record.decidedAt,
        record.policyVersion,
      ],
    );
    this.recordAudit(
      record.deliveryId,
      "finding_decision_recorded",
      `rule=${record.ruleId} kind=${record.kind}`,
      actor,
    );
    this.invalidateReleaseDecision(
      record.deliveryId,
      `finding triage recorded: ${record.kind} on ${record.ruleId}`,
    );
    return record;
  }

  /** All triage decisions for a delivery, oldest first. Immutable by construction. */
  listFindingDecisions(deliveryId: string): FindingDecisionRecord[] {
    const rows = this.db.all<FindingDecisionRow>(
      "SELECT * FROM finding_decisions WHERE delivery_id = ? ORDER BY rowid",
      [deliveryId],
    );
    return rows.map(rowToFindingDecision);
  }

  /**
   * Latest decision per finding fingerprint (append-only log, most recent
   * wins). Decisions carry forward across rescans by fingerprint; a changed
   * file (new sha256) produces a new fingerprint, so old decisions never
   * silently apply to new content.
   */
  resolveFindingDecisions(deliveryId: string): Map<string, FindingDecisionRecord> {
    const rows = this.db.all<FindingDecisionRow>(
      "SELECT * FROM finding_decisions WHERE delivery_id = ? ORDER BY rowid",
      [deliveryId],
    );
    const byFingerprint = new Map<string, FindingDecisionRecord>();
    for (const row of rows) {
      const record = rowToFindingDecision(row);
      byFingerprint.set(record.fingerprint, record);
    }
    return byFingerprint;
  }

  /**
   * Triage status visible for one finding: the decision that applies right
   * now (latest by fingerprint), or null when never decided. Reads only —
   * recording goes through recordFindingDecision.
   */
  getEffectiveFindingDecision(findingId: string): FindingDecisionRecord | null {
    const finding = this.getFinding(findingId);
    if (!finding) return null;
    const owner = this.db.get<{ delivery_id: string }>(
      "SELECT delivery_id FROM findings WHERE id = ?",
      [findingId],
    );
    const deliveryId = owner?.delivery_id ?? null;
    if (!deliveryId) return null;
    const fingerprint = findingFingerprint(
      finding,
      this.findingSha256(deliveryId, finding.fileId),
    );
    return this.resolveFindingDecisions(deliveryId).get(fingerprint) ?? null;
  }

  /* --------------------------- scans ---------------------------- */

  /**
   * Settle runs that a previous process left QUEUED/SCANNING. A run cannot
   * resume after its process is gone; reporting FAILED is the honest outcome.
   * Returns how many runs were settled.
   */
  recoverInterruptedScans(): number {
    const rows = this.db.all<{ id: string; delivery_id: string }>(
      "SELECT id, delivery_id FROM scan_runs WHERE status IN (?, ?)",
      [ScanLifecycle.Queued, ScanLifecycle.Scanning],
    );
    const note =
      "This scan was interrupted by a server restart before it could finish.";
    for (const row of rows) {
      const existing = this.db.get<ScanRunRow>("SELECT * FROM scan_runs WHERE id = ?", [
        row.id,
      ]);
      if (!existing) continue;
      const limitations = [
        ...(JSON.parse(existing.limitations) as string[]),
        note,
      ];
      this.db.run(
        `UPDATE scan_runs SET status = ?, completed_at = ?, error = ?, limitations = ?
         WHERE id = ?`,
        [
          ScanLifecycle.Failed,
          nowIso(),
          "Scan interrupted by a server restart.",
          JSON.stringify(uniqueStrings(limitations)),
          row.id,
        ],
      );
      this.recordAudit(row.delivery_id, "scan_failed", "interrupted by server restart", "engine");
    }
    return rows.length;
  }

  /** Current lifecycle state of a delivery: its latest run's status, or NOT_SCANNED. */
  getScanStatus(deliveryId: string): ScanLifecycle {
    const row = this.db.get<{ status: string }>(
      "SELECT status FROM scan_runs WHERE delivery_id = ? ORDER BY run_number DESC LIMIT 1",
      [deliveryId],
    );
    return (row?.status as ScanLifecycle | undefined) ?? ScanLifecycle.NotScanned;
  }

  /** Create a QUEUED run. File results are added as the engine finishes each file. */
  createScanRun(deliveryId: string, filesTotal: number): ScanRunSummary {
    const next = this.db.get<{ next: number }>(
      "SELECT COALESCE(MAX(run_number), 0) + 1 AS next FROM scan_runs WHERE delivery_id = ?",
      [deliveryId],
    );
    const id = randomUUID();
    const queuedAt = nowIso();
    this.db.run(
      `INSERT INTO scan_runs (id, delivery_id, run_number, status, queued_at,
        files_total, files_inspected, findings_total, files_verified, files_partial,
        files_unsupported, files_failed, complete, limitations, rules_applied, error)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, '[]', '[]', NULL)`,
      [
        id,
        deliveryId,
        next?.next ?? 1,
        ScanLifecycle.Queued,
        queuedAt,
        filesTotal,
      ],
    );
    const run = this.getScanRun(id);
    if (!run) throw new Error("scan run insert did not persist");
    return toSummary(run);
  }

  /** Mark a run as actively scanning. */
  beginScanRun(runId: string): void {
    this.db.run(
      "UPDATE scan_runs SET status = ?, started_at = ? WHERE id = ?",
      [ScanLifecycle.Scanning, nowIso(), runId],
    );
  }

  /** Record one finished file and refresh the run's honest counters. */
  recordScanFile(runId: string, file: ScannedFile): void {
    this.db.run(
      `INSERT INTO scan_file_results (run_id, file_id, file_name, path, position,
        status, inspector_id, verified_format, coverage, checks, finding_count,
        limitations, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id, file_id) DO UPDATE SET
         file_name=excluded.file_name, path=excluded.path, position=excluded.position,
         status=excluded.status, inspector_id=excluded.inspector_id,
         verified_format=excluded.verified_format, coverage=excluded.coverage,
         checks=excluded.checks, finding_count=excluded.finding_count,
         limitations=excluded.limitations, error=excluded.error`,
      [
        runId,
        file.fileId,
        file.fileName,
        file.path,
        file.position,
        file.status,
        file.inspectorId,
        file.verifiedFormat,
        JSON.stringify(file.coverage),
        JSON.stringify(file.checks),
        file.findingCount,
        JSON.stringify(file.limitations),
        file.error,
      ],
    );
    this.recomputeScanRun(runId);
  }

  /** Settle a run. `complete` is computed from recorded files, never supplied. */
  finishScanRun(
    runId: string,
    status:
      | typeof ScanLifecycle.Completed
      | typeof ScanLifecycle.CompletedWithErrors
      | typeof ScanLifecycle.Failed,
    options: { error?: string | null; extraLimitations?: string[] } = {},
  ): ScanRunSummary {
    const run = this.getScanRun(runId);
    if (!run) throw new Error(`scan run ${runId} not found`);
    const limitations = [...run.limitations, ...(options.extraLimitations ?? [])];
    this.db.run(
      `UPDATE scan_runs SET status = ?, completed_at = ?, error = ?,
        limitations = ?, rules_applied = ?, files_total = ?,
        files_verified = ?, files_partial = ?, files_unsupported = ?,
        files_failed = ?, files_inspected = ?, findings_total = ?, complete = ?
       WHERE id = ?`,
      [
        status,
        nowIso(),
        options.error ?? null,
        JSON.stringify(uniqueStrings(limitations)),
        JSON.stringify(uniqueStrings(run.rulesApplied)),
        run.filesTotal,
        run.filesVerified,
        run.filesPartial,
        run.filesUnsupported,
        run.filesFailed,
        run.filesInspected,
        run.findingsTotal,
        status === ScanLifecycle.Completed ? 1 : 0,
        runId,
      ],
    );
    const finished = this.getScanRun(runId);
    if (!finished) throw new Error("scan run disappeared while finishing");
    return toSummary(finished);
  }

  /**
   * Persist one run's package analysis and fold its limitations/rules into the
   * run record. Idempotent per run: a second call replaces the record (a
   * rescan uses a new run id, so history is never rewritten).
   */
  recordPackageAnalysis(
    runId: string,
    analysis: {
      checks: readonly PackageCheckResult[];
      rulesApplied: readonly string[];
      limitations: readonly string[];
      complete: boolean;
      findingsTotal: number;
    },
  ): PackageAnalysis {
    const run = this.db.get<ScanRunRow>("SELECT * FROM scan_runs WHERE id = ?", [
      runId,
    ]);
    if (!run) throw new Error(`scan run ${runId} not found`);

    this.db.run(
      `INSERT INTO package_analysis (run_id, delivery_id, checks, rules_applied,
        limitations, complete, findings_total, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET
         checks=excluded.checks, rules_applied=excluded.rules_applied,
         limitations=excluded.limitations, complete=excluded.complete,
         findings_total=excluded.findings_total, recorded_at=excluded.recorded_at`,
      [
        runId,
        run.delivery_id,
        JSON.stringify(analysis.checks),
        JSON.stringify(analysis.rulesApplied),
        JSON.stringify(analysis.limitations),
        analysis.complete ? 1 : 0,
        analysis.findingsTotal,
        nowIso(),
      ],
    );

    // Recompute so package limitations and rules become part of the run record
    // immediately, using the same merge path every later recompute uses.
    this.recomputeScanRun(runId);

    const stored = this.getPackageAnalysis(runId);
    if (!stored) throw new Error("package analysis did not persist");
    return stored;
  }

  /** The run's package analysis, or null when none was recorded. */
  getPackageAnalysis(runId: string): PackageAnalysis | null {
    const row = this.db.get<PackageAnalysisRow>(
      "SELECT * FROM package_analysis WHERE run_id = ?",
      [runId],
    );
    return row ? rowToPackageAnalysis(row) : null;
  }

  /** Recompute the run counters and limitation set from its recorded files. */
  private recomputeScanRun(runId: string): void {
    const run = this.db.get<ScanRunRow>("SELECT * FROM scan_runs WHERE id = ?", [
      runId,
    ]);
    if (!run) return;

    const files = this.db.all<ScanFileRow>(
      "SELECT * FROM scan_file_results WHERE run_id = ?",
      [runId],
    );
    let verified = 0;
    let partial = 0;
    let unsupported = 0;
    let failed = 0;
    let inspected = 0;
    let findings = 0;
    const limitations: string[] = [];
    const rules = new Set<string>(JSON.parse(run.rules_applied) as string[]);

    for (const row of files) {
      inspected += 1;
      findings += row.finding_count;
      limitations.push(...(JSON.parse(row.limitations) as string[]));
      for (const check of JSON.parse(row.checks) as ScannedFile["checks"]) {
        for (const rule of check.findingRules) rules.add(rule);
      }
      if (row.status === ScanLifecycle.Completed) verified += 1;
      else if (row.status === ScanLifecycle.CompletedWithErrors) partial += 1;
      else if (row.status === ScanLifecycle.NotScanned) unsupported += 1;
      else failed += 1;
    }

    const complete =
      run.files_total > 0 && verified === run.files_total && inspected === run.files_total;

    // Package analysis contributes run-level limitations and rules. Merge it
    // here (not only at record time) so a later recompute never wipes it.
    const packageAnalysis = this.getPackageAnalysis(runId);
    if (packageAnalysis) {
      limitations.push(...packageAnalysis.limitations);
      for (const rule of packageAnalysis.rulesApplied) rules.add(rule);
    }

    this.db.run(
      `UPDATE scan_runs SET files_inspected = ?, findings_total = ?, files_verified = ?,
        files_partial = ?, files_unsupported = ?, files_failed = ?, complete = ?,
        limitations = ?, rules_applied = ? WHERE id = ?`,
      [
        inspected,
        findings,
        verified,
        partial,
        unsupported,
        failed,
        complete ? 1 : 0,
        JSON.stringify(uniqueStrings(limitations)),
        JSON.stringify([...rules]),
        runId,
      ],
    );
  }

  getScanRun(runId: string): ScanRun | null {
    const row = this.db.get<ScanRunRow>("SELECT * FROM scan_runs WHERE id = ?", [
      runId,
    ]);
    if (!row) return null;
    const files = this.db.all<ScanFileRow>(
      "SELECT * FROM scan_file_results WHERE run_id = ? ORDER BY position, rowid",
      [runId],
    );
    return { ...rowToScanSummary(row), files: files.map(rowToScannedFile), packageAnalysis: this.getPackageAnalysis(row.id) };
  }

  getLatestScanRun(deliveryId: string): ScanRun | null {
    const row = this.db.get<ScanRunRow>(
      "SELECT * FROM scan_runs WHERE delivery_id = ? ORDER BY run_number DESC LIMIT 1",
      [deliveryId],
    );
    return row ? this.getScanRun(row.id) : null;
  }

  /** Most recent run that has not settled, if any (used to refuse concurrent scans). */
  getActiveScanRun(deliveryId: string): ScanRunSummary | null {
    const row = this.db.get<ScanRunRow>(
      `SELECT * FROM scan_runs WHERE delivery_id = ? AND status IN (?, ?)
       ORDER BY run_number DESC LIMIT 1`,
      [deliveryId, ScanLifecycle.Queued, ScanLifecycle.Scanning],
    );
    return row ? rowToScanSummary(row) : null;
  }

  /** Run history, newest first. Summaries omit per-file results (use getScanRun). */
  listScanRuns(deliveryId: string, limit = 20): ScanRunSummary[] {
    const rows = this.db.all<ScanRunRow>(
      "SELECT * FROM scan_runs WHERE delivery_id = ? ORDER BY run_number DESC LIMIT ?",
      [deliveryId, Math.max(1, Math.min(limit, 200))],
    );
    return rows.map(rowToScanSummary);
  }

  /**
   * Legacy projection kept for existing callers. Creates a finished run so the
   * call is still honest about coverage (a ScanSummary carries none).
   */
  upsertScan(deliveryId: string, summary: ScanSummary): void {
    const run = this.createScanRun(deliveryId, summary.filesTotal);
    this.db.run(
      `UPDATE scan_runs SET started_at = ?, completed_at = ?, files_inspected = ?,
        findings_total = ?, limitations = ?, rules_applied = ?, status = ?, complete = 0
       WHERE id = ?`,
      [
        summary.startedAt,
        summary.completedAt,
        summary.filesInspected,
        summary.findingsTotal,
        JSON.stringify(summary.limitations),
        JSON.stringify(summary.rulesApplied),
        ScanLifecycle.CompletedWithErrors,
        run.id,
      ],
    );
  }

  /** Legacy projection: the latest run as the old ScanSummary shape. */
  getScan(deliveryId: string): ScanSummary | null {
    const run = this.getLatestScanRun(deliveryId);
    if (!run) return null;
    return {
      deliveryId: run.deliveryId,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      filesInspected: run.filesInspected,
      filesTotal: run.filesTotal,
      findingsTotal: run.findingsTotal,
      limitations: run.limitations,
      rulesApplied: run.rulesApplied,
    };
  }

  /* ----------------------- decision records ---------------------- */

  private fingerprintInputOf(deliveryId: string) {
    const files = this.listFiles(deliveryId).map((file) => ({
      id: file.id,
      sha256: file.sha256,
    }));
    const requirements = this.listRequirements(deliveryId).map((requirement) => ({
      id: requirement.id,
      label: requirement.label,
      required: requirement.required,
      matchedFileIds: requirement.matchedFileIds,
      confirmed: requirement.confirmed,
      status: requirement.status,
      waiver:
        requirement.status === "waived"
          ? {
              reason: requirement.waiverReason ?? "",
              actor: requirement.waiverActor ?? "",
              waivedAt: requirement.waivedAt ?? "",
            }
          : null,
    }));
    // Triage decisions are engine inputs too: re-deciding a finding (or
    // deciding a previously-undecided one) makes a recorded decision stale.
    // Only decisions for findings in the latest settled run participate —
    // the engine sees exactly the same set, so both fingerprints agree.
    const settled = this.getLatestSettledRun(deliveryId);
    let decisions: string[] = [];
    if (settled) {
      const effective = this.resolveFindingDecisions(deliveryId);
      decisions = this.listFindingsByRun(settled.id)
        .map((finding) => {
          const fingerprint = findingFingerprint(
            finding,
            this.findingSha256(deliveryId, finding.fileId),
          );
          const record = effective.get(fingerprint);
          return record
            ? `${record.fingerprint}|${record.kind}|${record.decidedAt}`
            : null;
        })
        .filter((entry): entry is string => entry !== null);
    }
    return { files, requirements, decisions };
  }

  /** Canonical fingerprint of the delivery content right now. */
  getDeliveryContentFingerprint(deliveryId: string): string {
    const { files, requirements, decisions } =
      this.fingerprintInputOf(deliveryId);
    return contentFingerprint(files, requirements, decisions);
  }

  /**
   * Append a release decision record. History is append-only: there is no
   * update or delete path, and every recorded evaluation is audited.
   */
  recordDecision(decision: ReleaseDecision): DecisionRecord {
    const record: DecisionRecord = {
      id: randomUUID(),
      deliveryId: decision.deliveryId,
      runId: decision.runId,
      runNumber: decision.runNumber,
      runStatus: decision.runStatus,
      status: decision.status,
      evaluatedAt: decision.evaluatedAt,
      policyVersion: decision.policyVersion,
      fingerprint: decision.fingerprint,
      reasons: decision.reasons,
      blockingConditions: decision.blockingConditions,
      reviewItems: decision.reviewItems,
      unverifiedAreas: decision.unverifiedAreas,
      requirementCompletion: decision.requirementCompletion,
      exceptions: decision.exceptions,
    };
    this.db.run(
      `INSERT INTO decision_records (id, delivery_id, run_id, run_number, run_status,
        status, evaluated_at, policy_version, fingerprint, reasons,
        blocking_conditions, review_items, unverified_areas,
        requirement_completion, exceptions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.deliveryId,
        record.runId,
        record.runNumber,
        record.runStatus,
        record.status,
        record.evaluatedAt,
        record.policyVersion,
        record.fingerprint,
        JSON.stringify(record.reasons),
        JSON.stringify(record.blockingConditions),
        JSON.stringify(record.reviewItems),
        JSON.stringify(record.unverifiedAreas),
        JSON.stringify(record.requirementCompletion),
        JSON.stringify(record.exceptions),
      ],
    );
    this.recordAudit(
      record.deliveryId,
      "release_decision_recorded",
      `status=${record.status} policy=${record.policyVersion} run=${record.runId ?? "none"}`,
      "system",
    );
    // Denormalized display cache for the workspace header. The historical
    // record above is the source of truth; this column exists so the UI can
    // show the release position without reading decision history, and any
    // later content change clears it via invalidateReleaseDecision.
    // NOT_EVALUATED leaves it null — no verdict was produced.
    const displayState =
      record.status === "ready"
        ? ReleaseState.Ready
        : record.status === "needs_review"
          ? ReleaseState.NeedsReview
          : record.status === "blocked"
            ? ReleaseState.Blocked
            : null;
    this.db.run(
      "UPDATE deliveries SET release_state = ?, updated_at = ? WHERE id = ?",
      [displayState, nowIso(), record.deliveryId],
    );
    return record;
  }

  /** Chronological decision history (oldest first). Immutable by construction. */
  listDecisionHistory(deliveryId: string): DecisionRecord[] {
    const rows = this.db.all<DecisionRecordRow>(
      "SELECT * FROM decision_records WHERE delivery_id = ? ORDER BY rowid",
      [deliveryId],
    );
    return rows.map(rowToDecisionRecord);
  }

  /** The most recent decision record, or null when none was ever recorded. */
  getLatestDecisionRecord(deliveryId: string): DecisionRecord | null {
    const row = this.db.get<DecisionRecordRow>(
      "SELECT * FROM decision_records WHERE delivery_id = ? ORDER BY rowid DESC LIMIT 1",
      [deliveryId],
    );
    return row ? rowToDecisionRecord(row) : null;
  }

  /**
   * Freshness of the latest decision against the delivery as it exists right
   * now. A stored READY decision is current only while BOTH hold:
   *   - the content fingerprint (files + requirements) still matches, and
   *   - the latest settled inspection run is the run the decision used.
   * A new settled scan invalidates the previous decision as current — fresh
   * inspection evidence requires a fresh evaluation.
   */
  getDecisionFreshness(deliveryId: string): DecisionFreshness {
    const currentFingerprint = this.getDeliveryContentFingerprint(deliveryId);
    const latest = this.getLatestDecisionRecord(deliveryId);
    const settled = this.getLatestSettledRun(deliveryId);
    const evidenceMatches = settled
      ? (latest?.runId ?? null) === settled.id
      : (latest?.runId ?? null) === null;
    return {
      latest,
      currentFingerprint,
      current:
        latest !== null &&
        latest.fingerprint === currentFingerprint &&
        evidenceMatches,
    };
  }

  /** Latest settled (terminal) inspection run: COMPLETED, COMPLETED_WITH_ERRORS or FAILED. */
  getLatestSettledRun(deliveryId: string): ScanRun | null {
    const row = this.db.get<ScanRunRow>(
      "SELECT * FROM scan_runs WHERE delivery_id = ? AND status IN ('COMPLETED','COMPLETED_WITH_ERRORS','FAILED') ORDER BY run_number DESC LIMIT 1",
      [deliveryId],
    );
    return row ? this.getScanRun(row.id) : null;
  }

  /**
   * Invalidate the delivery's release state when its content changes. The
   * historical decision record is never touched — it remains the decision
   * produced for the content that existed at evaluation time.
   */
  private invalidateReleaseDecision(deliveryId: string, reason: string): void {
    const row = this.db.get<{ release_state: string | null }>(
      "SELECT release_state FROM deliveries WHERE id = ?",
      [deliveryId],
    );
    if (row?.release_state == null) return;
    this.db.run(
      "UPDATE deliveries SET release_state = NULL, updated_at = ? WHERE id = ?",
      [nowIso(), deliveryId],
    );
    this.recordAudit(deliveryId, "release_decision_invalidated", reason, "system");
  }

  /* --------------------------- audit ---------------------------- */

  recordAudit(
    deliveryId: string,
    action: string,
    detail = "",
    actor = "user",
  ): void {
    this.db.run(
      `INSERT INTO audit_events (id, delivery_id, at, actor, action, detail)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [randomUUID(), deliveryId, nowIso(), actor, action, detail],
    );
  }

  listAudit(deliveryId: string): AuditEvent[] {
    const rows = this.db.all<{
      id: string;
      delivery_id: string;
      at: string;
      actor: string;
      action: string;
      detail: string;
    }>("SELECT * FROM audit_events WHERE delivery_id = ? ORDER BY rowid", [
      deliveryId,
    ]);
    return rows.map((r) => ({
      id: r.id,
      deliveryId: r.delivery_id,
      at: r.at,
      actor: r.actor,
      action: r.action,
      detail: r.detail,
    }));
  }
}
