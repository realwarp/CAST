import { deflateSync } from "node:zlib";
import { crc32 } from "./crc32.js";

/**
 * Synthetic image fixtures (PNG / JPEG / GIF / WebP / BMP / TIFF).
 *
 * The default builders emit structurally valid containers with a tiny pixel
 * payload - enough for the image inspector to walk, not enough to be a real
 * picture. Options inject real conditions: EXIF with GPS, XMP packets, text
 * chunks, thumbnails, CRC damage, truncation and trailing payloads. Nothing is
 * hand-written into a finding; the inspector has to discover it.
 */

const XML_XMP_WRAPPER = (body: string): string =>
  `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">` +
  body +
  `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

/* ------------------------------------------------------------------ */
/* TIFF / EXIF                                                         */
/* ------------------------------------------------------------------ */

export interface ExifGpsSpec {
  latitude: [number, number, number];
  latitudeRef?: "N" | "S";
  longitude: [number, number, number];
  longitudeRef?: "E" | "W";
  altitude?: number;
  /** 0 = above sea level, 1 = below. */
  altitudeRef?: 0 | 1;
}

export interface ExifSpec {
  make?: string;
  model?: string;
  software?: string;
  artist?: string;
  copyright?: string;
  description?: string;
  datetime?: string;
  datetimeOriginal?: string;
  bodySerial?: string;
  userComment?: string;
  /** Include an opaque vendor maker note. */
  makerNote?: boolean;
  gps?: ExifGpsSpec;
  /** Include a 4-byte JPEG-ish thumbnail in IFD1. */
  thumbnail?: boolean;
}

interface EncodedEntry {
  tag: number;
  type: number;
  count: number;
  data: Buffer;
}

const TYPE = { byte: 1, ascii: 2, short: 3, long: 4, rational: 5, undefined: 7 } as const;

function asciiEntry(tag: number, value: string): EncodedEntry {
  const data = Buffer.concat([Buffer.from(value, "latin1"), Buffer.from([0])]);
  return { tag, type: TYPE.ascii, count: data.length, data };
}

function longEntry(tag: number, value: number): EncodedEntry {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(value);
  return { tag, type: TYPE.long, count: 1, data };
}

function byteEntry(tag: number, values: number[]): EncodedEntry {
  return { tag, type: TYPE.byte, count: values.length, data: Buffer.from(values) };
}

function rationalEntry(tag: number, values: [number, number, number]): EncodedEntry {
  const data = Buffer.alloc(24);
  values.forEach((value, index) => {
    data.writeUInt32LE(Math.round(value * 1_000_000), index * 8);
    data.writeUInt32LE(1_000_000, index * 8 + 4);
  });
  return { tag, type: TYPE.rational, count: 3, data };
}

function altitudeEntry(value: number, ref: 0 | 1): EncodedEntry[] {
  const data = Buffer.alloc(8);
  data.writeUInt32LE(Math.round(Math.abs(value) * 100), 0);
  data.writeUInt32LE(100, 4);
  return [
    { tag: 5, type: TYPE.byte, count: 1, data: Buffer.from([ref]) },
    { tag: 6, type: TYPE.rational, count: 1, data },
  ];
}

interface TiffImageOptions {
  /** ImageWidth entry (0x0100), as a LONG in IFD0. */
  width?: number;
  /** ImageLength entry (0x0101), as a LONG in IFD0. */
  height?: number;
}

function directorySize(entries: readonly EncodedEntry[]): number {
  return entries.length === 0 ? 0 : 2 + entries.length * 12 + 4;
}

function setInlineLong(entries: EncodedEntry[], tag: number, value: number): void {
  const entry = entries.find((candidate) => candidate.tag === tag);
  if (!entry || entry.data.length !== 4) throw new Error(`entry 0x${tag.toString(16)} is not inline`);
  entry.data.writeUInt32LE(value);
}

/**
 * Serialize an EXIF block as little-endian TIFF.
 *
 * Layout: header (8 bytes), IFD0, the Exif sub-IFD, the GPS sub-IFD, IFD1 (only
 * when a thumbnail is requested), then one value area holding every entry value
 * larger than four bytes, then the thumbnail bytes. Offsets are assigned in a
 * first pass so the directory bytes and the value bytes agree.
 */
function buildTiffBlock(spec: ExifSpec, image: TiffImageOptions): Buffer {
  const ifd0: EncodedEntry[] = [];
  if (image.width !== undefined) ifd0.push(longEntry(0x0100, image.width));
  if (image.height !== undefined) ifd0.push(longEntry(0x0101, image.height));
  if (spec.description) ifd0.push(asciiEntry(0x010e, spec.description));
  if (spec.make) ifd0.push(asciiEntry(0x010f, spec.make));
  if (spec.model) ifd0.push(asciiEntry(0x0110, spec.model));
  if (spec.software) ifd0.push(asciiEntry(0x0131, spec.software));
  if (spec.datetime) ifd0.push(asciiEntry(0x0132, spec.datetime));
  if (spec.artist) ifd0.push(asciiEntry(0x013b, spec.artist));
  if (spec.copyright) ifd0.push(asciiEntry(0x8298, spec.copyright));

  const exif: EncodedEntry[] = [];
  if (spec.datetimeOriginal) exif.push(asciiEntry(0x9003, spec.datetimeOriginal));
  if (spec.bodySerial) exif.push(asciiEntry(0xa431, spec.bodySerial));
  if (spec.userComment) exif.push(asciiEntry(0x9286, spec.userComment));
  if (spec.makerNote) {
    exif.push({ tag: 0x927c, type: TYPE.undefined, count: 8, data: Buffer.from("MAKERNT0", "latin1") });
  }

  const gps: EncodedEntry[] = [];
  if (spec.gps) {
    gps.push(byteEntry(1, [spec.gps.latitudeRef === "S" ? 0x53 : 0x4e]));
    gps.push(rationalEntry(2, spec.gps.latitude));
    gps.push(byteEntry(3, [spec.gps.longitudeRef === "W" ? 0x57 : 0x45]));
    gps.push(rationalEntry(4, spec.gps.longitude));
    if (spec.gps.altitude !== undefined) {
      gps.push(...altitudeEntry(spec.gps.altitude, spec.gps.altitudeRef ?? 0));
    }
  }

  const thumbnail: EncodedEntry[] = spec.thumbnail
    ? [longEntry(0x0201, 0), longEntry(0x0202, 4)]
    : [];

  // Sub-IFD pointers change IFD0's size, so they are reserved before the
  // directory offsets are computed. Their values are patched below.
  if (exif.length > 0) ifd0.push(longEntry(0x8769, 0));
  if (gps.length > 0) ifd0.push(longEntry(0x8825, 0));

  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + directorySize(ifd0);
  const gpsOffset = exifOffset + directorySize(exif);
  const ifd1Offset = gpsOffset + directorySize(gps);
  const valueStart = ifd1Offset + directorySize(thumbnail);

  if (exif.length > 0) setInlineLong(ifd0, 0x8769, exifOffset);
  if (gps.length > 0) setInlineLong(ifd0, 0x8825, gpsOffset);

  // First pass: assign a value-area offset to every out-of-line entry.
  const valueOffsets = new Map<EncodedEntry, number>();
  let valueCursor = valueStart;
  for (const directory of [ifd0, exif, gps, thumbnail]) {
    for (const entry of directory) {
      if (entry.data.length <= 4) continue;
      valueOffsets.set(entry, valueCursor);
      valueCursor += entry.data.length + (entry.data.length % 2);
    }
  }

  const thumbnailBytes = spec.thumbnail ? Buffer.from([0xff, 0xd8, 0xff, 0xd9]) : null;
  const thumbnailOffset = valueCursor;
  if (thumbnailBytes) {
    setInlineLong(thumbnail, 0x0201, thumbnailOffset);
    setInlineLong(thumbnail, 0x0202, thumbnailBytes.length);
  }
  const total = valueCursor + (thumbnailBytes?.length ?? 0);

  const output = Buffer.alloc(total);
  output.write("II", 0, "latin1");
  output.writeUInt16LE(42, 2);
  output.writeUInt32LE(ifd0Offset, 4);

  const writeDirectory = (entries: EncodedEntry[], offset: number, nextOffset: number): void => {
    if (entries.length === 0) return;
    output.writeUInt16LE(entries.length, offset);
    entries.forEach((entry, index) => {
      const at = offset + 2 + index * 12;
      output.writeUInt16LE(entry.tag, at);
      output.writeUInt16LE(entry.type, at + 2);
      output.writeUInt32LE(entry.count, at + 4);
      if (entry.data.length <= 4) {
        entry.data.copy(output, at + 8);
      } else {
        const valueOffset = valueOffsets.get(entry);
        if (valueOffset === undefined) throw new Error("value offset was not assigned");
        output.writeUInt32LE(valueOffset, at + 8);
      }
    });
    output.writeUInt32LE(nextOffset, offset + 2 + entries.length * 12);
  };

  writeDirectory(ifd0, ifd0Offset, thumbnail.length > 0 ? ifd1Offset : 0);
  writeDirectory(exif, exifOffset, 0);
  writeDirectory(gps, gpsOffset, 0);
  writeDirectory(thumbnail, ifd1Offset, 0);

  for (const [entry, offset] of valueOffsets) entry.data.copy(output, offset);
  if (thumbnailBytes) thumbnailBytes.copy(output, thumbnailOffset);
  return output;
}

/** Serialize an EXIF block (TIFF structure with IFD0 / Exif / GPS). */
export function buildExifTiff(spec: ExifSpec): Buffer {
  return buildTiffBlock(spec, {});
}

/* ------------------------------------------------------------------ */
/* PNG                                                                 */
/* ------------------------------------------------------------------ */

export interface PngChunkSpec {
  type: string;
  data?: string | Uint8Array;
  /** Write a wrong CRC for this chunk. */
  corruptCrc?: boolean;
}

export interface PngSpec {
  width?: number;
  height?: number;
  /** tEXt chunks: keyword -> value. */
  text?: Record<string, string>;
  /** zTXt chunks: keyword -> value (deflated). */
  compressedText?: Record<string, string>;
  /** iTXt chunks. */
  internationalText?: { keyword: string; text: string; compressed?: boolean }[];
  exif?: ExifSpec;
  /** ISO timestamp written as a tIME chunk. */
  time?: string;
  omitIend?: boolean;
  /** Keep only this many bytes of the finished file. */
  truncateTo?: number;
  trailing?: string | Uint8Array;
  chunks?: PngChunkSpec[];
}

function pngChunk(type: string, data: Buffer, corruptCrc = false): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const typeBytes = Buffer.from(type, "latin1");
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(corruptCrc ? (crc32(crcInput) ^ 0xffffffff) >>> 0 : crc32(crcInput));
  return Buffer.concat([header, typeBytes, data, crc]);
}

export function buildPng(spec: PngSpec = {}): Buffer {
  const width = spec.width ?? 8;
  const height = spec.height ?? 8;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const chunks: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
  ];

  for (const [keyword, value] of Object.entries(spec.text ?? {})) {
    chunks.push(pngChunk("tEXt", Buffer.concat([Buffer.from(keyword, "latin1"), Buffer.from([0]), Buffer.from(value, "latin1")])));
  }
  for (const [keyword, value] of Object.entries(spec.compressedText ?? {})) {
    chunks.push(
      pngChunk(
        "zTXt",
        Buffer.concat([
          Buffer.from(keyword, "latin1"),
          Buffer.from([0, 0]),
          deflateSync(Buffer.from(value, "utf8")),
        ]),
      ),
    );
  }
  for (const entry of spec.internationalText ?? []) {
    const text = Buffer.from(entry.text, "utf8");
    chunks.push(
      pngChunk(
        "iTXt",
        Buffer.concat([
          Buffer.from(entry.keyword, "latin1"),
          Buffer.from([0]),
          Buffer.from([entry.compressed ? 1 : 0, 0]),
          Buffer.from([0]), // language tag
          Buffer.from([0]), // translated keyword
          entry.compressed ? deflateSync(text) : text,
        ]),
      ),
    );
  }
  if (spec.exif) {
    chunks.push(pngChunk("eXIf", buildExifTiff(spec.exif)));
  }
  if (spec.time) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(spec.time);
    if (match) {
      const time = Buffer.alloc(7);
      time.writeUInt16BE(Number(match[1]), 0);
      time[2] = Number(match[2]);
      time[3] = Number(match[3]);
      time[4] = Number(match[4]);
      time[5] = Number(match[5]);
      time[6] = Number(match[6]);
      chunks.push(pngChunk("tIME", time));
    }
  }
  for (const chunk of spec.chunks ?? []) {
    const data =
      typeof chunk.data === "string"
        ? Buffer.from(chunk.data, "utf8")
        : chunk.data
          ? Buffer.from(chunk.data)
          : Buffer.alloc(0);
    chunks.push(pngChunk(chunk.type, data, chunk.corruptCrc));
  }
  // A minimal IDAT so the file resembles a real image; the inspector does not decode it.
  chunks.push(pngChunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))));
  if (!spec.omitIend) chunks.push(pngChunk("IEND", Buffer.alloc(0)));

  let output = Buffer.concat(chunks);
  if (spec.trailing) {
    output = Buffer.concat([
      output,
      typeof spec.trailing === "string" ? Buffer.from(spec.trailing, "utf8") : Buffer.from(spec.trailing),
    ]);
  }
  if (spec.truncateTo !== undefined) output = output.subarray(0, spec.truncateTo);
  return output;
}

/* ------------------------------------------------------------------ */
/* JPEG                                                                */
/* ------------------------------------------------------------------ */

export interface JpegSpec {
  width?: number;
  height?: number;
  exif?: ExifSpec;
  xmp?: string;
  comment?: string;
  /** Add a Photoshop APP13 segment (IPTC carrier). */
  app13?: boolean;
  omitEoi?: boolean;
  /** Keep only this many bytes of the finished file. */
  truncateTo?: number;
  trailing?: string | Uint8Array;
  segments?: { marker: number; data?: string | Uint8Array }[];
}

function jpegSegment(marker: number, data: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([header, data]);
}

export function buildJpeg(spec: JpegSpec = {}): Buffer {
  const width = spec.width ?? 8;
  const height = spec.height ?? 8;
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];

  parts.push(jpegSegment(0xe0, Buffer.from("JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000", "latin1")));
  if (spec.exif) {
    parts.push(jpegSegment(0xe1, Buffer.concat([Buffer.from("Exif\u0000\u0000", "latin1"), buildExifTiff(spec.exif)])));
  }
  if (spec.xmp !== undefined) {
    parts.push(
      jpegSegment(
        0xe1,
        Buffer.concat([
          Buffer.from("http://ns.adobe.com/xap/1.0/\u0000", "latin1"),
          Buffer.from(spec.xmp, "utf8"),
        ]),
      ),
    );
  }
  if (spec.comment !== undefined) parts.push(jpegSegment(0xfe, Buffer.from(spec.comment, "utf8")));
  if (spec.app13) {
    parts.push(jpegSegment(0xed, Buffer.from("Photoshop 3.0\u00008BIM\u0004\u0004\u0000\u0000\u0000\u0000", "latin1")));
  }
  for (const segment of spec.segments ?? []) {
    const data =
      typeof segment.data === "string"
        ? Buffer.from(segment.data, "latin1")
        : segment.data
          ? Buffer.from(segment.data)
          : Buffer.alloc(0);
    parts.push(jpegSegment(segment.marker, data));
  }

  const sof = Buffer.alloc(6 + 3);
  sof[0] = 8;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = 1; // components
  sof[6] = 1;
  sof[7] = 0x11;
  sof[8] = 0;
  parts.push(jpegSegment(0xc0, sof));

  const sos = Buffer.from([1, 1, 0, 0, 63, 0]);
  parts.push(jpegSegment(0xda, sos));
  parts.push(Buffer.from([0x00, 0x01, 0x02, 0x03]));
  if (!spec.omitEoi) parts.push(Buffer.from([0xff, 0xd9]));

  let output = Buffer.concat(parts);
  if (spec.trailing) {
    output = Buffer.concat([
      output,
      typeof spec.trailing === "string" ? Buffer.from(spec.trailing, "utf8") : Buffer.from(spec.trailing),
    ]);
  }
  if (spec.truncateTo !== undefined) output = output.subarray(0, spec.truncateTo);
  return output;
}

/* ------------------------------------------------------------------ */
/* GIF                                                                 */
/* ------------------------------------------------------------------ */

export interface GifSpec {
  width?: number;
  height?: number;
  comment?: string;
  xmp?: string;
  omitTrailer?: boolean;
  /** Keep only this many bytes of the finished file. */
  truncateTo?: number;
  trailing?: string | Uint8Array;
}

function gifSubBlocks(data: Buffer): Buffer {
  const blocks: Buffer[] = [];
  for (let offset = 0; offset < data.length; offset += 255) {
    const slice = data.subarray(offset, Math.min(offset + 255, data.length));
    blocks.push(Buffer.from([slice.length]), slice);
  }
  blocks.push(Buffer.from([0]));
  return Buffer.concat(blocks);
}

export function buildGif(spec: GifSpec = {}): Buffer {
  const header = Buffer.alloc(13);
  header.write("GIF89a", 0, "latin1");
  header.writeUInt16LE(spec.width ?? 8, 6);
  header.writeUInt16LE(spec.height ?? 8, 8);
  header[10] = 0; // no global colour table
  const parts: Buffer[] = [header];
  if (spec.comment !== undefined) {
    parts.push(Buffer.concat([Buffer.from([0x21, 0xfe]), gifSubBlocks(Buffer.from(spec.comment, "utf8"))]));
  }
  if (spec.xmp !== undefined) {
    parts.push(
      Buffer.concat([
        Buffer.from([0x21, 0xff, 0x0b]),
        Buffer.from("XMP DataXMP", "latin1"),
        gifSubBlocks(Buffer.from(spec.xmp, "utf8")),
      ]),
    );
  }
  // Minimal image descriptor and a two-byte LZW payload.
  const descriptor = Buffer.alloc(10);
  descriptor[0] = 0x2c;
  descriptor.writeUInt16LE(0, 1);
  descriptor.writeUInt16LE(0, 3);
  descriptor.writeUInt16LE(spec.width ?? 8, 5);
  descriptor.writeUInt16LE(spec.height ?? 8, 7);
  descriptor[9] = 0;
  parts.push(descriptor);
  parts.push(Buffer.from([2, 2, 0x44, 0x01, 0]));
  if (!spec.omitTrailer) parts.push(Buffer.from([0x3b]));

  let output = Buffer.concat(parts);
  if (spec.trailing) {
    output = Buffer.concat([
      output,
      typeof spec.trailing === "string" ? Buffer.from(spec.trailing, "utf8") : Buffer.from(spec.trailing),
    ]);
  }
  if (spec.truncateTo !== undefined) output = output.subarray(0, spec.truncateTo);
  return output;
}

/* ------------------------------------------------------------------ */
/* WebP                                                                */
/* ------------------------------------------------------------------ */

export interface WebpSpec {
  width?: number;
  height?: number;
  exif?: ExifSpec;
  xmp?: string;
  /** Omit the VP8L image chunk (container-only fixture). */
  omitImage?: boolean;
  trailing?: string | Uint8Array;
}

function riffChunk(fourcc: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, "latin1");
  header.writeUInt32LE(data.length, 4);
  const padding = data.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([header, data, padding]);
}

export function buildWebp(spec: WebpSpec = {}): Buffer {
  const width = spec.width ?? 8;
  const height = spec.height ?? 8;
  const vp8x = Buffer.alloc(10);
  vp8x.writeUIntLE(width - 1, 4, 3);
  vp8x.writeUIntLE(height - 1, 7, 3);
  const body: Buffer[] = [riffChunk("VP8X", vp8x)];
  if (!spec.omitImage) {
    const vp8l = Buffer.alloc(5);
    vp8l[0] = 0x2f;
    vp8l.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
    body.push(riffChunk("VP8L", vp8l));
  }
  if (spec.exif) body.push(riffChunk("EXIF", buildExifTiff(spec.exif)));
  if (spec.xmp !== undefined) body.push(riffChunk("XMP ", Buffer.from(spec.xmp, "utf8")));
  const payload = Buffer.concat(body);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(payload.length + 4, 4);
  header.write("WEBP", 8, "latin1");
  let output = Buffer.concat([header, payload]);
  if (spec.trailing) {
    output = Buffer.concat([
      output,
      typeof spec.trailing === "string" ? Buffer.from(spec.trailing, "utf8") : Buffer.from(spec.trailing),
    ]);
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* BMP                                                                 */
/* ------------------------------------------------------------------ */

export interface BmpSpec {
  width?: number;
  height?: number;
  /** Lie about the file size in the bitmap file header. */
  declaredSize?: number;
  trailing?: string | Uint8Array;
  /** Keep only this many bytes of the finished file. */
  truncateTo?: number;
}

export function buildBmp(spec: BmpSpec = {}): Buffer {
  const width = spec.width ?? 4;
  const height = spec.height ?? 4;
  const pixelBytes = 4;
  const dataOffset = 14 + 40;
  const total = dataOffset + pixelBytes;

  const header = Buffer.alloc(dataOffset);
  header.write("BM", 0, "latin1");
  header.writeUInt32LE(spec.declaredSize ?? total, 2);
  header.writeUInt32LE(dataOffset, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixelBytes, 34);

  let output = Buffer.concat([header, Buffer.from([0x11, 0x22, 0x33, 0x44])]);
  if (spec.trailing) {
    output = Buffer.concat([
      output,
      typeof spec.trailing === "string" ? Buffer.from(spec.trailing, "utf8") : Buffer.from(spec.trailing),
    ]);
  }
  if (spec.truncateTo !== undefined) output = output.subarray(0, spec.truncateTo);
  return output;
}

/* ------------------------------------------------------------------ */
/* TIFF                                                                */
/* ------------------------------------------------------------------ */

export interface TiffSpec extends ExifSpec {
  width?: number;
  height?: number;
}

export function buildTiff(spec: TiffSpec = {}): Buffer {
  return buildTiffBlock(spec, {
    width: spec.width ?? 8,
    height: spec.height ?? 8,
  });
}

/* ------------------------------------------------------------------ */
/* XMP helpers                                                         */
/* ------------------------------------------------------------------ */

export function xmpPacket(body: string): string {
  return XML_XMP_WRAPPER(body);
}

export function xmpSoftware(value: string): string {
  return xmpPacket(`<xmp:CreatorTool>${escapeXml(value)}</xmp:CreatorTool>`);
}

export function xmpCreator(value: string): string {
  return xmpPacket(
    `<dc:creator><rdf:Seq><rdf:li>${escapeXml(value)}</rdf:li></rdf:Seq></dc:creator>`,
  );
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
