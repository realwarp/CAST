import type { CheckStatus, Finding, ScanRun, ScanRunSummary, ScannedFile, ScanLifecycle } from "@cast/shared";
import { Severity } from "@cast/shared";
import { CheckStatusChip, EmptyState, ScanStateChip } from "../components/ui";
import { formatTimestamp } from "../format";

/**
 * Delivery inspection panel (Phase 2, Checkpoint D).
 *
 * Everything shown here comes from the deterministic engine's persisted run:
 * real lifecycle state, per-file check statuses, and the coverage gaps the
 * engine recorded. Nothing is inferred, padded, or pre-computed on the client.
 */

const SEVERITY_CLS: Record<string, string> = {
  [Severity.Critical]: "chip chip-blocked",
  [Severity.High]: "chip chip-blocked",
  [Severity.Medium]: "chip chip-review",
  [Severity.Low]: "chip chip-info",
  [Severity.Informational]: "chip",
};

function isTerminal(status: ScanLifecycle): boolean {
  return (
    status === "COMPLETED" ||
    status === "COMPLETED_WITH_ERRORS" ||
    status === "FAILED"
  );
}

/** Count of one check status across a file's checks. */
function count(checks: readonly { status: CheckStatus }[], status: CheckStatus): number {
  return checks.filter((check) => check.status === status).length;
}

export function InspectionPanel({
  scanStatus,
  scan,
  scanHistory,
  scanError,
  onScan,
  onScanDisabledReason,
  scanning,
}: {
  scanStatus: ScanLifecycle;
  scan: ScanRun | null;
  scanHistory: ScanRunSummary[];
  scanError: Error | null;
  onScan: () => void;
  onScanDisabledReason: string | null;
  scanning: boolean;
}) {
  const active = scanStatus === "QUEUED" || scanStatus === "SCANNING";
  const settled = scan !== null && isTerminal(scanStatus);

  return (
    <section className="panel">
      <header className="panel-header">
        <h2 className="panel-title">Inspection</h2>
        <div className="flex items-center gap-2">
          <ScanStateChip status={scanStatus} />
          <button
            type="button"
            className="btn btn-primary"
            onClick={onScan}
            disabled={scanning || onScanDisabledReason !== null}
            title={onScanDisabledReason ?? undefined}
          >
            {scanning ? "Scanning…" : scan === null ? "Inspect delivery" : "Inspect again"}
          </button>
        </div>
      </header>

      <div className="panel-body flex flex-col gap-4">
        {scanError ? <div className="error-note" role="alert">{scanError.message}</div> : null}
        {onScanDisabledReason !== null && !scanning ? (
          <p className="hint">{onScanDisabledReason}</p>
        ) : null}

        {scan === null ? (
          <EmptyState title="No inspection yet">
            CAST has not run an inspection on this delivery. Inspections read the
            stored files with deterministic parsers and record, per file, exactly
            which checks ran and what they found.
          </EmptyState>
        ) : (
          <>
            {/* ---- lifecycle + honest top-line counts ---- */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-2">
              <span className="mono text-ink-3">
                run #{scan.number} · queued {formatTimestamp(scan.queuedAt)}
                {scan.startedAt ? ` · started ${formatTimestamp(scan.startedAt)}` : ""}
                {scan.completedAt ? ` · finished ${formatTimestamp(scan.completedAt)}` : ""}
              </span>
              <span>
                {scan.filesInspected} / {scan.filesTotal} file{scan.filesTotal === 1 ? "" : "s"} inspected
              </span>
              <span>
                {scan.findingsTotal} finding{scan.findingsTotal === 1 ? "" : "s"}
              </span>
            </div>

            {active ? (
              <div role="status" className="hint">
                Inspection in progress — the counts above reflect only files whose
                inspection has finished.
              </div>
            ) : null}

            {/* ---- coverage verdict ---- */}
            {settled ? (
              <CoverageVerdict run={scan} />
            ) : null}

            {scan.error ? (
              <div className="error-note" role="alert">
                {scan.error}
              </div>
            ) : null}

            {/* ---- per-file results ---- */}
            {scan.files.length > 0 ? (
              <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col">Inspector</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">Checks</th>
                    <th scope="col">Findings</th>
                  </tr>
                </thead>
                <tbody>
                  {scan.files.map((file) => (
                    <FileRow key={file.fileId} file={file} />
                  ))}
                </tbody>
              </table>
              </div>
            ) : null}

            {/* ---- limitations the engine disclosed ---- */}
            {scan.limitations.length > 0 ? (
              <div>
                <p className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                  Limitations recorded by the engine
                </p>
                <ul className="mt-1.5 flex flex-col gap-1 text-sm text-ink-2">
                  {scan.limitations.map((limitation) => (
                    <li key={limitation}>· {limitation}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}

        {/* ---- run history ---- */}
        {scanHistory.length > 1 ? (
          <div className="border-t border-line pt-3">
            <p className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
              Run history
            </p>
            <ul className="mt-1.5 flex flex-col gap-1 text-sm text-ink-2">
              {scanHistory.map((run) => (
                <li key={run.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="mono text-ink-3">#{run.number}</span>
                  <ScanStateChip status={run.status} />
                  <span className="mono text-ink-3">{formatTimestamp(run.queuedAt)}</span>
                  <span>
                    {run.filesInspected}/{run.filesTotal} files · {run.findingsTotal} findings
                  </span>
                  {run.complete ? (
                    <span className="chip chip-ready">complete coverage</span>
                  ) : (
                    <span className="chip chip-review">incomplete coverage</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** The three-tier release question: fully verified, gaps, unverified content. */
function CoverageVerdict({ run }: { run: ScanRun }) {
  if (run.complete) {
    return (
      <div className="rounded border border-ready/40 bg-ready/10 px-3 py-2 text-sm text-ink">
        Every file was inspected to completion — {run.filesVerified} of{" "}
        {run.filesTotal}, no unverified security-relevant content.
      </div>
    );
  }
  if (run.unverifiedSecurityFiles > 0) {
    return (
      <div className="rounded border border-blocked/40 bg-blocked/10 px-3 py-2 text-sm text-ink">
        {run.unverifiedSecurityFiles} of {run.filesTotal} file
        {run.filesTotal === 1 ? "" : "s"} could not be fully verified. This is not
        a clean inspection:{" "}
        {run.filesPartial > 0 ? `${run.filesPartial} inspected with gaps · ` : ""}
        {run.filesUnsupported > 0 ? `${run.filesUnsupported} not claimable by any inspector · ` : ""}
        {run.filesFailed > 0 ? `${run.filesFailed} inspection error(s)` : ""}
      </div>
    );
  }
  return (
    <div className="rounded border border-review/40 bg-review/10 px-3 py-2 text-sm text-ink">
      Inspection finished but coverage is incomplete — there is no fully verified
      result for this delivery yet.
    </div>
  );
}

function FileRow({ file }: { file: ScannedFile }) {
  const passed = count(file.checks, "PASSED");
  const findings = count(file.checks, "FINDINGS");
  const unsupported = count(file.checks, "UNSUPPORTED");
  const skipped = count(file.checks, "SKIPPED");
  const failed = count(file.checks, "FAILED");
  const declared = file.coverage.declared;

  return (
    <>
      <tr>
        <td>
          <p className="font-530 text-ink">{file.fileName}</p>
          {file.path !== file.fileName ? (
            <p className="mono text-ink-3">{file.path}</p>
          ) : null}
          {file.error ? <p className="mt-0.5 text-xs text-blocked">{file.error}</p> : null}
        </td>
        <td className="mono text-ink-2">
          {file.inspectorId ?? "—"}
          {file.verifiedFormat ? <span className="text-ink-3"> · {file.verifiedFormat}</span> : null}
        </td>
        <td>
          <ScanStateChip status={file.status} />
          <p className="mt-1 text-xs text-ink-3">
            {file.coverage.complete
              ? `${declared}/${declared} checks verified`
              : `${file.coverage.unverified.length} unverified of ${declared} declared`}
          </p>
        </td>
        <td>
          {declared === 0 ? (
            <span className="mono text-ink-3">no checks declared</span>
          ) : (
            <span className="mono text-ink-2">
              {passed} passed · {findings} findings
              {unsupported ? ` · ${unsupported} unsupported` : ""}
              {skipped ? ` · ${skipped} skipped` : ""}
              {failed ? ` · ${failed} failed` : ""}
            </span>
          )}
          {/* Per-check detail: every declared capability with its own status. */}
          {file.checks.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-0.5">
              {file.checks.map((check) => (
                <li key={check.capability} className="flex flex-wrap items-center gap-2 text-xs">
                  <CheckStatusChip status={check.status} />
                  <span className="mono text-ink-3">{check.capability}</span>
                  {check.detail ? <span className="text-ink-3">{check.detail}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </td>
        <td className="mono text-ink-2">
          {file.findingCount > 0 ? `${file.findingCount}` : "—"}
        </td>
      </tr>
      {file.limitations.length > 0 ? (
        <tr>
          <td colSpan={5} className="text-xs text-ink-3">
            {file.limitations.map((limitation) => (
              <p key={limitation}>limitation: {limitation}</p>
            ))}
          </td>
        </tr>
      ) : null}
    </>
  );
}

/* ------------------------------ findings ------------------------------ */

export function FindingsPanel({ findings }: { findings: Finding[] }) {
  const open = findings.filter((f) => f.status === "open");
  const decided = findings.filter((f) => f.status !== "open");

  return (
    <section className="panel">
      <header className="panel-header">
        <h2 className="panel-title">Findings</h2>
        <span className="mono text-ink-3">
          {open.length} open · {decided.length} decided
        </span>
      </header>
      <div className="panel-body">
        {findings.length === 0 ? (
          <EmptyState title="No findings recorded">
            Findings appear here when a deterministic inspection of a delivered
            file produces one — each with its evidence read from the file itself.
            Zero findings only ever means nothing was found by the checks that
            actually ran.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-4">
            {[...open, ...decided].map((finding) => (
              <li
                key={finding.id}
                className="flex flex-col gap-1 border-b border-line pb-4 last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={SEVERITY_CLS[finding.severity] ?? "chip"}>
                    {finding.severity}
                  </span>
                  <span className="mono text-xs text-ink-3">{finding.ruleId}</span>
                  {finding.status !== "open" ? (
                    <span className="chip">{finding.status}</span>
                  ) : null}
                  {finding.reviewRequired ? (
                    <span className="chip chip-info">needs review</span>
                  ) : null}
                  <span className="text-xs text-ink-3">{finding.fileName ?? "delivery"}</span>
                </div>
                <p className="text-sm font-560 text-ink">{finding.title}</p>
                <p className="max-w-[85ch] text-sm leading-relaxed text-ink-2">
                  {finding.explanation}
                </p>
                {finding.evidence.length > 0 ? (
                  <ul className="mt-0.5 flex flex-col gap-0.5">
                    {finding.evidence.map((evidence, index) => (
                      <li key={`${evidence.locator ?? ""}-${index}`} className="text-xs text-ink-3">
                        <span className="mono">{evidence.source}</span>
                        {evidence.locator ? <> · {evidence.locator}</> : null}
                        {evidence.excerpt ? (
                          <>: <span className="mono text-ink-2">{evidence.excerpt}</span></>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {finding.limitation ? (
                  <p className="text-xs italic text-ink-3">
                    limitation: {finding.limitation}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
