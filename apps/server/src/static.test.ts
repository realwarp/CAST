import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type AppHandle } from "./app";

let dir: string;
let app: AppHandle;
let port: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-static-"));
  const web = join(dir, "web");
  await mkdir(join(web, "assets"), { recursive: true });
  await writeFile(join(web, "index.html"), "<h1>shell</h1>");
  await writeFile(join(web, "assets", "a.js"), "export {}");
  await writeFile(join(dir, "secret.txt"), "secret");
  const dataDir = join(dir, "data");
  app = await createApp({
    dataDir,
    dbPath: join(dataDir, "cast.db"),
    filesDir: join(dataDir, "files"),
    host: "127.0.0.1",
    port: 0,
    webDir: web,
    maxFileBytes: 1024,
    maxFilesPerDelivery: 5,
    maxPackageBytes: 4096,
  });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", () => r()));
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);

test("serves index, assets and SPA routes; API still works", async () => {
  expect(await (await get("/")).text()).toContain("shell");
  const js = await get("/assets/a.js");
  expect(js.headers.get("content-type")).toContain("javascript");
  expect(await (await get("/deliveries/abc")).text()).toContain("shell");
  expect((await get("/api/deliveries")).status).toBe(200);
});

test("does not leave the web directory and does not fall back for missing files", async () => {
  expect((await get("/..%2fsecret.txt")).status).toBe(404);
  expect((await get("/assets/missing.js")).status).toBe(404);
  expect((await get("/api/nope")).status).toBe(404);
});
