import { useState } from "react";
import { Link } from "react-router-dom";
import type { ExportSummary } from "@cast/shared";
import { api, ApiError } from "../api";
import { useAsync } from "../hooks";
import {
  createAvailability,
  currentnessLabel,
  formatTimestamp,
  recordDetailLabel,
  recordFilename,
  recordStateChipClass,
  recordStateLabel,
  shortHash,
} from "../format";
import { ErrorNote, Panel, TableSkeleton } from "../components/ui";

/** Long headers may wrap so the table fits at 900 px (the shared th style is nowrap). */
const WRAP = { whiteSpace: "normal" } as const;

/**
 * Inspection record history table. Used on the delivery workspace and, with
 * `showDelivery`, on the Reports screen. Every row action has a unique name.
 */
export function RecordsTable({
  records,
  caption,
  showDelivery = false,
}: {
  records: ExportSummary[];
  caption: string;
  showDelivery?: boolean;
}) {
  return (
    <div className="table-scroll">
      <table className="data-table [&_td]:!px-2.5 [&_th]:!px-2.5">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col" style={WRAP}>{showDelivery ? "Delivery and created" : "Created"}</th>
            <th scope="col">State and detail</th>
            <th scope="col" style={WRAP}>Matches delivery now</th>
            <th scope="col">Digest</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} id={`export-${r.id}`}>
              <td className="mono text-ink-2">{r.sequence}</td>
              {showDelivery ? (
                <td className="text-ink-2 break-words" style={{ minWidth: "7rem" }}>
                  {r.deliveryExists ? (
                    <Link to={`/deliveries/${r.deliveryId}`} className="text-ink hover:text-accent">
                      {r.deliveryName}
                    </Link>
                  ) : (
                    <>
                      <span>{r.deliveryName}</span>
                      <span className="block text-ink-3">Delivery no longer exists</span>
                    </>
                  )}
                  <span className="mono mt-1 block text-ink-3">{formatTimestamp(r.createdAt)}</span>
                </td>
              ) : (
                <td className="mono text-ink-2" style={{ minWidth: "6.5rem" }}>{formatTimestamp(r.createdAt)}</td>
              )}
              <td>
                <span className={recordStateChipClass(r.decisionStatus)}>
                  {recordStateLabel(r.decisionStatus)}
                </span>
                <span className="mt-1 block text-ink-2">{recordDetailLabel(r.evidenceDetail)} detail</span>
              </td>
              <td className="text-ink-2" style={{ minWidth: "6rem" }}>{currentnessLabel(r.currentness)}</td>
              <td className="mono text-ink-3 break-all" title={r.digest}>
                {shortHash(r.digest)}
              </td>
              <td>
                <div className="flex flex-col gap-1 whitespace-nowrap">
                  <a
                    className="text-ink hover:text-accent"
                    href={api.exportDownloadUrl(r.id, "json")}
                    download={recordFilename(r.deliveryName, r.sequence, r.decisionStatus, "json")}
                    aria-label={`Download JSON, Record ${r.sequence}${showDelivery ? `, ${r.deliveryName}` : ""}`}
                  >
                    Download JSON
                  </a>
                  <a
                    className="text-ink hover:text-accent"
                    href={api.exportDownloadUrl(r.id, "html")}
                    download={recordFilename(r.deliveryName, r.sequence, r.decisionStatus, "html")}
                    aria-label={`Download HTML, Record ${r.sequence}${showDelivery ? `, ${r.deliveryName}` : ""}`}
                  >
                    Download HTML
                  </a>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Release record" section of the delivery workspace. */
export function ExportPanel({
  deliveryId,
  scanActive,
  refreshKey,
}: {
  deliveryId: string;
  scanActive: boolean;
  refreshKey: number;
}) {
  const [tick, setTick] = useState(0);
  const decisionQ = useAsync(() => api.getDecision(deliveryId), [deliveryId, refreshKey, tick]);
  const listQ = useAsync(() => api.listDeliveryExports(deliveryId), [deliveryId, refreshKey, tick]);

  const [detail, setDetail] = useState<"masked" | "full">("masked");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const decision = decisionQ.data?.decision ?? null;
  const current = decisionQ.data?.freshness.current ?? false;
  const avail = decisionQ.data
    ? createAvailability({
        scanActive,
        decisionStatus: decision?.status ?? null,
        current,
      })
    : ({ ok: false, reason: "Reading the latest decision." } as const);

  let statusText: string;
  if (decisionQ.error) {
    statusText = "The latest decision could not be read.";
  } else if (!decisionQ.data) {
    statusText = "Reading the latest decision.";
  } else if (decision && decision.status !== "not_evaluated" && !scanActive) {
    const label = recordStateLabel(decision.status);
    statusText = avail.ok
      ? `Latest decision: ${label} (current). A record can be created. It records what CAST found. It does not approve release.`
      : `Latest decision: ${label}. ${avail.reason}`;
  } else {
    statusText = avail.ok ? "" : avail.reason;
  }

  const needsAck = detail === "full" && !ack;
  const disabledReason = !avail.ok
    ? avail.reason
    : needsAck
      ? "Tick the box above to confirm you understand the record may contain client data."
      : null;
  const disabled = disabledReason !== null || busy;

  const onCreate = async () => {
    if (disabled) return;
    setBusy(true);
    setMessage("");
    try {
      const rec = await api.createExport(deliveryId, {
        evidenceDetail: detail,
        ...(detail === "full" ? { acknowledgeSensitive: true } : {}),
      });
      setMessage(
        `Record ${rec.sequence} created: ${recordStateLabel(rec.decisionStatus)}, ${recordDetailLabel(rec.evidenceDetail).toLowerCase()}.`,
      );
      setTick((t) => t + 1);
    } catch (err) {
      const text = err instanceof ApiError || err instanceof Error ? err.message : String(err);
      setMessage(`No record was created. ${text}`);
      // The refusal may mean the decision changed; re-read it.
      setTick((t) => t + 1);
    } finally {
      setBusy(false);
    }
  };

  const records = listQ.data ?? [];

  return (
    <Panel title="Release record" testId="export-panel">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-2" data-testid="export-status-text">
          {statusText}
        </p>

        <fieldset className="flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 text-sm font-640 text-ink">Evidence detail</legend>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-ink-2">
            <input
              type="radio"
              name={`export-detail-${deliveryId}`}
              value="masked"
              checked={detail === "masked"}
              onChange={() => setDetail("masked")}
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
            />
            <span>Masked — withhold finding text, excerpts and brief (default)</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-ink-2">
            <input
              type="radio"
              name={`export-detail-${deliveryId}`}
              value="full"
              checked={detail === "full"}
              onChange={() => setDetail("full")}
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
            />
            <span>Full — include document excerpts (may contain client data)</span>
          </label>
        </fieldset>

        {detail === "full" ? (
          <label className="flex cursor-pointer items-start gap-2 text-sm text-ink-2">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
            />
            <span>I understand this record may contain client data from the delivered documents.</span>
          </label>
        ) : null}

        <p className="hint">
          Masking does not remove file names, requirement labels, or reasons you typed.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={disabled ? "true" : undefined}
            aria-describedby={disabledReason ? "export-disabled-reason" : undefined}
            onClick={() => void onCreate()}
            style={disabled ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
          >
            {busy ? "Creating…" : "Create record"}
          </button>
          {disabledReason ? (
            <span id="export-disabled-reason" className="text-sm text-ink-3">
              {disabledReason}
            </span>
          ) : null}
        </div>

        <div role="status" aria-live="polite" className="text-sm text-ink" data-testid="export-live">
          {message}
        </div>
        <ErrorNote error={listQ.error} />

        {listQ.loading && !listQ.data ? (
          <TableSkeleton rows={2} />
        ) : records.length === 0 ? (
          <p className="hint">No records for this delivery yet.</p>
        ) : (
          <RecordsTable records={records} caption="Records for this delivery" />
        )}
      </div>
    </Panel>
  );
}
