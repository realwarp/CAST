import { Link } from "react-router-dom";
import { api } from "../api";
import { useAsync } from "../hooks";
import { PageHeader } from "../components/AppShell";
import { EmptyState, ErrorNote, TableSkeleton } from "../components/ui";

/**
 * Findings overview. Deterministic inspection (Phase 2) runs per delivery;
 * its findings are persisted per run and shown on the delivery workspace.
 * This screen routes to deliveries — it does not aggregate findings into a
 * global list, and it claims nothing about a delivery it cannot know.
 */
export function Findings() {
  const { data: deliveries, loading, error } = useAsync(api.listDeliveries, []);
  const withFindings = (deliveries ?? []).filter((d) => d.state === "inspected" || d.state === "imported");

  return (
    <>
      <PageHeader
        title="Findings"
        intro="Every issue CAST verified in a delivery's files — hidden data, risky metadata, embedded content, structural anomalies — each with its evidence. Findings are recorded per delivery; zero findings only ever means nothing was found by the checks that ran."
      />
      <ErrorNote error={error} />
      {loading ? (
        <div className="panel">
          <TableSkeleton rows={4} />
        </div>
      ) : (
        <div className="panel">
          <div className="panel-body">
            <EmptyState title="No aggregated findings">
              Findings live on each delivery's workspace, where the inspector
              records them with their evidence. Open a delivery to run the
              inspection and review what it found.{" "}
              {withFindings.length > 0 ? (
                <>
                  Deliveries ready to inspect: {withFindings.map((d, i) => (
                    <span key={d.id}>
                      {i > 0 ? ", " : ""}
                      <Link to={`/deliveries/${d.id}`} className="text-ink hover:text-accent">
                        {d.name}
                      </Link>
                    </span>
                  ))}
                  .
                </>
              ) : (
                <>
                  Start by <Link to="/deliveries/new" className="text-ink hover:text-accent">creating a delivery</Link>{" "}
                  and importing its files.
                </>
              )}
            </EmptyState>
          </div>
        </div>
      )}
    </>
  );
}
