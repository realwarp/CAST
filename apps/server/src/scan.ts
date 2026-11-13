import type {
  CheckResult,
  CoverageSummary,
  FindingInput,
  ScanLifecycle,
  ScanRun,
  ScanRunSummary,
  ScannedFile,
  StoredFile,
} from "@cast/shared";
import { CheckStatus, FileStatus, ScanLifecycle as Lifecycle } from "@cast/shared";
import type { DeliveryRepository, FileStore } from "@cast/core";
import {
  BufferFile,
  computeCoverage,
  inspectors as defaultInspectors,
  pickInspector,
  scanRestrictedTerms,
  type FileInspection,
  type Inspector,
} from "@cast/inspectors";

/**
 * Deterministic delivery scan engine.
 *
 * The lifecycle is persisted, not simulated:
 *
 *   QUEUED -> SCANNING -> COMPLETED | COMPLETED_WITH_ERRORS | FAILED
 *
 * Every finished file is written to the run before the next one starts, and the
 * run counters are recomputed from those records. A poller therefore sees real
 * progress rather than a number that was only known at the end.
 *
 * `complete` is never assumed. It is true only when the delivery had files and
 * every one of them verified every declared capability. A file no inspector
 * claims is recorded as NOT_SCANNED, never as clean.
 */

export interface ScanServiceOptions {
  /** Inspector registry; injectable so tests can exercise failure paths. */
  inspectors?: readonly Inspector[];
}

interface FileOutcome {
  scanned: ScannedFile;
  findings: FindingInput[];
}

export class ScanService {
  private readonly inspectors: readonly Inspector[];

  constructor(
    private readonly repo: DeliveryRepository,
    private readonly store: FileStore,
    options: ScanServiceOptions = {},
  ) {
    this.inspectors = options.inspectors ?? defaultInspectors;
  }

  /** Files that belong in a scan: stored, not rejected duplicates. */
  scannableFiles(deliveryId: string): StoredFile[] {
    return this.repo
      .listFiles(deliveryId)
      .filter((file) => file.status !== FileStatus.Rejected);
  }

  /** Lifecycle of the delivery's latest run, or NOT_SCANNED. */
  status(deliveryId: string): ScanLifecycle {
    return this.repo.getScanStatus(deliveryId);
  }

  /**
   * Create a QUEUED run and start it in the background. Returns immediately so
   * the API can answer 202 and the UI can poll honest progress.
   */
  start(deliveryId: string): ScanRunSummary {
    const files = this.scannableFiles(deliveryId);
    const run = this.repo.createScanRun(deliveryId, files.length);
    this.repo.recordAudit(
      deliveryId,
      "scan_queued",
      `${files.length} file(s) queued`,
      "engine",
    );
    // The promise always resolves: execute() records its own failure.
    void this.execute(deliveryId, run.id, files);
    return run;
  }

  /**
   * Run a queued scan to completion. Exposed so tests can await determinism.
   * Never throws for file-level or run-level problems; those become statuses.
   */
  async execute(
    deliveryId: string,
    runId: string,
    files: readonly StoredFile[],
  ): Promise<ScanRun> {
    this.repo.beginScanRun(runId);
    this.repo.recordAudit(deliveryId, "scan_started", `${files.length} file(s)`, "engine");

    const rejected = this.repo
      .listFiles(deliveryId)
      .filter((file) => file.status === FileStatus.Rejected).length;

    // Restricted terms are a delivery-level configuration: fetch once per run.
    const restrictedTerms =
      this.repo.getDelivery(deliveryId)?.restrictedTerms ?? [];

    try {
      // Findings are run-scoped and never deleted: a rescan records a fresh
      // set against the new run, and past findings stay in their run forever.
      // Triage decisions live in the append-only finding_decisions table and
      // carry forward across runs by content fingerprint.
      for (const [position, file] of files.entries()) {
        const outcome = await this.inspectFile(
          deliveryId,
          file,
          position,
          restrictedTerms,
        );
        this.repo.recordScanFile(runId, outcome.scanned);
        if (outcome.findings.length > 0) {
          this.repo.appendFindings(
            deliveryId,
            outcome.findings.map((f) => ({ ...f, limitation: f.limitation ?? null })),
            runId,
          );
        }
      }

      const run = this.repo.getScanRun(runId);
      if (!run) throw new Error(`scan run ${runId} not found after inspection`);

      const complete =
        run.filesTotal > 0 &&
        run.filesInspected === run.filesTotal &&
        run.filesVerified === run.filesTotal;

      const extraLimitations: string[] = [];
      if (rejected > 0) {
        extraLimitations.push(
          `${rejected} duplicate file(s) were excluded from inspection because their content is already stored in this delivery.`,
        );
      }
      if (run.filesTotal === 0) {
        extraLimitations.push("The delivery contained no files to inspect.");
      }

      const finished = this.repo.finishScanRun(
        runId,
        complete ? Lifecycle.Completed : Lifecycle.CompletedWithErrors,
        { extraLimitations },
      );
      this.repo.recordAudit(
        deliveryId,
        complete ? "scan_completed" : "scan_completed_incomplete",
        `${finished.filesInspected}/${finished.filesTotal} file(s), ${finished.findingsTotal} finding(s)`,
        "engine",
      );
      return this.requireRun(runId);
    } catch (err) {
      const message = errorMessage(err);
      this.repo.finishScanRun(runId, Lifecycle.Failed, { error: message });
      this.repo.recordAudit(deliveryId, "scan_failed", message, "engine");
      return this.requireRun(runId);
    }
  }

  /* ------------------------------------------------------------------ */

  private async inspectFile(
    deliveryId: string,
    file: StoredFile,
    position: number,
    restrictedTerms: readonly string[],
  ): Promise<FileOutcome> {
    const bytes = await this.store.read(`${deliveryId}/${file.path}`).catch(() => null);
    if (!bytes) {
      return {
        scanned: terminal(file, position, {
          status: Lifecycle.Failed,
          limitation: "stored content could not be read",
          error: "stored content could not be read",
        }),
        findings: [],
      };
    }

    // Restricted-term check runs on real bytes, independent of which inspector
    // (if any) claims the file. It never throws; coverage gaps come back as
    // limitation findings, never as silence.
    const restricted =
      restrictedTerms.length > 0
        ? await scanRestrictedTerms(
            new Uint8Array(bytes),
            {
              fileId: file.id,
              fileName: file.name,
              extension: file.extension ?? "",
            },
            restrictedTerms,
          )
        : { findings: [] as FindingInput[], limitations: [] as string[] };

    /** Merge restricted-term results into any outcome with readable bytes. */
    const withRestricted = (outcome: FileOutcome): FileOutcome => ({
      scanned: {
        ...outcome.scanned,
        limitations: [...outcome.scanned.limitations, ...restricted.limitations],
        findingCount: outcome.scanned.findingCount + restricted.findings.length,
      },
      findings: [...outcome.findings, ...restricted.findings],
    });

    const inspectable = new BufferFile(
      {
        fileId: file.id,
        fileName: file.name,
        extension: file.extension,
        size: bytes.byteLength,
      },
      new Uint8Array(bytes),
    );

    let inspector: Inspector | null;
    try {
      inspector = await pickInspector(this.inspectors, inspectable);
    } catch (err) {
      return withRestricted({
        scanned: failedFile(file, position, null, errorMessage(err)),
        findings: [],
      });
    }

    if (!inspector) {
      return withRestricted({
        scanned: {
          fileId: file.id,
          fileName: file.name,
          path: file.path,
          position,
          status: Lifecycle.NotScanned,
          inspectorId: null,
          verifiedFormat: null,
          coverage: emptyCoverage(),
          checks: [],
          findingCount: 0,
          limitations: [
            `No inspector claims this file type (format ${file.format ?? "unknown"}, extension ${file.extension ?? "none"}).`,
          ],
          error: null,
        },
        findings: [],
      });
    }

    let inspection: FileInspection;
    try {
      inspection = await inspector.inspect(inspectable);
    } catch (err) {
      return withRestricted({
        scanned: failedFile(file, position, inspector, errorMessage(err)),
        findings: [],
      });
    }

    return withRestricted({
      scanned: {
        fileId: file.id,
        fileName: file.name,
        path: file.path,
        position,
        status: inspection.coverage.complete
          ? Lifecycle.Completed
          : Lifecycle.CompletedWithErrors,
        inspectorId: inspection.inspectorId,
        verifiedFormat: inspection.verifiedFormat,
        coverage: inspection.coverage,
        checks: inspection.checks,
        findingCount: inspection.findings.length,
        limitations: inspection.limitations,
        error: null,
      },
      findings: inspection.findings,
    });
  }

  private requireRun(runId: string): ScanRun {
    const run = this.repo.getScanRun(runId);
    if (!run) throw new Error(`scan run ${runId} disappeared`);
    return run;
  }
}

/** A file whose inspection could not complete one or more steps. */
function failedFile(
  file: StoredFile,
  position: number,
  inspector: Inspector | null,
  message: string,
): ScannedFile {
  const detail = `inspection failed: ${message}`.slice(0, 300);
  const checks: CheckResult[] = (inspector?.capabilities ?? []).map((capability) => ({
    capability: capability.id,
    status: CheckStatus.Failed,
    detail,
    findingRules: [],
  }));
  return {
    fileId: file.id,
    fileName: file.name,
    path: file.path,
    position,
    status: Lifecycle.Failed,
    inspectorId: inspector?.id ?? null,
    verifiedFormat: null,
    coverage:
      inspector && checks.length > 0
        ? computeCoverage(inspector.capabilities, checks)
        : emptyCoverage(),
    checks,
    findingCount: 0,
    limitations: [detail],
    error: message.slice(0, 300),
  };
}

function terminal(
  file: StoredFile,
  position: number,
  outcome: { status: ScanLifecycle; limitation: string; error: string },
): ScannedFile {
  return {
    fileId: file.id,
    fileName: file.name,
    path: file.path,
    position,
    status: outcome.status,
    inspectorId: null,
    verifiedFormat: null,
    coverage: emptyCoverage(),
    checks: [],
    findingCount: 0,
    limitations: [outcome.limitation],
    error: outcome.error,
  };
}

function emptyCoverage(): CoverageSummary {
  return {
    declared: 0,
    counts: {
      [CheckStatus.Passed]: 0,
      [CheckStatus.Findings]: 0,
      [CheckStatus.Unsupported]: 0,
      [CheckStatus.Skipped]: 0,
      [CheckStatus.Failed]: 0,
    },
    unverified: [],
    complete: false,
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 300);
  return String(err).slice(0, 300);
}
