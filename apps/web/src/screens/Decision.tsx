import { useState } from "react";
import { api, ApiError, type DecisionView } from "../api";
import { useAsync } from "../hooks";
import { formatTimestamp, reasonLabel } from "../format";
import { ErrorNote, Panel } from "../components/ui";
import type { DecisionRecord, Finding, FindingDecisionRecord, ReleaseDecisionStatus } from "@cast/shared";
import { SEVERITY_ORDER } from "@cast/shared";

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
    label: "Ready",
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
  findings = [],
  files = [],
}: {
  /** Persisted findings of this delivery, used to name what each decision row is about. */
  findings?: Finding[];
  /** The delivery's file inventory, used to resolve file ids to names. */
  files?: Array<{ id: string; name: string }>;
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
  const { data: triage } = useAsync<FindingDecisionRecord[]>(
    () => api.listFindingDecisions(deliveryId),
    [deliveryId, tick, refreshKey],
  );
  const decisionContext: DecisionContext = { findings, files, triage: triage ?? [] };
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
      <ErrorNote error={error} onRetry={() => setTick((t) => t + 1)} />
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

          {decision ? (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
              <span className="text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">State at a glance</span>
              <span className="mono text-ink-2">
                {decision.blockingConditions.length} blocking condition(s) ·{" "}
                {decision.reviewItems.length} review item(s) ·{" "}
                {decision.unverifiedAreas.length} not verified ·{" "}
                {decision.exceptions.length} accepted exception(s)
              </span>
            </div>
          ) : null}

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
          {evaluateError ? <ErrorNote error={evaluateError} onRetry={() => void evaluate()} /> : null}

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
                    {decision.blockingConditions.map((reason, index) =>
                      reason.refs.findingIds.length > 0 ? (
                        <FindingReasonRow
                          key={`${reason.code}-${index}`}
                          row={resolveFindingRow(reason, decisionContext)}
                          tone="blocked"
                        />
                      ) : (
                        <li
                          key={`${reason.code}-${index}`}
                          className="rounded border border-[color-mix(in_srgb,var(--color-blocked)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-blocked)_6%,transparent)] px-3 py-2 text-xs leading-relaxed text-ink-2"
                        >
                          <span className="mr-2 font-560 text-blocked">{reasonLabel(reason.code)}</span>
                          {reason.message}
                          <span className="mono ml-2 text-ink-3">{reason.code}</span>
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              ) : null}

              {decision.reviewItems.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-review">
                    Needs your decision · {decision.reviewItems.length}
                  </p>
                  <GroupedReviewItems items={decision.reviewItems} context={decisionContext} />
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

type DecisionReasonItem = DecisionRecord["reviewItems"][number];

const SEVERITY_CHIP: Record<string, string> = {
  critical: "chip chip-blocked",
  high: "chip chip-blocked",
  medium: "chip chip-review",
  low: "chip chip-info",
  informational: "chip",
};

const TRIAGE_WORD: Record<FindingDecisionRecord["kind"], string> = {
  resolved: "resolved",
  dismissed: "dismissed",
  accepted_risk: "accepted risk",
};

/** Lookup data that lets a decision row name the finding and its files. */
export interface DecisionContext {
  findings: Finding[];
  files: Array<{ id: string; name: string }>;
  /** Triage records, any order. */
  triage: FindingDecisionRecord[];
}

interface ResolvedFindingRow {
  reason: DecisionReasonItem;
  /** Null when the reason's finding id is not in the persisted findings. */
  finding: Finding | null;
  findingId: string | null;
  fileNames: string[];
  /** Participating file ids that are not in the current file inventory. */
  unknownFiles: number;
  latestTriage: FindingDecisionRecord["kind"] | null;
}

function resolveFindingRow(reason: DecisionReasonItem, ctx: DecisionContext): ResolvedFindingRow {
  const findingId = reason.refs.findingIds[0] ?? null;
  const finding = findingId ? (ctx.findings.find((f) => f.id === findingId) ?? null) : null;
  const nameById = new Map(ctx.files.map((f) => [f.id, f.name]));

  const fileNames: string[] = [];
  let unknownFiles = 0;
  if (finding) {
    // Participating files: the finding's own file, plus every file named in its
    // evidence (a package-level finding has fileId null and lists its files there).
    const ids = new Set<string>();
    if (finding.fileId) ids.add(finding.fileId);
    for (const e of finding.evidence) ids.add(e.fileId);
    for (const id of ids) {
      const name = nameById.get(id) ?? (id === finding.fileId ? finding.fileName : null);
      if (name) fileNames.push(name);
      else unknownFiles += 1;
    }
    fileNames.sort((a, b) => a.localeCompare(b));
  }

  const records = findingId
    ? ctx.triage
        .filter((t) => t.findingId === findingId)
        .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt))
    : [];
  return {
    reason,
    finding,
    findingId,
    fileNames,
    unknownFiles,
    latestTriage: records.length > 0 ? records[records.length - 1]!.kind : null,
  };
}

function shortId(id: string): string {
  return id.slice(0, 8);
}

/** Move keyboard focus to a finding's own row (where evidence and triage live). */
function goToFinding(findingId: string) {
  const row = document.getElementById(`finding-${findingId}`);
  if (!row) return;
  row.scrollIntoView({ block: "center" });
  row.querySelector<HTMLButtonElement>("button")?.focus();
}

function FindingReasonRow({
  row,
  tone,
}: {
  row: ResolvedFindingRow;
  tone: "review" | "blocked";
}) {
  const { reason, finding, findingId, fileNames, unknownFiles, latestTriage } = row;
  const toneCls =
    tone === "blocked"
      ? "border-[color-mix(in_srgb,var(--color-blocked)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-blocked)_6%,transparent)]"
      : "border-[color-mix(in_srgb,var(--color-review)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-review)_6%,transparent)]";
  const decided = latestTriage !== null;
  return (
    <li
      className={`rounded border px-3 py-2 text-xs leading-relaxed text-ink-2 ${toneCls} ${decided ? "opacity-80" : ""}`}
      data-testid="decision-finding-row"
      data-severity={finding?.severity ?? "unmapped"}
      data-triaged={decided ? "yes" : "no"}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {finding ? (
          <span className={SEVERITY_CHIP[finding.severity] ?? "chip"}>{finding.severity}</span>
        ) : (
          <span className="chip">unmapped</span>
        )}
        {decided ? (
          <span className="chip" title="A triage decision is recorded. Re-evaluate to apply it to the release decision.">
            decided: {TRIAGE_WORD[latestTriage]} - re-evaluate to apply
          </span>
        ) : (
          <span className="chip chip-review">unresolved</span>
        )}
        {finding ? <span className="mono text-ink-3">{finding.ruleId}</span> : null}
        {findingId && finding ? (
          <button
            type="button"
            className="btn btn-ghost ml-auto"
            onClick={() => goToFinding(findingId)}
            aria-label={`Go to finding ${finding.ruleId} to review evidence and triage`}
          >
            Go to finding
          </button>
        ) : null}
      </div>
      {finding ? (
        <>
          <p className="mt-1 text-sm font-560 text-ink [overflow-wrap:anywhere]">{finding.title}</p>
          <p className="mt-0.5 break-words">
            <span className="text-ink-3">{finding.fileId ? "File: " : "Package-level, files: "}</span>
            {fileNames.length > 0 ? (
              <span className="mono break-all text-ink-2">{fileNames.join(", ")}</span>
            ) : (
              <span className="italic text-ink-3">no file names available</span>
            )}
            {unknownFiles > 0 ? (
              <span className="text-ink-3"> (+{unknownFiles} not in the current file list)</span>
            ) : null}
          </p>
          <p className="mt-0.5 max-w-[85ch] text-ink-3 [overflow-wrap:anywhere]">{finding.explanation}</p>
          {finding.limitation ? (
            <p className="mt-0.5 italic text-ink-3 [overflow-wrap:anywhere]">limitation: {finding.limitation}</p>
          ) : null}
        </>
      ) : (
        <p className="mt-1 [overflow-wrap:anywhere]">{reason.message}</p>
      )}
      <p className="mt-1 text-ink-3">
        {reasonLabel(reason.code)}
        <span className="mono">
          {" "}
          ({reason.code}
          {findingId ? `, finding ${shortId(findingId)}` : ""})
        </span>
        {!finding && findingId ? " - not found in the persisted findings" : ""}
      </p>
    </li>
  );
}

/** Severity rank: lower = more severe. Unmapped rows sort after every real severity. */
function severityRank(row: ResolvedFindingRow): number {
  if (!row.finding) return SEVERITY_ORDER.length;
  const i = SEVERITY_ORDER.indexOf(row.finding.severity);
  return i === -1 ? SEVERITY_ORDER.length : i;
}

function FindingReasonList({
  items,
  context,
  tone,
}: {
  items: DecisionReasonItem[];
  context: DecisionContext;
  tone: "review" | "blocked";
}) {
  const rows = items.map((r) => resolveFindingRow(r, context));
  // Severity first, then unresolved before decided, then rule, file, id: stable and predictable.
  rows.sort(
    (a, b) =>
      severityRank(a) - severityRank(b) ||
      Number(a.latestTriage !== null) - Number(b.latestTriage !== null) ||
      (a.finding?.ruleId ?? "").localeCompare(b.finding?.ruleId ?? "") ||
      a.fileNames.join(",").localeCompare(b.fileNames.join(",")) ||
      (a.findingId ?? "").localeCompare(b.findingId ?? ""),
  );
  const buckets = new Map<number, ResolvedFindingRow[]>();
  for (const row of rows) {
    const k = severityRank(row);
    buckets.set(k, [...(buckets.get(k) ?? []), row]);
  }
  return (
    <div className="flex flex-col gap-3">
      {[...buckets.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([rank, group]) => {
          const label = rank < SEVERITY_ORDER.length ? SEVERITY_ORDER[rank]! : "not mapped to a persisted finding";
          const open = group.filter((g) => g.latestTriage === null).length;
          return (
            <div key={rank} role="group" aria-label={`${label} findings`}>
              <p className="mb-1 text-2xs font-590 uppercase tracking-[0.09em] text-ink-3">
                {label} · {group.length}
                {open !== group.length ? ` (${open} unresolved, ${group.length - open} decided)` : ""}
              </p>
              <ul className="flex flex-col gap-1.5">
                {group.map((row, index) => (
                  <FindingReasonRow key={`${row.findingId ?? row.reason.code}-${index}`} row={row} tone={tone} />
                ))}
              </ul>
            </div>
          );
        })}
    </div>
  );
}

function GroupedReviewItems({
  items,
  context,
}: {
  items: DecisionRecord["reviewItems"];
  context: DecisionContext;
}) {
  // Partition: each item lands in exactly one group.
  const isFinding = (code: string) => code.startsWith("finding_");
  const isCoverage = (code: string) =>
    code === "coverage_incomplete" ||
    code === "incomplete_security_coverage" ||
    code === "run_failed" ||
    code === "empty_delivery";
  const isRequirement = (code: string) => code.startsWith("mandatory_");

  const groupFor = (code: string): string => {
    if (isFinding(code)) return "findings";
    if (isCoverage(code)) return "coverage";
    if (isRequirement(code)) return "requirements";
    return "other";
  };

  const groups: Array<{ key: string; label: string }> = [
    { key: "findings", label: "Findings needing your decision" },
    { key: "coverage", label: "Inspection gaps needing your decision" },
    { key: "requirements", label: "Requirements needing your decision" },
    { key: "other", label: "Other items needing your decision" },
  ];

  const buckets = new Map<string, DecisionReasonItem[]>();
  for (const item of items) {
    const key = groupFor(item.code);
    buckets.set(key, [...(buckets.get(key) ?? []), item]);
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const groupItems = buckets.get(group.key) ?? [];
        if (groupItems.length === 0) return null;
        return (
          <div key={group.key}>
            <p className="mb-1.5 text-2xs font-590 uppercase tracking-[0.09em] text-ink-2">
              {group.label} · {groupItems.length}
            </p>
            {group.key === "findings" ? (
              <FindingReasonList items={groupItems} context={context} tone="review" />
            ) : (
              <ul className="flex flex-col gap-1.5">
                {groupItems.map((reason, index) => (
                  <li
                    key={`${reason.code}-${index}`}
                    className="rounded border border-[color-mix(in_srgb,var(--color-review)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-review)_6%,transparent)] px-3 py-2 text-xs leading-relaxed text-ink-2"
                  >
                    <span className="mr-2 font-560 text-review">{reasonLabel(reason.code)}</span>
                    {reason.message}
                    <span className="mono ml-2 text-ink-3">{reason.code}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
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
