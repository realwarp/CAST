import type {
  DecisionRecord,
  Delivery,
  Finding,
  FindingDecisionKind,
  FindingDecisionRecord,
  ExportSummary,
  Requirement,
  RequirementInput,
  ScanRun,
  ScanRunSummary,
  ScanSummary,
  StoredFile,
} from "@cast/shared";
import {
  DeliveryState,
  type ScanLifecycle,
} from "@cast/shared";

/**
 * Typed client for the CAST API. Same-origin in dev (Vite proxy) and prod
 * (served beside the API). All server-derived strings are rendered as text
 * by React — never as markup.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const SERVER_UNREACHABLE = "server_unreachable";

/** A fetch that never got an HTTP answer (server stopped, network down) becomes a plain-language error. */
async function reach(send: () => Promise<Response>): Promise<Response> {
  try {
    return await send();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(
      0,
      SERVER_UNREACHABLE,
      "CAST cannot reach its server. Is it still running? Start it again, then press Retry.",
    );
  }
}

interface ApiEnvelope {
  error?: { code: string; message: string; details?: unknown };
}

async function request<T>(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await reach(() =>
    fetch(path, {
      ...rest,
      headers: {
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
        ...(rest.headers ?? {}),
      },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    }),
  );

  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const envelope = (payload ?? {}) as ApiEnvelope;
    throw new ApiError(
      res.status,
      envelope.error?.code ?? "unknown_error",
      envelope.error?.message ?? `Request failed (${res.status})`,
      envelope.error?.details,
    );
  }
  return payload as T;
}

/* ----------------------------- shapes ------------------------------ */

export interface DeliveryBundle {
  delivery: Delivery;
  files: StoredFile[];
  requirements: Requirement[];
  findings: Finding[];
  /** Legacy projection of the latest run (kept for back-compat). */
  scan: ScanSummary | null;
  /** Lifecycle of the latest run, or NOT_SCANNED when none exists. */
  scanStatus: ScanLifecycle;
  /** Full latest run with per-file results, or null when never scanned. */
  scanCurrent: ScanRun | null;
  /** Most recent runs, newest first. */
  scanHistory: ScanRunSummary[];
  audit: AuditEvent[];
}

export interface AuditEvent {
  id: string;
  deliveryId: string;
  at: string;
  actor: string;
  action: string;
  detail: string;
}

export interface UploadResult {
  file: StoredFile;
  duplicate: boolean;
  nameSanitized: boolean;
}

/* ------------------ release decision shapes (Phase 3) ------------------ */

export interface DecisionFreshness {
  latest: DecisionRecord | null;
  currentFingerprint: string;
  /** True only when the recorded decision matches the delivery right now. */
  current: boolean;
}

export interface DecisionView {
  decision: DecisionRecord | null;
  freshness: DecisionFreshness;
}

export interface SuggestionCandidate {
  fileId: string;
  fileName: string;
  score: number;
  matchedTokens: string[];
}

export interface RequirementSuggestion {
  requirementId: string;
  suggestions: SuggestionCandidate[];
}

export type DeliveryInput = {
  name: string;
  recipient: string;
  description?: string;
  purpose?: string;
  brief?: string;
  restrictedTerms?: string[];
  notes?: string;
};

/* ------------------------------ api ------------------------------- */

export const api = {
  health: () => request<{ ok: boolean }>("/api/health"),

  listDeliveries: () =>
    request<{ deliveries: Delivery[] }>("/api/deliveries").then(
      (r) => r.deliveries,
    ),

  createDelivery: (input: DeliveryInput) =>
    request<{ delivery: Delivery }>("/api/deliveries", {
      method: "POST",
      json: input,
    }).then((r) => r.delivery),

  getDelivery: (id: string) =>
    request<DeliveryBundle>(`/api/deliveries/${encodeURIComponent(id)}`),

  updateDelivery: (id: string, patch: Partial<DeliveryInput>) =>
    request<{ delivery: Delivery }>(`/api/deliveries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      json: patch,
    }).then((r) => r.delivery),

  deleteDelivery: (id: string) =>
    request<{ ok: boolean }>(`/api/deliveries/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listFiles: (id: string) =>
    request<{ files: StoredFile[] }>(
      `/api/deliveries/${encodeURIComponent(id)}/files`,
    ).then((r) => r.files),

  uploadFiles: async (id: string, files: File[]): Promise<UploadResult[]> => {
    const form = new FormData();
    // A folder import carries its relative path ("Pack/a/logo.png"); keep it as the part name.
    for (const file of files) {
      form.append("files", file, file.webkitRelativePath || file.name);
    }
    const res = await reach(() =>
      fetch(`/api/deliveries/${encodeURIComponent(id)}/files`, { method: "POST", body: form }),
    );
    const text = await res.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!res.ok) {
      const envelope = (payload ?? {}) as ApiEnvelope;
      throw new ApiError(
        res.status,
        envelope.error?.code ?? "unknown_error",
        envelope.error?.message ?? `Upload failed (${res.status})`,
        envelope.error?.details,
      );
    }
    return (payload as { files: UploadResult[] }).files;
  },

  deleteFile: (deliveryId: string, fileId: string) =>
    request<{ ok: boolean }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/files/${encodeURIComponent(fileId)}`,
      { method: "DELETE" },
    ),

  addRequirements: (deliveryId: string, inputs: RequirementInput[]) =>
    request<{ requirements: Requirement[] }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/requirements`,
      { method: "POST", json: inputs },
    ).then((r) => r.requirements),

  updateRequirement: (
    reqId: string,
    patch: Partial<Pick<Requirement, "label" | "description" | "required">>,
  ) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}`,
      { method: "PATCH", json: patch },
    ).then((r) => r.requirement),

  deleteRequirement: (reqId: string) =>
    request<{ ok: boolean }>(`/api/requirements/${encodeURIComponent(reqId)}`, {
      method: "DELETE",
    }),

  startScan: (deliveryId: string) =>
    request<{ run: ScanRunSummary }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/scans`,
      { method: "POST" },
    ).then((r) => r.run),

  listScanRuns: (deliveryId: string) =>
    request<{ scanStatus: ScanLifecycle; runs: ScanRunSummary[] }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/scans`,
    ),

  getScanRun: (deliveryId: string, runId: string) =>
    request<{ run: ScanRun }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/scans/${encodeURIComponent(runId)}`,
    ).then((r) => r.run),

  /* --------------------- release decisions (Phase 3) -------------------- */

  /** Run the deterministic engine. 409 while a scan is queued/running. */
  evaluateDelivery: (id: string) =>
    request<{ decision: DecisionRecord; freshness: DecisionFreshness }>(
      `/api/deliveries/${encodeURIComponent(id)}/evaluate`,
      { method: "POST" },
    ),

  getDecision: (id: string) =>
    request<DecisionView>(`/api/deliveries/${encodeURIComponent(id)}/decision`),

  getDecisionHistory: (id: string) =>
    request<{ history: DecisionRecord[] }>(
      `/api/deliveries/${encodeURIComponent(id)}/decision-history`,
    ).then((r) => r.history),

  listFindingDecisions: (id: string) =>
    request<{ decisions: FindingDecisionRecord[] }>(
      `/api/deliveries/${encodeURIComponent(id)}/findings/decisions`,
    ).then((r) => r.decisions),

  /** Record a triage decision; the finding row itself is never mutated. */
  recordFindingDecision: (
    findingId: string,
    body: {
      deliveryId: string;
      kind: FindingDecisionKind;
      reason: string;
      actor?: string;
    },
  ) =>
    request<{ decision: FindingDecisionRecord }>(
      `/api/findings/${encodeURIComponent(findingId)}/decision`,
      { method: "PATCH", json: body },
    ).then((r) => r.decision),

  /* ------------------- inspection records (Phase 5) -------------------- */

  /** Create a record from the latest decision. Full detail needs acknowledgement. */
  createExport: (
    deliveryId: string,
    body: { evidenceDetail: "masked" | "full"; acknowledgeSensitive?: boolean },
  ) =>
    request<{ export: ExportSummary }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/exports`,
      { method: "POST", json: body },
    ).then((r) => r.export),

  listDeliveryExports: (deliveryId: string) =>
    request<{ exports: ExportSummary[] }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/exports`,
    ).then((r) => r.exports),

  listExports: () =>
    request<{ exports: ExportSummary[] }>("/api/exports").then((r) => r.exports),

  /** Same-origin download URL; used as a plain link, not fetched here. */
  exportDownloadUrl: (exportId: string, format: "json" | "html") =>
    `/api/exports/${encodeURIComponent(exportId)}/${format === "json" ? "manifest.json" : "report.html"}`,

  /* ----------------- requirement verification (Phase 3) ---------------- */

  suggestRequirementMatches: (id: string) =>
    request<{ suggestions: RequirementSuggestion[] }>(
      `/api/deliveries/${encodeURIComponent(id)}/requirements/suggestions`,
    ).then((r) => r.suggestions),

  matchRequirement: (
    reqId: string,
    body: { fileIds: string[]; method?: "manual" | "suggestion"; actor?: string },
  ) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}/match`,
      { method: "PATCH", json: body },
    ).then((r) => r.requirement),

  markRequirementMissing: (reqId: string, actor?: string) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}/missing`,
      { method: "PATCH", json: { actor } },
    ).then((r) => r.requirement),

  markRequirementNeedsReview: (reqId: string, actor?: string) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}/needs-review`,
      { method: "PATCH", json: { actor } },
    ).then((r) => r.requirement),

  resetRequirement: (reqId: string, actor?: string) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}/reset`,
      { method: "POST", json: { actor } },
    ).then((r) => r.requirement),

  waiveRequirement: (reqId: string, reason: string, actor?: string) =>
    request<{ requirement: Requirement }>(
      `/api/requirements/${encodeURIComponent(reqId)}/waive`,
      { method: "POST", json: { reason, actor } },
    ).then((r) => r.requirement),
};

export { DeliveryState };
