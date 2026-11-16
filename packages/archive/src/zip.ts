import { inflateRawSync } from "node:zlib";
import { ArchiveError, type ArchiveErrorCode } from "./errors.js";
import { DEFAULT_ZIP_LIMITS, STRUCTURAL_LIMITS, type ZipLimits } from "./limits.js";
import { BufferReader, FileReader, type ByteReader } from "./reader.js";

/**
 * Bounded, fail-closed ZIP reader (docs/DECISIONS.md D7).
 *
 * Design rules, all enforced in code below:
 *
 *  1. The end-of-central-directory (EOCD) record must be the LAST structure in
 *     the file (comment length verified). Trailing junk is rejected, not
 *     tolerated — appended data after an archive is an evasion vector.
 *  2. The central directory is the sole source of entry metadata (streamed
 *     entries with data descriptors put real sizes there, not in local headers).
 *  3. Every declared offset and size is bounds-checked against the ACTUAL file
 *     size before use. Lying metadata cannot make us read out of the file.
 *  4. Decompression is bounded by the entry's *declared* uncompressed size: a
 *     well-formed entry can never exceed it, so exceeding it means the metadata
 *     lied (the classic bomb technique) and the entry is refused. Actual
 *     decompressed byte counts are what the limit compares — never a promise.
 *  5. Names are decoded (UTF-8 flag or CP437) and then validated: traversal,
 *     absolute paths, drive letters, UNC prefixes, control and bidi characters,
 *     backslashes, empty names, and absurd lengths are all rejected.
 *  6. Entry types are validated: unix symlinks, sockets, devices and FIFOs are
 *     rejected; only regular files and directories are accepted.
 *  7. Encrypted entries (flag bit 0 or 6, or AES method 99) are refused
 *     explicitly — an encrypted archive cannot be verified.
 *  8. Only compression methods 0 (store) and 8 (deflate) are supported;
 *     anything else is refused explicitly, never guessed at.
 *  9. ZIP64 archives are detected and refused explicitly (documented limit).
 * 10. Nested archives are NOT extracted — an entry that happens to contain
 *     another archive is just bytes; nothing here ever descends into it.
 * 11. Nothing is ever written to disk and nothing is ever executed. This parser
 *     only reads, validates and (on demand) decompresses into memory buffers.
 */

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const EOCD_LEN = 22;
const ZIP64_LOCATOR_LEN = 20;
const CEN_HEADER_LEN = 46;
const LOC_HEADER_LEN = 30;

/** CP437 glyph table for 0x80–0xFF (ZIP's legacy code page). */
const CP437 =
  "\u00C7\u00FC\u00E9\u00E2\u00E4\u00E0\u00E5\u00E7\u00EA\u00EB\u00E8\u00EF\u00EE\u00EC\u00C4\u00C5" +
  "\u00C9\u00E6\u00C6\u00F4\u00F6\u00F2\u00FB\u00F9\u00FF\u00D6\u00DC\u00A2\u00A3\u00A5\u20A7\u0192" +
  "\u00E1\u00ED\u00F3\u00FA\u00F1\u00D1\u00AA\u00BA\u00BF\u2310\u00AC\u00BD\u00BC\u00A1\u00AB\u00BB" +
  "\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255D\u255C\u255B\u2510" +
  "\u2514\u2534\u252C\u251C\u2500\u253C\u255E\u255F\u255A\u2554\u2569\u2568\u2560\u256C\u2567\u2564" +
  "\u2565\u2566\u2559\u2558\u2552\u2553\u256B\u256A\u2518\u250C\u2588\u2584\u258C\u2590\u2580\u03B1" +
  "\u00DF\u0393\u03C0\u03A3\u03C3\u00B5\u03C4\u03A6\u0398\u03A9\u03B4\u221E\u03C6\u03B5\u2229\u2261" +
  "\u00B1\u2265\u2264\u2320\u2321\u00F7\u2248\u00B0\u2219\u00B7\u221A\u207F\u00B2\u25A0\u00A0";

/** Directional overrides and bidi controls used for filename spoofing. */
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/;

export interface ZipEntry {
  /** Raw encoded name bytes exactly as stored in the central directory. */
  readonly nameBytes: Uint8Array;
  /** Decoded name: UTF-8 when flag bit 11 is set, CP437 otherwise. */
  readonly name: string;
  readonly isDirectory: boolean;
  readonly method: number;
  readonly flags: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  /** Unix mode bits from external attributes, or null when none were set. */
  readonly unixMode: number | null;
}

export interface ZipStats {
  totalCompressed: number;
  totalUncompressed: number;
  /** Entry names that appear more than once (legal in ZIP, anomalous in deliveries). */
  duplicateNames: string[];
}

function err(code: ArchiveErrorCode, message: string, entry?: string): ArchiveError {
  return new ArchiveError(code, message, entry);
}

/** CRC-32 (IEEE 802.3) — independent implementation, no shared dependency. */
const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Of(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Decode an entry name per its UTF-8 flag; invalid UTF-8 with the flag set is rejected. */
function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (utf8) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw err(
        "unsafe_name",
        "entry name carries the UTF-8 flag but is not valid UTF-8",
      );
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out += b < 0x80 ? String.fromCharCode(b) : (CP437[b - 0x80] ?? "\uFFFD");
  }
  return out;
}

/** Validate a decoded entry name against every naming rule. Returns directory-ness. */
function validateName(name: string, declaredUncompressed: number): boolean {
  if (name.length === 0) {
    throw err("unsafe_name", "entry with an empty name");
  }
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) {
      throw err("unsafe_name", `control character (U+${c.toString(16).padStart(4, "0")}) in entry name`, name);
    }
  }
  if (BIDI.test(name)) {
    throw err("unsafe_name", "bidirectional override character in entry name (filename spoofing)", name);
  }
  if (name.includes("\\")) {
    throw err("unsafe_name", "backslash in entry name (ZIP names must use forward slashes)", name);
  }
  if (name.startsWith("/")) {
    throw err("absolute_path", `absolute entry path "${name}"`, name);
  }
  if (name.startsWith("//")) {
    throw err("absolute_path", `UNC-style entry path "${name}"`, name);
  }
  if (/^[A-Za-z]:/.test(name)) {
    throw err("absolute_path", `drive-letter entry path "${name}"`, name);
  }
  for (const segment of name.split("/")) {
    if (segment === "..") {
      throw err("traversal", `entry name "${name}" traverses outside the archive root`, name);
    }
  }
  const isDirectory = name.endsWith("/");
  if (isDirectory && declaredUncompressed > 0) {
    throw err("unsafe_name", "directory entry declares non-zero content", name);
  }
  return isDirectory;
}

/** Validate entry type from unix mode bits / DOS attributes. */
function validateEntryType(
  name: string,
  externalAttrs: number,
): { isDirectory: boolean; unixMode: number | null } {
  const mode = externalAttrs >>> 16;
  let isDirectory = name.endsWith("/");
  if (mode !== 0) {
    const type = mode & 0o170000;
    if (type === 0o120000) {
      throw err("symlink", `entry "${name}" is a symbolic link`, name);
    }
    if (type === 0o040000) isDirectory = true;
    else if (type === 0o100000 || type === 0) {
      /* regular file, or mode without type bits — accepted */
    } else if (type === 0o140000) {
      throw err("unexpected_entry_type", `entry "${name}" is a socket`, name);
    } else if (type === 0o060000) {
      throw err("unexpected_entry_type", `entry "${name}" is a block device`, name);
    } else if (type === 0o020000) {
      throw err("unexpected_entry_type", `entry "${name}" is a character device`, name);
    } else if (type === 0o010000) {
      throw err("unexpected_entry_type", `entry "${name}" is a FIFO`, name);
    } else {
      throw err("unexpected_entry_type", `entry "${name}" has unknown unix type bits ${type.toString(8)}`, name);
    }
  } else if (externalAttrs & 0x10) {
    isDirectory = true;
  }
  return { isDirectory, unixMode: mode === 0 ? null : mode };
}

/**
 * Inflate a raw-deflate buffer, refusing to produce more than `maxOutputBytes`.
 *
 * Implemented with `inflateRawSync` + `maxOutputLength` rather than a
 * streaming `pipeline(...)`: the streaming form (a Transform at the default
 * 16 KB high-water mark) deadlocks under Bun 1.4.4 whenever the output
 * exceeds one high-water-mark window, which meant any OOXML document whose
 * `document.xml` exceeded 16 KB would hang the scan forever. The sync form is
 * bounded by zlib itself (`maxOutputLength` — the same cap, enforced inside
 * zlib, so a bomb never allocates more than cap + one chunk), runs on bytes
 * that are already in memory, and cannot stall: worst case it throws
 * `ERR_BUFFER_TOO_LARGE`, which surfaces as a normal malformed-entry error
 * instead of a silent hang.
 */
function boundedInflate(compressed: Buffer, maxOutputBytes: number): Buffer {
  try {
    return inflateRawSync(compressed, { maxOutputLength: maxOutputBytes });
  } catch (e) {
    if (
      e &&
      typeof e === "object" &&
      (e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE"
    ) {
      throw err(
        "size_mismatch",
        `deflated entry expands beyond its declared size of ${maxOutputBytes} bytes`,
      );
    }
    if (e instanceof ArchiveError) throw e;
    const message = e instanceof Error ? e.message : String(e);
    throw err("malformed", `corrupt deflate stream: ${message}`);
  }
}

export class ZipArchive {
  private constructor(
    private readonly reader: ByteReader,
    readonly entries: readonly ZipEntry[],
    readonly stats: ZipStats,
    private readonly limits: ZipLimits,
  ) {}

  /** Parse and fully validate an archive from any bounded byte source. */
  static async open(reader: ByteReader, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<ZipArchive> {
    const size = reader.size;
    if (size < EOCD_LEN) {
      throw err("malformed", `file is ${size} bytes — too small to be a ZIP archive`);
    }

    /* ---- locate the EOCD; it must be the last structure in the file ---- */
    const windowLen = Math.min(size, STRUCTURAL_LIMITS.eocdScanWindow);
    const tailStart = size - windowLen;
    const tail = await reader.read(tailStart, windowLen);
    let eocd = -1;
    for (let i = tail.length - EOCD_LEN; i >= 0; i--) {
      if (tail.readUInt32LE(i) !== EOCD_SIG) continue;
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + EOCD_LEN + commentLen === tail.length) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) {
      throw err(
        "malformed",
        "end-of-central-directory record not found at the end of the file (not a ZIP, truncated, or trailing data appended after the archive)",
      );
    }
    const eocdAbs = tailStart + eocd;

    const diskNum = tail.readUInt16LE(eocd + 4);
    const cdDisk = tail.readUInt16LE(eocd + 6);
    const entriesThisDisk = tail.readUInt16LE(eocd + 8);
    const entriesTotal = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);

    if (diskNum !== 0 || cdDisk !== 0) {
      throw err("malformed", "multi-disk archives are not supported");
    }

    /* ---- ZIP64: detected and refused explicitly ---- */
    if (
      entriesThisDisk === 0xffff ||
      entriesTotal === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff
    ) {
      throw err("unsupported_zip64", "archive uses ZIP64 markers (entry count or sizes exceed classic ZIP fields)");
    }
    if (eocdAbs >= ZIP64_LOCATOR_LEN) {
      const locatorSig = await reader.read(eocdAbs - ZIP64_LOCATOR_LEN, 4);
      if (locatorSig.readUInt32LE(0) === ZIP64_LOCATOR_SIG) {
        throw err("unsupported_zip64", "archive carries a ZIP64 end-of-central-directory locator");
      }
    }

    if (entriesThisDisk !== entriesTotal) {
      throw err("malformed", "EOCD entry counts disagree between disks");
    }
    if (entriesTotal > limits.maxEntryCount) {
      throw err(
        "entry_count",
        `archive declares ${entriesTotal} entries (limit ${limits.maxEntryCount})`,
      );
    }

    /* ---- central directory bounds against the real file size ---- */
    if (cdOffset + cdSize > size) {
      throw err("truncated", "central directory extends past the end of the file");
    }
    if (cdOffset + cdSize > eocdAbs) {
      throw err("malformed", "central directory overlaps the end-of-central-directory record");
    }
    if (cdSize > STRUCTURAL_LIMITS.maxCentralDirBytes) {
      throw err(
        "malformed",
        `central directory is ${cdSize} bytes (hard cap ${STRUCTURAL_LIMITS.maxCentralDirBytes})`,
      );
    }
    if (cdSize < entriesTotal * CEN_HEADER_LEN) {
      throw err("malformed", "central directory too small for its declared entry count");
    }

    const cd = await reader.read(cdOffset, cdSize);

    /* ---- iterate entries; every check is fail-closed ---- */
    const entries: ZipEntry[] = [];
    const seenNames = new Map<string, number>();
    let cursor = 0;
    let totalUncompressed = 0;
    let totalCompressed = 0;

    for (let n = 0; n < entriesTotal; n++) {
      if (cdSize - cursor < CEN_HEADER_LEN) {
        throw err("malformed", `central directory truncated inside entry #${n + 1}`);
      }
      const base = cursor;
      if (cd.readUInt32LE(base) !== CEN_SIG) {
        throw err("malformed", `central directory record #${n + 1} has a bad signature`);
      }

      const flags = cd.readUInt16LE(base + 8);
      const method = cd.readUInt16LE(base + 10);
      const crcVal = cd.readUInt32LE(base + 16);
      const compressedSize = cd.readUInt32LE(base + 20);
      const uncompressedSize = cd.readUInt32LE(base + 24);
      const nameLen = cd.readUInt16LE(base + 28);
      const extraLen = cd.readUInt16LE(base + 30);
      const commentLen = cd.readUInt16LE(base + 32);
      const externalAttrs = cd.readUInt32LE(base + 38);
      const localHeaderOffset = cd.readUInt32LE(base + 42);

      if (nameLen > limits.maxNameBytes) {
        throw err("unsafe_name", `entry name is ${nameLen} bytes (limit ${limits.maxNameBytes})`);
      }
      if (extraLen > STRUCTURAL_LIMITS.maxExtraBytes) {
        throw err("malformed", `entry extra field is ${extraLen} bytes (cap ${STRUCTURAL_LIMITS.maxExtraBytes})`);
      }
      if (commentLen > STRUCTURAL_LIMITS.maxCommentBytes) {
        throw err("malformed", `entry comment is ${commentLen} bytes (cap ${STRUCTURAL_LIMITS.maxCommentBytes})`);
      }

      if (CEN_HEADER_LEN + nameLen + extraLen + commentLen > cdSize - cursor) {
        throw err("malformed", `central directory record #${n + 1} extends past the central directory`);
      }
      const nameBytes = Buffer.from(cd.subarray(base + CEN_HEADER_LEN, base + CEN_HEADER_LEN + nameLen));
      cursor += CEN_HEADER_LEN + nameLen + extraLen + commentLen;

      const name = decodeName(nameBytes, (flags & 0x800) !== 0);
      const isDirectory = validateName(name, uncompressedSize);
      const type = validateEntryType(name, externalAttrs);

      /* encryption is refused before anything else about the entry matters */
      if (flags & 0x1) {
        throw err("encrypted", `entry "${name}" is password-protected — the archive cannot be verified`, name);
      }
      if (flags & 0x40) {
        throw err("encrypted", `entry "${name}" uses strong encryption — the archive cannot be verified`, name);
      }

      if (method === 99) {
        throw err("unsupported_method", `entry "${name}" uses AES encryption (method 99)`, name);
      }
      if (method !== 0 && method !== 8) {
        throw err(
          "unsupported_method",
          `entry "${name}" uses compression method ${method}; only store (0) and deflate (8) are supported`,
          name,
        );
      }

      if (compressedSize > limits.maxEntryCompressedBytes) {
        throw err(
          "entry_too_large",
          `entry "${name}" declares ${compressedSize} compressed bytes (limit ${limits.maxEntryCompressedBytes})`,
          name,
        );
      }
      if (uncompressedSize > limits.maxEntryUncompressedBytes) {
        throw err(
          "entry_too_large",
          `entry "${name}" declares ${uncompressedSize} uncompressed bytes (limit ${limits.maxEntryUncompressedBytes})`,
          name,
        );
      }
      if (compressedSize === 0) {
        if (uncompressedSize > 0) {
          throw err(
            "compression_ratio",
            `entry "${name}" declares content with a zero compressed size`,
            name,
          );
        }
      } else if (uncompressedSize / compressedSize > limits.maxCompressionRatio) {
        throw err(
          "compression_ratio",
          `entry "${name}" declares a compression ratio of ${Math.round(uncompressedSize / compressedSize)}:1 (limit ${limits.maxCompressionRatio}:1) — possible zip bomb`,
          name,
        );
      }

      if (
        localHeaderOffset < 0 ||
        localHeaderOffset + LOC_HEADER_LEN + compressedSize > size
      ) {
        throw err(
          "out_of_bounds",
          `entry "${name}" data would extend past the end of the file`,
          name,
        );
      }

      totalUncompressed += uncompressedSize;
      totalCompressed += compressedSize;
      if (totalUncompressed > limits.maxTotalUncompressedBytes) {
        throw err(
          "total_too_large",
          `entries declare ${totalUncompressed} uncompressed bytes in total (limit ${limits.maxTotalUncompressedBytes})`,
          name,
        );
      }

      const count = seenNames.get(name) ?? 0;
      seenNames.set(name, count + 1);

      entries.push({
        nameBytes,
        name,
        isDirectory,
        method,
        flags,
        crc32: crcVal,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        unixMode: type.unixMode,
      });
    }

    if (cursor !== cdSize) {
      throw err("malformed", "central directory size does not match its entries");
    }

    const duplicateNames = [...seenNames.entries()]
      .filter(([, count]) => count > 1)
      .map(([name]) => name);

    return new ZipArchive(
      reader,
      entries,
      {
        totalCompressed,
        totalUncompressed,
        duplicateNames,
      },
      limits,
    );
  }

  get size(): number {
    return this.reader.size;
  }

  /** First entry with the given name, or null. */
  entry(name: string): ZipEntry | null {
    return this.entries.find((e) => e.name === name) ?? null;
  }

  has(name: string): boolean {
    return this.entry(name) !== null;
  }

  /**
   * Read and fully verify one entry's content: local header re-validated,
   * data bounds re-checked, decompression capped at the declared size, and
   * the CRC-32 verified against the actual bytes.
   */
  async readEntry(entry: ZipEntry): Promise<Buffer> {
    if (entry.flags & 0x1 || entry.flags & 0x40) {
      throw err("encrypted", `entry "${entry.name}" is encrypted`, entry.name);
    }

    const lh = await this.reader.read(entry.localHeaderOffset, LOC_HEADER_LEN);
    if (lh.readUInt32LE(0) !== LOC_SIG) {
      throw err(
        "malformed",
        `local header signature missing for entry "${entry.name}" at the recorded offset`,
        entry.name,
      );
    }
    const localNameLen = lh.readUInt16LE(26);
    const localExtraLen = lh.readUInt16LE(28);
    const dataOffset = entry.localHeaderOffset + LOC_HEADER_LEN + localNameLen + localExtraLen;
    if (dataOffset + entry.compressedSize > this.reader.size) {
      throw err(
        "out_of_bounds",
        `entry "${entry.name}" data extends past the end of the file`,
        entry.name,
      );
    }
    const localName = await this.reader.read(
      entry.localHeaderOffset + LOC_HEADER_LEN,
      localNameLen,
    );
    if (!localName.equals(entry.nameBytes)) {
      throw err(
        "malformed",
        `local and central directory names disagree for entry "${entry.name}"`,
        entry.name,
      );
    }

    const compressed = await this.reader.read(dataOffset, entry.compressedSize);

    let data: Buffer;
    if (entry.method === 0) {
      data = compressed;
    } else {
      data = await boundedInflate(compressed, entry.uncompressedSize);
    }
    if (data.length !== entry.uncompressedSize) {
      throw err(
        "size_mismatch",
        `entry "${entry.name}" declares ${entry.uncompressedSize} bytes but holds ${data.length}`,
        entry.name,
      );
    }
    if (crc32Of(data) !== entry.crc32) {
      throw err(
        "crc_mismatch",
        `entry "${entry.name}" content does not match its recorded CRC-32 — corrupted or tampered`,
        entry.name,
      );
    }
    return data;
  }

  /**
   * Read an entry only when it is small enough to inspect cheaply. Returns
   * null (a limitation, not an error) when the entry exceeds the budget —
   * inspectors surface that honestly instead of guessing.
   */
  async readEntryIfSmall(entry: ZipEntry, maxBytes: number): Promise<Buffer | null> {
    if (entry.uncompressedSize > maxBytes) return null;
    return this.readEntry(entry);
  }

  async close(): Promise<void> {
    await this.reader.close();
  }
}

/** Open an archive from an in-memory buffer. */
export async function openZipFromBuffer(
  data: Uint8Array,
  limits?: ZipLimits,
): Promise<ZipArchive> {
  return ZipArchive.open(new BufferReader(data), limits);
}

/** Open an archive from a file on disk (positional reads; never fully loaded). */
export async function openZipFromFile(
  path: string,
  limits?: ZipLimits,
): Promise<ZipArchive> {
  const reader = await FileReader.open(path);
  try {
    return await ZipArchive.open(reader, limits);
  } catch (e) {
    await reader.close();
    throw e;
  }
}
