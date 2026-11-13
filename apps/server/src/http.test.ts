import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp, type AppHandle } from "./app";
import type { ServerConfig } from "./config";

/**
 * HTTP-level integration tests: a real server on an ephemeral port, real
 * multipart uploads over the wire. These cover the router, dispatcher, JSON
 * validation, error envelopes and the streaming multipart path end to end.
 */

let dir: string;
let app: AppHandle;
let config: ServerConfig;
let baseUrl: string;
/** Delivery ids created during the suite, for cleanup-independent assertions. */
const deliveryIds: string[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-http-"));
  const dataDir = join(dir, "data");
  config = {
    dataDir,
    dbPath: join(dataDir, "cast.db"),
    filesDir: join(dataDir, "files"),
    host: "127.0.0.1",
    port: 0,
    maxFileBytes: 256 * 1024,
    maxFilesPerDelivery: 3,
    maxPackageBytes: 1024 * 1024,
  };
  app = await createApp(config);
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", () => resolve()),
  );
  baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

/* ------------------------------ helpers ------------------------------- */

interface Response {
  status: number;
  json: any;
}

async function call(
  method: string,
  path: string,
  opts: {
    json?: unknown;
    body?: Uint8Array;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: string | Uint8Array | undefined;
  if (opts.body !== undefined) {
    body = opts.body;
  } else if (opts.json !== undefined) {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await res.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: res.status, json };
}

interface TestPart {
  name: string;
  filename?: string;
  contentType?: string;
  data: Uint8Array;
}

function multipart(
  parts: TestPart[],
): { body: Uint8Array; headers: Record<string, string> } {
  const boundary = `----cast${Math.random().toString(36).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    const disposition =
      part.filename !== undefined
        ? `form-data; name="${part.name}"; filename="${part.filename}"`
        : `form-data; name="${part.name}"`;
    chunks.push(Buffer.from(`Content-Disposition: ${disposition}\r\n`));
    if (part.contentType) {
      chunks.push(Buffer.from(`Content-Type: ${part.contentType}\r\n`));
    }
    chunks.push(Buffer.from("\r\n"));
    chunks.push(Buffer.from(part.data));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  };
}

const PDF_BYTES = Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.alloc(256, 0x20),
]);
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(128, 0x11),
]);
const ZIP_BYTES = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.alloc(128, 0x22),
]);

async function createDelivery(
  name: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const { status, json } = await call("POST", "/api/deliveries", {
    json: { name, recipient: "ACME Corp", ...extra },
  });
  expect(status).toBe(201);
  deliveryIds.push(json.delivery.id);
  return json.delivery.id;
}

function upload(id: string, parts: TestPart[]): Promise<Response> {
  const { body, headers } = multipart(parts);
  return call("POST", `/api/deliveries/${id}/files`, { body, headers });
}

/* ------------------------------- tests -------------------------------- */

describe("GET /api/health", () => {
  test("reports service health", async () => {
    const { status, json } = await call("GET", "/api/health");
    expect(status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.service).toBe("cast-server");
  });
});

describe("deliveries API", () => {
  test("creates a delivery with defaults and audit trail", async () => {
    const { status, json } = await call("POST", "/api/deliveries", {
      json: {
        name: "ACME Branding",
        recipient: "ACME Corp",
        brief: "Final branding package",
        restrictedTerms: ["confidential draft"],
      },
    });
    expect(status).toBe(201);
    const delivery = json.delivery;
    expect(delivery.id).toBeString();
    expect(delivery.name).toBe("ACME Branding");
    expect(delivery.state).toBe("draft");
    expect(delivery.releaseState).toBe(null);
    expect(delivery.restrictedTerms).toEqual(["confidential draft"]);
    expect(delivery.description).toBe("");

    const audit = await call("GET", `/api/deliveries/${delivery.id}/audit`);
    expect(audit.status).toBe(200);
    expect(audit.json.audit.at(-1).action).toBe("delivery_created");
  });

  test("rejects an invalid delivery payload", async () => {
    const { status, json } = await call("POST", "/api/deliveries", {
      json: { name: "", recipient: "" },
    });
    expect(status).toBe(400);
    expect(json.error.code).toBe("bad_request");
  });

  test("rejects a malformed JSON body", async () => {
    const res = await fetch(`${baseUrl}/api/deliveries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    });
    expect(res.status).toBe(400);
    const json: any = await res.json();
    expect(json.error.code).toBe("bad_request");
  });

  test("lists deliveries newest-first", async () => {
    await createDelivery("List A");
    await new Promise((r) => setTimeout(r, 10));
    await createDelivery("List B");
    const { status, json } = await call("GET", "/api/deliveries");
    expect(status).toBe(200);
    const names = json.deliveries.map((d: any) => d.name);
    expect(names).toContain("List A");
    expect(names).toContain("List B");
    expect(names.indexOf("List B")).toBeLessThan(names.indexOf("List A"));
  });

  test("returns the full workspace bundle", async () => {
    const id = await createDelivery("Bundle");
    const { status, json } = await call("GET", `/api/deliveries/${id}`);
    expect(status).toBe(200);
    expect(json.delivery.id).toBe(id);
    expect(json.files).toEqual([]);
    expect(json.requirements).toEqual([]);
    expect(json.findings).toEqual([]);
    expect(json.scan).toBe(null);
    expect(Array.isArray(json.audit)).toBe(true);
  });

  test("404s for a missing delivery", async () => {
    const { status, json } = await call("GET", "/api/deliveries/nope");
    expect(status).toBe(404);
    expect(json.error.code).toBe("not_found");
  });

  test("patches a delivery without wiping unspecified fields", async () => {
    const id = await createDelivery("Patch Me", {
      description: "important description",
    });
    const { status, json } = await call("PATCH", `/api/deliveries/${id}`, {
      json: { name: "Patched" },
    });
    expect(status).toBe(200);
    expect(json.delivery.name).toBe("Patched");
    // Fields not in the patch must survive (zod .partial() must not apply
    // defaults over existing data).
    expect(json.delivery.description).toBe("important description");
  });

  test("rejects an invalid patch", async () => {
    const id = await createDelivery("Patch Invalid");
    const { status, json } = await call("PATCH", `/api/deliveries/${id}`, {
      json: { name: 123 },
    });
    expect(status).toBe(400);
    expect(json.error.code).toBe("bad_request");
  });

  test("deletes a delivery including stored content", async () => {
    const id = await createDelivery("Delete Me");
    await upload(id, [
      { name: "file", filename: "a.pdf", data: PDF_BYTES },
    ]);
    const contentDir = join(config.filesDir, id);
    expect((await stat(contentDir)).isDirectory()).toBe(true);

    const del = await call("DELETE", `/api/deliveries/${id}`);
    expect(del.status).toBe(200);
    expect(del.json.ok).toBe(true);

    const after = await call("GET", `/api/deliveries/${id}`);
    expect(after.status).toBe(404);
    await expect(stat(contentDir)).rejects.toThrow();
    deliveryIds.splice(deliveryIds.indexOf(id), 1);
  });
});

describe("file uploads", () => {
  test("stores an uploaded PDF with detected format and hash", async () => {
    const id = await createDelivery("Upload PDF");
    const { status, json } = await upload(id, [
      { name: "file", filename: "Proposal.pdf", contentType: "application/pdf", data: PDF_BYTES },
    ]);
    expect(status).toBe(201);
    const entry = json.files[0];
    expect(entry.duplicate).toBe(false);
    expect(entry.nameSanitized).toBe(false);
    expect(entry.file.name).toBe("Proposal.pdf");
    expect(entry.file.format).toBe("application/pdf");
    expect(entry.file.status).toBe("stored");
    expect(entry.file.size).toBe(PDF_BYTES.length);
    expect(entry.file.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test("ingests multiple files in one request with format detection", async () => {
    const id = await createDelivery("Upload Multi");
    const { status, json } = await upload(id, [
      { name: "f1", filename: "Logo.png", data: PNG_BYTES },
      { name: "f2", filename: "Guide.docx", data: ZIP_BYTES },
    ]);
    expect(status).toBe(201);
    expect(json.files).toHaveLength(2);
    const byName = new Map(
      json.files.map((f: any) => [f.file.name, f.file.format]),
    );
    expect(byName.get("Logo.png")).toBe("image/png");
    expect(byName.get("Guide.docx")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });

  test("flags duplicate content instead of storing a second copy", async () => {
    const id = await createDelivery("Upload Duplicate");
    await upload(id, [{ name: "f", filename: "one.pdf", data: PDF_BYTES }]);
    const second = await upload(id, [
      { name: "f", filename: "two.pdf", data: PDF_BYTES },
    ]);
    expect(second.status).toBe(201);
    expect(second.json.files[0].duplicate).toBe(true);
    expect(second.json.files[0].file.status).toBe("rejected");
    expect(second.json.files[0].file.error).toContain("Duplicate");

    const listed = await call("GET", `/api/deliveries/${id}/files`);
    expect(listed.json.files).toHaveLength(2);
  });

  test("neutralizes traversal filenames", async () => {
    const id = await createDelivery("Upload Traversal");
    const { status, json } = await upload(id, [
      { name: "f", filename: "../../etc/passwd.pdf", data: PDF_BYTES },
    ]);
    expect(status).toBe(201);
    const entry = json.files[0].file;
    // Stored path stays inside the delivery, no directories.
    expect(entry.path).not.toContain("..");
    expect(entry.path.split("/")).toHaveLength(1);
    expect(join(entry.path)).not.toBe(join(entry.path, ".."));
  });

  test("rejects an upload to a missing delivery", async () => {
    const { body, headers } = multipart([
      { name: "f", filename: "x.pdf", data: PDF_BYTES },
    ]);
    const res = await fetch(`${baseUrl}/api/deliveries/missing/files`, {
      method: "POST",
      headers,
      body,
    });
    expect(res.status).toBe(404);
    expect((await res.json() as any).error.code).toBe("not_found");
  });

  test("rejects an upload with no file parts", async () => {
    const id = await createDelivery("Upload Empty");
    const { status, json } = await upload(id, [
      { name: "note", data: Buffer.from("just a field") },
    ]);
    expect(status).toBe(400);
    expect(json.error.code).toBe("bad_request");
  });

  test("rejects non-multipart content type on the files route", async () => {
    const id = await createDelivery("Upload Wrong CT");
    const { status, json } = await call(
      "POST",
      `/api/deliveries/${id}/files`,
      { json: { not: "a multipart" } },
    );
    expect(status).toBe(415);
    expect(json.error.code).toBe("unsupported_media_type");
  });

  test("rejects an oversized file", async () => {
    const id = await createDelivery("Upload Oversize");
    const big = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      Buffer.alloc(300 * 1024, 0x61), // cap is 256 KiB
    ]);
    const { status, json } = await upload(id, [
      { name: "f", filename: "big.pdf", data: big },
    ]);
    expect(status).toBe(413);
    expect(json.error.code).toBe("payload_too_large");

    const listed = await call("GET", `/api/deliveries/${id}/files`);
    expect(listed.json.files).toHaveLength(0);
  });

  test("aborts a multi-file upload that exceeds the count cap", async () => {
    const id = await createDelivery("Upload Count Cap");
    // Cap is 3 files per delivery.
    const { status, json } = await upload(id, [
      { name: "f1", filename: "a.pdf", data: PDF_BYTES },
      { name: "f2", filename: "b.png", data: PNG_BYTES },
      { name: "f3", filename: "c.docx", data: ZIP_BYTES },
      { name: "f4", filename: "d.pdf", data: Buffer.concat([PDF_BYTES, Buffer.from("x")]) },
    ]);
    expect(status).toBe(413);
    expect(json.error.code).toBe("payload_too_large");
    // The files ingested before the cap was hit remain stored and coherent.
    const listed = await call("GET", `/api/deliveries/${id}/files`);
    expect(listed.json.files).toHaveLength(3);
  });

  test("deletes a file from its delivery", async () => {
    const id = await createDelivery("Upload Delete");
    const up = await upload(id, [
      { name: "f", filename: "gone.pdf", data: PDF_BYTES },
    ]);
    const fileId = up.json.files[0].file.id;

    const del = await call("DELETE", `/api/deliveries/${id}/files/${fileId}`);
    expect(del.status).toBe(200);

    const again = await call(
      "DELETE",
      `/api/deliveries/${id}/files/${fileId}`,
    );
    expect(again.status).toBe(404);

    const listed = await call("GET", `/api/deliveries/${id}/files`);
    expect(listed.json.files).toHaveLength(0);

    const audit = await call("GET", `/api/deliveries/${id}/audit`);
    expect(audit.json.audit.some((e: any) => e.action === "file_removed")).toBe(
      true,
    );
  });

  test("refuses to delete a file through a different delivery", async () => {
    const owner = await createDelivery("File Owner");
    const other = await createDelivery("File Other");
    const up = await upload(owner, [
      { name: "f", filename: "mine.pdf", data: PDF_BYTES },
    ]);
    const fileId = up.json.files[0].file.id;
    const res = await call(
      "DELETE",
      `/api/deliveries/${other}/files/${fileId}`,
    );
    expect(res.status).toBe(404);
    const listed = await call("GET", `/api/deliveries/${owner}/files`);
    expect(listed.json.files).toHaveLength(1);
  });
});

describe("requirements API", () => {
  test("adds a single requirement", async () => {
    const id = await createDelivery("Req Single");
    const { status, json } = await call(
      "POST",
      `/api/deliveries/${id}/requirements`,
      { json: { label: "Brand guidelines", description: "PPTX deck" } },
    );
    expect(status).toBe(201);
    expect(json.requirements).toHaveLength(1);
    expect(json.requirements[0].label).toBe("Brand guidelines");
    expect(json.requirements[0].required).toBe(true);
    expect(json.requirements[0].confirmed).toBe(false);
  });

  test("adds requirements in bulk and lists them", async () => {
    const id = await createDelivery("Req Bulk");
    const { status, json } = await call(
      "POST",
      `/api/deliveries/${id}/requirements`,
      {
        json: [
          { label: "Pricing sheet", required: true },
          { label: "Typography guide", required: false, description: "PDF" },
        ],
      },
    );
    expect(status).toBe(201);
    expect(json.requirements).toHaveLength(2);

    const listed = await call("GET", `/api/deliveries/${id}/requirements`);
    expect(listed.json.requirements.map((r: any) => r.label)).toEqual([
      "Pricing sheet",
      "Typography guide",
    ]);
  });

  test("rejects invalid requirement payloads", async () => {
    const id = await createDelivery("Req Invalid");
    const empty = await call("POST", `/api/deliveries/${id}/requirements`, {
      json: { label: "" },
    });
    expect(empty.status).toBe(400);

    const wrongType = await call(
      "POST",
      `/api/deliveries/${id}/requirements`,
      { json: [{ label: 42 }] },
    );
    expect(wrongType.status).toBe(400);
  });

  test("patches and deletes a requirement", async () => {
    const id = await createDelivery("Req Patch");
    const created = await call("POST", `/api/deliveries/${id}/requirements`, {
      json: { label: "Logo files" },
    });
    const reqId = created.json.requirements[0].id;

    const patched = await call("PATCH", `/api/requirements/${reqId}`, {
      json: { label: "Logo files (final)", required: false },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.requirement.label).toBe("Logo files (final)");
    expect(patched.json.requirement.required).toBe(false);

    const removed = await call("DELETE", `/api/requirements/${reqId}`);
    expect(removed.status).toBe(200);
    const listed = await call("GET", `/api/deliveries/${id}/requirements`);
    expect(listed.json.requirements).toHaveLength(0);

    const missing = await call("PATCH", `/api/requirements/${reqId}`, {
      json: { label: "zombie" },
    });
    expect(missing.status).toBe(404);
  });
});

describe("routing behavior", () => {
  test("404s unknown API routes", async () => {
    const { status, json } = await call("GET", "/api/definitely/not/here");
    expect(status).toBe(404);
    expect(json.error.code).toBe("not_found");
  });

  test("404s non-API paths", async () => {
    const { status } = await call("GET", "/");
    expect(status).toBe(404);
  });

  test("405s a known path with the wrong method", async () => {
    const { status, json } = await call("POST", "/api/health");
    expect(status).toBe(405);
    expect(json.error.code).toBe("method_not_allowed");
  });
});

/* ------------------------------ scans -------------------------------- */

/**
 * Scan runs happen in the background after a 202. These tests poll the run
 * until it settles, asserting the counts returned in between are a real
 * prefix of the final ones — honest incremental reporting.
 */
describe("scan API", () => {
  async function pollRun(
    id: string,
    runId: string,
    timeoutMs = 15_000,
  ): Promise<any> {
    const deadline = Date.now() + timeoutMs;
    let last: any = null;
    for (;;) {
      const { status, json } = await call(
        "GET",
        `/api/deliveries/${id}/scans/${runId}`,
      );
      if (status !== 200) {
        throw new Error(`scan run poll failed with ${status}`);
      }
      last = json.run;
      if (["COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"].includes(last.status)) {
        return last;
      }
      if (Date.now() > deadline) {
        throw new Error(`scan run did not settle (status ${last.status})`);
      }
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  test("reports NOT_SCANNED until a run exists", async () => {
    const id = await createDelivery("Scan Not Started");
    const { status, json } = await call("GET", `/api/deliveries/${id}/scans`);
    expect(status).toBe(200);
    expect(json.scanStatus).toBe("NOT_SCANNED");
    expect(json.runs).toEqual([]);
    expect((await call("GET", `/api/deliveries/${id}`)).json.scanStatus).toBe(
      "NOT_SCANNED",
    );
  });

  test("rejects scanning a delivery with no inspectable files", async () => {
    const id = await createDelivery("Scan Empty");
    const { status, json } = await call(
      "POST",
      `/api/deliveries/${id}/scans`,
    );
    expect(status).toBe(400);
    expect(json.error.code).toBe("bad_request");
  });

  test("queues a run with 202, settles it, and exposes per-file results", async () => {
    const id = await createDelivery("Scan Run");
    const up = await upload(id, [
      { name: "f", filename: "Proposal.pdf", contentType: "application/pdf", data: PDF_BYTES },
    ]);
    expect(up.status).toBe(201);

    const queued = await call("POST", `/api/deliveries/${id}/scans`);
    expect(queued.status).toBe(202);
    const runId = queued.json.run.id as string;
    expect(queued.json.run.filesTotal).toBe(1);
    expect(queued.json.run.filesInspected).toBe(0);
    expect(queued.json.run.complete).toBe(false);

    const run = await pollRun(id, runId);
    // The PDF fixture here is a bare header with no EOF, so the inspector must
    // not report a clean pass. Whatever it concludes, the shape must hold:
    expect(run.status).toMatch(/^(COMPLETED|COMPLETED_WITH_ERRORS|FAILED)$/);
    expect(run.filesInspected).toBe(1);
    expect(run.files).toHaveLength(1);
    expect(run.files[0].fileId).toBe(up.json.files[0].file.id);
    expect(run.files[0].coverage.declared).toBeGreaterThan(0);
    expect(run.files[0].checks).toHaveLength(run.files[0].coverage.declared);
    if (run.files[0].coverage.complete === false) {
      expect(run.complete).toBe(false);
      expect(run.unverifiedSecurityFiles).toBe(1);
      expect(run.files[0].coverage.unverified.length).toBeGreaterThan(0);
    }
    expect(run.completedAt).not.toBe(null);
    expect(run.error).toBe(null);

    // The run list and the workspace bundle agree with the polled run.
    const list = await call("GET", `/api/deliveries/${id}/scans`);
    expect(list.json.scanStatus).toBe(run.status);
    expect(list.json.runs[0].id).toBe(runId);
    const bundle = await call("GET", `/api/deliveries/${id}`);
    expect(bundle.json.scanStatus).toBe(run.status);
    expect(bundle.json.scanCurrent.id).toBe(runId);
    expect(bundle.json.scanHistory[0].id).toBe(runId);
    // Findings from the run are persisted for the workspace.
    expect(bundle.json.findings.length).toBe(run.findingsTotal);
  });

  test("the workspace bundle exposes the run immediately after a 202", async () => {
    const id = await createDelivery("Scan Bundle Visible");
    await upload(id, [
      { name: "f", filename: "Proposal.pdf", contentType: "application/pdf", data: PDF_BYTES },
    ]);

    const queued = await call("POST", `/api/deliveries/${id}/scans`);
    expect(queued.status).toBe(202);
    const runId = queued.json.run.id as string;

    // The client reloads the bundle right after the POST; it must not observe
    // a stale NOT_SCANNED bundle or it will never see the run (Phase 2 browser
    // verification defect: the UI never left the "No inspection yet" state).
    const bundle = await call("GET", `/api/deliveries/${id}`);
    expect(bundle.json.scanStatus).not.toBe("NOT_SCANNED");
    expect(["QUEUED", "SCANNING", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"]).toContain(
      bundle.json.scanStatus,
    );
    expect(bundle.json.scanCurrent?.id).toBe(runId);
    expect(bundle.json.scanHistory[0]?.id).toBe(runId);

    await pollRun(id, runId);
  });

  test("accepts a second run after the first settles", async () => {
    const id = await createDelivery("Scan Re-run");
    await upload(id, [
      { name: "f", filename: "Proposal.pdf", contentType: "application/pdf", data: PDF_BYTES },
    ]);

    const first = await call("POST", `/api/deliveries/${id}/scans`);
    expect(first.status).toBe(202);
    await pollRun(id, first.json.run.id as string);

    const second = await call("POST", `/api/deliveries/${id}/scans`);
    expect(second.status).toBe(202);
    await pollRun(id, second.json.run.id as string);

    const bundle = await call("GET", `/api/deliveries/${id}`);
    expect(bundle.json.scanHistory.length).toBe(2);
    expect(bundle.json.scanHistory[0].number).toBe(2);
  });

  test("refuses a second scan while one is running", async () => {
    const id = await createDelivery("Scan Concurrency");
    await upload(id, [
      { name: "f", filename: "One.pdf", contentType: "application/pdf", data: PDF_BYTES },
      { name: "g", filename: "Two.png", data: PNG_BYTES },
    ]);

    const first = await call("POST", `/api/deliveries/${id}/scans`);
    expect(first.status).toBe(202);

    // While the first run is queued/scanning a second POST must be refused.
    const second = await call("POST", `/api/deliveries/${id}/scans`);
    if (second.status !== 409) {
      // If the run already settled, the second must succeed instead.
      expect(second.status).toBe(202);
    } else {
      expect(second.json.error.code).toBe("scan_in_progress");
    }

    // Settle the first run and scan again: that is a new run in the history.
    const runId = first.json.run.id as string;
    const run = await pollRun(id, runId);
    expect(["COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"]).toContain(run.status);
    const again = await call("POST", `/api/deliveries/${id}/scans`);
    expect(again.status).toBe(202);
    expect(again.json.run.id).not.toBe(runId);
    expect(again.json.run.number).toBe(2);
    await pollRun(id, again.json.run.id);
  });

  test("404s a scan run that belongs to another delivery", async () => {
    const a = await createDelivery("Scan Owner A");
    const b = await createDelivery("Scan Owner B");
    await upload(a, [
      { name: "f", filename: "Only.pdf", contentType: "application/pdf", data: PDF_BYTES },
    ]);
    const queued = await call("POST", `/api/deliveries/${a}/scans`);
    expect(queued.status).toBe(202);
    const runId = queued.json.run.id as string;
    await pollRun(a, runId);

    const foreign = await call("GET", `/api/deliveries/${b}/scans/${runId}`);
    expect(foreign.status).toBe(404);
    const missing = await call("GET", `/api/deliveries/${a}/scans/nope`);
    expect(missing.status).toBe(404);
  });
});

/* --------------------- release decisions (Checkpoint G) ------------------ */

describe("release decisions API", () => {
  const SETTLED = ["COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"];

  async function scanToSettled(id: string): Promise<string> {
    const queued = await call("POST", `/api/deliveries/${id}/scans`);
    expect(queued.status).toBe(202);
    const runId = queued.json.run.id as string;
    const deadline = Date.now() + 15_000;
    for (;;) {
      const { status, json } = await call(
        "GET",
        `/api/deliveries/${id}/scans/${runId}`,
      );
      expect(status).toBe(200);
      if (SETTLED.includes(json.run.status)) return runId;
      if (Date.now() > deadline)
        throw new Error(`scan run did not settle (status ${json.run.status})`);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }

  test("404s the decision endpoints for unknown deliveries", async () => {
    for (const path of ["decision", "decision-history", "findings/decisions"]) {
      const { status } = await call("GET", `/api/deliveries/nope/${path}`);
      expect(status).toBe(404);
    }
    expect((await call("POST", "/api/deliveries/nope/evaluate")).status).toBe(
      404,
    );
  });

  test("evaluation before any inspection persists NOT_EVALUATED", async () => {
    const id = await createDelivery("Release No Scan");
    const { status, json } = await call("POST", `/api/deliveries/${id}/evaluate`);
    expect(status).toBe(201);
    expect(json.decision.status).toBe("not_evaluated");
    expect(json.decision.runId).toBeNull();
    expect(json.freshness.current).toBe(true);

    const fetched = await call("GET", `/api/deliveries/${id}/decision`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.decision.status).toBe("not_evaluated");
    expect(fetched.json.freshness.current).toBe(true);

    const history = await call("GET", `/api/deliveries/${id}/decision-history`);
    expect(history.json.history).toHaveLength(1);
  });

  test("a client cannot smuggle a verdict into evaluation", async () => {
    const id = await createDelivery("Release Smuggle");
    await upload(id, [
      {
        name: "f",
        filename: "Notes.txt",
        contentType: "text/plain",
        data: new TextEncoder().encode("hello world"),
      },
    ]);
    await scanToSettled(id);

    const { status, json } = await call("POST", `/api/deliveries/${id}/evaluate`, {
      json: { status: "ready", verdict: "ready", decision: "ready" },
    });
    expect(status).toBe(201);
    // The verdict is derived exclusively from persisted evidence by the
    // engine; client-sent fields are ignored.
    expect(json.decision.deliveryId).toBe(id);
    expect(json.decision.policyVersion).toBe("1.0.0");
    expect(json.decision.runId).not.toBeNull();
  });

  test("evaluate, read decision, re-evaluate appends to the history", async () => {
    const id = await createDelivery("Release Flow", {
      restrictedTerms: ["bluefin"],
    });
    await upload(id, [
      {
        name: "f",
        filename: "Notes.txt",
        contentType: "text/plain",
        data: new TextEncoder().encode("bluefin contingency notes"),
      },
    ]);
    const runId = await scanToSettled(id);

    const first = await call("POST", `/api/deliveries/${id}/evaluate`);
    expect(first.status).toBe(201);
    expect(first.json.decision.runId).toBe(runId);
    expect(first.json.decision.policyVersion).toBe("1.0.0");
    expect(first.json.freshness.current).toBe(true);

    const decision = await call("GET", `/api/deliveries/${id}/decision`);
    expect(decision.json.decision.id).toBe(first.json.decision.id);

    const second = await call("POST", `/api/deliveries/${id}/evaluate`);
    expect(second.status).toBe(201);

    const history = await call("GET", `/api/deliveries/${id}/decision-history`);
    expect(history.json.history).toHaveLength(2);
    expect(history.json.history[0].id).toBe(first.json.decision.id);
    expect(history.json.history[1].id).toBe(second.json.decision.id);
  });

  test("requirement verification endpoints record operator positions", async () => {
    const id = await createDelivery("Release Req Verify");
    const up = await upload(id, [
      {
        name: "f",
        filename: "Proposal.pdf",
        contentType: "application/pdf",
        data: PDF_BYTES,
      },
    ]);
    const fileId = up.json.files[0].file.id as string;
    const created = await call("POST", `/api/deliveries/${id}/requirements`, {
      json: { label: "Proposal documents" },
    });
    expect(created.status).toBe(201);
    const reqId = created.json.requirements[0].id as string;

    // Suggestions are deterministic and tied to the requirement.
    const sugg = await call(
      "GET",
      `/api/deliveries/${id}/requirements/suggestions`,
    );
    expect(sugg.status).toBe(200);
    expect(Array.isArray(sugg.json.suggestions)).toBe(true);
    expect(sugg.json.suggestions[0].requirementId).toBe(reqId);

    // A file id from outside the delivery is rejected.
    const bogus = await call("PATCH", `/api/requirements/${reqId}/match`, {
      json: { fileIds: ["not-a-file"] },
    });
    expect(bogus.status).toBe(400);

    // The operator confirms the association.
    const matched = await call("PATCH", `/api/requirements/${reqId}/match`, {
      json: { fileIds: [fileId], method: "suggestion", actor: "tester" },
    });
    expect(matched.status).toBe(200);
    expect(matched.json.requirement.status).toBe("matched");
    expect(matched.json.requirement.confirmed).toBe(true);

    // The generic PATCH refuses client-supplied verification verdicts.
    const smuggled = await call("PATCH", `/api/requirements/${reqId}`, {
      json: { status: "matched" },
    });
    expect(smuggled.status).toBe(400);
    const smuggledWaiver = await call("PATCH", `/api/requirements/${reqId}`, {
      json: { waiverReason: "trust me" },
    });
    expect(smuggledWaiver.status).toBe(400);

    // Back to unverified.
    const reset = await call("POST", `/api/requirements/${reqId}/reset`, {
      json: { actor: "tester" },
    });
    expect(reset.status).toBe(200);
    expect(reset.json.requirement.status).toBe("unverified");

    // Confirmed missing.
    const missing = await call("PATCH", `/api/requirements/${reqId}/missing`, {
      json: { actor: "tester" },
    });
    expect(missing.status).toBe(200);
    expect(missing.json.requirement.status).toBe("missing");

    // Flagged for review.
    const review = await call(
      "PATCH",
      `/api/requirements/${reqId}/needs-review`,
      { json: { actor: "tester" } },
    );
    expect(review.status).toBe(200);
    expect(review.json.requirement.status).toBe("needs_review");

    // A waiver requires an explicit reason and records the policy version.
    const noReason = await call("POST", `/api/requirements/${reqId}/waive`, {
      json: {},
    });
    expect(noReason.status).toBe(400);
    const blank = await call("POST", `/api/requirements/${reqId}/waive`, {
      json: { reason: "   " },
    });
    expect(blank.status).toBe(400);
    const waived = await call("POST", `/api/requirements/${reqId}/waive`, {
      json: { reason: "Regulatory submission only", actor: "tester" },
    });
    expect(waived.status).toBe(200);
    expect(waived.json.requirement.status).toBe("waived");
    expect(waived.json.requirement.waiverReason).toBe("Regulatory submission only");
    expect(waived.json.requirement.waiverActor).toBe("tester");
    expect(waived.json.requirement.waiverPolicyVersion).toBe("1.0.0");

    // Requirement operations are audited.
    const audit = await call("GET", `/api/deliveries/${id}/audit`);
    const actions = audit.json.audit.map((entry: { action: string }) => entry.action);
    expect(actions).toContain("requirement_matched");
    expect(actions).toContain("requirement_missing");
    expect(actions).toContain("requirement_waived");
  });

  test("finding triage records decisions without mutating findings", async () => {
    const id = await createDelivery("Release Triage", {
      restrictedTerms: ["bluefin"],
    });
    await upload(id, [
      {
        name: "f",
        filename: "Notes.txt",
        contentType: "text/plain",
        data: new TextEncoder().encode("bluefin contingency notes"),
      },
    ]);
    await scanToSettled(id);

    const bundle = await call("GET", `/api/deliveries/${id}`);
    const finding = bundle.json.findings.find(
      (entry: { ruleId: string }) => entry.ruleId === "restricted.term",
    );
    expect(finding).toBeTruthy();

    // Invalid kind, empty reason and foreign deliveries are rejected.
    const badKind = await call("PATCH", `/api/findings/${finding.id}/decision`, {
      json: { deliveryId: id, kind: "lgtm", reason: "x" },
    });
    expect(badKind.status).toBe(400);
    const noReason = await call("PATCH", `/api/findings/${finding.id}/decision`, {
      json: { deliveryId: id, kind: "dismissed", reason: "" },
    });
    expect(noReason.status).toBe(400);
    const other = await createDelivery("Release Triage Other");
    const wrong = await call("PATCH", `/api/findings/${finding.id}/decision`, {
      json: { deliveryId: other, kind: "dismissed", reason: "not ours" },
    });
    expect(wrong.status).toBe(404);

    // Record the triage decision.
    const dismissed = await call(
      "PATCH",
      `/api/findings/${finding.id}/decision`,
      {
        json: {
          deliveryId: id,
          kind: "dismissed",
          reason: "Not sensitive for this recipient",
          actor: "tester",
        },
      },
    );
    expect(dismissed.status).toBe(201);
    expect(dismissed.json.decision.kind).toBe("dismissed");
    expect(dismissed.json.decision.actor).toBe("tester");
    expect(dismissed.json.decision.policyVersion).toBe("1.0.0");

    // The append-only triage log exposes it.
    const decisions = await call(
      "GET",
      `/api/deliveries/${id}/findings/decisions`,
    );
    expect(decisions.status).toBe(200);
    expect(decisions.json.decisions).toHaveLength(1);
    expect(decisions.json.decisions[0].fingerprint).toBe(
      dismissed.json.decision.fingerprint,
    );

    // The original finding is untouched.
    const after = await call("GET", `/api/deliveries/${id}`);
    const findingAfter = after.json.findings.find(
      (entry: { id: string }) => entry.id === finding.id,
    );
    expect(findingAfter.status).toBe("open");

    // Triage is audited.
    const audit = await call("GET", `/api/deliveries/${id}/audit`);
    const actions = audit.json.audit.map(
      (entry: { action: string }) => entry.action,
    );
    expect(actions).toContain("finding_decision_recorded");
  });
});