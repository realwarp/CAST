import type { IncomingMessage, ServerResponse } from "node:http";
import type { Delivery } from "@cast/shared";
import {
  CreateDeliveryInputSchema,
  FindingDecisionKindSchema,
  RequirementInputSchema,
  RequirementVerificationStatus,
  UpdateDeliveryInputSchema,
} from "@cast/shared";
import type { FileStore } from "@cast/core";
import { DeliveryRepository, suggestRequirementMatches } from "@cast/core";
import { DEFAULT_RELEASE_POLICY } from "@cast/release-engine";
import { z } from "zod";
import type { ServerConfig } from "./config";
import { badRequest, HttpError, notFound } from "./config";
import type { IngestService } from "./ingest";
import { assertJsonBody, assertLocalRequest } from "./boundary";
import { registerExportRoutes } from "./export-routes";
import { RawResponse, Router, readJsonBody, sendBytes, sendJson } from "./router";
import { streamMultipart } from "./multipart";
import type { ScanService } from "./scan";
import { serveStatic } from "./static";
import { evaluateDelivery } from "./evaluate";

/**
 * M1 API surface (docs/ARCHITECTURE.md "API"):
 *
 *   GET    /api/health
 *   POST   /api/deliveries
 *   GET    /api/deliveries
 *   GET    /api/deliveries/:id                (full workspace bundle)
 *   PATCH  /api/deliveries/:id
 *   DELETE /api/deliveries/:id
 *   POST   /api/deliveries/:id/files          (multipart/form-data)
 *   GET    /api/deliveries/:id/files
 *   DELETE /api/deliveries/:id/files/:fileId
 *   POST   /api/deliveries/:id/requirements
 *   GET    /api/deliveries/:id/requirements
 *   PATCH  /api/requirements/:id            (label/description/notes/required only — never a verification verdict)
 *   DELETE /api/requirements/:id
 *   GET    /api/deliveries/:id/requirements/suggestions   (deterministic filename-token suggestions)
 *   PATCH  /api/requirements/:id/match      (operator confirms file associations)
 *   PATCH  /api/requirements/:id/missing    (operator confirms a mandatory requirement is absent)
 *   PATCH  /api/requirements/:id/needs-review
 *   POST   /api/requirements/:id/reset      (back to unverified)
 *   POST   /api/requirements/:id/waive      (explicit reason, policy version recorded)
 *   POST   /api/deliveries/:id/scans         (queue a deterministic scan run)
 *   GET    /api/deliveries/:id/scans         (run history, newest first)
 *   GET    /api/deliveries/:id/scans/:runId  (one run with per-file results)
 *   POST   /api/deliveries/:id/evaluate      (run the release engine; 409 while a scan is queued/running)
 *   GET    /api/deliveries/:id/decision      (latest decision + freshness)
 *   GET    /api/deliveries/:id/decision-history
 *   GET    /api/deliveries/:id/findings/decisions   (append-only triage log)
 *   PATCH  /api/findings/:id/decision        (record a triage decision; finding itself is never mutated)
 *   GET    /api/deliveries/:id/audit
 *
 * No endpoint ever sets a release verdict: READY/NEEDS_REVIEW/BLOCKED come
 * solely from the deterministic engine over persisted evidence. Clients can
 * record facts (operator positions, waiver reasons, triage decisions) and
 * trigger evaluation — never a verdict.
 *
 * Upload semantics: files within one multipart request are ingested
 * sequentially; a cap violation aborts the rest of the upload and returns an
 * error, while files already ingested stay stored (each is individually
 * valid, hashed and audited). The error message names the violated cap.
 */

export interface AppContext {
  repo: DeliveryRepository;
  store: FileStore;
  ingest: IngestService;
  scan: ScanService;
  config: ServerConfig;
}

interface RouteResult {
  status: number;
  body: unknown;
}

const RequirementListSchema = z.union([
  RequirementInputSchema,
  z.array(RequirementInputSchema).min(1).max(100),
]);

/**
 * The only fields a client may edit on a requirement directly. Verification
 * positions (status, waiver, matched associations, confirmation) are never
 * accepted from clients — they go through the dedicated endpoints below,
 * which record them with actor, reason and policy version.
 */
const RequirementPatchSchema = z
  .object({
    label: z.string().min(1).max(200),
    description: z.string().max(4000),
    notes: z.string().max(4000),
    required: z.boolean(),
  })
  .partial()
  .strict();

const ActorSchema = z.string().trim().min(1).max(120);

const RequirementMatchSchema = z
  .object({
    fileIds: z.array(z.string().min(1)).min(1).max(100),
    /** "suggestion" when confirming a suggested match; "manual" otherwise. */
    method: z.enum(["manual", "suggestion"]).default("manual"),
    actor: ActorSchema.optional(),
  })
  .strict();

const DeleteDeliverySchema = z
  .object({ actor: ActorSchema.optional(), reason: z.string().trim().max(500).optional() })
  .strict();

const ActorOnlySchema = z
  .object({ actor: ActorSchema.optional() })
  .strict();

const RequirementWaiveSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000),
    actor: ActorSchema.optional(),
  })
  .strict();

const FindingDecisionBodySchema = z
  .object({
    deliveryId: z.string().min(1),
    kind: FindingDecisionKindSchema,
    reason: z.string().trim().min(1).max(4000),
    actor: ActorSchema.optional(),
  })
  .strict();

function parseBody<S extends z.ZodTypeAny>(
  schema: S,
  body: unknown,
  what: string,
): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(what, parsed.error.flatten());
  }
  return parsed.data;
}

function requireDelivery(app: AppContext, id: string): Delivery {
  const delivery = app.repo.getDelivery(id);
  if (!delivery) throw notFound("Delivery not found");
  return delivery;
}

export function registerRoutes(router: Router, app: AppContext): void {
  /* ------------------------------ health ------------------------------ */

  router.get("/api/health", () => ({
    status: 200,
    body: { ok: true, service: "cast-server", version: "0.1.0" },
  }));

  /* ---------------------------- deliveries ---------------------------- */

  router.post("/api/deliveries", async (_req, _params, _query, body) => {
    const input = parseBody(
      CreateDeliveryInputSchema,
      body,
      "Invalid delivery payload",
    );
    const delivery = app.repo.createDelivery(input);
    app.repo.recordAudit(delivery.id, "delivery_created", delivery.name);
    return { status: 201, body: { delivery } };
  });

  router.get("/api/deliveries", () => ({
    status: 200,
    body: { deliveries: app.repo.listDeliveries() },
  }));

  router.get("/api/deliveries/:id", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    const latest = app.repo.getLatestScanRun(delivery.id);
    return {
      status: 200,
      body: {
        delivery,
        files: app.repo.listFiles(delivery.id),
        requirements: app.repo.listRequirements(delivery.id),
        findings: app.repo.listFindings(delivery.id),
        scan: app.repo.getScan(delivery.id),
        scanStatus: app.repo.getScanStatus(delivery.id),
        scanCurrent: latest,
        scanHistory: app.repo.listScanRuns(delivery.id, 20),
        audit: app.repo.listAudit(delivery.id),
      },
    };
  });

  router.patch("/api/deliveries/:id", async (_req, params, _query, body) => {
    const patch = parseBody(
      UpdateDeliveryInputSchema,
      body,
      "Invalid delivery update",
    );
    const updated = app.repo.updateDelivery(params.id!, patch);
    if (!updated) throw notFound("Delivery not found");
    app.repo.recordAudit(
      updated.id,
      "delivery_updated",
      Object.keys(patch).join(", "),
    );
    return { status: 200, body: { delivery: updated } };
  });

  router.get("/api/deletions", () => ({ status: 200, body: { deletions: app.repo.listDeletions() } }));

  router.delete("/api/deliveries/:id", async (_req, params, _q, body) => {
    const delivery = requireDelivery(app, params.id!);
    const parsed = DeleteDeliverySchema.safeParse(body ?? {});
    if (!parsed.success) throw badRequest("Only actor (1-120 chars) and reason (max 500 chars) are accepted.");
    // Deleting a delivery removes its DB rows (cascade) and stored content.
    app.repo.deleteDelivery(delivery.id, parsed.data);
    await app.store.removeTree(delivery.id);
    return { status: 200, body: { ok: true } };
  });

  /* ------------------------------- files ------------------------------ */

  router.post("/api/deliveries/:id/files", async (req, params) => {
    const delivery = requireDelivery(app, params.id!);
    const results: Array<{
      file: unknown;
      duplicate: boolean;
      nameSanitized: boolean;
    }> = [];
    await streamMultipart(req, async (part) => {
      const result = await app.ingest.ingestFile(
        delivery.id,
        part.filename,
        part.stream,
      );
      results.push({
        file: result.file,
        duplicate: result.duplicate,
        nameSanitized: result.nameSanitized,
      });
    });
    if (results.length === 0) {
      throw badRequest("The upload contained no files");
    }
    return { status: 201, body: { files: results } };
  });

  router.get("/api/deliveries/:id/files", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return { status: 200, body: { files: app.repo.listFiles(delivery.id) } };
  });

  router.delete(
    "/api/deliveries/:id/files/:fileId",
    async (_req, params) => {
      const delivery = requireDelivery(app, params.id!);
      const ok = await app.ingest.removeFile(delivery.id, params.fileId!);
      if (!ok) throw notFound("File not found in this delivery");
      return { status: 200, body: { ok: true } };
    },
  );

  /* --------------------------- requirements --------------------------- */

  router.post(
    "/api/deliveries/:id/requirements",
    async (_req, params, _query, body) => {
      const delivery = requireDelivery(app, params.id!);
      const input = parseBody(
        RequirementListSchema,
        body,
        "Invalid requirement payload",
      );
      const inputs = Array.isArray(input) ? input : [input];
      const created = app.repo.addRequirements(delivery.id, inputs);
      app.repo.recordAudit(
        delivery.id,
        "requirements_added",
        `${created.length} requirement(s)`,
      );
      return { status: 201, body: { requirements: created } };
    },
  );

  router.get("/api/deliveries/:id/requirements", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return {
      status: 200,
      body: { requirements: app.repo.listRequirements(delivery.id) },
    };
  });

  router.patch("/api/requirements/:id", async (_req, params, _query, body) => {
    const existing = app.repo.getRequirementWithDelivery(params.id!);
    if (!existing) throw notFound("Requirement not found");
    // Only label/description/notes/required may be edited here. Verification
    // positions go through the dedicated endpoints below — a client can never
    // mark its own requirement verified.
    const patch = parseBody(
      RequirementPatchSchema,
      body,
      "Invalid requirement update: only label, description, notes and required are accepted",
    );
    const updated = app.repo.updateRequirement(existing.requirement.id, patch);
    if (!updated) throw notFound("Requirement not found");
    app.repo.recordAudit(
      existing.deliveryId,
      "requirement_updated",
      updated.label,
    );
    return { status: 200, body: { requirement: updated } };
  });

  router.delete("/api/requirements/:id", async (_req, params) => {
    const existing = app.repo.getRequirementWithDelivery(params.id!);
    if (!existing) throw notFound("Requirement not found");
    app.repo.removeRequirement(existing.requirement.id);
    app.repo.recordAudit(
      existing.deliveryId,
      "requirement_removed",
      existing.requirement.label,
    );
    return { status: 200, body: { ok: true } };
  });

  /* ------------------ requirement verification -------------------- */

  // Deterministic filename-token suggestions for requirements that still need
  // verification. Suggestions are never verification: the operator confirms
  // (match), rejects (missing / needs-review) or defers (reset) them.
  router.get(
    "/api/deliveries/:id/requirements/suggestions",
    (_req, params) => {
      const delivery = requireDelivery(app, params.id!);
      const pending = app.repo
        .listRequirements(delivery.id)
        .filter(
          (requirement) =>
            requirement.status === RequirementVerificationStatus.Unverified ||
            requirement.status === RequirementVerificationStatus.NeedsReview,
        );
      const files = app.repo
        .listFiles(delivery.id)
        .map((file) => ({ id: file.id, name: file.name, path: file.path }));
      return {
        status: 200,
        body: { suggestions: suggestRequirementMatches(pending, files) },
      };
    },
  );

  // The operator confirms the file associations for a requirement. Every
  // fileId must belong to this delivery; the method records whether the
  // operator confirmed a suggestion or made the association themselves.
  router.patch(
    "/api/requirements/:id/match",
    async (_req, params, _query, body) => {
      const existing = app.repo.getRequirementWithDelivery(params.id!);
      if (!existing) throw notFound("Requirement not found");
      const input = parseBody(
        RequirementMatchSchema,
        body,
        "Invalid match confirmation: expected { fileIds: [...], method?: 'manual' | 'suggestion', actor? }",
      );
      const owned = new Set(
        app.repo.listFiles(existing.deliveryId).map((file) => file.id),
      );
      for (const fileId of input.fileIds) {
        if (!owned.has(fileId)) {
          throw badRequest(`File ${fileId} does not belong to this delivery`);
        }
      }
      const updated = app.repo.setRequirementMatched(
        existing.requirement.id,
        input.fileIds,
        input.method,
        input.actor ?? "user",
      );
      return { status: 200, body: { requirement: updated } };
    },
  );

  // The operator confirms the requirement cannot be met from the delivery.
  router.patch(
    "/api/requirements/:id/missing",
    async (_req, params, _query, body) => {
      const existing = app.repo.getRequirementWithDelivery(params.id!);
      if (!existing) throw notFound("Requirement not found");
      const input = parseBody(
        ActorOnlySchema,
        body,
        "Invalid request: expected { actor? }",
      );
      const updated = app.repo.setRequirementMissing(
        existing.requirement.id,
        input.actor ?? "user",
      );
      return { status: 200, body: { requirement: updated } };
    },
  );

  // The operator keeps a candidate association but flags it uncertain.
  router.patch(
    "/api/requirements/:id/needs-review",
    async (_req, params, _query, body) => {
      const existing = app.repo.getRequirementWithDelivery(params.id!);
      if (!existing) throw notFound("Requirement not found");
      const input = parseBody(
        ActorOnlySchema,
        body,
        "Invalid request: expected { actor? }",
      );
      const updated = app.repo.setRequirementNeedsReview(
        existing.requirement.id,
        input.actor ?? "user",
      );
      return { status: 200, body: { requirement: updated } };
    },
  );

  // Re-open verification for a requirement.
  router.post(
    "/api/requirements/:id/reset",
    async (_req, params, _query, body) => {
      const existing = app.repo.getRequirementWithDelivery(params.id!);
      if (!existing) throw notFound("Requirement not found");
      const input = parseBody(
        ActorOnlySchema,
        body,
        "Invalid request: expected { actor? }",
      );
      const updated = app.repo.resetRequirementToUnverified(
        existing.requirement.id,
        input.actor ?? "user",
      );
      return { status: 200, body: { requirement: updated } };
    },
  );

  // Waive a mandatory requirement. Requires an explicit reason; records actor,
  // timestamp and the policy version in effect. The waiver is visible in
  // every later decision and audit event.
  router.post(
    "/api/requirements/:id/waive",
    async (_req, params, _query, body) => {
      const existing = app.repo.getRequirementWithDelivery(params.id!);
      if (!existing) throw notFound("Requirement not found");
      const input = parseBody(
        RequirementWaiveSchema,
        body,
        "Invalid waiver: an explicit reason is required",
      );
      const updated = app.repo.waiveRequirement(existing.requirement.id, {
        reason: input.reason,
        actor: input.actor ?? "user",
        policyVersion: DEFAULT_RELEASE_POLICY.version,
      });
      return { status: 200, body: { requirement: updated } };
    },
  );

  /* ------------------------------- scans ------------------------------ */

  router.post("/api/deliveries/:id/scans", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    if (app.repo.getActiveScanRun(delivery.id)) {
      throw new HttpError(
        409,
        "scan_in_progress",
        "A scan of this delivery is already running. Poll the run until it settles.",
      );
    }
    if (app.scan.scannableFiles(delivery.id).length === 0) {
      throw badRequest("This delivery has no files to inspect");
    }
    const run = app.scan.start(delivery.id);
    return { status: 202, body: { run } };
  });

  router.get("/api/deliveries/:id/scans", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return {
      status: 200,
      body: {
        scanStatus: app.repo.getScanStatus(delivery.id),
        runs: app.repo.listScanRuns(delivery.id, 20),
      },
    };
  });

  router.get("/api/deliveries/:id/scans/:runId", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    const run = app.repo.getScanRun(params.runId!);
    if (!run || run.deliveryId !== delivery.id) {
      throw notFound("Scan run not found for this delivery");
    }
    return { status: 200, body: { run } };
  });

  /* ------------------------ release decisions -------------------------- */

  // Run the deterministic engine. Refuses while a scan is queued/running:
  // the decision must consume settled evidence only. The verdict is never
  // taken from the client; clients trigger evaluation, nothing more.
  router.post("/api/deliveries/:id/evaluate", async (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    const result = evaluateDelivery(app.repo, delivery.id);
    if (result.kind === "in_progress") {
      throw new HttpError(
        409,
        "scan_in_progress",
        "A scan of this delivery is queued or running. Evaluate once it settles.",
      );
    }
    return {
      status: 201,
      body: { decision: result.record, freshness: result.freshness },
    };
  });

  // The latest recorded decision and whether it is still current against the
  // delivery as it exists right now (content fingerprint + evaluated run).
  router.get("/api/deliveries/:id/decision", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    const freshness = app.repo.getDecisionFreshness(delivery.id);
    return {
      status: 200,
      body: { decision: freshness.latest, freshness },
    };
  });

  // Append-only history, oldest first.
  router.get("/api/deliveries/:id/decision-history", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return {
      status: 200,
      body: { history: app.repo.listDecisionHistory(delivery.id) },
    };
  });

  router.get(
    "/api/deliveries/:id/findings/decisions",
    (_req, params) => {
      const delivery = requireDelivery(app, params.id!);
      return {
        status: 200,
        body: { decisions: app.repo.listFindingDecisions(delivery.id) },
      };
    },
  );

  // Record a triage decision. The finding row itself is never mutated; the
  // decision is appended with reason, actor and policy version. Dismissing
  // a hard-blocking finding never clears its policy block — that rule lives
  // in the engine, not in this route.
  router.patch(
    "/api/findings/:id/decision",
    async (_req, params, _query, body) => {
      const existing = app.repo.getFindingWithDelivery(params.id!);
      if (!existing) throw notFound("Finding not found");
      const input = parseBody(
        FindingDecisionBodySchema,
        body,
        "Invalid finding decision: expected { deliveryId, kind: 'resolved' | 'dismissed' | 'accepted_risk', reason, actor? }",
      );
      if (existing.deliveryId !== input.deliveryId) {
        // Do not confirm the finding exists outside this delivery.
        throw notFound("Finding not found for this delivery");
      }
      try {
        const record = app.repo.recordFindingDecision({
          deliveryId: existing.deliveryId,
          findingId: existing.finding.id,
          kind: input.kind,
          reason: input.reason,
          actor: input.actor ?? "user",
          policyVersion: DEFAULT_RELEASE_POLICY.version,
        });
        return { status: 201, body: { decision: record } };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "triage could not be recorded";
        throw badRequest(message);
      }
    },
  );

  /* ------------------------------- audit ------------------------------ */

  router.get("/api/deliveries/:id/audit", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return { status: 200, body: { audit: app.repo.listAudit(delivery.id) } };
  });

  registerExportRoutes(router, app);
}

/* --------------------------- request dispatch -------------------------- */

function asRouteResult(result: unknown): RouteResult {
  if (
    result !== null &&
    typeof result === "object" &&
    "status" in result &&
    "body" in result &&
    typeof (result as { status: unknown }).status === "number"
  ) {
    return result as RouteResult;
  }
  return { status: 200, body: result ?? null };
}

/**
 * Build the node:http request handler: route matching, JSON body parsing
 * (multipart is streamed by the handler itself), and the error envelope.
 */
export function createRequestHandler(app: AppContext) {
  const router = new Router();
  registerRoutes(router, app);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      assertLocalRequest(req, app.config.host);
      const url = new URL(req.url ?? "/", "http://cast.local");
      if (!url.pathname.startsWith("/api/")) {
        if (app.config.webDir && (await serveStatic(app.config.webDir, req, res, url.pathname))) {
          return;
        }
        throw notFound("Unknown resource");
      }

      const matched = router.match(req.method ?? "GET", url.pathname);
      if (matched === "404") throw notFound("Unknown resource");
      if (matched === "405") {
        throw new HttpError(
          405,
          "method_not_allowed",
          `${req.method} is not allowed for ${url.pathname}`,
        );
      }

      const method = req.method ?? "GET";
      const contentType = (req.headers["content-type"] ?? "").toLowerCase();
      const mayHaveBody =
        method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE";

      // Multipart bodies are streamed by the upload route itself.
      let body: unknown = undefined;
      if (mayHaveBody && !contentType.includes("multipart/form-data")) {
        assertJsonBody(req);
        body = await readJsonBody(req);
      }

      const result = await matched.handler(
        req,
        matched.params,
        url.searchParams,
        body,
      );
      if (result instanceof RawResponse) {
        sendBytes(res, result.status, result.headers, result.body);
        return;
      }
      const { status, body: responseBody } = asRouteResult(result);
      sendJson(res, status, responseBody);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, err.toEnvelope());
      } else {
        console.error("[cast-server] unhandled error:", err);
        sendJson(res, 500, {
          error: { code: "internal_error", message: "Internal server error" },
        });
      }
      // If a request errored before its body was fully read (e.g. a rejected
      // upload), stop accepting the rest of it once the response is flushed.
      if (!req.readableEnded) {
        // Small bodies are drained so the client reads the error instead of a reset.
        const declared = Number(req.headers["content-length"] ?? Number.NaN);
        if (!(declared > 64 * 1024) && req.headers["transfer-encoding"] === undefined) req.resume();
        else res.on("finish", () => req.destroy());
      }
    }
  };
}
