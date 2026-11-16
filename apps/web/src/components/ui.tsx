import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import type { Delivery, ReleaseState, StoredFile } from "@cast/shared";
import {
  CheckStatus,
  FileStatus,
  ScanLifecycle,
} from "@cast/shared";

/**
 * Shared component vocabulary. One shape per concept, identical everywhere —
 * see styles.css for the underlying classes.
 */

export function Panel({
  title,
  actions,
  children,
  bodyClassName,
  testId,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
  /** Stable hook for browser verification; never used for styling. */
  testId?: string;
}) {
  return (
    <section className="panel" data-testid={testId}>
      {(title || actions) && (
        <header className="panel-header">
          <h2
            className="panel-title"
            data-testid={testId ? `${testId}-title` : undefined}
          >
            {title}
          </h2>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      )}
      <div className={bodyClassName ?? "panel-body"}>{children}</div>
    </section>
  );
}

export function ErrorNote({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <div className="error-note" role="alert">
      {error.message}
    </div>
  );
}

/** Empty state that teaches the interface — never "nothing here". */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 py-10 text-left">
      <p className="text-base font-640 text-ink">{title}</p>
      <p className="max-w-[52ch] text-sm leading-relaxed text-ink-2">{children}</p>
      {action}
    </div>
  );
}

export function TableSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-5" />
      ))}
    </div>
  );
}

/* ------------------------- verdicts & states ------------------------- */

const RELEASE_LABEL: Record<ReleaseState, string> = {
  ready: "Ready to release",
  needs_review: "Needs review",
  blocked: "Blocked",
  not_scanned: "Not scanned yet",
};

export function VerdictBadge({ state }: { state: ReleaseState | null }) {
  if (state === null) {
    return <span className="verdict verdict-pending">Not evaluated</span>;
  }
  const cls =
    state === "ready"
      ? "verdict-ready"
      : state === "needs_review"
        ? "verdict-review"
        : state === "blocked"
          ? "verdict-blocked"
          : "verdict-pending";
  return <span className={`verdict ${cls}`}>{RELEASE_LABEL[state]}</span>;
}

const DELIVERY_STATE_LABEL: Record<Delivery["state"], string> = {
  draft: "Draft",
  imported: "Imported",
  inspecting: "Inspecting",
  inspected: "Inspected",
  released: "Released",
};

export function DeliveryStateChip({ state }: { state: Delivery["state"] }) {
  const cls =
    state === "released" ? "chip chip-ready" : state === "inspecting" ? "chip chip-info" : "chip";
  return <span className={cls}>{DELIVERY_STATE_LABEL[state]}</span>;
}

const FILE_STATUS_LABEL: Record<StoredFile["status"], string> = {
  [FileStatus.Pending]: "pending",
  [FileStatus.Stored]: "stored",
  [FileStatus.Rejected]: "rejected",
  [FileStatus.Inspected]: "inspected",
  [FileStatus.Unsupported]: "unsupported",
};

export function FileStatusChip({ status }: { status: StoredFile["status"] }) {
  const cls =
    status === FileStatus.Rejected || status === FileStatus.Unsupported
      ? "chip chip-blocked"
      : status === FileStatus.Inspected
        ? "chip chip-ready"
        : "chip";
  return <span className={cls}>{FILE_STATUS_LABEL[status]}</span>;
}

/* ------------------------------ scan states --------------------------- */

const SCAN_STATE_LABEL: Record<ScanLifecycle, string> = {
  [ScanLifecycle.NotScanned]: "Not scanned",
  [ScanLifecycle.Queued]: "Queued",
  [ScanLifecycle.Scanning]: "Scanning",
  [ScanLifecycle.Completed]: "Inspected completely",
  [ScanLifecycle.CompletedWithErrors]: "Inspected with gaps",
  [ScanLifecycle.Failed]: "Scan failed",
};

const SCAN_STATE_CLS: Record<ScanLifecycle, string> = {
  [ScanLifecycle.NotScanned]: "chip",
  [ScanLifecycle.Queued]: "chip chip-info",
  [ScanLifecycle.Scanning]: "chip chip-info",
  [ScanLifecycle.Completed]: "chip chip-ready",
  [ScanLifecycle.CompletedWithErrors]: "chip chip-review",
  [ScanLifecycle.Failed]: "chip chip-blocked",
};

export function ScanStateChip({ status }: { status: ScanLifecycle }) {
  return <span className={SCAN_STATE_CLS[status]}>{SCAN_STATE_LABEL[status]}</span>;
}

const CHECK_STATUS_LABEL: Record<CheckStatus, string> = {
  [CheckStatus.Passed]: "PASSED",
  [CheckStatus.Findings]: "FINDINGS",
  [CheckStatus.Unsupported]: "UNSUPPORTED",
  [CheckStatus.Skipped]: "SKIPPED",
  [CheckStatus.Failed]: "FAILED",
};

const CHECK_STATUS_CLS: Record<CheckStatus, string> = {
  [CheckStatus.Passed]: "chip chip-ready",
  [CheckStatus.Findings]: "chip chip-review",
  [CheckStatus.Unsupported]: "chip chip-blocked",
  [CheckStatus.Skipped]: "chip chip-info",
  [CheckStatus.Failed]: "chip chip-blocked",
};

/** One check's execution status. Never rendered as a pass unless it is one. */
export function CheckStatusChip({ status }: { status: CheckStatus }) {
  return (
    <span className={CHECK_STATUS_CLS[status]}>{CHECK_STATUS_LABEL[status]}</span>
  );
}

/**
 * Inline confirmation strip for consequential actions. Focus moves to the
 * confirm control when it appears; cancel restores intent without acting.
 * Used wherever the workspace asks before an irreversible or policy-bearing
 * step — waivers, confirmed-missing, deletions.
 */
export function ConfirmStrip({
  title,
  detail,
  confirmLabel,
  busy,
  busyLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  detail?: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  busyLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmRef.current?.focus();
  }, []);
  return (
    <div className="confirm-strip" role="alert">
      <div className="min-w-0">
        <p className="text-sm font-560 text-ink">{title}</p>
        {detail ? (
          <div className="mt-0.5 text-xs leading-relaxed text-ink-2">{detail}</div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          ref={confirmRef}
          type="button"
          className={danger ? "btn btn-danger" : "btn btn-primary"}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? (busyLabel ?? "Working…") : confirmLabel}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ----------------------------- form bits ----------------------------- */

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint ? <p className="hint mt-1">{hint}</p> : null}
    </div>
  );
}
