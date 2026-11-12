import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { buildZip, crc32, type ZipEntrySpec } from "@cast/synth";
import {
  ArchiveError,
  DEFAULT_ZIP_LIMITS,
  openZipFromBuffer,
  openZipFromFile,
  type ArchiveErrorCode,
  type ZipLimits,
} from "./index";

/**
 * Adversarial archive suite. Every fixture is planted programmatically
 * (docs/DECISIONS.md D10): sizes lied about, foreign flags, fake offsets,
 * symlinks, bombs. Each test proves the reader fails CLOSED with the
 * specific rejection code — never with a crash, hang, or silent tolerance.
 */

const TINY: ZipLimits = {
  maxEntryCount: 5,
  maxEntryCompressedBytes: 64 * 1024,
  maxEntryUncompressedBytes: 64 * 1024,
  maxTotalUncompressedBytes: 128 * 1024,
  maxCompressionRatio: 200,
  maxNameBytes: 1024,
};

function expectReject(
  bytes: Uint8Array,
  code: ArchiveErrorCode,
  limits?: ZipLimits,
): Promise<void> {
  return openZipFromBuffer(bytes, limits ?? TINY).then(
    () => {
      throw new Error(`expected rejection with code ${code}, but the archive opened`);
    },
    (err: unknown) => {
      expect(err).toBeInstanceOf(ArchiveError);
      expect((err as ArchiveError).code).toBe(code);
    },
  );
}

const zeros = (n: number) => Buffer.alloc(n, 0x00);
const text = (n: number, ch = "x") => Buffer.from(ch.repeat(n));

/* ------------------------- good archives ------------------------- */

describe("ZipArchive — valid archives", () => {
  test("opens a mixed archive and round-trips entry data", async () => {
    const zip = buildZip([
      { name: "readme.txt", data: "hello world" },
      { name: "assets/logo.bin", data: zeros(1024), method: 0 },
      { name: "assets/", data: "" },
      { name: "résumé-notes.txt", data: "unicode name" },
    ]);
    const archive = await openZipFromBuffer(zip);
    expect(archive.entries).toHaveLength(4);

    const readme = archive.entry("readme.txt")!;
    expect(readme.isDirectory).toBe(false);
    expect(readme.uncompressedSize).toBe(11);
    expect(readme.method).toBe(8);

    const data = await archive.readEntry(readme);
    expect(data.toString("utf8")).toBe("hello world");

    const logo = archive.entry("assets/logo.bin")!;
    expect((await archive.readEntry(logo)).length).toBe(1024);

    expect(archive.entry("assets/")!.isDirectory).toBe(true);
    expect(archive.entry("résumé-notes.txt")).not.toBeNull();
    await archive.close();
  });

  test("empty archive (EOCD only) is valid with zero entries", async () => {
    const archive = await openZipFromBuffer(buildZip({ entries: [] }));
    expect(archive.entries).toHaveLength(0);
    await archive.close();
  });

  test("data-descriptor (streamed) entries are read from central directory sizes", async () => {
    const zip = buildZip([
      { name: "streamed.txt", data: "streamed content", dataDescriptorFlag: true },
    ]);
    const archive = await openZipFromBuffer(zip);
    expect((await archive.readEntry(archive.entry("streamed.txt")!)).toString()).toBe(
      "streamed content",
    );
    await archive.close();
  });

  test("CP437 names without the UTF-8 flag decode instead of being rejected", async () => {
    // 0x82 = é in CP437, embedded in otherwise-ASCII bytes.
    const name = Uint8Array.from([0x61, 0x82, 0x62]); // aéb
    const zip = buildZip([{ name, data: "cp437" }]);
    const archive = await openZipFromBuffer(zip);
    expect(archive.entries[0]!.name).toBe("aéb");
    await archive.close();
  });

  test("duplicate entry names are reported as anomalies, not errors", async () => {
    const zip = buildZip([
      { name: "final.pdf", data: "one" },
      { name: "final.pdf", data: "two" },
    ]);
    const archive = await openZipFromBuffer(zip);
    expect(archive.stats.duplicateNames).toEqual(["final.pdf"]);
    // First occurrence wins on lookup; both remain listed.
    expect(archive.entries).toHaveLength(2);
    await archive.close();
  });

  test("unix regular-file and directory modes are accepted", async () => {
    const zip = buildZip([
      { name: "file.txt", data: "x", externalAttrs: (0o100644 | 0) << 16 },
      { name: "dir/", data: "", externalAttrs: (0o040755 | 0) << 16 },
    ]);
    const archive = await openZipFromBuffer(zip);
    expect(archive.entry("file.txt")!.unixMode).toBe(0o100644);
    expect(archive.entry("dir/")!.isDirectory).toBe(true);
    await archive.close();
  });
});

describe("ZipArchive — file-backed reader", () => {
  test("opens the same archive from disk and from a buffer identically", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cast-zip-"));
    try {
      const zip = buildZip([
        { name: "a.txt", data: "from disk" },
        { name: "b.txt", data: zeros(2048) },
      ]);
      const path = join(dir, "pkg.zip");
      await writeFile(path, zip);
      const archive = await openZipFromFile(path);
      expect((await archive.readEntry(archive.entry("a.txt")!)).toString()).toBe("from disk");
      await archive.close();
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  test("truncated file is rejected, not partially parsed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cast-zip-"));
    try {
      const zip = buildZip([{ name: "a.txt", data: text(4096) }]);
      const path = join(dir, "trunc.zip");
      await writeFile(path, zip.subarray(0, Math.floor(zip.length / 2)));
      let code: ArchiveErrorCode | null = null;
      try {
        await openZipFromFile(path).then((a) => a.close());
      } catch (err) {
        code = (err as ArchiveError).code;
      }
      expect(code).not.toBeNull();
      expect(["malformed", "truncated", "out_of_bounds"]).toContain(code!);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});

/* --------------------- traversal & unsafe names --------------------- */

describe("ZipArchive — path traversal and unsafe names", () => {
  test("rejects ../ traversal", async () => {
    await expectReject(buildZip([{ name: "../evil.txt", data: "x" }]), "traversal");
  });

  test("rejects traversal nested inside a path", async () => {
    await expectReject(
      buildZip([{ name: "assets/../../evil.txt", data: "x" }]),
      "traversal",
    );
  });

  test("rejects an absolute path", async () => {
    await expectReject(buildZip([{ name: "/etc/hosts", data: "x" }]), "absolute_path");
  });

  test("rejects a drive-letter path", async () => {
    await expectReject(
      buildZip([{ name: "C:/Windows/system32/evil.dll", data: "x" }]),
      "absolute_path",
    );
  });

  test("rejects a UNC-style path", async () => {
    await expectReject(buildZip([{ name: "//server/share/f.txt", data: "x" }]), "absolute_path");
  });

  test("rejects backslash separators in names", async () => {
    await expectReject(buildZip([{ name: "folder\\file.txt", data: "x" }]), "unsafe_name");
  });

  test("rejects a NUL byte inside the name", async () => {
    const name = Uint8Array.from([0x66, 0x00, 0x69, 0x6c, 0x65]); // f<NUL>ile
    await expectReject(buildZip([{ name, data: "x" }]), "unsafe_name");
  });

  test("rejects an RTL override character in the name", async () => {
    await expectReject(buildZip([{ name: "evil\u202Etxt.exe", data: "x" }]), "unsafe_name");
  });

  test("rejects an empty name", async () => {
    await expectReject(buildZip([{ name: new Uint8Array(0), data: "x" }]), "unsafe_name");
  });

  test("rejects names beyond the length cap", async () => {
    await expectReject(
      buildZip([{ name: "a".repeat(2000), data: "x" }]),
      "unsafe_name",
      { ...TINY, maxNameBytes: 1024 },
    );
  });

  test("rejects invalid UTF-8 that claims the UTF-8 flag", async () => {
    // 0xFF is never valid UTF-8.
    const name = Uint8Array.from([0x66, 0xff, 0x69, 0x6c, 0x65]);
    await expectReject(
      buildZip([{ name, data: "x", utf8Flag: true }]),
      "unsafe_name",
    );
  });

  test("rejects a directory entry that declares content", async () => {
    await expectReject(
      buildZip([{ name: "folder/", data: text(100) }]),
      "unsafe_name",
    );
  });
});

/* --------------------------- entry types --------------------------- */

describe("ZipArchive — entry type validation", () => {
  test("rejects symbolic links", async () => {
    await expectReject(
      buildZip([{ name: "link", data: "/etc/passwd", externalAttrs: 0o120777 << 16 }]),
      "symlink",
    );
  });

  test("rejects sockets", async () => {
    await expectReject(buildZip([{ name: "sock", data: "", externalAttrs: 0o140000 << 16 }]), "unexpected_entry_type");
  });

  test("rejects FIFOs", async () => {
    await expectReject(buildZip([{ name: "pipe", data: "", externalAttrs: 0o010000 << 16 }]), "unexpected_entry_type");
  });

  test("rejects block devices", async () => {
    await expectReject(buildZip([{ name: "blk", data: "", externalAttrs: 0o060000 << 16 }]), "unexpected_entry_type");
  });
});

/* --------------------------- size limits --------------------------- */

describe("ZipArchive — size and count limits", () => {
  test("rejects archives beyond the entry-count cap", async () => {
    const entries: ZipEntrySpec[] = Array.from({ length: 6 }, (_, i) => ({
      name: `f${i}.txt`,
      data: "x",
    }));
    await expectReject(buildZip(entries), "entry_count");
  });

  test("rejects a declared uncompressed size beyond the cap", async () => {
    await expectReject(
      buildZip([{ name: "huge.bin", data: "x", declaredUncompressedSize: 1024 * 1024 }]),
      "entry_too_large",
    );
  });

  test("rejects a declared compressed size beyond the cap", async () => {
    await expectReject(
      buildZip([{ name: "huge.bin", data: "x", declaredCompressedSize: 1024 * 1024 }]),
      "entry_too_large",
    );
  });

  test("rejects when declared totals exceed the package cap", async () => {
    // Random bytes are incompressible (~1:1), so only the total cap can fire.
    await expectReject(
      buildZip([
        { name: "a.bin", data: randomBytes(45 * 1024) },
        { name: "b.bin", data: randomBytes(45 * 1024) },
        { name: "c.bin", data: randomBytes(45 * 1024) },
      ]),
      "total_too_large",
    );
  });

  test("rejects an extreme declared compression ratio (bomb pre-check)", async () => {
    // 100,000 zero bytes deflate to ~120 bytes → ratio ~800:1 > 200:1.
    await expectReject(
      buildZip([{ name: "bomb.bin", data: zeros(100_000) }]),
      "compression_ratio",
      DEFAULT_ZIP_LIMITS,
    );
  });

  test("rejects content with zero compressed size but non-zero declared content", async () => {
    await expectReject(
      buildZip([{ name: "phantom.bin", data: "real data", declaredCompressedSize: 0, declaredUncompressedSize: 9 }]),
      "compression_ratio",
    );
  });
});

/* ---------------------- bombs: lying metadata ---------------------- */

describe("ZipArchive — decompression bombs", () => {
  test("aborts when a deflated entry expands beyond its declared size", async () => {
    // Declares 1 KiB, actually deflates to 1 MiB of zeros.
    const bomb = deflateRawSync(zeros(1024 * 1024));
    const zip = buildZip([
      {
        name: "small.txt",
        data: zeros(1024 * 1024),
        declaredUncompressedSize: 1024,
      },
    ]);
    const archive = await openZipFromBuffer(zip, {
      ...TINY,
      maxEntryUncompressedBytes: 8 * 1024 * 1024,
      maxCompressionRatio: 100_000,
    });
    const started = Date.now();
    let code: string | null = null;
    try {
      await archive.readEntry(archive.entry("small.txt")!);
    } catch (err) {
      code = (err as ArchiveError).code;
    }
    expect(code).toBe("size_mismatch");
    // Bounded by the declared 1 KiB, not the real 1 MiB — and fast.
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(bomb.length).toBeGreaterThan(0); // fixture sanity
    await archive.close();
  });

  test("aborts a store entry whose bytes disagree with its declared size", async () => {
    const zip = buildZip([
      { name: "stored.bin", data: zeros(2048), method: 0, declaredUncompressedSize: 4096 },
    ]);
    const archive = await openZipFromBuffer(zip, { ...TINY, maxCompressionRatio: 1_000_000 });
    let code: string | null = null;
    try {
      await archive.readEntry(archive.entry("stored.bin")!);
    } catch (err) {
      code = (err as ArchiveError).code;
    }
    expect(code).toBe("size_mismatch");
    await archive.close();
  });

  test("rejects a CRC mismatch as tampering, after honest decompression", async () => {
    const zip = buildZip([{ name: "doc.txt", data: "honest bytes", crc: 0xdeadbeef }]);
    const archive = await openZipFromBuffer(zip);
    let code: string | null = null;
    try {
      await archive.readEntry(archive.entry("doc.txt")!);
    } catch (err) {
      code = (err as ArchiveError).code;
    }
    expect(code).toBe("crc_mismatch");
    await archive.close();
  });
});

/* --------------------- encryption & methods --------------------- */

describe("ZipArchive — encryption and compression methods", () => {
  test("rejects password-protected entries explicitly", async () => {
    await expectReject(buildZip([{ name: "secret.pdf", data: "x", encryptedFlag: true }]), "encrypted");
  });

  test("rejects strong-encryption-flagged entries", async () => {
    await expectReject(buildZip([{ name: "secret.pdf", data: "x", strongEncryptionFlag: true }]), "encrypted");
  });

  test("rejects AES entries (method 99)", async () => {
    await expectReject(buildZip([{ name: "aes.pdf", data: "x", methodOverride: 99 }]), "unsupported_method");
  });

  test("rejects bzip2 entries (method 12)", async () => {
    await expectReject(buildZip([{ name: "bz.bin", data: "x", methodOverride: 12 }]), "unsupported_method");
  });
});

/* ------------------- malformed & structural attacks ------------------- */

describe("ZipArchive — malformed archives", () => {
  test("rejects non-ZIP bytes outright", async () => {
    await expectReject(Buffer.from("this is definitely not a zip file at all".repeat(4)), "malformed");
  });

  test("rejects an archive with no EOCD", async () => {
    const zip = buildZip({ entries: [{ name: "a.txt", data: "x" }], omitEocd: true });
    await expectReject(zip, "malformed");
  });

  test("rejects trailing data appended after the EOCD", async () => {
    const zip = buildZip({
      entries: [{ name: "a.txt", data: "x" }],
      appendGarbage: Buffer.from("junkjunkjunk"),
    });
    await expectReject(zip, "malformed");
  });

  test("rejects a prepended-data (SFX-style) archive with lying offsets", async () => {
    const zip = buildZip({
      entries: [{ name: "a.txt", data: "x", localHeaderOffsetOverride: 0 }],
      prepend: Buffer.from("MZ self-extracting stub fake"),
    });
    // Central directory claims offset 0, which is the stub — local header signature mismatch.
    const archive = await openZipFromBuffer(zip);
    let code: string | null = null;
    try {
      await archive.readEntry(archive.entry("a.txt")!);
    } catch (err) {
      code = (err as ArchiveError).code;
    }
    expect(code).toBe("malformed");
    await archive.close();
  });

  test("rejects a central directory that claims to extend past EOF", async () => {
    const zip = buildZip({
      entries: [{ name: "a.txt", data: "x" }],
      centralDirOffsetOverride: 1_000_000_000,
    });
    await expectReject(zip, "truncated");
  });

  test("rejects an entry whose data would extend past EOF", async () => {
    const zip = buildZip([
      { name: "a.txt", data: "x", localHeaderOffsetOverride: 900_000_000 },
    ]);
    await expectReject(zip, "out_of_bounds");
  });

  test("rejects a lying EOCD entry count", async () => {
    // Claims 3 entries (within the count limit) but the central directory holds 1.
    const zip = buildZip({
      entries: [{ name: "a.txt", data: "x" }],
      entryCountOverride: 3,
    });
    await expectReject(zip, "malformed");
  });

  test("rejects multi-disk EOCD fields", async () => {
    const zip = buildZip({
      entries: [{ name: "a.txt", data: "x" }],
      diskNumbers: [1, 1],
    });
    await expectReject(zip, "malformed");
  });

  test("rejects ZIP64 marker counts", async () => {
    const zip = buildZip({ entries: [{ name: "a.txt", data: "x" }], zip64Markers: true });
    await expectReject(zip, "unsupported_zip64");
  });

  test("rejects a ZIP64 EOCD locator before the EOCD", async () => {
    const zip = buildZip({ entries: [{ name: "a.txt", data: "x" }], zip64Locator: true });
    await expectReject(zip, "unsupported_zip64");
  });

  test("rejects a central-directory/local-header name mismatch", async () => {
    const zip = buildZip([
      { name: "central.txt", data: "x", localName: Buffer.from("local.txt") },
    ]);
    const archive = await openZipFromBuffer(zip);
    let code: string | null = null;
    try {
      await archive.readEntry(archive.entry("central.txt")!);
    } catch (err) {
      code = (err as ArchiveError).code;
    }
    expect(code).toBe("malformed");
    await archive.close();
  });
});

/* -------------------------- nesting policy -------------------------- */

describe("ZipArchive — nesting policy", () => {
  test("a nested archive is data, never descended into", async () => {
    const inner = buildZip([{ name: "inner.txt", data: "innermost" }]);
    const outer = buildZip([
      { name: "outer.txt", data: "outer file" },
      { name: "nested.zip", data: inner },
      { name: "deeper.zip", data: buildZip([{ name: "l2.zip", data: inner }]) },
    ]);
    const archive = await openZipFromBuffer(outer);
    // The nested zip's bytes come back verbatim — nothing was extracted or parsed recursively.
    const nested = await archive.readEntry(archive.entry("nested.zip")!);
    expect(nested.equals(Buffer.from(inner))).toBe(true);
    expect(archive.entries).toHaveLength(3);
    await archive.close();
  });
});

/* ------------------------ API-surface guards ------------------------ */

describe("ZipArchive — bounded reads", () => {
  test("readEntryIfSmall returns null instead of reading a large entry", async () => {
    const zip = buildZip([
      { name: "small.txt", data: "tiny" },
      { name: "big.bin", data: zeros(8192) },
    ]);
    const archive = await openZipFromBuffer(zip, { ...TINY, maxCompressionRatio: 100_000_000 });
    expect(await archive.readEntryIfSmall(archive.entry("small.txt")!, 1024)).not.toBeNull();
    expect(await archive.readEntryIfSmall(archive.entry("big.bin")!, 1024)).toBeNull();
    await archive.close();
  });

  test("crc32 helper agrees with zlib's known vector", () => {
    // CRC-32("123456789") = 0xCBF43926 — the classic check value.
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });
});
