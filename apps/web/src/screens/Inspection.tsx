import type { CheckStatus, Finding, FindingDecisionRecord, ScanRun, ScanRunSummary, ScannedFile, ScanLifecycle } from "@cast/shared";
import { Severity } from "@cast/shared";
import { useRef, useState } from "react";
import { api } from "../api";
import { useAsync } from "../hooks";
import { CheckStatusChip, EmptyState, ErrorNote, ScanStateChip } from "../components/ui";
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
        <ErrorNote error={scanError ?? null} onRetry={onScan} />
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
                {scan.findingsTotal} per-file finding{scan.findingsTotal === 1 ? "" : "s"}
                <span className="text-ink-3"> (package findings are counted separately below)</span>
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
                    {run.filesInspected}/{run.filesTotal} files · {run.findingsTotal} per-file findings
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
        {[
          run.filesPartial > 0 ? `${run.filesPartial} inspected with gaps` : "",
          run.filesUnsupported > 0 ? `${run.filesUnsupported} not claimable by any inspector` : "",
          run.filesFailed > 0 ? `${run.filesFailed} inspection error(s)` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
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
              {unsupported ? ` · ${unsupported} not run` : ""}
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

const TRIAGE_META: Record<
  FindingDecisionRecord["kind"],
  { label: string; chip: string; confirm: string; cls: string }
> = {
  resolved: {
    label: "Resolved",
    chip: "chip chip-ready",
    confirm: "Record resolution",
    cls: "btn btn-primary",
  },
  dismissed: {
    label: "Dismissed",
    chip: "chip",
    confirm: "Record dismissal",
    cls: "btn btn-secondary",
  },
  accepted_risk: {
    label: "Accepted risk",
    chip: "chip chip-review",
    confirm: "Record acceptance",
    cls: "btn btn-danger",
  },
};

export function FindingsPanel({
  deliveryId,
  findings,
  onChanged,
}: {
  deliveryId: string;
  findings: Finding[];
  /** Called after a triage decision is recorded so the workspace refreshes. */
  onChanged: () => void;
}) {
  const [tick, setTick] = useState(0);
  const { data: decisions } = useAsync<FindingDecisionRecord[]>(
    () => api.listFindingDecisions(deliveryId),
    [deliveryId, tick],
  );
  const triaged = new Set((decisions ?? []).map((decision) => decision.findingId))
    .size;

  const recordDecision = async (decision: FindingDecisionRecord) => {
    setTick((t) => t + 1);
    onChanged();
    return decision;
  };

  return (
    <section className="panel">
      <header className="panel-header">
        <h2 className="panel-title">Findings</h2>
        <span className="mono text-ink-3">
          {findings.length} {findings.length === 1 ? "finding" : "findings"} ·{" "}
          {triaged} triaged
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
          <>
            <p className="hint mb-4">
              Triage records your decision next to the finding — it never edits the
              finding itself, which stays in its inspection run forever. Dismissing a
              hard-blocking finding never clears its policy condition; the release
              policy decides what may be waived.
            </p>
            <ul className="flex flex-col gap-4">
              {findings.map((finding) => (
                <FindingRow
                  key={finding.id}
                  deliveryId={deliveryId}
                  finding={finding}
                  decisions={(decisions ?? []).filter(
                    (decision) => decision.findingId === finding.id,
                  )}
                  onRecorded={recordDecision}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * One finding with its evidence and inline triage. Shared by the file findings
 * panel and the package-intelligence section: a package finding is an ordinary
 * finding (`fileId: null`), so it must be triaged the same way.
 *
 * `evidenceLayout="columns"` renders each evidence entry as its own card in a
 * two-column grid, which is how package findings show what two (or more) files
 * each said. The default keeps the compact list used for per-file findings.
 */
export function FindingRow({
  deliveryId,
  finding,
  decisions,
  onRecorded,
  evidenceLayout = "list",
}: {
  deliveryId: string;
  finding: Finding;
  decisions: FindingDecisionRecord[];
  onRecorded: (decision: FindingDecisionRecord) => Promise<unknown>;
  evidenceLayout?: "list" | "columns";
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<FindingDecisionRecord["kind"] | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const toggleRef = useRef<HTMLButtonElement>(null);
  const latestDecision =
    decisions.length > 0
      ? [...decisions].sort((a, b) => a.decidedAt.localeCompare(b.decidedAt))[decisions.length - 1]
      : null;

  const start = (next: FindingDecisionRecord["kind"]) => {
    setError(null);
    setKind(next);
    setReason("");
  };

  const submit = async () => {
    if (!kind) return;
    setBusy(true);
    setError(null);
    try {
      const decision = await api.recordFindingDecision(finding.id, {
        deliveryId,
        kind,
        reason: reason.trim(),
      });
      await onRecorded(decision);
      setKind(null);
      setReason("");
      // Keep the subpanel open: the operator sees the decision land in the log.
      // The form that held focus is gone, so return focus to this row's toggle
      // and announce the result for screen readers.
      setAnnouncement(
        `${TRIAGE_META[decision.kind]?.label ?? decision.kind} decision recorded for ${finding.ruleId}.`,
      );
      toggleRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      id={`finding-${finding.id}`}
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
        {latestDecision ? (
          <span
            className={TRIAGE_META[latestDecision.kind]?.chip ?? "chip"}
            title={`Latest triage: ${latestDecision.reason}`}
          >
            Decided: {TRIAGE_META[latestDecision.kind]?.label ?? latestDecision.kind}
          </span>
        ) : null}
        <span className="text-xs text-ink-3">{finding.fileName ?? "delivery"}</span>
        <span role="status" className="sr-only">
          {announcement}
        </span>
        <button
          ref={toggleRef}
          type="button"
          aria-label={`${open ? "Close" : "Triage…"} ${finding.ruleId}, ${finding.fileName ?? "delivery"}`}
          className="btn btn-ghost ml-auto"
          onClick={() => {
            setOpen((value) => !value);
            setKind(null);
            setError(null);
          }}
          aria-expanded={open}
        >
          {open ? "Close" : "Triage…"}
        </button>
      </div>
      <p className="text-sm font-560 text-ink">{finding.title}</p>
      {latestDecision ? (
        <p className="max-w-[85ch] border-l-2 border-accent pl-2 text-xs leading-relaxed text-ink-2 [overflow-wrap:anywhere]">
          <span className="font-560 text-ink">
            {TRIAGE_META[latestDecision.kind]?.label ?? latestDecision.kind}
          </span>{" "}
          by {latestDecision.actor} · {formatTimestamp(latestDecision.decidedAt)}: “
          {latestDecision.reason}” Use Triage to see the log or change it. Re-evaluate the
          delivery to apply it.
        </p>
      ) : null}
      <p className="max-w-[85ch] text-sm leading-relaxed text-ink-2 [overflow-wrap:anywhere]">
        {finding.explanation}
      </p>
      {finding.evidence.length > 0 && evidenceLayout === "columns" ? (
        <div
          className="mt-2 grid gap-2 sm:grid-cols-2"
          data-testid="finding-evidence-grid"
        >
          {finding.evidence.map((evidence, index) => (
            <div
              key={`${evidence.locator ?? ""}-${index}`}
              className="rounded border border-line px-3 py-2"
              data-testid="finding-evidence-card"
            >
              <p className="mono text-xs text-ink-3" data-testid="evidence-source">
                {evidence.source}
              </p>
              {evidence.locator ? (
                <p className="mono text-xs text-ink-3 [overflow-wrap:anywhere]" data-testid="evidence-locator">
                  {evidence.locator}
                </p>
              ) : null}
              {evidence.excerpt ? (
                <p
                  className="mono mt-1 text-xs leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]"
                  data-testid="evidence-excerpt"
                >
                  {evidence.excerpt}
                </p>
              ) : (
                <p className="mt-1 text-xs italic text-ink-3">no excerpt recorded</p>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {finding.evidence.length > 0 && evidenceLayout === "list" ? (
        <ul className="mt-0.5 flex flex-col gap-0.5">
          {finding.evidence.map((evidence, index) => (
            <li key={`${evidence.locator ?? ""}-${index}`} className="text-xs text-ink-3 [overflow-wrap:anywhere]">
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

      {open ? (
        <div className="subpanel">
          <ErrorNote error={error} />
          {decisions.length > 0 ? (
            <ol className="mb-3 flex flex-col gap-1.5">
              {decisions.map((decision) => (
                <li
                  key={decision.id}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-relaxed text-ink-2"
                >
                  <span className={TRIAGE_META[decision.kind]?.chip ?? "chip"}>
                    {TRIAGE_META[decision.kind]?.label ?? decision.kind}
                  </span>
                  <span>“{decision.reason}”</span>
                  <span className="text-ink-3">
                    — {decision.actor} · {formatTimestamp(decision.decidedAt)} · policy
                    v{decision.policyVersion}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={kind === "resolved" ? "btn btn-primary" : "btn btn-secondary"}
              onClick={() => start("resolved")}
              aria-pressed={kind === "resolved"}
            >
              Resolved
            </button>
            <button
              type="button"
              className={kind === "dismissed" ? "btn btn-primary" : "btn btn-secondary"}
              onClick={() => start("dismissed")}
              aria-pressed={kind === "dismissed"}
            >
              Dismiss
            </button>
            <button
              type="button"
              className={kind === "accepted_risk" ? "btn btn-danger" : "btn btn-secondary"}
              onClick={() => start("accepted_risk")}
              aria-pressed={kind === "accepted_risk"}
            >
              Accept risk
            </button>
          </div>

          {kind ? (
            <form
              className="mt-3 flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim().length === 0) return;
                void submit();
              }}
            >
              <label className="field-label" htmlFor={`reason-${finding.id}`}>
                Reason for {TRIAGE_META[kind].label.toLowerCase()} (required)
              </label>
              <textarea
                id={`reason-${finding.id}`}
                className="field"
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                minLength={1}
                maxLength={4000}
                placeholder="Why is this resolved / not an issue / an accepted risk?"
              />
              <p className="hint">
                Recorded with your name, a timestamp and the policy version in effect.
                The finding itself is never modified — this decision is appended to the
                triage log and audit trail.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className={TRIAGE_META[kind].cls}
                  disabled={busy || reason.trim().length === 0}
                >
                  {busy ? "Recording…" : TRIAGE_META[kind].confirm}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setKind(null)}
                >
                  Back
                </button>
              </div>
            </form>
          ) : (
            <p className="hint mt-2">
              Resolved = fixed or addressed in the delivery · Dismissed = not a real
              problem for this handoff · Accept risk = shipping anyway, knowingly.
            </p>
          )}
        </div>
      ) : null}
    </li>
  );
}
