import { randomUUID } from "node:crypto";
import type {
  CreateDeliveryFields,
  Delivery,
  Finding,
  FindingStatus,
  Requirement,
  RequirementInput,
  ScanRun,
  ScanRunSummary,
  ScanSummary,
  ScannedFile,
  StoredFile,
} from "@cast/shared";
import { DeliveryState, ReleaseState, ScanLifecycle } from "@cast/shared";
import { openSql, type SqlDb } from "./db.js";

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

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_delivery ON audit_events(delivery_id);
`;

/**
 * Copy pre-coverage scan rows (the M1 `scans` table, one row per delivery) into
 * `scan_runs`, then remove the legacy table.
 *
 * Legacy rows never recorded per-file coverage, so they are migrated as
 * COMPLETED_WITH_ERRORS with `complete = 0` and an explicit limitation. That is
 * honest: the scan finished, but nothing about its coverage is knowable now.
 */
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
    required: row.required === 1,
    matchedFileIds: JSON.parse(row.matched_file_ids) as string[],
    confirmed: row.confirmed === 1,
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

function toSummary(run: ScanRun): ScanRunSummary {
  const { files: _files, ...summary } = run;
  return summary;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

export class DeliveryRepository {
  private constructor(private db: SqlDb) {}

  static async open(path: string): Promise<DeliveryRepository> {
    const db = await openSql(path);
    db.exec(SCHEMA);
    migrateLegacyScans(db);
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

  deleteDelivery(id: string): boolean {
    const before = this.getDelivery(id);
    if (!before) return false;
    // FK cascade removes files/requirements/findings/scans/audit for this delivery.
    this.db.run("DELETE FROM deliveries WHERE id = ?", [id]);
    return true;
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
    this.db.run("DELETE FROM files WHERE id = ?", [fileId]);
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
    return out;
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
    patch: Partial<Pick<Requirement, "label" | "description" | "required" | "matchedFileIds" | "confirmed">>,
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
    this.db.run(
      `UPDATE requirements SET label=?, description=?, required=?, matched_file_ids=?,
        confirmed=? WHERE id=?`,
      [
        merged.label,
        merged.description,
        merged.required ? 1 : 0,
        JSON.stringify(merged.matchedFileIds),
        merged.confirmed ? 1 : 0,
        reqId,
      ],
    );
    return merged;
  }

  removeRequirement(reqId: string): void {
    this.db.run("DELETE FROM requirements WHERE id = ?", [reqId]);
  }

  clearRequirements(deliveryId: string): void {
    this.db.run("DELETE FROM requirements WHERE delivery_id = ?", [deliveryId]);
  }

  /* -------------------------- findings -------------------------- */

  /** Replace the full open-finding set for a delivery with a fresh scan's results. */
  replaceFindings(
    deliveryId: string,
    findings: Omit<Finding, "id" | "status">[],
  ): Finding[] {
    // A rescan clears previous open findings but keeps resolved/dismissed decisions so
    // the audit trail survives. Decision records are matched by rule+file later.
    this.clearOpenFindings(deliveryId);
    return this.appendFindings(deliveryId, findings);
  }

  /** Remove unresolved findings only; human decisions are preserved. */
  clearOpenFindings(deliveryId: string): void {
    this.db.run(
      "DELETE FROM findings WHERE delivery_id = ? AND status = 'open'",
      [deliveryId],
    );
  }

  /**
   * Append findings from a scan in progress. Used by the incremental scan so
   * partial results are visible before the run finishes.
   */
  appendFindings(
    deliveryId: string,
    findings: Omit<Finding, "id" | "status">[],
  ): Finding[] {
    const out: Finding[] = [];
    const ts = nowIso();
    for (const f of findings) {
      const id = randomUUID();
      this.db.run(
        `INSERT INTO findings (id, delivery_id, rule_id, file_id, file_name, category,
          severity, confidence, title, explanation, evidence, recommended_action,
          review_required, kind, status, limitation, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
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
        ],
      );
      out.push({
        ...f,
        id,
        status: "open",
      });
    }
    return out;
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
    return { ...rowToScanSummary(row), files: files.map(rowToScannedFile) };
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
