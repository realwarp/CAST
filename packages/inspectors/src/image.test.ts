import { describe, expect, test } from "bun:test";
import { CheckStatus } from "@cast/shared";
import {
  buildBmp,
  buildGif,
  buildJpeg,
  buildPng,
  buildTiff,
  buildWebp,
  xmpSoftware,
  type BmpSpec,
  type GifSpec,
  type JpegSpec,
  type PngSpec,
  type TiffSpec,
  type WebpSpec,
} from "@cast/synth";
import { BufferFile, type FileInspection } from "./framework.js";
import { IMAGE_RULES, imageInspector } from "./image.js";

/**
 * Adversarial image inspector tests.
 *
 * Every fixture is generated in code by `@cast/synth`. The suite pins the
 * honesty rules the release decision depends on:
 *
 * 1. A clean container is fully verified - every declared capability PASSED.
 * 2. Metadata, GPS, embedded previews and container damage are discovered from
 *    the bytes, with evidence taken from the file.
 * 3. A container that cannot be walked to its end, a format without a parser,
 *    or metadata block that cannot be decoded leaves coverage incomplete -
 *    never a silent pass.
 */

const CAP = {
  parse: "image.parse",
  metadata: "image.metadata",
  gps: "image.gps",
  embedded: "image.embedded",
  integrity: "image.integrity",
} as const;

const ALL_CAPABILITIES = Object.values(CAP);

async function inspect(
  bytes: Uint8Array,
  fileName = "fixture.png",
  extension: string | null = "png",
): Promise<FileInspection> {
  return imageInspector.inspect(
    new BufferFile(
      { fileId: "image-1", fileName, extension, size: bytes.length },
      bytes,
    ),
  );
}

async function inspectPng(spec: PngSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildPng(spec)), "fixture.png", "png");
}

async function inspectJpeg(spec: JpegSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildJpeg(spec)), "fixture.jpg", "jpg");
}

async function inspectGif(spec: GifSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildGif(spec)), "fixture.gif", "gif");
}

async function inspectWebp(spec: WebpSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildWebp(spec)), "fixture.webp", "webp");
}

async function inspectBmp(spec: BmpSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildBmp(spec)), "fixture.bmp", "bmp");
}

async function inspectTiff(spec: TiffSpec): Promise<FileInspection> {
  return inspect(new Uint8Array(buildTiff(spec)), "fixture.tif", "tif");
}

function status(result: FileInspection, capability: string): CheckStatus {
  const check = result.checks.find((entry) => entry.capability === capability);
  if (!check) throw new Error(`no check result for ${capability}`);
  return check.status;
}

function finding(result: FileInspection, ruleId: string) {
  const match = result.findings.find((entry) => entry.ruleId === ruleId);
  if (!match) {
    throw new Error(
      `no finding ${ruleId}; got ${result.findings.map((entry) => entry.ruleId).join(", ") || "(none)"}`,
    );
  }
  return match;
}

function ruleIds(result: FileInspection): string[] {
  return result.findings.map((entry) => entry.ruleId);
}

function expectComplete(result: FileInspection): void {
  expect(result.coverage.complete).toBe(true);
  expect(result.coverage.unverified).toEqual([]);
  expect(
    (result.coverage.counts[CheckStatus.Passed] ?? 0) +
      (result.coverage.counts[CheckStatus.Findings] ?? 0),
  ).toBe(result.coverage.declared);
}

function expectNotVerified(result: FileInspection, capability: string): void {
  const value = status(result, capability);
  expect(value === CheckStatus.Passed).toBe(false);
}

/* ------------------------------------------------------------------ */
/* PNG                                                                */
/* ------------------------------------------------------------------ */

describe("image inspector: PNG", () => {
  test("clean PNG: all five capabilities verified", async () => {
    const result = await inspectPng({});
    expect(result.verifiedFormat).toBe("png");
    expect(result.checks).toHaveLength(ALL_CAPABILITIES.length);
    for (const capability of ALL_CAPABILITIES) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expect(result.findings).toHaveLength(0);
    expectComplete(result);
  });

  test("text chunks: author, software and comment are reported with evidence", async () => {
    const result = await inspectPng({
      text: {
        Author: "Dana Scully",
        Software: "GIMP 2.10",
        Comment: "internal price review",
      },
    });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.metadataAuthor).evidence[0]?.excerpt).toBe("Dana Scully");
    expect(finding(result, IMAGE_RULES.metadataSoftware).evidence[0]?.excerpt).toBe("GIMP 2.10");
    expect(finding(result, IMAGE_RULES.metadataComment).evidence[0]?.excerpt).toBe(
      "internal price review",
    );
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Passed);
    expectComplete(result);
  });

  test("zTXt: compressed text is inflated and read", async () => {
    const result = await inspectPng({ compressedText: { Software: "Affinity Photo 2" } });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.metadataSoftware).evidence[0]?.excerpt).toBe(
      "Affinity Photo 2",
    );
  });

  test("iTXt: UTF-8 international text survives decoding", async () => {
    const result = await inspectPng({
      internationalText: [{ keyword: "Comment", text: "Café intérieur — ne pas diffuser", compressed: true }],
    });
    expect(finding(result, IMAGE_RULES.metadataComment).evidence[0]?.excerpt).toBe(
      "Café intérieur — ne pas diffuser",
    );
  });

  test("eXIf GPS: coordinates become a high-severity finding with the decoded position", async () => {
    const result = await inspectPng({
      exif: {
        make: "Canon",
        model: "EOS R6",
        gps: { latitude: [51, 30, 12], longitude: [0, 7, 40], altitude: 35 },
      },
    });
    expect(status(result, CAP.gps)).toBe(CheckStatus.Findings);
    const gps = finding(result, IMAGE_RULES.gpsLocation);
    expect(gps.severity).toBe("high");
    expect(gps.evidence[0]?.excerpt).toContain("51.503333");
    expect(gps.evidence[0]?.excerpt).toContain("0.127778");
    expect(gps.explanation).toContain("location");
    expect(finding(result, IMAGE_RULES.metadataCamera).evidence[0]?.excerpt).toBe("Canon EOS R6");
    expectComplete(result);
  });

  test("eXIf MakerNote: presence is a finding with a stated limitation", async () => {
    const result = await inspectPng({
      exif: { make: "Nikon", model: "Z8", makerNote: true },
    });
    const makerNote = finding(result, IMAGE_RULES.metadataMakerNote);
    expect(makerNote.limitation).toContain("maker note");
    expect(makerNote.explanation).toContain("does not decode");
    expectNotVerified(result, CAP.metadata);
  });

  test("damaged chunk CRC: integrity reports it, metadata still parses", async () => {
    const result = await inspectPng({ chunks: [{ type: "teSt", data: "x", corruptCrc: true }] });
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    const crc = finding(result, IMAGE_RULES.integrityCrcMismatch);
    expect(crc.severity).toBe("medium");
    expect(crc.evidence[0]?.locator).toContain("teSt");
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Passed);
    expect(result.coverage.complete).toBe(true);
  });

  test("truncated PNG: parse passes, integrity finds it, dependent checks are skipped", async () => {
    const result = await inspectPng({ truncateTo: 60 });
    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.integrityTruncated).severity).toBe("high");
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Skipped);
    expect(status(result, CAP.gps)).toBe(CheckStatus.Skipped);
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Skipped);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified.map((entry) => entry.capability)).toEqual(
      expect.arrayContaining([CAP.metadata, CAP.gps, CAP.embedded]),
    );
  });

  test("missing IEND: the stream is incomplete and trailing data cannot be excluded", async () => {
    const result = await inspectPng({ omitIend: true });
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.integrityTruncated).title).toContain("IEND");
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Skipped);
  });

  test("trailing payload: bytes after IEND are reported with an excerpt", async () => {
    const result = await inspectPng({ trailing: "PK\u0003\u0004hidden archive" });
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    const trailing = finding(result, IMAGE_RULES.embeddedTrailingData);
    expect(trailing.severity).toBe("high");
    expect(trailing.evidence[0]?.excerpt).toContain("PK");
    expect(trailing.explanation).toContain("IEND");
    expectComplete(result);
  });

  test("tIME chunk: a modification timestamp is metadata", async () => {
    const result = await inspectPng({ time: "2024-05-06T07:08:09Z" });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.metadataDatetime).evidence[0]?.excerpt).toBe(
      "2024-05-06T07:08:09Z",
    );
  });
});

/* ------------------------------------------------------------------ */
/* JPEG                                                               */
/* ------------------------------------------------------------------ */

describe("image inspector: JPEG", () => {
  test("clean JPEG: all five capabilities verified", async () => {
    const result = await inspectJpeg({});
    expect(result.verifiedFormat).toBe("jpeg");
    for (const capability of ALL_CAPABILITIES) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expectComplete(result);
  });

  test("EXIF: software, artist, serial and an embedded preview are all found", async () => {
    const result = await inspectJpeg({
      exif: {
        software: "Adobe Photoshop 25.1",
        artist: "Fox Mulder",
        bodySerial: "SN-4471",
        thumbnail: true,
      },
    });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.metadataSoftware).evidence[0]?.excerpt).toBe(
      "Adobe Photoshop 25.1",
    );
    expect(finding(result, IMAGE_RULES.metadataAuthor).evidence[0]?.excerpt).toBe("Fox Mulder");
    expect(finding(result, IMAGE_RULES.metadataSerial).evidence[0]?.excerpt).toBe("SN-4471");
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.embeddedThumbnail).explanation).toContain("preview");
    expectComplete(result);
  });

  test("XMP: CreatorTool is read from a well-formed packet", async () => {
    const result = await inspectJpeg({ xmp: xmpSoftware("Lightroom Classic") });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.metadataSoftware).evidence[0]?.excerpt).toBe(
      "Lightroom Classic",
    );
  });

  test("malformed XMP: metadata is SKIPPED with a limitation, not reported clean", async () => {
    const result = await inspectJpeg({ xmp: "<x:xmpmeta><broken>" });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Skipped);
    const limitation = finding(result, IMAGE_RULES.metadataIncomplete);
    expect(limitation.limitation).toContain("not decoded");
    expect(limitation.explanation).toContain("XMP");
    expect(result.coverage.complete).toBe(false);
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Passed);
  });

  test("APP13/IPTC: the block is recorded as undecoded rather than silently ignored", async () => {
    const result = await inspectJpeg({ app13: true });
    expect(status(result, CAP.metadata)).toBe(CheckStatus.Skipped);
    expect(finding(result, IMAGE_RULES.metadataIncomplete).explanation).toContain("IPTC");
  });

  test("missing EOI: integrity finds the truncation, embedded content is unverified", async () => {
    const result = await inspectJpeg({ omitEoi: true });
    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.integrityTruncated).title).toContain("end marker");
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Skipped);
    expect(result.coverage.complete).toBe(false);
  });

  test("comment segment: COM text becomes a comment finding", async () => {
    const result = await inspectJpeg({ comment: "do not publish yet" });
    expect(finding(result, IMAGE_RULES.metadataComment).evidence[0]?.excerpt).toBe(
      "do not publish yet",
    );
  });

  test("trailing payload after EOI is reported", async () => {
    const result = await inspectJpeg({ trailing: "SECOND-FILE" });
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.embeddedTrailingData).evidence[0]?.excerpt).toContain(
      "SECOND-FILE",
    );
  });
});

/* ------------------------------------------------------------------ */
/* GIF / WebP / BMP / TIFF                                            */
/* ------------------------------------------------------------------ */

describe("image inspector: other containers", () => {
  test("clean GIF: all five capabilities verified", async () => {
    const result = await inspectGif({});
    expect(result.verifiedFormat).toBe("gif");
    for (const capability of ALL_CAPABILITIES) {
      expect(status(result, capability)).toBe(CheckStatus.Passed);
    }
    expectComplete(result);
  });

  test("GIF comment extension is read, and trailing bytes are reported", async () => {
    const result = await inspectGif({ comment: "internal note", trailing: "ZIP-PAYLOAD" });
    expect(finding(result, IMAGE_RULES.metadataComment).evidence[0]?.excerpt).toBe(
      "internal note",
    );
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.embeddedTrailingData).evidence[0]?.excerpt).toContain(
      "ZIP-PAYLOAD",
    );
  });

  test("GIF without a trailer is an incomplete container", async () => {
    const result = await inspectGif({ omitTrailer: true });
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.integrityTruncated).title).toContain("trailer");
  });

  test("WebP EXIF GPS: coordinates are decoded from the RIFF chunk", async () => {
    const result = await inspectWebp({
      exif: { gps: { latitude: [10, 0, 0], longitude: [20, 0, 0] } },
    });
    expect(status(result, CAP.gps)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.gpsLocation).evidence[0]?.excerpt).toContain(
      "10.000000",
    );
  });

  test("WebP data after the declared RIFF size is a hidden payload", async () => {
    const result = await inspectWebp({ trailing: "HIDDEN" });
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.embeddedTrailingData).explanation).toContain("RIFF");
  });

  test("BMP: the declared file size bounds the image; extra bytes are reported", async () => {
    const clean = await inspectBmp({});
    expectComplete(clean);
    const result = await inspectBmp({ trailing: "EXTRA" });
    expect(status(result, CAP.embedded)).toBe(CheckStatus.Findings);
    expect(finding(result, IMAGE_RULES.embeddedTrailingData).evidence[0]?.excerpt).toContain(
      "EXTRA",
    );
  });

  test("BMP truncated before its pixel array is an integrity failure", async () => {
    const result = await inspectBmp({ truncateTo: 30 });
    expect(status(result, CAP.integrity)).toBe(CheckStatus.Findings);
    expect(ruleIds(result)).toContain(IMAGE_RULES.integrityTruncated);
  });

  test("standalone TIFF: dimensions, GPS and an EXIF thumbnail are reported", async () => {
    const result = await inspectTiff({
      make: "Apple",
      model: "iPhone 15",
      software: "iOS 17.2",
      gps: { latitude: [37, 46, 30], longitude: [122, 25, 10], longitudeRef: "W" },
      thumbnail: true,
    });
    expect(result.verifiedFormat).toBe("tiff");
    expect(status(result, CAP.parse)).toBe(CheckStatus.Passed);
    expect(finding(result, IMAGE_RULES.gpsLocation).evidence[0]?.excerpt).toContain("37.775000");
    expect(finding(result, IMAGE_RULES.gpsLocation).evidence[0]?.excerpt).toContain("W");
    expect(finding(result, IMAGE_RULES.embeddedThumbnail).evidence[0]?.locator).toContain(
      "thumbnail",
    );
    expectComplete(result);
  });
});

/* ------------------------------------------------------------------ */
/* Coverage honesty                                                   */
/* ------------------------------------------------------------------ */

describe("image inspector: coverage honesty", () => {
  test("SVG: claimed but unsupported - every capability is unverified", async () => {
    const bytes = new TextEncoder().encode(
      "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>",
    );
    const result = await inspect(bytes, "drawing.svg", "svg");
    expect(result.verifiedFormat).toBeNull();
    expect(status(result, CAP.parse)).toBe(CheckStatus.Unsupported);
    for (const capability of ALL_CAPABILITIES) expectNotVerified(result, capability);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified).toHaveLength(ALL_CAPABILITIES.length);
    expect(finding(result, IMAGE_RULES.parseUnsupportedFormat).evidence[0]?.excerpt).toContain(
      "<svg",
    );
  });

  test("non-image bytes with an image extension: parse FAILED, content unsupported", async () => {
    const result = await inspect(
      new TextEncoder().encode("this is a text file, not an image"),
      "fake.png",
      "png",
    );
    expect(status(result, CAP.parse)).toBe(CheckStatus.Failed);
    expect(finding(result, IMAGE_RULES.parseNotImage).evidence[0]?.excerpt).toContain(
      "this is a text file",
    );
    for (const capability of ALL_CAPABILITIES) expectNotVerified(result, capability);
    expect(result.coverage.unverified.length).toBeGreaterThan(0);
  });

  test("extensionless PNG is claimed by signature, not by file name", async () => {
    const bytes = new Uint8Array(buildPng({}));
    const file = new BufferFile(
      { fileId: "image-ext", fileName: "attachment", extension: null, size: bytes.length },
      bytes,
    );
    expect(await imageInspector.accepts(file)).toBe(true);
    const result = await imageInspector.inspect(file);
    expect(result.verifiedFormat).toBe("png");
    expectComplete(result);
  });

  test("unrelated extensions are not claimed", async () => {
    const file = new BufferFile(
      {
        fileId: "image-txt",
        fileName: "notes.txt",
        extension: "txt",
        size: 5,
      },
      new TextEncoder().encode("hello"),
    );
    expect(await imageInspector.accepts(file)).toBe(false);
  });
});
