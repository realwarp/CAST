import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Finding, Requirement, StoredFile } from "@cast/shared";
import { api, ApiError, type DeliveryInput, type UploadResult } from "../api";
import { useAsync, copyText, usePoll } from "../hooks";
import { formatBytes, formatMime, formatTimestamp, shortHash } from "../format";
import { PageHeader } from "../components/AppShell";
import {
  CheckStatusChip,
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

const AUDIT_LABELS: Record<string, string> = {
  delivery_created: "Delivery created",
  delivery_updated: "Delivery edited",
  file_imported: "File imported",
  file_removed: "File removed",
  file_rejected_duplicate: "Duplicate content rejected",
  requirements_added: "Requirements added",
  requirement_updated: "Requirement edited",
  requirement_removed: "Requirement removed",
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
  const permanentDeleteRef = useRef<HTMLButtonElement>(null);

  // When the destructive confirm row appears, move keyboard focus to it.
  useEffect(() => {
    if (deleting) {
      permanentDeleteRef.current?.focus();
    }
  }, [deleting]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<Error | null>(null);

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

  if (loading) {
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
      navigate("/deliveries");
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

      <div className="mb-6 flex items-center justify-end gap-3">
        {deleting ? (
          <div className="flex items-center gap-3" role="status">
            <span className="text-sm text-ink-2">
              Delete this delivery, its files, and its history?
            </span>
            <button ref={permanentDeleteRef} className="btn btn-danger" onClick={onDelete}>
              Delete permanently
            </button>
            <button className="btn btn-ghost" onClick={() => setDeleting(false)}>
              Keep
            </button>
          </div>
        ) : (
          <button className="btn btn-ghost" onClick={() => setDeleting(true)}>
            Delete delivery
          </button>
        )}
      </div>
      <ErrorNote error={deleteError} />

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

        <RequirementsPanel deliveryId={delivery.id} requirements={requirements} reload={reload} />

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

        {findings.length > 0 ? (
          <FindingsPanel findings={findings} />
        ) : (
          <EmptyState title="No findings recorded">
            Findings appear here when a deterministic inspection of a delivered
            file produces one — each with its evidence read from the file itself.
            Zero findings only ever means nothing was found by the checks that
            actually ran.
          </EmptyState>
        )}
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
  reload,
}: {
  deliveryId: string;
  requirements: Requirement[];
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
          sheet", "Final logo in vector format". Missing deliverables surface as
          findings during inspection.
        </EmptyState>
      ) : (
        <ul className="mb-5 flex flex-col divide-y divide-[color-mix(in_srgb,var(--color-line)_55%,transparent)]">
          {requirements.map((req) => (
            <li key={req.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-560 text-ink">{req.label}</p>
                {req.description ? (
                  <p className="mt-0.5 text-sm text-ink-2">{req.description}</p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={req.required ? "chip chip-info" : "chip"}>
                  {req.required ? "must include" : "optional"}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => remove(req.id)}
                >
                  Remove<span className="sr-only"> {req.label}</span>
                </button>
              </div>
            </li>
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

/* ------------------------------- files ------------------------------- */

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
                      aria-label={`Copy SHA-256 for ${file.name}`}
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