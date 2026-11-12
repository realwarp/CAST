/**
 * Resource boundaries for archive parsing. These are hard limits, not targets:
 * an archive that exceeds any of them is rejected with a specific ArchiveError
 * before its content is decompressed (docs/SECURITY.md §3).
 */
export interface ZipLimits {
  /** Maximum number of entries in one archive. */
  maxEntryCount: number;
  /** Maximum declared compressed size of a single entry. */
  maxEntryCompressedBytes: number;
  /** Maximum declared (and actual) uncompressed size of a single entry. */
  maxEntryUncompressedBytes: number;
  /** Maximum sum of declared uncompressed sizes across all entries. */
  maxTotalUncompressedBytes: number;
  /** Maximum declared uncompressed/compressed ratio per entry. */
  maxCompressionRatio: number;
  /** Maximum encoded length of a single entry name. */
  maxNameBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntryCount: 10_000,
  maxEntryCompressedBytes: 256 * 1024 * 1024,
  maxEntryUncompressedBytes: 256 * 1024 * 1024,
  maxTotalUncompressedBytes: 1024 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxNameBytes: 1024,
};

/**
 * Hard structural caps that are not configuration — they bound the parser's
 * own work regardless of the tunable limits above.
 */
export const STRUCTURAL_LIMITS = {
  /** Bytes we scan backwards when looking for the EOCD record. */
  eocdScanWindow: 22 + 0xffff,
  /** Central directories larger than this are refused outright (10k entries x
   * 1 KiB names is ~11 MiB; anything larger is implausible). */
  maxCentralDirBytes: 32 * 1024 * 1024,
  /** Per-entry extra-field cap (ZIP64/timestamp extras are tiny in practice). */
  maxExtraBytes: 4096,
  /** Per-entry comment cap. */
  maxCommentBytes: 4096,
} as const;
