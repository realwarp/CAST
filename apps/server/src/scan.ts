import type {
  CheckResult,
  CoverageSummary,
  Delivery,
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
  extractText,
  inspectors as defaultInspectors,
  pickInspector,
  scanRestrictedTerms,
  type FileInspection,
  type Inspector,
} from "@cast/inspectors";
import {
  DEFAULT_PACKAGE_LIMITS,
  analyzePackage,
  type PackageExtractedFile,
} from "@cast/intelligence";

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

    const delivery = this.repo.getDelivery(deliveryId);

    // Restricted terms are a delivery-level configuration: fetch once per run.
    const restrictedTerms = delivery?.restrictedTerms ?? [];

    /**
     * Bounded extraction views for package analysis, collected while each
     * file's bytes are already in memory. Nothing is re-read from disk, and
     * the aggregate character budget is spent in upload order.
     */
    const extracted: PackageExtractedFile[] = [];
    const textBudget = { remaining: DEFAULT_PACKAGE_LIMITS.maxTextCharsTotal };

    try {
      // Findings are run-scoped and never deleted: a rescan records a fresh
      // set against the new run, and past findings stay in their run forever.
      // Triage decisions live in the append-only finding_decisions table and
      // carry forward across runs by content fingerprint.
      for (const [position, file] of files.entries()) {
        const bytes = await this.store
          .read(`${deliveryId}/${file.path}`)
          .catch(() => null);
        const outcome = await this.inspectFile(
          file,
          position,
          restrictedTerms,
          bytes,
        );
        this.repo.recordScanFile(runId, outcome.scanned);
        if (outcome.findings.length > 0) {
          this.repo.appendFindings(
            deliveryId,
            outcome.findings.map((f) => ({ ...f, limitation: f.limitation ?? null })),
            runId,
          );
        }
        extracted.push(await this.extractForPackage(file, bytes, textBudget));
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

      // Package analysis runs only after every individual inspection has
      // settled, and before the run itself settles. A run-level failure never
      // reaches this point, so a FAILED run never carries package analysis.
      const packageFailure = this.runPackageAnalysis(
        deliveryId,
        runId,
        delivery,
        extracted,
        complete,
      );
      if (packageFailure) extraLimitations.push(packageFailure);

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
    file: StoredFile,
    position: number,
    restrictedTerms: readonly string[],
    bytes: Buffer | null,
  ): Promise<FileOutcome> {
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

  /**
   * Bounded text extraction for package analysis, using bytes that were
   * already read for inspection. The character budget is spent in upload
   * order and every cap is recorded as a limitation on the file's view, so
   * package rules can never mistake "not analyzed" for "nothing there".
   */
  private async extractForPackage(
    file: StoredFile,
    bytes: Buffer | null,
    budget: { remaining: number },
  ): Promise<PackageExtractedFile> {
    if (!bytes) {
      return {
        fileId: file.id,
        extractable: false,
        segments: [],
        metadata: null,
        limitations: [
          "stored content could not be read, so package checks could not read this file",
        ],
      };
    }

    const cap = Math.min(
      DEFAULT_PACKAGE_LIMITS.maxTextCharsPerFile,
      budget.remaining,
    );
    if (cap <= 0) {
      return {
        fileId: file.id,
        extractable: false,
        segments: [],
        metadata: null,
        limitations: [
          "the aggregate package-analysis text budget was exhausted before this file was read",
        ],
      };
    }

    const extraction = await extractText(
      new Uint8Array(bytes),
      { extension: file.extension },
      { maxTextChars: cap },
    );
    const used = extraction.segments.reduce(
      (total, segment) => total + segment.text.length,
      0,
    );
    budget.remaining = Math.max(0, budget.remaining - used);

    return {
      fileId: file.id,
      extractable: extraction.extractable,
      segments: extraction.segments,
      metadata: extraction.metadata,
      limitations: extraction.limitations,
    };
  }

  /**
   * Run package intelligence over the settled package and persist it against
   * the run. Returns a human-readable failure message when the analysis could
   * not run at all (never a silent skip); a rule-level failure is already
   * carried inside the analysis as a FAILED check.
   */
  private runPackageAnalysis(
    deliveryId: string,
    runId: string,
    delivery: Delivery | null,
    extracted: readonly PackageExtractedFile[],
    individualComplete: boolean,
  ): string | null {
    const files = this.repo.listFiles(deliveryId);
    const requirements = this.repo.listRequirements(deliveryId);

    try {
      const analysis = analyzePackage({
        runId,
        delivery: {
          id: deliveryId,
          name: delivery?.name ?? "",
          recipient: delivery?.recipient ?? "",
          brief: delivery?.brief ?? "",
        },
        requirements: requirements.map((requirement) => ({
          id: requirement.id,
          label: requirement.label,
          description: requirement.description,
          required: requirement.required,
          matchedFileIds: requirement.matchedFileIds,
          confirmed: requirement.confirmed,
          status: requirement.status,
        })),
        // Every file is included: rejected duplicates are real evidence for
        // the duplicate rule even though they are never inspected.
        files: files.map((file, position) => ({
          id: file.id,
          name: file.name,
          path: file.path,
          extension: file.extension,
          format: file.format,
          size: file.size,
          sha256: file.sha256,
          status: file.status,
          position,
        })),
        extracted: [...extracted],
      });

      const limitations = [...analysis.limitations];
      if (!individualComplete) {
        limitations.push(
          "Package analysis ran over a delivery where not every file could be fully inspected; a package-level check may be missing evidence it would otherwise have seen.",
        );
      }

      // Package findings are ordinary run-bound findings with fileId null, so
      // triage and release policy treat them exactly like file findings.
      if (analysis.findings.length > 0) {
        this.repo.appendFindings(
          deliveryId,
          analysis.findings.map((finding) => ({
            ...finding,
            limitation: finding.limitation ?? null,
          })),
          runId,
        );
      }

      const stored = this.repo.recordPackageAnalysis(runId, {
        checks: analysis.checks,
        rulesApplied: analysis.rulesApplied,
        limitations,
        complete: analysis.complete,
        findingsTotal: analysis.findings.length,
      });

      const gaps = stored.checks.filter(
        (check) =>
          check.status !== CheckStatus.Passed &&
          check.status !== CheckStatus.Findings,
      ).length;
      this.repo.recordAudit(
        deliveryId,
        "package_analysis_recorded",
        `${stored.findingsTotal} package finding(s), ${gaps} check(s) without a definite result, ${stored.complete ? "complete" : "incomplete"}`,
        "engine",
      );
      return null;
    } catch (err) {
      const message = errorMessage(err);
      this.repo.recordAudit(
        deliveryId,
        "package_analysis_failed",
        message,
        "engine",
      );
      return `Package analysis could not be completed (${message}); no package-level checks ran for this scan.`;
    }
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
