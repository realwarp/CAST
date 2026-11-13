import { useState } from "react";
import { api, ApiError, type DecisionView } from "../api";
import { useAsync } from "../hooks";
import { formatTimestamp } from "../format";
import { ErrorNote, Panel } from "../components/ui";
import type { DecisionRecord, ReleaseDecisionStatus } from "@cast/shared";

/**
 * Release decision panel (Phase 3).
 *
 * Everything shown here is derived from the deterministic engine over
 * persisted evidence: the operator reads the verdict, the reasons behind
 * it, and exactly what must happen next. No verdict is chosen in the
 * browser — this panel can only trigger evaluation and display the record.
 *
 * History is append-only. A decision is only meaningful against the
 * delivery as it exists right now, so the panel tracks freshness and
 * insists on re-evaluation after any change.
 */

const STATUS_META: Record<
  ReleaseDecisionStatus,
  { label: string; cls: string; intro: string }
> = {
  ready: {
    label: "Ready to release",
    cls: "verdict verdict-ready",
    intro:
      "Every settled requirement and inspection condition this policy demands is met.",
  },
  needs_review: {
    label: "Needs review",
    cls: "verdict verdict-review",
    intro:
      "The inspection settled, but something needs a human decision before this can ship.",
  },
  blocked: {
    label: "Blocked",
    cls: "verdict verdict-blocked",
    intro:
      "A condition in the release policy is not met. Each blocking condition is listed below.",
  },
  not_evaluated: {
    label: "Not evaluated",
    cls: "verdict verdict-pending",
    intro:
      "No settled inspection exists for this delivery, so there is nothing to decide yet.",
  },
};

export function DecisionVerdict({ status }: { status: ReleaseDecisionStatus }) {
  const meta = STATUS_META[status];
  return <span className={meta.cls}>{meta.label}</span>;
}

function GroupCounts({
  label,
  group,
}: {
  label: string;
  group: DecisionRecord["requirementCompletion"]["required"];
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
      <span className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
        {label}
      </span>
      <span className="mono text-ink-2">
        {group.matched} matched · {group.waived} waived · {group.missing} missing ·{" "}
        {group.needsReview} needs review · {group.unverified} unverified
      </span>
    </div>
  );
}

export function ReleaseDecisionPanel({
  deliveryId,
  scanActive,
  refreshKey,
  onVerdictChanged,
}: {
  deliveryId: string;
  /** True while a scan is QUEUED or SCANNING — the engine refuses to decide. */
  scanActive: boolean;
  /** Bumped by the workspace whenever persisted evidence changes. */
  refreshKey: number;
  /** Called after a new decision is recorded so the rest of the workspace refreshes. */
  onVerdictChanged: () => void;
}) {
  const [tick, setTick] = useState(0);
  const [evaluating, setEvaluating] = useState(false);
  const [evaluateError, setEvaluateError] = useState<Error | null>(null);

  const {
    data: view,
    loading,
    error,
  } = useAsync<DecisionView>(
    () => api.getDecision(deliveryId),
    [deliveryId, tick, refreshKey],
  );
  const { data: history } = useAsync<DecisionRecord[]>(
    () => api.getDecisionHistory(deliveryId),
    [deliveryId, tick, refreshKey],
  );

  const evaluate = async () => {
    setEvaluating(true);
    setEvaluateError(null);
    try {
      await api.evaluateDelivery(deliveryId);
      setTick((t) => t + 1);
      onVerdictChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setEvaluateError(
          new Error(
            "An inspection of this delivery is queued or running. The release engine only consumes settled evidence — evaluate once it finishes.",
          ),
        );
      } else {
        setEvaluateError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      setEvaluating(false);
    }
  };

  const decision = view?.decision ?? null;
  const freshness = view?.freshness ?? null;
  const stale = decision !== null && freshness !== null && !freshness.current;
  const meta = decision ? STATUS_META[decision.status] : null;

  return (
    <Panel
      title="Release decision"
      actions={
        decision ? (
          <span className="mono text-ink-3">policy v{decision.policyVersion}</span>
        ) : undefined
      }
    >
      <ErrorNote error={error} />
      {loading && !view ? (
        <div className="skeleton h-28" />
      ) : (
        <div className="flex flex-col gap-5">
          {/* Verdict row ---------------------------------------------- */}
          <div
            className="flex flex-wrap items-center gap-3"
            data-testid="decision-current-verdict"
          >
            <DecisionVerdict status={decision?.status ?? "not_evaluated"} />
            {decision?.runNumber !== null && decision?.runNumber !== undefined ? (
              <span className="text-xs text-ink-3">
                from inspection run <span className="mono">#{decision.runNumber}</span>
                {decision.runStatus ? (
                  <>
                    {" "}
                    · <span className="mono">{decision.runStatus}</span>
                  </>
                ) : null}
              </span>
            ) : null}
            {decision ? (
              <span className="text-xs text-ink-3">
                evaluated {formatTimestamp(decision.evaluatedAt)}
              </span>
            ) : null}
          </div>

          <p className="max-w-[75ch] text-sm leading-relaxed text-ink-2">
            {meta?.intro}
          </p>

          {/* Stale warning --------------------------------------------- */}
          {stale ? (
            <div className="error-note" role="alert">
              <strong className="font-560">Stale decision.</strong> The delivery changed
              after this decision was recorded — a file was added or removed, a
              requirement was re-verified, or a finding was triaged. Re-evaluate before
              relying on it.
            </div>
          ) : null}

          {/* Evaluate -------------------------------------------------- */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void evaluate()}
              disabled={evaluating || scanActive}
              title={
                scanActive
                  ? "Inspection must settle before the engine can decide"
                  : undefined
              }
            >
              {evaluating
                ? "Evaluating…"
                : decision
                  ? "Re-evaluate delivery"
                  : "Evaluate delivery"}
            </button>
            {scanActive ? (
              <span className="hint">
                Inspection is in flight — evaluation unlocks when it settles.
              </span>
            ) : (
              <span className="hint">
                Deterministic policy over persisted inspection, coverage and triage.
                Nothing here is inferred in the browser.
              </span>
            )}
          </div>
          {evaluateError ? <ErrorNote error={evaluateError} /> : null}

          {decision ? (
            <>
              {/* Requirement completion --------------------------------- */}
              <CompletionMeter decision={decision} />

              {/* Why + blocking conditions ------------------------------- */}
              {decision.blockingConditions.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-blocked">
                    Blocked because
                  </p>
                  <ul className="flex flex-col gap-1.5">
                    {decision.blockingConditions.map((reason, index) => (
                      <li
                        key={`${reason.code}-${index}`}
                        className="rounded border border-[color-mix(in_srgb,var(--color-blocked)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-blocked)_6%,transparent)] px-3 py-2 text-xs leading-relaxed text-ink-2"
                      >
                        <span className="mono mr-2 text-blocked">{reason.code}</span>
                        {reason.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {decision.reviewItems.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-review">
                    Needs your decision
                  </p>
                  <ul className="flex flex-col gap-1.5">
                    {decision.reviewItems.map((reason, index) => (
                      <li
                        key={`${reason.code}-${index}`}
                        className="rounded border border-[color-mix(in_srgb,var(--color-review)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-review)_6%,transparent)] px-3 py-2 text-xs leading-relaxed text-ink-2"
                      >
                        <span className="mono mr-2 text-review">{reason.code}</span>
                        {reason.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Unverified areas --------------------------------------- */}
              {decision.unverifiedAreas.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                    Not verified — what CAST could not establish
                  </p>
                  <ul className="flex flex-col gap-1">
                    {decision.unverifiedAreas.map((area, index) => (
                      <li
                        key={`${area.fileId ?? "package"}-${area.capability ?? "cap"}-${index}`}
                        className="text-xs leading-relaxed text-ink-2"
                      >
                        <span className="mono text-ink-2">
                          {area.fileName ?? area.fileId ?? "package"}
                        </span>
                        {area.capability ? (
                          <>
                            {" · "}
                            <span className="mono">{area.capability}</span>
                          </>
                        ) : null}
                        {area.status ? (
                          <>
                            {" · "}
                            {area.status}
                          </>
                        ) : null}
                        {" — "}
                        {area.message}
                        {area.detail ? (
                          <span className="text-ink-3"> ({area.detail})</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Accepted exceptions -------------------------------------- */}
              {decision.exceptions.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                    Accepted exceptions in effect
                  </p>
                  <ul className="flex flex-col gap-1">
                    {decision.exceptions.map((exception) => (
                      <li
                        key={exception.fingerprint}
                        className="text-xs leading-relaxed text-ink-2"
                      >
                        <span className="mono text-ink-2">{exception.ruleId}</span>
                        <span className="text-ink-3">
                          {" "}
                          · accepted by {exception.actor} ·{" "}
                          {formatTimestamp(exception.decidedAt)}
                        </span>
                        <br />
                        <span className="text-ink-2">“{exception.reason}”</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : null}

          {/* History ----------------------------------------------------- */}
          <DecisionHistory
            history={history ?? []}
            currentId={
              freshness?.current && decision ? decision.id : null
            }
          />

          <p className="hint border-t border-line pt-3">
            CAST reports only what its inspection established. It cannot certify a
            delivery as safe — absence of findings is not proof of absence of problems,
            and every limitation above is real.
          </p>
        </div>
      )}
    </Panel>
  );
}

function CompletionMeter({ decision }: { decision: DecisionRecord }) {
  const { required, optional } = decision.requirementCompletion;
  const pct =
    required.total === 0 ? 0 : Math.round((required.satisfied / required.total) * 100);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
          Required deliverables
        </span>
        <span className="mono text-ink-2">
          {required.satisfied} of {required.total} satisfied
        </span>
      </div>
      <div
        className="meter"
        role="progressbar"
        aria-valuenow={required.satisfied}
        aria-valuemin={0}
        aria-valuemax={required.total}
        aria-label="Required deliverables satisfied"
      >
        <div className="meter-fill" style={{ width: `${pct}%` }} />
      </div>
      <GroupCounts label="required" group={required} />
      {optional.total > 0 ? <GroupCounts label="optional" group={optional} /> : null}
    </div>
  );
}

function DecisionHistory({
  history,
  currentId,
}: {
  history: DecisionRecord[];
  /** Id of the decision that is current right now, or null when none is. */
  currentId: string | null;
}) {
  if (history.length === 0) {
    return (
      <p className="hint">
        No evaluation recorded yet. Every evaluation is appended here — decisions are
        never overwritten.
      </p>
    );
  }
  const rows = [...history].reverse(); // newest first
  return (
    <div>
      <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
        Decision history · {history.length} {history.length === 1 ? "record" : "records"}
      </p>
      <div className="table-scroll max-h-72">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Verdict</th>
              <th scope="col">Run</th>
              <th scope="col">Policy</th>
              <th scope="col">Position</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((record) => (
              <tr
                key={record.id}
                className={record.id === currentId ? "row-current" : undefined}
              >
                <td className="mono text-ink-2">{formatTimestamp(record.evaluatedAt)}</td>
                <td>
                  <DecisionVerdict status={record.status} />
                </td>
                <td className="mono text-ink-2">
                  {record.runNumber !== null ? `#${record.runNumber}` : "—"}
                </td>
                <td className="mono text-ink-2">v{record.policyVersion}</td>
                <td>
                  {record.id === currentId ? (
                    <span className="chip chip-info">current</span>
                  ) : (
                    <span className="text-ink-3">historical</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint mt-1.5">
        Append-only. Changing the delivery — files, requirements, triage — invalidates
        the current decision; only re-evaluation can produce a fresh one.
      </p>
    </div>
  );
}
