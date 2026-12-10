import { Link } from "react-router-dom";
import { api } from "../api";
import { useAsync } from "../hooks";
import { PageHeader } from "../components/AppShell";
import { EmptyState, ErrorNote, TableSkeleton } from "../components/ui";
import { RecordsTable } from "./ExportPanel";

/**
 * Reports screen: every inspection record CAST holds, newest first, including
 * records whose delivery has since been deleted. Records are created from a
 * delivery's workspace. Nothing here is generated or invented.
 */
export function Reports() {
  const { data, loading, error, reload } = useAsync(() => api.listExports(), []);
  const records = data ?? [];

  return (
    <>
      <PageHeader
        title="Reports"
        intro="Inspection records created from delivery workspaces. A record is a snapshot of what CAST found at one moment. It is not an approval."
      />
      <div className="panel">
        <div className="panel-body">
          <ErrorNote error={error} onRetry={reload} />
          {loading && !data ? (
            <TableSkeleton rows={3} />
          ) : records.length === 0 && !error ? (
            <EmptyState title="No records yet">
              Open a delivery, evaluate it, then use Create record in its Release record section.{" "}
              <Link to="/deliveries" className="text-ink underline hover:text-accent">
                Go to deliveries
              </Link>
            </EmptyState>
          ) : (
            <RecordsTable records={records} caption="All records" showDelivery />
          )}
        </div>
      </div>
    </>
  );
}
