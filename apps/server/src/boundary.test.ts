import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createApp, type AppHandle } from "./app";

/**
 * G3 (API boundary), G1 (same-path re-upload) and G8 (folder import paths),
 * over a real server on an ephemeral port.
 */

let dir: string;
let app: AppHandle;
let port: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-boundary-"));
  const dataDir = join(dir, "data");
  app = await createApp({
    dataDir,
    dbPath: join(dataDir, "cast.db"),
    filesDir: join(dataDir, "files"),
    host: "127.0.0.1",
    port: 0,
    maxFileBytes: 256 * 1024,
    maxFilesPerDelivery: 20,
    maxPackageBytes: 1024 * 1024,
  });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", () => r()));
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

/** Raw request so tests can set Host and Origin exactly. */
function raw(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string | Buffer,
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: any = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* not json */
        }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

const NEW_DELIVERY = JSON.stringify({ name: "Boundary", recipient: "ACME Corp" });

async function createDelivery(): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/api/deliveries`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: NEW_DELIVERY,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as any).delivery.id;
}

async function upload(id: string, parts: Array<[string, string]>) {
  const form = new FormData();
  for (const [name, text] of parts) form.append("files", new Blob([text]), name);
  const res = await fetch(`http://127.0.0.1:${port}/api/deliveries/${id}/files`, {
    method: "POST",
    body: form,
  });
  return { status: res.status, json: (await res.json()) as any };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/* --------------------------------- G3 --------------------------------- */

describe("G3 request boundary", () => {
  test("evil-origin text/plain POST is refused with 403 and creates nothing", async () => {
    const res = await raw(
      "POST",
      "/api/deliveries",
      { host: `127.0.0.1:${port}`, origin: "http://evil.example", "content-type": "text/plain" },
      NEW_DELIVERY,
    );
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("forbidden_origin");
    const list = await raw("GET", "/api/deliveries", { host: `127.0.0.1:${port}` });
    expect(JSON.stringify(list.json)).not.toContain("Boundary");
  });

  test("evil Origin is refused on reads and on multipart uploads", async () => {
    const evil = { host: `127.0.0.1:${port}`, origin: "http://evil.example" };
    expect((await raw("GET", "/api/deliveries", evil)).status).toBe(403);
    expect(
      (await raw("POST", "/api/deliveries/x/files", { ...evil, "content-type": "multipart/form-data; boundary=a" }, "--a--"))
        .status,
    ).toBe(403);
  });

  test("a rebinding Host name is refused", async () => {
    const res = await raw("GET", "/api/deliveries", { host: "rebind.example" });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("forbidden_host");
  });

  test("same-machine origin (Vite dev on 5183) with JSON still works", async () => {
    const res = await raw(
      "POST",
      "/api/deliveries",
      { host: "localhost:5183", origin: "http://localhost:5183", "content-type": "application/json" },
      NEW_DELIVERY,
    );
    expect(res.status).toBe(201);
  });

  test("a local POST with a body but a non-JSON content type is refused", async () => {
    const res = await raw(
      "POST",
      "/api/deliveries",
      { host: `127.0.0.1:${port}`, "content-type": "text/plain" },
      NEW_DELIVERY,
    );
    expect(res.status).toBe(415);
    expect(res.json.error.code).toBe("unsupported_media_type");
  });

  test("a body-less POST (no content type) is allowed past the type check", async () => {
    const id = await createDelivery();
    const res = await raw("POST", `/api/deliveries/${id}/evaluate`, { host: `127.0.0.1:${port}` });
    expect(res.status).not.toBe(415);
    expect(res.status).not.toBe(403);
  });
});

/* --------------------------------- G1 --------------------------------- */

describe("G1 same-path re-upload", () => {
  test("second upload to the same path is rejected; first bytes still match its hash", async () => {
    const id = await createDelivery();
    const one = await upload(id, [["final.pdf", "version ONE"]]);
    expect(one.status).toBe(201);
    const two = await upload(id, [["final.pdf", "version TWO"]]);
    expect(two.status).toBe(409);
    expect(two.json.error.code).toBe("path_exists");

    const files = ((await (await fetch(`http://127.0.0.1:${port}/api/deliveries/${id}/files`)).json()) as any).files;
    expect(files).toHaveLength(1);
    expect(files[0].sha256).toBe(sha("version ONE"));
    const onDisk = await readFile(join(app.config.filesDir, id, "final.pdf"), "utf8");
    expect(sha(onDisk)).toBe(files[0].sha256);
  });

  test("case-only difference counts as the same path", async () => {
    const id = await createDelivery();
    expect((await upload(id, [["Report.pdf", "a"]])).status).toBe(201);
    expect((await upload(id, [["report.PDF", "b"]])).status).toBe(409);
  });

  test("a failed (too large) upload leaves no temp file and no earlier file damage", async () => {
    const id = await createDelivery();
    expect((await upload(id, [["big.bin", "small"]])).status).toBe(201);
    const huge = "x".repeat(300 * 1024);
    expect((await upload(id, [["other.bin", huge]])).status).toBe(413);
    const names = await readdir(join(app.config.filesDir, id));
    expect(names).toEqual(["big.bin"]);
    expect(await readFile(join(app.config.filesDir, id, "big.bin"), "utf8")).toBe("small");
  });
});

/* --------------------------------- G8 --------------------------------- */

describe("G8 folder import paths", () => {
  test("relative folder paths are kept and same-named files in different folders both import", async () => {
    const id = await createDelivery();
    const res = await upload(id, [
      ["Pack/a/logo.png", "one"],
      ["Pack/b/logo.png", "two"],
    ]);
    expect(res.status).toBe(201);
    const paths = res.json.files.map((f: any) => f.file.path).sort();
    expect(paths).toEqual(["Pack/a/logo.png", "Pack/b/logo.png"]);
    expect(await readFile(join(app.config.filesDir, id, "Pack", "a", "logo.png"), "utf8")).toBe("one");
    expect(await readFile(join(app.config.filesDir, id, "Pack", "b", "logo.png"), "utf8")).toBe("two");
  });

  test("traversal, absolute, drive and UNC paths never leave the delivery directory", async () => {
    const id = await createDelivery();
    const evil = [
      "../../escape1.txt",
      "..\\..\\escape2.txt",
      "a/../../escape3.txt",
      "/etc/escape4.txt",
      "C:\\Windows\\escape5.txt",
      "\\\\server\\share\\escape6.txt",
    ];
    for (const name of evil) {
      const res = await upload(id, [[name, name]]);
      expect(res.status).toBe(201);
      const stored = res.json.files[0].file.path as string;
      expect(stored.split("/")).not.toContain("..");
      expect(stored.startsWith("/")).toBe(false);
      expect(/^[A-Za-z]:/.test(stored)).toBe(false);
      expect(res.json.files[0].nameSanitized).toBe(true);
    }
    // Nothing written beside the delivery directory or the files root.
    const root = await readdir(app.config.filesDir);
    expect(root).toContain(id);
    expect(root.filter((n) => n.startsWith("escape"))).toEqual([]);
    const parent = await readdir(join(app.config.filesDir, ".."));
    expect(parent.filter((n) => n.startsWith("escape"))).toEqual([]);
  });
});
