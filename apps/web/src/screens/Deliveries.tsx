import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAsync } from "../hooks";
import { formatTimestamp } from "../format";
import { PageHeader } from "../components/AppShell";
import {
  DeliveryStateChip,
  EmptyState,
  ErrorNote,
  TableSkeleton,
  VerdictBadge,
} from "../components/ui";

export function Deliveries() {
  const navigate = useNavigate();
  const location = useLocation();
  // After a deletion the page the operator was on no longer exists: land on the heading.
  useEffect(() => {
    if ((location.state as { deleted?: boolean } | null)?.deleted) {
      document.querySelector<HTMLElement>("main h1")?.focus();
    }
  }, [location.state]);
  const justDeleted = Boolean((location.state as { deleted?: boolean } | null)?.deleted);
  const { data: deliveries, loading, error } = useAsync(api.listDeliveries, []);
  const isEmpty = !loading && (!deliveries || deliveries.length === 0);

  return (
    <>
      <PageHeader
        title="Deliveries"
        intro="Every handoff under verification. Each delivery keeps its own brief, expected deliverables, files, findings, and audit trail."
        actions={
          <button
            className={isEmpty ? "btn btn-secondary" : "btn btn-primary"}
            onClick={() => navigate("/deliveries/new")}
          >
            New delivery
          </button>
        }
      />

      {justDeleted ? (
        <p className="hint mb-4" role="status">
          Delivery deleted. Its files and history are gone; a short deletion record was kept.
        </p>
      ) : null}
      <ErrorNote error={error} />

      {loading ? (
        <div className="panel">
          <TableSkeleton rows={6} />
        </div>
      ) : !deliveries || deliveries.length === 0 ? (
        <div className="panel">
          <div className="panel-body">
            <EmptyState
              title="No deliveries yet"
              action={
                <button
                  className="btn btn-primary mt-1"
                  onClick={() => navigate("/deliveries/new")}
                >
                  Create your first delivery
                </button>
              }
            >
              Start with the agreement: name the delivery, say who it is for, and
              paste the brief you were promised against.
            </EmptyState>
          </div>
        </div>
      ) : (
        <div className="panel">
          <div className="table-scroll">
            <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Delivery</th>
                <th scope="col">Recipient</th>
                <th scope="col">State</th>
                <th scope="col">Verdict</th>
                <th scope="col">Created</th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link
                      to={`/deliveries/${d.id}`}
                      className="font-560 text-ink hover:text-accent"
                    >
                      {d.name}
                    </Link>
                    {d.demo ? <span className="chip chip-info ml-2">demo</span> : null}
                  </td>
                  <td className="text-ink-2">{d.recipient}</td>
                  <td>
                    <DeliveryStateChip state={d.state} />
                  </td>
                  <td>
                    <VerdictBadge state={d.releaseState} />
                  </td>
                  <td className="mono text-ink-2">{formatTimestamp(d.createdAt)}</td>
                  <td className="mono text-ink-2">{formatTimestamp(d.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
