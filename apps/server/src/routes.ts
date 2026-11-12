import type { IncomingMessage, ServerResponse } from "node:http";
import type { Delivery } from "@cast/shared";
import {
  CreateDeliveryInputSchema,
  RequirementInputSchema,
  UpdateDeliveryInputSchema,
} from "@cast/shared";
import type { FileStore } from "@cast/core";
import { DeliveryRepository } from "@cast/core";
import { z } from "zod";
import type { ServerConfig } from "./config";
import { badRequest, HttpError, notFound } from "./config";
import type { IngestService } from "./ingest";
import { Router, readJsonBody, sendJson } from "./router";
import { streamMultipart } from "./multipart";
import type { ScanService } from "./scan";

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
 *   PATCH  /api/requirements/:id
 *   DELETE /api/requirements/:id
 *   POST   /api/deliveries/:id/scans         (queue a deterministic scan run)
 *   GET    /api/deliveries/:id/scans         (run history, newest first)
 *   GET    /api/deliveries/:id/scans/:runId  (one run with per-file results)
 *   GET    /api/deliveries/:id/audit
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

  router.delete("/api/deliveries/:id", async (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    // Deleting a delivery removes its DB rows (cascade) and stored content.
    app.repo.deleteDelivery(delivery.id);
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
    const patch = parseBody(
      RequirementInputSchema.partial(),
      body,
      "Invalid requirement update",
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

  /* ------------------------------- audit ------------------------------ */

  router.get("/api/deliveries/:id/audit", (_req, params) => {
    const delivery = requireDelivery(app, params.id!);
    return { status: 200, body: { audit: app.repo.listAudit(delivery.id) } };
  });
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
      const url = new URL(req.url ?? "/", "http://cast.local");
      if (!url.pathname.startsWith("/api/")) {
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
        body = await readJsonBody(req);
      }

      const result = await matched.handler(
        req,
        matched.params,
        url.searchParams,
        body,
      );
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
        res.on("finish", () => req.destroy());
      }
    }
  };
}
