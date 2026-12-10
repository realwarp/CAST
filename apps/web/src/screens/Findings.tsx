import { Link } from "react-router-dom";
import { api } from "../api";
import { useAsync } from "../hooks";
import { PageHeader } from "../components/AppShell";
import { EmptyState, ErrorNote, TableSkeleton } from "../components/ui";
import type { Finding, FindingDecisionRecord } from "@cast/shared";

type OutstandingGroup = {
  deliveryId: string;
  deliveryName: string;
  /** True when no decision has ever been recorded — all open findings are listed. */
  awaitingFirstEvaluation: boolean;
  /** True when the decision could not be read: the list is every finding, unfiltered. */
  decisionUnreadable: boolean;
  /** Triage already recorded for a listed finding (latest kind per finding). */
  triaged: Map<string, FindingDecisionRecord["kind"]>;
  findings: Finding[];
};

function severityCls(severity: Finding["severity"]): string {
  return severity === "critical" || severity === "high"
    ? "chip chip-blocked"
    : severity === "medium"
      ? "chip chip-review"
      : "chip chip-info";
}

/**
 * Findings overview.
 *
 * Aggregates the findings the release engine still flags as needing a human
 * decision, across every delivery — using only existing endpoints
 * (/api/deliveries, /api/deliveries/:id, /api/deliveries/:id/decision) and
 * persisted records. "Outstanding" is whatever the latest evaluation says
 * needs a decision; a delivery that was never evaluated lists all its
 * findings, labelled as awaiting evaluation. No findings are hidden.
 */
async function loadOutstandingFindings(): Promise<OutstandingGroup[]> {
  const deliveries = await api.listDeliveries();
  const groups: OutstandingGroup[] = [];
  for (const d of deliveries) {
    const bundle = await api.getDelivery(d.id);
    if (bundle.findings.length === 0) continue;

    let outstanding: Finding[];
    let awaitingFirstEvaluation = false;
    let decisionUnreadable = false;
    try {
      const view = await api.getDecision(d.id);
      const latest = view.decision;
      if (!latest) {
        awaitingFirstEvaluation = true;
        outstanding = bundle.findings;
      } else {
        const outstandingIds = new Set(
          latest.reviewItems
            .filter((r) => r.code === "finding_needs_decision")
            .flatMap((r) => r.refs.findingIds),
        );
        outstanding = bundle.findings.filter((f) => outstandingIds.has(f.id));
      }
    } catch {
      // The decision could not be read. That is not the same as "never evaluated":
      // say so, and list every finding rather than guess which are outstanding.
      decisionUnreadable = true;
      outstanding = bundle.findings;
    }

    const triaged = new Map<string, FindingDecisionRecord["kind"]>();
    try {
      const records = await api.listFindingDecisions(d.id);
      for (const r of [...records].sort((a, b) => a.decidedAt.localeCompare(b.decidedAt))) {
        triaged.set(r.findingId, r.kind);
      }
    } catch {
      // Triage state unavailable: rows simply carry no triage chip.
    }

    if (outstanding.length > 0) {
      groups.push({
        deliveryId: d.id,
        deliveryName: bundle.delivery.name,
        awaitingFirstEvaluation,
        decisionUnreadable,
        triaged,
        findings: outstanding,
      });
    }
  }
  groups.sort((a, b) => a.deliveryName.localeCompare(b.deliveryName));
  return groups;
}

export function Findings() {
  const { data, loading, error, reload } = useAsync(loadOutstandingFindings, []);

  if (loading) {
    return (
      <>
        <PageHeader title="Findings" />
        <div className="panel">
          <div className="panel-body">
            <TableSkeleton rows={6} />
          </div>
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader title="Findings" />
        <ErrorNote error={error} onRetry={reload} />
        <div className="panel">
          <div className="panel-body">
            <EmptyState title="Couldn't load findings">
              The API could not be reached while loading deliveries. Check that the API server is running, then
              reload the page.
            </EmptyState>
          </div>
        </div>
      </>
    );
  }

  const groups = data ?? [];

  return (
    <>
      <PageHeader
        title="Findings"
        intro="Every finding the release engine still flags as needing a decision, across all your deliveries — each with its evidence, grouped by delivery. Dismissing or resolving a finding requires a reason; record it on the delivery's workspace."
      />

      {groups.length === 0 ? (
        <div className="panel">
          <div className="panel-body">
            <EmptyState title="Nothing awaiting your decision">
              No delivery currently has a finding that the engine flags as needing a decision. That can mean no
              findings were recorded, or every recorded finding has already been triaged and evaluated. Zero
              findings only ever means nothing was found by the checks that actually ran.{" "}
              <Link to="/deliveries" className="text-ink underline hover:text-accent">
                Go to deliveries
              </Link>
            </EmptyState>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <div key={group.deliveryId} className="panel">
              <div className="panel-body">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link
                    to={`/deliveries/${group.deliveryId}`}
                    className="text-base font-590 text-ink hover:text-accent"
                  >
                    {group.deliveryName}
                  </Link>
                  <span className="mono text-xs text-ink-3">
                    {group.findings.length} finding{group.findings.length === 1 ? "" : "s"} awaiting a decision
                  </span>
                </div>
                {group.decisionUnreadable ? (
                  <p className="mt-1 max-w-[85ch] text-xs italic leading-relaxed text-ink-3" role="alert">
                    Could not read this delivery's release decision, so every persisted finding is listed
                    instead of only the ones awaiting a decision. Open the delivery to see its current state.
                  </p>
                ) : null}
                {group.awaitingFirstEvaluation ? (
                  <p className="mt-1 max-w-[85ch] text-xs italic leading-relaxed text-ink-3">
                    Not evaluated yet — every persisted finding is listed. Open the delivery and evaluate to see
                    which ones the engine flags as needing you.
                  </p>
                ) : null}
                <ul className="mt-3 flex flex-col divide-y divide-[color-mix(in_srgb,var(--color-line)_55%,transparent)]">
                  {group.findings.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                      <span className={severityCls(f.severity)}>{f.severity}</span>
                      <span className="mono text-xs text-ink-2">{f.ruleId}</span>
                      <span className="max-w-[60ch] text-sm leading-relaxed text-ink-2">{f.title}</span>
                      {group.triaged.has(f.id) ? (
                        <span
                          className="chip"
                          title="A triage decision is recorded for this finding. It stays listed until the delivery is re-evaluated, or if the release policy still requires it."
                        >
                          triage recorded: {group.triaged.get(f.id)!.replace("_", " ")}
                        </span>
                      ) : null}
                      <span className="ml-auto mono text-xs text-ink-3">
                        {f.fileId === null ? "package" : (f.fileName ?? "file")}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2">
                  <Link
                    to={`/deliveries/${group.deliveryId}`}
                    className="text-xs font-590 text-accent hover:underline"
                  >
                    Open workspace to review and decide
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
