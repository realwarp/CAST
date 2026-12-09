import { Link, useNavigate } from "react-router-dom";
import type { Delivery } from "@cast/shared";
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

/** Attention order: blocked/needs-review first, then by recency. */
function attentionRank(d: Delivery): number {
  if (d.releaseState === "blocked") return 0;
  if (d.releaseState === "needs_review") return 1;
  if (d.releaseState === "ready") return 3;
  return 2; // not yet evaluated
}

export function Overview() {
  const navigate = useNavigate();
  const { data: deliveries, loading, error, reload } = useAsync(api.listDeliveries, []);
  const isEmpty = !loading && (!deliveries || deliveries.length === 0);

  const needingAttention =
    deliveries?.filter(
      (d) => d.releaseState === "blocked" || d.releaseState === "needs_review",
    ) ?? [];
  const sorted = [...(deliveries ?? [])].sort(
    (a, b) =>
      attentionRank(a) - attentionRank(b) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );

  return (
    <>
      <PageHeader
        title="Overview"
        intro="The state of every delivery you are verifying. Open one to import files, track requirements, and read the release verdict."
        actions={
          <button
            className={isEmpty ? "btn btn-secondary" : "btn btn-primary"}
            onClick={() => navigate("/deliveries/new")}
          >
            New delivery
          </button>
        }
      />

      <ErrorNote error={error} onRetry={reload} />

      <p className="hint mb-4 max-w-[75ch]">
        A verdict is a snapshot of what CAST found at one moment. It is not an approval or a guarantee.
      </p>

      {loading ? (
        <div className="panel">
          <TableSkeleton rows={5} />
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
              A delivery holds the brief, the deliverables you expect, and the files
              you were sent. Create one, paste the agreement, and CAST keeps the
              verdict honest.
            </EmptyState>
          </div>
        </div>
      ) : (
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              {needingAttention.length > 0
                ? `${needingAttention.length} need${needingAttention.length === 1 ? "s" : ""} your attention`
                : "Nothing needs your attention"}
            </h2>
            <span className="mono text-ink-3">
              {deliveries.length} total
            </span>
          </div>
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Delivery</th>
                <th scope="col">Recipient</th>
                <th scope="col">State</th>
                <th scope="col">Verdict</th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link
                      to={`/deliveries/${d.id}`}
                      className="font-560 text-ink hover:text-accent"
                    >
                      {d.name}
                    </Link>
                  </td>
                  <td className="text-ink-2">{d.recipient}</td>
                  <td>
                    <DeliveryStateChip state={d.state} />
                  </td>
                  <td>
                    <VerdictBadge state={d.releaseState} />
                  </td>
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
