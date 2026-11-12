/**
 * Deterministic image inspector.
 *
 * Scope: PNG, JPEG, GIF, WebP, BMP and TIFF containers. Every parser here reads
 * bytes only - no image is decoded, no embedded preview is rendered, no URL is
 * fetched. The inspector reports what the container *stores*, not what a decoder
 * would draw.
 *
 * Honesty rules applied throughout:
 * - A format this parser does not implement (HEIC, AVIF, SVG, ...) is declared
 *   UNSUPPORTED. Unknown content is never reported as clean.
 * - A metadata container that exists but cannot be decoded (compressed PNG text,
 *   malformed XMP, IPTC block, truncated TIFF directory) makes the metadata
 *   check SKIPPED with a limitation. Findings already recorded still surface.
 * - Truncation and CRC failures are integrity findings; bytes after the
 *   container's end are reported as a possible hidden payload.
 * - Pixel data is deliberately not decoded. The integrity capability is scoped
 *   to container structure and says so.
 */
import { inflateSync } from "node:zlib";
import {
  type CapabilityDeclaration,
  type FindingCategory,
  type Severity,
} from "@cast/shared";
import {
  InspectionRecorder,
  type FileInspection,
  type Inspector,
  type InspectableFile,
} from "./framework.js";
import { parseXml, textContent, walk, type XmlElement } from "./xml.js";

export const IMAGE_SOURCE = "image-container-reader";

const IMAGE_MAX_CHUNKS = 4096;
const IMAGE_MAX_IFD_ENTRIES = 512;
const IMAGE_MAX_TIFF_BYTES = 16 * 1024 * 1024;
const IMAGE_TEXT_MAX = 512;
const IMAGE_XMP_MAX_ELEMENTS = 50_000;
const INFLATE_MAX_BYTES = 256 * 1024;

const IMAGE_CAPABILITIES: readonly CapabilityDeclaration[] = [
  { id: "image.parse", label: "Image container parses (format header and dimensions)", securityRelevant: true },
  { id: "image.metadata", label: "Embedded metadata (author, software, camera, timestamps)", securityRelevant: true },
  { id: "image.gps", label: "GPS location metadata", securityRelevant: true },
  { id: "image.embedded", label: "Embedded previews, thumbnails and trailing data", securityRelevant: true },
  { id: "image.integrity", label: "Container structure is complete and consistent", securityRelevant: true },
];

const CAP = {
  parse: "image.parse",
  metadata: "image.metadata",
  gps: "image.gps",
  embedded: "image.embedded",
  integrity: "image.integrity",
} as const;

export const IMAGE_RULES = {
  parseUnsupportedFormat: "image.parse.unsupported_format",
  parseBadHeader: "image.parse.bad_header",
  parseNotImage: "image.parse.not_an_image",
  metadataSoftware: "image.metadata.software",
  metadataAuthor: "image.metadata.author",
  metadataCamera: "image.metadata.camera",
  metadataDatetime: "image.metadata.datetime",
  metadataSerial: "image.metadata.serial",
  metadataCopyright: "image.metadata.copyright",
  metadataDescription: "image.metadata.description",
  metadataComment: "image.metadata.comment",
  metadataMakerNote: "image.metadata.maker_note",
  metadataIncomplete: "image.metadata.incomplete",
  gpsLocation: "image.gps.location",
  embeddedThumbnail: "image.embedded.thumbnail",
  embeddedTrailingData: "image.embedded.trailing_data",
  integrityTruncated: "image.integrity.truncated",
  integrityCrcMismatch: "image.integrity.crc_mismatch",
  integrityMalformed: "image.integrity.malformed_structure",
} as const;

type ImageFormat = "png" | "jpeg" | "gif" | "webp" | "bmp" | "tiff" | null;

const SUPPORTED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "jpe", "jfif", "gif", "webp", "bmp", "tif", "tiff"]);

/** Extensions the inspector claims but cannot parse: reported as unsupported. */
const UNSUPPORTED_EXTENSIONS = new Set(["svg", "svgz", "heic", "heif", "avif", "ico", "jxl", "jp2", "psd"]);

/* ------------------------------------------------------------------ */
/* Byte reading                                                        */
/* ------------------------------------------------------------------ */

class Bytes {
  constructor(readonly data: Uint8Array) {}

  get length(): number {
    return this.data.length;
  }

  u8(offset: number): number | null {
    return offset >= 0 && offset < this.data.length ? this.data[offset]! : null;
  }

  u16be(offset: number): number | null {
    if (offset < 0 || offset + 2 > this.data.length) return null;
    return (this.data[offset]! << 8) | this.data[offset + 1]!;
  }

  u16le(offset: number): number | null {
    if (offset < 0 || offset + 2 > this.data.length) return null;
    return this.data[offset]! | (this.data[offset + 1]! << 8);
  }

  u32be(offset: number): number | null {
    if (offset < 0 || offset + 4 > this.data.length) return null;
    return (
      this.data[offset]! * 0x1000000 +
      ((this.data[offset + 1]! << 16) | (this.data[offset + 2]! << 8) | this.data[offset + 3]!)
    );
  }

  u32le(offset: number): number | null {
    if (offset < 0 || offset + 4 > this.data.length) return null;
    return (
      this.data[offset]! +
      this.data[offset + 1]! * 0x100 +
      this.data[offset + 2]! * 0x10000 +
      this.data[offset + 3]! * 0x1000000
    );
  }

  i32le(offset: number): number | null {
    const value = this.u32le(offset);
    if (value === null) return null;
    return value > 0x7fffffff ? value - 0x100000000 : value;
  }

  slice(offset: number, length: number): Uint8Array | null {
    if (offset < 0 || length < 0 || offset + length > this.data.length) return null;
    return this.data.subarray(offset, offset + length);
  }

  /** Latin-1 text; used for ASCII-typed fields (EXIF, JPEG comments). */
  latin1(offset: number, length: number): string | null {
    const slice = this.slice(offset, length);
    if (!slice) return null;
    let out = "";
    for (const byte of slice) out += String.fromCharCode(byte);
    return out;
  }

  ascii(offset: number, length: number): string | null {
    return this.latin1(offset, length);
  }

  matches(offset: number, expected: readonly number[]): boolean {
    if (offset < 0 || offset + expected.length > this.data.length) return false;
    for (let index = 0; index < expected.length; index += 1) {
      if (this.data[offset + index] !== expected[index]) return false;
    }
    return true;
  }

  indexOfSequence(sequence: readonly number[], from: number): number {
    const [first] = sequence;
    if (first === undefined) return -1;
    const last = this.data.length - sequence.length;
    for (let offset = Math.max(0, from); offset <= last; offset += 1) {
      if (this.data[offset] !== first) continue;
      if (this.matches(offset, sequence)) return offset;
    }
    return -1;
  }
}

/* ------------------------------------------------------------------ */
/* TIFF / EXIF                                                         */
/* ------------------------------------------------------------------ */

const TAG = {
  imageDescription: 0x010e,
  make: 0x010f,
  model: 0x0110,
  orientation: 0x0112,
  software: 0x0131,
  datetime: 0x0132,
  artist: 0x013b,
  copyright: 0x8298,
  exifIfd: 0x8769,
  gpsIfd: 0x8825,
  datetimeOriginal: 0x9003,
  datetimeDigitized: 0x9004,
  makerNote: 0x927c,
  userComment: 0x9286,
  bodySerial: 0xa431,
  lensSerial: 0xa435,
  imageWidth: 0x0100,
  imageLength: 0x0101,
  thumbnailOffset: 0x0201,
  thumbnailLength: 0x0202,
} as const;

const GPS_TAG = {
  latitudeRef: 1,
  latitude: 2,
  longitudeRef: 3,
  longitude: 4,
  altitudeRef: 5,
  altitude: 6,
  dateStamp: 29,
} as const;

interface TiffEntry {
  tag: number;
  type: number;
  count: number;
  text: string | null;
  numbers: number[] | null;
}

interface TiffDirectory {
  offset: number;
  entries: Map<number, TiffEntry>;
  nextOffset: number;
}

interface TiffData {
  littleEndian: boolean;
  ifd0: TiffDirectory;
  exif: TiffDirectory | null;
  gps: TiffDirectory | null;
  thumbnail: { offset: number; length: number } | null;
  problem: string | null;
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

function readTiff(raw: Uint8Array): TiffData | null {
  const bytes = new Bytes(raw);
  if (raw.length < 8) return null;
  const order = bytes.ascii(0, 2);
  const littleEndian = order === "II";
  if (!littleEndian && order !== "MM") return null;

  const readU16 = (offset: number): number | null =>
    littleEndian ? bytes.u16le(offset) : bytes.u16be(offset);
  const readU32 = (offset: number): number | null =>
    littleEndian ? bytes.u32le(offset) : bytes.u32be(offset);
  const readI32 = (offset: number): number | null => {
    const value = readU32(offset);
    if (value === null) return null;
    return value > 0x7fffffff ? value - 0x100000000 : value;
  };

  if (readU16(2) !== 42) return null;
  const firstIfd = readU32(4);
  if (firstIfd === null) return null;

  let problem: string | null = null;
  const visited = new Set<number>();

  const readDirectory = (offset: number): TiffDirectory | null => {
    if (offset === 0) return null;
    if (offset + 2 > raw.length) {
      problem = `IFD offset ${offset} is outside the metadata block`;
      return null;
    }
    if (visited.has(offset)) {
      problem = `IFD at ${offset} is referenced twice`;
      return null;
    }
    visited.add(offset);
    const entryCount = readU16(offset);
    if (entryCount === null) {
      problem = `IFD at ${offset} cannot be read`;
      return null;
    }
    if (entryCount > IMAGE_MAX_IFD_ENTRIES) {
      problem = `IFD at ${offset} declares ${entryCount} entries (limit ${IMAGE_MAX_IFD_ENTRIES})`;
      return null;
    }
    const entries = new Map<number, TiffEntry>();
    for (let index = 0; index < entryCount; index += 1) {
      const entryOffset = offset + 2 + index * 12;
      if (entryOffset + 12 > raw.length) {
        problem = `IFD at ${offset} is truncated`;
        break;
      }
      const tag = readU16(entryOffset);
      const type = readU16(entryOffset + 2);
      const count = readU32(entryOffset + 4);
      if (tag === null || type === null || count === null) continue;
      const size = TYPE_SIZES[type];
      if (size === undefined) continue;
      const total = size * count;
      if (total > IMAGE_MAX_TIFF_BYTES) {
        problem = `tag 0x${tag.toString(16)} declares ${total} bytes of value data`;
        continue;
      }
      let valueOffset = entryOffset + 8;
      if (total > 4) {
        const indirect = readU32(entryOffset + 8);
        if (indirect === null) continue;
        valueOffset = indirect;
      }
      if (valueOffset + total > raw.length) {
        problem = `tag 0x${tag.toString(16)} value is outside the metadata block`;
        continue;
      }
      const entry: TiffEntry = { tag, type, count, text: null, numbers: null };
      if (type === 2) {
        const text = bytes.latin1(valueOffset, total);
        if (text !== null) entry.text = text.replace(/\u0000+$/g, "").trim();
      } else if (type === 1 || type === 7) {
        entry.numbers = [...raw.subarray(valueOffset, valueOffset + total)];
      } else if (type === 3 || type === 4 || type === 8 || type === 9) {
        const numbers: number[] = [];
        for (let item = 0; item < count && item < 16; item += 1) {
          const value =
            type === 3
              ? readU16(valueOffset + item * 2)
              : type === 4 || type === 9
                ? (type === 9 ? readI32 : readU32)(valueOffset + item * 4)
                : readU16(valueOffset + item * 2);
          if (value === null) break;
          numbers.push(type === 8 && value > 0x7fff ? value - 0x10000 : value);
        }
        entry.numbers = numbers;
      } else if (type === 5 || type === 10) {
        const numbers: number[] = [];
        for (let item = 0; item < count && item < 8; item += 1) {
          const base = valueOffset + item * 8;
          const numerator = type === 5 ? readU32(base) : readI32(base);
          const denominator = type === 5 ? readU32(base + 4) : readI32(base + 4);
          if (numerator === null || denominator === null || denominator === 0) continue;
          numbers.push(numerator / denominator);
        }
        entry.numbers = numbers;
      }
      if (!entries.has(tag)) entries.set(tag, entry);
    }
    const nextOffset =
      readU32(offset + 2 + entryCount * 12) ?? 0;
    return {
      offset,
      entries,
      nextOffset,
    };
  };

  if (firstIfd + 2 > raw.length) {
    problem = `IFD offset ${firstIfd} is outside the metadata block`;
    return null;
  }
  const ifd0 = readDirectory(firstIfd);
  if (!ifd0) return { littleEndian, ifd0: emptyDirectory(), exif: null, gps: null, thumbnail: null, problem: problem ?? "IFD0 could not be read" };

  const exifPointer = ifd0.entries.get(TAG.exifIfd)?.numbers?.[0];
  const gpsPointer = ifd0.entries.get(TAG.gpsIfd)?.numbers?.[0];
  const exif = typeof exifPointer === "number" ? readDirectory(exifPointer) : null;
  const gps = typeof gpsPointer === "number" ? readDirectory(gpsPointer) : null;

  // IFD1 is the thumbnail directory: it is the successor of IFD0.
  const ifd1 = ifd0.nextOffset > 0 ? readDirectory(ifd0.nextOffset) : null;
  const thumbnailOffset = ifd1?.entries.get(TAG.thumbnailOffset)?.numbers?.[0];
  const thumbnailLength = ifd1?.entries.get(TAG.thumbnailLength)?.numbers?.[0];
  const thumbnail =
    typeof thumbnailOffset === "number" && typeof thumbnailLength === "number" && thumbnailLength > 0
      ? { offset: thumbnailOffset, length: thumbnailLength }
      : null;

  return {
    littleEndian,
    ifd0,
    exif,
    gps,
    thumbnail,
    problem,
  };
}

function emptyDirectory(): TiffDirectory {
  return { offset: 0, entries: new Map(), nextOffset: 0 };
}

function tiffText(directory: TiffDirectory | null, tag: number): string | null {
  const entry = directory?.entries.get(tag);
  return entry?.text && entry.text.length > 0 ? entry.text : null;
}

function gpsNumbers(directory: TiffDirectory | null, tag: number): number[] {
  return directory?.entries.get(tag)?.numbers ?? [];
}

function gpsRef(directory: TiffDirectory | null, tag: number): string | null {
  const entry = directory?.entries.get(tag);
  if (!entry) return null;
  if (entry.text) return entry.text.trim();
  if (entry.numbers && entry.numbers.length > 0) {
    return String.fromCharCode(entry.numbers[0]!);
  }
  return null;
}

function decimalDegrees(values: number[]): number | null {
  if (values.length < 3) return null;
  const [degrees, minutes, seconds] = values as [number, number, number];
  const decimal = degrees + minutes / 60 + seconds / 3600;
  if (!Number.isFinite(decimal) || decimal > 180) return null;
  return decimal;
}

/* ------------------------------------------------------------------ */
/* Metadata collection                                                 */
/* ------------------------------------------------------------------ */

type MetadataKind =
  | "software"
  | "author"
  | "camera"
  | "datetime"
  | "serial"
  | "copyright"
  | "description"
  | "comment";

interface MetadataField {
  kind: MetadataKind;
  value: string;
  locator: string;
}

const METADATA_RULES: Record<MetadataKind, { ruleId: string; severity: Severity; category: FindingCategory; title: string }> = {
  software: {
    ruleId: IMAGE_RULES.metadataSoftware,
    severity: "low",
    category: "metadata",
    title: "Authoring software recorded",
  },
  author: {
    ruleId: IMAGE_RULES.metadataAuthor,
    severity: "medium",
    category: "personal_data",
    title: "Author or artist recorded",
  },
  camera: {
    ruleId: IMAGE_RULES.metadataCamera,
    severity: "low",
    category: "metadata",
    title: "Camera model recorded",
  },
  datetime: {
    ruleId: IMAGE_RULES.metadataDatetime,
    severity: "low",
    category: "metadata",
    title: "Capture or edit timestamp recorded",
  },
  serial: {
    ruleId: IMAGE_RULES.metadataSerial,
    severity: "medium",
    category: "metadata",
    title: "Device or lens serial number recorded",
  },
  copyright: {
    ruleId: IMAGE_RULES.metadataCopyright,
    severity: "low",
    category: "metadata",
    title: "Copyright notice recorded",
  },
  description: {
    ruleId: IMAGE_RULES.metadataDescription,
    severity: "low",
    category: "metadata",
    title: "Image description recorded",
  },
  comment: {
    ruleId: IMAGE_RULES.metadataComment,
    severity: "medium",
    category: "comments",
    title: "Comment stored in the image",
  },
};

function clip(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= IMAGE_TEXT_MAX ? normalized : `${normalized.slice(0, IMAGE_TEXT_MAX - 1)}…`;
}

/* ------------------------------------------------------------------ */
/* Container parsers                                                   */
/* ------------------------------------------------------------------ */

interface ContainerResult {
  format: ImageFormat;
  width: number | null;
  height: number | null;
  /** Structural defects found while walking the container. */
  integrity: { ruleId: string; title: string; explanation: string; locator: string; severity: Severity }[];
  /** True when the container could not be walked to its end. */
  truncated: boolean;
  /** True when a cap stopped the walk before completion. */
  capped: boolean;
  /** Defects that prevent metadata enumeration (not integrity problems). */
  metadataProblems: string[];
  fields: MetadataField[];
  gps: { latitude: string; longitude: string; altitude: string | null; locator: string } | null;
  embedded: {
    ruleId: string;
    title: string;
    explanation: string;
    locator: string;
    excerpt?: string;
    limitation?: string;
  }[];
  /** Bytes that follow the logical end of the container. */
  trailingBytes: number;
}

function emptyResult(format: ImageFormat): ContainerResult {
  return {
    format,
    width: null,
    height: null,
    integrity: [],
    truncated: false,
    capped: false,
    metadataProblems: [],
    fields: [],
    gps: null,
    embedded: [],
    trailingBytes: 0,
  };
}

function addTiffMetadata(result: ContainerResult, tiff: TiffData, locator: string): void {
  if (tiff.problem) result.metadataProblems.push(`${locator}: ${tiff.problem}`);
  const ifd0 = tiff.ifd0;
  const exif = tiff.exif;

  const make = tiffText(ifd0, TAG.make);
  const model = tiffText(ifd0, TAG.model);
  if (make || model) {
    result.fields.push({
      kind: "camera",
      value: [make, model].filter((value): value is string => Boolean(value)).join(" "),
      locator: `${locator} (Make/Model)`,
    });
  }
  const software = tiffText(ifd0, TAG.software);
  if (software) result.fields.push({ kind: "software", value: software, locator: `${locator} (Software)` });
  const artist = tiffText(ifd0, TAG.artist);
  if (artist) result.fields.push({ kind: "author", value: artist, locator: `${locator} (Artist)` });
  const copyright = tiffText(ifd0, TAG.copyright);
  if (copyright) {
    result.fields.push({ kind: "copyright", value: copyright, locator: `${locator} (Copyright)` });
  }
  const description = tiffText(ifd0, TAG.imageDescription);
  if (description) {
    result.fields.push({ kind: "description", value: description, locator: `${locator} (ImageDescription)` });
  }
  const datetime = tiffText(ifd0, TAG.datetime);
  if (datetime) result.fields.push({ kind: "datetime", value: datetime, locator: `${locator} (DateTime)` });
  const original = tiffText(exif, TAG.datetimeOriginal);
  if (original) {
    result.fields.push({
      kind: "datetime",
      value: original,
      locator: `${locator} (DateTimeOriginal)`,
    });
  }
  const serial = tiffText(exif, TAG.bodySerial) ?? tiffText(exif, TAG.lensSerial);
  if (serial) result.fields.push({ kind: "serial", value: serial, locator: `${locator} (serial)` });
  const userComment = tiffText(exif, TAG.userComment);
  if (userComment) {
    // EXIF UserComment often starts with an 8-byte character-code prefix.
    const cleaned = userComment.replace(/^ASCII\u0000+/, "").replace(/^\u0000+/, "").trim();
    if (cleaned.length > 0) {
      result.fields.push({ kind: "comment", value: cleaned, locator: `${locator} (UserComment)` });
    }
  }
  if (exif?.entries.has(TAG.makerNote)) {
    result.embedded.push({
      ruleId: IMAGE_RULES.metadataMakerNote,
      title: "Undecoded camera maker note present",
      explanation:
        "The EXIF block contains a vendor maker note. CAST does not decode vendor-specific maker notes, and they can carry device serial numbers or owner strings.",
      locator: `${locator} (MakerNote)`,
      limitation: "vendor maker note contents were not decoded",
    });
  }

  if (tiff.gps) {
    const latitudeRef = gpsRef(tiff.gps, GPS_TAG.latitudeRef) === "S" ? "S" : "N";
    const longitudeRef = gpsRef(tiff.gps, GPS_TAG.longitudeRef) === "W" ? "W" : "E";
    const latitude = decimalDegrees(gpsNumbers(tiff.gps, GPS_TAG.latitude));
    const longitude = decimalDegrees(gpsNumbers(tiff.gps, GPS_TAG.longitude));
    if (latitude !== null || longitude !== null) {
      const altitudeValues = gpsNumbers(tiff.gps, GPS_TAG.altitude);
      const altitude =
        altitudeValues.length > 0
          ? `${Math.abs(altitudeValues[0]!).toFixed(1)} m${gpsRef(tiff.gps, GPS_TAG.altitudeRef) === "\u0001" ? " below sea level" : ""}`
          : null;
      result.gps = {
        latitude:
          latitude === null ? "unknown" : `${latitude.toFixed(6)}° ${latitudeRef}`,
        longitude:
          longitude === null ? "unknown" : `${longitude.toFixed(6)}° ${longitudeRef}`,
        altitude,
        locator: `${locator} (GPS IFD)`,
      };
    }
  }

  if (tiff.thumbnail) {
    result.embedded.push({
      ruleId: IMAGE_RULES.embeddedThumbnail,
      title: "Embedded EXIF thumbnail",
      explanation:
        "A preview image is stored inside the EXIF block. It can show content that was replaced or cropped in the main image.",
      locator: `${locator} (thumbnail at ${tiff.thumbnail.offset}, ${tiff.thumbnail.length} bytes)`,
    });
  }
}

/* ---- PNG ---------------------------------------------------------- */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parsePng(raw: Uint8Array): ContainerResult {
  const bytes = new Bytes(raw);
  const result = emptyResult("png");
  let offset = 8;
  let chunks = 0;
  let sawIhdr = false;
  let sawIend = false;

  while (offset + 8 <= raw.length && chunks < IMAGE_MAX_CHUNKS) {
    chunks += 1;
    const length = bytes.u32be(offset);
    const type = bytes.ascii(offset + 4, 4);
    if (length === null || type === null) break;
    if (length > 0x7fffffff) {
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityMalformed,
        title: "PNG chunk declares an impossible length",
        explanation: `The chunk at byte ${offset} (${type}) declares ${length} bytes, which exceeds the PNG limit.`,
        locator: `byte ${offset}`,
        severity: "high",
      });
      result.metadataProblems.push("chunk length is impossible");
      break;
    }
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > raw.length) {
      result.truncated = true;
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityTruncated,
        title: `PNG truncated inside ${type} chunk`,
        explanation: `The ${type} chunk declares ${length} bytes but the file ends before the chunk and its CRC are complete.`,
        locator: `${type} chunk at byte ${offset}`,
        severity: "high",
      });
      break;
    }
    const storedCrc = bytes.u32be(dataEnd);
    const actualCrc = crc32(raw, offset + 4, dataEnd);
    if (storedCrc !== null && storedCrc !== actualCrc) {
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityCrcMismatch,
        title: `PNG chunk CRC mismatch in ${type}`,
        explanation: `The ${type} chunk CRC does not match its contents (stored 0x${storedCrc.toString(16)}, computed 0x${actualCrc.toString(16)}). The chunk was modified or corrupted.`,
        locator: `${type} chunk at byte ${offset}`,
        severity: "medium",
      });
    }

    if (type === "IHDR") {
      sawIhdr = true;
      result.width = bytes.u32be(dataStart) ?? null;
      result.height = bytes.u32be(dataStart + 4) ?? null;
    } else if (type === "tEXt") {
      const payload = bytes.slice(dataStart, length);
      if (payload) {
        const separator = payload.indexOf(0);
        const keyword = separator >= 0 ? latin1Of(payload, 0, separator) : latin1Of(payload, 0, payload.length);
        const value = separator >= 0 ? latin1Of(payload, separator + 1, payload.length) : "";
        addPngText(result, keyword, value, `${type} chunk`);
      }
    } else if (type === "zTXt") {
      const payload = bytes.slice(dataStart, length);
      if (payload) {
        const separator = payload.indexOf(0);
        const keyword = separator >= 0 ? latin1Of(payload, 0, separator) : "";
        if (separator >= 0 && payload.length > separator + 2) {
          const compressed = payload.subarray(separator + 2);
          try {
            const inflated = inflateSync(compressed, { maxOutputLength: INFLATE_MAX_BYTES });
            addPngText(result, keyword, latin1Of(inflated, 0, Math.min(inflated.length, IMAGE_TEXT_MAX)), `${type} chunk`);
          } catch {
            result.metadataProblems.push(
              `compressed text chunk "${keyword}" could not be decompressed within the ${INFLATE_MAX_BYTES}-byte limit`,
            );
          }
        }
      }
    } else if (type === "iTXt") {
      const payload = bytes.slice(dataStart, length);
      if (payload) {
        const separator = payload.indexOf(0);
        if (separator < 0) {
          result.metadataProblems.push("international text chunk has no keyword separator");
        } else {
          const keyword = latin1Of(payload, 0, separator);
          const rest = payload.subarray(separator + 1);
          const compressed = rest[0] === 1;
          // skip compression method, language tag, translated keyword
          let cursor = 2;
          const languageEnd = rest.indexOf(0, cursor);
          cursor = languageEnd >= 0 ? languageEnd + 1 : rest.length;
          const translatedEnd = rest.indexOf(0, cursor);
          cursor = translatedEnd >= 0 ? translatedEnd + 1 : rest.length;
          const textBytes = rest.subarray(cursor);
          try {
            const decoded = compressed
              ? inflateSync(textBytes, { maxOutputLength: INFLATE_MAX_BYTES })
              : textBytes;
            addPngText(
              result,
              keyword,
              new TextDecoder("utf-8", { fatal: true }).decode(decoded).replace(/\u0000+$/g, ""),
              `${type} chunk`,
            );
          } catch {
            result.metadataProblems.push(
              `international text chunk "${keyword}" could not be decoded`,
            );
          }
        }
      }
    } else if (type === "eXIf") {
      const payload = bytes.slice(dataStart, length);
      if (payload) {
        const tiff = readTiff(payload);
        if (tiff) addTiffMetadata(result, tiff, "PNG eXIf");
        else result.metadataProblems.push("eXIf chunk is not a readable TIFF structure");
      }
    } else if (type === "tIME") {
      if (length >= 7) {
        const year = bytes.u16be(dataStart);
        const month = bytes.u8(dataStart + 2);
        const day = bytes.u8(dataStart + 3);
        const hour = bytes.u8(dataStart + 4);
        const minute = bytes.u8(dataStart + 5);
        const second = bytes.u8(dataStart + 6);
        if (year !== null && month !== null && day !== null) {
          result.fields.push({
            kind: "datetime",
            value: `${year}-${pad(month)}-${pad(day)}T${pad(hour ?? 0)}:${pad(minute ?? 0)}:${pad(second ?? 0)}Z`,
            locator: "tIME chunk",
          });
        }
      }
    } else if (type === "IEND") {
      sawIend = true;
      offset = dataEnd + 4;
      break;
    }

    offset = dataEnd + 4;
  }

  if (chunks >= IMAGE_MAX_CHUNKS) {
    result.capped = true;
    result.metadataProblems.push(`more than ${IMAGE_MAX_CHUNKS} chunks; walk stopped`);
  }
  if (!sawIhdr) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "PNG has no IHDR chunk",
      explanation: "A PNG stream must start with an IHDR chunk. Without it the image cannot be interpreted.",
      locator: "PNG header",
      severity: "high",
    });
  }
  if (!sawIend && !result.capped) {
    if (!result.truncated) {
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityTruncated,
        title: "PNG has no IEND chunk",
        explanation: "The PNG stream ends without an IEND chunk, so the image data is incomplete.",
        locator: "end of file",
        severity: "high",
      });
      result.truncated = true;
    }
  } else {
    result.trailingBytes = raw.length - offset;
    if (result.trailingBytes > 0) {
      result.embedded.push({
        ruleId: IMAGE_RULES.embeddedTrailingData,
        title: "Data stored after the PNG end marker",
        explanation: `${result.trailingBytes} bytes follow the IEND chunk. A PNG reader stops at IEND, so this payload is invisible in normal viewing but travels with the file.`,
        locator: `byte ${offset}`,
        excerpt: latin1Of(raw, offset, offset + Math.min(32, result.trailingBytes)),
      });
    }
  }
  return result;
}

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

function latin1Of(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  const limit = Math.min(end, bytes.length);
  for (let index = start; index < limit; index += 1) out += String.fromCharCode(bytes[index]!);
  return out;
}

function addPngText(result: ContainerResult, keyword: string, value: string, locator: string): void {
  const key = keyword.toLowerCase();
  const text = value.replace(/\u0000+$/g, "").trim();
  if (text.length === 0) return;
  if (key === "software") result.fields.push({ kind: "software", value: text, locator: `PNG ${locator} (Software)` });
  else if (key === "author" || key === "artist") {
    result.fields.push({ kind: "author", value: text, locator: `PNG ${locator} (Author)` });
  } else if (key === "copyright") {
    result.fields.push({ kind: "copyright", value: text, locator: `PNG ${locator} (Copyright)` });
  } else if (key === "creation time") {
    result.fields.push({ kind: "datetime", value: text, locator: `PNG ${locator} (Creation Time)` });
  } else if (key === "comment" || key === "description") {
    result.fields.push({
      kind: key === "comment" ? "comment" : "description",
      value: text,
      locator: `PNG ${locator} (${keyword})`,
    });
  } else if (key === "disclaimer" || key === "warning") {
    result.fields.push({ kind: "comment", value: text, locator: `PNG ${locator} (${keyword})` });
  } else {
    result.fields.push({
      kind: "description",
      value: `${keyword}: ${text}`,
      locator: `PNG ${locator} (${keyword})`,
    });
  }
}

/* ---- JPEG --------------------------------------------------------- */

function parseJpeg(raw: Uint8Array): ContainerResult {
  const bytes = new Bytes(raw);
  const result = emptyResult("jpeg");
  let offset = 2;
  let segments = 0;
  let eoiFound = false;
  let sosSeen = false;
  let app13 = false;

  while (offset < raw.length) {
    if (segments >= IMAGE_MAX_CHUNKS) {
      result.capped = true;
      result.metadataProblems.push(`more than ${IMAGE_MAX_CHUNKS} JPEG segments; walk stopped`);
      break;
    }
    if (bytes.u8(offset) !== 0xff) {
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityMalformed,
        title: "JPEG marker expected",
        explanation: `Byte ${offset} is not a JPEG marker prefix (0xFF), so the segment chain is broken.`,
        locator: `byte ${offset}`,
        severity: "high",
      });
      break;
    }
    let markerOffset = offset;
    while (markerOffset < raw.length && bytes.u8(markerOffset) === 0xff) markerOffset += 1;
    if (markerOffset >= raw.length) {
      result.truncated = true;
      break;
    }
    const marker = bytes.u8(markerOffset)!;
    offset = markerOffset + 1;
    segments += 1;

    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) {
      eoiFound = true;
      break;
    }
    if (offset + 2 > raw.length) {
      result.truncated = true;
      break;
    }
    const length = bytes.u16be(offset);
    if (length === null || length < 2) {
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityMalformed,
        title: "JPEG segment declares an invalid length",
        explanation: `The segment at byte ${offset} declares length ${length ?? "unreadable"}.`,
        locator: `byte ${offset}`,
        severity: "high",
      });
      break;
    }
    const dataStart = offset + 2;
    const dataEnd = offset + length;
    if (dataEnd > raw.length) {
      result.truncated = true;
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityTruncated,
        title: "JPEG truncated inside a segment",
        explanation: `A segment at byte ${offset} declares ${length} bytes but the file ends before it is complete.`,
        locator: `byte ${offset}`,
        severity: "high",
      });
      break;
    }

    if (marker === 0xe1 && length > 8) {
      const header = bytes.ascii(dataStart, Math.min(29, length - 2));
      if (header?.startsWith("Exif")) {
        const tiffBytes = bytes.slice(dataStart + 6, dataEnd - dataStart - 6);
        if (tiffBytes) {
          const tiff = readTiff(tiffBytes);
          if (tiff) addTiffMetadata(result, tiff, "EXIF APP1");
          else result.metadataProblems.push("EXIF APP1 segment is not a readable TIFF structure");
        }
      } else if (header?.startsWith("http://ns.adobe.com/xap/1.0/")) {
        const xmpBytes = bytes.slice(dataStart + 29, dataEnd - dataStart - 29);
        if (xmpBytes) {
          addXmpMetadata(result, latin1Of(xmpBytes, 0, xmpBytes.length), "XMP APP1");
        }
      }
    } else if (marker === 0xed) {
      app13 = true;
    } else if (marker === 0xfe) {
      const text = bytes.latin1(dataStart, dataEnd - dataStart) ?? "";
      if (text.trim().length > 0) {
        result.fields.push({ kind: "comment", value: text, locator: "JPEG COM segment" });
      }
    } else if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      const height = bytes.u16be(dataStart + 1);
      const width = bytes.u16be(dataStart + 3);
      result.width = width;
      result.height = height;
    }

    if (marker === 0xda) {
      sosSeen = true;
      const eoi = bytes.indexOfSequence([0xff, 0xd9], dataEnd);
      if (eoi < 0) {
        result.truncated = true;
        result.integrity.push({
          ruleId: IMAGE_RULES.integrityTruncated,
          title: "JPEG scan data has no end marker",
          explanation:
            "The compressed scan data runs to the end of the file without an EOI marker. The image is incomplete.",
          locator: "scan data",
          severity: "high",
        });
      } else {
        eoiFound = true;
        result.trailingBytes = raw.length - (eoi + 2);
        if (result.trailingBytes > 0) {
          result.embedded.push({
            ruleId: IMAGE_RULES.embeddedTrailingData,
            title: "Data stored after the JPEG end marker",
            explanation: `${result.trailingBytes} bytes follow the EOI marker. JPEG readers stop at EOI, so this payload is invisible in normal viewing but travels with the file.`,
            locator: `byte ${eoi + 2}`,
            excerpt: latin1Of(raw, eoi + 2, eoi + 2 + Math.min(32, result.trailingBytes)),
          });
        }
      }
      break;
    }

    offset = dataEnd;
  }

  if (!eoiFound && !result.truncated && !result.capped) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "JPEG has no end-of-image marker",
      explanation: "The marker chain ends without EOI, so the container is incomplete.",
      locator: "end of file",
      severity: "high",
    });
    result.truncated = true;
  }
  if (!sosSeen && !result.truncated) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "JPEG has no scan data",
      explanation: "No SOS marker was found, so the file contains no image data.",
      locator: "marker chain",
      severity: "high",
    });
  }
  if (app13) {
    result.metadataProblems.push(
      "a Photoshop APP13/IPTC block is present; IPTC fields (caption, by-line) are not decoded",
    );
  }
  return result;
}

/* ---- XMP ---------------------------------------------------------- */

function addXmpMetadata(result: ContainerResult, text: string, locator: string): void {
  const parsed = parseXml(text, { maxElements: IMAGE_XMP_MAX_ELEMENTS });
  if (parsed.error || !parsed.root) {
    result.metadataProblems.push(
      `${locator} is not well-formed XML (${parsed.error?.message ?? "no root element"}); XMP properties are unverified`,
    );
    return;
  }
  const seen = new Set<string>();
  const visit = (element: XmlElement): void => {
    if (seen.has(element.localName)) return;
    const value = textContent(element).trim();
    if (value.length === 0) return;
    switch (element.localName) {
      case "CreatorTool":
      case "Software":
        seen.add(element.localName);
        result.fields.push({ kind: "software", value, locator: `${locator} (${element.localName})` });
        break;
      case "creator":
      case "Artist":
        seen.add(element.localName);
        result.fields.push({ kind: "author", value, locator: `${locator} (${element.localName})` });
        break;
      case "CreateDate":
      case "ModifyDate":
        seen.add(element.localName);
        result.fields.push({ kind: "datetime", value, locator: `${locator} (${element.localName})` });
        break;
      case "rights":
        seen.add(element.localName);
        result.fields.push({ kind: "copyright", value, locator: `${locator} (${element.localName})` });
        break;
      case "description":
        seen.add(element.localName);
        result.fields.push({ kind: "description", value, locator: `${locator} (${element.localName})` });
        break;
      default:
        break;
    }
  };
  for (const element of walk(parsed.root)) visit(element);
}

/* ---- GIF ---------------------------------------------------------- */

function parseGif(raw: Uint8Array): ContainerResult {
  const bytes = new Bytes(raw);
  const result = emptyResult("gif");
  result.width = bytes.u16le(6);
  result.height = bytes.u16le(8);
  if (raw.length < 13) {
    result.truncated = true;
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityTruncated,
      title: "GIF header is truncated",
      explanation: "The logical screen descriptor is incomplete.",
      locator: "header",
      severity: "high",
    });
    return result;
  }
  const packed = bytes.u8(10) ?? 0;
  let offset = 13;
  if (packed & 0x80) offset += 3 * (1 << ((packed & 0x07) + 1));
  let blocks = 0;
  let sawTrailer = false;

  const skipSubBlocks = (start: number): number | null => {
    let cursor = start;
    while (cursor < raw.length) {
      const size = bytes.u8(cursor);
      if (size === null) return null;
      cursor += 1;
      if (size === 0) return cursor;
      cursor += size;
    }
    return null;
  };

  while (offset < raw.length && blocks < IMAGE_MAX_CHUNKS) {
    blocks += 1;
    const introducer = bytes.u8(offset);
    if (introducer === 0x3b) {
      sawTrailer = true;
      offset += 1;
      break;
    }
    if (introducer === 0x21) {
      const label = bytes.u8(offset + 1);
      const next = skipSubBlocks(offset + 2);
      if (next === null) {
        result.truncated = true;
        break;
      }
      if (label === 0xfe) {
        const text = readGifSubBlocks(bytes, offset + 2);
        if (text.trim().length > 0) {
          result.fields.push({ kind: "comment", value: text, locator: "GIF comment extension" });
        }
      } else if (label === 0xff) {
        const identifier = bytes.ascii(offset + 3, 11) ?? "";
        if (identifier.startsWith("XMP DataXMP")) {
          const payloadStart = offset + 14;
          const payloadEnd = next - 1;
          const payload = raw.subarray(payloadStart, Math.max(payloadStart, payloadEnd));
          if (payload.length > 0) {
            addXmpMetadata(result, latin1Of(payload, 0, payload.length), "GIF XMP application extension");
          }
        }
      }
      offset = next;
      continue;
    }
    if (introducer === 0x2c) {
      if (offset + 10 > raw.length) {
        result.truncated = true;
        break;
      }
      const localPacked = bytes.u8(offset + 9) ?? 0;
      let cursor = offset + 10;
      if (localPacked & 0x80) cursor += 3 * (1 << ((localPacked & 0x07) + 1));
      cursor += 1; // LZW minimum code size
      const next = skipSubBlocks(cursor);
      if (next === null) {
        result.truncated = true;
        break;
      }
      offset = next;
      continue;
    }
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "GIF block introducer is invalid",
      explanation: `Byte ${offset} is 0x${(introducer ?? 0).toString(16)}, which is not a valid GIF block introducer.`,
      locator: `byte ${offset}`,
      severity: "high",
    });
    break;
  }

  if (blocks >= IMAGE_MAX_CHUNKS) {
    result.capped = true;
    result.metadataProblems.push(`more than ${IMAGE_MAX_CHUNKS} GIF blocks; walk stopped`);
  }
  if (!sawTrailer && !result.truncated && !result.capped) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityTruncated,
      title: "GIF has no trailer",
      explanation: "The GIF stream ends without a trailer byte (0x3B).",
      locator: "end of file",
      severity: "high",
    });
    result.truncated = true;
  }
  if (sawTrailer) {
    result.trailingBytes = raw.length - offset;
    if (result.trailingBytes > 0) {
      result.embedded.push({
        ruleId: IMAGE_RULES.embeddedTrailingData,
        title: "Data stored after the GIF trailer",
        explanation: `${result.trailingBytes} bytes follow the GIF trailer. Readers stop there, so the payload is invisible in normal viewing.`,
        locator: `byte ${offset}`,
        excerpt: latin1Of(raw, offset, offset + Math.min(32, result.trailingBytes)),
      });
    }
  }
  return result;
}

function readGifSubBlocks(bytes: Bytes, start: number): string {
  let cursor = start;
  const parts: string[] = [];
  let total = 0;
  while (cursor < bytes.length && total < IMAGE_TEXT_MAX) {
    const size = bytes.u8(cursor);
    if (size === null || size === 0) break;
    cursor += 1;
    const text = bytes.latin1(cursor, size) ?? "";
    parts.push(text);
    total += text.length;
    cursor += size;
  }
  return parts.join("");
}

/* ---- WebP --------------------------------------------------------- */

function parseWebp(raw: Uint8Array): ContainerResult {
  const bytes = new Bytes(raw);
  const result = emptyResult("webp");
  let offset = 12;
  let chunks = 0;
  let sawImageData = false;

  while (offset + 8 <= raw.length && chunks < IMAGE_MAX_CHUNKS) {
    chunks += 1;
    const fourcc = bytes.ascii(offset, 4) ?? "";
    const size = bytes.u32le(offset + 4);
    if (size === null) break;
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > raw.length) {
      result.truncated = true;
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityTruncated,
        title: `WebP truncated inside ${fourcc} chunk`,
        explanation: `The ${fourcc} chunk declares ${size} bytes but the file ends before it is complete.`,
        locator: `${fourcc} at byte ${offset}`,
        severity: "high",
      });
      break;
    }
    if (fourcc === "VP8X" && size >= 10) {
      const flags = bytes.u8(dataStart) ?? 0;
      result.width = 1 + (bytes.u8(dataStart + 4)! | (bytes.u8(dataStart + 5)! << 8) | (bytes.u8(dataStart + 6)! << 16));
      result.height = 1 + (bytes.u8(dataStart + 7)! | (bytes.u8(dataStart + 8)! << 8) | (bytes.u8(dataStart + 9)! << 16));
      if (flags & 0x08) {
        result.metadataProblems.push("WebP animation flag is set; only container metadata is inspected");
      }
    } else if (fourcc === "VP8 " && size >= 10) {
      if (bytes.matches(dataStart + 3, [0x9d, 0x01, 0x2a])) {
        result.width = bytes.u16le(dataStart + 6) ?? null;
        result.height = bytes.u16le(dataStart + 8) ?? null;
      }
      sawImageData = true;
    } else if (fourcc === "VP8L" && size >= 5) {
      const bits = bytes.u32le(dataStart + 1);
      if (bits !== null) {
        result.width = (bits & 0x3fff) + 1;
        result.height = ((bits >>> 14) & 0x3fff) + 1;
      }
      sawImageData = true;
    } else if (fourcc === "ANMF") {
      sawImageData = true;
    } else if (fourcc === "EXIF") {
      const payload = raw.subarray(dataStart, dataEnd);
      const tiff = readTiff(payload);
      if (tiff) addTiffMetadata(result, tiff, "WebP EXIF");
      else result.metadataProblems.push("WebP EXIF chunk is not a readable TIFF structure");
    } else if (fourcc === "XMP ") {
      addXmpMetadata(result, latin1Of(raw, dataStart, dataEnd), "WebP XMP");
    }
    offset = dataEnd + (size % 2);
  }

  if (chunks >= IMAGE_MAX_CHUNKS) {
    result.capped = true;
    result.metadataProblems.push(`more than ${IMAGE_MAX_CHUNKS} WebP chunks; walk stopped`);
  }
  if (!sawImageData && !result.truncated) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "WebP has no image data chunk",
      explanation: "No VP8/VP8L/ANMF chunk was found, so the file contains no image data.",
      locator: "RIFF chunks",
      severity: "high",
    });
  }
  const declared = bytes.u32le(4);
  if (declared !== null) {
    const expectedEnd = declared + 8;
    if (expectedEnd > raw.length) {
      if (!result.truncated) {
        result.integrity.push({
          ruleId: IMAGE_RULES.integrityTruncated,
          title: "WebP RIFF size exceeds the file",
          explanation: `The RIFF header declares ${declared} bytes but only ${raw.length - 8} follow.`,
          locator: "RIFF header",
          severity: "high",
        });
      }
      result.truncated = true;
    } else if (expectedEnd < raw.length) {
      result.trailingBytes = raw.length - expectedEnd;
      result.embedded.push({
        ruleId: IMAGE_RULES.embeddedTrailingData,
        title: "Data stored after the WebP RIFF container",
        explanation: `${result.trailingBytes} bytes follow the declared RIFF size. Readers stop at the container end, so the payload is invisible in normal viewing.`,
        locator: `byte ${expectedEnd}`,
        excerpt: latin1Of(raw, expectedEnd, expectedEnd + Math.min(32, result.trailingBytes)),
      });
    }
  }
  return result;
}

/* ---- BMP ---------------------------------------------------------- */

function parseBmp(raw: Uint8Array): ContainerResult {
  const bytes = new Bytes(raw);
  const result = emptyResult("bmp");
  if (raw.length < 26) {
    result.truncated = true;
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityTruncated,
      title: "BMP header is truncated",
      explanation: "The bitmap file header and DIB header are incomplete.",
      locator: "header",
      severity: "high",
    });
    return result;
  }
  const declaredSize = bytes.u32le(2);
  const dataOffset = bytes.u32le(10);
  const dibSize = bytes.u32le(14);
  if (dibSize === null || dibSize < 12) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "BMP DIB header size is invalid",
      explanation: `The DIB header declares ${dibSize ?? "no"} bytes.`,
      locator: "byte 14",
      severity: "high",
    });
  } else if (dibSize >= 40) {
    result.width = bytes.i32le(18);
    result.height = bytes.i32le(22);
  } else {
    result.width = bytes.u16le(18);
    result.height = bytes.u16le(20);
  }
  if (declaredSize !== null) {
    if (declaredSize > raw.length) {
      result.truncated = true;
      result.integrity.push({
        ruleId: IMAGE_RULES.integrityTruncated,
        title: "BMP pixel data is missing",
        explanation: `The file header declares ${declaredSize} bytes but the file is ${raw.length} bytes.`,
        locator: "bitmap file header",
        severity: "high",
      });
    } else if (declaredSize < raw.length) {
      result.trailingBytes = raw.length - declaredSize;
      result.embedded.push({
        ruleId: IMAGE_RULES.embeddedTrailingData,
        title: "Data stored after the BMP pixel array",
        explanation: `${result.trailingBytes} bytes follow the size declared in the bitmap header. BMP readers ignore them, so the payload is invisible in normal viewing.`,
        locator: `byte ${declaredSize}`,
        excerpt: latin1Of(raw, declaredSize, declaredSize + Math.min(32, result.trailingBytes)),
      });
    }
  }
  if (dataOffset !== null && dataOffset > raw.length) {
    result.truncated = true;
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityTruncated,
      title: "BMP pixel data offset is outside the file",
      explanation: `The header points at pixel data at byte ${dataOffset}, past the ${raw.length}-byte file.`,
      locator: "byte 10",
      severity: "high",
    });
  }
  return result;
}

/* ---- TIFF --------------------------------------------------------- */

function parseStandaloneTiff(raw: Uint8Array): ContainerResult {
  const result = emptyResult("tiff");
  const tiff = readTiff(raw);
  if (!tiff) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityMalformed,
      title: "TIFF directory structure cannot be read",
      explanation: "The TIFF header or first image file directory is not parseable.",
      locator: "TIFF header",
      severity: "high",
    });
    result.metadataProblems.push("TIFF directory structure could not be read");
    return result;
  }
  addTiffMetadata(result, tiff, "TIFF IFD0");
  const width = tiff.ifd0.entries.get(TAG.imageWidth)?.numbers?.[0];
  const height = tiff.ifd0.entries.get(TAG.imageLength)?.numbers?.[0];
  result.width = typeof width === "number" ? width : null;
  result.height = typeof height === "number" ? height : null;
  if (tiff.problem) {
    result.integrity.push({
      ruleId: IMAGE_RULES.integrityTruncated,
      title: "TIFF directory data is incomplete",
      explanation: tiff.problem,
      locator: "TIFF IFD",
      severity: "high",
    });
    result.truncated = true;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Format detection                                                    */
/* ------------------------------------------------------------------ */

function detectFormat(raw: Uint8Array): ImageFormat {
  const bytes = new Bytes(raw);
  if (bytes.matches(0, PNG_SIGNATURE)) return "png";
  if (bytes.matches(0, [0xff, 0xd8, 0xff])) return "jpeg";
  const gif = bytes.ascii(0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") return "gif";
  if (bytes.ascii(0, 4) === "RIFF" && bytes.ascii(8, 4) === "WEBP") return "webp";
  if (bytes.ascii(0, 2) === "BM") return "bmp";
  if (bytes.ascii(0, 4) === "II*\u0000" || bytes.ascii(0, 4) === "MM\u0000*") return "tiff";
  return null;
}

function parseContainer(raw: Uint8Array, format: NonNullable<ImageFormat>): ContainerResult {
  switch (format) {
    case "png":
      return parsePng(raw);
    case "jpeg":
      return parseJpeg(raw);
    case "gif":
      return parseGif(raw);
    case "webp":
      return parseWebp(raw);
    case "bmp":
      return parseBmp(raw);
    case "tiff":
      return parseStandaloneTiff(raw);
  }
}

/* ------------------------------------------------------------------ */
/* Inspector                                                           */
/* ------------------------------------------------------------------ */

class ImageInspector implements Inspector {
  readonly id = "image";
  readonly name = "Image inspector";
  readonly capabilities = IMAGE_CAPABILITIES;

  async accepts(file: InspectableFile): Promise<boolean> {
    const extension = (file.extension ?? "").toLowerCase();
    if (SUPPORTED_EXTENSIONS.has(extension) || UNSUPPORTED_EXTENSIONS.has(extension)) return true;
    if (extension !== "") return false;
    const bytes = (await file.read()).subarray(0, 16);
    return detectFormat(bytes) !== null;
  }

  async inspect(file: InspectableFile): Promise<FileInspection> {
    const recorder = new InspectionRecorder(this.id, this.name, this.capabilities, file, IMAGE_SOURCE);
    let raw: Uint8Array;
    try {
      raw = await file.read();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      this.finding(recorder, {
        capability: CAP.parse,
        ruleId: IMAGE_RULES.parseBadHeader,
        category: "integrity",
        severity: "high",
        title: "Image content could not be read",
        explanation: `The file bytes could not be read for inspection: ${message}.`,
        evidence: [{ locator: "file content" }],
        recommendedAction: "Re-upload the file and inspect it again.",
      });
      recorder.failed(CAP.parse, `file bytes could not be read: ${message}`);
      this.unsupportedRest(recorder, CAP.parse);
      return recorder.finish();
    }

    const format = detectFormat(raw);
    if (format === null) {
      const extension = (file.extension ?? "").toLowerCase();
      if (UNSUPPORTED_EXTENSIONS.has(extension)) {
        this.finding(recorder, {
          capability: CAP.parse,
          ruleId: IMAGE_RULES.parseUnsupportedFormat,
          category: "limitation",
          severity: "medium",
          title: `Image format (.${extension}) is not inspected`,
          explanation:
            "CAST does not implement a parser for this image format, so its metadata, embedded content and structure are unverified. This is a coverage gap, not a clean result.",
          evidence: [{ locator: "file header", excerpt: headerExcerpt(raw) }],
          recommendedAction: "Convert the file to PNG, JPEG, GIF, WebP, BMP or TIFF for inspection, or accept the unverified status explicitly.",
          reviewRequired: true,
          limitation: "format is not supported by the inspector",
        });
        recorder.unsupported(CAP.parse, `no parser for .${extension} images`);
        this.unsupportedRest(recorder, CAP.parse);
        return recorder.finish();
      }
      // The extension promised an image, but the bytes are not one.
      this.finding(recorder, {
        capability: CAP.parse,
        ruleId: IMAGE_RULES.parseNotImage,
        category: "format",
        severity: "high",
        title: "File is not a recognised image",
        explanation:
          "The file does not carry a PNG, JPEG, GIF, WebP, BMP or TIFF signature. The extension does not make the content an image, so nothing inside it can be verified as one.",
        evidence: [{ locator: "file header", excerpt: headerExcerpt(raw) }],
        recommendedAction: `Confirm the file is a real ${file.extension ? `.${file.extension}` : ""} image and re-export it.`,
        reviewRequired: true,
      });
      recorder.failed(CAP.parse, "no recognised image signature");
      this.unsupportedRest(recorder, CAP.parse);
      return recorder.finish();
    }

    const result = parseContainer(raw, format);
    this.settle(recorder, result, raw);
    return recorder.finish();
  }

  private settle(recorder: InspectionRecorder, result: ContainerResult, raw: Uint8Array): void {
    recorder.declareFormat(result.format);

    const headerOk = result.width !== null && result.height !== null;
    const headerBroken =
      result.truncated &&
      (result.format === "png" || result.format === "jpeg" || result.format === "gif") &&
      !headerOk;
    if (headerBroken) {
      this.finding(recorder, {
        capability: CAP.parse,
        ruleId: IMAGE_RULES.parseBadHeader,
        category: "format",
        severity: "high",
        title: "Image header is incomplete",
        explanation:
          "The image signature is present but the header is truncated before the dimensions could be read.",
        evidence: [{ locator: "file header", excerpt: headerExcerpt(raw) }],
        recommendedAction: "Re-export the image; it was truncated or incompletely transferred.",
        reviewRequired: true,
      });
      recorder.failed(CAP.parse, "image header is truncated");
      this.unsupportedRest(recorder, CAP.parse);
      return;
    }
    if (!headerOk) {
      const issue = result.integrity[0];
      this.finding(recorder, {
        capability: CAP.parse,
        ruleId: IMAGE_RULES.parseBadHeader,
        category: "format",
        severity: "high",
        title: "Image dimensions cannot be established",
        explanation:
          `The ${result.format?.toUpperCase() ?? "image"} header did not yield usable dimensions.` +
          (issue ? ` ${issue.explanation}` : ""),
        evidence: [{ locator: issue?.locator ?? "image header", excerpt: issue?.title }],
        recommendedAction: "Re-export the image and inspect it again.",
        reviewRequired: true,
        limitation: "image dimensions are unknown",
      });
      recorder.failed(CAP.parse, "image dimensions could not be read");
    } else {
      recorder.passed(CAP.parse, `${result.format} header read: ${result.width}×${result.height}`);
    }

    // Integrity
    for (const issue of result.integrity) {
      this.finding(recorder, {
        capability: CAP.integrity,
        ruleId: issue.ruleId,
        category: "integrity",
        severity: issue.severity,
        title: issue.title,
        explanation: issue.explanation,
        evidence: [{ locator: issue.locator }],
        recommendedAction: "Re-export the image from its source; do not hand-edit the container.",
        reviewRequired: true,
      });
    }
    if (result.integrity.length > 0) recorder.found(CAP.integrity, `${result.integrity.length} structural problem(s)`);
    else if (result.capped) {
      recorder.skipped(CAP.integrity, "the container walk hit its structural cap before completion");
    } else {
      recorder.passed(
        CAP.integrity,
        "container walk reached its end marker with consistent lengths and checksums; pixel data was not decoded",
      );
    }

    // Embedded content
    for (const item of result.embedded) {
      this.finding(recorder, {
        capability: CAP.embedded,
        ruleId: item.ruleId,
        category:
          item.ruleId === IMAGE_RULES.embeddedThumbnail
            ? "hidden_content"
            : item.ruleId === IMAGE_RULES.metadataMakerNote
              ? "metadata"
              : "anomaly",
        severity: item.ruleId === IMAGE_RULES.metadataMakerNote ? "medium" : "high",
        title: item.title,
        explanation: item.explanation,
        evidence: [{ locator: item.locator, ...(item.excerpt ? { excerpt: item.excerpt } : {}) }],
        recommendedAction:
          item.ruleId === IMAGE_RULES.embeddedThumbnail
            ? "Remove the EXIF thumbnail (re-export without a preview) if it is not meant to travel with the image."
            : item.ruleId === IMAGE_RULES.metadataMakerNote
              ? "Strip vendor maker notes and the rest of the EXIF block before delivery if the device details are not needed."
              : "Remove the trailing payload; it is not part of the image and may carry a second file.",
        reviewRequired: true,
        ...(item.limitation ? { limitation: item.limitation } : {}),
      });
    }
    if (result.embedded.length > 0) recorder.found(CAP.embedded, `${result.embedded.length} embedded item(s)`);
    else if (result.truncated || result.capped) {
      recorder.skipped(CAP.embedded, "the container could not be walked to its end, so trailing data cannot be excluded");
    } else {
      recorder.passed(CAP.embedded, "no thumbnails and no data after the container end");
    }

    // Metadata fields, deduplicated across sources.
    const seen = new Set<string>();
    let metadataFindings = 0;
    for (const field of result.fields) {
      const key = `${field.kind}|${clip(field.value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const definition = METADATA_RULES[field.kind];
      metadataFindings += 1;
      this.finding(recorder, {
        capability: CAP.metadata,
        ruleId: definition.ruleId,
        category: definition.category,
        severity: definition.severity,
        title: definition.title,
        explanation: this.explanationFor(field.kind),
        evidence: [{ locator: field.locator, excerpt: clip(field.value) }],
        recommendedAction:
          field.kind === "author" || field.kind === "serial"
            ? "Strip metadata from images before delivery unless the recipient needs it."
            : "Review the metadata and remove anything that should not travel with the delivery.",
        reviewRequired: field.kind === "author" || field.kind === "serial" || field.kind === "comment",
      });
    }
    if (result.metadataProblems.length > 0) {
      this.finding(recorder, {
        capability: CAP.metadata,
        ruleId: IMAGE_RULES.metadataIncomplete,
        category: "limitation",
        severity: "medium",
        title: "Image metadata could not be fully enumerated",
        explanation: result.metadataProblems.join("; "),
        evidence: [{ locator: "metadata blocks" }],
        recommendedAction: "Re-export the image without metadata, or inspect the metadata with a dedicated tool.",
        reviewRequired: true,
        limitation: "parts of the metadata block were not decoded",
      });
      recorder.skipped(
        CAP.metadata,
        `${result.metadataProblems.length} metadata source(s) could not be decoded`,
      );
    } else if (result.truncated || result.capped) {
      recorder.skipped(
        CAP.metadata,
        "the container walk stopped before the end, so metadata stored after that point cannot be excluded",
      );
    } else if (metadataFindings > 0) {
      recorder.found(CAP.metadata, `${metadataFindings} metadata field(s)`);
    } else {
      recorder.passed(CAP.metadata, "no personal or identifying metadata was stored in the container");
    }

    // GPS
    if (result.gps) {
      const gps = result.gps;
      this.finding(recorder, {
        capability: CAP.gps,
        ruleId: IMAGE_RULES.gpsLocation,
        category: "geolocation",
        severity: "high",
        title: "GPS coordinates stored in the image",
        explanation:
          `The image records a capture location: ${gps.latitude}, ${gps.longitude}` +
          (gps.altitude ? ` at ${gps.altitude}` : "") +
          ". Location metadata travels with the file and can reveal where a photo was taken.",
        evidence: [{ locator: gps.locator, excerpt: `${gps.latitude}, ${gps.longitude}` }],
        recommendedAction: "Remove GPS metadata before delivery unless the location is intended to be shared.",
        reviewRequired: true,
      });
      recorder.found(CAP.gps, "GPS coordinates present");
    } else if (result.metadataProblems.some((problem) => /EXIF|TIFF|GPS|eXIf/i.test(problem))) {
      recorder.skipped(CAP.gps, "the EXIF block could not be fully decoded, so GPS absence is not established");
    } else if (result.truncated) {
      recorder.skipped(CAP.gps, "the container is truncated, so absent GPS metadata cannot be established");
    } else {
      recorder.passed(CAP.gps, "no GPS coordinates in the metadata");
    }
  }

  private explanationFor(kind: MetadataKind): string {
    switch (kind) {
      case "author":
        return "The image records a person or account that created it. This is personal data that travels with the file.";
      case "software":
        return "The image records the software that produced it, which can reveal an internal toolchain or an unpatched version.";
      case "camera":
        return "The image records the camera make and model, which can identify the device used.";
      case "datetime":
        return "The image records when it was captured or edited. Timestamps can reveal working hours or that content was produced after the stated date.";
      case "serial":
        return "The image records a device or lens serial number, which can be tied to a specific physical device.";
      case "copyright":
        return "The image carries a copyright or rights notice.";
      case "description":
        return "The image carries a descriptive text field that may contain internal wording.";
      case "comment":
        return "The image contains a comment stored in the file. Comments are visible to anyone who inspects the metadata.";
    }
  }

  private unsupportedRest(recorder: InspectionRecorder, except: string): void {
    for (const capability of this.capabilities) {
      if (capability.id === except) continue;
      recorder.unsupported(capability.id, "the image container could not be verified; this check was not performed");
    }
  }

  private finding(recorder: InspectionRecorder, input: Parameters<InspectionRecorder["recordFinding"]>[0]): void {
    recorder.recordFinding(input);
  }
}

function headerExcerpt(raw: Uint8Array): string {
  let text = "";
  for (const byte of raw.subarray(0, 32)) {
    text += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".";
  }
  return text;
}

export const imageInspector: Inspector = new ImageInspector();
