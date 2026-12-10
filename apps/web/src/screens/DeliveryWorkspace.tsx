import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Finding, Requirement, StoredFile } from "@cast/shared";
import { api, ApiError, type DeliveryInput, type UploadResult } from "../api";
import { useAsync, copyText, usePoll } from "../hooks";
import { formatBytes, formatMime, formatTimestamp, shortHash } from "../format";
import { PageHeader } from "../components/AppShell";
import {
  CheckStatusChip,
  ConfirmStrip,
  DeliveryStateChip,
  EmptyState,
  ErrorNote,
  Field,
  FileStatusChip,
  Panel,
  ScanStateChip,
  VerdictBadge,
} from "../components/ui";
import { FindingsPanel, InspectionPanel } from "./Inspection";
import { PackageIntelligencePanel } from "./PackageIntelligence";
import { ReleaseDecisionPanel } from "./Decision";
import { ExportPanel } from "./ExportPanel";

const AUDIT_LABELS: Record<string, string> = {
  delivery_created: "Delivery created",
  delivery_updated: "Delivery edited",
  file_imported: "File imported",
  file_removed: "File removed",
  file_rejected_duplicate: "Duplicate content rejected",
  requirements_added: "Requirements added",
  requirement_updated: "Requirement edited",
  requirement_removed: "Requirement removed",
  requirement_matched: "Requirement verified",
  requirement_missing: "Requirement confirmed missing",
  requirement_needs_review: "Requirement flagged for review",
  requirement_waived: "Requirement waived",
  requirement_unverified: "Requirement reset to unverified",
  finding_decision_recorded: "Finding triage recorded",
  scan_queued: "Inspection queued",
  scan_started: "Inspection started",
  scan_completed: "Inspection completed",
  scan_completed_incomplete: "Inspection completed with gaps",
  scan_failed: "Inspection failed",
  package_analysis_recorded: "Package analysis run completed",
  package_analysis_failed: "Package analysis failed to complete",
  release_decision_recorded: "Release decision recorded",
  release_decision_invalidated: "Release decision superseded",
  release_export_created: "Inspection record created",
};

export function DeliveryWorkspace() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: bundle, loading, error, reload } = useAsync(
    () => api.getDelivery(id!),
    [id],
  );

  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<Error | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);

  // When the confirmation opens, focus the SAFE action. Enter must never delete on the first keypress.
  useEffect(() => {
    if (deleting) {
      keepRef.current?.focus();
    }
  }, [deleting]);

  const closeDeleteConfirm = () => {
    setDeleting(false);
    // The confirmation unmounts; hand focus back to the control that opened it.
    requestAnimationFrame(() => deleteTriggerRef.current?.focus());
  };
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<Error | null>(null);
  /** Bumped on any workspace mutation so the decision panel re-reads freshness. */
  const [decisionTick, setDecisionTick] = useState(0);
  const refreshAll = () => {
    reload();
    setDecisionTick((tick) => tick + 1);
  };

  // Poll while scan is QUEUED or SCANNING, stopping on unmount.
  useEffect(() => {
    const scanStatus = bundle?.scanStatus;
    if (scanStatus === "QUEUED" || scanStatus === "SCANNING") {
      const timer = setInterval(() => {
        reload();
      }, 2000);
      return () => clearInterval(timer);
    }
  }, [bundle?.scanStatus, reload]);

  if (loading && !bundle) {
    return (
      <>
        <PageHeader title="Delivery" />
        <div className="flex flex-col gap-6">
          <div className="panel"><div className="panel-body"><div className="skeleton h-24" /></div></div>
          <div className="panel"><div className="panel-body"><div className="skeleton h-40" /></div></div>
        </div>
      </>
    );
  }

  if (error || !bundle) {
    return (
      <>
        <PageHeader title="Delivery" />
        <div className="panel">
          <div className="panel-body">
            <ErrorNote error={error ?? new Error("Delivery not found")} />
            <Link to="/deliveries" className="btn btn-secondary mt-4">
              Back to deliveries
            </Link>
          </div>
        </div>
      </>
    );
  }

  const { delivery, scanStatus, scanCurrent, scanHistory, requirements, files, findings, audit } = bundle;

  const onDelete = async () => {
    setDeleteError(null);
    try {
      await api.deleteDelivery(delivery.id);
      navigate("/deliveries", { state: { deleted: true } });
    } catch (err) {
      setDeleteError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const onScan = async () => {
    setScanning(true);
    setScanError(null);
    try {
      await api.startScan(delivery.id);
      // Fetch the queued run now; the polling effect takes over from here and
      // refreshes until the run settles.
      reload();
    } catch (err) {
      setScanError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setScanning(false);
    }
  };

  const onScanDisabledReason = () => {
    if (scanStatus === "QUEUED" || scanStatus === "SCANNING") {
      return "Inspection already running";
    }
    return null;
  };

  if (scanning && scanCurrent === null) {
    return (
      <section className="panel">
        <header className="panel-header">
          <h2 className="panel-title">Inspection</h2>
          <p className="hint">Starting deterministic inspection… checks are recorded per-file.</p>
        </header>
        <div className="panel-body">
          <p className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">Inspecting files…</p>
        </div>
      </section>
    );
  }

  const settlement = scanCurrent !== null && (
    scanCurrent.status === "COMPLETED" ||
    scanCurrent.status === "COMPLETED_WITH_ERRORS" ||
    scanCurrent.status === "FAILED"
  );

  // Package findings are ordinary findings with `fileId: null`. They are shown
  // inside PACKAGE INTELLIGENCE, next to the package check of the run that
  // produced them, and triaged there; the Findings panel keeps the per-file
  // findings. Findings from older runs are deliberately not mixed in: the panel
  // reads one run's package analysis, so it shows that run's findings.
  const packageFindings = findings.filter(
    (finding) =>
      finding.ruleId.startsWith("package.") &&
      (scanCurrent === null || finding.runId === scanCurrent.id),
  );
  const fileFindings = findings.filter(
    (finding) => !finding.ruleId.startsWith("package."),
  );

  return (
    <>
      <PageHeader
        title={delivery.name}
        intro={`For ${delivery.recipient}. Created ${formatTimestamp(delivery.createdAt)}.`}
        actions={
          <>
            <DeliveryStateChip state={delivery.state} />
            <VerdictBadge state={delivery.releaseState} />
          </>
        }
      />

      <div className="flex flex-col gap-6">
        <BriefPanel
          initial={{
            name: delivery.name,
            recipient: delivery.recipient,
            brief: delivery.brief,
            restrictedTerms: delivery.restrictedTerms,
            notes: delivery.notes,
          }}
          onSave={async (patch) => {
            await api.updateDelivery(delivery.id, patch);
            reload();
          }}
        />

        <RequirementsPanel
          deliveryId={delivery.id}
          requirements={requirements}
          files={files}
          reload={refreshAll}
        />

        <FilesPanel deliveryId={delivery.id} files={files} reload={reload} />

        {settlement ? (
          <InspectionPanel
            scanStatus={scanStatus}
            scan={scanCurrent}
            scanHistory={scanHistory}
            scanError={scanError}
            onScan={onScan}
            onScanDisabledReason={onScanDisabledReason()}
            scanning={scanning}
          />
        ) : (
          <InspectionPanel
            scanStatus={scanStatus}
            scan={null}
            scanHistory={scanHistory}
            scanError={scanError}
            onScan={onScan}
            onScanDisabledReason={onScanDisabledReason()}
            scanning={scanning}
          />
        )}

        <PackageIntelligencePanel
          deliveryId={delivery.id}
          analysis={scanCurrent?.packageAnalysis ?? null}
          findings={packageFindings}
          scanActive={scanStatus === "QUEUED" || scanStatus === "SCANNING"}
          scanStatus={scanStatus}
          hasRun={scanCurrent !== null}
          onChanged={refreshAll}
        />

        <Panel
          title="Audit trail"
          bodyClassName="p-0"
          actions={<span className="mono text-ink-3">{audit.length} events</span>}
        >
          {audit.length === 0 ? (
            <div className="panel-body">
              <p className="hint">Every change to this delivery is recorded here.</p>
            </div>
          ) : (
            <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Event</th>
                  <th scope="col">Detail</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((event) => (
                  <tr key={event.id}>
                    <td className="mono text-ink-2">{formatTimestamp(event.at)}</td>
                    <td className="text-ink-2">{AUDIT_LABELS[event.action] ?? event.action}</td>
                    <td className="text-ink-3">{event.detail || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </Panel>

        {fileFindings.length > 0 ? (
          <FindingsPanel
            deliveryId={delivery.id}
            findings={fileFindings}
            onChanged={refreshAll}
          />
        ) : packageFindings.length === 0 ? (
          <EmptyState title="No findings recorded">
            Findings appear here when a deterministic inspection of a delivered
            file produces one — each with its evidence read from the file itself.
            Zero findings only ever means nothing was found by the checks that
            actually ran.
          </EmptyState>
        ) : null}

        <ReleaseDecisionPanel
          deliveryId={delivery.id}
          scanActive={scanStatus === "QUEUED" || scanStatus === "SCANNING"}
          findings={findings}
          files={files}
          refreshKey={decisionTick}
          onVerdictChanged={refreshAll}
        />

        <ExportPanel
          deliveryId={delivery.id}
          scanActive={scanStatus === "QUEUED" || scanStatus === "SCANNING"}
          refreshKey={decisionTick}
        />

        <div className="flex items-center justify-end gap-3 border-t border-line pt-3">
          {deleting ? (
            <div
              className="flex flex-wrap items-center justify-end gap-3"
              role="alertdialog"
              aria-labelledby="delete-confirm-title"
              aria-describedby="delete-confirm-desc"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  closeDeleteConfirm();
                }
              }}
            >
              <span id="delete-confirm-title" className="sr-only">
                Delete delivery {delivery.name}
              </span>
              <span id="delete-confirm-desc" className="text-sm text-ink-2">
                Delete this delivery, its files, and its history? This cannot be undone.
              </span>
              <button ref={keepRef} type="button" className="btn btn-secondary" onClick={closeDeleteConfirm}>
                Keep delivery
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={onDelete}
                aria-label={`Delete permanently: ${delivery.name}`}
              >
                Delete permanently
              </button>
            </div>
          ) : (
            <button
              ref={deleteTriggerRef}
              type="button"
              className="btn btn-ghost"
              aria-label={`Delete delivery: ${delivery.name}`}
              onClick={() => setDeleting(true)}
            >
              Delete delivery
            </button>
          )}
        </div>
        <ErrorNote error={deleteError} />
      </div>
    </>
  );
}

/* ------------------------------ brief ------------------------------- */

function BriefPanel({
  initial,
  onSave,
}: {
  initial: Required<
    Pick<DeliveryInput, "name" | "recipient" | "brief" | "notes"> & {
      restrictedTerms: string[];
    }
  >;
  onSave: (patch: Partial<DeliveryInput>) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(initial);
  const [termsText, setTermsText] = useState(initial.restrictedTerms.join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});

  const startEdit = () => {
    setForm(initial);
    setTermsText(initial.restrictedTerms.join(", "));
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const restrictedTerms = termsText
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      await onSave({ ...form, restrictedTerms });
      setEditing(false);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
        const details = err.details as
          | { fieldErrors?: Record<string, string[] | undefined> }
          | undefined;
        if (details?.fieldErrors) setFieldErrors(details.fieldErrors);
      } else {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      setSaving(false);
    }
  };

const fieldError = (name: string) => {
    return fieldErrors[name]?.length ? (
      <p className="mt-1 text-xs text-blocked">{fieldErrors[name]!.join(" · ")}</p>
    ) : null;
  };

  return (
    <Panel
      title="Brief"
      actions={
        editing ? null : (
          <button className="btn btn-ghost" onClick={startEdit}>
            Edit
          </button>
        )
      }
    >
      <ErrorNote error={error} />
      {editing ? (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid grid-cols-2 gap-5 max-[720px]:grid-cols-1">
            <Field label="Delivery name" htmlFor="edit-name" hint="e.g. ACME branding final">
              <input
                id="edit-name"
                className="field"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                maxLength={200}
              />
              {fieldError("name")}
            </Field>
            <Field label="Recipient" htmlFor="edit-recipient" hint="Who the work is for">
              <input
                id="edit-recipient"
                className="field"
                value={form.recipient}
                onChange={(e) => setForm({ ...form, recipient: e.target.value })}
                required
                maxLength={200}
              />
              {fieldError("recipient")}
            </Field>
          </div>
          <Field label="Brief" htmlFor="edit-brief" hint="Paste the agreement">
            <textarea
              id="edit-brief"
              className="field"
              rows={5}
              value={form.brief ?? ""}
              onChange={(e) => setForm({ ...form, brief: e.target.value })}
            />
          </Field>
          <Field
            label="Restricted terms"
            htmlFor="edit-terms"
            hint="Comma-separated. These must not appear in delivered files."
          >
            <input
              id="edit-terms"
              className="field"
              value={termsText}
              onChange={(e) => setTermsText(e.target.value)}
            />
          </Field>
          <Field label="Notes" htmlFor="edit-notes" hint="Anything you want to keep alongside the delivery">
            <textarea
              id="edit-notes"
              className="field"
              rows={3}
              value={form.notes ?? ""}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>
          <div className="flex items-center gap-3 pt-1">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {initial.brief ? (
            <p className="max-w-[75ch] text-sm leading-relaxed whitespace-pre-wrap text-ink-2">
              {initial.brief}
            </p>
          ) : (
            <p className="text-sm text-ink-3">
              No brief yet. Paste the agreement so CAST can check the delivery
              against it.
            </p>
          )}
          {initial.restrictedTerms.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="hint">Restricted:</span>
              {initial.restrictedTerms.map((term) => (
                <span key={term} className="chip chip-blocked">
                  {term}
                </span>
              ))}
            </div>
          ) : null}
          {initial.notes ? (
            <p className="max-w-[75ch] text-sm leading-relaxed whitespace-pre-wrap text-ink-3">
              {initial.notes}
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

/* --------------------------- requirements ---------------------------- */

function RequirementsPanel({
  deliveryId,
  requirements,
  files,
  reload,
}: {
  deliveryId: string;
  requirements: Requirement[];
  files: StoredFile[];
  reload: () => void;
}) {
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [required, setRequired] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const add = async () => {
    if (!label.trim()) return;
    setAdding(true);
    setError(null);
    try {
      await api.addRequirements(deliveryId, [
        { label: label.trim(), description: description.trim(), required },
      ]);
      setLabel("");
      setDescription("");
      setRequired(true);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (reqId: string) => {
    setError(null);
    try {
      await api.deleteRequirement(reqId);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  return (
    <Panel
      title="Expected deliverables"
      actions={<span className="mono text-ink-3">{requirements.length} listed</span>}
    >
      <ErrorNote error={error} />
      <p className="hint mb-4">
        One entry per thing this delivery must contain. CAST checks the files
        against this list when it inspects the package.
      </p>

      {requirements.length === 0 ? (
        <EmptyState title="Nothing listed yet">
          Add what the delivery must contain — "Brand guidelines deck", "Pricing
          sheet", "Final logo in vector format". CAST checks the files against this
          list during inspection; it can tell you whether a listed deliverable is
          present, but it never marks a requirement missing or confirmed on its own.
        </EmptyState>
      ) : (
        <ul className="mb-5 flex flex-col divide-y divide-[color-mix(in_srgb,var(--color-line)_55%,transparent)]">
          {requirements.map((req) => (
            <RequirementRow
              key={req.id}
              deliveryId={deliveryId}
              requirement={req}
              files={files}
              onChanged={reload}
              onRemove={() => remove(req.id)}
            />
          ))}
        </ul>
      )}

      <form
        className="flex flex-col gap-3 border-t border-line pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-3 max-[720px]:grid-cols-1">
          <input
            className="field"
            placeholder="What must this delivery contain?"
            aria-label="Deliverable name"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={200}
          />
          <input
            className="field"
            placeholder="Notes (optional)"
            aria-label="Deliverable notes"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
          />
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
              <input
                type="checkbox"
                checked={required}
                onChange={(e) => setRequired(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-accent)]"
              />
              Must include
            </label>
            <button type="submit" className="btn btn-primary" disabled={adding || !label.trim()}>
              {adding ? "Adding…" : "Add"}
            </button>
          </div>
        </div>
      </form>
    </Panel>
  );
}

/* ------------------ requirement verification ------------------ */

const REQUIREMENT_STATUS: Record<
  Requirement["status"],
  { label: string; chip: string }
> = {
  unverified: { label: "unverified", chip: "chip" },
  matched: { label: "matched", chip: "chip chip-ready" },
  missing: { label: "missing", chip: "chip chip-blocked" },
  needs_review: { label: "needs review", chip: "chip chip-review" },
  waived: { label: "waived", chip: "chip chip-review" },
};

function RequirementRow({
  deliveryId,
  requirement,
  files,
  onChanged,
  onRemove,
}: {
  deliveryId: string;
  requirement: Requirement;
  files: StoredFile[];
  onChanged: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<
    import("../api").RequirementSuggestion["suggestions"] | null
  >(null);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestError, setSuggestError] = useState<Error | null>(null);
  const [manualFileId, setManualFileId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [confirmMissing, setConfirmMissing] = useState(false);
  const [waiverOpen, setWaiverOpen] = useState(false);
  const [waiverReason, setWaiverReason] = useState("");

  const status = REQUIREMENT_STATUS[requirement.status];
  const matchedFiles = files.filter((file) =>
    requirement.matchedFileIds.includes(file.id),
  );

  const asError = (err: unknown) =>
    err instanceof Error ? err : new Error(String(err));

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError(asError(err));
    } finally {
      setBusy(null);
    }
  };

  const loadSuggestions = async () => {
    setSuggestLoading(true);
    setSuggestError(null);
    try {
      const all = await api.suggestRequirementMatches(deliveryId);
      setSuggestions(
        all.find((entry) => entry.requirementId === requirement.id)?.suggestions ??
          [],
      );
    } catch (err) {
      setSuggestError(asError(err));
    } finally {
      setSuggestLoading(false);
    }
  };

  const confirmCandidate = (fileId: string) =>
    run(`confirm-${fileId}`, () =>
      api.matchRequirement(requirement.id, {
        fileIds: [...new Set([...requirement.matchedFileIds, fileId])],
        method: "suggestion",
      }),
    );

  const associate = () => {
    if (!manualFileId) return;
    const fileId = manualFileId;
    setManualFileId("");
    void run("manual", () =>
      api.matchRequirement(requirement.id, {
        fileIds: [...new Set([...requirement.matchedFileIds, fileId])],
        method: "manual",
      }),
    );
  };

  const removeMatch = (fileId: string) => {
    const remaining = requirement.matchedFileIds.filter((id) => id !== fileId);
    if (remaining.length > 0) {
      void run("rematch", () =>
        api.matchRequirement(requirement.id, { fileIds: remaining, method: "manual" }),
      );
    } else {
      void run("reset", () => api.resetRequirement(requirement.id));
    }
  };

  return (
    <li className="flex flex-col py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-560 text-ink">
            {requirement.label}
            <span className={status.chip}>{status.label}</span>
          </p>
          {requirement.description ? (
            <p className="mt-0.5 text-sm text-ink-2">{requirement.description}</p>
          ) : null}
          {matchedFiles.length > 0 ? (
            <p className="mt-1 text-xs text-ink-3">
              Matched to:{" "}
              <span className="mono">
                {matchedFiles.map((file) => file.name).join(", ")}
              </span>
            </p>
          ) : null}
          {requirement.status === "waived" && requirement.waiverReason ? (
            <p className="mt-1 max-w-[70ch] text-xs italic text-ink-2">
              Waived — “{requirement.waiverReason}” · {requirement.waiverActor ?? "user"}
              {requirement.waiverPolicyVersion
                ? ` · policy v${requirement.waiverPolicyVersion}`
                : ""}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <span className={requirement.required ? "chip chip-info" : "chip"}>
            {requirement.required ? "must include" : "optional"}
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setOpen((value) => !value);
              setError(null);
            }}
            aria-expanded={open}
          >
            {open ? "Close" : "Verify…"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onRemove}
          >
            Remove<span className="sr-only"> {requirement.label}</span>
          </button>
        </div>
      </div>

      {open ? (
        <div className="subpanel flex flex-col gap-3">
          <ErrorNote error={error} />

          {matchedFiles.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                Associations
              </span>
              {matchedFiles.map((file) => (
                <span key={file.id} className="chip" title={file.path}>
                  {file.name}
                  <button
                    type="button"
                    className="ml-1 text-ink-3 hover:text-ink"
                    onClick={() => removeMatch(file.id)}
                    aria-label={`Remove association with ${file.name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          {/* Suggestions — never verification, the operator confirms. */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void loadSuggestions()}
                disabled={suggestLoading}
              >
                {suggestLoading ? "Matching…" : "Suggest matches"}
              </button>
              <span className="hint">
                Filename-token candidates only. A suggestion is never proof — you
                confirm the ones that belong.
              </span>
            </div>
            {suggestError ? <ErrorNote error={suggestError} /> : null}
            {suggestions !== null ? (
              suggestions.length === 0 ? (
                <p className="hint">
                  No filename-token suggestions for this deliverable.
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {suggestions.map((candidate) => {
                    const already = requirement.matchedFileIds.includes(
                      candidate.fileId,
                    );
                    return (
                      <li
                        key={candidate.fileId}
                        className="flex flex-wrap items-center gap-2 rounded border border-line px-2 py-1.5"
                      >
                        <span className="mono text-ink-2">{candidate.fileName}</span>
                        <span className="mono text-ink-3">
                          {Math.round(candidate.score * 100)}% · {candidate.matchedTokens.join(", ")}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost ml-auto"
                          disabled={already || busy !== null}
                          onClick={() => confirmCandidate(candidate.fileId)}
                        >
                          {already
                            ? "Associated"
                            : busy === `confirm-${candidate.fileId}`
                              ? "Confirming…"
                              : "Confirm"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : null}
          </div>

          {/* Manual association */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="field w-auto max-w-64"
              value={manualFileId}
              onChange={(event) => setManualFileId(event.target.value)}
              aria-label={`Manually associate a file with ${requirement.label}`}
            >
              <option value="">Associate a file manually…</option>
              {files.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.path}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!manualFileId || busy !== null}
              onClick={associate}
            >
              {busy === "manual" ? "Associating…" : "Associate"}
            </button>
          </div>

          {/* Positioned actions */}
          {confirmMissing ? (
            <ConfirmStrip
              title="Confirm this deliverable is absent?"
              detail={
                <>
                  States on the record that the delivery cannot satisfy “
                  {requirement.label}”. A confirmed-missing <em>mandatory</em> requirement
                  blocks release until it is met or waived under policy; an optional one
                  does not.
                </>
              }
              confirmLabel="Mark missing"
              danger
              busy={busy === "missing"}
              busyLabel="Recording…"
              onConfirm={() => {
                setConfirmMissing(false);
                void run("missing", () => api.markRequirementMissing(requirement.id));
              }}
              onCancel={() => setConfirmMissing(false)}
            />
          ) : waiverOpen ? (
            <form
              className="flex flex-col gap-2 rounded border border-line px-3 py-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                const reason = waiverReason.trim();
                if (!reason) return;
                void run("waive", async () => {
                  await api.waiveRequirement(requirement.id, reason);
                  setWaiverOpen(false);
                  setWaiverReason("");
                });
              }}
            >
              <label
                className="field-label"
                htmlFor={`waiver-${requirement.id}`}
              >
                Waiver reason (required)
              </label>
              <textarea
                id={`waiver-${requirement.id}`}
                className="field"
                rows={2}
                value={waiverReason}
                onChange={(event) => setWaiverReason(event.target.value)}
                required
                minLength={1}
                maxLength={2000}
                placeholder="Why can this requirement not be met from this delivery?"
              />
              <p className="hint">
                Recorded against this requirement with your name, the time and the
                policy version in effect. A waiver never deletes the requirement — it
                states, on the record, that it ships unmet.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy === "waive" || waiverReason.trim().length === 0}
                >
                  {busy === "waive" ? "Recording…" : "Record waiver"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy === "waive"}
                  onClick={() => setWaiverOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {requirement.status !== "missing" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirmMissing(true)}
                >
                  Mark missing
                </button>
              ) : null}
              {requirement.status !== "needs_review" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("review", () =>
                      api.markRequirementNeedsReview(requirement.id),
                    )
                  }
                >
                  {busy === "review" ? "Flagging…" : "Needs review"}
                </button>
              ) : null}
              {requirement.status !== "waived" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setWaiverOpen(true)}
                >
                  Waive…
                </button>
              ) : null}
              {requirement.status !== "unverified" ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("reset", () => api.resetRequirement(requirement.id))
                  }
                >
                  {busy === "reset" ? "Resetting…" : "Reset to unverified"}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

/* ------------------------------- files ------------------------------- */

/** Detected type each of these extensions must have. shortcut: four common types only, extend when needed. */
const EXPECTED_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

function FilesPanel({
  deliveryId,
  files,
  reload,
}: {
  deliveryId: string;
  files: StoredFile[];
  reload: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [lastUpload, setLastUpload] = useState<UploadResult[] | null>(null);
 const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailId, setCopyFailId] = useState<string | null>(null);

  const doUpload = async (fileList: FileList | File[]) => {
    const list = Array.from(fileList);
    if (list.length === 0) return;
    setUploading(true);
    setError(null);
    setLastUpload(null);
    try {
      const results = await api.uploadFiles(deliveryId, list);
      setLastUpload(results);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : err instanceof Error ? err : new Error(String(err)));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
      if (folderRef.current) folderRef.current.value = "";
    }
  };

  const removeFile = async (fileId: string) => {
    setError(null);
    try {
      await api.deleteFile(deliveryId, fileId);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const copyHash = async (file: StoredFile) => {
    const ok = await copyText(file.sha256);
    if (ok) {
      setCopiedId(file.id);
      setCopyFailId(null);
      setTimeout(() => setCopiedId(null), 1200);
    } else {
      setCopyFailId(file.id);
    }
  };

  const duplicates = lastUpload?.filter((r) => r.duplicate).length ?? 0;
  const sanitized = lastUpload?.filter((r) => r.nameSanitized).length ?? 0;
  // Import-time warnings, read only from fields the import response already carries.
  const importNotices = (lastUpload ?? []).flatMap((r) => {
    const { name, size, extension, format } = r.file;
    if (size === 0) return [`${name} is empty (0 bytes). There is nothing in it to inspect.`];
    const expected = extension ? EXPECTED_MIME[extension] : undefined;
    if (expected && format !== expected) {
      return [`${name} ends in .${extension} but its content does not look like one. Inspection will say what it could read.`];
    }
    return [];
  });

  return (
    <Panel
      title="Delivered files"
      actions={<span className="mono text-ink-3">{files.length} stored</span>}
    >
      <ErrorNote error={error} />

      {lastUpload ? (
        <p className="mb-4 text-sm text-ink-2" role="status">
          {lastUpload.length} file{lastUpload.length === 1 ? "" : "s"} imported
          {duplicates > 0 ? ` · ${duplicates} duplicate${duplicates === 1 ? "" : "s"} flagged` : ""}
          {sanitized > 0 ? ` · ${sanitized} unsafe name${sanitized === 1 ? "" : "s"} corrected` : ""}.
        </p>
      ) : null}
      {importNotices.length > 0 ? (
        <div className="mb-4 rounded border border-review/40 bg-review/10 px-3 py-2 text-sm text-ink" role="status" data-testid="import-notices">
          <ul className="flex flex-col gap-1">
            {importNotices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {files.length === 0 ? (
        <div className="mb-5">
          <EmptyState title="No files imported yet">
            Drop the delivered files here — PDFs, decks, spreadsheets, images.
            Nothing is executed, and each file is hashed on arrival.
          </EmptyState>
        </div>
      ) : null}

      <div
        className={`dropzone mb-5 ${uploading ? "opacity-60" : ""}`}
        data-dragging={dragging}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void doUpload(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => e.target.files && void doUpload(e.target.files)}
        />
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
        >
          {uploading ? "Importing…" : "Choose files"}
        </button>
        <input
          ref={folderRef}
          type="file"
          multiple
          className="sr-only"
          aria-hidden="true"
          tabIndex={-1}
          data-testid="folder-input"
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => e.target.files && void doUpload(e.target.files)}
        />
        <button
          type="button"
          className="btn btn-secondary ml-2"
          onClick={() => folderRef.current?.click()}
          disabled={uploading}
        >
          Choose folder
        </button>
        <p className="mt-2 text-sm text-ink-3">or drop them here</p>
      </div>

      {files.length > 0 ? (
        <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Format</th>
              <th scope="col">Size</th>
              <th scope="col">SHA-256</th>
              <th scope="col">Status</th>
              <th scope="col">Imported</th>
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr key={file.id}>
                <td>
                  <p className="font-530 text-ink">{file.name}</p>
                  {file.path !== file.name ? (
                    <p className="mono text-ink-3">{file.path}</p>
                  ) : null}
                  {file.error ? <p className="mt-0.5 text-xs text-blocked">{file.error}</p> : null}
                </td>
                <td className="mono text-ink-2">{formatMime(file.format)}</td>
                <td className="mono text-ink-2">{formatBytes(file.size)}</td>
                <td>
                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      className="mono text-ink-3 hover:text-accent"
                      title={`Click to copy the full SHA-256: ${file.sha256}`}
                      aria-label={`${copiedId === file.id ? "copied" : shortHash(file.sha256)} - Copy SHA-256 for ${file.name}`}
                      onClick={() => void copyHash(file)}
                    >
                      {copiedId === file.id ? "copied" : shortHash(file.sha256)}
                    </button>
                    <span className="sr-only" role="status" aria-live="polite">
                      {copiedId === file.id
                        ? "SHA-256 copied"
                        : copyFailId === file.id
                          ? "Could not copy SHA-256 — clipboard unavailable"
                          : ""}
                    </span>
                    {copyFailId === file.id ? (
                      <span className="text-xs text-blocked">Clipboard unavailable — copy failed.</span>
                    ) : null}
                  </div>
                </td>
                <td>
                  <FileStatusChip status={file.status} />
                </td>
                <td className="mono text-ink-2">{formatTimestamp(file.importedAt)}</td>
                <td>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void removeFile(file.id)}
                  >
                    Remove<span className="sr-only"> {file.name}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </Panel>
  );
}