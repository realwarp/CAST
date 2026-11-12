import { deflateRawSync } from "node:zlib";
import { crc32 } from "./crc32.js";

/**
 * Raw ZIP writer used to build synthetic fixtures.
 *
 * The default path produces honest, spec-conforming archives (used for the demo
 * package and "good" fixtures). The override fields deliberately *lie* — wrong
 * sizes, foreign flags, fake offsets, unsupported methods — so tests can prove
 * that packages/archive rejects each manipulation instead of trusting it.
 *
 * Layout constants follow the PKWARE APPNOTE: local file header (30 bytes),
 * central directory header (46 bytes), end of central directory (22 bytes).
 */

export const LOC_HEADER = 30;
export const CEN_HEADER = 46;
export const EOCD_LEN = 22;

export interface ZipEntrySpec {
  /**
   * Entry name. Strings are UTF-8 encoded (flag bit 11 set automatically when
   * non-ASCII); raw Uint8Array bytes are written verbatim — use bytes to plant
   * invalid UTF-8, NULs, or control characters.
   */
  name: string | Uint8Array;
  /** Entry content (uncompressed). Directories: empty data + trailing-slash name. */
  data?: Uint8Array | string;
  /** 8 = deflate (default), 0 = store. */
  method?: 0 | 8;
  /** Write any u16 method value (99 = AES, 12 = bzip2, ...) — for rejection tests. */
  methodOverride?: number;

  /* ----- adversarial overrides (undefined = honest value) ----- */
  /** Replace the general-purpose bit flags entirely (highest priority). */
  flags?: number;
  /** Force flag bit 11 (UTF-8 name) on or off regardless of the name. */
  utf8Flag?: boolean;
  /** Set flag bit 0 — "this entry is encrypted". */
  encryptedFlag?: boolean;
  /** Set flag bit 6 — "strong encryption". */
  strongEncryptionFlag?: boolean;
  /** Set flag bit 3 — sizes only in the data descriptor (local header zeros). */
  dataDescriptorFlag?: boolean;
  /** Replace external attributes (unix mode lives in the high 16 bits). */
  externalAttrs?: number;
  /** Replace version made by (host-OS byte). */
  versionMadeBy?: number;
  /** Lie about the uncompressed size in both headers. */
  declaredUncompressedSize?: number;
  /** Lie about the compressed size in both headers. */
  declaredCompressedSize?: number;
  /** Lie about the recorded CRC-32. */
  crc?: number;
  /** Write a different name in the local header than in the central directory. */
  localName?: Uint8Array;
  localExtra?: Uint8Array;
  centralExtra?: Uint8Array;
  comment?: Uint8Array;
  /** Lie about this entry's local header offset in the central directory. */
  localHeaderOffsetOverride?: number;
}

export interface ZipSpec {
  entries: ZipEntrySpec[];
  /** Lie about the entry count in the EOCD. */
  entryCountOverride?: number;
  /** Lie about the central directory size in the EOCD. */
  centralDirSizeOverride?: number;
  /** Lie about the central directory offset in the EOCD. */
  centralDirOffsetOverride?: number;
  /** Write 0xFFFF / 0xFFFFFFFF ZIP64 markers into the EOCD fields. */
  zip64Markers?: boolean;
  /** Write a ZIP64 end-of-central-directory locator immediately before the EOCD. */
  zip64Locator?: boolean;
  /** Override [disk number, central-dir disk] in the EOCD. */
  diskNumbers?: [number, number];
  comment?: Uint8Array;
  /** Bytes prepended before the first local header (self-extracting style). */
  prepend?: Uint8Array;
  /** Bytes appended after the EOCD (trailing junk). */
  appendGarbage?: Uint8Array;
  /** Omit the EOCD entirely. */
  omitEocd?: boolean;
}

/** Fixed modification timestamp for deterministic output (2024-01-01 12:00:00). */
const DOS_TIME = (12 << 11) | (0 << 5) | (0 >> 1);
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

function u16(value: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(value & 0xffff, 0);
  return b;
}

function u32(value: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0, 0);
  return b;
}

function asBuffer(data: Uint8Array | string | undefined): Buffer {
  if (data === undefined) return Buffer.alloc(0);
  return typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
}

/** Build a complete ZIP archive as raw bytes. */
export function buildZip(spec: ZipSpec | ZipEntrySpec[]): Buffer {
  const s: ZipSpec = Array.isArray(spec) ? { entries: spec } : spec;
  const chunks: Buffer[] = [];
  if (s.prepend) chunks.push(Buffer.from(s.prepend));

  interface Built {
    spec: ZipEntrySpec;
    nameBytes: Buffer;
    localName: Buffer;
    localExtra: Buffer;
    centralExtra: Buffer;
    comment: Buffer;
    compressed: Buffer;
    method: number;
    flags: number;
    crc: number;
    declaredComp: number;
    declaredUncomp: number;
    externalAttrs: number;
    localOffset: number;
  }

  const built: Built[] = [];
  let offset = s.prepend ? s.prepend.length : 0;

  for (const spec of s.entries) {
    const nameBytes =
      typeof spec.name === "string" ? Buffer.from(spec.name, "utf8") : Buffer.from(spec.name);
    const data = asBuffer(spec.data);
    const method = spec.methodOverride ?? spec.method ?? 8;
    // Method 8 deflates; anything else (store, AES, bzip2...) writes the raw bytes.
    const compressed = method === 8 ? deflateRawSync(data) : data;

    let flags = 0;
    if (typeof spec.name === "string" && /[^\u0000-\u007F]/.test(spec.name)) {
      flags |= 0x800;
    }
    if (spec.encryptedFlag) flags |= 0x1;
    if (spec.strongEncryptionFlag) flags |= 0x40;
    if (spec.dataDescriptorFlag) flags |= 0x8;
    if (spec.utf8Flag === true) flags |= 0x800;
    if (spec.utf8Flag === false) flags &= ~0x800;
    if (spec.flags !== undefined) flags = spec.flags;

    const externalAttrs =
      spec.externalAttrs ??
      (typeof spec.name === "string" && spec.name.endsWith("/") ? 0x10 : 0);

    const crcVal = spec.crc ?? crc32(data);
    const declaredComp = spec.declaredCompressedSize ?? compressed.length;
    const declaredUncomp = spec.declaredUncompressedSize ?? data.length;

    const localName = spec.localName ? Buffer.from(spec.localName) : nameBytes;
    const localExtra = spec.localExtra ? Buffer.from(spec.localExtra) : Buffer.alloc(0);
    const centralExtra = spec.centralExtra ? Buffer.from(spec.centralExtra) : Buffer.alloc(0);
    const comment = spec.comment ? Buffer.from(spec.comment) : Buffer.alloc(0);

    // ----- local file header -----
    const localOffset = offset;
    chunks.push(u32(0x04034b50)); // signature
    chunks.push(u16(20)); // version needed
    chunks.push(u16(flags));
    chunks.push(u16(method));
    chunks.push(u16(DOS_TIME));
    chunks.push(u16(DOS_DATE));
    // With a data descriptor, streaming writers zero these in the local header.
    chunks.push(u32(spec.dataDescriptorFlag ? 0 : crcVal));
    chunks.push(u32(spec.dataDescriptorFlag ? 0 : declaredComp));
    chunks.push(u32(spec.dataDescriptorFlag ? 0 : declaredUncomp));
    chunks.push(u16(localName.length));
    chunks.push(u16(localExtra.length));
    chunks.push(localName);
    chunks.push(localExtra);
    chunks.push(compressed);

    offset += LOC_HEADER + localName.length + localExtra.length + compressed.length;

    built.push({
      spec,
      nameBytes,
      localName,
      localExtra,
      centralExtra,
      comment,
      compressed,
      method,
      flags,
      crc: crcVal,
      declaredComp,
      declaredUncomp,
      externalAttrs,
      localOffset,
    });
  }

  // ----- central directory -----
  const cdStart = offset;
  for (const e of built) {
    chunks.push(u32(0x02014b50)); // signature
    chunks.push(u16(e.spec.versionMadeBy ?? 20)); // version made by
    chunks.push(u16(20)); // version needed
    chunks.push(u16(e.flags));
    chunks.push(u16(e.method));
    chunks.push(u16(DOS_TIME));
    chunks.push(u16(DOS_DATE));
    chunks.push(u32(e.crc));
    chunks.push(u32(e.declaredComp));
    chunks.push(u32(e.declaredUncomp));
    chunks.push(u16(e.nameBytes.length));
    chunks.push(u16(e.centralExtra.length));
    chunks.push(u16(e.comment.length));
    chunks.push(u16(0)); // disk number start
    chunks.push(u16(0)); // internal attrs
    chunks.push(u32(e.externalAttrs));
    chunks.push(u32(e.spec.localHeaderOffsetOverride ?? e.localOffset));
    chunks.push(e.nameBytes);
    chunks.push(e.centralExtra);
    chunks.push(e.comment);
    offset += CEN_HEADER + e.nameBytes.length + e.centralExtra.length + e.comment.length;
  }
  const cdSize = offset - cdStart;

  // ----- end of central directory -----
  if (!s.omitEocd) {
    if (s.zip64Locator) {
      chunks.push(u32(0x07064b50)); // ZIP64 EOCD locator signature
      chunks.push(u32(0)); // disk with the ZIP64 EOCD
      chunks.push(Buffer.from([0, 0, 0, 0, 0, 0, 0, 0])); // offset (8 bytes)
      chunks.push(u32(1)); // total disks
    }
    const comment = s.comment ? Buffer.from(s.comment) : Buffer.alloc(0);
    const count = s.zip64Markers ? 0xffff : (s.entryCountOverride ?? built.length);
    chunks.push(u32(0x06054b50)); // signature
    chunks.push(u16(s.diskNumbers?.[0] ?? 0));
    chunks.push(u16(s.diskNumbers?.[1] ?? 0));
    chunks.push(u16(count));
    chunks.push(u16(count));
    chunks.push(u32(s.zip64Markers ? 0xffffffff : (s.centralDirSizeOverride ?? cdSize)));
    chunks.push(u32(s.zip64Markers ? 0xffffffff : (s.centralDirOffsetOverride ?? cdStart)));
    chunks.push(u16(comment.length));
    chunks.push(comment);
  }

  if (s.appendGarbage) chunks.push(Buffer.from(s.appendGarbage));

  return Buffer.concat(chunks);
}
