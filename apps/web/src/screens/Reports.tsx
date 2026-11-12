import { PageHeader } from "../components/AppShell";
import { EmptyState } from "../components/ui";

/**
 * Reports screen (M1). Reports — the SHA-256 manifest, JSON, and the
 * reviewable HTML report — are generated after an inspection completes.
 */
export function Reports() {
  return (
    <>
      <PageHeader
        title="Reports"
        intro="The record you hand over: a SHA-256 manifest, structured JSON, and a reviewable HTML report for each delivery."
      />
      <div className="panel">
        <div className="panel-body">
          <EmptyState title="No reports yet">
            A report is generated after a delivery is inspected and its findings
            are resolved. It captures the file manifest with hashes, every
            finding with its evidence, your decisions, and the final release
            state.
          </EmptyState>
        </div>
      </div>
    </>
  );
}
