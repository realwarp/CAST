/**
 * Inspection record routes.
 *
 * Every route first checks Host and Origin (R13): the server is a no-auth
 * local tool, so a page on another origin, or a DNS-rebinding host name, must
 * not be able to create or read records.
 */
import type { IncomingMessage } from "node:http";
import type { ReleaseExportMeta } from "@cast/core";
import { sha256Hex, verifyManifest } from "@cast/release-record";
import { ExportCurrentness, type ExportSummary, type RecordFlag } from "@cast/shared";
import { z } from "zod";
import { badRequest, HttpError, notFound } from "./config";
import { createReleaseExport } from "./release-export";
import { RawResponse, type Router } from "./router";
import type { AppContext } from "./routes";

const ActorSchema = z.string().trim().min(1).max(120);

const CreateExportBodySchema = z
  .object({
    evidenceDetail: z.enum(["masked", "full"]),
    acknowledgeSensitive: z.boolean().optional(),
    actor: ActorSchema.optional(),
  })
  .strict();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DOWNLOAD_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox";

/* --------------------------- host and origin --------------------------- */

function hostnameOf(hostHeader: string): string | null {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isLoopbackName(name: string): boolean {
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

/** Reject requests whose Host or Origin is not this machine (or the configured host). */
export function assertLocalRequest(req: IncomingMessage, configuredHost: string): void {
  const allowed = (name: string | null): boolean =>
    name !== null &&
    (isLoopbackName(name) ||
      name === configuredHost.toLowerCase() ||
      name === `[${configuredHost.toLowerCase()}]`);

  const host = req.headers.host;
  if (typeof host !== "string" || !allowed(hostnameOf(host))) {
    throw new HttpError(403, "forbidden_host", "This host name is not allowed.");
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let originHost: string | null = null;
    try {
      originHost = new URL(String(origin)).hostname.toLowerCase();
    } catch {
      originHost = null;
    }
    if (!allowed(originHost)) {
      throw new HttpError(403, "forbidden_origin", "This origin is not allowed.");
    }
  }
}

/* ------------------------------- helpers ------------------------------- */

/** `cast-inspection-record-<slug>-r<seq>-<status>.<ext>`; ASCII only. */
export function exportFilename(
  deliveryName: string,
  seq: number,
  status: string,
  ext: "json" | "html",
): string {
  const slug =
    deliveryName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "delivery";
  return `cast-inspection-record-${slug}-r${seq}-${status.replace(/_/g, "-")}.${ext}`;
}

function summarize(app: AppContext, rows: ReleaseExportMeta[]): ExportSummary[] {
  const freshness = new Map<string, { latestId: string | null; current: boolean } | null>();
  const lookup = (deliveryId: string) => {
    if (!freshness.has(deliveryId)) {
      if (app.repo.getDelivery(deliveryId) === null) freshness.set(deliveryId, null);
      else {
        const f = app.repo.getDecisionFreshness(deliveryId);
        freshness.set(deliveryId, { latestId: f.latest?.id ?? null, current: f.current });
      }
    }
    return freshness.get(deliveryId)!;
  };
  return rows.map((row) => {
    const state = lookup(row.deliveryId);
    const currentness =
      state === null
        ? ExportCurrentness.DeliveryRemoved
        : state.current && state.latestId === row.decisionId
          ? ExportCurrentness.MatchesCurrent
          : ExportCurrentness.Superseded;
    return {
      id: row.id,
      deliveryId: row.deliveryId,
      deliveryName: row.deliveryName,
      deliveryExists: state !== null,
      sequence: row.seq,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      decisionStatus: row.decisionStatus,
      policyVersion: row.policyVersion,
      evidenceDetail: row.evidenceDetail,
      digest: row.digest,
      reportSha256: row.reportSha256,
      flags: row.flags as RecordFlag[],
      currentness,
      manifestBytes: row.manifestBytes,
      reportBytes: row.reportBytes,
    };
  });
}

function download(app: AppContext, exportId: string, format: "json" | "html"): RawResponse {
  if (!UUID.test(exportId)) throw notFound("Record not found");
  const meta = app.repo.exports.get(exportId);
  const bodies = app.repo.exports.getBodies(exportId);
  if (!meta || !bodies) throw notFound("Record not found");

  // Recompute the digest of the stored manifest. Nothing is sent on mismatch.
  const check = verifyManifest(bodies.manifestJson);
  const corrupt =
    !check.ok ||
    check.actualDigest !== meta.digest ||
    (format === "html" && sha256Hex(bodies.reportHtml) !== meta.reportSha256);
  if (corrupt) {
    throw new HttpError(
      500,
      "export_corrupt",
      "The stored record does not match its digest. It was not sent.",
    );
  }

  const text = format === "json" ? bodies.manifestJson : bodies.reportHtml;
  return new RawResponse(
    200,
    {
      "content-type":
        format === "json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
      "content-disposition": `attachment; filename="${exportFilename(meta.deliveryName, meta.seq, meta.decisionStatus, format)}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
      "content-security-policy": DOWNLOAD_CSP,
    },
    Buffer.from(text, "utf8"),
  );
}

/* -------------------------------- routes -------------------------------- */

export function registerExportRoutes(router: Router, app: AppContext): void {
  const guard = (req: IncomingMessage) => assertLocalRequest(req, app.config.host);

  router.post("/api/deliveries/:id/exports", (req, params, _query, body) => {
    guard(req);
    const parsed = CreateExportBodySchema.safeParse(body);
    if (!parsed.success) throw badRequest("Invalid export request", parsed.error.flatten());
    const { evidenceDetail, acknowledgeSensitive, actor } = parsed.data;
    if (evidenceDetail === "full" && acknowledgeSensitive !== true) {
      throw badRequest(
        "A full record needs acknowledgeSensitive: true. It may contain client data.",
      );
    }
    const meta = createReleaseExport(app.repo, params.id!, {
      evidenceDetail,
      actor: actor ?? "user",
    });
    return { status: 201, body: { export: summarize(app, [meta])[0] } };
  });

  router.get("/api/deliveries/:id/exports", (req, params) => {
    guard(req);
    if (!app.repo.getDelivery(params.id!)) throw notFound("Delivery not found");
    return {
      status: 200,
      body: { exports: summarize(app, app.repo.exports.listByDelivery(params.id!)) },
    };
  });

  router.get("/api/exports", (req) => {
    guard(req);
    return { status: 200, body: { exports: summarize(app, app.repo.exports.list()) } };
  });

  router.get("/api/exports/:exportId/manifest.json", (req, params) => {
    guard(req);
    return download(app, params.exportId!, "json");
  });

  router.get("/api/exports/:exportId/report.html", (req, params) => {
    guard(req);
    return download(app, params.exportId!, "html");
  });
}
