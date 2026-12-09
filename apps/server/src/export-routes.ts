/**
 * Inspection record routes.
 *
 * Host and Origin are checked for every /api route in routes.ts (R13, boundary.ts): the server is a no-auth
 * local tool, so a page on another origin, or a DNS-rebinding host name, must
 * not be able to create or read records.
 */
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
  router.post("/api/deliveries/:id/exports", (_req, params, _query, body) => {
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

  router.get("/api/deliveries/:id/exports", (_req, params) => {
    if (!app.repo.getDelivery(params.id!)) throw notFound("Delivery not found");
    return {
      status: 200,
      body: { exports: summarize(app, app.repo.exports.listByDelivery(params.id!)) },
    };
  });

  router.get("/api/exports", (_req) => {
    return { status: 200, body: { exports: summarize(app, app.repo.exports.list()) } };
  });

  router.get("/api/exports/:exportId/manifest.json", (_req, params) => {
    return download(app, params.exportId!, "json");
  });

  router.get("/api/exports/:exportId/report.html", (_req, params) => {
    return download(app, params.exportId!, "html");
  });
}
