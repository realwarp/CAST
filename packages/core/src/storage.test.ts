import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { FileStore, FileTooLargeError } from "./storage";

let dir: string;
let store: FileStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-store-"));
  store = new FileStore({ root: dir, maxFileBytes: 1024 });
  await store.init();
});

afterEach(async () => {
  if (dir) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("FileStore.writeStream", () => {
  test("stores a file and reports digest + size", async () => {
    const stream = Readable.from([Buffer.from("hello world")]);
    const info = await store.writeStream("docs/note.txt", stream);
    expect(info.relativePath).toBe("docs/note.txt");
    expect(info.bytes).toBe(11);
    expect(info.sha256).toHaveLength(64);
    expect(info.sanitizedName).toBe(false);
    const read = await store.read("docs/note.txt");
    expect(read?.toString()).toBe("hello world");
  });

  test("rejects content over the size cap and leaves no partial file", async () => {
    const big = Buffer.alloc(2048, 0x61);
    const stream = Readable.from([big]);
    await expect(store.writeStream("big.bin", stream)).rejects.toBeInstanceOf(
      FileTooLargeError,
    );
    expect(await store.size("big.bin")).toBeNull();
  });

  test("sanitizes traversal paths instead of escaping the root", async () => {
    const stream = Readable.from([Buffer.from("pwned")]);
    const info = await store.writeStream("../../evil.txt", stream);
    expect(info.relativePath).toBe("evil.txt");
    expect(info.absolutePath.startsWith(store.root)).toBe(true);
    const entries = await readdir(dir);
    expect(entries).toContain("evil.txt");
  });

  test("sanitizes Windows drive-letter paths", async () => {
    const stream = Readable.from([Buffer.from("x")]);
    const info = await store.writeStream("C:\\temp\\win.txt", stream);
    expect(info.relativePath).toBe("temp/win.txt");
    expect(info.sanitizedName).toBe(true);
  });
});

describe("FileStore.writeBuffer", () => {
  test("stores a buffer with digest", async () => {
    const info = await store.writeBuffer("a/b.bin", Buffer.from("abc"));
    expect(info.bytes).toBe(3);
    expect(info.sha256).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("rejects oversized buffers", async () => {
    const big = Buffer.alloc(2048);
    await expect(store.writeBuffer("big.bin", big)).rejects.toBeInstanceOf(
      FileTooLargeError,
    );
  });
});

describe("FileStore path safety", () => {
  test("'..' is neutralized by the sanitizer, not by throwing", () => {
    expect(store.safeRelativePath("../outside.txt").path).toBe(
      "outside.txt",
    );
    expect(store.safeRelativePath("a/../../b.txt").path).toBe("a/b.txt");
    expect(store.safeRelativePath("../outside.txt").modified).toBe(true);
  });

  test("normal paths are not marked modified", () => {
    const out = store.safeRelativePath("docs/brand/logo.png");
    expect(out.path).toBe("docs/brand/logo.png");
    expect(out.modified).toBe(false);
  });
});
