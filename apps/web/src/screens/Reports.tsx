import { Link } from "react-router-dom";
import { PageHeader } from "../components/AppShell";
import { EmptyState } from "../components/ui";

/**
 * Reports screen.
 *
 * Honest state: no report generation exists yet. This screen does not fabricate
 * records, download buttons, or export history. Phase 5 will add exports; until
 * then the per-delivery record lives on the delivery workspace.
 */
export function Reports() {
  return (
    <>
      <PageHeader
        title="Reports"
        intro="Not available yet. CAST currently keeps its record on each delivery's workspace — file inventory, findings, your triage decisions and the release verdict are shown there."
      />
      <div className="panel">
        <div className="panel-body">
          <EmptyState title="No reports yet">
            Exportable reports (a manifest, structured JSON, or printable HTML
            record) are planned but not built. Until then, open a delivery to see
            everything CAST verified — including its limitations — and use the
            audit history for a record of what happened.{" "}
            <Link to="/deliveries" className="text-ink hover:text-accent">
              Go to deliveries
            </Link>
          </EmptyState>
        </div>
      </div>
    </>
  );
}
