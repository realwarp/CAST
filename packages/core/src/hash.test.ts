import { describe, expect, test } from "bun:test";
import { Readable } from "node:stream";
import { sha256Buffer, sha256Stream, SizeLimitError } from "./hash";

describe("sha256Buffer", () => {
  test("matches a known SHA-256 digest", () => {
    // sha256("abc")
    expect(sha256Buffer(Buffer.from("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("is deterministic", () => {
    expect(sha256Buffer(Buffer.from("hello"))).toBe(
      sha256Buffer(Buffer.from("hello")),
    );
  });
});

describe("sha256Stream", () => {
  test("hashes a stream and reports byte count", async () => {
    const stream = Readable.from([Buffer.from("abc")]);
    const out = await sha256Stream(stream, 1024);
    expect(out.digest).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(out.bytes).toBe(3);
  });

  test("hashes a multi-chunk stream", async () => {
    const stream = Readable.from([Buffer.from("ab"), Buffer.from("c")]);
    const out = await sha256Stream(stream, 1024);
    expect(out.digest).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(out.bytes).toBe(3);
  });

  test("throws SizeLimitError when the stream exceeds the cap", async () => {
    const big = Buffer.alloc(2048, 0x61);
    const stream = Readable.from([big]);
    expect(sha256Stream(stream, 1024)).rejects.toBeInstanceOf(SizeLimitError);
  });

  test("allows content exactly at the cap", async () => {
    const exact = Buffer.alloc(1024, 0x61);
    const stream = Readable.from([exact]);
    const out = await sha256Stream(stream, 1024);
    expect(out.bytes).toBe(1024);
  });
});
