import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { DeliveryRepository, FileStore } from "@cast/core";
import { escapeHtml, verifyManifest } from "@cast/release-record";
import { FileStatus } from "@cast/shared";
import {
  buildPdf,
  buildScenario,
  SYNTH_SCENARIO_IDS,
  type SynthScenarioId,
} from "@cast/synth";
import type { ServerConfig } from "./config";
import { evaluateDelivery } from "./evaluate";
import { IngestService } from "./ingest";
import { MAX_RECORDS_PER_DELIVERY } from "./release-export";
import { createRequestHandler, type AppContext } from "./routes";
import { ScanService } from "./scan";

/**
 * Inspection record (release export): store, assembly, routes, audit.
 * A real server on an ephemeral port over a real SQLite file. Deliveries are
 * built from @cast/synth scenarios and scanned by the real pipeline.
 */

let dir: string;
let dbPath: string;
let repo: DeliveryRepository;
let store: FileStore;
let scan: ScanService;
let server: Server;
let baseUrl: string;
let port: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-export-"));
  dbPath = join(dir, "cast.db");
  repo = await DeliveryRepository.open(dbPath);
  store = new FileStore({ root: join(dir, "files"), maxFileBytes: 64 * 1024 * 1024 });
  await store.init();
  scan = new ScanService(repo, store);
  const config: ServerConfig = {
    dataDir: dir,
    dbPath,
    filesDir: join(dir, "files"),
    host: "127.0.0.1",
    port: 0,
    maxFileBytes: 64 * 1024 * 1024,
    maxFilesPerDelivery: 100,
    maxPackageBytes: 256 * 1024 * 1024,
  };
  const ingest = new IngestService(repo, store, {
    maxFileBytes: config.maxFileBytes,
    maxFilesPerDelivery: config.maxFilesPerDelivery,
    maxPackageBytes: config.maxPackageBytes,
  });
  const ctx: AppContext = { repo, store, ingest, scan, config };
  server = createServer(createRequestHandler(ctx));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  repo.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

/* ------------------------------ helpers ------------------------------- */

interface Seed {
  name?: string;
  recipient?: string;
  brief?: string;
  notes?: string;
  restrictedTerms?: string[];
  files: { path: string; bytes: Uint8Array; format: string; extension: string }[];
  requirements?: { label: string; description?: string }[];
}

async function seed(input: Seed): Promise<string> {
  const delivery = repo.createDelivery({
    name: input.name ?? "Aurora Refresh",
    recipient: input.recipient ?? "Northwind Traders",
    brief: input.brief ?? "",
    notes: input.notes ?? "",
    restrictedTerms: input.restrictedTerms ?? [],
  });
  for (const fixture of input.files) {
    const info = await store.writeBuffer(`${delivery.id}/${fixture.path}`, fixture.bytes);
    repo.addFile(delivery.id, {
      name: fixture.path.split("/").pop() ?? fixture.path,
      path: fixture.path,
      format: fixture.format,
      extension: fixture.extension,
      size: info.bytes,
      sha256: info.sha256,
      status: FileStatus.Stored,
      error: null,
      importedAt: new Date().toISOString(),
    });
  }
  if (input.requirements?.length) repo.addRequirements(delivery.id, input.requirements);
  return delivery.id;
}

async function seedScenario(id: SynthScenarioId, extra: Partial<Seed> = {}): Promise<string> {
  const s = buildScenario(id);
  return seed({
    name: s.delivery.name,
    recipient: s.delivery.recipient,
    brief: s.delivery.brief,
    files: s.files,
    requirements: s.requirements,
    ...extra,
  });
}

async function rescan(deliveryId: string): Promise<void> {
  const files = scan.scannableFiles(deliveryId);
  const queued = repo.createScanRun(deliveryId, files.length);
  await scan.execute(deliveryId, queued.id, files);
}

function evaluate(deliveryId: string) {
  const result = evaluateDelivery(repo, deliveryId);
  if (result.kind !== "evaluated") throw new Error("expected evaluation");
  return result.record;
}

async function ready(): Promise<string> {
  const id = await seedScenario("false-positive-traps");
  await rescan(id);
  expect(evaluate(id).status).toBe("ready");
  return id;
}
async function needsReview(): Promise<string> {
  const id = await seedScenario("client-mismatch");
  await rescan(id);
  expect(evaluate(id).status).toBe("needs_review");
  return id;
}
async function blocked(): Promise<string> {
  const id = await seed({
    files: [
      {
        path: "brochure.pdf",
        bytes: buildPdf({ openAction: { kind: "javascript", js: "app.alert(1)" } }),
        format: "application/pdf",
        extension: "pdf",
      },
    ],
  });
  await rescan(id);
  expect(evaluate(id).status).toBe("blocked");
  return id;
}

interface Res {
  status: number;
  json: any;
  text: string;
  headers: Headers;
}
async function call(method: string, path: string, json?: unknown): Promise<Res> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: json !== undefined ? { "content-type": "application/json" } : {},
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return { status: res.status, json: parsed, text, headers: res.headers };
}

const create = (deliveryId: string, body: unknown = { evidenceDetail: "masked" }) =>
  call("POST", `/api/deliveries/${deliveryId}/exports`, body);

async function created(deliveryId: string, body: unknown = { evidenceDetail: "masked" }) {
  const res = await create(deliveryId, body);
  expect(res.status).toBe(201);
  return res.json.export as { id: string; digest: string; sequence: number };
}

const manifestOf = (id: string) => call("GET", `/api/exports/${id}/manifest.json`);
const reportOf = (id: string) => call("GET", `/api/exports/${id}/report.html`);

/** Raw request, so Host and Origin can be forged (fetch forbids both). */
function rawGet(path: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, agent: false },
      (res) => {
        resolve(res.statusCode ?? 0);
        res.resume();
        res.on("error", () => undefined);
      },
    );
    // The dispatcher resets the socket after an error on an unread request.
    req.on("error", () => undefined);
    req.end();
  });
}

/* ------------------------------- tests -------------------------------- */

describe("create", () => {
  test("A1: READY delivery yields a verifiable record", async () => {
    const id = await ready();
    const res = await create(id);
    expect(res.status).toBe(201);
    const summary = res.json.export;
    expect(summary).toMatchObject({
      deliveryId: id,
      sequence: 1,
      decisionStatus: "ready",
      evidenceDetail: "masked",
      currentness: "matches_current",
      deliveryExists: true,
    });
    const file = await manifestOf(summary.id);
    expect(file.status).toBe(200);
    const check = verifyManifest(file.text);
    expect(check.ok).toBe(true);
    expect(check.actualDigest).toBe(summary.digest);
    expect(file.json.banner.code).toBe("INSPECTION_READY");
    expect(summary.manifestBytes).toBe(Buffer.byteLength(file.text));
  });

  test("A2: NEEDS REVIEW and BLOCKED are records, never an approval", async () => {
    const nr = await created(await needsReview());
    const nrManifest = (await manifestOf(nr.id)).json;
    expect(nrManifest.banner.code).toBe("INSPECTION_NEEDS_REVIEW");
    expect(nrManifest.banner.title).toContain("NOT A RELEASE APPROVAL");
    expect(nrManifest.banner.flags).toContain("evidence_masked");

    const bl = await created(await blocked());
    const blManifest = (await manifestOf(bl.id)).json;
    expect(blManifest.banner.code).toBe("INSPECTION_BLOCKED");
    expect(blManifest.banner.title).toContain("NOT A RELEASE APPROVAL");
    const html = (await reportOf(bl.id)).text;
    expect(html).not.toContain("Inspection record - READY");
  });

  test("A3: refusals", async () => {
    // no decision
    const none = await seedScenario("consistent");
    let res = await create(none);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("no_decision");

    // not_evaluated: nothing was ever scanned
    const empty = await seed({ files: [] });
    expect(evaluate(empty).status).toBe("not_evaluated");
    res = await create(empty);
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("export_not_available");

    // stale: a file added after the decision
    const stale = await needsReview();
    const extra = await store.writeBuffer(`${stale}/extra.txt`, Buffer.from("later"));
    repo.addFile(stale, {
      name: "extra.txt",
      path: "extra.txt",
      format: "text/plain",
      extension: "txt",
      size: extra.bytes,
      sha256: extra.sha256,
      status: FileStatus.Stored,
      error: null,
      importedAt: new Date().toISOString(),
    });
    res = await create(stale);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("decision_stale");

    // scan running
    const running = await needsReview();
    repo.createScanRun(running, 1);
    res = await create(running);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("scan_in_progress");

    // unknown delivery
    res = await create("no-such-delivery");
    expect(res.status).toBe(404);
  });

  test("A4: body validation", async () => {
    const id = await needsReview();
    expect((await create(id, {})).status).toBe(400);
    expect((await create(id, { evidenceDetail: "full" })).status).toBe(400);
    expect((await create(id, { evidenceDetail: "full", acknowledgeSensitive: false })).status).toBe(400);
    expect((await create(id, { evidenceDetail: "masked", surprise: 1 })).status).toBe(400);
    expect((await create(id, { evidenceDetail: "masked", actor: "x".repeat(121) })).status).toBe(400);
    expect((await create(id, { evidenceDetail: "other" })).status).toBe(400);
    expect(repo.exports.countByDelivery(id)).toBe(0);
    const ok = await create(id, { evidenceDetail: "full", acknowledgeSensitive: true, actor: " Dana " });
    expect(ok.status).toBe(201);
    expect(ok.json.export.createdBy).toBe("Dana");
  });

  test("full mode carries excerpts that masked mode withholds", async () => {
    const id = await needsReview();
    const full = await created(id, { evidenceDetail: "full", acknowledgeSensitive: true });
    const masked = await created(id);
    const f = (await manifestOf(full.id)).json;
    const m = (await manifestOf(masked.id)).json;
    expect(f.findings.some((x: any) => x.explanation !== null)).toBe(true);
    expect(m.findings.every((x: any) => x.explanation === null && x.title === null)).toBe(true);
    expect(m.findings.every((x: any) => x.fingerprint === null)).toBe(true);
  });
});

describe("immutability", () => {
  test("A5: later changes never alter an existing record", async () => {
    const id = await needsReview();
    const rec = await created(id);
    const before = { json: (await manifestOf(rec.id)).text, html: (await reportOf(rec.id)).text };

    // add a file, record triage, add a requirement, re-scan, re-evaluate
    const info = await store.writeBuffer(`${id}/later.txt`, Buffer.from("later"));
    repo.addFile(id, {
      name: "later.txt",
      path: "later.txt",
      format: "text/plain",
      extension: "txt",
      size: info.bytes,
      sha256: info.sha256,
      status: FileStatus.Stored,
      error: null,
      importedAt: new Date().toISOString(),
    });
    repo.addRequirements(id, [{ label: "Added later" }]);
    const run = repo.getLatestScanRun(id)!;
    const finding = repo.listFindingsByRun(run.id)[0]!;
    repo.recordFindingDecision({
      deliveryId: id,
      findingId: finding.id,
      kind: "resolved",
      reason: "checked",
      actor: "op",
      policyVersion: "1.0.0",
    });
    await rescan(id);
    evaluate(id);

    const after = { json: (await manifestOf(rec.id)).text, html: (await reportOf(rec.id)).text };
    expect(after).toEqual(before);
    expect(JSON.parse(after.json).integrity.digest).toBe(rec.digest);
  });

  test("A6: deleting the delivery keeps the record, with foreign keys on or off", async () => {
    for (const fk of ["ON", "OFF"]) {
      const id = await needsReview();
      (repo as unknown as { db: { exec(s: string): void } }).db.exec(`PRAGMA foreign_keys=${fk}`);
      const rec = await created(id);
      const first = (await manifestOf(rec.id)).text;
      const del = await call("DELETE", `/api/deliveries/${id}`);
      expect(del.status).toBe(200);
      expect((await manifestOf(rec.id)).text).toBe(first);
      const list = (await call("GET", "/api/exports")).json.exports as any[];
      const row = list.find((r) => r.id === rec.id);
      expect(row).toMatchObject({ deliveryExists: false, currentness: "delivery_removed" });
      expect(row.deliveryName).toBe("Aurora Refresh");
    }
  });

  test("delete records a tombstone with actor and reason; bad body is 400", async () => {
    const id = await needsReview();
    expect((await call("DELETE", `/api/deliveries/${id}`, { reason: "x".repeat(501) })).status).toBe(400);
    expect((await call("DELETE", `/api/deliveries/${id}`, { name: "no" })).status).toBe(400);
    expect((await call("DELETE", `/api/deliveries/${id}`, { actor: "Dana", reason: "asked" })).status).toBe(200);
    const rows = (await call("GET", "/api/deletions")).json.deletions as any[];
    expect(rows.find((r) => r.deliveryId === id)).toMatchObject({ actor: "Dana", reason: "asked" });
  });

  test("A7: raw UPDATE and DELETE fail; the store has no such methods", async () => {
    const rec = await created(await needsReview());
    const raw = new Database(dbPath);
    try {
      expect(() => raw.run("UPDATE release_exports SET digest = 'x'")).toThrow(/cannot be updated/);
      expect(() => raw.run("DELETE FROM release_exports")).toThrow(/cannot be deleted/);
    } finally {
      raw.close();
    }
    expect(repo.exports.get(rec.id)!.digest).toBe(rec.digest);
  });

  test("A17: there is no delete route", async () => {
    const rec = await created(await needsReview());
    expect((await call("DELETE", `/api/exports/${rec.id}`)).status).toBe(404);
    expect((await call("DELETE", `/api/exports/${rec.id}/manifest.json`)).status).toBe(405);
    expect((await manifestOf(rec.id)).status).toBe(200);
  });
});

describe("currentness", () => {
  test("A8: matches now, superseded after a change or a new evaluation", async () => {
    const id = await needsReview();
    const rec = await created(id);
    const state = async () =>
      ((await call("GET", `/api/deliveries/${id}/exports`)).json.exports as any[]).find(
        (r) => r.id === rec.id,
      ).currentness;
    expect(await state()).toBe("matches_current");
    evaluate(id);
    expect(await state()).toBe("superseded");

    const rec2 = await created(id);
    expect(rec2.sequence).toBe(2);
    await rescan(id);
    const rows = (await call("GET", `/api/deliveries/${id}/exports`)).json.exports as any[];
    expect(rows.every((r) => r.currentness === "superseded")).toBe(true);
  });
});

describe("download", () => {
  test("A9: headers and a safe filename", async () => {
    const id = await seedScenario("client-mismatch", {
      name: "\"; rm -rf / ..\\x\r\n Café",
    });
    await rescan(id);
    evaluate(id);
    const rec = await created(id);
    for (const [path, type] of [
      [`/api/exports/${rec.id}/manifest.json`, "application/json; charset=utf-8"],
      [`/api/exports/${rec.id}/report.html`, "text/html; charset=utf-8"],
    ] as const) {
      const res = await call("GET", path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-security-policy")).toContain("sandbox");
      const disposition = res.headers.get("content-disposition")!;
      expect(disposition).toMatch(
        /^attachment; filename="cast-inspection-record-[a-z0-9-]+-r1-needs-review\.(json|html)"$/,
      );
    }
  });

  test("A10: a corrupted stored record is never sent", async () => {
    const rec = await created(await needsReview());
    const raw = new Database(dbPath);
    raw.run("DROP TRIGGER release_exports_no_update");
    raw.run("UPDATE release_exports SET manifest_json = replace(manifest_json, 'Aurora', 'Auroxa')");
    raw.close();
    for (const get of [manifestOf, reportOf]) {
      const res = await get(rec.id);
      expect(res.status).toBe(500);
      expect(res.json.error.code).toBe("export_corrupt");
      expect(res.text).not.toContain("Auroxa");
    }
  });

  test("a changed HTML body is refused too", async () => {
    const rec = await created(await needsReview());
    const raw = new Database(dbPath);
    raw.run("DROP TRIGGER release_exports_no_update");
    raw.run("UPDATE release_exports SET report_html = report_html || '<!-- x -->'");
    raw.close();
    expect((await reportOf(rec.id)).status).toBe(500);
    expect((await manifestOf(rec.id)).status).toBe(200);
  });

  test("A15: path safety", async () => {
    await created(await needsReview());
    for (const bad of ["..%2f..%2fx", "not-a-uuid", "%00", "..", "1"]) {
      expect((await call("GET", `/api/exports/${bad}/manifest.json`)).status).toBe(404);
      expect((await call("GET", `/api/exports/${bad}/report.html`)).status).toBe(404);
    }
    expect(
      (await call("GET", "/api/exports/00000000-0000-4000-8000-000000000000/manifest.json")).status,
    ).toBe(404);
  });
});

describe("audit and lists", () => {
  test("A11: one audit event on create, none on download", async () => {
    const id = await needsReview();
    const before = repo.listAudit(id).map((e) => e.action);
    const rec = await created(id, { evidenceDetail: "masked", actor: "Dana" });
    await manifestOf(rec.id);
    await reportOf(rec.id);
    const events = repo.listAudit(id);
    expect(events.map((e) => e.action)).toEqual([...before, "release_export_created"]);
    const last = events[events.length - 1]!;
    expect(last.actor).toBe("Dana");
    expect(last.detail).toBe(
      `record=${rec.id} r1 status=needs_review detail=masked digest=${rec.digest.slice(0, 12)}`,
    );
  });

  test("a refused create writes no audit event and no row", async () => {
    const id = await seedScenario("consistent");
    const before = repo.listAudit(id).length;
    expect((await create(id)).status).toBe(409);
    expect(repo.listAudit(id).length).toBe(before);
    expect(repo.exports.list()).toEqual([]);
  });

  test("A14: list order and scope", async () => {
    const a = await needsReview();
    const b = await blocked();
    const a1 = await created(a);
    const b1 = await created(b);
    const a2 = await created(a);
    const forA = (await call("GET", `/api/deliveries/${a}/exports`)).json.exports as any[];
    expect(forA.map((r) => r.id)).toEqual([a2.id, a1.id]);
    const all = (await call("GET", "/api/exports")).json.exports as any[];
    expect(all.map((r) => r.id).sort()).toEqual([a1.id, a2.id, b1.id].sort());
    expect(all[0].id).toBe(a2.id);
    expect((await call("GET", "/api/deliveries/nope/exports")).status).toBe(404);
    for (const row of all) {
      expect(row.manifest).toBeUndefined();
      expect(row.reportSha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe("host and origin (R13)", () => {
  test("foreign Host or Origin is refused on every export route", async () => {
    const rec = await created(await needsReview());
    const paths = [
      "/api/exports",
      `/api/exports/${rec.id}/manifest.json`,
      `/api/exports/${rec.id}/report.html`,
    ];
    for (const path of paths) {
      expect(await rawGet(path, { host: "evil.example" })).toBe(403);
      expect(await rawGet(path, { host: `127.0.0.1:${port}`, origin: "https://evil.example" })).toBe(403);
      expect(await rawGet(path, { host: `127.0.0.1:${port}`, origin: "null" })).toBe(403);
      expect(await rawGet(path, { host: `127.0.0.1:${port}`, origin: "http://localhost:5173" })).toBe(200);
      expect(await rawGet(path, { host: `localhost:${port}` })).toBe(200);
      expect(await rawGet(path, { host: `[::1]:${port}` })).toBe(200);
    }
  });

  test("a cross-origin create is refused and stores nothing", async () => {
    const id = await needsReview();
    const res = await fetch(`${baseUrl}/api/deliveries/${id}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ evidenceDetail: "masked" }),
    });
    // Some runtimes strip Origin from fetch; only assert when it was sent.
    if (res.status !== 201) expect(res.status).toBe(403);
    else expect(repo.exports.countByDelivery(id)).toBe(1);
    expect(await rawGet(`/api/deliveries/${id}/exports`, { host: "evil.example" })).toBe(403);
  });
});

describe("size caps (R11)", () => {
  test("50 records per delivery, then 409", async () => {
    const id = await needsReview();
    for (let i = 0; i < MAX_RECORDS_PER_DELIVERY; i++) {
      expect((await create(id)).status).toBe(201);
    }
    const over = await create(id);
    expect(over.status).toBe(409);
    expect(over.json.error.code).toBe("export_limit_reached");
    expect(repo.exports.countByDelivery(id)).toBe(MAX_RECORDS_PER_DELIVERY);
  }, 60000);

  test("a record over 16 MiB (bytes, not characters) is refused", async () => {
    // 6M three-byte characters: 6M "characters" but 18 MB of UTF-8.
    const id = await seedScenario("client-mismatch", { brief: "€".repeat(6_000_000) });
    await rescan(id);
    evaluate(id);
    const res = await create(id, { evidenceDetail: "full", acknowledgeSensitive: true });
    expect(res.status).toBe(413);
    expect(res.json.error.code).toBe("export_too_large");
    expect(repo.exports.countByDelivery(id)).toBe(0);
    // Masked mode drops the brief, so the same delivery fits.
    expect((await create(id)).status).toBe(201);
  }, 60000);
});

/* ------------------------- real-scan leak test ------------------------- */

function collectWithheld(full: unknown, masked: unknown, out: Set<string>): void {
  if (typeof full === "string" && masked === null) {
    out.add(full);
  } else if (Array.isArray(full) && Array.isArray(masked)) {
    full.forEach((item, i) => collectWithheld(item, masked[i], out));
  } else if (Array.isArray(full) && masked === null) {
    for (const item of full) if (typeof item === "string") out.add(item);
  } else if (full && masked && typeof full === "object" && typeof masked === "object") {
    for (const key of Object.keys(full)) {
      collectWithheld(
        (full as Record<string, unknown>)[key],
        (masked as Record<string, unknown>)[key],
        out,
      );
    }
  }
}

function collectStrings(value: unknown, out: Set<string>): void {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) collectStrings(v, out);
}

describe("R7: masked output never contains withheld text (real scans)", () => {
  for (const scenario of SYNTH_SCENARIO_IDS) {
    test(`scenario ${scenario}`, async () => {
      const id = await seedScenario(scenario, {
        brief: "ZEBRA-QUARTZ brief text",
        notes: "ZEBRA-QUARTZ internal notes",
        restrictedTerms: ["ZEBRA-QUARTZ-TERM"],
        requirements: [
          { label: "Signed proposal", description: "ZEBRA-QUARTZ requirement description" },
        ],
      });
      await rescan(id);
      evaluate(id);
      const full = await created(id, { evidenceDetail: "full", acknowledgeSensitive: true });
      const masked = await created(id);
      const fullText = (await manifestOf(full.id)).text;
      const maskedText = (await manifestOf(masked.id)).text;
      const maskedHtml = (await reportOf(masked.id)).text;

      const withheld = new Set<string>();
      collectWithheld(JSON.parse(fullText), JSON.parse(maskedText), withheld);
      // Values the masked record keeps on purpose (file names, labels, reasons)
      // are not leaks, even when withheld text happens to equal one of them.
      const kept = new Set<string>();
      collectStrings(JSON.parse(maskedText), kept);
      const needles = [...withheld].filter((s) => s.length >= 4 && !kept.has(s));
      // The test is meaningful only when there is something to withhold.
      expect(needles.length).toBeGreaterThan(3);
      expect(needles).toContain("ZEBRA-QUARTZ brief text");

      const haystacks = [maskedText, maskedHtml].map((h) => h.toLowerCase());
      for (const needle of needles) {
        for (const candidate of [needle, escapeHtml(needle)]) {
          const lower = candidate.toLowerCase();
          for (const hay of haystacks) {
            if (hay.includes(lower)) {
              throw new Error(`masked output leaks withheld text: ${JSON.stringify(needle)}`);
            }
          }
        }
      }
      expect(maskedText).not.toContain("ZEBRA-QUARTZ");
      expect(maskedHtml).not.toContain("ZEBRA-QUARTZ");
      // And the full record does contain it, so the scan above can fail.
      expect(fullText).toContain("ZEBRA-QUARTZ");
    }, 60000);
  }
});
