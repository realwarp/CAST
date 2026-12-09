import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type AppHandle } from "./app";
import { loadConfig } from "./config";

// Regression tests for docs/SECURITY-REVIEW.md F5, F6, F8, F9, F10.

let dir: string;
let app: AppHandle;
let port: number;

const baseConfig = (root: string, host = "127.0.0.1") => ({
  dataDir: join(root, "data"),
  dbPath: join(root, "data", "cast.db"),
  filesDir: join(root, "data", "files"),
  host,
  port: 0,
  maxFileBytes: 1024 * 1024,
  maxFilesPerDelivery: 1000,
  maxPackageBytes: 64 * 1024 * 1024,
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-hardening-"));
  const web = join(dir, "web");
  await mkdir(web, { recursive: true });
  await writeFile(join(web, "index.html"), "<h1>shell</h1>");
  app = await createApp({ ...baseConfig(dir), webDir: web });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", () => r()));
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

const url = (p: string) => `http://127.0.0.1:${port}${p}`;

async function newDelivery(): Promise<string> {
  const res = await fetch(url("/api/deliveries"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "hardening", recipient: "y" }),
  });
  const body = (await res.json()) as { delivery?: { id: string }; id?: string };
  return (body.delivery?.id ?? body.id)!;
}

function upload(id: string, names: string[]): Promise<Response> {
  const form = new FormData();
  for (const n of names) form.append("files", new Blob(["data " + n]), n);
  return fetch(url(`/api/deliveries/${id}/files`), { method: "POST", body: form });
}

/* F5 */
test("F5: non-loopback CAST_HOST is refused by loadConfig and createApp", async () => {
  for (const host of ["0.0.0.0", "192.168.1.5", "::", "example.com"]) {
    expect(() => loadConfig({ CAST_HOST: host } as NodeJS.ProcessEnv)).toThrow(/loopback|refused/i);
    await expect(createApp({ ...baseConfig(join(dir, "f5")), host })).rejects.toThrow(
      /loopback|refused/i,
    );
  }
  for (const host of ["127.0.0.1", "localhost", "::1", "LOCALHOST"]) {
    expect(loadConfig({ CAST_HOST: host } as NodeJS.ProcessEnv).host).toBe(host);
  }
});

/* F6 */
test("F6: API and static responses forbid framing", async () => {
  for (const p of ["/api/deliveries", "/", "/api/nope"]) {
    const res = await fetch(url(p));
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    await res.text();
  }
});

/* F8 */
test("F8: file names '..' and '.' give 400, not 500", async () => {
  const id = await newDelivery();
  for (const name of ["..", ".", "../..", "./."]) {
    const res = await upload(id, [name]);
    expect(res.status).toBe(400);
    await res.text();
  }
  expect((await upload(id, ["ok.txt"])).status).toBe(201);
});

/* F9 */
test("F9: bad percent-escape in an API path gives 400, not 500", async () => {
  const res = await fetch(url("/api/deliveries/%E0%A4%A"));
  expect(res.status).toBe(400);
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  await res.text();
});

/* F10 */
test("F10: too many files in one upload are rejected with a clear error", async () => {
  const id = await newDelivery();
  const names = Array.from({ length: 257 }, (_, i) => `f${i}.txt`);
  const res = await upload(id, names);
  expect(res.status).toBe(413);
  const body = (await res.json()) as { error: { message: string } };
  expect(body.error.message).toMatch(/256/);
  // 256 exactly is still fine.
  const id2 = await newDelivery();
  const ok = await upload(id2, names.slice(0, 256));
  expect(ok.status).toBe(201);
  await ok.text();
}, 60_000);
