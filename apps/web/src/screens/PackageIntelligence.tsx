import { useState } from "react";
import {
  CheckStatus,
  type Finding,
  type FindingDecisionRecord,
  type PackageAnalysis,
  type PackageCheckGroup,
  type PackageCheckResult,
  packageGaps,
} from "@cast/shared";
import { api } from "../api";
import { useAsync } from "../hooks";
import { CheckStatusChip, EmptyState, Panel } from "../components/ui";
import { FindingRow } from "./Inspection";

/**
 * PACKAGE INTELLIGENCE (Phase 4).
 *
 * What the delivery looks like as a whole, read from the persisted package
 * analysis of the latest settled run. Every line here is a record: which
 * package checks ran, what each check could actually compare, and which
 * findings it produced — including the checks that could not run at all.
 *
 * Nothing on this panel decides anything. Package findings are ordinary
 * findings (with `fileId: null`) and are triaged inline here exactly like file
 * findings; the release policy remains the only thing that turns them into a
 * verdict.
 */

const GROUPS: ReadonlyArray<{
  id: PackageCheckGroup;
  title: string;
  blurb: string;
}> = [
  {
    id: "brief",
    title: "Brief consistency",
    blurb:
      "What the files claim against what the brief asked for. A requirement is never marked missing and a match is never confirmed here — the evidence is shown so a human can decide.",
  },
  {
    id: "version",
    title: "Version intelligence",
    blurb:
      "Whether more than one file claims to be the final version of the same deliverable. CAST never picks a final automatically. Version intelligence is filename-only; content hashes participate only in duplicate detection.",
  },
  {
    id: "consistency",
    title: "Cross-file consistency",
    blurb:
      "Client, project, dates, contacts and totals stated differently across files. Each finding cites both files' stated values with their locators.",
  },
  {
    id: "anomaly",
    title: "Package anomalies",
    blurb:
      "Files that map to nothing the delivery claims to contain, or file types the brief never asked for. Uncertain anomalies ask for review; they never silently block a release.",
  },
];

const STATUS_ORDER: readonly CheckStatus[] = [
  CheckStatus.Findings,
  CheckStatus.Passed,
  CheckStatus.Unsupported,
  CheckStatus.Skipped,
  CheckStatus.Failed,
];

function statusSummary(checks: readonly PackageCheckResult[]): string {
  const parts: string[] = [];
  for (const status of STATUS_ORDER) {
    const count = checks.filter((check) => check.status === status).length;
    if (count === 0) continue;
    parts.push(`${count} ${status === CheckStatus.Unsupported ? "not run" : status.toLowerCase()}`);
  }
  return parts.join(" · ");
}

export function PackageIntelligencePanel({
  deliveryId,
  analysis,
  findings,
  scanActive,
  scanStatus,
  hasRun,
  onChanged,
}: {
  deliveryId: string;
  analysis: PackageAnalysis | null;
  /** Package findings only (`ruleId` starts with `package.`). */
  findings: Finding[];
  scanActive: boolean;
  scanStatus: string;
  hasRun: boolean;
  onChanged: () => void;
}) {
  const [tick, setTick] = useState(0);
  const { data: decisions } = useAsync<FindingDecisionRecord[]>(
    () => api.listFindingDecisions(deliveryId),
    [deliveryId, tick],
  );

  const recordDecision = async (decision: FindingDecisionRecord) => {
    setTick((value) => value + 1);
    onChanged();
    return decision;
  };

  const triaged = new Set(
    (decisions ?? [])
      .map((decision) => decision.findingId)
      .filter((findingId) => findings.some((finding) => finding.id === findingId)),
  ).size;

  const gaps = analysis ? packageGaps(analysis) : [];

  return (
    <Panel
      title="Package intelligence"
      testId="package-panel"
      actions={
        analysis ? (
          <span className="mono text-ink-3">
            {analysis.findingsTotal} package finding
            {analysis.findingsTotal === 1 ? "" : "s"} · {triaged} triaged
          </span>
        ) : null
      }
    >
      <p className="hint mb-4">
        Individual inspection tells us what each file contains. Package
        intelligence tells us whether those files make sense together — and it
        says plainly what it could not read. Zero package findings means the
        checks below ran and found no contradiction; it is never a claim that the
        delivery is correct.
      </p>

      {analysis === null ? (
        <PackageEmptyState
          scanActive={scanActive}
          scanStatus={scanStatus}
          hasRun={hasRun}
        />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            {analysis.complete ? (
              <span className="chip chip-ready">all package checks resolved</span>
            ) : (
              <span className="chip chip-review">
                {gaps.length} package check{gaps.length === 1 ? "" : "s"} did not
                run to completion
              </span>
            )}
            <span className="mono text-xs text-ink-3">
              {analysis.checks.length} checks · {statusSummary(analysis.checks)}
            </span>
          </div>

          {analysis.limitations.length > 0 ? (
            <div className="rounded border border-review/40 bg-review/10 px-3 py-2">
              <p className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                What package analysis could not see
              </p>
              <ul className="mt-1.5 flex flex-col gap-1 text-sm text-ink-2">
                {analysis.limitations.map((limitation) => (
                  <li key={limitation}>· {limitation}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {GROUPS.map((group) => (
            <PackageGroup
              key={group.id}
              group={group}
              checks={analysis.checks.filter((check) => check.group === group.id)}
              findings={findings}
              deliveryId={deliveryId}
              decisions={decisions ?? []}
              onRecorded={recordDecision}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

function PackageEmptyState({
  scanActive,
  scanStatus,
  hasRun,
}: {
  scanActive: boolean;
  scanStatus: string;
  hasRun: boolean;
}) {
  if (scanActive) {
    return (
      <EmptyState title="Package analysis has not settled yet">
        Package analysis runs after every file in the inspection has settled, and
        is stored with that run. Until then there is no package-level record to
        read — a partial package must never look complete.
      </EmptyState>
    );
  }
  if (!hasRun) {
    return (
      <EmptyState title="No package analysis yet">
        Run an inspection first. Package analysis runs automatically once every
        file has settled, and reads only the text and metadata the inspectors
        actually extracted.
      </EmptyState>
    );
  }
  return (
    <EmptyState title="This run has no package analysis record">
      {scanStatus === "FAILED"
        ? "The inspection run failed, so package-level checks never ran. Re-run inspection to get a package reading."
        : "The latest run settled without a stored package analysis. Re-run inspection to produce one; nothing on this panel is being inferred from file findings."}
    </EmptyState>
  );
}

function PackageGroup({
  group,
  checks,
  findings,
  deliveryId,
  decisions,
  onRecorded,
}: {
  group: (typeof GROUPS)[number];
  checks: PackageCheckResult[];
  findings: Finding[];
  deliveryId: string;
  decisions: FindingDecisionRecord[];
  onRecorded: (decision: FindingDecisionRecord) => Promise<unknown>;
}) {
  return (
    <section
      className="border-t border-line pt-4"
      aria-labelledby={`package-group-${group.id}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3
          id={`package-group-${group.id}`}
          className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3"
        >
          {group.title}
        </h3>
        <span className="mono text-xs text-ink-3">{statusSummary(checks)}</span>
      </div>
      <p className="mt-1 max-w-[85ch] text-xs leading-relaxed text-ink-3">
        {group.blurb}
      </p>
      {checks.length === 0 ? (
        <p className="mt-2 text-sm text-ink-2">
          No checks in this group were declared for this run.
        </p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-[color-mix(in_srgb,var(--color-line)_55%,transparent)]">
          {checks.map((check) => {
            const relevant = findings.filter((finding) =>
              check.findingRules.includes(finding.ruleId),
            );
            return (
              <li key={check.checkId} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckStatusChip status={check.status} />
                  <span className="text-sm font-560 text-ink">{check.label}</span>
                  <span className="mono text-xs text-ink-3">{check.checkId}</span>
                  <span className="mono ml-auto text-xs text-ink-3">
                    {check.filesConsidered} file
                    {check.filesConsidered === 1 ? "" : "s"} considered
                    {check.filesExcluded > 0
                      ? ` · ${check.filesExcluded} excluded`
                      : ""}
                  </span>
                </div>
                <p className="max-w-[85ch] text-sm leading-relaxed text-ink-2">
                  {check.detail}
                </p>
                {relevant.length > 0 ? (
                  <ul className="mt-1 flex flex-col gap-3">
                    {relevant.map((finding) => (
                      <FindingRow
                        key={finding.id}
                        deliveryId={deliveryId}
                        finding={finding}
                        decisions={decisions.filter(
                          (decision) => decision.findingId === finding.id,
                        )}
                        onRecorded={onRecorded}
                        evidenceLayout="columns"
                      />
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
